// The building for an Auto route run: its keep-outs are solid bodies only while the run has it; its levels replace
// the services' own soffit and ceiling; nothing changes without one.
import { describe, expect, it } from 'vitest';

import type { BuildingKeepOut } from '../../../building/buildingRouting';

import { BUILDING_STRUCTURE_MARK, DRAIN_VOID_DEPTH_MM, isBuildingBody, keepOutBox, setActiveRoutingBuilding, withBuildingLevels, type RoutingBuilding } from './buildingRoutingState';
import { DEFAULT_CONDENSATE_SETTINGS } from './condensate/condensateSettings';
import { DEFAULT_DUCT_SETTINGS } from './duct/ductSettings';
import { solidBoxesInScene } from './duct/ductVolumes';
import { DEFAULT_PIPE_ROUTING_SETTINGS } from './pipeRoutingSettings';

const KEEP_OUT: BuildingKeepOut = { id: 'building-structure-1', reason: 'structure', partId: 'roof', minX: 0, minY: 0, maxX: 4000, maxY: 400, minZ: 2810, maxZ: 3465 };
const BUILDING: RoutingBuilding = { key: 'k', ceilingFaceMm: 2400, voidBottomMm: 2515, soffitMm: 3415, keepOuts: [KEEP_OUT] };

describe('keep-outs as solid bodies', () => {
  it('an upright box along the plan axes, with the keep-out\'s bounds', () => {
    const box = keepOutBox(KEEP_OUT);
    expect(box.bounds).toEqual({ minX: 0, maxX: 4000, minY: 0, maxY: 400, minZ: 2810, maxZ: 3465 });
    expect(box.centre).toEqual({ x: 2000, y: 200, z: (2810 + 3465) / 2 });
    expect(box.mark).toBe(BUILDING_STRUCTURE_MARK);
    expect(isBuildingBody(box)).toBe(true);
  });

  it('join the scene\'s solids only while a run has the building, and leave with it', () => {
    expect(solidBoxesInScene([], DEFAULT_DUCT_SETTINGS)).toEqual([]);
    const before = setActiveRoutingBuilding(BUILDING);
    try {
      expect(solidBoxesInScene([], DEFAULT_DUCT_SETTINGS).map((box) => box.elementId)).toEqual(['building-structure-1']);
    } finally {
      setActiveRoutingBuilding(before);
    }
    expect(solidBoxesInScene([], DEFAULT_DUCT_SETTINGS)).toEqual([]);
  });
});

describe('the building\'s levels in the services\' settings', () => {
  const settings = { routing: DEFAULT_PIPE_ROUTING_SETTINGS, condensate: DEFAULT_CONDENSATE_SETTINGS, duct: DEFAULT_DUCT_SETTINGS };

  it('the soffit for the routing limit and the ducts\' and drains\' soffits; the void\'s floor for the drains\' ceiling', () => {
    const levels = withBuildingLevels(settings, BUILDING);
    expect(levels.routing.ceilingLimitMm).toBe(3415);
    expect(levels.duct.soffitMm).toBe(3415);
    // Drains: just above the ceiling (a pump's high point no higher than this).
    expect(levels.condensate.soffitMm).toBe(2515 + DRAIN_VOID_DEPTH_MM);
    expect(levels.condensate.ceilingPlaneMm).toBe(2515);
    // Everything else as it was.
    expect({ ...levels.routing, ceilingLimitMm: DEFAULT_PIPE_ROUTING_SETTINGS.ceilingLimitMm }).toEqual(DEFAULT_PIPE_ROUTING_SETTINGS);
  });

  it('a building with neither (no slab or roof, no ceiling) leaves the settings as they are', () => {
    const levels = withBuildingLevels(settings, { soffitMm: null, voidBottomMm: null });
    expect(levels.routing).toBe(DEFAULT_PIPE_ROUTING_SETTINGS);
    expect(levels.duct).toBe(DEFAULT_DUCT_SETTINGS);
    expect(levels.condensate).toEqual(DEFAULT_CONDENSATE_SETTINGS);
  });
});
