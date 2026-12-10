/**
 * Editing a run in place (the plan handles and the inspector), as pure spec
 * edits. Every edit keeps the run's directions, so no elbow changes angle:
 *
 *  - a leg dragged sideways stays parallel; the legs before and after it
 *    stretch along their own lines (a riser stacked at a moved corner goes
 *    with it). A leg starting on a collar or parent wall cannot move;
 *  - the run's end moves along its last leg;
 *  - a riser moves along its heading, the level legs either side stretching;
 *  - a riser's rise (or drop) changes, and everything after it moves up or
 *    down with it.
 *
 * Take-offs on a leg whose start slid along it keep their place in the world:
 * the edit reports the station shift, and the branches re-anchor on the new
 * parent in the same command (applyDuctRunEdit).
 */
import type { HvacElement, Point2D } from '../../../../types';

import { ductRunElementWithSpec, reanchorBranches, reanchorBranchesKeepingEnds } from './ductFollow';
import { cross, dot, ductLegs, type DuctLegGeometry } from './ductGeometry';
import { mergeInlineLegs } from './ductJoin';
import { ductBranchesOf } from './ductNetwork';
import type { DuctDesignSettings } from './ductSettings';
import { isDuctElement, readDuctRunSpec, type DuctInlineAccessory, type DuctNodeOverride, type DuctPoint3, type DuctRunSpec } from './ductTypes';

export interface DuctEditResult {
  spec: DuctRunSpec;
  /** Add to the station of every take-off on these legs (their leg start slid along the leg). */
  stationShiftByLeg: Map<number, number>;
}

/** A leg may not be shortened below this (mm); the planner judges whether its fittings still fit. */
export const MIN_EDITED_LEG_MM = 50;

const perp = (d: Point2D): Point2D => ({ x: -d.y, y: d.x });

/** Where the line through `a` along `da` meets the line through `b` along `db` (null when parallel). */
function intersect(a: Point2D, da: Point2D, b: Point2D, db: Point2D): Point2D | null {
  const denominator = cross(da, db);
  if (Math.abs(denominator) < 1e-9) return null;
  const t = cross({ x: b.x - a.x, y: b.y - a.y }, db) / denominator;
  return { x: a.x + da.x * t, y: a.y + da.y * t };
}

/** The nearest level leg before (step −1) or after (step +1) leg `index`, skipping risers. */
function levelNeighbour(legs: DuctLegGeometry[], index: number, step: -1 | 1): number {
  for (let k = index + step; k >= 0 && k < legs.length; k += step) if (!legs[k]!.vertical) return k;
  return -1;
}

function withPlanPoint(path: DuctPoint3[], from: number, to: number, point: Point2D): void {
  for (let v = from; v <= to; v += 1) path[v] = { ...path[v]!, x: point.x, y: point.y };
}

/** Every level leg still runs its old way and is long enough. */
function directionsKept(before: DuctLegGeometry[], spec: DuctRunSpec): boolean {
  const after = ductLegs(spec);
  return after.every((leg, index) => {
    const old = before[index]!;
    if (old.vertical || leg.vertical) return Boolean(old.vertical) === Boolean(leg.vertical);
    return leg.lengthMm >= MIN_EDITED_LEG_MM - 1e-6 && dot(leg.direction, old.direction) > 0.999;
  });
}

