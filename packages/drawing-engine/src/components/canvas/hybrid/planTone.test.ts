import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY, type AcEquipmentDefinition } from '../../../data/ac-equipment-library';
import type { HvacElement } from '../../../types';
import { buildDuctRunElement, type DuctPoint3, type DuctRunSpec } from '../hvac/duct/ductTypes';
import { DUCTED_INDOOR_UNIT_COLOR_PALETTE } from '../hvac/ductedIndoorUnitModel';
import { hvacPlanPalette } from '../hvac/hvacPlanPalette';
import { HVAC_SERVICE_COLORS } from '../hvac/hvacServiceColors';
import { buildHvacElementMesh } from '../hvac/three3d/buildHvacElementMesh';

import { createPlanToneResolver, overPaper, planMean, planToneForElementPart, type PlanTone } from './planTone';

/**
 * Through the 2D -> 3D handover the 3D model wears the plan's own colours (planToneMorph.ts). These are read from the
 * tables the plan paints with, so a change to the plan's colours carries into the handover by itself.
 */

function ductRun(id: string, service: 'supply' | 'return'): HvacElement {
  const path: DuctPoint3[] = [{ x: 0, y: 0, z: 2700 }, { x: 4000, y: 0, z: 2700 }];
  const spec: DuctRunSpec = {
    version: 1, service, construction: 'gi-bare', path, legs: [{ widthMm: 500, heightMm: 300 }], insulationThicknessMm: 0,
    pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
  };
  return { ...buildDuctRunElement(spec, { id }), id } as HvacElement;
}

function unitFrom(definition: AcEquipmentDefinition): HvacElement {
  return {
    id: definition.id, type: definition.type, subtype: definition.subtype, modelLabel: definition.modelLabel,
    category: definition.equipmentCategory, position: { x: 1000, y: 2000 }, rotation: 0,
    width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: definition.elevationMm,
    mountType: definition.mountType, label: definition.name, supplyZoneRatio: definition.supplyZoneRatio ?? 0.5,
    properties: { ...(definition.defaultProperties ?? {}) },
  };
}

function part(name: string, userData: Record<string, unknown> = {}): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  mesh.name = name;
  Object.assign(mesh.userData, userData);
  return mesh;
}

function groupOf(element: HvacElement, ...children: THREE.Object3D[]): THREE.Group {
  const group = new THREE.Group();
  group.userData.hvacElementId = element.id;
  group.add(...children);
  return group;
}

