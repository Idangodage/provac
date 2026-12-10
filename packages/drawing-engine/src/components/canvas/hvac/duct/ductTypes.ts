/**
 * Persisted duct run: the design intent only. Everything fabricated (sections,
 * elbows, joints, hardware, BOM) is derived by the planner from this record and
 * the project duct settings, so an edit re-derives it consistently.
 *
 * One `duct` element holds one run under `properties.ductRun`. Its ends are
 * deliberately NOT named `startConnection` / `endConnection`: refrigerant
 * readers and scene scanners look for those names and must never treat a duct
 * as one of their connections.
 *
 * The old straight GI stubs (giDuctModel shape) are read as single-leg runs
 * without a migration step.
 */
import type { HvacElement, Point2D } from '../../../../types';

import { DUCT_VANES, type DuctVaneType } from './ductFittingRules';
import type { DuctJointSystem } from './ductSettings';
import type { FanSpeed } from './ductSizing';

export interface DuctPoint3 {
  x: number;
  y: number;
  z: number;
}

export type DuctService = 'supply' | 'return';
export type DuctConstruction = 'gi-bare' | 'gi-nbr' | 'pid';

/** Clear inside section of one leg (mm). */
export interface DuctLeg {
  widthMm: number;
  heightMm: number;
  /** Round leg: its diameter (width = height = diameter for plan geometry and levels). */
  diameterMm?: number;
}

/**
 * Take-offs: rectangular (shoe, straight) and round collars (spin-in, conical)
 * off a rectangular wall (SMACNA Fig. 2-6), the swept radius take-off
 * (ASHRAE 5-22); round branches off a round main: a 90° tap, a conical tap
 * (Fig. 3-4 / 3-5) or a 45° lateral (Fig. 3-4).
 */
export type DuctTapStyle = 'shoe-45' | 'straight' | 'radius' | 'spin-in' | 'conical' | 'round-tee' | 'round-conical' | 'round-lateral';

export const ROUND_MAIN_TAP_STYLES = ['round-conical', 'round-tee', 'round-lateral'] as const;
export type DuctRoundMainTapStyle = (typeof ROUND_MAIN_TAP_STYLES)[number];

export function isRoundLeg(leg: DuctLeg | undefined): boolean {
  return leg?.diameterMm !== undefined;
}

/** The style takes a round branch. */
export function isRoundTapStyle(style: DuctTapStyle): boolean {
  return style === 'spin-in' || style === 'conical' || isRoundMainTapStyle(style);
}

/** The style belongs on a round main. */
export function isRoundMainTapStyle(style: DuctTapStyle): style is DuctRoundMainTapStyle {
  return style === 'round-tee' || style === 'round-conical' || style === 'round-lateral';
}

const TAP_STYLES: readonly DuctTapStyle[] = ['shoe-45', 'straight', 'radius', 'spin-in', 'conical', 'round-tee', 'round-conical', 'round-lateral'];

/** A round section of diameter `d`. */
export function roundLeg(diameterMm: number): DuctLeg {
  return { widthMm: diameterMm, heightMm: diameterMm, diameterMm };
}
/** Rectangular runs split by a Y or a bullhead tee (Fig. 2-5); a round main by a wye (Fig. 3-5). */
export type DuctSplitStyle = 'bullhead' | 'y' | 'wye';
/** The angle a split's outlets leave its run at: a Y junction's and a wye's 45°, a Y split's and a bullhead's 90°. */
export type DuctSplitAngle = 45 | 90;
export type DuctSide = 1 | -1;

/**
 * The lengths of a radius take-off's tee (mm): the piece it is made as one with. On the main, from the branch's centre to
 * the joint toward the main's start, and to the joint past it; on the branch, from the main's outside wall to its joint
 * (its damper included). An end left out is where the run's sections put it.
 */
export interface DuctTeeLengths {
  beforeMm?: number;
  afterMm?: number;
  branchMm?: number;
}

/** A branch taken off the side of a parent run's straight leg. */
export interface DuctTapStart {
  kind: 'tap';
  parentRunId: string;
  legIndex: number;
  /** Branch centre along the parent leg, from the leg start (mm). */
  stationMm: number;
  /** Parent side the branch leaves from: +1 = left normal of the leg direction. */
  side: DuctSide;
  style: DuctTapStyle;
  /** A radius take-off's throat radius over the branch width (r/W); absent = the default. */
  radiusRatio?: number;
  /** A radius take-off's lengths; absent = where the sections put its joints. */
  tee?: DuctTeeLengths;
  vcd: boolean;
}

/** The tap in another style: its r/W and its tee go when it stops being a radius take-off. */
export function withTapStyle(start: DuctTapStart, style: DuctTapStyle, radiusRatio?: number): DuctTapStart {
  const { radiusRatio: was, tee, ...rest } = start;
  const ratio = radiusRatio ?? was;
  return { ...rest, style, ...(style === 'radius' && ratio !== undefined ? { radiusRatio: ratio } : {}), ...(style === 'radius' && tee ? { tee } : {}) };
}

/** A branch leaving one outlet of a split at the end of a parent run. */
export interface DuctSplitBranchStart {
  kind: 'split-branch';
  parentRunId: string;
  side: DuctSide;
  vcd: boolean;
}

