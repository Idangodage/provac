/**
 * A crossover: where a duct crosses another in a ceiling void, the smaller goes under (or over) the larger, which
 * keeps its level (the main, laid first: the largest and least flexible service). One geometry for every stage that
 * needs it (the router's price and room, the realiser's path, the system resize, the supports), so they agree.
 *
 *  - Under first (the upper zone is the structure's and the main's), over where only the upper room fits; with no
 *    void floor known (nothing under the ducts said), over only.
 *  - 25 mm between the two insulated ducts.
 *  - Where the room is short, a rectangular duct is flattened at the crossing to the same area (the velocity kept),
 *    up to 4 : 1 and never under 150 mm high; flattened on its own level before the drop and restored after the rise.
 *    A round duct crosses at its own size. Below that, no crossing there.
 *  - The drop and the rise are vertical offsets: two elbows where the step holds them, else one ogee (the planner's
 *    mergeOffsets makes that choice from the path).
 *
 * Levels are a duct's clear (inside) bottom, as on a run's path; bands are outer (sheet and insulation included).
 *
 * PURE.
 */
import { soffitGapMm } from './ductClearance';
import { jogOffset } from './ductOffsets';
import { ductVoidGaps, type DuctDesignSettings } from './ductSettings';
import { ductRectStepMm } from './ductSizeCatalog';
import type { DuctLeg, DuctNodeOverride, DuctPoint3, DuctRunSpec } from './ductTypes';

/** Between the two insulated ducts at a crossing (mm, practice). */
export const DUCT_CROSSING_GAP_MM = 25;
/** The lowest a duct may be flattened to at a crossing (mm). */
export const CROSSING_MIN_HEIGHT_MM = 150;
/** The flattest a duct may be made at a crossing (width : height). */
export const CROSSING_MAX_ASPECT = 4;

/** What a duct crosses there, and the room round it. */
export interface DuctCrossingRoom {
  /** The crossed duct's outer band (mm). */
  crossedBottomZ: number;
  crossedTopZ: number;
  /** The structure's underside over the crossing (mm). */
  soffitZ: number;
  /** The lowest a duct's outer bottom may come there (the ceiling, the terminals under it); null when not known. */
  floorZ: number | null;
  /** The crossing duct's level as routed: its clear bottom (mm). */
  levelZ: number;
  /** Its insulation (mm). */
  insulationMm: number;
}

export type DuctCrossingSettings = Pick<DuctDesignSettings, 'elbowNeckMm' | 'elbowCentrelineRatio' | 'rectStepMm' | 'sizeSeries'
  | 'transitionTaperDeg'> & Partial<Pick<DuctDesignSettings, 'voidHangerGapMm'>>;

export interface DuctCrossingPlan {
  side: 'under' | 'over';
  /** The duct's section at the crossing: its own, or flattened to the same area. */
  section: DuctLeg;
  flattened: boolean;
  /** The crossing stretch's clear bottom (mm) and the step down (under) or up (over) to it from the routed level. */
  levelZ: number;
  stepMm: number;
  /**
   * Along the route: from the crossed duct's near outer face back to the drop (the offset's turn there, and the
   * gap), and the straight the drop then needs before it (the offset's lead, and a flattening transition's length).
   * The same each side of the crossed duct, mirrored.
   */
  approachMm: number;
  leadMm: number;
}

export type DuctCrossingResult = { ok: true; plan: DuctCrossingPlan } | { ok: false; reason: string };

const isRound = (leg: DuctLeg) => leg.diameterMm !== undefined;

/** A rectangular section flattened to `heightMm` with its area kept (rounded up to the step), or null past 4 : 1. */
function flattenedTo(section: DuctLeg, heightMm: number, stepMm: number): DuctLeg | null {
  if (isRound(section) || heightMm < CROSSING_MIN_HEIGHT_MM - 0.5) return null;
  const height = Math.floor(heightMm / stepMm) * stepMm;
  if (height < CROSSING_MIN_HEIGHT_MM - 0.5) return null;
  const width = Math.max(section.widthMm, Math.ceil((section.widthMm * section.heightMm) / height / stepMm) * stepMm);
  return width / height > CROSSING_MAX_ASPECT + 1e-9 ? null : { widthMm: width, heightMm: height };
}

/**
 * The horizontal reach a vertical step of `stepMm` takes for a duct `inPlaneMm` high (its offset's in-plane size):
 * two elbows where the step holds both (each its setback, half the size, and its neck), else one ogee (the planner's
 * jogOffset: its arcs' run, and its necks).
 */
