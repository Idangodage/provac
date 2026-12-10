/**
 * Smart connection-port state for HVAC equipment, air terminals, and drain
 * terminations — used both at startup (bare indoor/outdoor units & diffusers)
 * and after Auto-Route (inspecting connected runs or connecting newly added
 * units/terminals without menu hunting).
 *
 * Pure: derives directly from the authoritative air-port, refrigerant-bundle,
 * and condensate-port resolvers so every coordinate and connection check
 * matches the underlying routing engines to the millimetre.
 */
import type { HvacElement, Point2D } from '../../../types';

import { drainDrawStarts, type DrainDrawStart } from './condensate/condensateDrawRoute';
import { getIndoorUnitDrainPort } from './condensate/condensatePorts';
import type { CondensateDesignSettings } from './condensate/condensateSettings';
import { isCondensateGully, isCondensatePipe, readCondensateGullySpec, readCondensatePipeSpec } from './condensate/condensateTypes';
import { ductSectionText, tubeText } from './drawSpec';
import { listAirPorts, type DuctAirPort } from './duct/ductAirPorts';
import { isDuctTerminalElement, listTerminalPorts } from './duct/ductTerminals';
import { isDuctElement, readDuctRunSpec, roundLeg, type DuctService } from './duct/ductTypes';
import { HVAC_SERVICE_COLORS } from './hvacServiceColors';
import {
  getRefrigerantPipeBundleSnapTargets,
  isRefrigerantPipeElementType,
  resolveRefrigerantPipePairSpec,
  resolveRefrigerantPipeSpec,
  type RefrigerantPipeBundleConnection,
  type RefrigerantPipeLineMode,
} from './refrigerantPipePairModel';
import type { HvacUnitSystem } from './units/hvacUnits';

export type SmartPortDomain = 'duct' | 'terminal' | 'refrigerant' | 'condensate';

export type SmartPortLaunch =
  | { kind: 'duct-collar'; unitId: string; portId: string; service: DuctService }
  | { kind: 'duct-extend'; runId: string; end: 'start' | 'end'; service: DuctService }
  | { kind: 'duct-terminal'; terminalId: string; portId: string; service: DuctService; diameterMm: number }
  | { kind: 'refrigerant'; bundle: RefrigerantPipeBundleConnection; lineMode: RefrigerantPipeLineMode }
  | { kind: 'drain-unit'; start: Extract<DrainDrawStart, { kind: 'unit' }> }
  | { kind: 'drain-extend'; gapId: string }
  | { kind: 'drain-arm' };

export interface SmartConnectionPort {
  id: string;
  elementId: string;
  domain: SmartPortDomain;
  service: 'supply' | 'return' | 'pair' | 'gas' | 'liquid' | 'drain';
  /** Short badge text on the canvas grip ("SA", "RA", "Ø200", "G+L", "CD"). */
  badge: string;
  /** Concise label for the top context bar ("Supply", "Return", "Pipes", "Drain"). */
  shortLabel: string;
  /** Spec summary ("674×164", "Ø200", "15.88+9.52", "VP25"). */
  specLabel: string;
  /** Full accessible tooltip explaining what a click does. */
  tooltip: string;
  /** Accent stroke/dot colour from the plan's service palette. */
  color: string;
  /** Exact world-space stub/collar/spigot point (mm). */
  point: Point2D;
  /** Outward unit vector in plan (mm) so badges offset clear of the body. */
  outward: Point2D;
  /** Connected run element IDs (empty = bare / ready to draw). */
  connectedIds: string[];
  /** Action triggered when clicking an unconnected (or partially connected) port. */
  launch: SmartPortLaunch | null;
}

function unitVector(vec: Point2D, fallback: Point2D = { x: 1, y: 0 }): Point2D {
  const length = Math.hypot(vec.x, vec.y);
  return length > 1e-6 ? { x: vec.x / length, y: vec.y / length } : fallback;
}