/** Plenum faces a spigot can leave from (left = the +normal side of the run direction). */
export type DuctSpigotFace = 'left' | 'right' | 'end';

/**
 * A round branch leaving a spigot (spin-in or conical collar) on the plenum at
 * the end of a parent run. Side faces place it `alongMm` from the plenum's back
 * face; the end face places it `acrossMm` from the centre (+ toward the left).
 * It sits half way up the plenum.
 */
export interface DuctSpigotStart {
  kind: 'spigot';
  parentRunId: string;
  face: DuctSpigotFace;
  alongMm: number;
  acrossMm: number;
  style: Extract<DuctTapStyle, 'spin-in' | 'conical'>;
  vcd: boolean;
}

/** A plenum box ending the run: its path end is the centre of the box's far face. */
export interface DuctPlenumEnd {
  kind: 'plenum';
  widthMm: number;
  heightMm: number;
  lengthMm: number;
}

/** The run ends on an air terminal's spigot; with `flex`, its last leg is a flexible runout. */
export interface DuctTerminalEnd {
  kind: 'terminal';
  terminalId: string;
  portId: string;
  flex: boolean;
}

export type DuctEnd =
  | { kind: 'unit-port'; unitId: string; portId: string; connector: boolean }
  | DuctTapStart
  | DuctSplitBranchStart
  | DuctSpigotStart
  /**
   * `angleDeg`: a Y's outlets leave at 45° (a Y junction); absent, at 90°.
   * `share`: a divided-flow Y's splitter (drawings made before the smooth Y) —
   * the +1 side's share of the air as designed, which is its share of the
   * inlet's width (so each leg starts at the inlet's velocity). Absent, a 90°
   * Y is a smooth Y (ductSmoothY): each outlet on its own L bend, its throat
   * continuing the run's wall, its heel the throat offset by its width.
   * `taperLegs`: a divided-flow Y's legs reach their outlets' widths in their
   * bends (the heel on its own curve), where an outlet keeps the inlet's depth,
   * so no transition follows the legs; absent, each leg turns at its share of
   * the inlet and a transition inside the fitting takes it to its outlet.
   * `throatRatio`: a smooth Y's r/W (its throats' radius over each outlet's
   * width), written by every Y made since; absent (a plain Y drawn before),
   * the project's elbow proportions, its outlets kept at their own depth.
   */
  | { kind: 'split'; style: DuctSplitStyle; angleDeg?: 45; share?: number; taperLegs?: true; throatRatio?: number }
  | DuctPlenumEnd
  | DuctTerminalEnd
  | { kind: 'end-cap' }
  | DuctOpenEnd;

/**
 * An end left open. `orphaned`: what it hung from (or served) was deleted;
 * `gap`: pieces of the run were deleted here (ductCut), and what the gap was;
 * `socket` (a start): the section it was fed with, so a transition kept at the
 * start keeps its inlet.
 */
export interface DuctOpenEnd {
  kind: 'open';
  orphaned?: boolean;
  gap?: DuctGapRef;
  socket?: DuctLeg;
}

/**
 * A gap where pieces of a run were deleted, kept on each open end it left
 * until it is reconnected: the other end of the gap (a cut between two parts
 * of a run), the stretch deleted, and for a lone end (a take-off, a collar's
 * connector, a runout deleted) what it was connected to.
 */
export interface DuctGapRef {
  id: string;
  /** The other open end of the gap: its run, and which of that run's ends; null for a lone end. */
  partner: { runId: string; end: 'start' | 'end' } | null;
  /** The stretch deleted: its centreline (clear-bottom levels, as `path`) and one section per leg of it. */
  removed: { path: DuctPoint3[]; legs: DuctLeg[] } | null;
  /** A lone end: what it was connected to. */
  was: Exclude<DuctEnd, DuctOpenEnd> | null;
}

export interface DuctNodeOverride {
  elbowStyle?: 'radius' | 'square-vaned';
  centrelineRatio?: number;
  vaneType?: DuctVaneType;
  /** The taper of the transition starting at this node (degrees per side; the project's otherwise). */
  taperDeg?: number;
  /**
   * A crossover (ductCrossing.ts) starts or ends at this node: between a start and its end the run goes under (or
   * over) another duct, flattened to `heightMm` (the same area) where the room was short. The system resize keeps it.
   */
  crossing?: { side: 'under' | 'over'; role: 'start' | 'end'; heightMm?: number };
}

/**
 * How a duct system is sized by constant friction (equal friction, ASHRAE
 * Fundamentals ch. 21): the friction rate every section is sized at, linked to
 * the main's velocity at the system airflow (the one set last drives the
 * other), the velocity limits by part, and the airflow it was sized for. Kept
 * on the run off the unit's collar; a system without it was sized by the
 * life-cycle optimiser.
 */
export interface DuctSystemSizing {
  method: 'constant-friction';
  /** Which value the designer set: the other follows from it. */
  drive: 'velocity' | 'friction';
  /** Velocity in the main at the system airflow (m/s). */
  mainVelocityMs: number;
  frictionPaPerM: number;
  /** Upper limits (noise) by part: trunk (two or more terminals), branch (one), runout (flex). */
  maxVelocity: { trunk: number; branch: number; runout: number };
  fanSpeed: FanSpeed;
  /** Typed system airflow (m³/h); null = the unit's at the fan speed. */
  airflowM3h: number | null;
}