export function verticalOffsetReachMm(stepMm: number, inPlaneMm: number, settings: Pick<DuctCrossingSettings, 'elbowNeckMm' | 'elbowCentrelineRatio'>): number {
  const elbow = inPlaneMm / 2 + settings.elbowNeckMm;
  if (stepMm >= 2 * elbow) return elbow;
  const ogee = jogOffset({ x: 0, y: 0 }, { x: 0, y: -stepMm }, { x: 1, y: 0 }, inPlaneMm, settings.elbowNeckMm, settings.elbowCentrelineRatio * inPlaneMm)
    ?? jogOffset({ x: 0, y: 0 }, { x: 0, y: -stepMm }, { x: 1, y: 0 }, inPlaneMm, settings.elbowNeckMm, 0);
  return ogee ? Math.max(ogee.consumeInMm, ogee.consumeOutMm) : elbow;
}

/** The length of a transition between two sections at the design taper, its necks included (concentric across, flat bottom). */
function transitionMm(from: DuctLeg, to: DuctLeg, settings: Pick<DuctCrossingSettings, 'elbowNeckMm' | 'transitionTaperDeg'>): number {
  if (Math.abs(from.widthMm - to.widthMm) < 0.5 && Math.abs(from.heightMm - to.heightMm) < 0.5) return 0;
  const rise = Math.max(Math.abs(to.widthMm - from.widthMm) / 2, Math.abs(to.heightMm - from.heightMm));
  return 2 * settings.elbowNeckMm + Math.ceil(rise / Math.tan((settings.transitionTaperDeg * Math.PI) / 180) / 10) * 10;
}

/**
 * How a duct of `section` crosses the duct whose band is given, or why it cannot there ("the void is 450 mm at the
 * crossing; the two ducts need 620"). The crossed duct keeps its level.
 */
export function planDuctCrossing(section: DuctLeg, room: DuctCrossingRoom, settings: DuctCrossingSettings): DuctCrossingResult {
  const ins = room.insulationMm;
  const step = ductRectStepMm(settings);
  const outer = (leg: DuctLeg) => (leg.diameterMm ?? leg.heightMm) + 2 * ins;
  const make = (side: 'under' | 'over', leg: DuctLeg, levelZ: number): DuctCrossingResult => {
    const stepMm = Math.abs(room.levelZ - levelZ);
    const inPlane = leg.diameterMm ?? leg.heightMm;
    const reach = verticalOffsetReachMm(stepMm, inPlane, settings);
    const flattening = transitionMm(section, leg, settings);
    return {
      ok: true,
      plan: {
        side, section: leg, flattened: leg !== section, levelZ, stepMm,
        approachMm: DUCT_CROSSING_GAP_MM + ins + reach, leadMm: reach + flattening,
      },
    };
  };
  // Under: its outer top 25 mm below the crossed duct's outer bottom, its outer bottom on or above the floor.
  const underTop = room.crossedBottomZ - DUCT_CROSSING_GAP_MM;
  if (room.floorZ !== null) {
    const roomUnder = underTop - room.floorZ;
    if (roomUnder >= outer(section) - 0.5) return make('under', section, underTop - ins - (section.diameterMm ?? section.heightMm));
    const flat = flattenedTo(section, roomUnder - 2 * ins, step);
    if (flat) return make('under', flat, underTop - ins - flat.heightMm);
  }
  // Over: its outer bottom 25 mm above the crossed duct's outer top, its outer top under the soffit's gap.
  const overBottom = room.crossedTopZ + DUCT_CROSSING_GAP_MM;
  // (Clear of the soffit as every duct hangs: its sheet by the hangers' gap, or by its insulation and its air.)
  const hangerGap = soffitGapMm(ductVoidGaps(settings).hangerMm, ins) - ins;
  const roomOver = room.soffitZ - hangerGap - overBottom;
  if (roomOver >= outer(section) - 0.5) return make('over', section, overBottom + ins);
  const flat = flattenedTo(section, roomOver - 2 * ins, step);
  if (flat) return make('over', flat, overBottom + ins);
  const need = outer(isRound(section) ? section : { widthMm: section.widthMm, heightMm: Math.min(section.heightMm, CROSSING_MIN_HEIGHT_MM) })
    + (room.crossedTopZ - room.crossedBottomZ) + DUCT_CROSSING_GAP_MM;
  const voidMm = room.soffitZ - hangerGap - (room.floorZ ?? room.crossedBottomZ);
  return {
    ok: false,
    reason: `the void is ${Math.round(Math.max(0, voidMm))} mm at the crossing; the two ducts need ${Math.round(need)}${room.floorZ === null ? ' (with nothing said under the ducts, a crossing goes over)' : ''}`,
  };
}

/** A duct a run may cross: its plan box where it lies (world, axis-aligned) and its outer band. */
export interface CrossedDuct {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  bottomZ: number;
  topZ: number;
}

