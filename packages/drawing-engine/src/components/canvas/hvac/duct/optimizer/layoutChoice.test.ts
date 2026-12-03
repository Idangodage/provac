/**
 * What may stand in for today's layout (docs/hvac-route-quality.md, step 2): never more pressure than the fan has; one
 * with no fault of the layout's, dearer only in the place of a faulty one; one with faults only in the place of one
 * with more, none of a kind more, and cheaper (the user, 23 November: "allow fewer faults").
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../../types';
import type { DuctAirPort } from '../ductAirPorts';
import type { AutoDuctIssue, ServiceCtx } from '../ductAutoContext';
import { buildDuctRunDraftElement } from '../ductDraft';
import { doublingBacks } from '../ductRouteShape';
import { resolveDuctSettings } from '../ductSettings';
import { readDuctRunSpec, roundLeg, type DuctRunSpec } from '../ductTypes';

import { DOUBLE_BACK_TERMINAL, type ServiceOption } from './ductOptimizer';
import { forcedDoublingBack, layoutCulprits, layoutFaults, standInRule, withForcedDoublingBack, withToleratedDoublingBack } from './layoutChoice';

const ctx = { terminals: [], baseScene: [], settings: resolveDuctSettings({}) } as unknown as ServiceCtx;

const layout = (cost: number, espPa: number, issues: Array<Pick<AutoDuctIssue, 'code' | 'severity'>> = []): ServiceOption => ({
  cost: { total: cost }, espPa, runs: [], plans: [], terminalUpdates: [], sizingReport: undefined,
  issues: issues.map((issue) => ({ ...issue, message: issue.code })),
  errors: issues.filter((issue) => issue.severity === 'error').length,
}) as unknown as ServiceOption;

const BEND = { code: 'DU_FLEX_BEND', severity: 'warning' } as const;
const HANGER = { code: 'DU_SUPPORT_RULE', severity: 'warning' } as const;
const BEHIND = { code: 'DU_TERMINAL_APPROACH', severity: 'warning' } as const;
const DOUBLES = { code: 'DU_AUTO_DOUBLE_BACK', severity: 'error' } as const;
const CLASH = { code: 'DU_CLASH', severity: 'error' } as const;
const NECK = { code: 'DU_TERMINAL_VELOCITY', severity: 'warning' } as const;
const NOTE = { code: 'DU_AUTO_LAYOUT', severity: 'info' } as const;
const PRICE_PER_PA = 10;

describe("what may stand in for today's layout", () => {
  it('never one with as many faults of the layout, however much cheaper, nor one with an error', () => {
    const mayStand = standInRule(ctx, layout(10_000, 100, [BEND]), PRICE_PER_PA, 400);
    expect(mayStand(layout(1000, 10, [BEND]))).toBeNull();
    expect(mayStand(layout(1000, 10, [CLASH]))).toBeNull();
    expect(mayStand(layout(1000, 10, [NOTE]))).toBe(0);
  });

  it("in the place of a faulty one it may be dearer; of a faultless one, only cheaper over the plant's life", () => {
    const dearer = layout(12_000, 100);
    expect(standInRule(ctx, layout(10_000, 100, [BEND]), PRICE_PER_PA, 400)(dearer)).toBe(0);
    const faultless = standInRule(ctx, layout(10_000, 100), PRICE_PER_PA, 400);
    expect(faultless(dearer)).toBeNull();
    expect(faultless(layout(10_500, 20))).toBe(0);
    expect(faultless(layout(10_000, 100))).toBeNull();
  });

  it('for a service its own search lays well, never dearer over its life, whatever today\'s faults', () => {
    // (The two-unit office, insulated: today's split trunk with one runout 10 mm over the flex limit, 2,154 at 33.6 Pa;
    // the searched layout without a fault, 2,668 at 32.1 Pa.)
    const today = layout(2154, 33.6, [{ code: 'DU_FLEX_LENGTH', severity: 'warning' }]);
    expect(standInRule(ctx, today, PRICE_PER_PA, 400)(layout(2668, 32.1))).toBe(0);
    expect(standInRule(ctx, today, PRICE_PER_PA, 400, true)(layout(2668, 32.1))).toBeNull();
    expect(standInRule(ctx, today, PRICE_PER_PA, 400, true)(layout(1900, 32.1))).toBe(0);
    // Nothing buildable today: any without a fault.
    expect(standInRule(ctx, layout(1500, 30, [CLASH]), PRICE_PER_PA, 400, true)(layout(2668, 32.1))).toBe(0);
  });

  it('what was placed does not decide: a neck too fast is neither its fault nor today\'s', () => {
    const today = standInRule(ctx, layout(10_000, 100, [NECK]), PRICE_PER_PA, 400);
    expect(today(layout(9000, 100, [NECK]))).toBe(0);
    expect(today(layout(12_000, 100, [NECK]))).toBeNull();
  });

  it('within what the fan has left', () => {
    expect(standInRule(ctx, layout(10_000, 100, [BEND]), PRICE_PER_PA, 150)(layout(9000, 160))).toBeNull();
    expect(standInRule(ctx, layout(10_000, 100, [BEND]), PRICE_PER_PA, 150)(layout(9000, 140))).toBe(0);
    // Today's already past it: one drawing no more than today's is no worse.
    expect(standInRule(ctx, layout(10_000, 200, [BEND]), PRICE_PER_PA, 150)(layout(9000, 190))).toBe(0);
    // No fan known: no limit.
    expect(standInRule(ctx, layout(10_000, 100, [BEND]), PRICE_PER_PA, Infinity)(layout(9000, 900))).toBe(0);
  });

  it("no more than today's where the return is still to be laid on the same fan", () => {
    const mayStand = standInRule(ctx, layout(10_000, 100, [BEND]), PRICE_PER_PA, null);
    expect(mayStand(layout(9000, 101))).toBeNull();
    expect(mayStand(layout(9000, 99))).toBe(0);
  });

  it('one refused for the fan alone, with the return still to come, is told apart for the whole design to weigh', () => {
    // (The user's room of 1 December: 5,528 at 32.7 Pa against today's clean 7,435 at 28.7 Pa, on a 100 Pa fan.)
    const today = layout(7435, 28.7);
    const pending = standInRule(ctx, today, PRICE_PER_PA, null);
    const shared = layout(5528, 32.7);
    expect(pending(shared)).toBeNull();
    expect(pending.withoutFan(shared)).toBe(0);
    // Dearer over its life, or with a fault: no better without the fan either.
    expect(pending.withoutFan(layout(7600, 32.7))).toBeNull();
    expect(pending.withoutFan(layout(5528, 32.7, [CLASH]))).toBeNull();
    // Once the return is laid the fan's limit is known: the rule is the whole answer.
    expect(standInRule(ctx, today, PRICE_PER_PA, 60).withoutFan(shared)).toBeNull();
    // Nothing laid today: the fan never refused in its place.
    expect(standInRule(ctx, null, PRICE_PER_PA, null).withoutFan(shared)).toBeNull();
  });

  it('where nothing is laid today, any without a fault within the fan', () => {
    for (const today of [null, layout(8000, 50, [CLASH])]) {
      expect(standInRule(ctx, today, PRICE_PER_PA, 150)(layout(20_000, 149))).toBe(0);
      expect(standInRule(ctx, today, PRICE_PER_PA, 150)(layout(20_000, 151))).toBeNull();
      // (And one with faults: nothing to have fewer than.)
      expect(standInRule(ctx, today, PRICE_PER_PA, 150)(layout(5000, 40, [BEND]))).toBeNull();
      expect(standInRule(ctx, today, PRICE_PER_PA, 150).fewerMayDo).toBe(false);
    }
  });
});

describe('fewer faults in the place of more (the user, 23 November: "allow fewer faults")', () => {
  // Today's: two bends, a hanger with no seat and a diffuser fed from behind (four).
  const today = layout(10_000, 100, [BEND, BEND, HANGER, BEHIND]);
  const mayStand = standInRule(ctx, today, PRICE_PER_PA, 400);

  it('its faults where it has fewer in all, none of a kind more, and costs less over its life', () => {
    expect(mayStand.fewerMayDo).toBe(true);
    expect(mayStand.todayFaults).toBe(4);
    expect(mayStand(layout(9000, 100, [BEND, HANGER]))).toBe(2);
    expect(mayStand(layout(9000, 100, [BEND, BEND, HANGER]))).toBe(3);
  });

  it('not where it has as many, or more of one kind, though fewer in all', () => {
    expect(mayStand(layout(9000, 100, [BEND, BEND, HANGER, BEHIND]))).toBeNull();
    expect(mayStand(layout(9000, 100, [HANGER, HANGER]))).toBeNull();
    expect(mayStand(layout(9000, 100, [{ code: 'DU_FLEX_LENGTH', severity: 'warning' }]))).toBeNull();
  });

  it('not where it costs as much or more over its life, nor with an error', () => {
    expect(mayStand(layout(10_000, 100, [BEND]))).toBeNull();
    // (9,000 and 220 Pa at 10 a pascal: 11,200 over its life, against today's 11,000.)
    expect(mayStand(layout(9000, 220, [BEND]))).toBeNull();
    expect(mayStand(layout(9000, 100, [BEND, CLASH]))).toBeNull();
  });

  it('none in the place of a route without faults', () => {
    const clean = standInRule(ctx, layout(10_000, 100), PRICE_PER_PA, 400);
    expect(clean.fewerMayDo).toBe(false);
    expect(clean(layout(5000, 50, [BEND]))).toBeNull();
  });

  it('a searched layout whose only errors are doublings back or a diffuser fed from behind keeps them as warnings, saying so', () => {
    const tolerated = withToleratedDoublingBack(layout(9000, 100, [DOUBLES, { code: 'DU_TERMINAL_APPROACH', severity: 'error' }]));
    expect(tolerated).toMatchObject({ errors: 0 });
    expect(tolerated.issues.every((issue) => issue.severity === 'warning' && /fewer faults than the route it replaces/.test(issue.message))).toBe(true);
    // Any other error: as it was.
    const clash = layout(9000, 100, [DOUBLES, CLASH]);
    expect(withToleratedDoublingBack(clash)).toBe(clash);
  });
});

/**
 * The user's second room of 18 November: its packaged unit's supply leaves the side collar, runs 850 mm back to its
 * drop, and turns in the void back under the unit. The drawing's rule flags that 850 mm for every diffuser ahead,
 * whatever is laid after it.
 */
