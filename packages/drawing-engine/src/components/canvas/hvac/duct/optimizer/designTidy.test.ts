/**
 * The tidy pass's own pieces (docs/hvac-duct-shape.md, part 3): a branch cut back past its last take-off when its end
 * terminal is fed from elsewhere, the terminals reached badly, when a tidied design is kept, and where a terminal may
 * be taken off a duct close by (clear of what is on it).
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../../types';
import type { ServiceCtx } from '../ductAutoContext';
import { getDuctRunPlan } from '../ductFabricationPlanner';
import { DEFAULT_DUCT_SETTINGS } from '../ductSettings';
import { getDuctSupportPlan } from '../ductSupports';
import { buildDuctRunElement, readDuctRunSpec, roundLeg, type DuctRunSpec, type DuctTapStart } from '../ductTypes';

import { badlyReached, keptAsBetter, placesNear, TIDY_REACH_MM, trimmedRun, unhungRuns, uTurnMm } from './designTidy';

const element = (id: string, spec: DuctRunSpec): HvacElement => ({ ...buildDuctRunElement(spec, { id, label: id }), id } as HvacElement);
const spec = (points: Array<[number, number]>, extra: Partial<DuctRunSpec> = {}): DuctRunSpec => ({
  version: 1, service: 'supply', construction: 'gi-bare', insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
  path: points.map(([x, y]) => ({ x, y, z: 2700 })), legs: points.slice(1).map(() => ({ widthMm: 400, heightMm: 300 })),
  start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false, ...extra,
});
const tap = (parentRunId: string, legIndex: number, stationMm: number): DuctTapStart => ({ kind: 'tap', parentRunId, legIndex, stationMm, side: 1, style: 'spin-in', vcd: true });
const child = (id: string, start: DuctTapStart) => element(id, { ...spec([[0, 0], [0, 1000]]), legs: [roundLeg(250)], start });

describe('a branch cut back', () => {
  // East 6 m, then north 3 m and on to its terminal; take-offs 2 m along the first leg and 1 m up the second.
  const branch = element('b', spec([[0, 0], [6000, 0], [6000, 3000], [6400, 3400]], {
    end: { kind: 'terminal', terminalId: 'sd', portId: 'spigot', flex: true },
    nodeOverrides: { 1: { radiusRatio: 1.5 }, 2: { radiusRatio: 1.5 } },
    inline: [{ id: 'i1', kind: 'damper', legIndex: 1, stationMm: 2500 }, { id: 'i2', kind: 'damper', legIndex: 0, stationMm: 4000 }],
  } as Partial<DuctRunSpec>));
  const kids = [child('c1', tap('b', 0, 2000)), child('c2', tap('b', 1, 1000))];

  it('past its last take-off\'s opening by a hanger\'s clearance, seat and joint clearance, capped; what lay beyond goes', () => {
    const cut = readDuctRunSpec(trimmedRun(branch, kids, DEFAULT_DUCT_SETTINGS)!)!;
    // The opening ends 125 mm past the take-off's centre; 150 + 50 + 150 past that.
    expect(cut.path.map((point) => [point.x, point.y])).toEqual([[0, 0], [6000, 0], [6000, 1000 + 125 + 350]]);
    expect(cut.legs).toHaveLength(2);
    expect(cut.end).toEqual({ kind: 'end-cap' });
    // Its corner's elbow kept, the next node gone; the damper before the cut kept, the one past it gone.
    expect(Object.keys(cut.nodeOverrides)).toEqual(['1']);
    expect(cut.inline?.map((entry) => entry.id)).toEqual(['i2']);
  });

  // (The user's hall, rebuilt: cut 250 mm past the take-off, a branch end had no hanger seat between the take-off's
  // clearance and the cap's joint; the review counted each, and the tidied design was refused for them.)
  it('long enough past the take-off to hang its end', () => {
    for (const width of [250, 400, 600]) {
      const kid = element('k', { ...spec([[0, 0], [0, 1000]]), legs: [{ widthMm: width, heightMm: 250 }], start: { ...tap('b', 1, 1000), style: 'shoe-45' } });
      const cut = trimmedRun(branch, [kids[0]!, kid], DEFAULT_DUCT_SETTINGS)!;
      const scene = [cut, kids[0]!, kid];
      const plan = getDuctRunPlan(cut, scene, DEFAULT_DUCT_SETTINGS)!;
      const unhung = getDuctSupportPlan(plan, scene, DEFAULT_DUCT_SETTINGS).issues.filter((issue) => /run end/.test(issue.message));
      expect(unhung, `${width} wide`).toEqual([]);
    }
  });

  it('not where a split or a riser is what the cut would leave on', () => {
    const split = element('s', { ...spec([[0, 0], [0, 1000]]), start: { kind: 'split-branch', parentRunId: 'b', side: 1, vcd: true } });
    expect(trimmedRun(branch, [split], DEFAULT_DUCT_SETTINGS)).toBeNull();
    expect(trimmedRun(branch, [], DEFAULT_DUCT_SETTINGS)).toBeNull();
  });
});

describe('a U-turn on the way to a terminal', () => {
  const at = (points: Array<[number, number, number?]>) => points.map(([x, y, z]) => ({ x, y, z: z ?? 2700 }));

  it('two turns the same way that make 180°: as far as its shorter side', () => {
    // East 3 m, south 1 m, back west 1.2 m: past the terminal and back.
    expect(uTurnMm(at([[0, 0], [3000, 0], [3000, 1000], [1800, 1000]]))).toBe(1200);
    // A drop on the way (the same point twice, higher then lower) and a point on a straight change nothing.
    expect(uTurnMm(at([[0, 0], [1500, 0], [3000, 0], [3000, 0, 2400], [3000, 1000, 2400], [1800, 1000, 2400]]))).toBe(1200);
  });

  it('none in a sideways step, a single turn or a straight', () => {
    expect(uTurnMm(at([[0, 0], [3000, 0], [3000, 1000], [6000, 1000]]))).toBe(0);
    expect(uTurnMm(at([[0, 0], [3000, 0], [3000, 1000]]))).toBe(0);
    expect(uTurnMm(at([[0, 0], [3000, 0]]))).toBe(0);
  });
});

describe('which terminals are reached badly', () => {
  it('one its duct makes a U-turn to reach, though it never goes further from it', () => {
    // East 3 m, south 1 m, back west 1.2 m, then 5 m south to it: never further from it than 118 mm (no doubling back).
    const uTurn = element('u', spec([[0, 0], [3000, 0], [3000, 1000], [1800, 1000], [1800, 6000]], {
      end: { kind: 'terminal', terminalId: 'sd', portId: 'spigot', flex: false },
    } as Partial<DuctRunSpec>));
    const straight = element('s', spec([[0, 9000], [3000, 9000]], { end: { kind: 'terminal', terminalId: 'ok', portId: 'spigot', flex: false } } as Partial<DuctRunSpec>));
    expect(badlyReached({ terminals: [] } as unknown as ServiceCtx, { runs: [uTurn, straight], plans: [] })).toEqual([['sd', 1200]]);
  });
});

describe('a tidied design kept', () => {
  const was = { faults: 10, hard: 0, errors: 0, life: 1000 };

  it('for fewer faults at no more cost over its life, or as few for less', () => {
    expect(keptAsBetter(was, { ...was, faults: 9 })).toBe(true);
    expect(keptAsBetter(was, { ...was, life: 990 })).toBe(true);
  });

  it('not dearer for fewer faults, nor the same, nor with an error more', () => {
    expect(keptAsBetter(was, { ...was, faults: 9, life: 1010 })).toBe(false);
    expect(keptAsBetter(was, { ...was })).toBe(false);
    expect(keptAsBetter(was, { ...was, faults: 11, life: 900 })).toBe(false);
    expect(keptAsBetter(was, { ...was, faults: 5, errors: 1 })).toBe(false);
    expect(keptAsBetter(was, { ...was, faults: 5, hard: 1 })).toBe(false);
  });
});

describe('a change the sizing left harder to hang', () => {
  // A main east 8 m; the duct a terminal had, 3 m north off it; a new branch 300 mm long (its collar and damper take
  // what straight it has), or 3 m long. (Low enough to hang under the soffit.)
  const settings = DEFAULT_DUCT_SETTINGS;
  const low = (points: Array<[number, number]>) => ({ ...spec(points), path: points.map(([x, y]) => ({ x, y, z: 2400 })) });
  const main = element('m', low([[0, 0], [8000, 0]]));
  const off = (id: string, points: Array<[number, number]>, stationMm: number) => element(id, {
    ...low(points), legs: points.slice(1).map(() => ({ widthMm: 250, heightMm: 250 })), start: { ...tap('m', 0, stationMm), style: 'shoe-45' },
  });
  const feed = off('f', [[2000, 200], [2000, 3200]], 2000);
  const short = off('b', [[6000, 200], [6000, 500]], 6000);
  const long = off('b', [[6000, 200], [6000, 3200]], 6000);
  const laid = (runs: HvacElement[]) => ({ runs, plans: runs.map((run) => getDuctRunPlan(run, runs, settings)!), terminalUpdates: [] });
  const unhung = (runs: HvacElement[], id: string) => getDuctSupportPlan(getDuctRunPlan(runs.find((run) => run.id === id)!, runs, settings)!, runs, settings).issues.length;
  const ctx = { baseScene: [], settings };

  it('a new branch with a hanger it cannot have, where the duct it replaces had none', () => {
    expect(unhung([main, feed], 'f')).toBe(0);
    expect(unhung([main, short], 'b')).toBeGreaterThan(0);
    expect(unhungRuns(ctx, laid([main, feed]), laid([main, short]), [{ feedId: 'f', trimmed: null, branch: short }])).toEqual(new Set(['b']));
  });

  it('not one that can be hung', () => {
    expect(unhungRuns(ctx, laid([main, feed]), laid([main, long]), [{ feedId: 'f', trimmed: null, branch: long }])).toEqual(new Set());
  });
});

describe('where a terminal may be taken off', () => {
  // A main east 6 m; a take-off on it 3 m along; a terminal 1.5 m north of the main, 3.2 m along.
  const main = element('m', spec([[0, 0], [6000, 0]]));
  const taken = child('c', tap('m', 0, 3000));
  const centre = { x: 3200, y: 1500 };

  it('along the leg either side of its foot, the nearest first, clear of the take-off already there', () => {
    const places = placesNear([main, taken], centre).filter((place) => place.parent.id === 'm');
    // 3,200, 2,900, 3,500 and 2,600 are within 125 + 500 of the take-off at 3,000: the nearest clear is 3,800, then 2,300.
    expect(places.slice(0, 2).map((place) => place.tap.stationMm)).toEqual([3800, 2300]);
    expect(places.every((place) => Math.abs(place.tap.stationMm - 3000) >= 625)).toBe(true);
    // On the side the terminal is.
    expect(new Set(places.map((place) => place.tap.side))).toEqual(new Set([1]));
  });

  it('nothing from a duct further than the reach', () => {
    expect(TIDY_REACH_MM).toBe(5000);
    expect(placesNear([main], { x: 3000, y: 5200 }).filter((place) => place.parent.id === 'm')).toEqual([]);
  });
});
