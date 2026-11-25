/**
 * An access door set beside each fire damper of the runs a design lays, by the planner's own rule for an accessory in a
 * straight (clear of the fittings, the take-offs, the walls and the other accessories), within reach of the damper
 * (FIRE_DAMPER_DOOR_REACH_MM): against its sleeve, else a whole piece of duct away, the unit's side of the wall first.
 * A spot is taken only where the run stays as sound: no more of any issue of its plan or of its supports, and no new
 * piece of duct too short to make (the door's section takes one up, where that leaves it whole). A damper with no such
 * spot beside it keeps its door in the schedule, set by hand. Pure.
 */
import type { HvacElement } from '../../../../types';

import { priceDuctPlans } from './ductEconomics';
import { inlineAccessoryLengthMm, planDuctRunSpec, type DuctFabricationPlan, type DuctPiece } from './ductFabricationPlanner';
import { ductRunElementWithSpec } from './ductFollow';
import { ductLegs } from './ductGeometry';
import type { DuctDesignSettings } from './ductSettings';
import { planDuctSupports } from './ductSupports';
import { nextInlineId, readDuctRunSpec, type DuctInlineAccessory, type DuctRunSpec } from './ductTypes';
import { doorsBesideDampers, FIRE_DAMPER_DOOR_REACH_MM } from './fireDamperDoors';

/** Spots past the one against the sleeve: this far apart (mm). */
const STEP_MM = 50;
/** Kept between two pieces laid against each other (mm): rounding never makes an overlap of it, and the planner closes it. */
const FLUSH_MM = 0.1;

/** How far from the sleeve a door is tried (mm): against it, else a whole piece of duct away, and on to the reach. */
function doorGaps(settings: DuctDesignSettings): number[] {
  const list = [0];
  for (let gap = settings.minMakeUpPieceMm; gap <= FIRE_DAMPER_DOOR_REACH_MM; gap += STEP_MM) list.push(gap);
  return list;
}

/** A run as planned, with how many of each issue it has (its supports' among them), its hangers, and its pieces too short to make. */
interface PlannedRun {
  plan: DuctFabricationPlan;
  issues: Map<string, number>;
  hangers: number;
  straps: number;
  short: number;
  /** The shortest of them (mm; Infinity: none). */
  shortestMm: number;
}

const tooShort = (piece: DuctPiece, settings: DuctDesignSettings) => piece.kind === 'straight' && piece.lengthMm < settings.minMakeUpPieceMm - 0.5;

function planned(runId: string, spec: DuctRunSpec, scene: readonly HvacElement[], settings: DuctDesignSettings): PlannedRun {
  const plan = planDuctRunSpec(runId, spec, { settings, scene });
  const supports = planDuctSupports(plan, scene, settings);
  const issues = new Map<string, number>();
  for (const issue of [...plan.issues, ...supports.issues]) {
    if (issue.severity === 'info') continue;
    const key = `${issue.severity}:${issue.code}`;
    issues.set(key, (issues.get(key) ?? 0) + 1);
  }
  const straps = supports.hangers.filter((hanger) => hanger.kind === 'strap').length;
  const short = plan.pieces.filter((piece) => tooShort(piece, settings)).map((piece) => piece.lengthMm);
  return { plan, issues, straps, hangers: supports.hangers.length - straps, short: short.length, shortestMm: Math.min(...short) };
}

const soundAs = (after: PlannedRun, before: PlannedRun) => [...after.issues].every(([kind, count]) => count <= (before.issues.get(kind) ?? 0));
const tidyAs = (after: PlannedRun, before: PlannedRun) => after.short <= before.short && after.shortestMm >= before.shortestMm - 0.5;
const priceOf = (run: PlannedRun, settings: DuctDesignSettings) => priceDuctPlans([run.plan], settings, run.hangers, run.straps).total;

interface RunWithDoor { spec: DuctRunSpec; run: PlannedRun }

