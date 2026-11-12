import { beforeEach, describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';
import { findNewNetworkPipeClashes } from '../networkPipeClearance';
import { buildNetworkLevelRoute } from '../networkPipeLevels';
import { normalizePipeRouteNodes3d } from '../pipeRoute3d';
import { DEFAULT_PIPE_ROUTING_SETTINGS, getActivePipeRoutingSettings, setActivePipeRoutingSettings } from '../pipeRoutingSettings';

import type { RefrigerantHopProposal } from './condensateNetworkPlanner';
import { resolveCondensateSettings } from './condensateSettings';
import { buildRefrigerantHopUpdates } from './refrigerantHopProposal';

function pipe(id: string, points: Point2D[], z: number): HvacElement {
  return { id, type: 'refrigerant-pipe', position: points[0]!, rotation: 0,
    width: 4000, depth: 4000, height: 40, elevation: z - 20, mountType: 'ceiling',
    label: id, supplyZoneRatio: 0.5,
    properties: { routePoints: points, routeNodes3d: points.map((point) => ({ ...point, z })),
      pipeDiameterMm: 9.52, insulationThicknessMm: 9, lineKind: 'liquid',
      fieldBendConstruction: 'formed-tube' },
  };
}

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

describe('coordinated refrigerant hops', () => {
  it('uses the document port-stub setting and restores the previous geometry context', () => {
    const run = pipe('liquid', [{ x: 0, y: 0 }, { x: 4000, y: 0 }], 2500);
    run.properties.startConnection = { connectionKind: 'unit-port', sourceElementId: 'unit',
      portPoint: { x: 0, y: 0 }, direction: { x: 1, y: 0 }, elevationMm: 2500 };
    const proposal: RefrigerantHopProposal = { key: 'hop', refrigerantElementId: run.id, point: { x: 800, y: 0 },
      networkId: 'drain', condensateZ: 2500, requiredCentrelineZ: 2800, halfWindowMm: 50, withinSoffit: true };
    const normal = buildRefrigerantHopUpdates([run], [proposal], resolveCondensateSettings({}),
      { ...DEFAULT_PIPE_ROUTING_SETTINGS, ceilingLimitMm: 3400 });
    expect(normal.rejected).toEqual([]);
    expect(normal.updates).toHaveLength(1);
    const reserved = buildRefrigerantHopUpdates([run], [proposal], resolveCondensateSettings({}),
      { ...DEFAULT_PIPE_ROUTING_SETTINGS, ceilingLimitMm: 3400, minimumPortStubMm: 1200 });
    expect(reserved.updates).toEqual([]);
    expect(reserved.rejected[0]?.reason).toMatch(/port stub/);
    expect(getActivePipeRoutingSettings()).toEqual(DEFAULT_PIPE_ROUTING_SETTINGS);
  });

  it('a pair laid on two levels: each line rises from its own level by what it needs, not the upper line by the lower one\'s rise', () => {
    // Gas at 2468 and liquid at 2567, side by side 90 mm apart, a drain across both: each must be at about 2778 to pass
    // over it. The gas's rise (310) on the liquid would put it at 2877, into the 2900 soffit.
    const scene = [pipe('gas', [{ x: -2000, y: 0 }, { x: 2000, y: 0 }], 2468), pipe('liquid', [{ x: -2000, y: 90 }, { x: 2000, y: 90 }], 2567)];
    const proposals: RefrigerantHopProposal[] = [
      { key: 'gas-hop', refrigerantElementId: 'gas', point: { x: 0, y: 0 }, networkId: 'drain', condensateZ: 2700, requiredCentrelineZ: 2778, halfWindowMm: 50, withinSoffit: true },
      { key: 'liquid-hop', refrigerantElementId: 'liquid', point: { x: 0, y: 90 }, networkId: 'drain', condensateZ: 2700, requiredCentrelineZ: 2778, halfWindowMm: 50, withinSoffit: true },
    ];
    const result = buildRefrigerantHopUpdates(scene, proposals, resolveCondensateSettings({}), { ceilingLimitMm: 2900 });
    expect(result.rejected).toEqual([]);
    expect(result.updates).toHaveLength(2);
    const top = (id: string) => Math.max(...(result.updates.find((entry) => entry.id === id)!.updates.properties!.routeNodes3d as Array<{ z: number }>).map((node) => node.z));
    expect(top('gas')).toBeCloseTo(2778, 6);
    expect(top('liquid')).toBeCloseTo(2778, 6);
    const rises = Object.fromEntries(result.updates.map((entry) => [entry.id, (entry.updates.properties!.condensateHops as Array<{ riseMm: number }>)[0]!.riseMm]));
    expect(rises).toEqual({ gas: 310, liquid: 211 });
    // Two lines at ONE level still rise by the same (the larger of what each needs).
    const flat = [pipe('gas', [{ x: -2000, y: 0 }, { x: 2000, y: 0 }], 2500), pipe('liquid', [{ x: -2000, y: 90 }, { x: 2000, y: 90 }], 2500)];
    const together = buildRefrigerantHopUpdates(flat, [{ ...proposals[0]!, requiredCentrelineZ: 2780 }, { ...proposals[1]!, requiredCentrelineZ: 2775 }], resolveCondensateSettings({}), { ceilingLimitMm: 2900 });
    expect(together.rejected).toEqual([]);
    expect(together.updates.map((entry) => (entry.updates.properties!.condensateHops as Array<{ riseMm: number }>)[0]!.riseMm)).toEqual([280, 280]);
  });

  it('a branch to an indoor unit crossing over a drain rises once after its kit and keeps that level to its unit; a main still hops', () => {
    // A gas branch on a main at 2468 to a unit whose connection is at 2609, a drain across it needing 2780. A hop would
    // come down to 2468 again and rise to the unit: a low point in the gas between, and its oil.
    const settings = { ...DEFAULT_PIPE_ROUTING_SETTINGS, ceilingLimitMm: 2900 };
    const kitEnd = (x: number, y: number, role: string) => ({ connectionKind: 'field-pipe' as const, terminalRole: role, sourceElementId: `kit-${x}`,
      portPoint: { x, y }, direction: { x: 1, y: 0 }, elevationMm: 2468 });
    const line = (id: string, y: number, start: Record<string, unknown>, end: Record<string, unknown>): HvacElement => {
      const routePoints = [{ x: 0, y }, { x: 4000, y }];
      const nodes = buildNetworkLevelRoute(routePoints, 2468, { start: start as never, end: end as never, radiusMm: 33.34, settings, risersAtUnits: true }).nodes;
      return { id, type: 'refrigerant-pipe', position: { x: 0, y }, rotation: 0, width: 4000, depth: 70, height: 220, elevation: 2430, mountType: 'ceiling',
        label: id, supplyZoneRatio: 0.5, properties: { lineKind: 'gas', pipeDiameterMm: 15.88, insulationThicknessMm: 25.4, routePoints, routeNodes3d: nodes,
          startConnection: start, endConnection: end } };
    };
    const unitEnd = { connectionKind: 'unit-port', sourceElementId: 'unit', portPoint: { x: 4000, y: 0 }, direction: { x: -1, y: 0 }, elevationMm: 2609 };
    const branch = line('branch', 0, kitEnd(0, 0, 'branch-outlet'), unitEnd);
    const main = line('main', 1500, kitEnd(0, 1500, 'run-outlet'), { ...kitEnd(4000, 1500, 'inlet'), direction: { x: -1, y: 0 } });
    const outdoorUnit = { id: 'odu', type: 'outdoor-unit', position: { x: -3000, y: 0 }, rotation: 0, width: 900, depth: 450, height: 1200, elevation: 0,
      mountType: 'floor', label: 'ODU', supplyZoneRatio: 0, properties: {} } as HvacElement;
    const crossing = (id: string, y: number): RefrigerantHopProposal => ({ key: `${id}-hop`, refrigerantElementId: id, point: { x: 2000, y }, networkId: 'drain',
      condensateZ: 2700, requiredCentrelineZ: 2780, halfWindowMm: 50, withinSoffit: true });
    const result = buildRefrigerantHopUpdates([outdoorUnit, branch, main], [crossing('branch', 0), crossing('main', 1500)], resolveCondensateSettings({}), settings);
    expect(result.rejected).toEqual([]);
    const nodesOf = (id: string) => normalizePipeRouteNodes3d(result.updates.find((entry) => entry.id === id)!.updates.properties!.routeNodes3d);
    const raised = nodesOf('branch');
    expect(raised[0]!.z).toBeCloseTo(2468, 6);
    expect(Math.max(...raised.map((node) => node.z))).toBeCloseTo(2780, 6);
    expect(raised.at(-1)!.z).toBeCloseTo(2609, 6);
    // Up once after the kit's straight, down once into the unit: never back to the main's level.
    const top = raised.findIndex((node) => Math.abs(node.z - 2780) < 0.5);
    expect(Math.hypot(raised[top]!.x - raised[0]!.x, raised[top]!.y - raised[0]!.y)).toBeGreaterThanOrEqual(settings.defaultBranchKitClearanceMm);
    expect(raised.slice(top).every((node) => node.z >= 2609 - 0.5)).toBe(true);
    expect(result.updates.find((entry) => entry.id === 'branch')!.updates.properties!.branchLevelMm).toBeCloseTo(2780, 6);
    // The line between two kits hops: up over the drain and back to its level.
    const hopped = nodesOf('main');
    expect(Math.max(...hopped.map((node) => node.z))).toBeCloseTo(2780, 6);
    expect(hopped.at(-1)!.z).toBeCloseTo(2468, 6);
    expect(result.updates.find((entry) => entry.id === 'main')!.updates.properties!.branchLevelMm).toBeUndefined();
  });

  it('rejects a new crossing between group members whose raised spans differ', () => {
    const scene = [pipe('a', [{ x: -2000, y: 0 }, { x: 2000, y: 0 }], 2500),
      pipe('b', [{ x: 0, y: -2000 }, { x: 0, y: 2000 }], 2700)];
    expect(findNewNetworkPipeClashes([], scene)).toEqual([]);
    const proposals: RefrigerantHopProposal[] = [
      { key: 'a-hop', refrigerantElementId: 'a', point: { x: 0, y: 0 }, networkId: 'drain-a',
        condensateZ: 2600, requiredCentrelineZ: 2700, halfWindowMm: 50, withinSoffit: true },
      { key: 'b-hop', refrigerantElementId: 'b', point: { x: 0, y: 300 }, networkId: 'drain-b',
        condensateZ: 2800, requiredCentrelineZ: 2900, halfWindowMm: 50, withinSoffit: true },
    ];
    const result = buildRefrigerantHopUpdates(scene, proposals, resolveCondensateSettings({}), { ceilingLimitMm: 3400 });
    expect(result.updates).toEqual([]);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected.every((entry) => entry.reason.includes('clash'))).toBe(true);
  });
});