export function moveDuctLegSideways(spec: DuctRunSpec, legIndex: number, offset: Point2D): DuctEditResult | null {
  const legs = ductLegs(spec);
  const leg = legs[legIndex];
  if (!leg || leg.vertical || leg.sloped) return null;
  const n = perp(leg.direction);
  const delta = dot(offset, n);
  if (Math.abs(delta) < 0.5) return null;
  const anchored = spec.start.kind !== 'open';
  const path = spec.path.map((point) => ({ ...point }));
  const shifted = (point: Point2D) => ({ x: point.x + n.x * delta, y: point.y + n.y * delta });
  const shifts = new Map<number, number>();

  // Start side: the leg's first vertex (and any riser stacked under it).
  const before = levelNeighbour(legs, legIndex, -1);
  const startVertex = spec.path[legIndex]!;
  let newStart: Point2D;
  if (legIndex === 0 || (before < 0 && anchored)) {
    if (anchored) return null;
    newStart = shifted(startVertex);
    withPlanPoint(path, 0, legIndex, newStart);
  } else if (before < 0) {
    newStart = shifted(startVertex);
    withPlanPoint(path, 0, legIndex, newStart);
  } else {
    const previous = legs[before]!;
    newStart = intersect(previous.start, previous.direction, shifted(startVertex), leg.direction) ?? shifted(startVertex);
    withPlanPoint(path, before + 1, legIndex, newStart);
  }
  const startSlide = dot({ x: newStart.x - startVertex.x, y: newStart.y - startVertex.y }, leg.direction);
  if (Math.abs(startSlide) > 1e-6) shifts.set(legIndex, -startSlide);

  // End side: the leg's last vertex (and any riser stacked on it); the next level leg keeps its far end.
  const after = levelNeighbour(legs, legIndex, 1);
  const endVertex = spec.path[legIndex + 1]!;
  if (after < 0) {
    withPlanPoint(path, legIndex + 1, spec.path.length - 1, shifted(endVertex));
  } else {
    const next = legs[after]!;
    const newEnd = intersect(shifted(endVertex), leg.direction, next.end, next.direction) ?? shifted(endVertex);
    withPlanPoint(path, legIndex + 1, after, newEnd);
    const nextSlide = dot({ x: newEnd.x - next.start.x, y: newEnd.y - next.start.y }, next.direction);
    if (Math.abs(nextSlide) > 1e-6) shifts.set(after, -nextSlide);
  }
  const edited = { ...spec, path };
  return directionsKept(legs, edited) ? { spec: edited, stationShiftByLeg: shifts } : null;
}

export function moveDuctRunEnd(spec: DuctRunSpec, point: Point2D): DuctEditResult | null {
  const legs = ductLegs(spec);
  const last = legs[legs.length - 1];
  if (!last || last.vertical || last.sloped) return null;
  const length = Math.max(MIN_EDITED_LEG_MM, dot({ x: point.x - last.start.x, y: point.y - last.start.y }, last.direction));
  const end = { x: last.start.x + last.direction.x * length, y: last.start.y + last.direction.y * length };
  if (Math.hypot(end.x - last.end.x, end.y - last.end.y) < 0.5) return null;
  const path = spec.path.map((vertex, index) => (index === spec.path.length - 1 ? { ...vertex, ...end } : { ...vertex }));
  return { spec: { ...spec, path }, stationShiftByLeg: new Map() };
}

export function moveDuctRiser(spec: DuctRunSpec, legIndex: number, offset: Point2D): DuctEditResult | null {
  const legs = ductLegs(spec);
  const riser = legs[legIndex];
  if (!riser?.vertical) return null;
  const heading = riser.direction;
  const along = dot(offset, heading);
  if (Math.abs(along) < 0.5) return null;
  // The whole stack of vertical legs at this plan point moves.
  let first = legIndex;
  while (first > 0 && legs[first - 1]!.vertical) first -= 1;
  let last = legIndex;
  while (last + 1 < legs.length && legs[last + 1]!.vertical) last += 1;
  if (first === 0 && spec.start.kind !== 'open') return null;
  const point = { x: riser.start.x + heading.x * along, y: riser.start.y + heading.y * along };
  const path = spec.path.map((vertex) => ({ ...vertex }));
  withPlanPoint(path, first, last + 1, point);
  const shifts = new Map<number, number>();
  const next = legs[last + 1];
  if (next && !next.vertical) {
    const slide = dot({ x: point.x - riser.start.x, y: point.y - riser.start.y }, next.direction);
    if (Math.abs(slide) > 1e-6) shifts.set(last + 1, -slide);
  }
  const edited = { ...spec, path };
  return directionsKept(legs, edited) ? { spec: edited, stationShiftByLeg: shifts } : null;
}

