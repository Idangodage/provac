import * as fabric from 'fabric';
import { Box3, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY, type AcEquipmentDefinition } from '../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../types';
import { MM_TO_PX } from '../scale';

import { HvacPlanRenderer } from './HvacPlanRenderer';
import { buildHvacElementMesh } from './three3d/buildHvacElementMesh';
import { unitConnectionOf, unitConnectionsFor } from './unitConnections';

/**
 * The plan draws every unit about its model origin, the footprint centre: the point the 3D view, the ports, the
 * pipes and the drains all use. Fabric lays a group out about the centre of ALL its children, hidden ones included,
 * and a unit's children are seldom symmetric (a title, a drain hose, the connection tags a selected unit shows in a
 * column beyond its stubs). A cassette was drawn ~470 mm off its own pipes, and its plan symbol slid across to its
 * 3D model while the board tilted into 3D.
 */

// Font measurement needs a browser canvas. Keep the real Fabric objects, group layout and transforms, with
// deterministic text extents.
beforeEach(() => {
  vi.spyOn(fabric.FabricText.prototype, 'initDimensions').mockImplementation(function (this: fabric.FabricText) {
    this.width = this.text.length * this.fontSize * 0.6;
    this.height = this.fontSize;
  });
});
afterEach(() => vi.restoreAllMocks());

const TURNS = [0, 30, 90, 180, 270];

function unitFrom(definition: AcEquipmentDefinition, rotation: number): HvacElement {
  return {
    id: `${definition.id}@${rotation}`, type: definition.type, subtype: definition.subtype, modelLabel: definition.modelLabel,
    category: definition.equipmentCategory, position: { x: 5074.4375, y: 3136.5625 }, rotation,
    width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: definition.elevationMm,
    mountType: definition.mountType, label: definition.name, supplyZoneRatio: definition.supplyZoneRatio ?? 0.5,
    properties: { ...(definition.defaultProperties ?? {}) },
  };
}

function rendererHarness() {
  const groups: fabric.Group[] = [];
  const canvas = {
    add: (group: fabric.Group) => groups.push(group), bringObjectToFront: vi.fn(),
    requestRenderAll: vi.fn(), remove: vi.fn(), getZoom: () => 1,
  } as unknown as fabric.Canvas;
  return { renderer: new HvacPlanRenderer(canvas), groups };
}

function named(group: fabric.Group, name: string): fabric.FabricObject | undefined {
  return group.getObjects().find(object => (object as fabric.FabricObject & { name?: string }).name === name);
}

/** A point in the unit's own frame (mm about its footprint centre), in plan mm. */
function world(element: HvacElement, local: Point2D): Point2D {
  const radians = (element.rotation ?? 0) * Math.PI / 180;
  return {
    x: element.position.x + element.width / 2 + local.x * Math.cos(radians) - local.y * Math.sin(radians),
    y: element.position.y + element.depth / 2 + local.x * Math.sin(radians) + local.y * Math.cos(radians),
  };
}

function centreMm(object: fabric.FabricObject): Point2D {
  const centre = object.getCenterPoint();
  return { x: centre.x / MM_TO_PX, y: centre.y / MM_TO_PX };
}

/** Where the plan draws the body's centre in the unit's frame: the maker casing's centre, else the footprint centre. */
function bodyCentreLocal(element: HvacElement): Point2D {
  return unitConnectionsFor(element)?.casing?.centre ?? { x: 0, y: 0 };
}

/** The library entries the plan draws with a body: all but the branch kits (the pipe overlay draws those). */
const BODIED = DEFAULT_AC_EQUIPMENT_LIBRARY.filter((definition) => definition.type !== 'refrigerant-branch-kit');

function renderedBody(group: fabric.Group | undefined, label: string): fabric.FabricObject {
  const body = group ? named(group, 'hvac-body') : undefined;
  expect(body, `${label}: a body`).toBeDefined();
  return body!;
}

