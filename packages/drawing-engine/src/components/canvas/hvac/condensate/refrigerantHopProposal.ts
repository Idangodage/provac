/**
 * Refrigerant hop over a condensate drain (gravity priority).
 *
 * When a drain can pass neither below nor above a refrigerant run, the drain
 * keeps its fall and the refrigerant yields: a plumb riser up, a level cross
 * over the drain and a plumb riser down, spliced into the refrigerant's real
 * 3D route (`routeNodes3d`) — never the legacy `bypasses` metadata. Plumb
 * risers with 90° elbows are what the refrigerant 3D, fitting and auto-route
 * code already supports.
 *
 * Lines crossed in the same window (a gas/liquid pair) hop TOGETHER: the same
 * rise at the same stations, so the pair keeps its spacing and never clashes
 * with itself. That holds for lines running at one level. The lines of a pair
 * laid on two levels each rise from their own level by what they themselves
 * need: the same rise would send the upper line into the soffit for the lower
 * one's sake. The rise is the larger of what the drain needs and the least
 * height two elbows can be built in, and must stay under the soffit.
 *
 * A BRANCH to an indoor unit is not hopped and brought down again: it is laid
 * at the hop's level from its kit to its unit (branchAtOwnLevel). Its path
 * then rises once and falls once into the unit, with no low point between: a
 * hop on a gas branch whose main lies under the unit's connection would leave
 * one (down from the hop, up into the unit), and its oil. A line between two
 * kits, or to the outdoor unit, still hops. Every hop
 * is validated against its own spans (a legacy route's unrelated defects must
 * not block it) and against every other refrigerant run.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { findNewNetworkPipeClashes, hasNewNetworkPipeClash } from '../networkPipeClearance';
import { branchAtOwnLevel } from '../networkPipeLevels';
import { pipeDesignSkeleton, pipeWithEditedNodes, validatePipeBendSpace } from '../pipeEditModel';
import { normalizePipeRouteNodes3d, splitPipeRoute3dAtPlanInterval, type PipeRouteNode3D } from '../pipeRoute3d';
import { getActivePipeRoutingSettings, setActivePipeRoutingSettings, type PipeRoutingSettings } from '../pipeRoutingSettings';
import { resolveRefrigerantPipeSpec, type RefrigerantPipeMaterial } from '../refrigerantPipePairModel';

import { closestOnSegment, distance } from './condensateGeometry';
import type { RefrigerantHopProposal } from './condensateNetworkPlanner';
import type { CondensateDesignSettings } from './condensateSettings';

/** Straight run kept either side of the hop for the elbows' sockets (mm). */
const HOP_APPROACH_MM = 120;
/** Minimum distance from an existing corner of the refrigerant run (mm). */
const CORNER_CLEARANCE_MM = 150;
/** Rise search step when the required rise is too small to build (mm). */
const RISE_STEP_MM = 10;

export interface RefrigerantHopResult {
  element?: HvacElement;
  reason?: string;
  riseMm?: number;
}

interface HopSite {
  element: HvacElement;
  nodes: PipeRouteNode3D[];
  materials: RefrigerantPipeMaterial[];
  plan: Point2D[];
  index: number;
  local: number;
  segmentLength: number;
  baseZ: number;
  outerRadius: number;
  direction: Point2D;
}

function locateHop(scene: readonly HvacElement[], proposal: RefrigerantHopProposal): { site?: HopSite; reason?: string } {
  const element = scene.find((candidate) => candidate.id === proposal.refrigerantElementId);
  if (!element || element.type !== 'refrigerant-pipe') return { reason: 'Only a single refrigerant line can take a hop.' };
  // The same baseline the adaptive editor edits: design corners with the real
  // terminal riser synthesised for a legacy plan-only route, so the port
  // approach stays straight and level when the route becomes 3D-authored.
  const skeleton = pipeDesignSkeleton(element);
  const nodes: PipeRouteNode3D[] = skeleton.nodes.map(({ x, y, z }) => ({ x, y, z }));
  const materials = skeleton.legs.map((leg) => leg.material);
  if (nodes.length < 2) return { reason: 'The refrigerant run has no editable route.' };
  const plan: Point2D[] = nodes.map(({ x, y }) => ({ x, y }));
  let best: { index: number; local: number; distance: number } | null = null;
  for (let index = 1; index < plan.length; index += 1) {
    const a = plan[index - 1]!;
    const b = plan[index]!;
    const { point, t } = closestOnSegment(proposal.point, a, b);
    const d = distance(point, proposal.point);
    if (!best || d < best.distance) best = { index: index - 1, local: t * distance(a, b), distance: d };
  }
  // The proposal point lies on the physical lane; editable nodes can differ by fillet sampling.
  if (!best || best.distance > 30) return { reason: 'The crossing is not on this refrigerant run.' };
  const a = nodes[best.index]!;
  const b = nodes[best.index + 1]!;
  const segmentLength = distance(plan[best.index]!, plan[best.index + 1]!);
  if (Math.abs(a.z - b.z) > 1 || segmentLength < 1) return { reason: 'The refrigerant crosses on a riser or sloped section.' };
  const spec = resolveRefrigerantPipeSpec(element.properties, scene as HvacElement[]);
  return {
    site: {
      element,
      nodes,
      materials,
      plan,
      index: best.index,
      local: best.local,
      segmentLength,
      baseZ: a.z,
      outerRadius: spec.outerDiameterMm / 2,
      direction: {
        x: (plan[best.index + 1]!.x - plan[best.index]!.x) / segmentLength,
        y: (plan[best.index + 1]!.y - plan[best.index]!.y) / segmentLength,
      },
    },
  };
}

