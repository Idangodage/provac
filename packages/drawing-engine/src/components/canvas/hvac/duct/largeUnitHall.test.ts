// The user's hall (17 November 2026), as proof of the large-unit work: a Trane IntelliPak-50 (33,978 m³/h) down-flow
// on the roof over a 62 x 44 m hall, its 10 diffusers and 6 grilles as drawn and what Propose terminals adds: 45
// diffusers and 39 grilles, 84 outlets all round a central unit. Ducted, its return has no clean layout (it would cross
// the supply's main in the void): the unit is kept and its return through the ceiling offered. Through the ceiling:
// laid by a zoned design, every diffuser served, nothing through anything, its grilles open to the void.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { planAutoRouteDucts } from './ductAutoRoute';
import { resolveDuctSettings } from './ductSettings';
import { readDuctTerminalSpec, terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { proposeTerminals } from './ductUnitAdvice';
import { findDuctClashes } from './ductVolumes';
import { withReplaced } from './optimizer/designTree';

const W = 62000;
const H = 44000;
const settings = resolveDuctSettings({ soffitMm: 3800 });
const hall = { id: 'hall', name: 'Hall', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };

function terminal(id: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, roomId: 'hall', properties: { terminal: spec },
  } as HvacElement;
}

/** The hall as the user had it, the unit's return as given, and the terminals Propose terminals adds. */
function theHall(returnAir: 'ducted' | 'ceiling'): HvacElement[] {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: W / 2 - definition.widthMm / 2, y: H / 2 - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4357, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', returnAir },
  } as HvacElement);
  const diffusers = [[3500, 3000], [9500, 3200], [21000, 2800], [28000, 3000], [5500, 15000], [12000, 17000], [20000, 18000], [26000, 16000], [3500, 20000], [28500, 20500]]
    .map(([x, y], index) => terminal(`sd${index + 1}`, { x: x! * 2, y: y! * 2 }, 'square-4way', 200));
  const returns = [[3000, 8000], [9000, 8500], [22000, 9000], [28000, 10000], [27500, 13000], [18000, 15000]]
    .map(([x, y], index) => terminal(`rg${index + 1}`, { x: x! * 2, y: y! * 2 }, 'return-egg-crate', 250));
  let scene: HvacElement[] = [unit, ...diffusers, ...returns];
  let counter = 0;
  for (const service of ['supply', 'return'] as const) {
    const ids = scene.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id);
    // (The room's outline is all Propose terminals reads of it.)
    const proposal = proposeTerminals(scene, [hall as unknown as Room], 'pk', ids, service, 33978, settings, () => `${service}-${(counter += 1)}`)!;
    const updates = new Map(proposal.updates.map((update) => [update.id, update]));
    scene = [...scene.map((element) => updates.get(element.id) ?? element), ...proposal.add];
  }
  return scene;
}

const route = (scene: readonly HvacElement[]) => planAutoRouteDucts(scene, { supply: true, return: true }, {
  settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...hall, designCriteria: null }],
} as Parameters<typeof planAutoRouteDucts>[2]);

describe("the user's IntelliPak-50 hall (84 outlets round a central rooftop unit)", () => {
  it('Propose terminals gives it 45 diffusers and 39 grilles (Ø300)', () => {
    const scene = theHall('ducted');
    expect(scene.filter((element) => element.type === 'diffuser')).toHaveLength(45);
    expect(scene.filter((element) => element.type === 'return-grille')).toHaveLength(39);
  });

  it('ducted, its return has no clean layout: the unit is kept, its return through the ceiling offered', { timeout: 600_000 }, () => {
    const entry = route(theHall('ducted')).units[0]!;
    expect(entry.status).toBe('kept');
    expect(entry.advice?.map((advice) => advice.kind)).toContain('ceiling-return');
  });

  it('through the ceiling: laid by a zoned design, every diffuser served, nothing through anything, its grilles open', { timeout: 600_000 }, () => {
    const scene = theHall('ceiling');
    const started = Date.now();
    const result = route(scene);
    const seconds = (Date.now() - started) / 1000;
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.slice(0, 3).join(' | ')).toBe('designed');
    expect(entry.services.map((service) => service.service)).toEqual(['supply']);
    expect(entry.services[0]!.layout).toMatch(/^Zoned (split )?main \+ branches \(\d+ zones\)/);
    expect(entry.notes[0]).toMatch(/^Return through the ceiling void: 39 return grilles open to it, no return ducts/);
    // Every diffuser served, once.
    const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
    const diffusers = scene.filter((element) => element.type === 'diffuser').map((element) => element.id);
    expect([...new Set(ends)].sort()).toEqual([...diffusers].sort());
    expect(ends).toHaveLength(diffusers.length);
    // Nothing through anything: the design as applied, with its terminals as they will be.
    const applied = [...withReplaced(scene, result.terminalUpdates), ...result.elementsToAdd];
    expect(findDuctClashes(applied, settings, []).filter((clash) => clash.kind === 'duct' || clash.kind === 'self')).toEqual([]);
    // Its grilles open to the void; the fan has the pressure for the supply and the return through the ceiling.
    const grilles = applied.filter((element) => element.type === 'return-grille');
    expect(grilles.every((grille) => readDuctTerminalSpec(grille)!.openToVoid)).toBe(true);
    expect(entry.requiredEspPa!).toBeLessThanOrEqual(entry.maxEspPa!);
    console.log(`The hall through the ceiling: ${result.elementsToAdd.length} runs in ${seconds.toFixed(0)} s, ${Math.round(entry.requiredEspPa!)} Pa of ${entry.maxEspPa} Pa.`);
  });
});
