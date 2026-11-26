/**
 * The ceiling void against a unit's ducts and terminals (ceilingClearance.ts), and the duct engine's stop where the
 * void cannot take them: a void too shallow is said in its own numbers at once, never searched and blamed on
 * something else (a 200 mm void left 21 mm of duct height and the run said "too much air through each terminal").
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';

import { voidNeed, type VoidNeedInput } from './ceilingClearance';
import { resolveUnitAirPorts } from './ductAirPorts';
import { generateAutoDuct, type AutoDuctRequest, type AutoDuctResult, type VoidShortfall } from './ductAutoLayout';
import { deepestShortfall, unitAdvice } from './ductAutoRoute';
import { legNormal } from './ductBranches';
import { ductVoidGaps, resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { terminalBoxOf } from './ductVolumes';

const settings = resolveDuctSettings({ autoMaxVelocityTrunkMs: 5 });

function diffuser(id: string, centre: Point2D, elevation: number, neck = 250, facing: Point2D = { x: 0, y: -1 }): HvacElement {
  const spec = typicalTerminalSpec('square-4way', neck);
  const envelope = terminalEnvelope(spec);
  const rotation = (((Math.atan2(facing.x, -facing.y) * 180) / Math.PI) + 360) % 360;
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 }, rotation,
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation, mountType: 'ceiling', label: id.toUpperCase(),
    supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}

const need = (overrides: Partial<VoidNeedInput> = {}) => voidNeed({
  service: 'supply', settings, round: false, airflowM3h: 4320, soffitMm: 3150, floorMm: 2700, insulationMm: 0,
  terminals: [diffuser('sd1', { x: 0, y: 0 }, 2400)], ...overrides,
});

describe('what the void gives and what the ducts and terminals need', () => {
  it('the main is the flattest the 4 : 1 limit allows within the trunk velocity; the level grows with the air', () => {
    const mains = [1000, 4320, 20000].map((airflowM3h) => need({ airflowM3h }));
    expect(mains.map((entry) => entry.main)).toEqual([{ widthMm: 400, heightMm: 150 }, { widthMm: 1000, heightMm: 250 }, { widthMm: 2050, heightMm: 550 }]);
    for (const entry of mains) expect(entry.main!.widthMm).toBeLessThanOrEqual(4 * entry.main!.heightMm);
    // Floor 2700 + main + the runouts' bend room (0.6 × the Ø250 neck, to the 50 mm step) + the hangers' 50, to 50 mm.
    expect(mains.map((entry) => entry.neededSoffitMm)).toEqual([3050, 3150, 3450]);
    expect(mains.map((entry) => entry.binding)).toEqual(['main', 'main', 'main']);
  });

  it('a round system needs the smallest round size within the limit', () => {
    const round = need({ round: true });
    expect(round.main).toEqual({ widthMm: 560, heightMm: 560, diameterMm: 560 });
    expect(round.neededSoffitMm).toBe(3500);
  });

  it('exactly the level needed fits; a millimetre less is short by that millimetre', () => {
    const exact = need({ soffitMm: 3150 });
    expect(exact.neededSoffitMm).toBe(3150);
    expect(exact.heightMm).toBe(400);
    expect(exact.terminalIds).toEqual([]);
    const under = need({ soffitMm: 3149 });
    expect(under.neededSoffitMm! - 3149).toBe(1);
  });

  it("a terminal's box fits with its hangers' room under the soffit (5 mm tolerance, as the Building panel), and can set the level", () => {
    const high = diffuser('sd1', { x: 0, y: 0 }, 2600);
    const top = terminalBoxOf(high)!.bounds.maxZ;
    expect(top).toBe(2600 + high.height);
    expect(need({ terminals: [high], soffitMm: top + 20 }).terminalIds).toEqual([]);
    expect(need({ terminals: [high], soffitMm: top + 19 }).terminalIds).toEqual(['sd1']);
    // A low floor (a ducted unit's collar): the boxes need more than the main.
    const boxes = need({ terminals: [high], floorMm: 2000 });
    expect(boxes.binding).toBe('terminals');
    expect(boxes.neededSoffitMm).toBe(Math.ceil((top + 25) / 50) * 50);
  });

  it('insulation and its 25 mm of air share the gap under the soffit, and that gap is a Route defaults setting', () => {
    // (Until 25 November 2026 the insulation counted on both faces on top of the gap: 3,200 and 350 here.)
    expect(need({ insulationMm: 25 }).neededSoffitMm).toBe(3150);
    expect(need({ insulationMm: 25 }).heightMm).toBe(400);
    expect(need({ insulationMm: 40 }).neededSoffitMm).toBe(3200);
    expect(need({ insulationMm: 40 }).heightMm).toBe(385);
    const wider = { ...settings, voidHangerGapMm: 100 };
    expect(need({ settings: wider }).neededSoffitMm).toBe(3200);
    expect(need({ settings: wider }).heightMm).toBe(350);
  });

  it("settings saved before the gaps existed get today's values", () => {
    const old = { ...settings } as Partial<typeof settings>;
    delete old.voidHangerGapMm;
    delete old.voidSpigotGapMm;
    expect(ductVoidGaps(old)).toEqual({ hangerMm: 50, spigotMm: 50 });
    expect(need({ settings: old as typeof settings })).toEqual(need());
  });
});

// ---- The engine: a ducted unit (FDUM22) and its diffusers ----

function fdum(): HvacElement {
  return {
    id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
    elevation: 2400, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5,
    properties: { modelCode: 'FDUM22KXE6F-W', modelUrl: '/models/vrf/maco-vrf-fdum22kxe6f-w.glb' },
  };
}
const supplyPort = () => resolveUnitAirPorts(fdum()).find((port) => port.kind === 'supply')!;
function scene(): HvacElement[] {
  const port = supplyPort();
  const t = legNormal(port.normal);
  const at = (along: number, across: number) => ({ x: port.lip.x + port.normal.x * along + t.x * across, y: port.lip.y + port.normal.y * along + t.y * across });
  return [fdum(), diffuser('sd1', at(900, 1700), 2400, 200), diffuser('sd2', at(900, -1700), 2400, 200), diffuser('sd3', at(2600, 0), 2400, 200)];
}
const request = (overrides: Partial<AutoDuctRequest> = {}): AutoDuctRequest => ({
  unitId: 'fdum', terminalIds: ['sd1', 'sd2', 'sd3'], fanSpeed: 'hi', layout: 'auto', shape: 'optimal', services: { supply: true, return: false }, rebuildExisting: false, ...overrides,
});
const shortfallOf = (result: AutoDuctResult): VoidShortfall | undefined => [...result.services, ...result.staticServices].find((service) => service.voidShortfall)?.voidShortfall;
const messages = (result: AutoDuctResult) => [...new Set([...result.issues, ...result.services.flatMap((service) => service.issues), ...result.staticServices.flatMap((service) => service.issues)].map((issue) => issue.message))];
/** The soffit that leaves `heightMm` of duct height over the supply collar's bottom (bare galvanised: no insulation). */
const soffitFor = (heightMm: number) => supplyPort().lip.z - supplyPort().heightMm / 2 + 50 + heightMm;