/** A crossover made on a run: the leg it was on (before), what it crosses, and how. */
export interface MadeCrossing {
  id: string;
  legIndex: number;
  plan: DuctCrossingPlan;
}

/** Whether the run turns at node `index` (an elbow there; else straight through: a change of section or nothing). */
function turnsAt(spec: Pick<DuctRunSpec, 'path'>, index: number): boolean {
  const before = spec.path[index - 1];
  const at = spec.path[index];
  const after = spec.path[index + 1];
  if (!before || !at || !after) return false;
  const u = { x: at.x - before.x, y: at.y - before.y, z: at.z - before.z };
  const v = { x: after.x - at.x, y: after.y - at.y, z: after.z - at.z };
  const lu = Math.hypot(u.x, u.y, u.z);
  const lv = Math.hypot(v.x, v.y, v.z);
  return lu > 1e-6 && lv > 1e-6 && (u.x * v.x + u.y * v.y + u.z * v.z) / (lu * lv) < 1 - 1e-9;
}

/** Where a straight from `a` to `b` passes through a box in plan: the fractions along it it enters and leaves (or null). */
function throughBox(a: { x: number; y: number }, b: { x: number; y: number }, box: CrossedDuct): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, box.minX, box.maxX], [a.y, b.y - a.y, box.minY, box.maxY]] as const) {
    if (Math.abs(d) < 1e-9) {
      // (On a face counts as through: a run along a joint between two of a duct's boxes meets it.)
      if (p < lo || p > hi) return null;
      continue;
    }
    let u0 = (lo - p) / d;
    let u1 = (hi - p) / d;
    if (u0 > u1) [u0, u1] = [u1, u0];
    t0 = Math.max(t0, u0);
    t1 = Math.min(t1, u1);
    if (t0 >= t1) return null;
  }
  return [t0, t1];
}

/**
 * A run with its crossovers made: where a level leg passes through another duct at its own level, the leg is broken
 * into the run up to the drop, the drop, the stretch under (or over) the other duct, the rise and the run on;
 * flattened between its flattening transitions where the room is short. A crossing that does not fit the leg (too
 * near a fitting at either end, or no room in the void) is left out and said in `failures`: the run is unchanged
 * there and its clash stays to be seen. A packaged unit's connection (its first `leadLegs`) is never changed.
 */