const FAN_SPEED_KEYS: readonly FanSpeed[] = ['p-hi', 'hi', 'me', 'lo'];

/**
 * A duct system's shape: rectangular throughout (shoe take-offs and Y splits;
 * a square-to-round before each terminal's runout; a round collar only for a
 * terminal too close beside a duct for a rectangular branch), a rectangular main with
 * round branches, round throughout (spiral after the collar's square-to-round),
 * or the optimiser's choice per stretch.
 */
export type DuctSystemShape = 'rectangular' | 'rect' | 'round' | 'optimal';
export const DUCT_SYSTEM_SHAPES: readonly DuctSystemShape[] = ['rectangular', 'rect', 'round', 'optimal'];

/**
 * How a duct system was first sized, kept on the run off the unit's collar
 * when its design is applied (Auto duct or Auto route) and never changed by
 * later resizes: the method, the fan speed and airflow it was designed for,
 * the main's velocity and friction as designed, the velocity limits, each
 * terminal's airflow, and the basis when it was sized by constant friction.
 * A life-cycle design has no basis; the record keeps what continuing it by
 * constant friction needs (its airflow and the main's friction rate).
 */
export interface DuctSizingRecord {
  method: 'constant-friction' | 'life-cycle';
  origin: 'auto-duct' | 'auto-route';
  /** The design's name as it was shown (layout, shape, method). */
  label: string | null;
  fanSpeed: FanSpeed;
  /** The system airflow it was designed for (m³/h) and where that came from. */
  airflowM3h: number | null;
  airflowSource: 'entered' | 'unit' | 'manufacturer' | null;
  /** The main's first section at that airflow, as designed. */
  mainVelocityMs: number | null;
  mainFrictionPaPerM: number | null;
  maxVelocity: { trunk: number; branch: number; runout: number };
  /** Constant friction: the basis it was sized at (linked at the main's airflow). */
  basis: DuctSystemSizing | null;
  /** Each terminal's airflow as designed (m³/h); `fixed` = set on it, else an equal share. */
  terminals: Array<{ terminalId: string; airflowM3h: number; fixed: boolean }>;
  /** When it was applied (ISO 8601); absent until then. */
  designedAt?: string;
  /** The shape it was designed in: re-designs keep it (absent on systems designed before it was kept). */
  shape?: DuctSystemShape;
}

/** A run's choice at one wall penetration: a fire damper there or not (absent = the project policy). */
export interface DuctPenetrationOverride {
  fireDamper?: boolean;
}

/** The stored overrides, or undefined when there are none. */
export function readDuctPenetrationOverrides(value: unknown): Record<string, DuctPenetrationOverride> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, DuctPenetrationOverride> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!/^.+:\d+$/.test(key) || !entry || typeof entry !== 'object') continue;
    const fireDamper = (entry as { fireDamper?: unknown }).fireDamper;
    if (typeof fireDamper === 'boolean') out[key] = { fireDamper };
  }
  return Object.keys(out).length ? out : undefined;
}

export type DuctInlineKind = 'damper' | 'access-door' | 'attenuator';

/** Catalogue lengths of a sound attenuator (mm); 900 by default. */
export const DUCT_ATTENUATOR_LENGTHS_MM = [600, 900, 1200, 1500] as const;

/**
 * An accessory set into a leg's straight: a volume damper, an access door (a
 * straight section carrying the door) or a sound attenuator. Its centre is
 * `stationMm` along the leg from the leg's start.
 */
export interface DuctInlineAccessory {
  /** Unique on the run ("i1", "i2", …): the accessory's segment key is `inline:<id>`. */
  id: string;
  kind: DuctInlineKind;
  legIndex: number;
  stationMm: number;
  /**
   * An attenuator's length (mm), or an access door's section where it is longer than the door asks (it takes up a
   * piece of duct too short to make). A volume damper takes its own.
   */
  lengthMm?: number;
  /** An access door's size (square, mm), when not the one its duct's face takes. */
  doorMm?: number;
}

/** Tolerant reader of a run's inline accessories (none when absent or unreadable). */
export function readDuctInlineAccessories(value: unknown): DuctInlineAccessory[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: DuctInlineAccessory[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Record<string, unknown>;
    const kind = candidate.kind;
    if (kind !== 'damper' && kind !== 'access-door' && kind !== 'attenuator') continue;
    const id = typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id.trim() : null;
    if (!id || seen.has(id) || !finite(candidate.legIndex) || !finite(candidate.stationMm)) continue;
    const legIndex = Math.round(candidate.legIndex);
    if (legIndex < 0 || candidate.stationMm < 0) continue;
    seen.add(id);
    out.push({
      id, kind, legIndex, stationMm: candidate.stationMm,
      ...(kind === 'attenuator' && finite(candidate.lengthMm) && candidate.lengthMm >= 300 && candidate.lengthMm <= 3000 ? { lengthMm: candidate.lengthMm } : {}),
      ...(kind === 'access-door' && finite(candidate.doorMm) && candidate.doorMm >= 100 && candidate.doorMm <= 600 ? { doorMm: candidate.doorMm } : {}),
      ...(kind === 'access-door' && finite(candidate.lengthMm) && candidate.lengthMm >= 100 && candidate.lengthMm <= 3000 ? { lengthMm: candidate.lengthMm } : {}),
    });
  }
  return out.length ? out : undefined;
}

