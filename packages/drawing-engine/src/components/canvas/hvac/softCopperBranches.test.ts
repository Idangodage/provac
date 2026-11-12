// Part B (12 November 2026): Auto route runs the line from each branch kit to its indoor unit in soft copper (formed
// bends, an offset where the level changes, no elbow at the unit); the mains stay hard.
import { beforeEach, describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../types';

import { planAutoRouteNetwork } from './autoRouteNetwork';
import { hasNewNetworkPipeClash } from './networkPipeClearance';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { DEFAULT_PIPE_ROUTING_SETTINGS, resolvePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import { isKitToIndoorUnit } from './softCopper';

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

function cassette(id: string, x: number, y: number): HvacElement {
  return {
    id, type: 'ceiling-cassette-ac', category: 'indoor-unit', label: id, position: { x, y }, rotation: 0, width: 600, depth: 600, height: 250,
    elevation: 2400, mountType: 'ceiling', supplyZoneRatio: 0, properties: { capacityKw: 2.8, dischargeWays: 4 },
  };
}
function outdoor(): HvacElement {
  return {
    id: 'odu', type: 'outdoor-unit', category: 'outdoor-unit', label: 'ODU', position: { x: -3000, y: 4000 }, rotation: 0, width: 900, depth: 450, height: 1200,
    elevation: 0, mountType: 'floor', supplyZoneRatio: 0, properties: {},
  };
}
const pipesOf = (elements: HvacElement[]) => elements.filter((element) => element.type === 'refrigerant-pipe');
/** Plumb steps (two elbows): consecutive nodes at one plan point, different levels. */
const plumbSteps = (element: HvacElement) => {
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  return nodes.slice(1).filter((node, index) => Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y) < 0.5 && Math.abs(node.z - nodes[index]!.z) > 1).length;
};
/** Sloped legs: a formed offset's. */
const slopedLegs = (element: HvacElement) => {
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  return nodes.slice(1).filter((node, index) => Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y) > 1 && Math.abs(node.z - nodes[index]!.z) > 1).length;
};

describe('soft copper branches', () => {
  it('the line from each kit to its unit is soft copper, its level change a formed offset; the mains are hard', async () => {
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000), cassette('c3', 2000, 7000)];
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const pipes = pipesOf(result.elementsToAdd);
    const branches = pipes.filter((pipe) => isKitToIndoorUnit(pipe.properties, new Set(['odu'])) && Number(pipe.properties.pipeDiameterMm) <= 15.9);
    const mains = pipes.filter((pipe) => !isKitToIndoorUnit(pipe.properties, new Set(['odu'])));
    expect(branches.length).toBeGreaterThanOrEqual(4);
    expect(mains.length).toBeGreaterThan(0);
    for (const branch of branches) {
      expect(branch.properties).toMatchObject({ softCopper: true, fieldBendConstruction: 'formed-tube' });
      expect((branch.properties.segmentMaterials as string[]).every((material) => material === 'flexible')).toBe(true);
      expect(plumbSteps(branch)).toBe(0);
    }
    // Some branch changes level at its unit: there, two formed bends and a sloped leg.
    expect(branches.some((branch) => slopedLegs(branch) > 0)).toBe(true);
    for (const main of mains) expect(main.properties.softCopper).toBeUndefined();
    expect(hasNewNetworkPipeClash(scene, result.elementsToAdd)).toBe(false);
  }, 180_000);

  it('switched off: every line hard, level changes plumb steps, as before', async () => {
    const settings = resolvePipeRoutingSettings({ softCopperBranches: false });
    setActivePipeRoutingSettings(settings);
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000)];
    const result = await planAutoRouteNetwork(scene, { settings, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const pipes = pipesOf(result.elementsToAdd);
    expect(pipes.every((pipe) => pipe.properties.softCopper === undefined && pipe.properties.fieldBendConstruction !== 'formed-tube')).toBe(true);
    expect(pipes.every((pipe) => slopedLegs(pipe) === 0)).toBe(true);
  }, 180_000);
});
