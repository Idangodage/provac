/**
 * The access door beside each fire damper (step 3 B of docs/hvac-route-quality.md): which door serves which damper, the
 * door counted and priced once, and where Auto route sets it. Runs and walls are ductPenetrations.test.ts's, longer: a
 * supply run 5 m ahead of the unit and 4 m across (its elbow takes the last metre of the first leg), a wall across it.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import { buildDuctBom } from './ductBom';
import { tapOrigin } from './ductBranchTargets';
import { withActiveDuctBuilding, type DuctWall } from './ductBuilding';
import { buildDuctRunDraftElement } from './ductDraft';
import { priceDuctPlans } from './ductEconomics';
import { inlineAccessoryLengthMm, planDuctRun, type DuctFabricationPlan } from './ductFabricationPlanner';
import { ductRunElementWithSpec } from './ductFollow';
import { applyDuctSegmentEdit } from './ductSegmentEdits';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { planDuctSupports } from './ductSupports';
import { readDuctRunSpec, roundLeg, type DuctInlineAccessory, type DuctLeg, type DuctRunSpec, type DuctTapStart } from './ductTypes';
import { withFireDamperDoors } from './fireDamperDoorPlacement';
import { doorsBesideDampers, FIRE_DAMPER_DOOR_REACH_MM } from './fireDamperDoors';

const policy = resolveDuctSettings({ fireDamperPolicy: 'all' });
const unit: HvacElement = {
  id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
  elevation: 2600, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5,
  properties: { modelCode: 'FDUM22KXE6F-W', modelUrl: '/models/vrf/maco-vrf-fdum22kxe6f-w.glb' },
};
const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
const lip = supply.lip;

function run(overrides: Partial<DuctRunSpec> = {}, legs: Point2D[] = [{ x: 0, y: -5000 }, { x: 4000, y: 0 }]): HvacElement {
  const points: Point2D[] = [];
  let cursor: Point2D = { x: lip.x, y: lip.y };
  for (const leg of legs) {
    cursor = { x: cursor.x + leg.x, y: cursor.y + leg.y };
    points.push(cursor);
  }
  const element = buildDuctRunDraftElement({ port: supply, points }, 'run');
  return ductRunElementWithSpec(element, { ...readDuctRunSpec(element)!, ...overrides });
}
function wallAcross(stationMm: number, extra: Partial<DuctWall> = {}): DuctWall {
  const centre = { x: lip.x, y: lip.y - stationMm };
  return {
    id: 'w1', a: { x: centre.x - 2000, y: centre.y }, b: { x: centre.x + 2000, y: centre.y },
    thicknessMm: 200, baseZ: 0, topZ: 3000, structural: true, material: 'brick', ...extra,
  };
}
const planOf = (element: HvacElement, walls: DuctWall[], settings: DuctDesignSettings = policy): DuctFabricationPlan =>
  planDuctRun(element, { settings, scene: [unit, element], building: { walls, rooms: [] } })!;
const placedIn = (element: HvacElement, walls: DuctWall[], settings: DuctDesignSettings = policy) =>
  withActiveDuctBuilding(walls, [], () => withFireDamperDoors([element], [unit], settings));
const inlineOf = (element: HvacElement) => readDuctRunSpec(element)!.inline ?? [];
const door = (stationMm: number, id = 'i1'): DuctInlineAccessory => ({ id, kind: 'access-door', legIndex: 0, stationMm });
const doorRows = (plan: DuctFabricationPlan) => buildDuctBom([plan]).filter((row) => row.description.startsWith('Access door'));
const shortPieces = (plan: DuctFabricationPlan) => plan.pieces.filter((piece) => piece.kind === 'straight' && piece.lengthMm < policy.minMakeUpPieceMm - 0.5).map((piece) => piece.lengthMm);
const issues = (plan: DuctFabricationPlan, element: HvacElement) => [...plan.issues, ...planDuctSupports(plan, [unit, element], policy).issues]
  .filter((issue) => issue.severity !== 'info').map((issue) => issue.code).sort();

describe('which door serves which damper', () => {
  it('one on its own straight, within reach; none further off, nor on another leg', () => {
    const wall = wallAcross(1200);
    const damper = planOf(run(), [wall]).pieces.find((piece) => piece.kind === 'fire-damper')!;
    const beside = damper.stationEndMm + 300;
    expect([...doorsBesideDampers(planOf(run({ inline: [door(Math.ceil(beside))] }), [wall])).keys()]).toEqual(['w1:0']);
    const far = damper.stationEndMm + FIRE_DAMPER_DOOR_REACH_MM + 400;
    expect(doorsBesideDampers(planOf(run({ inline: [door(Math.ceil(far))] }), [wall])).size).toBe(0);
    expect(doorsBesideDampers(planOf(run({ inline: [{ ...door(2000), legIndex: 1 }] }), [wall])).size).toBe(0);
    expect(doorsBesideDampers(planOf(run(), [wall])).size).toBe(0);
  });

  it('not round a bend, however near along the duct', () => {
    // (A small round duct: its elbow is short, so the door past it is within reach along the run.)
    const small = run({ legs: [roundLeg(160), roundLeg(160)] }, [{ x: 0, y: -4000 }, { x: 4000, y: 0 }]);
    const at = (walls: DuctWall[], inline: DuctInlineAccessory[] = []) => planOf(ductRunElementWithSpec(small, { ...readDuctRunSpec(small)!, inline }), walls);
    const elbow = at([]).pieces.find((piece) => piece.kind === 'elbow')!;
    const walls = [wallAcross(Math.floor(elbow.stationStartMm - 250))];
    const half = inlineAccessoryLengthMm(door(0), roundLeg(160), policy) / 2;
    const past: DuctInlineAccessory = { ...door(Math.ceil(elbow.stationEndMm - 4000 + half + 20)), legIndex: 1 };
    const plan = at(walls, [past]);
    const damper = plan.pieces.find((piece) => piece.kind === 'fire-damper')!;
    const drawn = plan.pieces.find((piece) => piece.kind === 'access-door')!;
    expect(drawn.stationStartMm - damper.stationEndMm).toBeLessThan(FIRE_DAMPER_DOOR_REACH_MM);
    expect(doorsBesideDampers(plan).size).toBe(0);
  });

  it('serves one damper: two walls want two doors', () => {
    const walls = [wallAcross(900, { id: 'w1', thicknessMm: 100 }), wallAcross(2100, { id: 'w2', thicknessMm: 100 })];
    const long = run({ inline: [door(1500)] }, [{ x: 0, y: -4200 }]);
    const doors = doorsBesideDampers(planOf(long, walls));
    expect(planOf(long, walls).pieces.filter((piece) => piece.kind === 'fire-damper')).toHaveLength(2);
    expect(doors.size).toBe(1);
  });
});

describe('a door counted and priced once', () => {
  it('drawn beside its damper: an accessory of the duct, no longer listed with the damper, at the same total price for doors', () => {
    const wall = wallAcross(1200);
    const without = planOf(run(), [wall]);
    expect(doorRows(without).map((row) => [row.category, row.quantity])).toEqual([['Wall penetrations', 1]]);
    const placed = placedIn(run(), [wall]).runs[0]!;
    const withDoor = planOf(placed, [wall]);
    expect(doorRows(withDoor).map((row) => [row.category, row.quantity])).toEqual([['Accessories', 1]]);
    // (The damper's own sealant is listed as before.)
    const firestop = (plan: DuctFabricationPlan) => buildDuctBom([plan]).filter((row) => row.description.startsWith('Fire-stop sealant')).map((row) => row.quantity);
    expect(firestop(without)).toHaveLength(1);
    expect(firestop(withDoor)).toEqual(firestop(without));
    const before = priceDuctPlans([without], policy);
    const after = priceDuctPlans([withDoor], policy);
    expect(before.penetrations - after.penetrations).toBeCloseTo(policy.econAccessDoorEach, 6);
    expect(after.accessories - before.accessories).toBeCloseTo(policy.econAccessDoorEach, 6);
    // (The joints at its section's ends are the only other difference.)
    expect(after.total - before.total).toBeCloseTo(after.joints - before.joints + after.sheet - before.sheet + after.fabrication - before.fabrication
      + after.install - before.install + after.insulation - before.insulation, 6);
  });

  it('two dampers, one door drawn: the other is still listed with its damper, set by hand', () => {
    const walls = [wallAcross(900, { id: 'w1', thicknessMm: 100 }), wallAcross(2100, { id: 'w2', thicknessMm: 100 })];
    const plan = planOf(run({ inline: [door(1500)] }, [{ x: 0, y: -4200 }]), walls);
    expect(doorRows(plan).map((row) => [row.category, row.quantity]).sort()).toEqual([['Accessories', 1], ['Wall penetrations', 1]]);
  });
});

describe('where Auto route sets it', () => {
  it('against the sleeve, on the unit’s side where it is free, the run as sound as before', () => {
    const wall = wallAcross(2400);
    const before = run();
    const { runs, placed, byHand } = placedIn(before, [wall]);
    expect([placed, byHand]).toEqual([1, 0]);
    const plan = planOf(runs[0]!, [wall]);
    const damper = plan.pieces.find((piece) => piece.kind === 'fire-damper')!;
    const set = plan.pieces.find((piece) => piece.kind === 'access-door')!;
    expect(inlineOf(runs[0]!)).toEqual([expect.objectContaining({ id: 'i1', kind: 'access-door', legIndex: 0 })]);
    expect(damper.stationStartMm - set.stationEndMm).toBeGreaterThanOrEqual(0);
    expect(damper.stationStartMm - set.stationEndMm).toBeLessThan(1);
    expect(issues(plan, runs[0]!)).toEqual(issues(planOf(before, [wall]), before));
  });

  it('a piece left beside it too short to make is taken up in its section', () => {
    // (Between the sleeve and the elbow: 700 mm of duct, and a door of 550.)
    const wall = wallAcross(900);
    const bent = run({}, [{ x: 0, y: -2861 }, { x: 4000, y: 0 }]);
    const before = planOf(bent, [wall]);
    const straight = before.pieces.find((piece) => piece.kind === 'straight' && piece.stationStartMm > 1000)!;
    expect(straight.lengthMm).toBeCloseTo(700, 0);
    expect(shortPieces(before)).toEqual([]);
    const { runs, placed, addedCost } = placedIn(bent, [wall]);
    expect(placed).toBe(1);
    const plan = planOf(runs[0]!, [wall]);
    const set = plan.pieces.find((piece) => piece.kind === 'access-door')!;
    expect(plan.pieces.slice(2, 5).map((piece) => piece.kind)).toEqual(['fire-damper', 'access-door', 'elbow']);
    expect(set.lengthMm).toBeCloseTo(700, 0);
    expect(set.accessDoor!.sizeMm).toBe(450);
    expect(shortPieces(plan)).toEqual([]);
    expect(issues(plan, runs[0]!)).toEqual(issues(before, bent));
    // As many joints as before. What it adds to the price is what the runs' prices differ by, their hangers counted.
    expect(plan.joints).toHaveLength(before.joints.length);
    const price = (of: DuctFabricationPlan, element: HvacElement) => priceDuctPlans([of], policy, planDuctSupports(of, [unit, element], policy).hangers.length).total;
    expect(addedCost).toBeCloseTo(price(plan, runs[0]!) - price(before, bent), 1);
    // Kept through a save.
    const reread = readDuctRunSpec(JSON.parse(JSON.stringify(runs[0])) as HvacElement)!;
    expect(reread.inline).toEqual(inlineOf(runs[0]!));
    expect(reread.inline![0]!.lengthMm).toBeCloseTo(set.lengthMm, 0);
    // Moved by hand it takes its own length again: what it took up was beside where it was.
    const moved = withActiveDuctBuilding([wall], [], () => applyDuctSegmentEdit([unit, runs[0]!], policy, { kind: 'inline-move', runId: 'run', id: set.inlineId!, stationMm: 1420 }));
    expect(moved.refused).toBeUndefined();
    expect(inlineOf(moved.updates.find((element) => element.id === 'run')!)).toEqual([{ id: set.inlineId, kind: 'access-door', legIndex: 0, stationMm: 1420 }]);
  });

  it('nor where its section would take the last clear place for a hanger', () => {
    // (On the unit's side, 746 mm between the connector and the sleeve: the section would leave nowhere to hang it there.)
    const { runs } = placedIn(run(), [wallAcross(1200)]);
    const plan = planOf(runs[0]!, [wallAcross(1200)]);
    expect(plan.pieces.slice(0, 4).map((piece) => piece.kind)).toEqual(['connector', 'straight', 'fire-damper', 'access-door']);
    expect(issues(plan, runs[0]!)).toEqual([]);
  });

  it('a short piece there already is not made shorter', () => {
    // (The straight between the connector and the sleeve is 280 mm, the door's own section 250: 30 mm would be left.)
    const small = (stationMm: number) => ({ element: run({ legs: [{ widthMm: 200, heightMm: 200 }, { widthMm: 200, heightMm: 200 }] }), walls: [wallAcross(stationMm)] });
    const bare = small(3000);
    const transition = planOf(bare.element, bare.walls).pieces.find((piece) => piece.kind === 'transition')!;
    const { element, walls } = small(Math.round(transition.stationEndMm) + 280 + 200);
    const before = planOf(element, walls);
    expect(shortPieces(before).map(Math.round)).toEqual([280]);
    const { runs } = placedIn(element, walls);
    const plan = planOf(runs[0]!, walls);
    expect(shortPieces(plan)).toEqual([]);
    expect(plan.pieces.find((piece) => piece.kind === 'access-door')!.lengthMm).toBeCloseTo(280, 0);
  });

  it('on the far side where a fitting is in the way on this one', () => {
    // (The wall close to the collar: its transition and connector leave no straight before the sleeve.)
    const wall = wallAcross(900);
    const { runs, placed } = placedIn(run(), [wall]);
    expect(placed).toBe(1);
    const plan = planOf(runs[0]!, [wall]);
    const damper = plan.pieces.find((piece) => piece.kind === 'fire-damper')!;
    const set = plan.pieces.find((piece) => piece.kind === 'access-door')!;
    expect(set.stationStartMm).toBeGreaterThanOrEqual(damper.stationEndMm - 1);
    expect(set.stationStartMm - damper.stationEndMm).toBeLessThanOrEqual(FIRE_DAMPER_DOOR_REACH_MM);
  });

  it('nowhere where no straight beside it takes one: the run as it was, its door left to set by hand', () => {
    const wall = wallAcross(700);
    const short = run({}, [{ x: 0, y: -1150 }, { x: 4000, y: 0 }]);
    const { runs, placed, byHand } = placedIn(short, [wall]);
    expect(placed).toBe(0);
    expect(byHand).toBe(planOf(short, [wall]).pieces.filter((piece) => piece.kind === 'fire-damper').length);
    expect(readDuctRunSpec(runs[0]!)).toEqual(readDuctRunSpec(short));
  });

  it('not where the run would be less sound for it: the main part of a tee made longer than a stock section', () => {
    // (The wall close to the collar, so the door can go only past it; the tee's first joint is set `clear` mm past the
    // door: nearer than the shortest piece, the tee's part would run up to the door.)
    const wall = wallAcross(900);
    const SECTION: DuctLeg = { widthMm: 300, heightMm: 250 };
    const main = run({ legs: [{ widthMm: 600, heightMm: 300 }] }, [{ x: 0, y: -6000 }]);
    const damper = planOf(main, [wall]).pieces.find((piece) => piece.kind === 'fire-damper')!;
    const doorEndMm = damper.stationEndMm + 550;
    const placedBeside = (clear: number) => {
      const origin = tapOrigin(main, policy, { legIndex: 0, stationMm: doorEndMm + clear + 850, side: 1, style: 'radius', vcd: false }, SECTION)!;
      if (origin.kind !== 'tap') throw new Error('expected a take-off');
      const branch = buildDuctRunDraftElement({ origin, points: [{ x: origin.point.x + origin.direction.x * 1500, y: origin.point.y + origin.direction.y * 1500 }], legSizes: [SECTION] }, 'branch');
      const spec = readDuctRunSpec(branch)!;
      const tee = ductRunElementWithSpec(branch, { ...spec, start: { ...(spec.start as DuctTapStart), radiusRatio: 0.5, tee: { beforeMm: 850, afterMm: 330 } } });
      return withActiveDuctBuilding([wall], [], () => withFireDamperDoors([main, tee], [unit], policy));
    };
    expect(placedBeside(400)).toMatchObject({ placed: 1, byHand: 0 });
    expect(placedBeside(100)).toMatchObject({ placed: 0, byHand: 1 });
    expect(placedBeside(100).runs.flatMap(inlineOf)).toEqual([]);
  });

  it('not again where one is beside it already; none where there is no damper', () => {
    const wall = wallAcross(1200);
    const once = placedIn(run(), [wall]).runs[0]!;
    expect(placedIn(once, [wall])).toMatchObject({ placed: 0, byHand: 0 });
    expect(inlineOf(placedIn(once, [wall]).runs[0]!)).toHaveLength(1);
    const none = placedIn(run(), [wall], resolveDuctSettings({}));
    expect(none).toMatchObject({ placed: 0, byHand: 0 });
    expect(inlineOf(none.runs[0]!)).toEqual([]);
  });

  it('one for each damper of a run through two walls', () => {
    const walls = [wallAcross(1500, { id: 'w1', thicknessMm: 100 }), wallAcross(3600, { id: 'w2', thicknessMm: 100 })];
    const { runs, placed, byHand } = placedIn(run({}, [{ x: 0, y: -5600 }]), walls);
    expect([placed, byHand]).toEqual([2, 0]);
    expect(doorsBesideDampers(planOf(runs[0]!, walls)).size).toBe(2);
  });
});
