/**
 * Duct tool: draw a supply or return run from a ducted unit's real collar,
 * from a bare diffuser / return-grille spigot (terminal-first), or as a branch
 * off an existing run.
 *
 *  - Hover shows unit collars, bare terminal spigots, open duct ends, and
 *    branch targets (side take-offs, plenum spigots, and end splits).
 *  - Terminal-first mode: clicking an unserved diffuser or return grille starts
 *    from its spigot; hovering/clicking a compatible trunk wall, plenum face,
 *    split end, open duct end, or free unit collar reverses the path into a
 *    canonical forward-flowing run (with collar + VCD stub + flex runout) in
 *    one undo step.
 *  - Direct numeric length entry: type digits (e.g. `1200`) + `Enter` at any
 *    point during drawing to place a leg of exact length along the current
 *    constrained direction.
 *  - Level: the tool panel's Level (clear bottom) or `[` / `]` (±50 mm) sets
 *    the next leg's level; `Tab` toggles 90° / 45° angle mode; `Backspace`
 *    undoes a typed digit or the last leg; `Esc` cancels.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";

import type { HvacElementCommand } from "../../../store";
import type { HvacElement, Point2D } from "../../../types";
import type { DuctOverlayHandle } from "../hvac/duct/DuctOverlay";
import { listAirPorts, type DuctAirPort } from "../hvac/duct/ductAirPorts";
import { airSystemTags, analyseAirSystems } from "../hvac/duct/ductAirSystems";
import {
  clampBranchSection,
  findBranchTarget,
  findReattachTarget,
  spigotOrigin,
  splitOrigin,
  splitStyleFor,
  tapOrigin,
  type DuctBranchTarget,
} from "../hvac/duct/ductBranchTargets";
import { getActiveDuctBuilding } from "../hvac/duct/ductBuilding";
import {
  buildDuctRunDraft,
  constrainDuctLeg,
  continueDuctRunSpec,
  ductRunDraftCommand,
  originDirection,
  originPoint,
  reverseDuctRunSpec,
  type DuctDraftEnd,
  type DuctDraftInput,
  type DuctDraftOrigin,
  type DuctDraftPoint,
  type DuctRunDraft,
} from "../hvac/duct/ductDraft";
import { commitDuctRunSpec, reattachDuctRun } from "../hvac/duct/ductEditController";
import { planDuctRunSpec } from "../hvac/duct/ductFabricationPlanner";
import { ductRunElementWithSpec } from "../hvac/duct/ductFollow";
import { reattachOrphans } from "../hvac/duct/ductGapProposal";
import { ductLegs } from "../hvac/duct/ductGeometry";
import { extendDuctRunAtStart, joinCorner, joinDuctRuns } from "../hvac/duct/ductJoin";
import { ductBranchesOf } from "../hvac/duct/ductNetwork";
import { defaultPlenumSize } from "../hvac/duct/ductPlenum";
import { roundMainTapGeometry } from "../hvac/duct/ductRoundFittings";
import type { DuctDesignSettings } from "../hvac/duct/ductSettings";
import { resolveSoffitZ } from "../hvac/duct/ductSupports";
import { ductSystemRootOfRun } from "../hvac/duct/ductSystemSizing";
import { listTerminalPorts } from "../hvac/duct/ductTerminals";
import { tapStyleFor, useDuctToolStore } from "../hvac/duct/ductToolStore";
import {
  ductParentRunId,
  isDuctElement,
  isRoundLeg,
  readDuctRunSpec,
  roundLeg,
  splitAngleOf,
  type DuctLeg,
  type DuctPoint3,
  type DuctRunSpec,
  type DuctService,
  type DuctSide,
  type DuctSpigotFace,
  type DuctTerminalEnd,
} from "../hvac/duct/ductTypes";
import { insulationThicknessFor } from "../hvac/duct/insulationDesign";
import { packagedDrawingPort } from "../hvac/duct/packagedDuctConnection";
import { readUnitInsulation, settingsWithInsulation } from "../hvac/duct/unitInsulation";
import { useHvacDrawSessionStore } from "../hvac/hvacDrawSessionBridge";
import { MM_TO_PX } from "../scale";

export interface UseDuctToolOptions {
  activeTool: string;
  hvacElements: HvacElement[];
  ductSettings: DuctDesignSettings;
  zoom: number;
  ductOverlayRef: React.RefObject<DuctOverlayHandle | null>;
  commitHvacElementCommand: (action: string, command: HvacElementCommand) => string[];
  setSelectedIds: (ids: string[]) => void;
  setProcessingStatus: (status: string, isProcessing: boolean) => void;
  /** Display unit for direct typed leg lengths ('mm' | 'cm' | 'm' | 'ft-in' | 'in'). */
  displayUnit?: string;
  /** The live draft for the 3D view (the draft, and any run it re-plans), or null when none. */
  onDraftElementsChange?: (elements: HvacElement[] | null) => void;
}

export interface UseDuctToolResult {
  handleMouseDown: (point: Point2D) => void;
  handleMouseMove: (point: Point2D) => void;
  handleDoubleClick: () => void;
  handleKeyDown: (event: KeyboardEvent) => boolean;
  handleKeyUp: (event: KeyboardEvent) => void;
  /** Cancel an active draft; true when there was one. */
  cancelDrawing: () => boolean;
  /** Start drawing on from a run's open end (or open start), as a click there would. */
  startFrom: (runId: string, end: "start" | "end") => boolean;
  /** Start drawing directly from a unit's air collar (used by smart port grips & top bar). */
  startFromPort: (unitId: string, portId: string) => boolean;
  /** Start drawing terminal-first from a bare diffuser or return-grille spigot. */
  startFromTerminal: (terminalId: string, portId?: string) => boolean;
  /** Append a leg of exact length (mm) along the current constrained cursor direction. */
  appendLegLength: (lengthMm: number) => boolean;
  /** Remove the last clicked leg point; true when a leg was undone. */
  undoStep: () => boolean;
  /** Finish the draft where it is, as Enter does (the bar's Finish). */
  finishDraft: () => void;
}

/** A run's open end or open start the draft can finish on, joining the two runs (a gap closed by hand). */
interface DuctJoinTarget {
  element: HvacElement;
  spec: DuctRunSpec;
  end: "start" | "end";
  point: DuctDraftPoint & { z: number };
}

/** Where the run being drawn starts. Branch origins are re-derived from the parent on every use. */
type DuctToolStart =
  | { kind: "port"; port: DuctAirPort }
  | { kind: "tap"; parentId: string; legIndex: number; stationMm: number; side: DuctSide }
  | { kind: "split"; parentId: string; side: DuctSide }
  | { kind: "spigot"; parentId: string; face: DuctSpigotFace; alongMm: number; acrossMm: number }
  | { kind: "free"; point: Point2D }
  | { kind: "continue"; runId: string; fromStart?: boolean }
  /** Terminal-first: started at an unserved diffuser or return-grille spigot, routed back to trunk/collar. */
  | { kind: "terminal"; terminalPort: DuctAirPort };

interface ClickedDuctPoint extends DuctDraftPoint {
  z: number;
  /** True when the user explicitly set a level (`[` / `]` or Level input) on this point. */
  explicitZ?: boolean;
}

interface UpstreamTerminalResolution {
  kind: "port" | "branch" | "continue";
  draft: DuctRunDraft;
  label: string;
  markerPoint: Point2D;
  continuedElement?: HvacElement;
  hoveredPortKey?: string | null;
}

const MIN_LEG_MM = 50;
const LEVEL_STEP_MM = 50;
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_SLOP_PX = 6;

function parseTypedUnitToMm(raw: number, displayUnit?: string): number {
  if (!Number.isFinite(raw)) return NaN;
  switch (displayUnit) {
    case "cm":
      return raw * 10;
    case "m":
      return raw * 1000;
    case "in":
      return raw * 25.4;
    case "ft":
    case "ft-in":
      return raw * 304.8;
    default:
      return raw;
  }
}

