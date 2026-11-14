// Step 3 of the 13 November re-audit: units whose connections differ in height by less than two hard elbows (an FDT28
// at 2609, an FDU224 at 2614, an FDUM140 at 2545, as in the user's building). With soft copper branches the pair goes low
// on two levels: a soft branch takes any step in two formed bends, only the FDU224's 19.05 gas is hard. With soft copper
// off it goes high, and says which step was too small for two elbows.
import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../types';

import { planAutoRouteNetwork } from './autoRouteNetwork';
import { hasNewNetworkPipeClash } from './networkPipeClearance';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { DEFAULT_PIPE_ROUTING_SETTINGS, resolvePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import { resolveRefrigerantPipeSpec } from './refrigerantPipePairModel';
import { isKitToIndoorUnit, isSoftCopper } from './softCopper';

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

let serial = 0;
function place(definitionId: string, centre: Point2D): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.name, supplyZoneRatio: def.supplyZoneRatio ?? 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}) },
  } as HvacElement;
}
const pipesOf = (elements: readonly HvacElement[]) => elements.filter((element) => element.type === 'refrigerant-pipe');
const planOf = (element: HvacElement) => element.properties.networkLevelPlan as { gasElevationMm: number; liquidElevationMm: number; arrangement: string };

function mixedScene(): HvacElement[] {
  return [place('vrf-fdc280kxze1', { x: -3000, y: 4000 }), place('vrf-fdt28kxze1', { x: 2000, y: 1500 }),
    place('vrf-fdu224kxze1', { x: 9000, y: 1500 }), place('vrf-fdum140kxe6f', { x: 3000, y: 8500 })];
}

describe('levels only soft copper reaches', () => {
  it('mixed units: the pair low on two levels, every branch soft but the FDU224\'s 19.05 gas, all connected, no clash', async () => {
    const scene = mixedScene();
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const pipes = pipesOf(result.elementsToAdd);
    const levels = [...new Set(pipes.map((pipe) => `${Math.round(planOf(pipe).gasElevationMm)}/${Math.round(planOf(pipe).liquidElevationMm)}`))];
    expect(levels, result.issues.join(' | ')).toHaveLength(1);
    const plan = planOf(pipes[0]!);
    // Two levels, low: the drains pass over (at least 150 mm under the 2900 soffit for the pair's top).
    expect(Math.abs(plan.gasElevationMm - plan.liquidElevationMm)).toBeGreaterThan(10);
    expect(Math.max(plan.gasElevationMm, plan.liquidElevationMm) + 40).toBeLessThanOrEqual(2750);
    const outdoor = new Set([scene[0]!.id]);
    const branches = pipes.filter((pipe) => isKitToIndoorUnit(pipe.properties, outdoor));
    expect(branches).toHaveLength(6);
    for (const branch of branches) {
      const spec = resolveRefrigerantPipeSpec(branch.properties);
      expect(isSoftCopper(branch), `${branch.id} ${spec.lineKind} ${spec.pipeDiameterMm}`).toBe(spec.pipeDiameterMm <= 15.9);
    }
    // The hard gas branch (19.05) steps into its unit plumb, with two elbows; the soft ones with formed offsets.
    const hardGas = branches.find((branch) => !isSoftCopper(branch))!;
    const nodes = normalizePipeRouteNodes3d(hardGas.properties.routeNodes3d);
    expect(nodes.some((node, index) => index > 0 && Math.hypot(node.x - nodes[index - 1]!.x, node.y - nodes[index - 1]!.y) < 0.5
      && Math.abs(node.z - nodes[index - 1]!.z) > 1)).toBe(true);
    expect(hasNewNetworkPipeClash(scene, result.elementsToAdd)).toBe(false);
    expect(result.issues.join(' ')).not.toMatch(/one level high/);
  }, 400_000);

  it('soft copper off: the pair high, and the message names the step too small for two elbows', async () => {
    const settings = resolvePipeRoutingSettings({ softCopperBranches: false });
    setActivePipeRoutingSettings(settings);
    const scene = mixedScene();
    const result = await planAutoRouteNetwork(scene, { settings, objective: 'balanced' });
    const pipes = pipesOf(result.elementsToAdd);
    expect(pipes.length).toBeGreaterThan(0);
    const plan = planOf(pipes[0]!);
    expect(Math.abs(plan.gasElevationMm - plan.liquidElevationMm)).toBeLessThan(0.5);
    expect(result.issues.join(' ')).toMatch(/would step \d+ mm into its connection, less than its two elbows take/);
  }, 400_000);
});