/** A new accessory id on a run ("i<n>", one past the highest). */
export function nextInlineId(inline: readonly DuctInlineAccessory[] | undefined): string {
  const highest = (inline ?? []).reduce((max, item) => Math.max(max, Number(/^i(\d+)$/.exec(item.id)?.[1] ?? 0)), 0);
  return `i${highest + 1}`;
}

export interface DuctRunSpec {
  version: 1;
  service: DuctService;
  construction: DuctConstruction;
  /** Plan XY of the centreline, z = level of the duct's CLEAR (inside) bottom (mm). */
  path: DuctPoint3[];
  /** One clear section per leg (path.length − 1). */
  legs: DuctLeg[];
  insulationThicknessMm: number;
  /** The thickness it was to carry, where there was no room for it (insulationChange.ts); absent: it has what it was given. */
  insulationWantedMm?: number;
  /** Static pressure class (Pa); null = the project setting for the service. */
  pressureClassPa: number | null;
  /** Joint system override; null = the project setting. */
  jointSystem: DuctJointSystem | null;
  /** Sheet thickness chosen for the run (must be stocked and ≥ the SMACNA minimum); null = automatic. */
  gaugeOverrideMm?: number | null;
  start: DuctEnd;
  end: DuctEnd;
  /** Keyed by path node index. */
  nodeOverrides: Record<string, DuctNodeOverride>;
  locked: boolean;
  /** The system's constant-friction basis (on the run off the unit's collar only). */
  sizing?: DuctSystemSizing;
  /** How the system was first sized (on the run off the unit's collar only; never changed by a resize). */
  initialSizing?: DuctSizingRecord;
  /**
   * The run's own choices at its wall penetrations, keyed `${wallId}:${n}` (the
   * n-th time it crosses that wall). Only overrides are kept: a crossing not
   * listed follows the project's fire-damper policy. The penetrations
   * themselves are derived from the walls every time the run is planned.
   */
  penetrations?: Record<string, DuctPenetrationOverride>;
  /** Accessories set into the legs' straights (volume dampers, access doors, sound attenuators). */
  inline?: DuctInlineAccessory[];
  /**
   * A packaged unit's connection: its first legs, from the unit's own opening to its collar in the void
   * (packagedDuctConnection.ts), of the sections the unit fixes (the collar's on the roof, the void's below the
   * transition in its drop). The sizes start where it ends.
   */
  leadLegs?: number;
  /** Read from the old straight-stub format (no connector, no end cap). */
  legacy?: boolean;
}

export const DUCT_RUN_SUBTYPE = 'duct-run';
/** Plan/3D allowance around the sheet for flanges when sizing the element envelope (mm). */
const ENVELOPE_FLANGE_MARGIN_MM = 45;