function findConnectedRefrigerantPipes(
  unitId: string,
  bundle: RefrigerantPipeBundleConnection,
  scene: readonly HvacElement[],
): { gasIds: string[]; liquidIds: string[]; allIds: string[] } {
  const gasIds: string[] = [];
  const liquidIds: string[] = [];
  const allIds = new Set<string>();
  const near = (a: Point2D | undefined, b: Point2D, tol = 18) =>
    Boolean(a && Math.hypot(a.x - b.x, a.y - b.y) <= tol);

  for (const element of scene) {
    if (!isRefrigerantPipeElementType(element.type)) continue;
    if (element.type === 'refrigerant-pipe-pair') {
      const spec = resolveRefrigerantPipePairSpec(element.properties);
      const matchesRef =
        spec.startBundleConnection?.sourceElementId === unitId ||
        spec.endBundleConnection?.sourceElementId === unitId;
      const route = Array.isArray(element.properties.routePoints)
        ? (element.properties.routePoints as Point2D[])
        : [];
      const matchesGeom =
        near(route[0], bundle.point, 28) || near(route[route.length - 1], bundle.point, 28);
      if (matchesRef || matchesGeom) {
        gasIds.push(element.id);
        liquidIds.push(element.id);
        allIds.add(element.id);
      }
      continue;
    }
    const spec = resolveRefrigerantPipeSpec(element.properties);
    const route = Array.isArray(element.properties.routePoints)
      ? (element.properties.routePoints as Point2D[])
      : [];
    const targetPt = spec.lineKind === 'liquid' ? bundle.liquidPoint : bundle.gasPoint;
    const matchesRef =
      spec.startConnection?.sourceElementId === unitId ||
      spec.endConnection?.sourceElementId === unitId;
    const matchesGeom =
      near(route[0], targetPt, 24) || near(route[route.length - 1], targetPt, 24);
    if (matchesRef || matchesGeom) {
      if (spec.lineKind === 'liquid') liquidIds.push(element.id);
      else gasIds.push(element.id);
      allIds.add(element.id);
    }
  }
  return { gasIds, liquidIds, allIds: [...allIds] };
}

function airCollarPortDescriptor(
  port: DuctAirPort,
  scene: readonly HvacElement[],
  system: HvacUnitSystem,
): SmartConnectionPort {
  const connected = scene.filter((candidate) => {
    if (!isDuctElement(candidate)) return false;
    const start = readDuctRunSpec(candidate)?.start;
    return start?.kind === 'unit-port' && start.unitId === port.unitId && start.portId === port.portId;
  });
  const connectedIds = connected.map((run) => run.id);
  const openRun = connected.length === 1 && readDuctRunSpec(connected[0]!)?.end.kind === 'open'
    ? connected[0]!
    : null;
  const specText = ductSectionText(
    port.diameterMm ? roundLeg(port.diameterMm) : { widthMm: port.widthMm, heightMm: port.heightMm },
    system,
  ).replace(/^(Rect|Round) /, '');
  const isSupply = port.kind === 'supply';
  const color = isSupply ? HVAC_SERVICE_COLORS.supply.stroke : HVAC_SERVICE_COLORS.return.stroke;
  const serviceName = isSupply ? 'Supply' : 'Return';
  const badge = isSupply ? 'SA' : 'RA';
  // Can launch when bare OR when the collar's run still ends open (continues it).
  const launch: SmartPortLaunch | null = connectedIds.length === 0
    ? { kind: 'duct-collar', unitId: port.unitId, portId: port.portId, service: port.kind }
    : openRun
      ? { kind: 'duct-extend', runId: openRun.id, end: 'end', service: port.kind }
      : null;
  return {
    id: `air:${port.unitId}:${port.portId}`,
    elementId: port.unitId,
    domain: 'duct',
    service: port.kind,
    badge,
    shortLabel: `${serviceName} duct`,
    specLabel: specText,
    tooltip: connectedIds.length === 0
      ? `Draw ${serviceName.toLowerCase()} duct from collar (${specText})`
      : openRun
        ? `Continue open ${serviceName.toLowerCase()} duct (${specText})`
        : `${serviceName} duct connected (${specText}) — click to select run`,
    color,
    point: { x: port.lip.x, y: port.lip.y },
    outward: unitVector(port.normal, isSupply ? { x: 0, y: -1 } : { x: 0, y: 1 }),
    connectedIds: openRun ? [] : connectedIds,
    launch,
  };
}

