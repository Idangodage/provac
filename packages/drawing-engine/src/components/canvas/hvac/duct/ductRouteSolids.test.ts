// Before Phase 2 Part 4 (15 November 2026): other ducts are solids to the router. Auto duct and Auto route keep clear
// of an existing duct's fabrication solids (its elbows' sweep, take-offs, splits, runouts, transitions, end caps), not
// of boxes round its centreline legs, which left the inside of every radius elbow open (a route drawn through it was
// only caught by the final check). A run's straights along one line are one obstacle, so the router's grid stays small.
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { boxToLocal, mergeRouteObstacles, type Frame } from './ductAutoContext';
import { resolveDuctSettings } from './ductSettings';
import { buildDuctRunElement, type DuctLeg, type DuctNodeOverride, type DuctPoint3, type DuctRunSpec } from './ductTypes';
import { ductRouteVolumes } from './ductVolumes';

const settings = resolveDuctSettings({ soffitMm: 3600 });
const runElement = (id: string, path: DuctPoint3[], leg: DuctLeg, nodeOverrides: Record<string, DuctNodeOverride> = {}): HvacElement => {
  const spec: DuctRunSpec = {
    version: 1, service: 'supply', construction: 'gi-bare', path, legs: path.slice(1).map(() => ({ ...leg })), insulationThicknessMm: 0,
    pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides, locked: false,
  };
  return { ...buildDuctRunElement(spec, { id }), id } as HvacElement;
};
const covers = (volumes: ReturnType<typeof ductRouteVolumes>, point: DuctPoint3) => volumes.some((volume) => {
  const xs = volume.corners.map((corner) => corner.x);
  const ys = volume.corners.map((corner) => corner.y);
  return point.x >= Math.min(...xs) && point.x <= Math.max(...xs) && point.y >= Math.min(...ys) && point.y <= Math.max(...ys)
    && point.z >= volume.zMin && point.z <= volume.zMax;
});

describe('an existing duct as the router sees it', () => {
  it('its radius elbow\'s inside, which boxes round its legs left open', () => {
    // 600 wide, a radius elbow of 900 at (4000, 0): its inner edge at 45° is 600 from the arc's centre (3100, 900).
    const run = runElement('existing', [{ x: 0, y: 0, z: 2700 }, { x: 4000, y: 0, z: 2700 }, { x: 4000, y: 4000, z: 2700 }], { widthMm: 600, heightMm: 400 }, { 1: { elbowStyle: 'radius' } });
    const volumes = ductRouteVolumes(run, [run], settings);
    const inner45 = { x: 3100 + 610 * Math.SQRT1_2, y: 900 - 610 * Math.SQRT1_2, z: 2900 };
    expect(covers(volumes, inner45)).toBe(true);
    // (A box round each leg, 300 each side of its centreline, does not reach it.)
    const legs = [{ minX: 0, maxX: 4000, minY: -300, maxY: 300 }, { minX: 3700, maxX: 4300, minY: 0, maxY: 4000 }];
    expect(legs.some((box) => inner45.x >= box.minX && inner45.x <= box.maxX && inner45.y >= box.minY && inner45.y <= box.maxY)).toBe(false);
    // Every volume is the duct's own, in its height band (sheet included).
    expect(volumes.every((volume) => volume.id === 'existing' && volume.zMin < 2700 && volume.zMax > 3100)).toBe(true);
  });

  it('its straights along one line are one obstacle; its bends their own', () => {
    const run = runElement('straight', [{ x: 0, y: 0, z: 2700 }, { x: 9000, y: 0, z: 2700 }, { x: 9000, y: 3000, z: 2700 }], { widthMm: 500, heightMm: 300 }, { 1: { elbowStyle: 'square-vaned' } });
    const frame: Frame = { origin: { x: 0, y: 0 }, n: { x: 1, y: 0 }, t: { x: 0, y: 1 } };
    const local = ductRouteVolumes(run, [run], settings).map((volume) => ({ ...boxToLocal(frame, volume.corners, 0, volume.id), zMin: volume.zMin, zMax: volume.zMax }));
    const merged = mergeRouteObstacles(local);
    expect(local.length).toBeGreaterThan(4);
    // The 9 m leg's straights in one: an obstacle running (nearly) its whole length.
    expect(merged.some((obstacle) => obstacle.maxX - obstacle.minX > 8000 && obstacle.maxY - obstacle.minY < 600)).toBe(true);
    expect(merged.length).toBeLessThan(local.length);
    // Nothing lost: every original box is inside a merged one.
    for (const box of local) {
      expect(merged.some((obstacle) => obstacle.minX <= box.minX + 1e-6 && obstacle.maxX >= box.maxX - 1e-6 && obstacle.minY <= box.minY + 1e-6
        && obstacle.maxY >= box.maxY - 1e-6 && obstacle.zMin <= box.zMin + 1e-6 && obstacle.zMax >= box.zMax - 1e-6)).toBe(true);
    }
  });
});