export function isDuctElement(element: Pick<HvacElement, 'type'>): boolean {
  return element.type === 'duct';
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readNumber(value: unknown, fallback: number): number {
  if (finite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function readPoint2(value: unknown): Point2D | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as { x?: unknown; y?: unknown };
  const x = readNumber(candidate.x, Number.NaN);
  const y = readNumber(candidate.y, Number.NaN);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function readPoint3(value: unknown, fallbackZ: number): DuctPoint3 | null {
  const point = readPoint2(value);
  if (!point) return null;
  const z = readNumber((value as { z?: unknown }).z, fallbackZ);
  return { ...point, z };
}

function dedupe(points: DuctPoint3[]): DuctPoint3[] {
  const out: DuctPoint3[] = [];
  for (const point of points) {
    const previous = out[out.length - 1];
    if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z) > 0.01) out.push(point);
  }
  return out;
}

/** A tee's lengths, what is sound of them. */
function readTee(value: unknown): { tee?: DuctTeeLengths } {
  if (!value || typeof value !== 'object') return {};
  const candidate = value as Record<string, unknown>;
  const tee: DuctTeeLengths = {};
  for (const key of ['beforeMm', 'afterMm', 'branchMm'] as const) {
    const length = candidate[key];
    if (finite(length) && length > 0) tee[key] = length;
  }
  return Object.keys(tee).length ? { tee } : {};
}

function readEnd(value: unknown): DuctEnd {
  if (!value || typeof value !== 'object') return { kind: 'open' };
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === 'unit-port' && typeof candidate.unitId === 'string' && typeof candidate.portId === 'string') {
    return { kind: 'unit-port', unitId: candidate.unitId, portId: candidate.portId, connector: candidate.connector !== false };
  }
  const side: DuctSide = candidate.side === -1 ? -1 : 1;
  if (candidate.kind === 'tap' && typeof candidate.parentRunId === 'string' && finite(candidate.stationMm)) {
    return {
      kind: 'tap', parentRunId: candidate.parentRunId,
      legIndex: finite(candidate.legIndex) ? Math.max(0, Math.round(candidate.legIndex)) : 0,
      stationMm: candidate.stationMm, side,
      style: TAP_STYLES.includes(candidate.style as DuctTapStyle) ? candidate.style as DuctTapStyle : 'shoe-45',
      ...(candidate.style === 'radius' && finite(candidate.radiusRatio) ? { radiusRatio: candidate.radiusRatio } : {}),
      ...(candidate.style === 'radius' ? readTee(candidate.tee) : {}),
      vcd: candidate.vcd !== false,
    };
  }
  if (candidate.kind === 'split-branch' && typeof candidate.parentRunId === 'string') {
    return { kind: 'split-branch', parentRunId: candidate.parentRunId, side, vcd: candidate.vcd !== false };
  }
  if (candidate.kind === 'spigot' && typeof candidate.parentRunId === 'string') {
    return {
      kind: 'spigot', parentRunId: candidate.parentRunId,
      face: candidate.face === 'right' || candidate.face === 'end' ? candidate.face : 'left',
      alongMm: readNumber(candidate.alongMm, 0), acrossMm: readNumber(candidate.acrossMm, 0),
      style: candidate.style === 'conical' ? 'conical' : 'spin-in', vcd: candidate.vcd !== false,
    };
  }
  if (candidate.kind === 'split') {
    const style: DuctSplitStyle = candidate.style === 'bullhead' || candidate.style === 'wye' ? candidate.style : 'y';
    const share = typeof candidate.share === 'number' && Number.isFinite(candidate.share) ? candidate.share : undefined;
    const throatRatio = typeof candidate.throatRatio === 'number' && Number.isFinite(candidate.throatRatio) ? candidate.throatRatio : undefined;
    return splitEnd(style, style === 'y' && candidate.angleDeg === 45 ? 45 : 90, share, candidate.taperLegs === true, throatRatio);
  }
  if (candidate.kind === 'plenum') {
    return {
      kind: 'plenum',
      widthMm: Math.max(100, readNumber(candidate.widthMm, 800)),
      heightMm: Math.max(100, readNumber(candidate.heightMm, 350)),
      lengthMm: Math.max(100, readNumber(candidate.lengthMm, 500)),
    };
  }
  if (candidate.kind === 'terminal' && typeof candidate.terminalId === 'string') {
    return { kind: 'terminal', terminalId: candidate.terminalId, portId: typeof candidate.portId === 'string' ? candidate.portId : 'spigot', flex: candidate.flex !== false };
  }
  if (candidate.kind === 'end-cap') return { kind: 'end-cap' };
  const gap = readGapRef(candidate.gap);
  const socket = candidate.socket && typeof candidate.socket === 'object' ? readLeg(candidate.socket, { widthMm: 300, heightMm: 200 }) : null;
  return { kind: 'open', ...(candidate.orphaned === true ? { orphaned: true } : {}), ...(gap ? { gap } : {}), ...(socket ? { socket } : {}) };
}

function readGapRef(value: unknown): DuctGapRef | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const partnerRaw = raw.partner as Record<string, unknown> | null | undefined;
  const partner = partnerRaw && typeof partnerRaw.runId === 'string' && (partnerRaw.end === 'start' || partnerRaw.end === 'end')
    ? { runId: partnerRaw.runId, end: partnerRaw.end as 'start' | 'end' } : null;
  const removedRaw = raw.removed as Record<string, unknown> | null | undefined;
  const removedPath = removedRaw && Array.isArray(removedRaw.path)
    ? removedRaw.path.map((point) => readPoint3(point, 0)).filter((point): point is DuctPoint3 => point !== null) : [];
  const removedLegs = removedRaw && Array.isArray(removedRaw.legs) ? removedRaw.legs.map((leg) => readLeg(leg, { widthMm: 300, heightMm: 200 })) : [];
  const removed = removedPath.length >= 2 && removedLegs.length === removedPath.length - 1 ? { path: removedPath, legs: removedLegs } : null;
  const wasEnd = raw.was ? readEnd({ ...(raw.was as Record<string, unknown>), gap: undefined }) : null;
  return { id: raw.id, partner, removed, was: wasEnd && wasEnd.kind !== 'open' ? wasEnd : null };
}

/** The parent run a branch hangs from, if any. */
export function ductParentRunId(spec: Pick<DuctRunSpec, 'start'>): string | null {
  return spec.start.kind === 'tap' || spec.start.kind === 'split-branch' || spec.start.kind === 'spigot' ? spec.start.parentRunId : null;
}

function readLeg(value: unknown, fallback: DuctLeg): DuctLeg {
  if (!value || typeof value !== 'object') return fallback;
  const candidate = value as { widthMm?: unknown; heightMm?: unknown; diameterMm?: unknown };
  if (finite(candidate.diameterMm) && candidate.diameterMm > 0) return roundLeg(Math.max(50, candidate.diameterMm));
  return {
    widthMm: Math.max(40, readNumber(candidate.widthMm, fallback.widthMm)),
    heightMm: Math.max(40, readNumber(candidate.heightMm, fallback.heightMm)),
  };
}