function terminalSpigotPortDescriptor(
  element: HvacElement,
  port: DuctAirPort,
  scene: readonly HvacElement[],
  system: HvacUnitSystem,
): SmartConnectionPort {
  const connectedIds = scene
    .filter((candidate) => {
      if (!isDuctElement(candidate)) return false;
      const end = readDuctRunSpec(candidate)?.end;
      return end?.kind === 'terminal' && end.terminalId === port.unitId && end.portId === port.portId;
    })
    .map((run) => run.id);
  const diameterMm = port.diameterMm ?? port.widthMm;
  const specText = ductSectionText(roundLeg(diameterMm), system).replace(/^Round /, '');
  const isSupply = port.kind === 'supply';
  const color = isSupply ? HVAC_SERVICE_COLORS.supply.stroke : HVAC_SERVICE_COLORS.return.stroke;
  const center = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const fromCenter = { x: port.lip.x - center.x, y: port.lip.y - center.y };
  const outward = Math.hypot(fromCenter.x, fromCenter.y) > 2
    ? unitVector(fromCenter)
    : unitVector(port.normal, { x: 0, y: -1 });
  const label = element.label || (isSupply ? 'diffuser' : 'return grille');
  return {
    id: `terminal:${port.unitId}:${port.portId}`,
    elementId: port.unitId,
    domain: 'terminal',
    service: port.kind,
    badge: isSupply ? 'SA' : 'RA',
    shortLabel: isSupply ? 'Connect supply' : 'Connect return',
    specLabel: specText,
    tooltip: connectedIds.length === 0
      ? `Connect ${label} (${specText}) to a trunk duct, plenum, or unit collar`
      : `${label} (${specText}) connected — click to select runout`,
    color,
    point: { x: port.lip.x, y: port.lip.y },
    outward,
    connectedIds,
    launch: connectedIds.length === 0
      ? { kind: 'duct-terminal', terminalId: port.unitId, portId: port.portId, service: port.kind, diameterMm }
      : null,
  };
}

/**
 * Resolves all connection ports (supply/return collars, terminal spigots,
 * refrigerant stubs, condensate drain outlets/gullies) for a single element.
 */