/**
 * Where on a refrigerant run a hop over a drain can stand: the plan stretches of its level legs that keep a hop's
 * elbows clear of its port stubs and corners, the limits `spliceHop` holds a hop to (the drain's own window either
 * side is the caller's). The drain router takes a crossing anywhere else for one this line cannot hop.
 */
export function refrigerantHopStretches(element: HvacElement, scene: readonly HvacElement[]): Array<{ a: Point2D; b: Point2D; z: number }> {
  const nodes = pipeDesignSkeleton(element).nodes;
  const spec = resolveRefrigerantPipeSpec(element.properties, scene as HvacElement[]);
  const portStub = getActivePipeRoutingSettings().minimumPortStubMm;
  const stretches: Array<{ a: Point2D; b: Point2D; z: number }> = [];
  for (let index = 0; index + 1 < nodes.length; index += 1) {
    const a = nodes[index]!;
    const b = nodes[index + 1]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (Math.abs(a.z - b.z) > 1 || length < 1) continue;
    const startLimit = index === 0 && spec.startConnection?.connectionKind === 'unit-port' ? portStub + HOP_APPROACH_MM / 2 : CORNER_CLEARANCE_MM;
    const endLimit = index === nodes.length - 2 && spec.endConnection?.connectionKind === 'unit-port' ? portStub + HOP_APPROACH_MM / 2 : CORNER_CLEARANCE_MM;
    const from = startLimit + HOP_APPROACH_MM;
    const to = length - endLimit - HOP_APPROACH_MM;
    if (to < from) continue;
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    stretches.push({ a: { x: a.x + ux * from, y: a.y + uy * from }, b: { x: a.x + ux * to, y: a.y + uy * to }, z: a.z });
  }
  return stretches;
}

/** A hop covers every crossing of one line inside a window: [from, to] along the crossing segment. */
interface HopSpan {
  site: HopSite;
  from: number;
  to: number;
  proposals: RefrigerantHopProposal[];
}

function spliceHop(span: HopSpan, riseMm: number, scene: readonly HvacElement[]): { element?: HvacElement; reason?: string; heightDependent?: boolean } {
  const { site } = span;
  const half = (span.to - span.from) / 2;
  const centre = (span.from + span.to) / 2;
  site.local = centre;
  const spec = resolveRefrigerantPipeSpec(site.element.properties, scene as HvacElement[]);
  const portStub = getActivePipeRoutingSettings().minimumPortStubMm;
  const startReserve = site.index === 0 && spec.startConnection?.connectionKind === 'unit-port' ? portStub : 0;
  const endReserve = site.index === site.plan.length - 2 && spec.endConnection?.connectionKind === 'unit-port' ? portStub : 0;
  const startLimit = startReserve ? startReserve + HOP_APPROACH_MM / 2 : CORNER_CLEARANCE_MM;
  const endLimit = endReserve ? endReserve + HOP_APPROACH_MM / 2 : CORNER_CLEARANCE_MM;
  if (site.local - half < startLimit || site.local + half > site.segmentLength - endLimit) {
    return {
      reason: startReserve || endReserve
        ? 'The crossing is inside the refrigerant port stub at the unit; move the drain route or the unit.'
        : 'The crossing is too close to a refrigerant bend for a hop.',
    };
  }
  const origin = site.plan[site.index]!;
  const at = (offset: number): Point2D => ({
    x: origin.x + site.direction.x * (site.local + offset),
    y: origin.y + site.direction.y * (site.local + offset),
  });
  const split = splitPipeRoute3dAtPlanInterval(site.plan, site.nodes, at(-half), at(half), { first: site.baseZ, second: site.baseZ });
  if (!split) return { reason: 'The refrigerant route could not be split for a hop.' };
  const topZ = site.baseZ + riseMm;
  const next: PipeRouteNode3D[] = [
    ...split.before,
    { ...split.firstCutNode, z: topZ },
    { ...split.secondCutNode, z: topZ },
    ...split.after,
  ];
  const materials = site.materials;
  const segmentMaterials = [
    ...materials.slice(0, site.index + 1),
    'hard', 'hard', 'hard',
    ...materials.slice(site.index),
  ].slice(0, next.length - 1);
  const edited = pipeWithEditedNodes({ ...site.element, properties: { ...site.element.properties, segmentMaterials } }, next);
  // Judge the hop on its own spans; the port-stub room is checked above.
  const cutIndex = split.before.length - 1;
  const local3d = next.slice(Math.max(0, cutIndex - 1), Math.min(next.length, cutIndex + 5));
  const detached = {
    ...edited,
    properties: { ...edited.properties, startConnection: null, endConnection: null, segmentMaterials: local3d.slice(1).map(() => 'hard') },
  };
  const bendIssue = validatePipeBendSpace(detached, local3d, []);
  if (bendIssue) return { reason: `The hop does not leave room for its elbows: ${bendIssue}`, heightDependent: true };
  return { element: edited };
}

