/**
 * The design checks of packaged, rooftop and split units and their services (16 November 2026, part C4): the Design
 * checks panel's lines for
 *  - a unit's isolators overloaded (each one's share of its weight, a quarter more for the compressor end, over the
 *    largest rating its series offers), or not chosen by load (no weight);
 *  - a split unit without its partner, a paired system without its lines, a line whose units are gone;
 *  - a system's lines beyond the maker's table (linear or equivalent length), its condensing unit higher above its air
 *    handler than the maker allows or its air handler above it by more than the liquid line lifts; a line not the
 *    maker's size for its run;
 *  - a unit's trap shallower than its fan's negative static now asks;
 *  - a drain ending at an outlet Auto route proposed (to check on the roof or ground);
 *  - a run through another unit's air path or service space on a roof or the ground (the makers' clearances).
 * The fan's static against the ducts' is the ducts' own check (DU_AUTO_ESP, from the unit's fan data). PURE.
 */
import type { HvacElement } from '../../../../types';
import type { VrfValidationIssue, VrfValidationReport } from '../../../../vrf/rules';
import { isCondensateGully, isCondensatePipe, isSurfaceDrainNetworkId, readCondensatePipeSpec, SURFACE_DRAIN_NETWORK_PREFIX } from '../condensate/condensateTypes';
import { surfaceDrainPort } from '../condensate/surfaceDrainPlanner';
import { normalizePipeRouteNodes3d } from '../pipeRoute3d';
import { resolveRefrigerantPipeSpec } from '../refrigerantPipePairModel';
import { isSplitLineElement } from '../split/splitLineMark';
import { splitCounterpart, splitSystemTagOf } from '../split/splitPairing';
import { splitCircuitFigures, splitLineOf } from '../split/splitRefrigerantPlanner';
import { splitCondensingUnitSpecFor, splitUnitPipeSockets } from '../split/splitUnitModel';

import { unitSupportOf as supportOf } from './packagedProjectBill';
import { ISOLATOR_LOAD_MARGIN } from './packagedSupport';
import { inUnitFrame, unitClearanceZones } from './unitClearances';

type V3 = { x: number; y: number; z: number };

export interface PackagedCheckOptions {
  /** The drains' trap seal margin over the fan's negative static (mm), as the drainage settings have it. */
  trapSealMarginMm: number;
}

const labelOf = (element: HvacElement) => element.label || element.modelLabel || element.id;
const mm = (value: number) => `${Math.round(value)} mm`;

function isolatorChecks(scene: readonly HvacElement[]): VrfValidationIssue[] {
  const issues: VrfValidationIssue[] = [];
  for (const unit of scene) {
    const support = supportOf(unit);
    if (!support?.isolators.length) continue;
    const isolator = support.isolators[0]!;
    if (isolator.loadKg === null) {
      issues.push({ id: `PK_ISOLATOR_WEIGHT:${unit.id}`, level: 'advisory', code: 'PK_ISOLATOR_WEIGHT', entityId: unit.id,
        message: `${labelOf(unit)} has no weight: its ${support.isolation.label.toLowerCase()} are not chosen by load.`,
        suggestedFix: 'Enter its operating weight (the maker\'s data) so its isolators are rated for it.' });
      continue;
    }
    if (isolator.ratedKg !== null && isolator.loadKg * ISOLATOR_LOAD_MARGIN > isolator.ratedKg + 1e-6) {
      issues.push({ id: `PK_ISOLATOR_LOAD:${unit.id}`, level: 'warning', code: 'PK_ISOLATOR_LOAD', entityId: unit.id,
        message: `${labelOf(unit)}'s ${support.isolators.length} isolators carry ${isolator.loadKg} kg each, ${Math.round(isolator.loadKg * ISOLATOR_LOAD_MARGIN)} kg at the heavier compressor end: over the ${isolator.ratedKg} kg the largest of its ${support.isolation.label.toLowerCase()} is rated for.`,
        suggestedFix: 'Choose springs (or mounts) of a heavier series, or more isolators along its rails.' });
    }
  }
  return issues;
}