/** The stored sizing basis, or undefined when absent or unusable. */
export function readDuctSystemSizing(value: unknown): DuctSystemSizing | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (record.method !== 'constant-friction') return undefined;
  const positive = (raw: unknown, fallback: number, low: number, high: number) => {
    const number = readNumber(raw, fallback);
    return Math.min(high, Math.max(low, Number.isFinite(number) && number > 0 ? number : fallback));
  };
  const limits = (record.maxVelocity && typeof record.maxVelocity === 'object' ? record.maxVelocity : {}) as Record<string, unknown>;
  const airflow = readNumber(record.airflowM3h, Number.NaN);
  return {
    method: 'constant-friction',
    drive: record.drive === 'velocity' ? 'velocity' : 'friction',
    mainVelocityMs: positive(record.mainVelocityMs, 4, 0.5, 20),
    frictionPaPerM: positive(record.frictionPaPerM, 0.8, 0.05, 10),
    maxVelocity: {
      trunk: positive(limits.trunk, 5, 0.5, 20),
      branch: positive(limits.branch, 4, 0.5, 20),
      runout: positive(limits.runout, 3, 0.5, 20),
    },
    fanSpeed: FAN_SPEED_KEYS.includes(record.fanSpeed as FanSpeed) ? record.fanSpeed as FanSpeed : 'hi',
    airflowM3h: Number.isFinite(airflow) && airflow > 0 ? airflow : null,
  };
}

/** The stored first-sizing record, or undefined when absent or unusable (a corrupt field is dropped, never thrown). */
export function readDuctSizingRecord(value: unknown): DuctSizingRecord | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (record.method !== 'constant-friction' && record.method !== 'life-cycle') return undefined;
  const positiveOrNull = (raw: unknown) => (finite(raw) && raw > 0 ? raw : null);
  const limits = (record.maxVelocity && typeof record.maxVelocity === 'object' ? record.maxVelocity : {}) as Record<string, unknown>;
  const limit = (raw: unknown, fallback: number) => (finite(raw) && raw > 0 ? Math.min(20, raw) : fallback);
  const terminals = (Array.isArray(record.terminals) ? record.terminals : []).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const candidate = entry as Record<string, unknown>;
    if (typeof candidate.terminalId !== 'string' || !finite(candidate.airflowM3h) || candidate.airflowM3h < 0) return [];
    return [{ terminalId: candidate.terminalId, airflowM3h: candidate.airflowM3h, fixed: candidate.fixed === true }];
  });
  const source = record.airflowSource;
  return {
    method: record.method,
    origin: record.origin === 'auto-route' ? 'auto-route' : 'auto-duct',
    label: typeof record.label === 'string' ? record.label : null,
    fanSpeed: FAN_SPEED_KEYS.includes(record.fanSpeed as FanSpeed) ? record.fanSpeed as FanSpeed : 'hi',
    airflowM3h: positiveOrNull(record.airflowM3h),
    airflowSource: source === 'entered' || source === 'unit' || source === 'manufacturer' ? source : null,
    mainVelocityMs: positiveOrNull(record.mainVelocityMs),
    mainFrictionPaPerM: positiveOrNull(record.mainFrictionPaPerM),
    maxVelocity: { trunk: limit(limits.trunk, 5), branch: limit(limits.branch, 4), runout: limit(limits.runout, 3) },
    basis: readDuctSystemSizing(record.basis) ?? null,
    terminals,
    ...(typeof record.designedAt === 'string' && !Number.isNaN(Date.parse(record.designedAt)) ? { designedAt: record.designedAt } : {}),
    ...(DUCT_SYSTEM_SHAPES.includes(record.shape as DuctSystemShape) ? { shape: record.shape as DuctSystemShape } : {}),
  };
}

function readJointSystem(value: unknown): DuctJointSystem | null {
  return value === 'auto' || value === 'tdc' || value === 'ductmate' || value === 'angle-flange' ? value : null;
}

/** The old straight GI stub (giDuctModel): outer size, BOD elevation, one leg. */
function readLegacyStub(element: Pick<HvacElement, 'elevation' | 'position' | 'width' | 'depth' | 'properties'>): DuctRunSpec | null {
  const properties = element.properties;
  const raw = Array.isArray(properties.routePoints) ? properties.routePoints : [];
  const wall = Math.min(2, Math.max(0.8, readNumber(properties.wallThicknessMm, 1)));
  const outerWidth = Math.max(40, readNumber(properties.outerWidthMm, readNumber(properties.ductWidthMm, 220)));
  const outerHeight = Math.max(40, readNumber(properties.outerHeightMm, readNumber(properties.ductHeightMm, 140)));
  // The old tool stored the outside bottom of the sheet as the element elevation.
  const clearBottom = element.elevation + wall;
  let path = dedupe(raw.map((point) => readPoint3(point, clearBottom)).filter((point): point is DuctPoint3 => point !== null)
    .map((point) => ({ ...point, z: clearBottom })));
  if (path.length < 2) {
    const centreY = element.position.y + element.depth / 2;
    path = [
      { x: element.position.x, y: centreY, z: clearBottom },
      { x: element.position.x + element.width, y: centreY, z: clearBottom },
    ];
  }
  const leg = { widthMm: Math.max(20, outerWidth - 2 * wall), heightMm: Math.max(20, outerHeight - 2 * wall) };
  const start = properties.startConnection as { sourceElementId?: unknown; sourceOpeningKind?: unknown } | undefined;
  const service: DuctService = properties.ductKind === 'return' ? 'return' : 'supply';
  return {
    version: 1,
    service,
    construction: 'gi-bare',
    path,
    legs: path.slice(1).map(() => ({ ...leg })),
    insulationThicknessMm: 0,
    pressureClassPa: null,
    jointSystem: null,
    start: typeof start?.sourceElementId === 'string'
      ? { kind: 'unit-port', unitId: start.sourceElementId, portId: start.sourceOpeningKind === 'return' ? 'return' : 'supply', connector: false }
      : { kind: 'open' },
    end: { kind: 'open' },
    nodeOverrides: {},
    locked: false,
    legacy: true,
  };
}