export function resolveElementConnectionPorts(
  elementId: string,
  scene: readonly HvacElement[],
  condensateSettings: CondensateDesignSettings,
  system: HvacUnitSystem = 'si',
): SmartConnectionPort[] {
  const element = scene.find((candidate) => candidate.id === elementId);
  if (!element) return [];
  // Runs themselves have their own edit bars and segment cards, not equipment ports.
  if (
    isDuctElement(element) ||
    isRefrigerantPipeElementType(element.type) ||
    element.type === 'refrigerant-branch-kit' ||
    isCondensatePipe(element)
  ) {
    return [];
  }

  const out: SmartConnectionPort[] = [];

  // 1. Air terminal spigot (diffuser / return grille)
  if (isDuctTerminalElement(element)) {
    const ports = listTerminalPorts([element]);
    for (const port of ports) {
      out.push(terminalSpigotPortDescriptor(element, port, scene, system));
    }
    return out;
  }

  // 2. Condensate gully / stack / wall-outlet termination
  if (isCondensateGully(element)) {
    const gullySpec = readCondensateGullySpec(element);
    const connectedIds = scene
      .filter((candidate) => isCondensatePipe(candidate) && readCondensatePipeSpec(candidate).drainEnd?.gullyId === element.id)
      .map((pipe) => pipe.id);
    const undrainedCount = drainDrawStarts(scene, condensateSettings).length;
    out.push({
      id: `gully:${element.id}`,
      elementId: element.id,
      domain: 'condensate',
      service: 'drain',
      badge: 'CD',
      shortLabel: 'Drain into here',
      specLabel: gullySpec.terminationKind.replace('-', ' '),
      tooltip: connectedIds.length > 0
        ? `Drain network connected (${connectedIds.length} run${connectedIds.length === 1 ? '' : 's'}) — click to select${undrainedCount ? ', or use Drain tool to add more' : ''}`
        : undrainedCount > 0
          ? `Arm Drain tool to route an undrained unit into ${element.label || 'this point'}`
          : `${element.label || 'Drain termination'} ready`,
      color: HVAC_SERVICE_COLORS.drain.dot,
      point: { ...gullySpec.connectionPoint },
      outward: { x: 0, y: -1 },
      connectedIds,
      launch: connectedIds.length === 0 && undrainedCount > 0 ? { kind: 'drain-arm' } : null,
    });
    return out;
  }

  // 3. Ducted / packaged / air-handler unit supply & return collars
  const airPorts = listAirPorts([element]);
  for (const port of airPorts) {
    out.push(airCollarPortDescriptor(port, scene, system));
  }

  // 4. Refrigerant stubs (indoor & outdoor VRF / split units)
  const bundleTargets = getRefrigerantPipeBundleSnapTargets(scene as HvacElement[]);
  const unitBundle = bundleTargets.find(
    (target) => target.connectionKind === 'unit-port' && target.sourceElementId === element.id,
  );
  if (unitBundle) {
    const conn = findConnectedRefrigerantPipes(element.id, unitBundle, scene);
    const isOutdoor = element.type === 'outdoor-unit' || element.type === 'condensing-unit';
    const gasOd = unitBundle.gasOuterDiameterMm ?? 15.88;
    const liqOd = unitBundle.liquidOuterDiameterMm ?? 9.52;
    const bothFree = conn.gasIds.length === 0 && conn.liquidIds.length === 0;
    const onlyGasFree = conn.gasIds.length === 0 && conn.liquidIds.length > 0;
    const onlyLiquidFree = conn.liquidIds.length === 0 && conn.gasIds.length > 0;

    // Outdoor units can accept additional parallel circuits if needed, though usually 1 main pair leaves the header.
    const lineMode: RefrigerantPipeLineMode = onlyGasFree ? 'gas' : onlyLiquidFree ? 'liquid' : 'pair';
    const canDraw = bothFree || onlyGasFree || onlyLiquidFree;
    const badge = onlyGasFree ? 'G' : onlyLiquidFree ? 'L' : 'G+L';
    const specLabel = onlyGasFree
      ? `Ø${tubeText(gasOd, system)}`
      : onlyLiquidFree
        ? `Ø${tubeText(liqOd, system)}`
        : `${tubeText(gasOd, system)}+${tubeText(liqOd, system)}`;
    const point = onlyGasFree
      ? unitBundle.gasPoint
      : onlyLiquidFree
        ? unitBundle.liquidPoint
        : unitBundle.point;
    const color = onlyLiquidFree ? HVAC_SERVICE_COLORS.liquid.dot : HVAC_SERVICE_COLORS.gas.dot;

    out.push({
      id: `pipe:${element.id}`,
      elementId: element.id,
      domain: 'refrigerant',
      service: lineMode,
      badge,
      shortLabel: lineMode === 'pair' ? 'Gas + liquid' : lineMode === 'gas' ? 'Gas pipe' : 'Liquid pipe',
      specLabel,
      tooltip: canDraw
        ? `Draw ${lineMode === 'pair' ? 'gas + liquid refrigerant pair' : `${lineMode} refrigerant line`} from ${isOutdoor ? 'outdoor unit' : 'unit'} ports (${specLabel})`
        : `Refrigerant pipes connected (${specLabel}) — click to select`,
      color,
      point: { x: point.x, y: point.y },
      outward: unitVector(unitBundle.direction, { x: 1, y: 0 }),
      connectedIds: canDraw ? [] : conn.allIds,
      launch: canDraw ? { kind: 'refrigerant', bundle: unitBundle, lineMode } : null,
    });
  }

  // 5. Condensate drain outlet (indoor units)
  const drainPort = getIndoorUnitDrainPort(element, condensateSettings);
  if (drainPort) {
    const connectedDrains = scene
      .filter((candidate) => isCondensatePipe(candidate) && readCondensatePipeSpec(candidate).drainStart?.unitId === element.id)
      .map((pipe) => pipe.id);
    const starts = connectedDrains.length === 0 ? drainDrawStarts(scene, condensateSettings) : [];
    const unitStart = starts.find(
      (start): start is Extract<DrainDrawStart, { kind: 'unit' }> => start.kind === 'unit' && start.unitId === element.id,
    ) ?? null;

    out.push({
      id: `drain:${element.id}`,
      elementId: element.id,
      domain: 'condensate',
      service: 'drain',
      badge: 'CD',
      shortLabel: 'Drain',
      specLabel: drainPort.hasDrainPump ? 'VP25 pump' : `Ø${Math.round(drainPort.outletOuterDiameterMm)}`,
      tooltip: connectedDrains.length === 0
        ? `Draw condensate drain from ${element.label || 'unit'} outlet (${drainPort.hasDrainPump ? 'pumped' : 'gravity'})`
        : `Condensate drain connected — click to select drain run`,
      color: HVAC_SERVICE_COLORS.drain.dot,
      point: { ...drainPort.point },
      outward: unitVector(drainPort.direction, { x: 1, y: 0 }),
      connectedIds: connectedDrains,
      launch: unitStart ? { kind: 'drain-unit', start: unitStart } : null,
    });
  }

  return out;
}

