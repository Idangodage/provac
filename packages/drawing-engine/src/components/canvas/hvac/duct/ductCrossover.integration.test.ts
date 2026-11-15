// Before Phase 2 Part 4, Part C (15 November 2026): Auto duct crosses a main it cannot go round. An existing main runs
// across the room, wall to wall, between a ducted unit and its diffusers, at the new duct's own level: the supply goes
// under it with a crossover (the main keeps its level), 25 mm clear; nothing passes through anything. With crossovers
// off, as before: no way there.
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import { generateAutoDuct, type AutoDuctRequest, type AutoDuctResult } from './ductAutoLayout';
import { legNormal } from './ductBranches';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { resolveDuctSettings } from './ductSettings';
import { getDuctSupportPlan } from './ductSupports';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { buildDuctRunElement, readDuctRunSpec } from './ductTypes';
import { findDuctClashes } from './ductVolumes';

const unit: HvacElement = {
  id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
  elevation: 2400, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5,
  properties: { modelCode: 'FDUM22KXE6F-W', modelUrl: '/models/vrf/maco-vrf-fdum22kxe6f-w.glb' },
};
const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
const n = supply.normal;
const t = legNormal(n);
const at = (along: number, across: number): Point2D => ({ x: supply.lip.x + n.x * along + t.x * across, y: supply.lip.y + n.y * along + t.y * across });
const levelZ = supply.lip.z - supply.heightMm / 2;

/** A diffuser low in a tall ceiling (its box well under the ducts), its spigot facing the unit. */
function diffuser(id: string, centre: Point2D): HvacElement {
  const spec = typicalTerminalSpec('square-4way', 200);
  const envelope = terminalEnvelope(spec);
  const facing = { x: -n.x, y: -n.y };
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: (((Math.atan2(facing.x, -facing.y) * 180) / Math.PI) + 360) % 360, width: envelope.widthMm, depth: envelope.depthMm,
    height: envelope.heightMm, elevation: 1800, mountType: 'ceiling', label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}

// The main: 400 x 200, square across the supply's way 2.6 m out, 6 m either side (no way round it in reach).
const main = { ...buildDuctRunElement({
  version: 1, service: 'return', construction: 'gi-bare', path: [{ ...at(2600, -6000), z: levelZ }, { ...at(2600, 6000), z: levelZ }],
  legs: [{ widthMm: 400, heightMm: 200 }], insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
  start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
}, { id: 'main', label: 'Main' }), id: 'main' } as HvacElement;
const terminals = [diffuser('sd1', at(5000, -1500)), diffuser('sd2', at(5000, 0)), diffuser('sd3', at(5000, 1500))];
const request: AutoDuctRequest = {
  unitId: 'fdum', terminalIds: terminals.map((element) => element.id), fanSpeed: 'hi', layout: 'auto', shape: 'rectangular',
  services: { supply: true, return: false }, rebuildExisting: false,
};
const errorsOf = (result: AutoDuctResult) => [...result.issues, ...result.services.flatMap((service) => service.issues)].filter((issue) => issue.severity === 'error');

describe('Auto duct across a main it cannot go round', () => {
  it('goes under it with a crossover: designed, every diffuser served, nothing through anything', { timeout: 240_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3000 });
    const result = generateAutoDuct([unit, main, ...terminals], request, settings);
    expect(errorsOf(result).map((issue) => issue.message)).toEqual([]);
    const plans = result.services.flatMap((service) => service.plans);
    const served = new Set(plans.flatMap((plan) => (plan.spec.end.kind === 'terminal' ? [plan.spec.end.terminalId] : [])));
    expect([...served].sort()).toEqual(['sd1', 'sd2', 'sd3']);
    // A run of the design drops under the main: a crossing start and end on it, its stretch below the main's bottom.
    const crossed = result.runs.map((run) => readDuctRunSpec(run)!).filter((spec) => Object.values(spec.nodeOverrides).some((override) => override.crossing));
    expect(crossed.length).toBeGreaterThan(0);
    const spec = crossed[0]!;
    const lowest = Math.min(...spec.path.map((point) => point.z));
    expect(lowest + (spec.legs[0]!.heightMm)).toBeLessThanOrEqual(levelZ - 25 + 1);
    // Nothing through anything: the design and the main, as applied.
    const scene = [unit, main, ...terminals, ...result.runs];
    const clashes = findDuctClashes(scene, settings, []).filter((clash) => clash.kind === 'duct' || clash.kind === 'self');
    expect(clashes).toEqual([]);
    // No hanger where one passes the other: the main's bars clear of the ducts under it, no rod of theirs through it.
    const mainPlan = getDuctRunPlan(main, scene, settings)!;
    const crossings = crossed.flatMap((run) => run.path.filter((point) => point.z < levelZ - 1).map((point) => point.x));
    for (const hanger of getDuctSupportPlan(mainPlan, scene, settings).hangers) {
      for (const x of crossings) expect(Math.abs(hanger.point.x - x), `main hanger at ${Math.round(hanger.point.x)}`).toBeGreaterThan(250);
    }
    for (const run of result.runs) {
      const plan = getDuctRunPlan(run, scene, settings)!;
      for (const hanger of getDuctSupportPlan(plan, scene, settings).hangers) {
        const along = (hanger.point.x - supply.lip.x) * n.x + (hanger.point.y - supply.lip.y) * n.y;
        expect(Math.abs(along - 2600), `${run.id} hanger under the main`).toBeGreaterThan(200);
      }
    }
  });

  it('with crossovers off, as before: no layout past the main', { timeout: 240_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3000, autoDuctCrossovers: false });
    const result = generateAutoDuct([unit, main, ...terminals], request, settings);
    const crossed = result.runs.map((run) => readDuctRunSpec(run)!).filter((spec) => Object.values(spec.nodeOverrides).some((override) => override.crossing));
    expect(crossed).toEqual([]);
    expect(errorsOf(result).length).toBeGreaterThan(0);
  });
});

describe('no crossover where the void has no room for one', () => {
  it('no layout, and why: the void at the crossing and what the two ducts need', { timeout: 240_000 }, () => {
    // The diffusers high in the void (their boxes' tops over the main's bottom) and the soffit just over the main.
    const high = terminals.map((element) => ({ ...element, elevation: 2300 }));
    const result = generateAutoDuct([unit, main, ...high], request, resolveDuctSettings({ soffitMm: 2800 }));
    const messages = errorsOf(result).map((issue) => issue.message);
    expect(messages.some((message) => /no crossover fits past the duct in the way: the void is \d+ mm at the crossing; the two ducts need \d+/.test(message)), messages.join(' | ')).toBe(true);
  });
});