function distanceToSegment(point: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared < 1e-9 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

function toolEnd(lastSection: DuctLeg | undefined): DuctDraftEnd {
  const tool = useDuctToolStore.getState();
  if (tool.endKind !== "plenum") return tool.endKind;
  const size = tool.plenumSize ?? defaultPlenumSize(lastSection ?? { widthMm: 600, heightMm: 300 }, tool.branchDiameterMm);
  return { kind: "plenum", ...size };
}

function portKey(port: Pick<DuctAirPort, "unitId" | "portId">): string {
  return `${port.unitId}:${port.portId}`;
}

function terminalEndFor(port: DuctAirPort): DuctTerminalEnd {
  return { kind: "terminal", terminalId: port.unitId, portId: port.portId, flex: useDuctToolStore.getState().terminalFlex };
}

function spigotPathPoint(port: DuctAirPort): DuctDraftPoint & { z: number } {
  const diameter = port.diameterMm ?? port.heightMm;
  return { x: port.lip.x, y: port.lip.y, z: port.lip.z - diameter / 2 };
}

function runoutStubMm(start: DuctToolStart, settings: DuctDesignSettings, parentSection?: DuctLeg): number {
  const tool = useDuctToolStore.getState();
  const damper = tool.vcd ? settings.vcdLengthMm : 0;
  if (start.kind === "port") return settings.connectorFabricMm + 2 * settings.connectorMetalMm + 50;
  if (start.kind === "split") return damper + 100;
  if (start.kind === "tap" && parentSection && isRoundLeg(parentSection)) {
    return roundMainTapGeometry(tool.roundMainTapStyle, tool.branchDiameterMm, settings).collarLengthMm + damper;
  }
  const collar = tool.branchShape !== "round" && start.kind === "tap"
    ? Math.max(settings.tapCollarMm, 200)
    : tool.roundTapStyle === "conical" ? Math.max(settings.tapCollarMm, settings.conicalFlareMm + 100) : settings.tapCollarMm;
  return collar + damper;
}

/**
 * Builds orthogonal intermediate corner point(s) leaving `originPt` along `leaveDir`
 * to meet `firstTarget` cleanly without diagonal skew or collar-lip risers.
 */
function buildUpstreamLeaveBridge(
  originPt: DuctPoint3,
  firstTarget: DuctPoint3,
  leaveDir: Point2D,
  minStubMm = 120,
  needsLevelLead = false,
): DuctPoint3[] {
  const perp = { x: -leaveDir.y, y: leaveDir.x };
  const dx = firstTarget.x - originPt.x;
  const dy = firstTarget.y - originPt.y;
  const along = dx * leaveDir.x + dy * leaveDir.y;
  const across = dx * perp.x + dy * perp.y;

  if (Math.abs(across) < 1 && along >= minStubMm) {
    if (needsLevelLead && Math.abs(firstTarget.z - originPt.z) > 0.5 && along >= minStubMm * 2) {
      const lead = Math.min(along / 2, Math.max(minStubMm, 180));
      return [{ x: originPt.x + leaveDir.x * lead, y: originPt.y + leaveDir.y * lead, z: originPt.z }];
    }
    return [];
  }
  if (along >= minStubMm) {
    const corner = { x: originPt.x + leaveDir.x * along, y: originPt.y + leaveDir.y * along, z: originPt.z };
    return Math.hypot(firstTarget.x - corner.x, firstTarget.y - corner.y) >= MIN_LEG_MM ? [corner] : [];
  }
  const p1 = { x: originPt.x + leaveDir.x * minStubMm, y: originPt.y + leaveDir.y * minStubMm, z: originPt.z };
  if (Math.abs(across) < MIN_LEG_MM) return [p1];
  const p2 = { x: p1.x + perp.x * across, y: p1.y + perp.y * across, z: originPt.z };
  return [p1, p2];
}

function newRunId(): string {
  return `duct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const ROUND_MAIN_TAP_LABELS = {
  "round-conical": "Conical tap (round main)",
  "round-tee": "90° tap (round main)",
  "round-lateral": "45° lateral (round main)",
} as const;

function targetLabel(target: DuctBranchTarget): string {
  const tool = useDuctToolStore.getState();
  if (target.kind === "spigot") return `Spigot Ø${tool.branchDiameterMm} (${tool.roundTapStyle === "spin-in" ? "spin-in" : "conical"}) on the plenum's ${target.face} face`;
  if (target.kind === "tap" && isRoundLeg(target.spec.legs[target.legIndex])) return ROUND_MAIN_TAP_LABELS[tool.roundMainTapStyle];
  if (target.kind === "split" && isRoundLeg(target.spec.legs[target.spec.legs.length - 1])) return "Wye outlet (round main)";
  if (target.kind === "tap" && tool.branchShape === "round") return tool.roundTapStyle === "spin-in" ? "Spin-in collar (round)" : "Conical take-off (round)";
  if (target.kind === "tap") return tool.tapStyle === "shoe-45" ? "Shoe take-off" : "Straight take-off";
  const style = target.spec.end.kind === "split" ? target.spec.end.style : tool.splitStyle;
  const angle = target.spec.end.kind === "split" ? splitAngleOf(target.spec.end) : tool.splitAngleDeg;
  return style === "y" ? (angle === 45 ? "Y junction outlet (45°)" : "Y split outlet") : "Bullhead tee outlet";
}

export function useDuctTool(options: UseDuctToolOptions): UseDuctToolResult {
  const {
    activeTool,
    hvacElements,
    ductSettings,
    zoom,
    ductOverlayRef,
    commitHvacElementCommand,
    setSelectedIds,
    setProcessingStatus,
    displayUnit,
    onDraftElementsChange,
  } = options;
  const onDraftElementsRef = useRef(onDraftElementsChange);
  onDraftElementsRef.current = onDraftElementsChange;

  const startRef = useRef<DuctToolStart | null>(null);
  const pointsRef = useRef<ClickedDuctPoint[]>([]);
  const legSizesRef = useRef<DuctLeg[]>([]);
  const directionRef = useRef<Point2D>({ x: 0, y: -1 });
  const runIdRef = useRef<string>(newRunId());
  const lastCursorRef = useRef<Point2D | null>(null);
  const lastPressRef = useRef<{ at: number; point: Point2D } | null>(null);
  const typedLengthRef = useRef<string>("");
  const sceneRef = useRef({ hvacElements, ductSettings, displayUnit });
  const blockedTerminalRef = useRef<string | null>(null);
  sceneRef.current = { hvacElements, ductSettings, displayUnit };

  const ports = useMemo(() => listAirPorts(hvacElements), [hvacElements]);
  const occupiedRuns = useMemo(() => {
    const byPort = new Map<string, string>();
    for (const element of hvacElements) {
      if (!isDuctElement(element)) continue;
      const start = readDuctRunSpec(element)?.start;
      if (start?.kind === "unit-port") byPort.set(`${start.unitId}:${start.portId}`, element.id);
    }
    return byPort;
  }, [hvacElements]);

  const terminalPorts = useMemo(() => listTerminalPorts(hvacElements), [hvacElements]);
  const servedTerminals = useMemo(() => {
    const keys = new Set<string>();
    for (const element of hvacElements) {
      if (!isDuctElement(element)) continue;
      const end = readDuctRunSpec(element)?.end;
      if (end?.kind === "terminal") keys.add(`${end.terminalId}:${end.portId}`);
    }
    return keys;
  }, [hvacElements]);
  const swallowRepeatRef = useRef(false);

  const pxToMm = 1 / Math.max(zoom * MM_TO_PX, 1e-3);
  const thresholdMm = Math.max(40, 14 * pxToMm);

  const findPort = useCallback((point: Point2D): DuctAirPort | null => {
    let best: DuctAirPort | null = null;
    let bestDistance = thresholdMm;
    for (const port of ports) {
      const distance = distanceToSegment(point, port.edgeA, port.edgeB);
      if (distance <= bestDistance) {
        best = port;
        bestDistance = distance;
      }
    }
    return best;
  }, [ports, thresholdMm]);

  /** An unserved diffuser or return-grille spigot under the cursor (for terminal-first start). */
  const findUnservedTerminal = useCallback((point: Point2D): DuctAirPort | null => {
    let best: DuctAirPort | null = null;
    let bestDistance = Infinity;
    for (const port of terminalPorts) {
      if (servedTerminals.has(portKey(port))) continue;
      const distance = Math.hypot(point.x - port.lip.x, point.y - port.lip.y);
      const reach = Math.max(thresholdMm * 1.5, (port.diameterMm ?? port.widthMm) / 2 + thresholdMm);
      if (distance <= reach && distance < bestDistance) {
        best = port;
        bestDistance = distance;
      }
    }
    return best;
  }, [servedTerminals, terminalPorts, thresholdMm]);

  const findOrphanStart = useCallback((point: Point2D) => {
    const { hvacElements: scene, ductSettings: settings } = sceneRef.current;
    const tool = useDuctToolStore.getState();
    for (const element of scene) {
      if (!isDuctElement(element)) continue;
      const spec = readDuctRunSpec(element);
      const start = spec?.path[0];
      if (!spec || spec.start.kind !== "open" || spec.start.gap?.partner || !start) continue;
      if (Math.hypot(point.x - start.x, point.y - start.y) > thresholdMm * 1.5) continue;
      const target = findReattachTarget(element, scene, settings, { style: tapStyleFor(spec.legs[0]), vcd: tool.vcd });
      return target ? { element, target, start: { x: start.x, y: start.y } } : null;
    }
    return null;
  }, [thresholdMm]);

  const parentOf = useCallback((start: DuctToolStart) => {
    if (start.kind !== "tap" && start.kind !== "split" && start.kind !== "spigot") return null;
    const parent = sceneRef.current.hvacElements.find((element) => element.id === start.parentId);
    const spec = parent ? readDuctRunSpec(parent) : null;
    return parent && spec ? { parent, spec } : null;
  }, []);

  const continuedRun = useCallback((start: DuctToolStart) => {
    if (start.kind !== "continue") return null;
    const element = sceneRef.current.hvacElements.find((candidate) => candidate.id === start.runId);
    const spec = element ? readDuctRunSpec(element) : null;
    return element && spec ? { element, spec } : null;
  }, []);

  const nextSection = useCallback((start: DuctToolStart): DuctLeg | null => {
    const tool = useDuctToolStore.getState();
    const custom = tool.sizeMode === "custom" ? { widthMm: tool.widthMm, heightMm: tool.heightMm } : null;
    if (start.kind === "port") return custom ?? { widthMm: start.port.widthMm, heightMm: start.port.heightMm };
    if (start.kind === "terminal") {
      const neckDiameter = Math.round(start.terminalPort.diameterMm ?? start.terminalPort.widthMm);
      if (tool.branchShape === "rect" && !tool.terminalFlex) {
        return { widthMm: tool.branchWidthMm, heightMm: tool.branchHeightMm };
      }
      return roundLeg(neckDiameter);
    }
    if (start.kind === "continue") {
      const run = continuedRun(start);
      if (!run) return null;
      if (start.fromStart) return custom ?? { ...(run.spec.start.kind === "open" && run.spec.start.socket ? run.spec.start.socket : run.spec.legs[0]!) };
      return custom ?? { ...run.spec.legs[run.spec.legs.length - 1]! };
    }
    const branch = tool.branchShape === "round" && start.kind !== "split"
      ? roundLeg(tool.branchDiameterMm)
      : { widthMm: tool.branchWidthMm, heightMm: tool.branchHeightMm };
    if (start.kind === "free") return branch;
    if (start.kind === "spigot") return roundLeg(tool.branchDiameterMm);
    const parent = parentOf(start);
    if (!parent) return null;
    const parentSection = start.kind === "tap" ? parent.spec.legs[start.legIndex] : parent.spec.legs[parent.spec.legs.length - 1];
    if (!parentSection) return null;
    return clampBranchSection(isRoundLeg(parentSection) ? roundLeg(tool.branchDiameterMm) : branch, parentSection);
  }, [continuedRun, parentOf]);

  const originFor = useCallback((start: DuctToolStart, firstSection: DuctLeg): DuctDraftOrigin | null => {
    if (start.kind === "port") return { kind: "port", port: start.port };
    const tool = useDuctToolStore.getState();
    if (start.kind === "free") return { kind: "free", point: start.point, bottomZ: tool.freeBottomMm, service: tool.freeService };
    if (start.kind === "terminal") {
      const spigot = spigotPathPoint(start.terminalPort);
      return { kind: "free", point: { x: spigot.x, y: spigot.y }, bottomZ: spigot.z, service: start.terminalPort.kind };
    }
    if (start.kind === "continue") return null;
    const parent = parentOf(start);
    if (!parent) return null;
    const settings = sceneRef.current.ductSettings;
    if (start.kind === "spigot") {
      return spigotOrigin(parent.parent, settings, { face: start.face, alongMm: start.alongMm, acrossMm: start.acrossMm, style: tool.roundTapStyle, vcd: tool.vcd }, firstSection);
    }
    return start.kind === "tap"
      ? tapOrigin(parent.parent, settings, { legIndex: start.legIndex, stationMm: start.stationMm, side: start.side, style: tapStyleFor(firstSection, parent.spec.legs[start.legIndex]), vcd: tool.vcd }, firstSection)
      : splitOrigin(parent.parent, settings, { side: start.side, style: splitStyleFor(parent.spec.legs[parent.spec.legs.length - 1]!, tool.splitStyle), vcd: tool.vcd, angleDeg: tool.splitAngleDeg }, firstSection);
  }, [parentOf]);

  const sectionsFor = useCallback((start: DuctToolStart, count: number): DuctLeg[] | null => {
    const legSizes = [...legSizesRef.current];
    const next = nextSection(start);
    if (!next) return null;
    while (legSizes.length < Math.max(count, 1)) legSizes.push(next);
    return legSizes.slice(0, Math.max(count, 1));
  }, [nextSection]);

  const draftInputForStart = useCallback((start: DuctToolStart, points: DuctDraftPoint[], legSizes: DuctLeg[], end?: DuctDraftEnd): DuctDraftInput | null => {
    const origin = originFor(start, legSizes[0]!);
    if (!origin) return null;
    const settings = sceneRef.current.ductSettings;
    const parentSpec = parentOf(start)?.spec;
    const like = useDuctToolStore.getState().like;
    const unitId = origin.kind === "port" ? origin.port.unitId : null;
    const unit = unitId ? sceneRef.current.hvacElements.find((element) => element.id === unitId) : undefined;
    const construction = parentSpec
      ? (parentSpec.construction === "gi-nbr" ? "gi-nbr" : "gi-bare")
      : like?.construction ?? settingsWithInsulation(settings, readUnitInsulation(unit)).defaultConstruction;
    const service = origin.kind === "port" ? origin.port.kind : origin.service;
    const insulationThicknessMm = construction === "gi-nbr"
      ? parentSpec?.insulationThicknessMm || like?.insulationMm || insulationThicknessFor(service === "return" ? "return" : "supply", settings)
      : 0;
    return { origin, points, legSizes, construction, insulationThicknessMm, end: end ?? toolEnd(legSizes[legSizes.length - 1]) };
  }, [originFor, parentOf]);

  const draftInput = useCallback((points: DuctDraftPoint[], end?: DuctDraftEnd): DuctDraftInput | null => {
    const start = startRef.current;
    if (!start) return null;
    const legSizes = sectionsFor(start, points.length);
    if (!legSizes) return null;
    return draftInputForStart(start, points, legSizes, end);
  }, [draftInputForStart, sectionsFor]);

  /** Converts an in-progress `terminal` draft with intermediate points into an open-start forward run ending on the terminal. */
  const buildTerminalFreeDraft = useCallback((terminalPort: DuctAirPort, rawPoints: ClickedDuctPoint[]): DuctRunDraft | null => {
    if (rawPoints.length === 0) return null;
    const spigot = spigotPathPoint(terminalPort);
    const rev = [...rawPoints].reverse();
    const openStartPt = rev[0]!;
    const forwardPoints: DuctDraftPoint[] = [...rev.slice(1).map((p) => ({ x: p.x, y: p.y, z: p.z })), spigot];
    const neckSection = nextSection({ kind: "terminal", terminalPort }) ?? roundLeg(Math.round(terminalPort.diameterMm ?? terminalPort.widthMm));
    const legSizes = forwardPoints.map(() => ({ ...neckSection }));
    const freeStart: DuctToolStart = { kind: "free", point: { x: openStartPt.x, y: openStartPt.y } };
    const origin: DuctDraftOrigin = { kind: "free", point: { x: openStartPt.x, y: openStartPt.y }, bottomZ: openStartPt.z, service: terminalPort.kind };
    const base = draftInputForStart(freeStart, forwardPoints, legSizes, terminalEndFor(terminalPort));
    if (!base) return null;
    return buildDuctRunDraft({ ...base, origin }, runIdRef.current, sceneRef.current.hvacElements);
  }, [draftInputForStart, nextSection]);

  const buildToolDraft = useCallback((points: DuctDraftPoint[], end?: DuctDraftEnd): DuctRunDraft | null => {
    const start = startRef.current;
    if (!start) return null;
    if (start.kind === "terminal") {
      const asClicked: ClickedDuctPoint[] = points.map((p, idx) => ({
        x: p.x,
        y: p.y,
        z: p.z ?? spigotPathPoint(start.terminalPort).z,
        explicitZ: pointsRef.current[idx]?.explicitZ,
      }));
      return buildTerminalFreeDraft(start.terminalPort, asClicked);
    }
    if (start.kind === "continue") {
      const run = continuedRun(start);
      const legSizes = sectionsFor(start, points.length);
      if (!run || !legSizes || points.length === 0) return null;
      if (start.fromStart) {
        const anchorZ = run.spec.path[0]!.z;
        const spec = extendDuctRunAtStart(run.spec, points.map((point) => ({ x: point.x, y: point.y, z: point.z ?? anchorZ })), legSizes).spec;
        return { element: ductRunElementWithSpec(run.element, spec), changed: [] };
      }
      const spec = continueDuctRunSpec(run.spec, points, legSizes, end ?? toolEnd(legSizes[legSizes.length - 1]));
      return { element: ductRunElementWithSpec(run.element, spec), changed: [] };
    }
    const input = draftInput(points, end);
    return input ? buildDuctRunDraft(input, runIdRef.current, sceneRef.current.hvacElements) : null;
  }, [buildTerminalFreeDraft, continuedRun, draftInput, sectionsFor]);

  const anchorAndDirection = useCallback((): { anchor: Point2D; anchorZ: number; firstDirection: Point2D | null } | null => {
    const start = startRef.current;
    if (!start) return null;
    const points = pointsRef.current;
    const lastClick = points[points.length - 1];
    if (start.kind === "terminal") {
      const spigot = spigotPathPoint(start.terminalPort);
      const flex = useDuctToolStore.getState().terminalFlex;
      return {
        anchor: lastClick ? { x: lastClick.x, y: lastClick.y } : { x: spigot.x, y: spigot.y },
        anchorZ: lastClick?.z ?? spigot.z,
        firstDirection: flex ? null : start.terminalPort.normal,
      };
    }
    if (start.kind === "continue") {
      const run = continuedRun(start);
      if (!run) return null;
      const last = start.fromStart ? run.spec.path[0]! : run.spec.path[run.spec.path.length - 1]!;
      return { anchor: lastClick ?? { x: last.x, y: last.y }, anchorZ: lastClick?.z ?? last.z, firstDirection: directionRef.current };
    }
    const input = draftInput(points);
    if (!input?.origin) return null;
    const origin = input.origin;
    const originZ = origin.kind === "port" ? origin.port.lip.z - origin.port.heightMm / 2 : origin.bottomZ;
    return { anchor: lastClick ?? originPoint(origin), anchorZ: lastClick?.z ?? originZ, firstDirection: originDirection(origin) };
  }, [continuedRun, draftInput]);

  const nextLevel = useCallback((): { z: number; changes: boolean; anchorZ: number } | null => {
    const current = anchorAndDirection();
    const start = startRef.current;
    if (!current || !start) return null;
    const wanted = useDuctToolStore.getState().levelMm ?? current.anchorZ;
    const riserHere = pointsRef.current.length > 0 || start.kind === "free" || start.kind === "continue" || start.kind === "terminal";
    const changes = riserHere && Math.abs(wanted - current.anchorZ) > 0.5;
    return { z: changes ? wanted : current.anchorZ, changes, anchorZ: current.anchorZ };
  }, [anchorAndDirection]);

  const constrained = useCallback((cursor: Point2D) => {
    const current = anchorAndDirection();
    const start = startRef.current;
    if (!current || !start) return null;
    const first = pointsRef.current.length === 0;
    const mode = useDuctToolStore.getState().angleMode;
    if (first && (start.kind === "free" || (start.kind === "terminal" && current.firstDirection === null))) {
      return constrainDuctLeg(current.anchor, cursor, { x: 1, y: 0 }, { first: true, mode, free: true });
    }
    if (nextLevel()?.changes) return constrainDuctLeg(current.anchor, cursor, directionRef.current, { first: true, mode });
    const locked = first && start.kind !== "continue";
    const origin = pointsRef.current.length === 1 && start.kind !== "terminal" ? draftInput(pointsRef.current)?.origin : null;
    const returnTurns = Boolean(origin && ((origin.kind === "tap" && origin.style === "round-lateral") || (origin.kind === "split" && origin.style === "wye")));
    return constrainDuctLeg(current.anchor, cursor, locked ? current.firstDirection ?? directionRef.current : directionRef.current, { first: locked, mode, returnTurns });
  }, [anchorAndDirection, draftInput, nextLevel]);

  const publishAnchorLevel = useCallback(() => {
    const current = anchorAndDirection();
    const tool = useDuctToolStore.getState();
    const z = current ? Math.round(current.anchorZ) : null;
    if (tool.anchorLevelMm !== z) tool.setAnchorLevel(z);
    if (startRef.current) {
      useHvacDrawSessionStore.getState().setDraftState({
        domain: "duct",
        started: true,
        typedLength: typedLengthRef.current,
        elevationMm: z,
      });
    }
  }, [anchorAndDirection]);

  const draftService = useCallback((start: DuctToolStart): DuctService | null => {
    if (start.kind === "port") return start.port.kind;
    if (start.kind === "terminal") return start.terminalPort.kind;
    if (start.kind === "free") return useDuctToolStore.getState().freeService;
    if (start.kind === "continue") return continuedRun(start)?.spec.service ?? null;
    return parentOf(start)?.spec.service ?? null;
  }, [continuedRun, parentOf]);

  const draftUnitId = useCallback((start: DuctToolStart): string | null => {
    if (start.kind === "port") return start.port.unitId;
    if (start.kind === "terminal") {
      return analyseAirSystems(sceneRef.current.hvacElements).byTerminal.get(start.terminalPort.unitId)?.unitId ?? null;
    }
    const runId = start.kind === "continue" ? start.runId : start.kind === "free" ? null : start.parentId;
    const root = runId ? ductSystemRootOfRun(sceneRef.current.hvacElements, runId) : null;
    const rootStart = root ? readDuctRunSpec(root)?.start : null;
    return rootStart?.kind === "unit-port" ? rootStart.unitId : null;
  }, []);

  const otherSystemOf = useCallback((start: DuctToolStart, terminalId: string): string | null => {
    const unitId = draftUnitId(start);
    if (!unitId) return null;
    const owner = analyseAirSystems(sceneRef.current.hvacElements).byTerminal.get(terminalId)?.unitId ?? null;
    return owner && owner !== unitId ? owner : null;
  }, [draftUnitId]);

  const findOpenEnd = useCallback((point: Point2D, service?: DuctService): HvacElement | null => {
    for (const element of sceneRef.current.hvacElements) {
      if (!isDuctElement(element)) continue;
      const spec = readDuctRunSpec(element);
      const last = spec?.path[spec.path.length - 1];
      if (!spec || spec.legacy || spec.end.kind !== "open" || !last) continue;
      if (service && spec.service !== service) continue;
      if (Math.hypot(point.x - last.x, point.y - last.y) <= thresholdMm * 1.5) return element;
    }
    return null;
  }, [thresholdMm]);

  /**
   * Resolves an upstream connection target (unit collar, open duct end, or trunk/plenum/split)
   * when routing terminal-first (`start.kind === "terminal"`), constructing the canonical
   * forward-flowing `DuctRunDraft` from that upstream source into the terminal spigot.
   */
  const resolveTerminalUpstream = useCallback((cursor: Point2D): UpstreamTerminalResolution | null => {
    const start = startRef.current;
    if (!start || start.kind !== "terminal") return null;
    const terminalPort = start.terminalPort;
    const service = terminalPort.kind;
    const spigot = spigotPathPoint(terminalPort);
    const end = terminalEndFor(terminalPort);
    const flex = end.flex;
    const { hvacElements: scene, ductSettings: settings } = sceneRef.current;
    const terminalEl = scene.find((el) => el.id === terminalPort.unitId);
    const terminalName = terminalEl?.label || (service === "return" ? "return grille" : "diffuser");
    const neckDiameter = Math.round(terminalPort.diameterMm ?? terminalPort.widthMm);
    const assignedOwner = analyseAirSystems(scene).byTerminal.get(terminalPort.unitId)?.unitId ?? null;
    const revClicks = [...pointsRef.current].reverse();

    const buildForwardFromStart = (
      upstreamStart: DuctToolStart,
      parentSection?: DuctLeg,
    ): DuctRunDraft | null => {
      const desiredSection = flex || upstreamStart.kind === "spigot"
        ? roundLeg(neckDiameter)
        : (nextSection(start) ?? roundLeg(neckDiameter));
      const section = parentSection ? clampBranchSection(desiredSection, parentSection) : desiredSection;
      const origin = originFor(upstreamStart, section);
      if (!origin) return null;
      const originZ = origin.kind === "port" ? origin.port.lip.z - origin.port.heightMm / 2 : origin.bottomZ;
      const originPt3: DuctPoint3 = { ...originPoint(origin), z: originZ };
      const leaveDir = originDirection(origin) ?? { x: 1, y: 0 };

      // Intermediate bends without explicit Z take the upstream trunk/collar Z so the rigid branch leaves level.
      const mappedClicks: DuctPoint3[] = revClicks.map((pt) => ({
        x: pt.x,
        y: pt.y,
        z: pt.explicitZ ? pt.z : originZ,
      }));

      let forwardPoints: DuctDraftPoint[];
      if (mappedClicks.length === 0 && flex) {
        const stubLen = runoutStubMm(upstreamStart, settings, parentSection);
        const stubPt = {
          x: originPt3.x + leaveDir.x * stubLen,
          y: originPt3.y + leaveDir.y * stubLen,
          z: originZ,
        };
        forwardPoints = Math.hypot(spigot.x - stubPt.x, spigot.y - stubPt.y) >= 10 ? [stubPt, spigot] : [spigot];
      } else {
        const firstTarget = mappedClicks[0] ?? spigot;
        const stubMin = Math.max(MIN_LEG_MM, runoutStubMm(upstreamStart, settings, parentSection));
        const bridge = buildUpstreamLeaveBridge(originPt3, firstTarget, leaveDir, stubMin, !flex);
        forwardPoints = [...bridge, ...mappedClicks, spigot];
      }
      const legSizes = forwardPoints.map(() => ({ ...section }));
      const input = draftInputForStart(upstreamStart, forwardPoints, legSizes, end);
      return input ? buildDuctRunDraft(input, runIdRef.current, scene) : null;
    };

    // 1. Direct unoccupied unit collar of matching service
    const port = findPort(cursor);
    if (port && port.kind === service && !occupiedRuns.has(portKey(port))) {
      if (assignedOwner && assignedOwner !== port.unitId) return null;
      const drawing = packagedDrawingPort(port, scene, settings, getActiveDuctBuilding(), resolveSoffitZ(settings));
      if (!drawing.message) {
        const draft = buildForwardFromStart({ kind: "port", port: drawing.port });
        if (draft) {
          return {
            kind: "port",
            draft,
            label: `Connect ${terminalName} (Ø${neckDiameter}) to unit ${service} collar`,
            markerPoint: { x: port.lip.x, y: port.lip.y },
            hoveredPortKey: portKey(port),
          };
        }
      }
    }

    // 2. Open duct end of matching service
    const openEnd = findOpenEnd(cursor, service);
    if (openEnd) {
      const openSpec = readDuctRunSpec(openEnd)!;
      const root = ductSystemRootOfRun(scene, openEnd.id);
      const rootStart = root ? readDuctRunSpec(root)?.start : null;
      const runUnitId = rootStart?.kind === "unit-port" ? rootStart.unitId : null;
      if (!assignedOwner || !runUnitId || assignedOwner === runUnitId) {
        const lastPt = openSpec.path[openSpec.path.length - 1]!;
        const prevPt = openSpec.path[openSpec.path.length - 2] ?? lastPt;
        const mag = Math.hypot(lastPt.x - prevPt.x, lastPt.y - prevPt.y) || 1;
        const leaveDir = { x: (lastPt.x - prevPt.x) / mag, y: (lastPt.y - prevPt.y) / mag };
        const mappedClicks: DuctPoint3[] = revClicks.map((pt) => ({
          x: pt.x,
          y: pt.y,
          z: pt.explicitZ ? pt.z : lastPt.z,
        }));
        let forwardPoints: DuctDraftPoint[];
        if (mappedClicks.length === 0 && flex) {
          forwardPoints = [spigot];
        } else {
          const firstTarget = mappedClicks[0] ?? spigot;
          const bridge = buildUpstreamLeaveBridge(lastPt, firstTarget, leaveDir, MIN_LEG_MM, !flex);
          forwardPoints = [...bridge, ...mappedClicks, spigot];
        }
        const contSection = openSpec.legs[openSpec.legs.length - 1]!;
        const legSizes = forwardPoints.map((_, idx) =>
          flex && idx === forwardPoints.length - 1 ? roundLeg(neckDiameter) : { ...contSection },
        );
        const nextSpec = continueDuctRunSpec(openSpec, forwardPoints, legSizes, end);
        return {
          kind: "continue",
          draft: { element: ductRunElementWithSpec(openEnd, nextSpec), changed: [] },
          continuedElement: openEnd,
          label: `Connect ${openEnd.label || "open duct"} to ${terminalName} (${flex ? "flex runout" : "rigid"})`,
          markerPoint: { x: lastPt.x, y: lastPt.y },
        };
      }
    }

    // 3. Trunk side take-off, plenum spigot, or end split of matching service
    const branchTarget = findBranchTarget(cursor, scene, settings, thresholdMm, {
      branchShape: flex ? "round" : useDuctToolStore.getState().branchShape,
      service,
    });
    if (branchTarget) {
      const root = ductSystemRootOfRun(scene, branchTarget.parent.id);
      const rootStart = root ? readDuctRunSpec(root)?.start : null;
      const runUnitId = rootStart?.kind === "unit-port" ? rootStart.unitId : null;
      if (!assignedOwner || !runUnitId || assignedOwner === runUnitId) {
        const upstreamStart: DuctToolStart = branchTarget.kind === "tap"
          ? { kind: "tap", parentId: branchTarget.parent.id, legIndex: branchTarget.legIndex, stationMm: branchTarget.stationMm, side: branchTarget.side }
          : branchTarget.kind === "spigot"
            ? { kind: "spigot", parentId: branchTarget.parent.id, face: branchTarget.face, alongMm: branchTarget.alongMm, acrossMm: branchTarget.acrossMm }
            : { kind: "split", parentId: branchTarget.parent.id, side: branchTarget.side };
        const parentSection = branchTarget.kind === "tap"
          ? branchTarget.spec.legs[branchTarget.legIndex]
          : branchTarget.kind === "split"
            ? branchTarget.spec.legs[branchTarget.spec.legs.length - 1]
            : undefined;
        const draft = buildForwardFromStart(upstreamStart, parentSection);
        if (draft) {
          const midMarker = {
            x: (branchTarget.marker[0].x + branchTarget.marker[1].x) / 2,
            y: (branchTarget.marker[0].y + branchTarget.marker[1].y) / 2,
          };
          return {
            kind: "branch",
            draft,
            label: `Tap ${branchTarget.parent.label || "trunk"} → ${terminalName} (Ø${neckDiameter}${flex ? " flex" : ""})`,
            markerPoint: midMarker,
          };
        }
      }
    }

    return null;
  }, [draftInputForStart, findOpenEnd, findPort, nextSection, occupiedRuns, originFor, thresholdMm]);

  const findTerminal = useCallback((point: Point2D): DuctAirPort | null => {
    const start = startRef.current;
    if (!start || start.kind === "terminal") return null;
    const service = draftService(start);
    if (!service) return null;
    let best: DuctAirPort | null = null;
    let bestDistance = Infinity;
    let blocked: { port: DuctAirPort; owner: string; distance: number } | null = null;
    for (const port of terminalPorts) {
      if (port.kind !== service || servedTerminals.has(portKey(port))) continue;
      const distance = Math.hypot(point.x - port.lip.x, point.y - port.lip.y);
      const reach = Math.max(thresholdMm * 1.5, (port.diameterMm ?? port.widthMm) / 2 + thresholdMm);
      if (distance > reach) continue;
      const owner = otherSystemOf(start, port.unitId);
      if (owner) {
        if (!blocked || distance < blocked.distance) blocked = { port, owner, distance };
        continue;
      }
      if (distance < bestDistance) {
        best = port;
        bestDistance = distance;
      }
    }
    if (!best && blocked) {
      const key = `${blocked.port.unitId}:${blocked.owner}`;
      if (blockedTerminalRef.current !== key) {
        blockedTerminalRef.current = key;
        const scene = sceneRef.current.hvacElements;
        const tags = airSystemTags(scene);
        const terminal = scene.find((element) => element.id === blocked!.port.unitId);
        const draftUnit = draftUnitId(start);
        setProcessingStatus(`${terminal?.label || "This terminal"} belongs to ${tags.get(blocked.owner) ?? "another unit"}: assign it to ${draftUnit ? tags.get(draftUnit) ?? "this unit" : "this unit"} first, or draw it from ${tags.get(blocked.owner) ?? "its unit"}.`, false);
      }
    } else {
      blockedTerminalRef.current = null;
    }
    return best;
  }, [draftService, draftUnitId, otherSystemOf, servedTerminals, setProcessingStatus, terminalPorts, thresholdMm]);

  const terminalPoints = useCallback((port: DuctAirPort): DuctDraftPoint[] => {
    const start = startRef.current;
    const clicked = pointsRef.current;
    const spigot = spigotPathPoint(port);
    const flex = useDuctToolStore.getState().terminalFlex;
    if (!start || clicked.length > 0 || !flex || start.kind === "free" || start.kind === "continue" || start.kind === "terminal") {
      return [...clicked, spigot];
    }
    const current = anchorAndDirection();
    if (!current?.firstDirection) return [spigot];
    const parentLeg = start.kind === "tap" ? parentOf(start)?.spec.legs[start.legIndex] : undefined;
    const length = runoutStubMm(start, sceneRef.current.ductSettings, parentLeg);
    const direction = current.firstDirection;
    return [{ x: current.anchor.x + direction.x * length, y: current.anchor.y + direction.y * length, z: current.anchorZ }, spigot];
  }, [anchorAndDirection, parentOf]);

  const terminalLabel = useCallback((draft: DuctRunDraft, port: DuctAirPort): string => {
    const { hvacElements: stored, ductSettings: settings } = sceneRef.current;
    const terminal = stored.find((element) => element.id === port.unitId);
    const name = terminal?.label || (terminal?.type === "return-grille" ? "return terminal" : "supply terminal");
    const spec = readDuctRunSpec(draft.element);
    if (!spec || spec.end.kind !== "terminal" || !spec.end.flex) return `Rigid duct into the ${name} spigot Ø${Math.round(port.diameterMm ?? port.widthMm)}`;
    const replaced = new Map(draft.changed.map((element) => [element.id, element]));
    const scene = [...stored.filter((element) => element.id !== draft.element.id).map((element) => replaced.get(element.id) ?? element), draft.element];
    const flex = planDuctRunSpec(draft.element.id, spec, { settings, scene }).pieces.find((piece) => piece.kind === "flex");
    if (!flex) return `Flexible runout to ${name}`;
    const over = flex.lengthMm > settings.flexMaxLengthMm + 0.5;
    return `Flex Ø${Math.round(flex.widthMm)} · ${(flex.lengthMm / 1000).toFixed(2)} m to ${name}${over ? ` · over the ${(settings.flexMaxLengthMm / 1000).toFixed(1)} m maximum` : ""}`;
  }, []);

  const publishDraft3d = useCallback((draft: DuctRunDraft) => {
    const parentId = ductParentRunId(readDuctRunSpec(draft.element)!);
    const parent = parentId && !draft.changed.some((element) => element.id === parentId)
      ? sceneRef.current.hvacElements.find((element) => element.id === parentId) : undefined;
    onDraftElementsRef.current?.([draft.element, ...draft.changed, ...(parent ? [parent] : [])]);
  }, []);

  const findGapStart = useCallback((point: Point2D): HvacElement | null => {
    for (const element of sceneRef.current.hvacElements) {
      if (!isDuctElement(element)) continue;
      const spec = readDuctRunSpec(element);
      const first = spec?.path[0];
      if (!spec || spec.legacy || spec.locked || spec.start.kind !== "open" || !spec.start.gap?.partner || !first) continue;
      if (Math.hypot(point.x - first.x, point.y - first.y) <= thresholdMm * 1.5) return element;
    }
    return null;
  }, [thresholdMm]);

  const findJoinTarget = useCallback((point: Point2D): DuctJoinTarget | null => {
    const start = startRef.current;
    if (!start || start.kind !== "continue") return null;
    const run = continuedRun(start);
    if (!run) return null;
    const wanted: "start" | "end" = start.fromStart ? "end" : "start";
    let best: { target: DuctJoinTarget; distance: number } | null = null;
    for (const element of sceneRef.current.hvacElements) {
      if (!isDuctElement(element) || element.id === run.element.id) continue;
      const spec = readDuctRunSpec(element);
      if (!spec || spec.legacy || spec.locked || spec.service !== run.spec.service) continue;
      if ((wanted === "start" ? spec.start.kind : spec.end.kind) !== "open") continue;
      const at = wanted === "start" ? spec.path[0]! : spec.path[spec.path.length - 1]!;
      const section = spec.legs[wanted === "start" ? 0 : spec.legs.length - 1]!;
      const distance = Math.hypot(point.x - at.x, point.y - at.y);
      const reach = Math.max(thresholdMm * 1.5, (section.diameterMm ?? section.widthMm) / 2);
      if (distance <= reach && (!best || distance < best.distance)) best = { target: { element, spec, end: wanted, point: { x: at.x, y: at.y, z: at.z } }, distance };
    }
    return best?.target ?? null;
  }, [continuedRun, thresholdMm]);

  const joinDraft = useCallback((target: DuctJoinTarget) => {
    const start = startRef.current;
    if (!start || start.kind !== "continue") return null;
    const run = continuedRun(start);
    if (!run) return null;
    const scene = sceneRef.current.hvacElements;
    const clicks = pointsRef.current.map((point) => ({ x: point.x, y: point.y, z: point.z }));
    const anchor = start.fromStart ? run.spec.path[0]! : run.spec.path[run.spec.path.length - 1]!;
    const from = clicks[clicks.length - 1] ?? { x: anchor.x, y: anchor.y, z: anchor.z };
    const targetLegs = ductLegs(target.spec);
    const arrive = target.end === "start" ? targetLegs[0]!.direction
      : { x: -targetLegs[targetLegs.length - 1]!.direction.x, y: -targetLegs[targetLegs.length - 1]!.direction.y };
    const corner = joinCorner(from, target.point, arrive);
    const drawn = [...clicks, ...(corner ? [corner] : [])];
    if (Math.abs(from.z - target.point.z) > 0.5) {
      const last = drawn[drawn.length - 1] ?? from;
      const middle = { x: (last.x + target.point.x) / 2, y: (last.y + target.point.y) / 2 };
      drawn.push({ ...middle, z: from.z }, { ...middle, z: target.point.z });
    }
    const sections = sectionsFor(start, drawn.length + 1) ?? [];
    if (!start.fromStart) {
      return joinDuctRuns(scene, run, { element: target.element, spec: target.spec }, drawn, { sections });
    }
    return joinDuctRuns(scene, { element: target.element, spec: target.spec }, run, [...drawn].reverse(), { sections: [...sections].reverse() });
  }, [continuedRun, sectionsFor]);

  const renderPreview = useCallback((cursor: Point2D | null) => {
    const overlay = ductOverlayRef.current;
    const start = startRef.current;
    if (!overlay || !start) return;

    // Terminal-first upstream snap preview (trunk tap, plenum spigot, unit collar, or open duct end)
    if (start.kind === "terminal" && cursor && typedLengthRef.current.length === 0) {
      const upstream = resolveTerminalUpstream(cursor);
      if (upstream) {
        overlay.setHoveredPort(upstream.hoveredPortKey ?? portKey(start.terminalPort));
        publishDraft3d(upstream.draft);
        overlay.setDraft({ ...upstream.draft, label: { point: upstream.markerPoint, text: upstream.label } });
        return;
      }
    }

    const joinTarget = cursor && typedLengthRef.current.length === 0 ? findJoinTarget(cursor) : null;
    const joined = joinTarget ? joinDraft(joinTarget) : null;
    if (joinTarget && joined) {
      const draft = { element: joined.updates[0]!, changed: joined.updates.slice(1) };
      publishDraft3d(draft);
      overlay.setDraft({ ...draft, label: { point: { x: joinTarget.point.x, y: joinTarget.point.y }, text: `Join to ${joinTarget.element.label || "this run"}: one run, the gap closed` } });
      return;
    }
    const terminal = cursor && typedLengthRef.current.length === 0 ? findTerminal(cursor) : null;
    overlay.setHoveredPort(
      terminal
        ? portKey(terminal)
        : start.kind === "port"
          ? portKey(start.port)
          : start.kind === "terminal"
            ? portKey(start.terminalPort)
            : null,
    );
    if (terminal) {
      const draft = buildToolDraft(terminalPoints(terminal), terminalEndFor(terminal));
      if (!draft) return;
      publishDraft3d(draft);
      overlay.setDraft({ ...draft, label: { point: { x: terminal.lip.x, y: terminal.lip.y }, text: terminalLabel(draft, terminal) } });
      return;
    }
    const committedPoints = pointsRef.current;
    const baseLeg = cursor ? constrained(cursor) : null;
    const current = anchorAndDirection();
    const typedRaw = typedLengthRef.current.length > 0 ? Number(typedLengthRef.current) : NaN;
    const typedMm = parseTypedUnitToMm(typedRaw, sceneRef.current.displayUnit);
    const activeDir = baseLeg?.direction ?? current?.firstDirection ?? directionRef.current;
    const leg = Number.isFinite(typedMm) && typedMm >= MIN_LEG_MM && current
      ? {
          point: {
            x: current.anchor.x + activeDir.x * typedMm,
            y: current.anchor.y + activeDir.y * typedMm,
          },
          direction: activeDir,
          lengthMm: Math.round(typedMm),
        }
      : baseLeg;

    const live = leg && leg.lengthMm >= MIN_LEG_MM;
    const level = nextLevel();
    const explicitLevel = useDuctToolStore.getState().levelMm !== null;
    const points: ClickedDuctPoint[] = live
      ? [...committedPoints, { ...leg.point, z: level?.z ?? current?.anchorZ ?? 0, explicitZ: explicitLevel }]
      : committedPoints;
    if (points.length === 0) {
      overlay.setDraft(null);
      onDraftElementsRef.current?.(null);
      return;
    }
    const draft = buildToolDraft(points);
    if (!draft) return;
    publishDraft3d(draft);
    const section = sectionsFor(start, points.length)?.[points.length - 1];
    const sectionTxt = section ? (isRoundLeg(section) ? `Ø${section.diameterMm}` : `${section.widthMm}×${section.heightMm}`) : "";
    const rise = level?.changes ? `${level.z > level.anchorZ ? "▲" : "▼"} ${Math.round(Math.abs(level.z - level.anchorZ))} · ` : "";
    const pending = !level?.changes && useDuctToolStore.getState().levelMm !== null
      && Math.abs((useDuctToolStore.getState().levelMm ?? 0) - (level?.anchorZ ?? 0)) > 0.5 ? " · level change after this leg" : "";
    const typedBadge = typedLengthRef.current.length > 0 ? `Length: ${typedLengthRef.current} ↵ · ` : "";
    overlay.setDraft({
      ...draft,
      label: live
        ? { point: leg.point, text: `${typedBadge}${rise}${leg.lengthMm} mm${sectionTxt ? ` · ${sectionTxt}` : ""} · bottom ${Math.round(level?.z ?? 0)}${pending}` }
        : undefined,
    });
  }, [anchorAndDirection, buildToolDraft, constrained, ductOverlayRef, findJoinTarget, findTerminal, joinDraft, nextLevel, publishDraft3d, resolveTerminalUpstream, sectionsFor, terminalLabel, terminalPoints]);

  const reset = useCallback(() => {
    startRef.current = null;
    pointsRef.current = [];
    legSizesRef.current = [];
    typedLengthRef.current = "";
    lastCursorRef.current = null;
    runIdRef.current = newRunId();
    const tool = useDuctToolStore.getState();
    if (tool.anchorLevelMm !== null) tool.setAnchorLevel(null);
    if (tool.levelMm !== null) tool.setLevel(null);
    if (useHvacDrawSessionStore.getState().domain === "duct") {
      useHvacDrawSessionStore.getState().resetDraftState();
    }
    ductOverlayRef.current?.setDraft(null);
    ductOverlayRef.current?.setHoveredPort(null);
    ductOverlayRef.current?.setBranchTarget(null);
    onDraftElementsRef.current?.(null);
  }, [ductOverlayRef]);

  const finish = useCallback((terminal?: DuctAirPort) => {
    const start = startRef.current;
    if (!start) return;
    const clicked = pointsRef.current;
    if (start.kind === "terminal") {
      if (clicked.length === 0) {
        setProcessingStatus("Click a trunk duct, plenum, open duct end, or unit collar to connect this terminal (or add a bend first).", false);
        return;
      }
      const draft = buildTerminalFreeDraft(start.terminalPort, clicked);
      if (!draft) {
        reset();
        return;
      }
      const ids = commitHvacElementCommand("Draw terminal runout", ductRunDraftCommand(draft));
      setSelectedIds(ids.length > 0 ? ids : [draft.element.id]);
      setProcessingStatus("Terminal run committed with an open upstream start — click a trunk wall with the Duct tool to attach it.", false);
      reset();
      return;
    }
    if (!terminal && clicked.length === 0) {
      setProcessingStatus("Add at least one leg before finishing the duct.", false);
      return;
    }
    let points: DuctDraftPoint[];
    if (terminal) {
      points = terminalPoints(terminal);
    } else {
      const level = nextLevel();
      const last = clicked[clicked.length - 1]!;
      points = level?.changes ? [...clicked, { x: last.x, y: last.y, z: level.z }] : clicked;
    }
    const end = terminal ? terminalEndFor(terminal) : undefined;
    const draft = buildToolDraft(points, end);
    if (!draft) {
      setProcessingStatus("The run this draft starts from is gone; the draft was cancelled.", false);
      reset();
      return;
    }
    const tool = useDuctToolStore.getState();
    if (start.kind === "continue" && start.fromStart) {
      const run = continuedRun(start)!;
      const shift = points.length;
      const branches = ductBranchesOf(run.element.id, sceneRef.current.hvacElements).flatMap((branch) => (branch.start.kind === "tap"
        ? [ductRunElementWithSpec(branch.element, { ...branch.spec, start: { ...branch.start, legIndex: branch.start.legIndex + shift } })] : []));
      commitHvacElementCommand("Extend duct run back", {
        updates: [draft.element, ...branches].map((element) => ({ id: element.id, updates: element })), selectedIds: [run.element.id],
      });
      setProcessingStatus(`Run drawn back ${points.length} leg(s); its start is still open.`, false);
      reset();
      return;
    }
    if (start.kind === "continue") {
      const run = continuedRun(start)!;
      commitDuctRunSpec(run.element, readDuctRunSpec(draft.element)!, terminal ? "Connect duct run to terminal" : "Extend duct run");
      setSelectedIds([run.element.id]);
      setProcessingStatus(terminal ? `Run connected to the terminal ${end?.flex ? "by a flexible runout" : "in rigid duct"}.` : `Run extended by ${points.length} leg(s).`, false);
      reset();
      return;
    }
    if (start.kind === "free" && !terminal) {
      const spec = readDuctRunSpec(draft.element)!;
      const reversed = ductRunElementWithSpec(draft.element, reverseDuctRunSpec(spec, tool.endKind === "open" ? "open" : "end-cap"));
      const target = findReattachTarget(reversed, sceneRef.current.hvacElements, sceneRef.current.ductSettings,
        { style: tapStyleFor(spec.legs[spec.legs.length - 1]), vcd: tool.vcd, reachMm: Math.max(300, 2 * thresholdMm) });
      if (target) {
        const branch = ductRunElementWithSpec(reversed, target.spec);
        const ids = commitHvacElementCommand("Draw duct branch", { add: [branch], selectedIds: [branch.id] });
        setSelectedIds(ids.length > 0 ? ids : [branch.id]);
        setProcessingStatus(`Branch committed as a take-off on ${target.parent.label || target.parent.id}: ${points.length} leg(s).`, false);
        reset();
        return;
      }
    }
    const action = start.kind === "port" ? "Draw duct run" : "Draw duct branch";
    const ids = commitHvacElementCommand(action, ductRunDraftCommand(draft));
    setSelectedIds(ids.length > 0 ? ids : [draft.element.id]);
    const service = readDuctRunSpec(draft.element)?.service === "return" ? "Return" : "Supply";
    const connection = end?.flex ? "by a flexible runout" : "in rigid duct";
    setProcessingStatus(
      terminal
        ? `${service} ${start.kind === "port" || start.kind === "free" ? "run" : "branch"} committed to ${sceneRef.current.hvacElements.find((element) => element.id === terminal.unitId)?.label || `the ${terminal.kind} terminal`} ${connection}.`
        : start.kind === "port"
          ? `${service} duct committed: ${points.length} leg(s).`
          : start.kind === "free"
            ? `Free ${service.toLowerCase()} run committed (open start): ${points.length} leg(s). Hover its start with the Duct tool to attach it to a run.`
            : `${service} branch committed (${start.kind === "tap" ? "take-off" : start.kind === "spigot" ? "plenum spigot" : "split outlet"}): ${points.length} leg(s).`,
      false,
    );
    reset();
  }, [buildTerminalFreeDraft, buildToolDraft, commitHvacElementCommand, continuedRun, nextLevel, reset, setProcessingStatus, setSelectedIds, terminalPoints, thresholdMm]);

  const begin = useCallback((start: DuctToolStart, point: Point2D, message: string) => {
    startRef.current = start;
    pointsRef.current = [];
    legSizesRef.current = [];
    typedLengthRef.current = "";
    runIdRef.current = newRunId();
    if (start.kind === "continue") {
      const run = continuedRun(start);
      const path = run?.spec.path ?? [];
      const a = start.fromStart ? path[1] : path[path.length - 2];
      const b = start.fromStart ? path[0] : path[path.length - 1];
      if (a && b) {
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        directionRef.current = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      }
    } else if (start.kind === "terminal") {
      directionRef.current = { ...start.terminalPort.normal };
    } else if (start.kind === "port") {
      directionRef.current = { ...start.port.normal };
    }
    ductOverlayRef.current?.setBranchTarget(null);
    useDuctToolStore.getState().setLevel(null);
    publishAnchorLevel();
    setProcessingStatus(
      start.kind === "terminal"
        ? `${message}: click a trunk wall, plenum face, open duct end, or unit collar to connect (or click bends / type length + Enter, Esc to cancel).`
        : `${message}: click to add bends or type length + Enter, [ / ] for riser/drop, click a terminal spigot or Enter to finish, Backspace to undo, Tab for 45°, Esc to cancel.`,
      false,
    );
    renderPreview(point);
  }, [continuedRun, ductOverlayRef, publishAnchorLevel, renderPreview, setProcessingStatus]);

  const handleMouseMove = useCallback((point: Point2D) => {
    lastCursorRef.current = point;
    if (startRef.current) {
      renderPreview(point);
      return;
    }
    const overlay = ductOverlayRef.current;
    const port = findPort(point);
    if (port) {
      overlay?.setHoveredPort(portKey(port));
      overlay?.setBranchTarget(null);
      return;
    }
    const orphan = findOrphanStart(point);
    if (orphan) {
      overlay?.setHoveredPort(null);
      overlay?.setBranchTarget({
        kind: "tap",
        marker: [orphan.start, orphan.target.wallPoint],
        label: `Re-attach to ${orphan.target.parent.label || orphan.target.parent.id}`,
      });
      return;
    }
    const openEnd = findOpenEnd(point);
    if (openEnd) {
      overlay?.setHoveredPort(null);
      const last = readDuctRunSpec(openEnd)!.path.at(-1)!;
      overlay?.setBranchTarget({ kind: "split", marker: [{ x: last.x, y: last.y }, { x: last.x, y: last.y }], label: "Continue this run" });
      return;
    }
    const gapStart = findGapStart(point);
    if (gapStart) {
      overlay?.setHoveredPort(null);
      const first = readDuctRunSpec(gapStart)!.path[0]!;
      overlay?.setBranchTarget({ kind: "split", marker: [{ x: first.x, y: first.y }, { x: first.x, y: first.y }], label: "Draw back from this open start to close the gap" });
      return;
    }
    const startTerminal = findUnservedTerminal(point);
    if (startTerminal) {
      const terminalEl = sceneRef.current.hvacElements.find((el) => el.id === startTerminal.unitId);
      const name = terminalEl?.label || (startTerminal.kind === "return" ? "return grille" : "diffuser");
      overlay?.setHoveredPort(portKey(startTerminal));
      overlay?.setBranchTarget({
        kind: "spigot",
        marker: [{ x: startTerminal.lip.x, y: startTerminal.lip.y }, { x: startTerminal.lip.x, y: startTerminal.lip.y }],
        label: `Start from ${name} spigot Ø${Math.round(startTerminal.diameterMm ?? startTerminal.widthMm)} — connect to trunk or collar`,
      });
      return;
    }
    overlay?.setHoveredPort(null);
    const target = findBranchTarget(point, sceneRef.current.hvacElements, sceneRef.current.ductSettings, thresholdMm,
      { branchShape: useDuctToolStore.getState().branchShape });
    overlay?.setBranchTarget(target ? { kind: target.kind, marker: target.marker, label: targetLabel(target) } : null);
  }, [ductOverlayRef, findGapStart, findOpenEnd, findOrphanStart, findPort, findUnservedTerminal, renderPreview, thresholdMm]);

  const startFromPort = useCallback((unitId: string, portId: string): boolean => {
    const port = listAirPorts(sceneRef.current.hvacElements).find(
      (candidate) => candidate.unitId === unitId && candidate.portId === portId,
    );
    if (!port) return false;
    const existing = occupiedRuns.get(portKey(port));
    const existingRun = existing ? sceneRef.current.hvacElements.find((element) => element.id === existing) : undefined;
    if (existingRun && readDuctRunSpec(existingRun)?.end.kind === "open") {
      const last = readDuctRunSpec(existingRun)!.path.at(-1)!;
      begin({ kind: "continue", runId: existingRun.id }, { x: last.x, y: last.y }, `Continuing ${existingRun.label || "the run"} from its open end`);
      return true;
    }
    if (existing) {
      setSelectedIds([existing]);
      setProcessingStatus(`This ${port.kind} collar already has a duct; it is selected.`, false);
      return false;
    }
    ductOverlayRef.current?.setHoveredPort(portKey(port));
    const { hvacElements: scene, ductSettings: settings } = sceneRef.current;
    const drawing = packagedDrawingPort(port, scene, settings, getActiveDuctBuilding(), resolveSoffitZ(settings));
    if (drawing.message) {
      setProcessingStatus(drawing.message, false);
      return false;
    }
    const from = drawing.port;
    useDuctToolStore.getState().setBranchOptions({ freeService: port.kind });
    begin(
      { kind: "port", port: from },
      { x: from.lip.x, y: from.lip.y },
      `Drawing ${port.kind} duct ${from.widthMm}×${from.heightMm}${from.lead ? " from its drop into the void" : ""}`,
    );
    return true;
  }, [begin, ductOverlayRef, occupiedRuns, setProcessingStatus, setSelectedIds]);

  const startFromTerminal = useCallback((terminalId: string, portId = "spigot"): boolean => {
    const port = listTerminalPorts(sceneRef.current.hvacElements).find(
      (candidate) => candidate.unitId === terminalId && candidate.portId === portId,
    );
    if (!port || servedTerminals.has(portKey(port))) return false;
    const terminalEl = sceneRef.current.hvacElements.find((el) => el.id === terminalId);
    const name = terminalEl?.label || (port.kind === "return" ? "return grille" : "diffuser");
    const neckDiameter = Math.round(port.diameterMm ?? port.widthMm);
    useDuctToolStore.getState().setBranchOptions({
      freeService: port.kind,
      branchShape: "round",
      branchDiameterMm: neckDiameter,
    });
    ductOverlayRef.current?.setHoveredPort(portKey(port));
    begin(
      { kind: "terminal", terminalPort: port },
      { x: port.lip.x, y: port.lip.y },
      `Connecting ${name} (Ø${neckDiameter})`,
    );
    return true;
  }, [begin, ductOverlayRef, servedTerminals]);

  const handleMouseDown = useCallback((point: Point2D) => {
    const now = performance.now();
    const previous = lastPressRef.current;
    lastPressRef.current = { at: now, point };
    const repeatPress = previous !== null && now - previous.at < DOUBLE_CLICK_MS
      && Math.hypot(point.x - previous.point.x, point.y - previous.point.y) <= DOUBLE_CLICK_SLOP_PX * pxToMm;
    if (repeatPress && (startRef.current || swallowRepeatRef.current)) {
      swallowRepeatRef.current = false;
      return;
    }
    swallowRepeatRef.current = false;
    if (!startRef.current) {
      const port = findPort(point);
      if (port) {
        startFromPort(port.unitId, port.portId);
        return;
      }
      const orphan = findOrphanStart(point);
      if (orphan) {
        const tool = useDuctToolStore.getState();
        ductOverlayRef.current?.setBranchTarget(null);
        if (reattachDuctRun(orphan.element, { style: tapStyleFor(readDuctRunSpec(orphan.element)?.legs[0]), vcd: tool.vcd })) setSelectedIds([orphan.element.id]);
        return;
      }
      const openEnd = findOpenEnd(point);
      if (openEnd) {
        begin({ kind: "continue", runId: openEnd.id }, point, `Continuing ${openEnd.label || "the run"} from its open end`);
        return;
      }
      const gapStart = findGapStart(point);
      if (gapStart) {
        begin({ kind: "continue", runId: gapStart.id, fromStart: true }, point, `Drawing back from the open start of ${gapStart.label || "the run"} (finish on the other part's open end to join them)`);
        return;
      }
      const startTerminal = findUnservedTerminal(point);
      if (startTerminal) {
        startFromTerminal(startTerminal.unitId, startTerminal.portId);
        return;
      }
      const target = findBranchTarget(point, sceneRef.current.hvacElements, sceneRef.current.ductSettings, thresholdMm,
        { branchShape: useDuctToolStore.getState().branchShape });
      if (!target) {
        const tool = useDuctToolStore.getState();
        begin({ kind: "free", point }, point,
          `Drawing a free ${tool.freeService} run ${tool.branchWidthMm}×${tool.branchHeightMm} (finish on a run's side to make it a take-off)`);
        return;
      }
      const start: DuctToolStart = target.kind === "tap"
        ? { kind: "tap", parentId: target.parent.id, legIndex: target.legIndex, stationMm: target.stationMm, side: target.side }
        : target.kind === "spigot"
          ? { kind: "spigot", parentId: target.parent.id, face: target.face, alongMm: target.alongMm, acrossMm: target.acrossMm }
          : { kind: "split", parentId: target.parent.id, side: target.side };
      const section = nextSection(start);
      begin(start, point, `Drawing ${target.spec.service} branch${section ? ` ${section.widthMm}×${section.heightMm}` : ""} (${targetLabel(target).toLowerCase()})`);
      return;
    }

    // Completing a terminal-first draft on a trunk, plenum, open end, or unit collar!
    if (startRef.current.kind === "terminal") {
      const upstream = resolveTerminalUpstream(point);
      if (upstream) {
        const terminalPort = startRef.current.terminalPort;
        const terminalName = sceneRef.current.hvacElements.find((el) => el.id === terminalPort.unitId)?.label
          || (terminalPort.kind === "return" ? "return grille" : "diffuser");
        if (upstream.kind === "continue" && upstream.continuedElement) {
          commitDuctRunSpec(upstream.continuedElement, readDuctRunSpec(upstream.draft.element)!, "Connect duct run to terminal");
          setSelectedIds([upstream.continuedElement.id]);
        } else {
          const action = upstream.kind === "port" ? "Draw duct run" : "Draw duct branch";
          const ids = commitHvacElementCommand(action, ductRunDraftCommand(upstream.draft));
          setSelectedIds(ids.length > 0 ? ids : [upstream.draft.element.id]);
        }
        setProcessingStatus(`Connected ${terminalName} (${useDuctToolStore.getState().terminalFlex ? "flexible runout" : "rigid duct"}).`, false);
        swallowRepeatRef.current = true;
        reset();
        return;
      }
    }

    const joinTarget = findJoinTarget(point);
    const joined = joinTarget ? joinDraft(joinTarget) : null;
    if (joinTarget && joined) {
      const drawn = pointsRef.current.length;
      const scene = sceneRef.current.hvacElements;
      const joinedId = joined.updates[0]!.id;
      const replaced = new Map(joined.updates.map((element) => [element.id, element]));
      const trial = scene.filter((element) => !joined.removeIds.includes(element.id)).map((element) => replaced.get(element.id) ?? element);
      const reattached = reattachOrphans(scene, trial, [joinedId, ...joined.removeIds], joinedId, sceneRef.current.ductSettings);
      const ids = commitHvacElementCommand("Join duct runs", {
        updates: [...joined.updates, ...reattached].map((element) => ({ id: element.id, updates: element })), removeIds: joined.removeIds, selectedIds: [joinedId],
      });
      setSelectedIds(ids.length > 0 ? ids : [joined.updates[0]!.id]);
      setProcessingStatus(`Joined to ${joinTarget.element.label || "the run"}: one run, the gap closed (${drawn} leg${drawn === 1 ? "" : "s"} drawn).`, false);
      swallowRepeatRef.current = true;
      reset();
      return;
    }
    const terminal = findTerminal(point);
    if (terminal) {
      finish(terminal);
      swallowRepeatRef.current = true;
      return;
    }
    const start = startRef.current;
    const leg = constrained(point);
    const section = nextSection(start);
    const level = nextLevel();
    if (!leg || !section || !level || leg.lengthMm < MIN_LEG_MM) return;
    const explicitLevel = useDuctToolStore.getState().levelMm !== null;
    pointsRef.current = [...pointsRef.current, { ...leg.point, z: level.z, explicitZ: explicitLevel }];
    legSizesRef.current = [...legSizesRef.current, section];
    directionRef.current = leg.direction;
    typedLengthRef.current = "";
    useDuctToolStore.getState().setLevel(null);
    publishAnchorLevel();
    renderPreview(point);
  }, [begin, commitHvacElementCommand, constrained, ductOverlayRef, findGapStart, findJoinTarget, findOpenEnd, findOrphanStart, findPort, findTerminal, findUnservedTerminal, finish, joinDraft, nextLevel, nextSection, pxToMm, publishAnchorLevel, renderPreview, reset, resolveTerminalUpstream, setProcessingStatus, setSelectedIds, startFromPort, startFromTerminal, thresholdMm]);

  const appendLegLength = useCallback((lengthMm: number): boolean => {
    const start = startRef.current;
    const current = anchorAndDirection();
    const section = start ? nextSection(start) : null;
    const level = nextLevel();
    if (!start || !current || !section || !level || !Number.isFinite(lengthMm) || lengthMm < MIN_LEG_MM) {
      setProcessingStatus(`Enter a duct leg length of at least ${MIN_LEG_MM} mm after starting a run.`, false);
      return false;
    }
    const cursorConstrained = lastCursorRef.current ? constrained(lastCursorRef.current) : null;
    const rawDir = cursorConstrained?.direction ?? current.firstDirection ?? directionRef.current;
    const mag = Math.hypot(rawDir.x, rawDir.y);
    if (mag < 1e-6) return false;
    const dir = { x: rawDir.x / mag, y: rawDir.y / mag };
    const nextPoint: ClickedDuctPoint = {
      x: Math.round((current.anchor.x + dir.x * lengthMm) * 10) / 10,
      y: Math.round((current.anchor.y + dir.y * lengthMm) * 10) / 10,
      z: level.z,
      explicitZ: useDuctToolStore.getState().levelMm !== null,
    };
    pointsRef.current = [...pointsRef.current, nextPoint];
    legSizesRef.current = [...legSizesRef.current, section];
    directionRef.current = dir;
    typedLengthRef.current = "";
    useDuctToolStore.getState().setLevel(null);
    lastCursorRef.current = { x: nextPoint.x + dir.x * 200, y: nextPoint.y + dir.y * 200 };
    publishAnchorLevel();
    renderPreview(lastCursorRef.current);
    setProcessingStatus(`Added ${Math.round(lengthMm)} mm duct leg. Continue drawing or press Enter to finish.`, false);
    return true;
  }, [anchorAndDirection, constrained, nextLevel, nextSection, publishAnchorLevel, renderPreview, setProcessingStatus]);

  const undoStep = useCallback((): boolean => {
    if (!startRef.current || pointsRef.current.length === 0) return false;
    pointsRef.current = pointsRef.current.slice(0, -1);
    legSizesRef.current = legSizesRef.current.slice(0, pointsRef.current.length);
    const points = pointsRef.current;
    const start = startRef.current;
    const run = continuedRun(start);
    const current = anchorAndDirection();
    const runPath = run?.spec.path ?? [];
    const previous = points.length >= 1 ? points[points.length - 1]! : (run ? runPath[runPath.length - 1] ?? null : null);
    const before = points.length >= 2
      ? points[points.length - 2]!
      : points.length === 1
        ? (run ? runPath[runPath.length - 1] ?? null : current?.anchor ?? null)
        : (run ? runPath[runPath.length - 2] ?? null : null);
    if (previous && before) {
      const dx = previous.x - before.x;
      const dy = previous.y - before.y;
      const length = Math.hypot(dx, dy) || 1;
      directionRef.current = { x: dx / length, y: dy / length };
    }
    publishAnchorLevel();
    renderPreview(lastCursorRef.current);
    return true;
  }, [anchorAndDirection, continuedRun, publishAnchorLevel, renderPreview]);

  const handleDoubleClick = useCallback(() => {
    finish();
  }, [finish]);

  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (!startRef.current) return false;
    if (!event.ctrlKey && !event.metaKey && !event.altKey && (/^[0-9]$/.test(event.key) || (event.key === "." && !typedLengthRef.current.includes(".")))) {
      typedLengthRef.current += event.key;
      useHvacDrawSessionStore.getState().setDraftState({ typedLength: typedLengthRef.current });
      renderPreview(lastCursorRef.current);
      return true;
    }
    if (event.key === "Escape" && typedLengthRef.current.length > 0) {
      typedLengthRef.current = "";
      useHvacDrawSessionStore.getState().setDraftState({ typedLength: "" });
      renderPreview(lastCursorRef.current);
      return true;
    }
    if (event.key === "Enter") {
      if (typedLengthRef.current.length > 0) {
        const parsed = Number(typedLengthRef.current);
        const mm = parseTypedUnitToMm(parsed, sceneRef.current.displayUnit);
        appendLegLength(mm);
        return true;
      }
      if (startRef.current.kind === "terminal" && lastCursorRef.current) {
        const upstream = resolveTerminalUpstream(lastCursorRef.current);
        if (upstream) {
          handleMouseDown(lastCursorRef.current);
          return true;
        }
      }
      finish();
      return true;
    }
    if (event.key === "Backspace") {
      if (typedLengthRef.current.length > 0) {
        typedLengthRef.current = typedLengthRef.current.slice(0, -1);
        useHvacDrawSessionStore.getState().setDraftState({ typedLength: typedLengthRef.current });
        renderPreview(lastCursorRef.current);
        return true;
      }
      undoStep();
      return true;
    }
    if (event.key === "[" || event.key === "]") {
      const current = anchorAndDirection();
      const tool = useDuctToolStore.getState();
      if (!current) return true;
      tool.setLevel((tool.levelMm ?? current.anchorZ) + (event.key === "]" ? LEVEL_STEP_MM : -LEVEL_STEP_MM));
      renderPreview(lastCursorRef.current);
      return true;
    }
    if (event.key === "Tab") {
      const store = useDuctToolStore.getState();
      store.setAngleMode(store.angleMode === "90" ? "45" : "90");
      renderPreview(lastCursorRef.current);
      return true;
    }
    return false;
  }, [anchorAndDirection, appendLegLength, finish, handleMouseDown, renderPreview, resolveTerminalUpstream, undoStep]);

  const handleKeyUp = useCallback((_event: KeyboardEvent) => {
    // No-op for parity with other tool hooks.
  }, []);

  const cancelDrawing = useCallback(() => {
    const active = startRef.current !== null;
    reset();
    return active;
  }, [reset]);

  const startFrom = useCallback((runId: string, end: "start" | "end") => {
    const element = sceneRef.current.hvacElements.find((candidate) => candidate.id === runId);
    const spec = element ? readDuctRunSpec(element) : null;
    const kind = spec ? (end === "end" ? spec.end.kind : spec.start.kind) : null;
    // (A capped end too, from its grip: the legs drawn on take the cap's place; a draft dropped leaves the cap.)
    const capped = end === "end" && kind === "end-cap";
    if (!element || !spec || spec.legacy || !(kind === "open" || capped)) return false;
    const at = end === "end" ? spec.path[spec.path.length - 1]! : spec.path[0]!;
    begin(
      end === "end" ? { kind: "continue", runId } : { kind: "continue", runId, fromStart: true },
      { x: at.x, y: at.y },
      end === "end" ? `Continuing ${element.label || "the run"} from its ${capped ? "end cap" : "open end"}` : `Drawing back from the open start of ${element.label || "the run"}`,
    );
    return true;
  }, [begin]);

  useEffect(() => useDuctToolStore.subscribe(() => {
    if (startRef.current) renderPreview(lastCursorRef.current);
  }), [renderPreview]);

  useEffect(() => {
    if (activeTool !== "duct") reset();
  }, [activeTool, reset]);

  useEffect(() => () => reset(), [reset]);

  return {
    handleMouseDown,
    handleMouseMove,
    handleDoubleClick,
    handleKeyDown,
    handleKeyUp,
    cancelDrawing,
    startFrom,
    startFromPort,
    startFromTerminal,
    appendLegLength,
    undoStep,
    finishDraft: finish,
  };
}