describe("a packaged unit's connection that goes away from a diffuser first", () => {
  const collar = { widthMm: 700, heightMm: 500 };
  const bottom = 2905;
  const port = {
    unitId: 'unit', portId: 'supply', kind: 'supply', lip: { x: 0, y: 0, z: bottom + collar.heightMm / 2 }, normal: { x: 1, y: 0 },
    ...collar, collarDepthMm: 30, edgeA: { x: 0, y: -350 }, edgeB: { x: 0, y: 350 }, source: 'procedural', provenance: { sourceId: 'practice', verified: false },
    lead: { path: [{ x: 850, y: 0, z: 5473 }, { x: 0, y: 0, z: 5473 }, { x: 0, y: 0, z: bottom }], legs: [collar, collar] },
  } as unknown as DuctAirPort;
  const terminal = (id: string, lip: Point2D, others: Point2D[] = []) => {
    const at = (point: Point2D) => ({ element: { id, label: id.toUpperCase() }, port: { lip: { ...point, z: 2480 } } });
    return { ...at(lip), ...(others.length ? { variants: [at(lip), ...others.map(at)] } : {}) };
  };
  const serviceOf = (terminals: unknown[]) => ({ port, terminals, baseScene: [], settings: resolveDuctSettings({}) }) as unknown as ServiceCtx;

  /** A trunk off the connection to `farX`, and a branch off it at `atX`, up and across into the spigot of `ahead`. */
  const laid = (farX: number, atX: number): HvacElement[] => {
    const trunk = buildDuctRunDraftElement({ port, points: [{ x: farX, y: 0, z: bottom }], legSizes: [collar] }, 'trunk');
    const drawn = buildDuctRunDraftElement({
      port, points: [{ x: 7000, y: 1500, z: bottom }], legSizes: [roundLeg(250)],
      end: { kind: 'terminal', terminalId: 'ahead', portId: 'spigot', flex: true },
    }, 'branch');
    const spec = readDuctRunSpec(drawn)!;
    const path = [{ x: atX, y: 0, z: bottom }, { x: atX, y: 1500, z: bottom }, { x: 7000, y: 1500, z: bottom }];
    const start: DuctRunSpec['start'] = { kind: 'tap', parentRunId: 'trunk', legIndex: 2, stationMm: atX, side: 1, style: 'spin-in', vcd: true };
    const ductRun = { ...spec, start, path, legs: [roundLeg(250), roundLeg(250)], leadLegs: undefined };
    return [trunk, { ...drawn, properties: { ...drawn.properties, ductRun } }];
  };
  const builtWithItsIssue = (runs: HvacElement[]): ServiceOption => {
    const issue: AutoDuctIssue = { code: 'DU_AUTO_DOUBLE_BACK', severity: 'error', message: 'AHEAD doubles back.', runId: 'branch' };
    DOUBLE_BACK_TERMINAL.set(issue, 'ahead');
    return { cost: { total: 5000 }, espPa: 60, runs, plans: [], terminalUpdates: [], issues: [issue], errors: 1, warnings: 0 } as unknown as ServiceOption;
  };

  it('forced only where the connection alone goes away by more than the rule, whichever side the spigot is turned to', () => {
    const forced = forcedDoublingBack(serviceOf([
      terminal('ahead', { x: 7000, y: 1500 }),
      terminal('abeam', { x: 100, y: 6000 }),
      terminal('turns', { x: 7000, y: 1500 }, [{ x: 300, y: 3000 }]),
    ]));
    expect([...forced]).toEqual(['ahead']);
    expect(forcedDoublingBack({ ...serviceOf([terminal('ahead', { x: 7000, y: 1500 })]), port: { ...port, lead: undefined } }).size).toBe(0);
  });

  it("is no layout's fault: kept as a warning, saying so", () => {
    const ctxHere = serviceOf([terminal('ahead', { x: 7000, y: 1500 })]);
    const runs = laid(8000, 6000);
    expect(doublingBacks(runs).map((back) => back.terminalId)).toEqual(['ahead']);
    const built = builtWithItsIssue(runs);
    expect(layoutFaults(ctxHere, built).byCode.DU_DOUBLE_BACK).toBeUndefined();
    const kept = withForcedDoublingBack(ctxHere, built);
    expect(kept).toMatchObject({ errors: 0, warnings: 1 });
    expect(kept.issues[0]).toMatchObject({ severity: 'warning', message: expect.stringMatching(/no layout reaches it straight/) });
  });

  it('but a layout carried past it and back adds its own: still an error, and that diffuser the one to hang otherwise', () => {
    const ctxHere = serviceOf([terminal('ahead', { x: 7000, y: 1500 })]);
    const built = builtWithItsIssue(laid(10_000, 9000));
    expect(layoutFaults(ctxHere, built).byCode.DU_DOUBLE_BACK).toBe(1);
    expect(withForcedDoublingBack(ctxHere, built)).toBe(built);
    expect(layoutCulprits(ctxHere, built)).toEqual(['ahead']);
  });
});