/** The run with a door beside one of its dampers (null: no spot beside it takes one). */
function withDoorBeside(runId: string, spec: DuctRunSpec, now: PlannedRun, damper: DuctPiece, scene: readonly HvacElement[], settings: DuctDesignSettings): RunWithDoor | null {
  const { legIndex } = damper;
  const legStart = ductLegs(spec).slice(0, legIndex).reduce((sum, leg) => sum + leg.lengthMm, 0);
  const door: DuctInlineAccessory = { id: nextInlineId(spec.inline), kind: 'access-door', legIndex, stationMm: 0 };
  const own = inlineAccessoryLengthMm(door, spec.legs[legIndex]!, settings);
  const to2 = (value: number) => Math.round(value * 100) / 100;
  /** Its section between two stations of the leg. */
  const between = (fromMm: number, toMm: number): RunWithDoor | null => {
    if (fromMm < 0) return null;
    const lengthMm = to2(toMm - fromMm);
    const set = { ...door, stationMm: to2((fromMm + toMm) / 2), ...(lengthMm > own + 0.5 ? { lengthMm } : {}) };
    const candidate: DuctRunSpec = { ...spec, inline: [...(spec.inline ?? []), set] };
    const run = planned(runId, candidate, scene, settings);
    return doorsBesideDampers(run.plan).has(damper.penetrationKey!) && soundAs(run, now) ? { spec: candidate, run } : null;
  };
  for (const gap of doorGaps(settings)) {
    for (const before of [true, false]) {
      const near = before ? damper.stationStartMm - legStart - gap - FLUSH_MM : damper.stationEndMm - legStart + gap + FLUSH_MM;
      const tried = before ? between(near - own, near) : between(near, near + own);
      if (!tried) continue;
      if (tidyAs(tried.run, now)) return tried;
      // What is left between it and the next fitting is too short to make: its section takes that up.
      const laid = tried.run.plan.pieces.find((piece) => piece.inlineId === door.id)!;
      const left = tried.run.plan.pieces.find((piece) => piece.legIndex === legIndex && tooShort(piece, settings)
        && Math.abs(before ? piece.stationEndMm - laid.stationStartMm : piece.stationStartMm - laid.stationEndMm) < 1);
      const longer = !left ? null : before ? between(left.stationStartMm - legStart + FLUSH_MM, near) : between(near, left.stationEndMm - legStart - FLUSH_MM);
      if (longer && tidyAs(longer.run, now)) return longer;
    }
  }
  return null;
}

export interface FireDamperDoorsPlaced {
  runs: HvacElement[];
  /** The plans of the runs that got a door, by run id. */
  plans: Map<string, DuctFabricationPlan>;
  /** Doors set, and dampers no spot is beside. */
  placed: number;
  byHand: number;
  /** What the doors change in the price, each priced with its damper already: the joints at its section's ends, the hangers. */
  addedCost: number;
}

/** `runs` with a door beside each fire damper they have (`base`: the drawing they are laid in, without them). */
export function withFireDamperDoors(runs: readonly HvacElement[], base: readonly HvacElement[], settings: DuctDesignSettings): FireDamperDoorsPlaced {
  const out = new Map(runs.map((run) => [run.id, run]));
  const result: FireDamperDoorsPlaced = { runs: [], plans: new Map(), placed: 0, byHand: 0, addedCost: 0 };
  for (const run of runs) {
    const spec = readDuctRunSpec(run);
    if (!spec) continue;
    const scene = [...base, ...out.values()];
    const first = planned(run.id, spec, scene, settings);
    let now: RunWithDoor = { spec, run: first };
    for (const damper of first.plan.pieces) {
      if (damper.kind !== 'fire-damper' || damper.penetrationKey === undefined || doorsBesideDampers(now.run.plan).has(damper.penetrationKey)) continue;
      const set = withDoorBeside(run.id, now.spec, now.run, damper, scene, settings);
      if (set) now = set;
      result[set ? 'placed' : 'byHand'] += 1;
    }
    if (now.spec === spec) continue;
    out.set(run.id, ductRunElementWithSpec(run, now.spec));
    result.plans.set(run.id, now.run.plan);
    result.addedCost += priceOf(now.run, settings) - priceOf(first, settings);
  }
  result.runs = runs.map((run) => out.get(run.id)!);
  return result;
}