/** Smallest rise ≥ `requiredRise` whose two elbows fit, or null if none fits under `maxRise`. */
function constructibleRise(span: HopSpan, requiredRise: number, maxRise: number, scene: readonly HvacElement[]): { riseMm: number | null; reason?: string } {
  for (let rise = Math.max(1, requiredRise); rise <= maxRise + 1e-6; rise += RISE_STEP_MM) {
    const trial = spliceHop(span, rise, scene);
    if (trial.element) return { riseMm: rise };
    // A protected port stub or failed split cannot be repaired by trying a
    // higher hop. Keep its actual explanation instead of blaming the soffit.
    if (!trial.heightDependent) return { riseMm: null, reason: trial.reason };
  }
  return { riseMm: null };
}

/** How far apart the stations tried for a raised branch's step at its kit are (mm). */
const KIT_STEP_SEARCH_MM = 150;

/**
 * The least rise from `requiredRise` up at which this line, a branch to an indoor unit, can be laid at the hop's level
 * from its kit to its unit, and where its step at the kit goes: as close to the crossing as it can, else nearer the kit,
 * the first clear of every other line (a step goes through the other levels of the network). Null: it is no such
 * branch, or it cannot be built so under `maxRise` (it hops instead).
 */
function branchRise(span: HopSpan, requiredRise: number, maxRise: number, outdoorUnitIds: ReadonlySet<string>, scene: readonly HvacElement[]):
  { rise: number; stepMm: number } | null {
  const settings = getActivePipeRoutingSettings();
  const latest = kitRiseWithin(span);
  for (let rise = Math.max(1, requiredRise); rise <= maxRise + 1e-6; rise += RISE_STEP_MM) {
    let built = false;
    for (let stepMm = latest; stepMm >= 0; stepMm -= KIT_STEP_SEARCH_MM) {
      const laid = branchAtOwnLevel(span.site.element, span.site.baseZ + rise, settings, outdoorUnitIds, stepMm);
      // (No branch to a unit: no height makes it one.)
      if (laid.issue?.startsWith('Only ')) return null;
      if (!laid.element) continue;
      built = true;
      // (Raised where the drains cross it, or not at all: a crossing on the kit's straight is hopped.)
      if (!passesOver(laid.element, span.proposals)) return null;
      if (!hasNewNetworkPipeClash([...scene], [laid.element])) return { rise, stepMm };
    }
    // (Built at this rise but nowhere clear: a higher one does not help.)
    if (built) return null;
  }
  return null;
}

/**
 * How far from its kit a raised branch may run before it is up (mm): to the start of its crossings' window, from the
 * kit's end of the line. It rises there, as late as it can: past its partner line, which runs beside it by the kit.
 */
function kitRiseWithin(span: HopSpan): number {
  const plan = span.site.plan;
  let before = 0;
  for (let index = 1; index <= span.site.index; index += 1) before += distance(plan[index - 1]!, plan[index]!);
  let total = 0;
  for (let index = 1; index < plan.length; index += 1) total += distance(plan[index - 1]!, plan[index]!);
  const kitAtStart = (span.site.element.properties.startConnection as { connectionKind?: unknown } | null | undefined)?.connectionKind === 'field-pipe';
  return Math.max(0, kitAtStart ? before + span.from : total - (before + span.to));
}