function splitChecks(scene: readonly HvacElement[]): VrfValidationIssue[] {
  const issues: VrfValidationIssue[] = [];
  const byId = new Map(scene.map((element) => [element.id, element]));
  const lines = scene.filter(isSplitLineElement);
  // Units without their partner; systems without their lines.
  for (const unit of scene.filter((element) => element.type === 'condensing-unit' || element.type === 'air-handler')) {
    const partner = splitCounterpart(unit, scene);
    const tag = splitSystemTagOf(unit);
    if (!partner) {
      issues.push({ id: `SPLIT_UNPAIRED:${unit.id}`, level: 'warning', code: 'SPLIT_UNPAIRED', entityId: unit.id,
        message: `${labelOf(unit)} has no ${unit.type === 'condensing-unit' ? 'air handler' : 'condensing unit'} paired with it.`,
        suggestedFix: `Place its ${unit.type === 'condensing-unit' ? 'air handler' : 'condensing unit'}, or pair one on its card.` });
      continue;
    }
    if (unit.type === 'condensing-unit' && tag && !lines.some((line) => splitLineOf(line)?.tag === tag)) {
      issues.push({ id: `SPLIT_NO_LINES:${unit.id}`, level: 'warning', code: 'SPLIT_NO_LINES', entityId: unit.id,
        message: `${tag} (${labelOf(unit)} and ${labelOf(partner)}) has no refrigerant lines.`,
        suggestedFix: 'Auto route with gas and liquid ticked lays them, sized from the maker\'s table.', fix: { kind: 'reroute-refrigerant' } });
    }
  }
  // Each system's lines: their units there, their runs within the maker's table, their sizes the table's.
  const systems = new Map<string, HvacElement[]>();
  for (const line of lines) {
    const mark = splitLineOf(line);
    if (!mark) continue;
    const cu = byId.get(mark.condensingUnitId);
    const ahu = byId.get(mark.airHandlerId);
    if (!cu || !ahu) {
      issues.push({ id: `SPLIT_LINE_ENDS:${line.id}`, level: 'error', code: 'SPLIT_LINE_ENDS', entityId: line.id,
        message: `${labelOf(line)} joins units no longer in the drawing.`, suggestedFix: 'Delete it, or place its units again and Auto route them.' });
      continue;
    }
    const key = `${mark.tag}|${mark.circuit}`;
    systems.set(key, [...(systems.get(key) ?? []), line]);
  }
  for (const [key, circuitLines] of systems) {
    const [tag, circuitText] = key.split('|');
    const mark = splitLineOf(circuitLines[0]!)!;
    const cu = byId.get(mark.condensingUnitId)!;
    const ahu = byId.get(mark.airHandlerId)!;
    const spec = splitCondensingUnitSpecFor(cu);
    const suction = circuitLines.find((line) => splitLineOf(line)!.line === 'suction');
    const liquid = circuitLines.find((line) => splitLineOf(line)!.line === 'liquid');
    if (!spec || !suction || !liquid) continue;
    const name = `${tag} circuit ${circuitText}`;
    const figures = splitCircuitFigures(spec, normalizePipeRouteNodes3d(suction.properties.routeNodes3d));
    if (!figures.band) {
      issues.push({ id: `SPLIT_LINE_LENGTH:${suction.id}`, level: 'error', code: 'SPLIT_LINE_LENGTH', entityId: suction.id,
        message: `${name}'s lines run ${figures.linearM} m (${figures.equivalentM} m equivalent): beyond the maker's table (${spec.piping.maxLinearM} m, ${spec.piping.maxEquivalentM} m equivalent).`,
        suggestedFix: 'Bring the condensing unit nearer its air handler, or take the maker\'s advice for the longer run.' });
      continue;
    }
    // The stubs' heights: the condensing unit above its air handler (+), below it (−).
    const circuit = Number(circuitText) as 1 | 2;
    const valves = splitUnitPipeSockets(cu).filter((socket) => socket.circuit === circuit);
    const connections = splitUnitPipeSockets(ahu).filter((socket) => socket.circuit === circuit);
    const mean = (values: readonly V3[]) => values.reduce((sum, value) => sum + value.z, 0) / Math.max(1, values.length);
    const riseM = Math.round((mean(valves.map((socket) => socket.point)) - mean(connections.map((socket) => socket.point))) / 100) / 10;
    const liquidOd = resolveRefrigerantPipeSpec(liquid.properties).pipeDiameterMm;
    const suctionOd = resolveRefrigerantPipeSpec(suction.properties).pipeDiameterMm;
    const band = figures.band;
    if (riseM > spec.piping.maxAboveM) {
      issues.push({ id: `SPLIT_LINE_RISE:${suction.id}`, level: 'error', code: 'SPLIT_LINE_RISE', entityId: suction.id,
        message: `${name}: the condensing unit is ${riseM} m above its air handler; the maker allows ${spec.piping.maxAboveM} m.`,
        suggestedFix: 'Bring the two nearer in height (the maker\'s advice beyond it).' });
    } else if (riseM < 0) {
      const larger = band.liquidLarger && Math.abs(liquidOd - band.liquidLarger.odMm) < 0.2 ? band.liquidLarger : null;
      const lift = (larger ?? band.liquid).maxLiftM;
      if (-riseM > lift) {
        issues.push({ id: `SPLIT_LINE_LIFT:${liquid.id}`, level: 'error', code: 'SPLIT_LINE_LIFT', entityId: liquid.id,
          message: `${name}: the air handler is ${-riseM} m above its condensing unit; its ${larger ? larger.odIn : band.liquid.odIn} in. liquid line lifts ${lift} m.`,
          suggestedFix: band.liquidLarger && !larger && -riseM <= band.liquidLarger.maxLiftM
            ? `Use the maker's larger ${band.liquidLarger.odIn} in. liquid line (lifts ${band.liquidLarger.maxLiftM} m).`
            : 'Lower the air handler or raise the condensing unit.',
          ...(band.liquidLarger && !larger && -riseM <= band.liquidLarger.maxLiftM ? { fix: { kind: 'set-pipe-diameter' as const, diameterMm: band.liquidLarger.odMm, lineKind: 'liquid' as const } } : {}) });
      }
    }
    if (Math.abs(suctionOd - band.suction.odMm) > 0.2) {
      issues.push({ id: `SPLIT_LINE_SIZE:${suction.id}`, level: 'warning', code: 'SPLIT_LINE_SIZE', entityId: suction.id,
        message: `${name}'s suction line is ${Math.round(suctionOd * 100) / 100} mm OD; for its ${figures.linearM} m the maker's table gives ${band.suction.odIn} in.`,
        suggestedFix: `Make it ${band.suction.odIn} in. (${band.suction.odMm} mm).`, fix: { kind: 'set-pipe-diameter', diameterMm: band.suction.odMm, lineKind: 'gas' } });
    }
    const liquidAllowed = [band.liquid.odMm, ...(band.liquidLarger ? [band.liquidLarger.odMm] : [])];
    if (!liquidAllowed.some((od) => Math.abs(liquidOd - od) <= 0.2)) {
      issues.push({ id: `SPLIT_LINE_SIZE:${liquid.id}`, level: 'warning', code: 'SPLIT_LINE_SIZE', entityId: liquid.id,
        message: `${name}'s liquid line is ${Math.round(liquidOd * 100) / 100} mm OD; for its ${figures.linearM} m the maker's table gives ${band.liquid.odIn} in.`,
        suggestedFix: `Make it ${band.liquid.odIn} in. (${band.liquid.odMm} mm).`, fix: { kind: 'set-pipe-diameter', diameterMm: band.liquid.odMm, lineKind: 'liquid' } });
    }
  }
  return issues;
}