/** Set a riser's rise (+ up, − down, mm); the run after it moves up or down with it. */
export function setDuctRiserRise(spec: DuctRunSpec, legIndex: number, riseMm: number): DuctEditResult | null {
  const legs = ductLegs(spec);
  const riser = legs[legIndex];
  if (!riser?.vertical || Math.abs(riseMm) < MIN_EDITED_LEG_MM) return null;
  const change = riseMm - (riser.end.z - riser.start.z);
  if (Math.abs(change) < 0.5) return null;
  const path = spec.path.map((vertex, index) => (index > legIndex ? { ...vertex, z: vertex.z + change } : { ...vertex }));
  return { spec: { ...spec, path }, stationShiftByLeg: new Map() };
}

/**
 * Moves an interior 2D elbow/corner vertex `nodeIndex` toward `target` while keeping
 * every adjacent leg's fabrication angle intact (stretching adjacent legs along their
 * centrelines and accumulating station shifts for any take-offs on affected legs).
 */
export function moveDuctCorner(
  spec: DuctRunSpec,
  nodeIndex: number,
  target: Point2D,
): DuctEditResult | null {
  if (nodeIndex <= 0 || nodeIndex >= spec.path.length - 1) return null;
  const orig = spec.path[nodeIndex]!;
  const legs = ductLegs(spec);
  const before = legs[nodeIndex - 1]?.vertical
    ? levelNeighbour(legs, nodeIndex - 1, -1)
    : nodeIndex - 1;
  const after = legs[nodeIndex]?.vertical
    ? levelNeighbour(legs, nodeIndex, 1)
    : nodeIndex;
  if (before < 0 && after < 0) return null;

  const snappedTarget = {
    x: orig.x + Math.round((target.x - orig.x) / 10) * 10,
    y: orig.y + Math.round((target.y - orig.y) / 10) * 10,
  };
  if (Math.hypot(snappedTarget.x - orig.x, snappedTarget.y - orig.y) < 0.5) return null;

  let workingSpec = spec;
  const shifts = new Map<number, number>();
  let appliedAny = false;

  const mergeShifts = (stepShifts: Map<number, number>) => {
    for (const [legIdx, delta] of stepShifts) {
      shifts.set(legIdx, (shifts.get(legIdx) ?? 0) + delta);
    }
  };

  if (before >= 0) {
    const cornerNow = workingSpec.path[nodeIndex]!;
    const step1 = moveDuctLegSideways(workingSpec, before, {
      x: snappedTarget.x - cornerNow.x,
      y: snappedTarget.y - cornerNow.y,
    });
    if (step1) {
      workingSpec = step1.spec;
      mergeShifts(step1.stationShiftByLeg);
      appliedAny = true;
    }
  }

  if (after >= 0) {
    const cornerNow = workingSpec.path[nodeIndex]!;
    const step2 = moveDuctLegSideways(workingSpec, after, {
      x: snappedTarget.x - cornerNow.x,
      y: snappedTarget.y - cornerNow.y,
    });
    if (step2) {
      workingSpec = step2.spec;
      mergeShifts(step2.stationShiftByLeg);
      appliedAny = true;
    }
  }

  return appliedAny ? { spec: workingSpec, stationShiftByLeg: shifts } : null;
}

/**
 * Splits level straight leg `legIndex` at the projection of `point` so either half
 * can then be dragged sideways to form an offset jog around an obstacle.
 */
