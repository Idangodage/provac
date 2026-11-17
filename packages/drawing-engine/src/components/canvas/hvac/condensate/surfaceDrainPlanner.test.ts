// Drains on a surface (16 November 2026): a rooftop unit's to a roof drain on its roof (or one proposed at the roof's
// nearest edge), a ground unit's to a yard gully (proposed beside it), an upright air handler's to a floor gully in its
// room; each its own trap at the unit, deep by its fan's static, the run on stands falling to the outlet's air break.
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { setActiveRoutingBuilding, type RoutingBuilding } from '../buildingRoutingState';
import { packagedUnitModel } from '../packaged/packagedUnitModel';
import { resolvePipeRoutingSettings } from '../pipeRoutingSettings';

import { condensateSourceSignature, prepareCondensateCommand } from './condensateCommand';
import { generateCondensateNetwork } from './condensateGenerator';
import { resolveCondensateSettings } from './condensateSettings';
import { isCondensateGully, isCondensatePipe, readCondensatePipeSpec, ROOF_DRAIN_STRAINER_MM } from './condensateTypes';
import { validateCondensateNetwork } from './condensateValidation';
import { planSurfaceDrains, surfaceDrainPort } from './surfaceDrainPlanner';

const settings = resolveCondensateSettings({});
const ROOF = 4000;
const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

function placed(id: string, entryId: string, centre: Point2D, overrides: Partial<HvacElement> & { properties?: Record<string, unknown> } = {}): HvacElement {
  const entry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.id === entryId)!;
  const { properties, ...rest } = overrides;
  return {
    id, type: entry.type, category: entry.equipmentCategory, position: { x: centre.x - entry.widthMm / 2, y: centre.y - entry.depthMm / 2 }, rotation: 0,
    width: entry.widthMm, depth: entry.depthMm, height: entry.heightMm, elevation: entry.elevationMm, mountType: entry.mountType, label: id,
    supplyZoneRatio: 0.5, properties: { ...entry.defaultProperties, ...(properties ?? {}) }, ...rest,
  } as HvacElement;
}

function gully(id: string, kind: 'roof-drain' | 'floor-gully', centre: Point2D, inletElevationMm: number, terminalTrap = 'none'): HvacElement {
  return {
    id, type: 'condensate-gully', category: 'accessory', subtype: kind, position: { x: centre.x - 150, y: centre.y - 150 }, rotation: 0,
    width: 300, depth: 300, height: 100, elevation: inletElevationMm, mountType: 'floor', label: id, supplyZoneRatio: 0.5,
    properties: { terminationKind: kind, inletElevationMm, airBreakMm: 25, terminalTrap },
  } as HvacElement;
}

// A 50TJM-24 side-discharge unit on the roof (on plinths and a frame: its base 1219 above the roof).
const rooftop = placed('pk-1', 'packaged-50tjm-24', { x: 6000, y: 5000 }, {
  elevation: ROOF + 1219, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame' },
});

/** No point of a drain inside the rooftop unit's plinths or posts on the roof (its frame's rails are above it). */
function expectClearOfFootings(pipes: readonly HvacElement[]): void {
  const support = packagedUnitModel(rooftop).support;
  const centre = { x: rooftop.position.x + rooftop.width / 2, y: rooftop.position.y + rooftop.depth / 2 };
  const footings = support.parts.filter((part) => part.centre.z - part.size.z / 2 <= -support.heightMm + 50)
    .map((part) => ({ x0: centre.x + part.centre.x - part.size.x / 2, x1: centre.x + part.centre.x + part.size.x / 2, y0: centre.y + part.centre.y - part.size.y / 2, y1: centre.y + part.centre.y + part.size.y / 2, top: ROOF + support.heightMm + part.centre.z + part.size.z / 2 }));
  expect(footings.length).toBeGreaterThan(0);
  for (const pipe of pipes) {
    const route = readCondensatePipeSpec(pipe).routeNodes3d;
    for (let index = 1; index < route.length; index += 1) {
      for (let t = 0; t <= 1; t += 0.05) {
        const at = { x: route[index - 1]!.x + (route[index]!.x - route[index - 1]!.x) * t, y: route[index - 1]!.y + (route[index]!.y - route[index - 1]!.y) * t, z: route[index - 1]!.z + (route[index]!.z - route[index - 1]!.z) * t };
        const hit = footings.find((box) => at.x > box.x0 && at.x < box.x1 && at.y > box.y0 && at.y < box.y1 && at.z < box.top);
        expect(hit, JSON.stringify(at)).toBeUndefined();
      }
    }
  }
}

