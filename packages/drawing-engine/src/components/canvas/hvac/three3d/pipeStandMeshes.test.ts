// The stands' and portals' 3D (17 November 2026): built from a split system's lines on a roof, merged per material
// into a few meshes whose geometry stands where the stands are; none for a drawing without runs on a surface.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { planSplitLines } from '../split/splitRefrigerantPlanner';
import { layoutPipeStands } from '../stands/pipeStandLayout';

import { buildPipeStandGroup } from './pipeStandMeshes';

const ROOF = 4000;

function placed(id: string, entryId: string, centre: Point2D, overrides: Partial<HvacElement> & { properties?: Record<string, unknown> } = {}): HvacElement {
  const entry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.id === entryId)!;
  const { properties, ...rest } = overrides;
  return {
    id, type: entry.type, category: entry.equipmentCategory, position: { x: centre.x - entry.widthMm / 2, y: centre.y - entry.depthMm / 2 }, rotation: 0,
    width: entry.widthMm, depth: entry.depthMm, height: entry.heightMm, elevation: entry.elevationMm, mountType: entry.mountType, label: id,
    supplyZoneRatio: 0.5, properties: { ...entry.defaultProperties, ...(properties ?? {}) }, ...rest,
  } as HvacElement;
}

describe('the stands in the 3D', () => {
  it('a few merged meshes, their geometry where the stands and the portal are', () => {
    const cu = placed('cu', 'split-cu-38aumz07', { x: 4000, y: 3000 }, { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-1' } });
    const ahu = placed('ahu', 'split-ahu-40rum07', { x: 12000, y: 8000 }, { properties: { splitSystemTag: 'SS-1' } });
    const lines = planSplitLines([cu, ahu], { roofOutlines: [[{ x: 0, y: 0 }, { x: 20000, y: 0 }, { x: 20000, y: 12000 }, { x: 0, y: 12000 }]] }).elementsToAdd;
    const scene = [cu, ahu, ...lines];
    const layout = layoutPipeStands(scene);
    const group = buildPipeStandGroup(scene)!;
    expect(group).toBeInstanceOf(THREE.Group);
    expect(group.userData).toMatchObject({ pipeStands: layout.stands.length, pipePortals: 1 });
    const meshes = group.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh);
    // Merged per material: a handful of meshes for every stand and the portal, not a mesh per part.
    expect(meshes.length).toBeGreaterThan(2);
    expect(meshes.length).toBeLessThanOrEqual(8);
    const box = new THREE.Box3().setFromObject(group);
    // From the roof up to the lines' underside (300 over it) and the portal's boots, over the stands' plan extent.
    expect(box.min.z).toBeCloseTo(ROOF, 0);
    expect(box.max.z).toBeLessThan(ROOF + 400);
    const xs = layout.stands.map((stand) => stand.centre.x);
    expect(box.min.x).toBeLessThan(Math.min(...xs));
    expect(box.max.x).toBeGreaterThan(Math.max(...xs));
    for (const mesh of meshes) {
      const position = mesh.geometry.getAttribute('position');
      expect(position.count).toBeGreaterThan(0);
      for (let index = 0; index < position.count; index += 97) expect(Number.isFinite(position.getX(index) + position.getY(index) + position.getZ(index))).toBe(true);
    }
  });

  it('none without runs on a surface', () => {
    expect(buildPipeStandGroup([])).toBeNull();
  });
});