export function insertDuctVertex(
  spec: DuctRunSpec,
  legIndex: number,
  point: Point2D,
): { spec: DuctRunSpec; insertedNodeIndex: number; stationMm: number } | null {
  const legs = ductLegs(spec);
  const leg = legs[legIndex];
  const section = spec.legs[legIndex];
  if (!leg || !section || leg.vertical || leg.sloped) return null;
  if (leg.lengthMm < MIN_EDITED_LEG_MM * 2 + 20) return null;

  const rawStation = dot({ x: point.x - leg.start.x, y: point.y - leg.start.y }, leg.direction);
  const stationMm = Math.max(
    MIN_EDITED_LEG_MM,
    Math.min(leg.lengthMm - MIN_EDITED_LEG_MM, Math.round(rawStation / 10) * 10),
  );
  if (stationMm < MIN_EDITED_LEG_MM || leg.lengthMm - stationMm < MIN_EDITED_LEG_MM) return null;

  const splitVertex: DuctPoint3 = {
    x: leg.start.x + leg.direction.x * stationMm,
    y: leg.start.y + leg.direction.y * stationMm,
    z: leg.start.z,
  };
  const insertedNodeIndex = legIndex + 1;
  const newPath: DuctPoint3[] = [
    ...spec.path.slice(0, insertedNodeIndex).map((p) => ({ ...p })),
    splitVertex,
    ...spec.path.slice(insertedNodeIndex).map((p) => ({ ...p })),
  ];
  const newLegs = [
    ...spec.legs.slice(0, insertedNodeIndex).map((l) => ({ ...l })),
    { ...section },
    ...spec.legs.slice(insertedNodeIndex).map((l) => ({ ...l })),
  ];
  const nodeOverrides: Record<string, DuctNodeOverride> = {};
  for (const [key, override] of Object.entries(spec.nodeOverrides)) {
    const idx = Number(key);
    nodeOverrides[String(idx >= insertedNodeIndex ? idx + 1 : idx)] = override;
  }
  const inline: DuctInlineAccessory[] = (spec.inline ?? []).map((item) => {
    if (item.legIndex > legIndex) return { ...item, legIndex: item.legIndex + 1 };
    if (item.legIndex === legIndex && item.stationMm > stationMm) {
      return { ...item, legIndex: legIndex + 1, stationMm: Math.round((item.stationMm - stationMm) * 10) / 10 };
    }
    return { ...item };
  });
  const { inline: _inline, ...rest } = spec;
  return {
    spec: {
      ...rest,
      path: newPath,
      legs: newLegs,
      nodeOverrides,
      ...(inline.length ? { inline } : {}),
    },
    insertedNodeIndex,
    stationMm,
  };
}

/**
 * Splits a straight leg and updates all `tap` branches on/after `legIndex` so
 * their world-space take-off positions remain unchanged.
 */
export function applyInsertDuctVertex(
  scene: readonly HvacElement[],
  element: HvacElement,
  legIndex: number,
  point: Point2D,
): HvacElement[] | null {
  const spec = readDuctRunSpec(element);
  if (!spec || spec.legacy || spec.locked) return null;
  const split = insertDuctVertex(spec, legIndex, point);
  if (!split) return null;

  const updatedRun = ductRunElementWithSpec(element, split.spec);
  const branchUpdates: HvacElement[] = [];
  for (const branch of ductBranchesOf(element.id, scene)) {
    if (branch.start.kind !== 'tap') continue;
    if (branch.start.legIndex > legIndex) {
      branchUpdates.push(
        ductRunElementWithSpec(branch.element, {
          ...branch.spec,
          start: { ...branch.start, legIndex: branch.start.legIndex + 1 },
        }),
      );
    } else if (branch.start.legIndex === legIndex && branch.start.stationMm > split.stationMm) {
      branchUpdates.push(
        ductRunElementWithSpec(branch.element, {
          ...branch.spec,
          start: {
            ...branch.start,
            legIndex: legIndex + 1,
            stationMm: Math.round((branch.start.stationMm - split.stationMm) * 10) / 10,
          },
        }),
      );
    }
  }
  return [updatedRun, ...branchUpdates];
}

/**
 * Removes an inline collinear vertex `nodeIndex` (merging the two level legs back
 * into a single straight) while keeping any `tap` branches and inline accessories
 * at their exact world stations.
 */