describe('the plan colour of a 3D part', () => {
  it('shows a translucent fill as the plan does on its white paper', () => {
    expect(overPaper('rgba(59,130,246,0.12)')).toBe('#e7f0fe');
    expect(overPaper('#1d4ed8')).toBe('#1d4ed8');
    expect(overPaper('rgba(0,0,0,0)')).toBe('#ffffff');
    expect(planMean('#ffffff', '#000000', 0.2)).toBe('#cccccc');
  });

  it('tints a duct and every part on it as the plan fills its service; an open end keeps its amber', () => {
    for (const service of ['supply', 'return'] as const) {
      const element = ductRun(`run-${service}`, service);
      const colors = HVAC_SERVICE_COLORS[service];
      const expected: PlanTone = { kind: 'tint', color: planMean(colors.fill, colors.stroke, 0.2) };
      for (const name of ['duct-metal', 'duct-insulation', 'duct-flanges', 'duct-supports', 'duct-flex']) {
        const mesh = part(name);
        expect(planToneForElementPart(element, mesh, groupOf(element, mesh)), `${service} ${name}`).toEqual(expected);
      }
      const end = part('duct-open-ends');
      expect(planToneForElementPart(element, end, groupOf(element, end))).toBeNull();
    }
    const supply = planToneForElementPart(ductRun('a', 'supply'), part('duct-metal'), new THREE.Group());
    const ret = planToneForElementPart(ductRun('b', 'return'), part('duct-metal'), new THREE.Group());
    expect(supply).not.toEqual(ret);
    // A run that cannot be made is filled red on the plan, so in the handover too.
    const failing = ductRun('c', 'supply');
    const mesh = part('duct-metal');
    const group = groupOf(failing, mesh);
    group.userData.ductPlanStatus = 'error';
    expect(planToneForElementPart(failing, mesh, group)).toEqual({ kind: 'tint', color: planMean('rgba(220,38,38,0.10)', '#dc2626', 0.2) });
  });

  it('paints a refrigerant line\'s insulation and its copper in the plan\'s line colours', () => {
    const pipe = { id: 'pipe', type: 'refrigerant-pipe', properties: {} } as unknown as HvacElement;
    for (const kind of ['gas', 'liquid'] as const) {
      const colors = HVAC_SERVICE_COLORS[kind];
      const insulation = part(`refrigerant-${kind}-insulation`, { pipeLineKind: kind, pipeSurfaceRole: 'insulation' });
      const core = part(`refrigerant-${kind}-core`, { pipeLineKind: kind, pipeSurfaceRole: 'core' });
      const fitting = part('elbow', { pipeLineKind: kind, pipeSurfaceRole: 'fitting' });
      const cover = part('elbow-cover', { pipeLineKind: kind, pipeSurfaceRole: 'fitting-insulation' });
      expect(planToneForElementPart(pipe, insulation, new THREE.Group())).toEqual({ kind: 'paint', color: planMean(colors.insulation, colors.core, 0.35) });
      expect(planToneForElementPart(pipe, cover, new THREE.Group())).toEqual({ kind: 'paint', color: planMean(colors.insulation, colors.core, 0.35) });
      expect(planToneForElementPart(pipe, core, new THREE.Group())).toEqual({ kind: 'paint', color: colors.core });
      expect(planToneForElementPart(pipe, fitting, new THREE.Group())).toEqual({ kind: 'paint', color: colors.core });
    }
    // A part of no line (a support clip): its own colour.
    expect(planToneForElementPart(pipe, part('clip'), new THREE.Group())).toBeNull();
  });

  it('gives units and terminals their plan symbol\'s colour, and a cassette none (it is built in its plan colours)', () => {
    const byType = (type: string) => DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.type === type)!;
    const cassette = unitFrom(byType('ceiling-cassette-ac'));
    expect(planToneForElementPart(cassette, part('ceiling-cassette-face-panel'), new THREE.Group())).toBeNull();
    const ducted = unitFrom(byType('ducted-ac'));
    expect(planToneForElementPart(ducted, part('body'), new THREE.Group())).toEqual({ kind: 'paint', color: DUCTED_INDOOR_UNIT_COLOR_PALETTE.fanSection });
    const outdoor = unitFrom(byType('outdoor-unit'));
    const palette = hvacPlanPalette(outdoor, true);
    expect(planToneForElementPart(outdoor, part('body'), new THREE.Group())).toEqual({ kind: 'tint', color: planMean(palette.fill, palette.stroke, 0.2) });
    const grille = unitFrom(byType('return-grille'));
    expect(planToneForElementPart(grille, part('plenum'), new THREE.Group()))
      .toEqual({ kind: 'tint', color: planMean(HVAC_SERVICE_COLORS.return.fill, HVAC_SERVICE_COLORS.return.stroke, 0.2) });
  });

  it('finds the group that decides a part\'s colour: an element, the building, the floors, the walls', () => {
    const element = ductRun('run-1', 'return');
    const elements = new Map([[element.id, element]]);
    const resolve = createPlanToneResolver((id) => elements.get(id));
    const named = (name: string, ...children: THREE.Object3D[]) => {
      const group = new THREE.Group();
      group.name = name;
      group.add(...children);
      return group;
    };
    const deep = part('duct-metal');
    groupOf(element, named('nested', deep));
    expect(resolve(deep)).toEqual(planToneForElementPart(element, deep, deep.parent!.parent!));
    const roof = part('roof');
    named('hybrid-building-cover', roof);
    expect(resolve(roof)).toEqual({ kind: 'absent' });
    const ceiling = part('ceiling');
    named('hybrid-building-ceilings', ceiling);
    expect(resolve(ceiling)).toEqual({ kind: 'absent' });
    const floor = part('hybrid-room-floor-1');
    named('hybrid-ground-surfaces', floor);
    expect(resolve(floor)).toEqual({ kind: 'absent' });
    const wall = part('hybrid-wall-solid');
    named('hybrid-architecture', named('hybrid-wall-chunk', wall));
    expect(resolve(wall)).toBe('leave');
    const stand = part('stand');
    named('hybrid-pipe-stands', stand);
    expect(resolve(stand)).toBeNull();
    // An element no longer in the drawing: its own colour.
    const orphan = part('duct-metal');
    groupOf({ ...element, id: 'gone' }, orphan);
    expect(resolve(orphan)).toBeNull();
  });
});

describe('every library unit in the handover', () => {
  it('resolves every part of its 3D model to the plan colour its symbol is drawn in', () => {
    const bodied = DEFAULT_AC_EQUIPMENT_LIBRARY.filter((definition) => definition.type !== 'refrigerant-branch-kit');
    expect(bodied.length).toBeGreaterThan(5);
    for (const definition of bodied) {
      const element = unitFrom(definition);
      const mesh = buildHvacElementMesh(element, { allElements: [element], pipeTargets: [] });
      if (!mesh) continue;
      const resolve = createPlanToneResolver((id) => (id === element.id ? element : undefined));
      const tones = new Set<string>();
      mesh.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const tone = resolve(node);
        expect(tone, `${definition.id} ${node.name}`).not.toBe('leave');
        tones.add(tone === null || tone === 'leave' ? 'own' : tone.kind);
      });
      if (element.type === 'ceiling-cassette-ac') expect([...tones], definition.id).toEqual(['own']);
      else expect(tones.has('paint') || tones.has('tint'), `${definition.id}: ${[...tones].join(',')}`).toBe(true);
    }
  });
});