function drainChecks(scene: readonly HvacElement[], options: PackagedCheckOptions): VrfValidationIssue[] {
  const issues: VrfValidationIssue[] = [];
  const byId = new Map(scene.map((element) => [element.id, element]));
  const flaggedOutlets = new Set<string>();
  for (const pipe of scene.filter(isCondensatePipe)) {
    const networkId = (pipe.properties.condensateNetwork as { networkId?: unknown } | undefined)?.networkId;
    if (typeof networkId !== 'string' || !isSurfaceDrainNetworkId(networkId)) continue;
    const unit = byId.get(networkId.slice(SURFACE_DRAIN_NETWORK_PREFIX.length));
    const spec = readCondensatePipeSpec(pipe);
    // The trap at the unit: as deep as its fan's negative static now asks.
    const port = unit ? surfaceDrainPort(unit) : null;
    const trap = spec.fittings.find((fitting) => fitting.kind === 'p-trap');
    if (unit && port && trap) {
      const built = Number.parseFloat(trap.note ?? '');
      const needed = Math.ceil((port.externalStaticPressurePa ?? 100) * 0.102 + options.trapSealMarginMm);
      if (Number.isFinite(built) && built + 0.5 < needed) {
        issues.push({ id: `PK_TRAP_DEPTH:${pipe.id}`, level: 'warning', code: 'PK_TRAP_DEPTH', entityId: pipe.id,
          message: `${labelOf(unit)}'s trap is ${mm(built)} deep; its fan's ${Math.round(port.externalStaticPressurePa ?? 100)} Pa of negative static needs ${mm(needed)} (the static's water gauge and the seal margin).`,
          suggestedFix: 'Re-run its drain (the trap is sized from the fan).', fix: { kind: 'regenerate-condensate' } });
      }
    }
    // Its outlet: one Auto route proposed is to be checked where it stands.
    const end = spec.drainEnd;
    const outlet = end?.kind === 'gully' && end.gullyId ? byId.get(end.gullyId) : undefined;
    if (outlet && isCondensateGully(outlet) && outlet.properties.proposedBy === 'auto-route' && !flaggedOutlets.has(outlet.id)) {
      flaggedOutlets.add(outlet.id);
      issues.push({ id: `PK_DRAIN_OUTLET:${outlet.id}`, level: 'advisory', code: 'PK_DRAIN_OUTLET', entityId: outlet.id,
        message: `${labelOf(outlet)} was proposed by Auto route for ${unit ? labelOf(unit) : 'a unit'}'s drain: there was no outlet within reach.`,
        suggestedFix: 'Check the roof or ground has one there (an approved point, IMC 307.2), or move it onto the real one: the drain follows when re-run.' });
    }
  }
  return issues;
}