describe('plan bodies sit on their model origin', () => {
  it('covers every kind of unit the library places', () => {
    const kinds = new Set(BODIED.map((definition) => definition.type));
    for (const kind of ['ceiling-cassette-ac', 'ducted-ac', 'outdoor-unit', 'packaged-ac', 'air-handler', 'condensing-unit',
      'diffuser', 'return-grille', 'condensate-gully']) {
      expect(kinds.has(kind as HvacElement['type']), kind).toBe(true);
    }
  });

  it.each(BODIED.map((definition) => [definition.id, definition] as const))(
    '%s: the body is drawn where its data is, placed, previewed and selected, at every turn',
    (_id, definition) => {
      for (const rotation of TURNS) {
        const element = unitFrom(definition, rotation);
        const expected = world(element, bodyCentreLocal(element));
        for (const mode of ['placed', 'preview'] as const) {
          const { renderer, groups } = rendererHarness();
          if (mode === 'preview') renderer.renderElementPreview(element, true);
          else renderer.renderElement(element);
          const body = centreMm(renderedBody(groups[0], `${definition.id} ${mode} ${rotation}°`));
          expect(body.x, `${mode} ${rotation}° x`).toBeCloseTo(expected.x, 6);
          expect(body.y, `${mode} ${rotation}° y`).toBeCloseTo(expected.y, 6);
          if (mode === 'placed') {
            // Selecting shows the connection tags; the body stays put.
            renderer.setSelectedElements([element.id]);
            const selected = centreMm(renderedBody(groups[0], `${definition.id} selected ${rotation}°`));
            expect(selected.x).toBeCloseTo(expected.x, 6);
            expect(selected.y).toBeCloseTo(expected.y, 6);
          }
        }
      }
    },
  );

  it.each(BODIED.map((definition) => [definition.id, definition] as const))(
    '%s: the 3D view puts the same body centre on the same plan point',
    (_id, definition) => {
      for (const rotation of TURNS) {
        const element = unitFrom(definition, rotation);
        const mesh = buildHvacElementMesh(element, { allElements: [element], pipeTargets: [] });
        if (!mesh) continue;
        mesh.updateMatrixWorld(true);
        const local = bodyCentreLocal(element);
        const footprintCentre = world(element, { x: 0, y: 0 });
        // Units are anchored at their footprint centre; a few small parts (gullies) are built in plan coordinates.
        const anchored = Math.hypot(mesh.position.x - footprintCentre.x, mesh.position.y - footprintCentre.y) < 1e-6;
        const in3d = anchored
          ? mesh.localToWorld(new Vector3(local.x, local.y, 0))
          : new Box3().setFromObject(mesh).getCenter(new Vector3());
        const { renderer, groups } = rendererHarness();
        renderer.renderElement(element);
        const in2d = centreMm(renderedBody(groups[0], `${definition.id} ${rotation}°`));
        expect(in2d.x, `${rotation}° x`).toBeCloseTo(in3d.x, 6);
        expect(in2d.y, `${rotation}° y`).toBeCloseTo(in3d.y, 6);
      }
    },
  );

  it.each(BODIED.map((definition) => [definition.id, definition] as const))(
    '%s: a click hits what is drawn, not the hidden connection tags beyond it',
    (_id, definition) => {
      for (const rotation of TURNS) {
        const element = unitFrom(definition, rotation);
        const { renderer, groups } = rendererHarness();
        renderer.renderElement(element);
        const group = groups[0]!;
        // The group's bounds are those of its drawn children (compared square to the sheet: a turned box's own
        // bounds are wider than its children's).
        const corners = group.getObjects().filter((object) => object.visible !== false).flatMap((object) => {
          const matrix = fabric.util.multiplyTransformMatrices(group.calcTransformMatrix(), object.calcOwnMatrix());
          const halfW = object.width / 2 + (object.strokeWidth ?? 0) / 2;
          const halfH = object.height / 2 + (object.strokeWidth ?? 0) / 2;
          return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => fabric.util.transformPoint(new fabric.Point(sx! * halfW, sy! * halfH), matrix));
        });
        const bounds = group.getBoundingRect();
        const pad = 1;
        if (rotation % 90 === 0) {
          expect(bounds.left, `${rotation}° left`).toBeGreaterThanOrEqual(Math.min(...corners.map((point) => point.x)) - pad);
          expect(bounds.left + bounds.width, `${rotation}° right`).toBeLessThanOrEqual(Math.max(...corners.map((point) => point.x)) + pad);
          expect(bounds.top, `${rotation}° top`).toBeGreaterThanOrEqual(Math.min(...corners.map((point) => point.y)) - pad);
          expect(bounds.top + bounds.height, `${rotation}° bottom`).toBeLessThanOrEqual(Math.max(...corners.map((point) => point.y)) + pad);
        }
        // Its body picks it; the floor a metre past its footprint does not.
        const centre = world(element, bodyCentreLocal(element));
        expect(group.containsPoint(new fabric.Point(centre.x * MM_TO_PX, centre.y * MM_TO_PX)), `${rotation}° body`).toBe(true);
        const reach = Math.max(element.width, element.depth) / 2 + 1000;
        for (const side of [{ x: -reach, y: 0 }, { x: reach, y: 0 }, { x: 0, y: -reach }, { x: 0, y: reach }]) {
          const floor = world(element, side);
          expect(group.containsPoint(new fabric.Point(floor.x * MM_TO_PX, floor.y * MM_TO_PX)), `${rotation}° floor ${side.x},${side.y}`).toBe(false);
        }
      }
    },
  );

  it('a selected cassette shows its tags beyond its stubs, outside what a click hits', () => {
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === 'vrf-fdt28kxze1')!;
    const element = unitFrom(definition, 0);
    const { renderer, groups } = rendererHarness();
    renderer.renderElement(element);
    const set = unitConnectionsFor(element)!;
    const gas = unitConnectionOf(set, 'gas')!;
    // 300 mm beyond the gas stub's tip, on the side the stubs leave (the old phantom area reached about 0.9 m).
    const outward = gas.tipX < 0 ? -1 : 1;
    const beyond = world(element, { x: gas.tipX + outward * 300, y: gas.y });
    const hit = () => groups[0]!.containsPoint(new fabric.Point(beyond.x * MM_TO_PX, beyond.y * MM_TO_PX));
    expect(hit()).toBe(false);
    renderer.setSelectedElements([element.id]);
    expect(groups[0]!.getObjects().some((object) => object.visible !== false
      && (object as fabric.FabricObject & { name?: string }).name === 'hvac-selection')).toBe(true);
    expect(hit()).toBe(false);
  });

  it('a cassette\'s drawn stubs end on the maker connection tips its pipes start from', () => {
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === 'vrf-fdt28kxze1')!;
    for (const rotation of TURNS) {
      const element = unitFrom(definition, rotation);
      const set = unitConnectionsFor(element)!;
      const { renderer, groups } = rendererHarness();
      renderer.renderElement(element);
      for (const kind of ['gas', 'liquid', 'drain'] as const) {
        const connection = unitConnectionOf(set, kind)!;
        const tip = world(element, { x: connection.tipX, y: connection.y });
        const stub = named(groups[0]!, `hvac-port-${kind}-pipe`)!;
        const matrix = stub.calcTransformMatrix();
        const ends = [-1, 1].map((side) => {
          const end = fabric.util.transformPoint(new fabric.Point(side * stub.width / 2, 0), matrix);
          return { x: end.x / MM_TO_PX, y: end.y / MM_TO_PX };
        });
        const gap = Math.min(...ends.map((end) => Math.hypot(end.x - tip.x, end.y - tip.y)));
        expect(gap, `${kind} at ${rotation}°`).toBeLessThan(1);
      }
    }
  });
});
