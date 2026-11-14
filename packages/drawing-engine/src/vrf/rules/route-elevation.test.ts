import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../types';
import { buildVrfDocumentFromHvacElements } from '../domain/hvac-element-adapter';

import { buildVrfValidationSnapshot } from './document-validation-adapter';
import { analyzeRouteElevation } from './route-elevation';
import { PROJECT_FALLBACK_RULE_PROFILE } from './rule-profile';
import { validateVrfNetwork, type ValidationRunInput } from './validation-engine';

const points = (...heights: number[]) => heights.map((z, index) => ({ x: index * 100, y: 0, z }));
const run = (heights: number[], properties: Partial<ValidationRunInput> = {}): ValidationRunInput => ({
  id: 'gas',
  systemType: 'refrigerant-gas',
  lineKind: 'gas',
  pipeKind: 'copper',
  diameterMm: 15.88,
  insulationSpecified: true,
  nodePositions: points(...heights),
  ...properties,
});
const report = (input: ValidationRunInput) => validateVrfNetwork(
  { ports: [], runs: [input], branches: [], pairs: [] }, PROJECT_FALLBACK_RULE_PROFILE,
);

describe('route elevation screening', () => {
  it('accepts level runs and monotonic terminal rises or drops', () => {
    for (const route of [points(2200, 2200, 2200), points(2200, 2200, 2600, 2600)]) {
      for (const ordered of [route, [...route].reverse()]) {
        expect(analyzeRouteElevation(ordered)).toMatchObject({
          elevationReversals: 0, excessVerticalTravelMm: 0, lowPockets: [],
        });
      }
    }
  });

  it('detects a flat-bottom low pocket and measures its shallower retaining side', () => {
    const analysis = analyzeRouteElevation(points(2600, 2300, 2300, 2500));
    expect(analysis).toMatchObject({
      elevationReversals: 1,
      totalVerticalTravelMm: 500,
      excessVerticalTravelMm: 400,
      lowPockets: [{ startIndex: 1, endIndex: 2, bottomElevationMm: 2300, depthMm: 200 }],
    });
  });

  it('distinguishes an overhead crest from a low pocket in either drawing direction', () => {
    const route = points(2300, 2600, 2600, 2300);
    for (const ordered of [route, [...route].reverse()]) {
      expect(analyzeRouteElevation(ordered)).toMatchObject({
        elevationReversals: 1, excessVerticalTravelMm: 600, lowPockets: [],
      });
    }
  });

  it('counts repeated reversals without losing finely sampled slopes', () => {
    const route = [...Array.from({ length: 401 }, (_, index) => index / 2), 200,
      ...Array.from({ length: 401 }, (_, index) => 200 - index / 2)];
    expect(analyzeRouteElevation(points(...route))).toMatchObject({
      elevationReversals: 1, excessVerticalTravelMm: 400,
    });
    expect(analyzeRouteElevation(points(200, 0, 100, 0, 200))).toMatchObject({
      elevationReversals: 3, excessVerticalTravelMm: 600,
      lowPockets: [{ depthMm: 100 }, { depthMm: 100 }],
    });
  });

  it('filters sub-millimetre model noise and does not mutate authored points', () => {
    const route = points(2400, 2400.2, 2399.8, 2400.1, 2400);
    const original = structuredClone(route);
    expect(analyzeRouteElevation(route)).toMatchObject({
      elevationReversals: 0, excessVerticalTravelMm: 0, lowPockets: [],
    });
    expect(route).toEqual(original);
  });

  it('reports geometric pockets for review without asserting an invalid trap or blocking commits', () => {
    const result = report(run([2600, 2300, 2300, 2600], { hasSagPocket: false }));
    const issue = result.issues.find((candidate) => candidate.code === 'ELEVATION_LOW_POCKET');
    expect(issue?.level).toBe('warning');
    expect(issue?.fix).toBeUndefined();
    expect(result.issues.some((candidate) => candidate.code === 'NO_SAG_TRAP')).toBe(false);
    expect(result.commitBlocked).toBe(false);
    expect(report(run([2300, 2600, 2600, 2300])).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'ELEVATION_REVERSAL', level: 'advisory' }),
    ]));
  });

  it("a liquid line's up and down is said, never as an oil pocket, with its system re-routed as the fix", () => {
    const issues = report(run([2815, 2690, 2690, 2815], { id: 'liquid', systemType: 'refrigerant-liquid', lineKind: 'liquid', diameterMm: 9.52 })).issues;
    expect(issues.some((issue) => issue.code === 'ELEVATION_LOW_POCKET')).toBe(false);
    expect(issues.find((issue) => issue.code === 'ELEVATION_REVERSAL')).toMatchObject({
      level: 'advisory', entityId: 'liquid', fix: { kind: 'reroute-refrigerant' },
      message: expect.stringMatching(/liquid line goes up and down 1 time/),
    });
    // Level all along: nothing.
    expect(report(run([2690, 2690, 2690], { id: 'liquid', systemType: 'refrigerant-liquid', lineKind: 'liquid', diameterMm: 9.52 })).issues
      .some((issue) => issue.code.startsWith('ELEVATION_'))).toBe(false);
  });

  it('a line raised over a drain it was hopped for: said as information, not a fault; a low point is still a pocket', () => {
    // A gas branch from its kit at 2468 over a drain at 2777 into its unit at 2609: one rise, one fall.
    const element: HvacElement = {
      id: 'branch', type: 'refrigerant-pipe', category: 'accessory', subtype: 'gas', modelLabel: 'Gas', position: { x: 0, y: 0 }, rotation: 0,
      width: 300, depth: 40, height: 40, elevation: 2440, mountType: 'ceiling', label: 'Gas', supplyZoneRatio: 0,
      properties: { routePoints: [{ x: 0, y: 0 }, { x: 300, y: 0 }], lineKind: 'gas', pipeDiameterMm: 15.88,
        routeNodes3d: points(2468, 2777, 2777, 2609), condensateHops: [{ key: 'hop', networkId: 'drain', riseMm: 309 }] },
    };
    const raised = buildVrfValidationSnapshot(buildVrfDocumentFromHvacElements([element]));
    expect(raised.runs[0]?.drainCrossingCount).toBe(1);
    const issues = validateVrfNetwork(raised, PROJECT_FALLBACK_RULE_PROFILE).issues;
    expect(issues.some((issue) => issue.code === 'ELEVATION_REVERSAL')).toBe(false);
    expect(issues.find((issue) => issue.code === 'DRAIN_CROSSING')).toMatchObject({ level: 'information', message: expect.stringMatching(/over a drain/) });
    // More ups and downs than crossings: the run check as before.
    expect(report(run([2567, 2773, 2700, 2773, 2567], { id: 'liquid', systemType: 'refrigerant-liquid', lineKind: 'liquid', diameterMm: 9.52, drainCrossingCount: 1 }))
      .issues.some((issue) => issue.code === 'ELEVATION_REVERSAL')).toBe(true);
    // A hop that leaves a low point in the gas: still a pocket.
    expect(report(run([2468, 2777, 2468, 2609], { drainCrossingCount: 1 })).issues.some((issue) => issue.code === 'ELEVATION_LOW_POCKET')).toBe(true);
  });

  it('a branch laid on a level of its own over its unit\'s ducts: said as information, not a fault; below its ends it is not one', () => {
    // The user's FDU224: its gas from the unit at 2614 up over its ducts at 2840, down to the main at 2460.
    const element = (level: number, z: number[]): HvacElement => ({
      id: 'branch', type: 'refrigerant-pipe', category: 'accessory', subtype: 'gas', modelLabel: 'Gas', position: { x: 0, y: 0 }, rotation: 0,
      width: 300, depth: 40, height: 40, elevation: 2440, mountType: 'ceiling', label: 'Gas', supplyZoneRatio: 0,
      properties: { routePoints: [{ x: 0, y: 0 }, { x: 300, y: 0 }], lineKind: 'gas', pipeDiameterMm: 19.05, branchLevelMm: level,
        routeNodes3d: points(...z) },
    });
    const raised = buildVrfValidationSnapshot(buildVrfDocumentFromHvacElements([element(2840, [2614, 2840, 2840, 2460])]));
    expect(raised.runs[0]?.ownLevelRiseCount).toBe(1);
    const issues = validateVrfNetwork(raised, PROJECT_FALLBACK_RULE_PROFILE).issues;
    expect(issues.some((issue) => issue.code === 'ELEVATION_REVERSAL')).toBe(false);
    expect(issues.find((issue) => issue.code === 'OWN_LEVEL_BRANCH')).toMatchObject({ level: 'information', message: expect.stringMatching(/level of its own/) });
    // A level the line dips to is no rise over anything: its ends' up and down as before.
    const dipped = buildVrfValidationSnapshot(buildVrfDocumentFromHvacElements([element(2300, [2614, 2300, 2300, 2460])]));
    expect(dipped.runs[0]?.ownLevelRiseCount).toBeUndefined();
    expect(validateVrfNetwork(dipped, PROJECT_FALLBACK_RULE_PROFILE).issues.some((issue) => issue.code === 'OWN_LEVEL_BRANCH')).toBe(false);
    // More ups and downs than the one rise: the run check as before.
    expect(report(run([2646, 2840, 2700, 2840, 2555], { id: 'liquid', systemType: 'refrigerant-liquid', lineKind: 'liquid', diameterMm: 9.52, ownLevelRiseCount: 1 }))
      .issues.some((issue) => issue.code === 'ELEVATION_REVERSAL')).toBe(true);
  });

  it('keeps an explicit engineering sag flag distinct from geometric screening and excludes drains', () => {
    expect(report(run([2600, 2300, 2600], { hasSagPocket: true })).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'NO_SAG_TRAP', level: 'error' }),
    ]));
    expect(report(run([2600, 2300, 2600], { lineKind: 'drain' })).issues
      .some((issue) => issue.code.startsWith('ELEVATION_'))).toBe(false);
  });

  it('surfaces legacy display bypasses, but ignores stale bypasses after a canonical 3D route exists', () => {
    const element: HvacElement = {
      id: 'legacy', type: 'refrigerant-pipe', category: 'accessory', subtype: 'gas',
      modelLabel: 'Gas', position: { x: 0, y: 0 }, rotation: 0, width: 1000,
      depth: 40, height: 40, elevation: 2600, mountType: 'ceiling', label: 'Gas', supplyZoneRatio: 0,
      properties: {
        routePoints: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], lineKind: 'gas', pipeDiameterMm: 15.88,
        bypasses: [{
          id: 'offset', baseElevationMm: 2600, bypassElevationMm: 2800,
          enterPoint: { x: 200, y: 0 }, exitPoint: { x: 800, y: 0 }, obstaclePoint: { x: 500, y: 0 },
        }],
      },
    };
    const legacy = buildVrfValidationSnapshot(buildVrfDocumentFromHvacElements([element]));
    expect(legacy.runs[0]?.legacyElevationBypassCount).toBe(1);
    expect(validateVrfNetwork(legacy, PROJECT_FALLBACK_RULE_PROFILE).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'LEGACY_ELEVATION_BYPASS', level: 'warning' }),
    ]));
    const explicit = buildVrfValidationSnapshot(buildVrfDocumentFromHvacElements([{
      ...element, properties: { ...element.properties, routeNodes3d: points(2600, 2300, 2300, 2600) },
    }]));
    expect(explicit.runs[0]?.legacyElevationBypassCount).toBeUndefined();
    expect(explicit.runs[0]?.hasSagPocket).toBeUndefined();
    expect(validateVrfNetwork(explicit, PROJECT_FALLBACK_RULE_PROFILE).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'ELEVATION_LOW_POCKET', level: 'warning' }),
    ]));
  });
});