/** A run's own units: those it starts or ends at (it must reach into their clearances). */
function ownUnits(element: HvacElement): Set<string> {
  const own = new Set<string>();
  const mark = splitLineOf(element);
  if (mark) { own.add(mark.condensingUnitId); own.add(mark.airHandlerId); }
  const networkId = (element.properties.condensateNetwork as { networkId?: unknown; unitIds?: unknown } | undefined);
  if (typeof networkId?.networkId === 'string' && isSurfaceDrainNetworkId(networkId.networkId)) own.add(networkId.networkId.slice(SURFACE_DRAIN_NETWORK_PREFIX.length));
  if (Array.isArray(networkId?.unitIds)) for (const id of networkId.unitIds) if (typeof id === 'string') own.add(id);
  for (const key of ['startConnection', 'endConnection']) {
    const source = (element.properties[key] as { sourceElementId?: unknown } | undefined)?.sourceElementId;
    if (typeof source === 'string') own.add(source);
  }
  return own;
}

function clearanceChecks(scene: readonly HvacElement[]): VrfValidationIssue[] {
  const zones = unitClearanceZones(scene);
  if (!zones.length) return [];
  const issues: VrfValidationIssue[] = [];
  for (const run of scene.filter((element) => element.type === 'refrigerant-pipe' || isCondensatePipe(element))) {
    const nodes = isCondensatePipe(run) ? readCondensatePipeSpec(run).routeNodes3d : normalizePipeRouteNodes3d(run.properties.routeNodes3d);
    if (nodes.length < 2) continue;
    const own = ownUnits(run);
    const radius = isCondensatePipe(run) ? readCondensatePipeSpec(run).outerDiameterMm / 2 : resolveRefrigerantPipeSpec(run.properties).outerDiameterMm / 2;
    const reported = new Set<string>();
    for (const zone of zones) {
      if (own.has(zone.unit.id) || reported.has(`${zone.unit.id}|${zone.why}`)) continue;
      const local = (p: V3): V3 => inUnitFrame(zone, p);
      let hit: V3 | null = null;
      for (let index = 1; index < nodes.length && !hit; index += 1) {
        const a = nodes[index - 1]!;
        const b = nodes[index]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 100));
        for (let step = 0; step <= steps; step += 1) {
          const p = { x: a.x + ((b.x - a.x) * step) / steps, y: a.y + ((b.y - a.y) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps };
          const q = local(p);
          if (q.x > zone.min.x - radius && q.x < zone.max.x + radius && q.y > zone.min.y - radius && q.y < zone.max.y + radius && q.z > zone.min.z - radius && q.z < zone.max.z + radius) {
            hit = p;
            break;
          }
        }
      }
      if (!hit) continue;
      reported.add(`${zone.unit.id}|${zone.why}`);
      issues.push({ id: `PK_CLEARANCE:${run.id}:${zone.unit.id}:${zone.why}`, level: 'warning', code: 'PK_CLEARANCE', entityId: run.id, point: hit,
        message: `${labelOf(run)} runs through ${labelOf(zone.unit)}'s ${zone.why} (${mm(zone.mm)}, the maker's).`,
        suggestedFix: 'Move the run round it (Auto route again), or move the unit.' });
    }
  }
  return issues;
}

/** Every check above, as a report to merge with the others. */
export function packagedCheckReport(scene: readonly HvacElement[], options: PackagedCheckOptions): VrfValidationReport {
  const issues = [...isolatorChecks(scene), ...splitChecks(scene), ...drainChecks(scene, options), ...clearanceChecks(scene)];
  const counts = { error: 0, warning: 0, advisory: 0, information: 0 };
  for (const issue of issues) counts[issue.level] += 1;
  return { issues, commitBlocked: false, counts };
}