/** Tolerant reader: a corrupt record never throws; null only for non-duct elements. */
export function readDuctRunSpec(
  element: Pick<HvacElement, 'type' | 'elevation' | 'position' | 'width' | 'depth' | 'properties'>,
): DuctRunSpec | null {
  if (!isDuctElement(element)) return null;
  const record = element.properties.ductRun as Record<string, unknown> | undefined;
  if (!record || typeof record !== 'object' || record.version !== 1) return readLegacyStub(element);
  const path = dedupe((Array.isArray(record.path) ? record.path : [])
    .map((point) => readPoint3(point, element.elevation))
    .filter((point): point is DuctPoint3 => point !== null));
  if (path.length < 2) return readLegacyStub(element);
  const rawLegs = Array.isArray(record.legs) ? record.legs : [];
  const firstLeg = readLeg(rawLegs[0], { widthMm: 300, heightMm: 200 });
  const legs = path.slice(1).map((_, index) => readLeg(rawLegs[index], index > 0 ? readLeg(rawLegs[index - 1], firstLeg) : firstLeg));
  const overrides: Record<string, DuctNodeOverride> = {};
  if (record.nodeOverrides && typeof record.nodeOverrides === 'object') {
    for (const [key, value] of Object.entries(record.nodeOverrides as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const candidate = value as Record<string, unknown>;
      const override: DuctNodeOverride = {};
      if (candidate.elbowStyle === 'radius' || candidate.elbowStyle === 'square-vaned') override.elbowStyle = candidate.elbowStyle;
      if (finite(candidate.centrelineRatio)) override.centrelineRatio = candidate.centrelineRatio;
      if (typeof candidate.vaneType === 'string' && candidate.vaneType in DUCT_VANES) override.vaneType = candidate.vaneType as DuctVaneType;
      if (finite(candidate.taperDeg) && candidate.taperDeg >= 5 && candidate.taperDeg <= 45) override.taperDeg = candidate.taperDeg;
      const crossing = candidate.crossing as Record<string, unknown> | undefined;
      if (crossing && (crossing.side === 'under' || crossing.side === 'over') && (crossing.role === 'start' || crossing.role === 'end')) {
        override.crossing = { side: crossing.side, role: crossing.role, ...(finite(crossing.heightMm) && crossing.heightMm > 0 ? { heightMm: crossing.heightMm } : {}) };
      }
      overrides[key] = override;
    }
  }
  const sizing = readDuctSystemSizing(record.sizing);
  const initialSizing = readDuctSizingRecord(record.initialSizing);
  const penetrations = readDuctPenetrationOverrides(record.penetrations);
  const inline = readDuctInlineAccessories(record.inline);
  return {
    version: 1,
    service: record.service === 'return' ? 'return' : 'supply',
    construction: record.construction === 'gi-nbr' || record.construction === 'pid' ? record.construction : 'gi-bare',
    path,
    legs,
    insulationThicknessMm: Math.max(0, readNumber(record.insulationThicknessMm, 0)),
    ...(finite(record.insulationWantedMm) && record.insulationWantedMm > 0 ? { insulationWantedMm: record.insulationWantedMm } : {}),
    pressureClassPa: finite(record.pressureClassPa) ? record.pressureClassPa : null,
    jointSystem: readJointSystem(record.jointSystem),
    ...(finite(record.gaugeOverrideMm) && record.gaugeOverrideMm > 0 ? { gaugeOverrideMm: record.gaugeOverrideMm } : {}),
    start: readEnd(record.start),
    end: readEnd(record.end),
    nodeOverrides: overrides,
    locked: record.locked === true,
    ...(sizing ? { sizing } : {}),
    ...(initialSizing ? { initialSizing } : {}),
    ...(penetrations ? { penetrations } : {}),
    ...(inline ? { inline } : {}),
    ...(finite(record.leadLegs) && record.leadLegs >= 1 && record.leadLegs <= legs.length ? { leadLegs: Math.round(record.leadLegs) } : {}),
  };
}

/** Flange projection beyond the sheet used for plan footprints (mm). */
const FOOTPRINT_FLANGE_MM = 30;

/**
 * Plan footprint of a run, one axis-aligned box per leg (each box reaches half a
 * width past its nodes, which covers the elbow at the corner). Null for the old
 * straight stubs, whose consumers keep using the element bounding box exactly
 * as before.
 */
export function ductRunLegFootprintsMm(
  element: Pick<HvacElement, 'type' | 'elevation' | 'position' | 'width' | 'depth' | 'properties'>,
): Array<{ minX: number; minY: number; maxX: number; maxY: number }> | null {
  const spec = readDuctRunSpec(element);
  if (!spec || spec.legacy) return null;
  return spec.legs.map((leg, index) => {
    const a = spec.path[index]!;
    const b = spec.path[index + 1]!;
    const half = leg.widthMm / 2 + FOOTPRINT_FLANGE_MM + spec.insulationThicknessMm;
    return {
      minX: Math.min(a.x, b.x) - half,
      minY: Math.min(a.y, b.y) - half,
      maxX: Math.max(a.x, b.x) + half,
      maxY: Math.max(a.y, b.y) + half,
    };
  });
}

export type DuctRunElementInput =Omit<Partial<HvacElement>, 'id'> & Pick<
  HvacElement,
  'type' | 'position' | 'width' | 'depth' | 'height' | 'elevation' | 'mountType' | 'label'
> & { id?: string };

/**
 * Element for a run. position/width/depth/elevation/height are the envelope
 * (sheet + flanges + insulation) so bounding-box consumers stay honest.
 */
export function buildDuctRunElement(spec: DuctRunSpec, options: { id?: string; label?: string } = {}): DuctRunElementInput {
  const maxHalf = Math.max(...spec.legs.map((leg) => Math.max(leg.widthMm, leg.heightMm))) / 2;
  const margin = maxHalf + ENVELOPE_FLANGE_MARGIN_MM + spec.insulationThicknessMm;
  const xs = spec.path.map((point) => point.x);
  const ys = spec.path.map((point) => point.y);
  const minZ = Math.min(...spec.path.map((point) => point.z));
  const maxTop = Math.max(...spec.path.map((point, index) => point.z + (spec.legs[Math.min(index, spec.legs.length - 1)]?.heightMm ?? 0)));
  const outside = ENVELOPE_FLANGE_MARGIN_MM + spec.insulationThicknessMm;
  const { legacy: _legacy, ...persisted } = spec;
  return {
    ...(options.id ? { id: options.id } : {}),
    type: 'duct',
    category: 'accessory',
    subtype: DUCT_RUN_SUBTYPE,
    modelLabel: 'Duct run',
    position: { x: Math.min(...xs) - margin, y: Math.min(...ys) - margin },
    rotation: 0,
    width: Math.max(1, Math.max(...xs) - Math.min(...xs) + 2 * margin),
    depth: Math.max(1, Math.max(...ys) - Math.min(...ys) + 2 * margin),
    height: Math.max(1, maxTop - minZ + 2 * outside),
    elevation: minZ - outside,
    mountType: 'ceiling',
    label: options.label ?? (spec.service === 'supply' ? 'Supply duct' : 'Return duct'),
    supplyZoneRatio: 0,
    properties: { ductRun: persisted, ductKind: spec.service },
  };
}

/** A divided-flow Y's splitter keeps each leg at least this share of the inlet (the rest is a bullhead's job). */
export const SPLIT_SHARE_LIMITS = { min: 0.05, max: 0.95 } as const;

/** A smooth Y's r/W is made from 0.25 to 1.5 (ductSmoothY's SMOOTH_Y), kept to two places. */
const THROAT_RATIO_LIMITS = { min: 0.25, max: 1.5 } as const;

/**
 * A split end of `style`; a Y leaving at `angle` (only a Y junction's 45° is
 * stored) with its splitter at `share` (a Y's only: the +1 side's share of the
 * air, kept within SPLIT_SHARE_LIMITS); a smooth Y (a 90° Y without a
 * splitter) with its throats at `throatRatio` (r/W).
 */
export function splitEnd(style: DuctSplitStyle, angle: DuctSplitAngle = 90, share?: number | null, taperLegs = false, throatRatio?: number | null): Extract<DuctEnd, { kind: 'split' }> {
  const end: Extract<DuctEnd, { kind: 'split' }> = style === 'y' && angle === 45 ? { kind: 'split', style, angleDeg: 45 } : { kind: 'split', style };
  const divided = style === 'y' && share !== undefined && share !== null && Number.isFinite(share);
  if (style === 'y' && angle === 90 && !divided && throatRatio !== undefined && throatRatio !== null && Number.isFinite(throatRatio)) {
    return { ...end, throatRatio: Math.round(Math.min(THROAT_RATIO_LIMITS.max, Math.max(THROAT_RATIO_LIMITS.min, throatRatio)) * 100) / 100 };
  }
  if (style !== 'y' || share === undefined || share === null || !Number.isFinite(share)) return end;
  const shared = { ...end, share: Math.round(Math.min(SPLIT_SHARE_LIMITS.max, Math.max(SPLIT_SHARE_LIMITS.min, share)) * 1000) / 1000 };
  // (Tapered legs: a divided-flow Y at 90° only.)
  return taperLegs && angle === 90 ? { ...shared, taperLegs: true } : shared;
}

/** A smooth Y's end: a 90° Y without a splitter (a plain Y drawn before the smooth Y reads as one). */
export function isSmoothYEnd(end: DuctEnd): end is Extract<DuctEnd, { kind: 'split' }> {
  return end.kind === 'split' && end.style === 'y' && end.angleDeg !== 45 && end.share === undefined;
}

/** The angle a run's split outlets leave at (90° for an end that is no split). */
export function splitAngleOf(end: DuctEnd): DuctSplitAngle {
  if (end.kind !== 'split') return 90;
  return end.style === 'wye' || (end.style === 'y' && end.angleDeg === 45) ? 45 : 90;
}