/** Whether a line passes each of these crossings at the level its drain needs (its lowest there, within 30 mm). */
function passesOver(element: HvacElement, proposals: readonly RefrigerantHopProposal[]): boolean {
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  return proposals.every((proposal) => {
    let nearest = Infinity;
    let level = -Infinity;
    for (let index = 1; index < nodes.length; index += 1) {
      const a = nodes[index - 1]!;
      const b = nodes[index]!;
      const { point, t } = closestOnSegment(proposal.point, a, b);
      const off = distance(point, proposal.point);
      const z = a.z + (b.z - a.z) * t;
      if (off < nearest - 1) { nearest = off; level = z; } else if (off <= nearest + 1) level = Math.min(level, z);
    }
    return nearest <= 30 && level >= proposal.requiredCentrelineZ - 0.5;
  });
}

function withHopRecord(element: HvacElement, proposals: readonly RefrigerantHopProposal[], riseMm: number): HvacElement {
  const hops = Array.isArray(element.properties.condensateHops) ? element.properties.condensateHops as unknown[] : [];
  return {
    ...element,
    properties: {
      ...element.properties,
      condensateHops: [...hops, ...proposals.map((proposal) => ({ key: proposal.key, networkId: proposal.networkId, riseMm: Math.round(riseMm) }))],
    },
  };
}

/** Builds one line's hop (used directly for a single line; bundles go through the grouped builder). */
export function buildRefrigerantHop(
  scene: readonly HvacElement[],
  proposal: RefrigerantHopProposal,
  routing: Pick<PipeRoutingSettings, 'ceilingLimitMm'> & Partial<PipeRoutingSettings>,
): RefrigerantHopResult {
  const previous = getActivePipeRoutingSettings();
  setActivePipeRoutingSettings({ ...previous, ...routing });
  try {
    const group = buildHopGroup(scene, [proposal], routing);
    if (group.reason) return { reason: group.reason };
    return { element: group.elements[0], riseMm: group.riseMm };
  } finally {
    setActivePipeRoutingSettings(previous);
  }
}

function buildHopGroup(
  scene: readonly HvacElement[],
  proposals: readonly RefrigerantHopProposal[],
  routing: Pick<PipeRoutingSettings, 'ceilingLimitMm'>,
): { elements: HvacElement[]; riseMm?: number; reason?: string } {
  // One span per refrigerant line: every crossing of that line in the group.
  const spans = new Map<string, HopSpan>();
  for (const proposal of proposals) {
    const located = locateHop(scene, proposal);
    if (!located.site) return { elements: [], reason: located.reason };
    const site = located.site;
    const reach = proposal.halfWindowMm + HOP_APPROACH_MM;
    const existing = spans.get(proposal.refrigerantElementId);
    if (!existing) {
      spans.set(proposal.refrigerantElementId, { site, from: site.local - reach, to: site.local + reach, proposals: [proposal] });
      continue;
    }
    if (existing.site.index !== site.index) return { elements: [], reason: 'The drains cross this refrigerant run on both sides of a bend; hop each separately.' };
    existing.from = Math.min(existing.from, site.local - reach);
    existing.to = Math.max(existing.to, site.local + reach);
    existing.proposals.push(proposal);
  }
  const groupSpans = [...spans.values()];
  // The lines running at one level: one rise for them all, enough for every one and buildable for every one. (The
  // lines of a pair laid on two levels are two such sets, each rising from its own level by what it needs.)
  const byLevel: HopSpan[][] = [];
  for (const span of [...groupSpans].sort((a, b) => a.site.baseZ - b.site.baseZ)) {
    const set = byLevel.at(-1);
    if (set && span.site.baseZ - set[0]!.site.baseZ <= 1) set.push(span);
    else byLevel.push([span]);
  }
  const riseOf = new Map<HopSpan, number>();
  const outdoorUnitIds = new Set(scene.filter((element) => element.type === 'outdoor-unit').map((element) => element.id));
  /** The lines that hop (up and down again); the others are branches laid at the hop's level, stepping off their kits here. */
  const asHop = new Set<HopSpan>();
  const stepOf = new Map<HopSpan, number>();
  for (const set of byLevel) {
    let rise = Math.max(...set.flatMap((span) => span.proposals.map((proposal) => proposal.requiredCentrelineZ - span.site.baseZ)));
    // (Lines at this level already clear of the drain stay as they are.)
    if (rise <= 0.5) continue;
    const maxRise = Math.min(...set.map((span) => routing.ceilingLimitMm - span.site.outerRadius - span.site.baseZ));
    if (rise > maxRise) return { elements: [], reason: 'No room above the refrigerant run for a hop within the soffit.' };
    for (const span of set) {
      // (A branch to an indoor unit: at the hop's level all the way, where that can be built.)
      const lifted = branchRise(span, rise, maxRise, outdoorUnitIds, scene);
      if (lifted !== null) { rise = Math.max(rise, lifted.rise); stepOf.set(span, lifted.stepMm); continue; }
      asHop.add(span);
      const buildable = constructibleRise(span, rise, maxRise, scene);
      if (buildable.riseMm === null) return { elements: [], reason: buildable.reason ?? 'No room above the refrigerant run for a buildable hop (elbows need more height than the soffit allows).' };
      rise = Math.max(rise, buildable.riseMm);
    }
    for (const span of set) riseOf.set(span, rise);
  }
  if (!riseOf.size) return { elements: [], reason: 'No hop needed: the refrigerant already clears the drain.' };
  const rise = Math.max(...riseOf.values());
  const elements: HvacElement[] = [];
  for (const [span, own] of riseOf) {
    const branch = asHop.has(span) ? null : branchAtOwnLevel(span.site.element, span.site.baseZ + own, getActivePipeRoutingSettings(), outdoorUnitIds, stepOf.get(span)).element;
    const spliced = branch ? { element: branch } : spliceHop(span, own, scene);
    if (!spliced.element) return { elements: [], reason: spliced.reason };
    elements.push(withHopRecord(spliced.element, span.proposals, own));
  }
  // The clearance engine already preserves unchanged contacts. Group members
  // can have different hop spans, so a shared rise is not a blanket exemption
  // for a new crossing between their risers or elbows.
  const clashes = findNewNetworkPipeClashes([...scene], elements, []);
  if (clashes.length) return { elements: [], reason: 'The hop would clash with another refrigerant run.' };
  return { elements, riseMm: rise };
}