export function withDuctCrossings(
  spec: DuctRunSpec,
  crossed: readonly CrossedDuct[],
  room: { soffitZ: number; floorZ: number | null },
  settings: DuctCrossingSettings,
): { spec: DuctRunSpec; made: MadeCrossing[]; failures: string[] } {
  const ins = spec.insulationThicknessMm;
  const path: DuctPoint3[] = [{ ...spec.path[0]! }];
  const legs: DuctLeg[] = [];
  const overrides: Record<string, DuctNodeOverride> = {};
  const made: MadeCrossing[] = [];
  const failures: string[] = [];
  const carry = (fromNode: number) => {
    const own = spec.nodeOverrides[String(fromNode)];
    if (own) overrides[String(path.length - 1)] = { ...own };
  };
  carry(0);
  for (let index = 0; index < spec.legs.length; index += 1) {
    const a = spec.path[index]!;
    const b = spec.path[index + 1]!;
    const section = spec.legs[index]!;
    const plan = Math.hypot(b.x - a.x, b.y - a.y);
    const level = Math.abs(b.z - a.z) < 0.5 && plan > 1;
    const lead = index < (spec.leadLegs ?? 0);
    const along = level ? { x: (b.x - a.x) / plan, y: (b.y - a.y) / plan } : { x: 0, y: 0 };
    // Room kept clear of the fittings at the leg's ends: an elbow (its setback and neck), the transition a change of
    // section starts on this leg, the run's own start (a collar and its connector, or a take-off and its damper);
    // a straight-through node ahead keeps only a margin (its transition is on the next leg).
    const elbow = section.widthMm / 2 + settings.elbowNeckMm + 50;
    const startReserve = index === 0 ? 400 : turnsAt(spec, index) ? elbow : transitionMm(spec.legs[index - 1]!, section, settings) + 50;
    const endReserve = index === spec.legs.length - 1 ? 50 : turnsAt(spec, index + 1) ? elbow : 50;
    const height = section.diameterMm ?? section.heightMm;
    const found = level && !lead ? crossed
      .filter((duct) => duct.bottomZ < a.z + height + ins + DUCT_CROSSING_GAP_MM && duct.topZ > a.z - ins - DUCT_CROSSING_GAP_MM)
      .map((duct) => ({ duct, t: throughBox(a, b, duct) }))
      .filter((entry): entry is { duct: CrossedDuct; t: [number, number] } => entry.t !== null)
      .sort((p, q) => p.t[0] - q.t[0]) : [];
    let cursor = 0; // (mm along the leg already placed)
    for (const { duct, t } of found) {
      const near = t[0] * plan;
      const far = t[1] * plan;
      const result = planDuctCrossing(section, { crossedBottomZ: duct.bottomZ, crossedTopZ: duct.topZ, soffitZ: room.soffitZ, floorZ: room.floorZ, levelZ: a.z, insulationMm: ins }, settings);
      if (!result.ok) { failures.push(`${duct.id}: ${result.reason}`); continue; }
      const crossing = result.plan;
      // (The offset's own reach; the lead adds a flattening transition's length before it.)
      const reach = verticalOffsetReachMm(crossing.stepMm, crossing.section.diameterMm ?? crossing.section.heightMm, settings);
      const start = near - crossing.approachMm - crossing.leadMm;
      const end = far + crossing.approachMm + crossing.leadMm;
      if (start < Math.max(cursor, startReserve) - 0.5 || end > plan - endReserve + 0.5) {
        failures.push(`${duct.id}: no room on the leg for the crossover (${Math.round(end - start)} mm needed)`);
        continue;
      }
      const at = (distance: number, z: number): DuctPoint3 => ({ x: a.x + along.x * distance, y: a.y + along.y * distance, z });
      const dropAt = near - crossing.approachMm;
      const riseAt = far + crossing.approachMm;
      const flat = crossing.section;
      const marker = (role: 'start' | 'end'): DuctNodeOverride => ({ crossing: { side: crossing.side, role, ...(crossing.flattened ? { heightMm: flat.heightMm } : {}) } });
      // Up to the drop (the flattening transition starts the flattened stretch), down, under, up, on.
      if (crossing.flattened) {
        path.push(at(dropAt - crossing.leadMm, a.z)); legs.push({ ...section });
        overrides[String(path.length - 1)] = marker('start');
        path.push(at(dropAt, a.z)); legs.push({ ...flat });
      } else {
        path.push(at(dropAt, a.z)); legs.push({ ...section });
        overrides[String(path.length - 1)] = marker('start');
      }
      path.push(at(dropAt, crossing.levelZ)); legs.push({ ...flat });
      path.push(at(riseAt, crossing.levelZ)); legs.push({ ...flat });
      path.push(at(riseAt, a.z)); legs.push({ ...flat });
      if (crossing.flattened) {
        path.push(at(riseAt + reach, a.z)); legs.push({ ...flat });
      }
      overrides[String(path.length - 1)] = marker('end');
      made.push({ id: duct.id, legIndex: index, plan: crossing });
      cursor = end;
    }
    path.push({ ...b });
    legs.push({ ...section });
    carry(index + 1);
  }
  if (!made.length) return { spec, made, failures };
  return { spec: { ...spec, path, legs, nodeOverrides: overrides }, made, failures };
}

/**
 * Where along a level polyline (world plan points, mm) its crossovers will be, for the sections the run may have at
 * `levelZ` (its sizes are set after): each the stretch from the drop's lead before the crossed duct to the rise's lead
 * after it, at the longest reach among the sections that can cross there, kept clear of take-offs and reducers as a
 * wall is. None where no section crosses (the run goes round, or its clash is seen).
 */
export function crossoverZones(
  points: ReadonlyArray<{ x: number; y: number }>,
  levelZ: number,
  sections: readonly DuctLeg[],
  crossed: readonly CrossedDuct[],
  room: { soffitZ: number; floorZ: number | null; insulationMm: number },
  settings: DuctCrossingSettings,
): Array<[number, number]> {
  const zones: Array<[number, number]> = [];
  const height = Math.max(...sections.map((section) => section.diameterMm ?? section.heightMm));
  let station = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    for (const duct of crossed) {
      if (!(duct.bottomZ < levelZ + height + room.insulationMm + DUCT_CROSSING_GAP_MM && duct.topZ > levelZ - room.insulationMm - DUCT_CROSSING_GAP_MM)) continue;
      const t = throughBox(a, b, duct);
      if (!t) continue;
      let reach = 0;
      for (const section of sections) {
        const made = planDuctCrossing(section, { crossedBottomZ: duct.bottomZ, crossedTopZ: duct.topZ, soffitZ: room.soffitZ, floorZ: room.floorZ, levelZ, insulationMm: room.insulationMm }, settings);
        if (made.ok) reach = Math.max(reach, made.plan.approachMm + made.plan.leadMm);
      }
      if (reach <= 0) continue;
      zones.push([station + t[0] * length - reach, station + t[1] * length + reach]);
    }
    station += length;
  }
  return zones.sort((p, q) => p[0] - q[0]);
}
