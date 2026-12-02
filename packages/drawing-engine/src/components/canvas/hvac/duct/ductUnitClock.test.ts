/**
 * A unit's time in one Auto route run (ductUnitClock.ts): the Time per unit setting is the unit's, shared by every
 * design it gets, never a fresh allowance for each design or retry (the user's room of 1 December 2026: over half an
 * hour for one unit).
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import { generateAutoDuctInShape, inspectAutoDuctRouting, type AutoDuctRequest, type AutoDuctResult } from './ductAutoLayout';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { defaultSizingBasis } from './ductSystemSizing';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { newDuctUnitClock, recordUnitTime, unitDeadline } from './ductUnitClock';

const unit: HvacElement = {
  id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
  elevation: 2400, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, roomId: 'r', properties: { modelCode: 'FDUM22KXE6F-W', airSystemTag: 'DU-1' },
};
function diffuser(id: string, centre: Point2D): HvacElement {
  const spec = typicalTerminalSpec('square-4way', 200);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 }, rotation: 0,
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, roomId: 'r', properties: { terminal: spec },
  };
}
const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
/** A row of four diffusers across the supply collar's axis, 4 m out. */
const scene = [unit, ...[-3600, -1200, 1200, 3600].map((across, index) => diffuser(`d${index + 1}`, { x: supply.lip.x + across, y: supply.lip.y - 4000 }))];
const request: AutoDuctRequest = {
  unitId: 'fdum', terminalIds: ['d1', 'd2', 'd3', 'd4'], fanSpeed: 'hi', layout: 'auto', services: { supply: true, return: false },
  rebuildExisting: false, shape: 'rectangular', sizing: { supply: defaultSizingBasis(DEFAULT_DUCT_SETTINGS, 'supply', null, 'hi') },
};
/** The tree-router calls a design makes, by router shape (each reported as it is answered, from the share or solved). */
function routerCalls(design: () => AutoDuctResult): { result: AutoDuctResult; calls: string[] } {
  const calls: string[] = [];
  inspectAutoDuctRouting((entry) => { calls.push(entry.shape); });
  try {
    return { result: design(), calls };
  } finally {
    inspectAutoDuctRouting(null);
  }
}

describe("a unit's time in an Auto route run", () => {
  afterEach(() => inspectAutoDuctRouting(null));

  it('is what it has not spent yet, counted from whenever its next design starts; a design past its deadline ran out of time', () => {
    const clock = newDuctUnitClock();
    expect(unitDeadline(clock, 'u1', 300_000, 1_000)).toBe(301_000);
    // 60 s of design, well within it.
    recordUnitTime(clock, 'u1', 1_000, 301_000, 61_000);
    expect(clock.spentMs.get('u1')).toBe(60_000);
    expect(clock.outOfTime.has('u1')).toBe(false);
    // A later pass, however long after: what is left, 240 s, from when it starts.
    expect(unitDeadline(clock, 'u1', 300_000, 500_000)).toBe(740_000);
    // It ran 5 s past that: out of time.
    recordUnitTime(clock, 'u1', 500_000, 740_000, 745_000);
    expect(clock.spentMs.get('u1')).toBe(305_000);
    expect(clock.outOfTime.has('u1')).toBe(true);
    // Nothing left: its next design stops at once.
    expect(unitDeadline(clock, 'u1', 300_000, 800_000)).toBe(800_000);
    // Another unit's time is its own.
    expect(unitDeadline(clock, 'u2', 300_000, 800_000)).toBe(1_100_000);
  });

  it('a unit with no time left starts no tree-router search in either of its two designs, and its result says the search was cut short', { timeout: 120_000 }, () => {
    const { result, calls } = routerCalls(() => generateAutoDuctInShape(scene, request, DEFAULT_DUCT_SETTINGS, Date.now() - 1));
    expect(calls).toEqual([]);
    const said = result.services.some((service) => service.issues.some((issue) => /time allowed ran out/i.test(issue.message)));
    expect(result.certificate?.timeLimited === true || said).toBe(true);
  });

  it('with its time, the same unit is searched by both its designs (both routers of the first, the second\'s own)', { timeout: 120_000 }, () => {
    const { result, calls } = routerCalls(() => generateAutoDuctInShape(scene, request, DEFAULT_DUCT_SETTINGS));
    expect(new Set(calls)).toEqual(new Set(['rect', 'rectangular']));
    expect(result.certificate?.timeLimited ?? false).toBe(false);
  });
});