afterEach(() => {
  setActiveRoutingBuilding(null);
});

describe('a rooftop unit\'s drain', () => {
  it('trapped at the unit, on stands over the roof, falling to the roof drain\'s air break', () => {
    const drain = gully('rd-1', 'roof-drain', { x: 11000, y: 5000 }, ROOF);
    const port = surfaceDrainPort(rooftop)!;
    expect(port.negativePressure).toBe(true);
    const result = generateCondensateNetwork([rooftop, drain], { settings });
    const unit = result.perUnit.find((entry) => entry.unitId === 'pk-1')!;
    expect(unit).toMatchObject({ status: 'gravity', gullyId: 'rd-1' });
    const pipes = result.elementsToAdd.filter(isCondensatePipe);
    expect(pipes.length).toBeGreaterThan(0);
    const nodes = pipes.flatMap((pipe) => readCondensatePipeSpec(pipe).routeNodes3d);
    // Never below its stands over the roof, never above the unit's outlet; ending an air break over the strainer.
    expect(Math.min(...nodes.map((node) => node.z))).toBeGreaterThanOrEqual(ROOF + ROOF_DRAIN_STRAINER_MM + 25 - 0.5);
    expect(Math.max(...nodes.map((node) => node.z))).toBeLessThanOrEqual(port.z + 0.5);
    // Its trap at the unit, deep by the 50TJM's static (the most its drives give at its airflow) and the seal margin.
    const fittings = pipes.flatMap((pipe) => readCondensatePipeSpec(pipe).fittings);
    const trap = fittings.find((fitting) => fitting.kind === 'p-trap');
    expect(trap).toBeDefined();
    expect(Number(trap!.note)).toBeGreaterThanOrEqual(Math.ceil((port.externalStaticPressurePa ?? 0) * 0.102 + settings.trapSealMarginMm));
    expect(fittings.some((fitting) => fitting.kind === 'terminal-outlet')).toBe(true);
    // Nothing proposed: it has a roof drain. On stands over the roof: no hangers from the soffit below it.
    expect(result.elementsToAdd.filter(isCondensateGully)).toEqual([]);
    for (const pipe of pipes) expect(readCondensatePipeSpec(pipe).hangers).toBeNull();
    expectClearOfFootings(pipes);
    // The drain checks pass it: it falls all the way (its stub into the trap too), and the void's levels are not its.
    const report = validateCondensateNetwork([rooftop, drain, ...result.elementsToAdd], { settings, routingSettings: { ceilingLimitMm: ROOF - 200 } });
    expect(report.issues.filter((issue) => issue.level === 'error').map((issue) => issue.message)).toEqual([]);
    expect(report.issues.filter((issue) => issue.code === 'CD_ENVELOPE' || issue.code === 'CD_STALE')).toEqual([]);
  });

  it('with no roof drain on its roof: one proposed at the roof\'s edge nearest it, the drain run to it', () => {
    setActiveRoutingBuilding({ key: 'roof', ceilingFaceMm: null, voidBottomMm: null, soffitMm: ROOF - 200, keepOuts: [], outlines: [square(0, 0, 14000, 7000)] } as RoutingBuilding);
    const result = generateCondensateNetwork([rooftop], { settings });
    const proposed = result.elementsToAdd.filter(isCondensateGully);
    expect(proposed).toHaveLength(1);
    expect(proposed[0]!.properties).toMatchObject({ terminationKind: 'roof-drain', inletElevationMm: ROOF, proposedBy: 'auto-route', proposedFor: 'pk-1' });
    // The unit's drain is on its front (y +), 0.8 m from the south edge (y 7000): the drain 450 mm in from that edge.
    const at = { x: proposed[0]!.position.x + 150, y: proposed[0]!.position.y + 150 };
    expect(at.y).toBeCloseTo(7000 - 450, 0);
    expect(at.x).toBeGreaterThan(0);
    expect(result.perUnit.find((entry) => entry.unitId === 'pk-1')).toMatchObject({ status: 'gravity', gullyId: proposed[0]!.id });
    expect(result.issues.some((issue) => /RD-1 is proposed at the roof's edge nearest it/.test(issue))).toBe(true);
    // Every point of its drain on the roof, and clear of its frame's plinths and posts.
    expectClearOfFootings(result.elementsToAdd.filter(isCondensatePipe));
    const nodes = result.elementsToAdd.filter(isCondensatePipe).flatMap((pipe) => readCondensatePipeSpec(pipe).routeNodes3d);
    for (const node of nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('applies as one command: the proposed roof drain and its drain', () => {
    setActiveRoutingBuilding({ key: 'roof', ceilingFaceMm: null, voidBottomMm: null, soffitMm: ROOF - 200, keepOuts: [], outlines: [square(0, 0, 14000, 7000)] } as RoutingBuilding);
    const latest = { scene: [rooftop], settings, routingSettings: resolvePipeRoutingSettings({ ceilingLimitMm: ROOF - 200 }), walls: [], rooms: [] };
    const result = generateCondensateNetwork([rooftop], { settings });
    const prepared = prepareCondensateCommand(condensateSourceSignature(latest), latest, result);
    expect(prepared.issue).toBeUndefined();
    expect(prepared.command!.add!.filter(isCondensateGully)).toHaveLength(1);
    expect(prepared.command!.add!.filter(isCondensatePipe).length).toBeGreaterThan(0);
  });

  it('a ceiling full of terminals under the roof does not block its drain on the roof (17 November)', () => {
    // As the user's hall: diffusers and grilles every 1.2 m in the ceiling at 2.7 m, under the roof the unit stands on.
    const drain = gully('rd-1', 'roof-drain', { x: 11000, y: 5000 }, ROOF);
    const terminals: HvacElement[] = [];
    for (let x = 600; x < 14000; x += 1200) {
      for (let y = 600; y < 9000; y += 1200) {
        terminals.push({ id: `t-${x}-${y}`, type: 'diffuser', category: 'accessory', position: { x: x - 300, y: y - 300 }, rotation: 0, width: 600, depth: 600, height: 250,
          elevation: 2700, mountType: 'ceiling', label: 'Diffuser', supplyZoneRatio: 0.5, properties: {} } as unknown as HvacElement);
      }
    }
    const result = generateCondensateNetwork([rooftop, drain, ...terminals], { settings });
    expect(result.perUnit.find((entry) => entry.unitId === 'pk-1')).toMatchObject({ status: 'gravity', gullyId: 'rd-1' });
    // Something on the roof itself still blocks it: a second unit set between it and a farther roof drain is gone round.
    const far = gully('rd-2', 'roof-drain', { x: 17000, y: 5000 }, ROOF);
    const other = placed('pk-2', 'packaged-50tjm-24', { x: 11500, y: 5000 }, {
      elevation: ROOF + 1219, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame' },
    });
    const round = generateCondensateNetwork([rooftop, other, far, ...terminals], { settings, unitIds: ['pk-1'] });
    expect(round.perUnit.find((entry) => entry.unitId === 'pk-1')).toMatchObject({ status: 'gravity', gullyId: 'rd-2' });
    const pipes = round.elementsToAdd.filter(isCondensatePipe);
    expect(pipes.length).toBeGreaterThan(0);
    const box = { x0: other.position.x, x1: other.position.x + other.width, y0: other.position.y, y1: other.position.y + other.depth };
    for (const node of pipes.flatMap((pipe) => readCondensatePipeSpec(pipe).routeNodes3d)) {
      expect(node.x > box.x0 && node.x < box.x1 && node.y > box.y0 && node.y < box.y1).toBe(false);
    }
  });

  it('runs again: its earlier drain replaced, not doubled', () => {
    const drain = gully('rd-1', 'roof-drain', { x: 11000, y: 5000 }, ROOF);
    const first = generateCondensateNetwork([rooftop, drain], { settings });
    const second = generateCondensateNetwork([rooftop, drain, ...first.elementsToAdd], { settings });
    expect(second.removeElementIds.sort()).toEqual(first.elementsToAdd.filter(isCondensatePipe).map((pipe) => pipe.id).sort());
  });
});

describe('on the ground and on a floor', () => {
  it('a ground unit: a yard gully proposed beside its drain, outside', () => {
    const ground = placed('pk-2', 'packaged-50tjm-18', { x: -4000, y: 3000 }, {
      elevation: 182, properties: { packagedStand: 'ground', packagedBaseTopMm: 0, packagedSupport: 'pad' },
    });
    const plan = planSurfaceDrains([ground], { settings });
    expect(plan.proposed).toHaveLength(1);
    expect(plan.proposed[0]!.properties).toMatchObject({ terminationKind: 'floor-gully', inletElevationMm: 50, terminalTrap: 'none' });
    expect(plan.perUnit[0]).toMatchObject({ status: 'gravity' });
  });

  it('an upright air handler: to the floor gully in its room, its trap deep by its fan\'s 400 Pa', () => {
    const room: Room = { id: 'plant', name: 'Plant', vertices: square(0, 0, 6000, 5000) } as Room;
    const ahu = placed('ahu-1', 'split-ahu-40rum07', { x: 2000, y: 2000 }, { roomId: 'plant' });
    const port = surfaceDrainPort(ahu)!;
    expect(port.externalStaticPressurePa).toBe(400);
    // (Its drain on its left side, low: the gully 1 m out from it.)
    const floor = gully('fg-1', 'floor-gully', { x: port.point.x - 1000, y: port.point.y }, 50);
    const result = generateCondensateNetwork([ahu, floor], { settings, rooms: [room] });
    expect(result.perUnit.find((entry) => entry.unitId === 'ahu-1')).toMatchObject({ status: 'gravity', gullyId: 'fg-1' });
    const trap = result.elementsToAdd.filter(isCondensatePipe).flatMap((pipe) => readCondensatePipeSpec(pipe).fittings).find((fitting) => fitting.kind === 'p-trap')!;
    expect(Number(trap.note)).toBe(Math.ceil(400 * 0.102 + settings.trapSealMarginMm));
  });

  it('too far for its fall: why, in words', () => {
    const room: Room = { id: 'plant', name: 'Plant', vertices: square(0, 0, 40000, 5000) } as Room;
    const ahu = placed('ahu-1', 'split-ahu-40rum07', { x: 2000, y: 2000 }, { roomId: 'plant' });
    const far = gully('fg-1', 'floor-gully', { x: 30000, y: 2000 }, 50);
    const plan = planSurfaceDrains([ahu, far], { settings, rooms: [room] });
    expect(plan.perUnit[0]).toMatchObject({ status: 'infeasible' });
    expect(plan.perUnit[0]!.reason).toMatch(/Not enough fall/);
  });

  it('a hung air handler drains through the void network, an upright one never does', () => {
    const upright = placed('ahu-1', 'split-ahu-40rum07', { x: 2000, y: 2000 });
    const hung = { ...placed('ahu-2', 'split-ahu-40rum07', { x: 6000, y: 2000 }), width: 1424, height: 1254, elevation: 2246,
      properties: { ...upright.properties, splitArrangement: 'horizontal' } } as HvacElement;
    expect(surfaceDrainPort(upright)).not.toBeNull();
    expect(surfaceDrainPort(hung)).toBeNull();
  });
});
