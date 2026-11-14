// Step 4 of the 13 November re-audit: the check of the straight between two branch kits reads the project's figure
// (Route defaults: the 300 mm Auto route keeps), as the check of the straight from a kit to an elbow already did, until
// the maker's figure is loaded. Before, the placeholder 500 mm put an error on every Auto-routed network with two kits
// in a row. A maker's verified figure is still asked.
import { beforeEach, describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../types';
import { PROJECT_FALLBACK_RULE_PROFILE } from '../../../vrf/rules';
import { validateHvacElementsAsVrf } from '../hooks/useVrfLiveValidation';

import { planAutoRouteNetwork } from './autoRouteNetwork';
import { DEFAULT_PIPE_ROUTING_SETTINGS, setActivePipeRoutingSettings } from './pipeRoutingSettings';

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

function cassette(id: string, x: number, y: number): HvacElement {
  return { id, type: 'ceiling-cassette-ac', category: 'indoor-unit', label: id, position: { x, y }, rotation: 0, width: 600, depth: 600, height: 250,
    elevation: 2400, mountType: 'ceiling', supplyZoneRatio: 0, properties: { capacityKw: 2.8, dischargeWays: 4 } };
}
const outdoor = (): HvacElement => ({ id: 'odu', type: 'outdoor-unit', category: 'outdoor-unit', label: 'ODU', position: { x: -3000, y: 4000 }, rotation: 0,
  width: 900, depth: 450, height: 1200, elevation: 0, mountType: 'floor', supplyZoneRatio: 0, properties: {} });

describe('the straight between two branch kits', () => {
  it('an Auto-routed network with two kits in a row: no joint-spacing error at the project\'s figure; the maker\'s is still asked', async () => {
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000), cassette('c3', 2000, 7000)];
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const drawn = [...scene, ...result.elementsToAdd];
    const spacing = (profile = PROJECT_FALLBACK_RULE_PROFILE) => validateHvacElementsAsVrf(drawn, profile, DEFAULT_PIPE_ROUTING_SETTINGS)
      .issues.filter((issue) => issue.code === 'JOINT_SPACING');
    expect(spacing()).toEqual([]);
    // A maker's verified 1000 mm between kits is the maker's: asked as it says.
    const maker = { ...PROJECT_FALLBACK_RULE_PROFILE, installation: { ...PROJECT_FALLBACK_RULE_PROFILE.installation,
      minimumJointSpacingMm: { value: 1000, source: 'manufacturer-family', verified: true, note: 'test' } } } as typeof PROJECT_FALLBACK_RULE_PROFILE;
    expect(spacing(maker).length).toBeGreaterThan(0);
  }, 300_000);
});