export function applyRemoveDuctCollinearVertex(
  scene: readonly HvacElement[],
  element: HvacElement,
  nodeIndex: number,
): HvacElement[] | null {
  const spec = readDuctRunSpec(element);
  if (!spec || spec.legacy || spec.locked || nodeIndex <= 0 || nodeIndex >= spec.path.length - 1) return null;
  const merged = mergeInlineLegs(spec, new Set([nodeIndex]));
  if (merged.spec.legs.length === spec.legs.length) return null;

  const updatedRun = ductRunElementWithSpec(element, merged.spec);
  const branchUpdates: HvacElement[] = [];
  for (const branch of ductBranchesOf(element.id, scene)) {
    if (branch.start.kind !== 'tap') continue;
    const relocated = merged.relocate(branch.start.legIndex, branch.start.stationMm);
    if (relocated.legIndex === branch.start.legIndex && Math.abs(relocated.stationMm - branch.start.stationMm) < 1e-6) {
      continue;
    }
    branchUpdates.push(
      ductRunElementWithSpec(branch.element, {
        ...branch.spec,
        start: { ...branch.start, legIndex: relocated.legIndex, stationMm: relocated.stationMm },
      }),
    );
  }
  return [updatedRun, ...branchUpdates];
}

/**
 * Slides a `tap` branch's take-off along its parent trunk leg while elastically
 * keeping its downstream end (e.g. diffuser flex runout) connected.
 */
export function slideDuctTakeoff(
  scene: readonly HvacElement[],
  branchElement: HvacElement,
  worldPoint: Point2D,
  settings: DuctDesignSettings,
): HvacElement[] | null {
  const spec = readDuctRunSpec(branchElement);
  if (!spec || spec.legacy || spec.locked || spec.start.kind !== 'tap') return null;
  const { parentRunId } = spec.start;
  const parent = scene.find((candidate) => candidate.id === parentRunId);
  const parentSpec = parent && isDuctElement(parent) ? readDuctRunSpec(parent) : null;
  if (!parentSpec) return null;
  const parentLegs = ductLegs(parentSpec);
  const leg = parentLegs[spec.start.legIndex];
  const firstSection = spec.legs[0];
  if (!leg || leg.vertical || !firstSection) return null;

  const halfOpening = (firstSection.diameterMm ?? firstSection.widthMm) / 2;
  const minStation = Math.min(leg.lengthMm / 2, halfOpening + 50);
  const maxStation = Math.max(leg.lengthMm / 2, leg.lengthMm - halfOpening - 50);
  const rawAlong = dot({ x: worldPoint.x - leg.start.x, y: worldPoint.y - leg.start.y }, leg.direction);
  const stationMm = Math.max(minStation, Math.min(maxStation, Math.round(rawAlong / 10) * 10));
  if (Math.abs(stationMm - spec.start.stationMm) < 1) return null;

  const updatedBranch = ductRunElementWithSpec(branchElement, {
    ...spec,
    start: { ...spec.start, stationMm },
  });
  const trialScene = scene.map((candidate) => (candidate.id === branchElement.id ? updatedBranch : candidate));
  const reanchored = reanchorBranchesKeepingEnds(trialScene, new Map([[branchElement.id, updatedBranch]]), settings);
  const reanchoredIds = new Set(reanchored.map((item) => item.id));
  return reanchoredIds.has(branchElement.id) ? reanchored : [updatedBranch, ...reanchored];
}

/**
 * The edited run and everything that follows it, as they will be stored: its
 * take-offs on slid legs keep their place, and the branch tree re-anchors.
 */
export function applyDuctRunEdit(
  scene: readonly HvacElement[],
  element: HvacElement,
  result: DuctEditResult,
  settings: DuctDesignSettings,
): HvacElement[] {
  const next = ductRunElementWithSpec(element, result.spec);
  const adjusted = new Map<string, HvacElement>();
  for (const branch of ductBranchesOf(element.id, scene)) {
    if (branch.start.kind !== 'tap') continue;
    const shift = result.stationShiftByLeg.get(branch.start.legIndex);
    if (!shift) continue;
    adjusted.set(branch.element.id, ductRunElementWithSpec(branch.element, {
      ...branch.spec, start: { ...branch.start, stationMm: Math.round((branch.start.stationMm + shift) * 10) / 10 },
    }));
  }
  const updated = scene.map((candidate) => (candidate.id === element.id ? next : adjusted.get(candidate.id) ?? candidate));
  const followers = reanchorBranches(updated, new Map([[element.id, next]]), settings);
  const followerIds = new Set(followers.map((follower) => follower.id));
  return [next, ...followers, ...[...adjusted.values()].filter((branch) => !followerIds.has(branch.id))];
}
