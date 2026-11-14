// Route defaults "Option 1" (14 November 2026): gas and liquid side by side on one level, low in the void. At each
// branch the kit of the line further from the unit faces its own outer side and that branch rises right after the
// kit's straight, over both mains, to the unit's connection level; the nearer line runs level and rises into its unit.
// Nothing dips, no line comes down again. Where the units' connections stand too low for that, two levels low instead.
import { beforeEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../store';
import type { HvacElement } from '../../../types';

import { drawSyntheticBuilding } from './__fixtures__/autoRouteCorpus';
import { planAutoRouteNetwork } from './autoRouteNetwork';
import { hasNewNetworkPipeClash } from './networkPipeClearance';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { DEFAULT_PIPE_ROUTING_SETTINGS, resolvePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import { isKitToIndoorUnit } from './softCopper';

const settings = resolvePipeRoutingSettings({ pairArrangement: 'one-level-low' });
beforeEach(() => setActivePipeRoutingSettings(settings));

const pipesOf = (elements: readonly HvacElement[]) => elements.filter((element) => element.type === 'refrigerant-pipe');
const plan = (element: HvacElement) => (element.properties.networkLevelPlan ?? {}) as Record<string, unknown>;
const heights = (element: HvacElement) => normalizePipeRouteNodes3d(element.properties.routeNodes3d).map((node) => node.z);

describe('one level, low in the void (Option 1)', () => {
  it('cassettes: one low level, the far branch lifted over the mains after its kit, nothing dips, no line comes down', async () => {
    drawSyntheticBuilding({ ducted: 0, terminals: 0, cassettes: 4 });
    setActivePipeRoutingSettings(settings);
    const scene = useSmartDrawingStore.getState().hvacElements;
    const result = await planAutoRouteNetwork(scene, { settings, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const pipes = pipesOf(result.elementsToAdd);
    const levels = new Set(pipes.map((pipe) => `${plan(pipe).gasElevationMm}/${plan(pipe).liquidElevationMm}`));
    expect(levels.size).toBe(1);
    const level = Number(plan(pipes[0]!).gasElevationMm);
    expect(plan(pipes[0]!).liquidElevationMm, result.issues.join(' | ')).toBe(level);
    expect(pipes.every((pipe) => plan(pipe).lifts === true)).toBe(true);
    // Low: just above the ceiling (2400) with its clear space, well under the units' connections.
    expect(level).toBeLessThan(2500);
    // Nothing dips: no line below the level (but the riser from the outdoor unit on the ground).
    const outdoor = new Set(scene.filter((element) => element.type === 'outdoor-unit').map((element) => element.id));
    const fromOutdoor = (pipe: HvacElement) => [pipe.properties.startConnection, pipe.properties.endConnection]
      .some((end) => outdoor.has(String((end as { sourceElementId?: unknown } | undefined)?.sourceElementId ?? '')));
    for (const pipe of pipes.filter((candidate) => !fromOutdoor(candidate))) expect(Math.min(...heights(pipe)), pipe.id).toBeGreaterThanOrEqual(level - 1);
    const branches = pipes.filter((pipe) => isKitToIndoorUnit(pipe.properties, outdoor));
    expect(branches.length).toBeGreaterThanOrEqual(6);
    // From its kit to its unit no branch comes down; each unit has one branch lifted at its kit (on its unit's level).
    for (const branch of branches) {
      const z = heights(branch);
      const fromKit = (branch.properties.endConnection as { connectionKind?: string } | undefined)?.connectionKind === 'unit-port' ? z : [...z].reverse();
      for (let index = 1; index < fromKit.length; index += 1) expect(fromKit[index]!, branch.id).toBeGreaterThanOrEqual(fromKit[index - 1]! - 0.5);
    }
    const lifted = branches.filter((branch) => typeof branch.properties.branchLevelMm === 'number');
    expect(lifted.length).toBeGreaterThan(0);
    expect(result.issues.some((issue) => issue.includes('on one level low in the void the pair could not'))).toBe(false);
    expect(hasNewNetworkPipeClash(scene, result.elementsToAdd)).toBe(false);
  }, 300_000);

  it('a ducted unit whose connections stand too low for the lift: two levels low instead, and it says why', async () => {
    drawSyntheticBuilding({ ducted: 1, terminals: 2, cassettes: 2 });
    setActivePipeRoutingSettings(settings);
    const scene = useSmartDrawingStore.getState().hvacElements;
    const result = await planAutoRouteNetwork(scene, { settings, objective: 'balanced' });
    const pipes = pipesOf(result.elementsToAdd);
    expect(pipes.length).toBeGreaterThan(0);
    expect(pipes.some((pipe) => plan(pipe).lifts === true)).toBe(false);
    expect(result.issues.some((issue) => /on one level low in the void the pair could not reach every unit \(.*connection would stand .* mm over the pair/.test(issue)),
      result.issues.join(' | ')).toBe(true);
  }, 300_000);

  it('the default stays two levels low', () => {
    expect(DEFAULT_PIPE_ROUTING_SETTINGS.pairArrangement).toBe('two-levels');
    expect(resolvePipeRoutingSettings({ pairArrangement: 'one-level-low' }).pairArrangement).toBe('one-level-low');
  });
});