describe('the duct engine where the void cannot take the ducts', () => {
  it('enough space: laid as before, no shortfall', () => {
    const result = generateAutoDuct(scene(), request(), resolveDuctSettings({ soffitMm: 3000 }));
    expect(shortfallOf(result)).toBeUndefined();
    expect([...result.issues, ...result.services.flatMap((service) => service.issues)].filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(result.services[0]!.plans.length).toBeGreaterThan(0);
  });

  it('no duct fits at all (under 100 mm): said at once as a void too shallow, with the level it needs', () => {
    const started = Date.now();
    const result = generateAutoDuct(scene(), request({ airflowM3h: 4320 }), resolveDuctSettings({ soffitMm: soffitFor(99) }));
    expect(Date.now() - started).toBeLessThan(5000);
    const shortfall = shortfallOf(result)!;
    expect(shortfall).toMatchObject({ service: 'supply', heightMm: 99, deepest: null, velocityMs: null, main: { widthMm: 1000, heightMm: 250 }, binding: 'main' });
    expect(shortfall.neededSoffitMm).toBeGreaterThan(shortfall.soffitMm);
    const said = messages(result).filter((message) => /ceiling void is too shallow/.test(message));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/: 99 mm of duct height between the duct's connection .* No duct fits there at all\. It needs a main of about 1000×250 .* the soffit at \d+ mm or higher\./);
    // Never blamed on the terminals.
    expect(messages(result).some((message) => /too much air through each terminal/.test(message))).toBe(false);
  });

  it('at 100 mm the deepest duct that fits is named, with how fast it would run', () => {
    const shortfall = shortfallOf(generateAutoDuct(scene(), request({ airflowM3h: 4320 }), resolveDuctSettings({ soffitMm: soffitFor(100) })))!;
    expect(shortfall.deepest).toEqual({ widthMm: 400, heightMm: 100 });
    expect(shortfall.velocityMs).toBeCloseTo(30, 0);
  });

  it('a round system whose largest round that fits runs over half as fast again as the limit: stopped, with the round main it needs', () => {
    const result = generateAutoDuct(scene(), request({ airflowM3h: 4320, shape: 'round' }), resolveDuctSettings({ soffitMm: soffitFor(400) }));
    const shortfall = shortfallOf(result)!;
    expect(shortfall.main).toEqual({ widthMm: 560, heightMm: 560, diameterMm: 560 });
    expect(shortfall.deepest).toEqual({ widthMm: 400, heightMm: 400, diameterMm: 400 });
    expect(shortfall.velocityMs).toBeCloseTo(9.5, 1);
    // Under the smallest round size: none fits at all.
    expect(shortfallOf(generateAutoDuct(scene(), request({ airflowM3h: 4320, shape: 'round' }), resolveDuctSettings({ soffitMm: soffitFor(90) })))!.deepest).toBeNull();
  });

  it('something under the soffit in one place is gone round, never called a void too shallow', { timeout: 300_000 }, () => {
    const port = supplyPort();
    // A second unit's body hanging beside the way to the far diffuser.
    const obstacle: HvacElement = { ...fdum(), id: 'other', label: 'FDUM22 (other)', position: { x: port.lip.x + port.normal.x * 1500 + 600, y: port.lip.y + port.normal.y * 1500 + 600 } };
    const result = generateAutoDuct([...scene(), obstacle], request(), resolveDuctSettings({ soffitMm: 3000 }));
    expect(shortfallOf(result)).toBeUndefined();
    expect(messages(result).some((message) => /ceiling void is too shallow/.test(message))).toBe(false);
  });
});

describe("a unit's services the void cannot take", () => {
  const shortfall = (service: 'supply' | 'return', neededSoffitMm: number | null): VoidShortfall => ({
    service, soffitMm: 2900, neededSoffitMm, floorMm: 2700, floorAtTerminals: false, heightMm: 150, airflowM3h: 4320, deepest: null, velocityMs: null, capMs: 5,
    main: neededSoffitMm === null ? null : { widthMm: 1000, heightMm: 250 }, binding: 'main', terminalIds: [], ceilingFaceMm: 2600,
  });

  it('the one needing the highest soffit speaks for the unit (none at all first); its supply fitting, its return short, the return says so', () => {
    expect(deepestShortfall([shortfall('supply', 3150), shortfall('return', 3300)]).service).toBe('return');
    expect(deepestShortfall([shortfall('supply', 3150), shortfall('return', null)]).neededSoffitMm).toBeNull();
    const advice = unitAdvice(fdum(), [], 4320, [], 'DU-1', settings, [shortfall('return', 3300)]);
    expect(advice[0]).toMatchObject({ kind: 'raise-soffit', soffitMm: 2900, neededSoffitMm: 3300 });
    expect(advice[0]!.message).toMatch(/1000×250 return main/);
  });
});