/** Builds store updates for the approved hops; lines crossed in one window hop together. */
export function buildRefrigerantHopUpdates(
  scene: HvacElement[],
  proposals: readonly RefrigerantHopProposal[],
  _settings: CondensateDesignSettings,
  routing: Pick<PipeRoutingSettings, 'ceilingLimitMm'> & Partial<PipeRoutingSettings>,
): { updates: Array<{ id: string; updates: Partial<HvacElement> }>; rejected: Array<{ key: string; reason: string }> } {
  const previous = getActivePipeRoutingSettings();
  setActivePipeRoutingSettings({ ...previous, ...routing });
  try {
    return buildHopUpdatesWithSettings(scene, proposals, routing);
  } finally {
    setActivePipeRoutingSettings(previous);
  }
}

function buildHopUpdatesWithSettings(
  scene: HvacElement[], proposals: readonly RefrigerantHopProposal[], routing: Pick<PipeRoutingSettings, 'ceilingLimitMm'>,
): ReturnType<typeof buildRefrigerantHopUpdates> {
  // Cluster proposals whose crossings sit within one hop's reach of each other
  // (a pair crossed once, or several drains crossing the same stretch).
  const parent = proposals.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
  for (let i = 0; i < proposals.length; i += 1) {
    for (let j = i + 1; j < proposals.length; j += 1) {
      const reach = 2 * (Math.max(proposals[i]!.halfWindowMm, proposals[j]!.halfWindowMm) + HOP_APPROACH_MM);
      if (distance(proposals[i]!.point, proposals[j]!.point) <= reach) parent[find(i)] = find(j);
    }
  }
  const windows = new Map<number, RefrigerantHopProposal[]>();
  proposals.forEach((proposal, index) => {
    const root = find(index);
    const list = windows.get(root) ?? [];
    list.push(proposal);
    windows.set(root, list);
  });
  let working = [...scene];
  const changed = new Map<string, HvacElement>();
  const rejected: Array<{ key: string; reason: string }> = [];
  for (const group of windows.values()) {
    const result = buildHopGroup(working, group, routing);
    if (result.reason || !result.elements.length) {
      for (const proposal of group) rejected.push({ key: proposal.key, reason: result.reason ?? 'Hop not possible.' });
      continue;
    }
    for (const element of result.elements) {
      changed.set(element.id, element);
      working = working.map((candidate) => (candidate.id === element.id ? element : candidate));
    }
  }
  return {
    updates: [...changed.values()].map((element) => ({
      id: element.id,
      updates: {
        position: element.position,
        width: element.width,
        depth: element.depth,
        elevation: element.elevation,
        height: element.height,
        properties: element.properties,
      },
    })),
    rejected,
  };
}