export interface ScreenPortPlacement {
  port: SmartConnectionPort;
  /** Exact stub position in screen px. */
  anchorPx: Point2D;
  /** De-overlapped pill centre in screen px. */
  pillPx: Point2D;
}

export interface ScreenAvoidDisc {
  x: number;
  y: number;
  radiusPx: number;
}

/**
 * Places port grip pills cleanly outside their equipment body in screen pixels,
 * spreading out close neighbours (such as Gas+Liquid and Condensate stubs on the
 * same end of an indoor unit) and steering clear of selection grips (rotate / height)
 * so pills never overlap at any zoom level.
 */
export function layoutSmartPortPills(
  ports: readonly SmartConnectionPort[],
  toScreenPx: (worldMm: Point2D) => Point2D,
  options: {
    offsetPx?: number;
    minSeparationPx?: number;
    avoidDiscsPx?: readonly ScreenAvoidDisc[];
    /** A pill's box (px): pills are kept apart as boxes, a label being wider than it is tall. */
    pillWidthPx?: number;
    pillHeightPx?: number;
  } = {},
): ScreenPortPlacement[] {
  const offsetPx = options.offsetPx ?? 24;
  const minSep = options.minSeparationPx ?? 30;
  const avoidDiscs = options.avoidDiscsPx ?? [];
  const pillW = Math.max(minSep, options.pillWidthPx ?? 56);
  const pillH = Math.max(1, options.pillHeightPx ?? 22);
  const items: ScreenPortPlacement[] = ports.map((port) => {
    const anchorPx = toScreenPx(port.point);
    return {
      port,
      anchorPx,
      pillPx: {
        x: anchorPx.x + port.outward.x * offsetPx,
        y: anchorPx.y + port.outward.y * offsetPx,
      },
    };
  });

  // Iterative relaxation keeps clustered stubs & selection grips crisp and legible.
  for (let pass = 0; pass < 8; pass += 1) {
    for (const item of items) {
      for (const disc of avoidDiscs) {
        const dx = item.pillPx.x - disc.x;
        const dy = item.pillPx.y - disc.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= disc.radiusPx) continue;
        const push = disc.radiusPx - dist + 1;
        const ux = dist > 0.5 ? dx / dist : -item.port.outward.y;
        const uy = dist > 0.5 ? dy / dist : item.port.outward.x;
        item.pillPx = { x: item.pillPx.x + ux * push, y: item.pillPx.y + uy * push };
      }
    }
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i]!;
        const b = items[j]!;
        const dx = b.pillPx.x - a.pillPx.x;
        const dy = b.pillPx.y - a.pillPx.y;
        // Kept apart as boxes: clear when side by side a pill's width apart, or one above the other its height.
        const overlapX = pillW - Math.abs(dx);
        const overlapY = pillH - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        if (Math.hypot(dx, dy) <= 0.5) {
          // (On top of each other: apart across the first's outward direction.)
          const ux = -a.port.outward.y;
          const uy = a.port.outward.x;
          const push = Math.abs(ux) > Math.abs(uy) ? pillW / 2 + 0.5 : pillH / 2 + 0.5;
          a.pillPx = { x: a.pillPx.x - ux * push, y: a.pillPx.y - uy * push };
          b.pillPx = { x: b.pillPx.x + ux * push, y: b.pillPx.y + uy * push };
          continue;
        }
        // Along the axis that needs the less, half each.
        if (overlapY <= overlapX) {
          const push = (dy >= 0 ? 1 : -1) * (overlapY / 2 + 0.5);
          a.pillPx = { x: a.pillPx.x, y: a.pillPx.y - push };
          b.pillPx = { x: b.pillPx.x, y: b.pillPx.y + push };
        } else {
          const push = (dx >= 0 ? 1 : -1) * (overlapX / 2 + 0.5);
          a.pillPx = { x: a.pillPx.x - push, y: a.pillPx.y };
          b.pillPx = { x: b.pillPx.x + push, y: b.pillPx.y };
        }
      }
    }
  }
  return items;
}
