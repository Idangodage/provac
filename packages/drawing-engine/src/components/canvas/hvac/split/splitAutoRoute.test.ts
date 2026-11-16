// Part D's proof in the engine (17 November 2026): a whole Auto route run over a split system and a rooftop unit on a
// roof (refrigerant and drains together), as the app runs it: the split pair's lines and the rooftop unit's drain
// laid, nothing blocking Apply (the commit check's clashes, rules and refusals), stands under both runs and a portal
// where the lines go down; with a building whose structure is kept out of all round the roof, the lines still go
// down through it at their portal.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import type { RoutingBuilding } from '../buildingRoutingState';
import { DEFAULT_CONDENSATE_SETTINGS } from '../condensate/condensateSettings';
import { isCondensatePipe } from '../condensate/condensateTypes';
import { DEFAULT_PIPE_ROUTING_SETTINGS } from '../pipeRoutingSettings';
import { serviceRouteCommitIssues } from '../serviceRouteValidation';
import { layoutPipeStands } from '../stands/pipeStandLayout';
import { planUnifiedAutoRoute, unifiedRouteCommand } from '../unifiedAutoRoute';

import { isSplitLine } from './splitRefrigerantPlanner';

const ROOF = 4000;
const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const RING = square(0, 0, 20000, 12000);

function placed(id: string, entryId: string, centre: Point2D, overrides: Partial<HvacElement> & { properties?: Record<string, unknown> } = {}): HvacElement {
  const entry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.id === entryId)!;
  const { properties, ...rest } = overrides;
  return {
    id, type: entry.type, category: entry.equipmentCategory, position: { x: centre.x - entry.widthMm / 2, y: centre.y - entry.depthMm / 2 }, rotation: 0,
    width: entry.widthMm, depth: entry.depthMm, height: entry.heightMm, elevation: entry.elevationMm, mountType: entry.mountType, label: id,
    supplyZoneRatio: 0.5, properties: { ...entry.defaultProperties, ...(properties ?? {}) }, ...rest,
  } as HvacElement;
}

function roofScene(): HvacElement[] {
  const cu = placed('cu', 'split-cu-38aumz07', { x: 4000, y: 3000 }, { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-1' } });
  const ahu = placed('ahu', 'split-ahu-40rum07', { x: 12000, y: 8000 }, { properties: { splitSystemTag: 'SS-1' } });
  const rtuEntry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.type === 'packaged-ac')!;
  const rtu = placed('rtu', rtuEntry.id, { x: 15000, y: 3500 }, { elevation: ROOF + 450, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF } });
  const roofDrain = {
    id: 'rd-1', type: 'condensate-gully', category: 'accessory', position: { x: 18500, y: 1200 }, rotation: 0, width: 300, depth: 300, height: 100, elevation: ROOF,
    mountType: 'floor', label: 'RD-1', supplyZoneRatio: 0.5, properties: { terminationKind: 'roof-drain', inletElevationMm: ROOF, airBreakMm: 25, terminalTrap: 'none' },
  } as unknown as HvacElement;
  return [cu, ahu, rtu, roofDrain];
}

async function route(scene: HvacElement[], building: RoutingBuilding | null) {
  return planUnifiedAutoRoute(scene, {
    services: { gas: true, liquid: true, condensate: true, supplyDuct: false, returnDuct: false },
    refrigerant: { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' },
    // (The roof's outline reaches the drains and the split lines from the building.)
    condensate: { settings: DEFAULT_CONDENSATE_SETTINGS },
    ...(building ? { building } : {}),
  });
}

describe('Auto route over a split system and a rooftop unit on a roof', () => {
  it('lays the pair\'s lines and the rooftop unit\'s drain together, nothing blocking Apply; stands under both, a portal', async () => {
    const scene = roofScene();
    const result = await route(scene, { key: 'roof', ceilingFaceMm: null, voidBottomMm: null, soffitMm: null, keepOuts: [], outlines: [RING] });
    const added = [...(result.refrigerant?.elementsToAdd ?? []), ...(result.condensate?.elementsToAdd ?? [])];
    const lines = added.filter(isSplitLine);
    expect(lines.map((line) => line.label).sort()).toEqual(['SS-1 liquid C1', 'SS-1 suction C1']);
    expect(added.some((element) => isCondensatePipe(element))).toBe(true);
    expect(result.blockingIssues, (result.blockingIssues ?? []).join('\n')).toEqual([]);
    expect(serviceRouteCommitIssues(scene, unifiedRouteCommand(result), { condensate: DEFAULT_CONDENSATE_SETTINGS, routing: DEFAULT_PIPE_ROUTING_SETTINGS })).toEqual([]);
    const { stands, portals } = layoutPipeStands([...scene, ...added]);
    expect(stands.some((stand) => stand.group === 'split:SS-1')).toBe(true);
    expect(stands.some((stand) => stand.group.startsWith('drain:'))).toBe(true);
    expect(portals).toHaveLength(1);
  });

  it('a building whose structure is kept out of all round the roof: the lines still go down through it at their portal', async () => {
    const scene = roofScene();
    const building: RoutingBuilding = {
      key: 'roof-structure', ceilingFaceMm: null, voidBottomMm: null, soffitMm: ROOF - 250, outlines: [RING],
      keepOuts: [{ id: 'roof-slab', reason: 'structure', partId: 'roof', minX: 0, minY: 0, maxX: 20000, maxY: 12000, minZ: ROOF - 250, maxZ: ROOF }],
    };
    const result = await route(scene, building);
    expect((result.refrigerant?.elementsToAdd ?? []).filter(isSplitLine)).toHaveLength(2);
    expect(result.blockingIssues, (result.blockingIssues ?? []).join('\n')).toEqual([]);
  });
});
