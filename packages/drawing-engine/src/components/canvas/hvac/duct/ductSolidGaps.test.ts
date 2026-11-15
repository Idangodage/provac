// Before Phase 2 Part 4 (15 November 2026): a duct is a solid. Its clash boxes (ductBoxesOf) reach the whole body:
// out to a square vaned elbow's outer corner, over the outside of a radius elbow between its samples, round a drop's
// elbows in their vertical plane, and over an end cap's rim. (Before, two straight boxes met at each elbow's corner
// and left its outside open: another duct could be routed through it unseen.)
import { describe, expect, it } from 'vitest';

import { planDuctRunSpec, type DuctFabricationPlan } from './ductFabricationPlanner';
import { resolveDuctSettings } from './ductSettings';
import type { DuctLeg, DuctNodeOverride, DuctPoint3, DuctRunSpec } from './ductTypes';
import { ductBoxesOf, pointBoxDistance, type DuctBox, type Vec3 } from './ductVolumes';

const settings = resolveDuctSettings({ soffitMm: 3600 });
const run = (path: DuctPoint3[], leg: DuctLeg, nodeOverrides: Record<string, DuctNodeOverride> = {}): DuctRunSpec => ({
  version: 1, service: 'supply', construction: 'gi-bare', path, legs: path.slice(1).map(() => ({ ...leg })), insulationThicknessMm: 0,
  pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides, locked: false,
});
const plan = (spec: DuctRunSpec): DuctFabricationPlan => planDuctRunSpec('run', spec, { settings, scene: [] });
const inside = (boxes: readonly DuctBox[], point: Vec3) => boxes.some((box) => pointBoxDistance(point, box) <= 1e-6);
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a.x, a.y, a.z); return { x: a.x / l, y: a.y / l, z: a.z / l }; };

/**
 * At every joint between two boxes of one bent piece, the body's outer surface (where the two sides' outer faces
 * meet, 2 mm in): it must be inside the run's boxes.
 */
function outerJointPoints(planned: DuctFabricationPlan): Array<{ mark: string; point: Vec3 }> {
  const boxes = ductBoxesOf(planned);
  const out: Array<{ mark: string; point: Vec3 }> = [];
  for (let index = 1; index < boxes.length; index += 1) {
    const a = boxes[index - 1]!;
    const b = boxes[index]!;
    if (a.mark !== b.mark) continue;
    const cos = a.axisT.x * b.axisT.x + a.axisT.y * b.axisT.y + a.axisT.z * b.axisT.z;
    if (cos > 1 - 1e-6) continue;
    // (Where the two boxes' axes meet: each box reaches past it on its own line.)
    const w = sub(a.centre, b.centre);
    const d1 = a.axisT.x * w.x + a.axisT.y * w.y + a.axisT.z * w.z;
    const d2 = b.axisT.x * w.x + b.axisT.y * w.y + b.axisT.z * w.z;
    const s = (cos * d2 - d1) / (1 - cos * cos);
    const joint = { x: a.centre.x + a.axisT.x * s, y: a.centre.y + a.axisT.y * s, z: a.centre.z + a.axisT.z * s };
    const outward = unit(sub(a.axisT, b.axisT));
    // (The half-size of the section in the plane of the bend.)
    const inPlane = Math.abs(outward.x * a.axisN.x + outward.y * a.axisN.y + outward.z * a.axisN.z) > 0.5 ? a.halfWidth : a.halfHeight;
    const half = Math.acos(Math.max(-1, Math.min(1, cos))) / 2;
    const reach = (inPlane - 2) / Math.cos(half);
    out.push({ mark: a.mark, point: { x: joint.x + outward.x * reach, y: joint.y + outward.y * reach, z: joint.z + outward.z * reach } });
  }
  return out;
}

describe('a duct is solid through its fittings', () => {
  it('a square vaned elbow, out to its outer corner', () => {
    const planned = plan(run([{ x: 0, y: 0, z: 2700 }, { x: 3000, y: 0, z: 2700 }, { x: 3000, y: 3000, z: 2700 }], { widthMm: 600, heightMm: 400 }, { 1: { elbowStyle: 'square-vaned' } }));
    expect(planned.pieces.some((piece) => piece.kind === 'elbow' && piece.elbow?.style === 'square-vaned')).toBe(true);
    const boxes = ductBoxesOf(planned);
    // The quarter beyond the corner on the outside of the turn (the elbow's heel).
    expect(inside(boxes, { x: 3250, y: -250, z: 2900 })).toBe(true);
    const points = outerJointPoints(planned);
    expect(points.length).toBeGreaterThan(0);
    for (const { mark, point } of points) expect(inside(boxes, point), mark).toBe(true);
  });

  it('a radius elbow, over its outside between its samples', () => {
    const planned = plan(run([{ x: 0, y: 0, z: 2700 }, { x: 4000, y: 0, z: 2700 }, { x: 4000, y: 4000, z: 2700 }], { widthMm: 600, heightMm: 400 }, { 1: { elbowStyle: 'radius' } }));
    expect(planned.pieces.some((piece) => piece.kind === 'elbow' && piece.elbow?.style === 'radius')).toBe(true);
    const boxes = ductBoxesOf(planned);
    const points = outerJointPoints(planned);
    expect(points.length).toBeGreaterThan(3);
    for (const { mark, point } of points) expect(inside(boxes, point), mark).toBe(true);
  });

  it('a drop\'s elbows, in their vertical plane', () => {
    const planned = plan(run([{ x: 0, y: 0, z: 3300 }, { x: 2500, y: 0, z: 3300 }, { x: 2500, y: 0, z: 2200 }, { x: 5000, y: 0, z: 2200 }], { widthMm: 600, heightMm: 400 }, { 1: { elbowStyle: 'square-vaned' }, 2: { elbowStyle: 'square-vaned' } }));
    const boxes = ductBoxesOf(planned);
    const points = outerJointPoints(planned);
    expect(points.length).toBe(2);
    for (const { mark, point } of points) expect(inside(boxes, point), mark).toBe(true);
  });

  it('an end cap, over its rim past the last straight', () => {
    const planned = plan(run([{ x: 0, y: 0, z: 2700 }, { x: 3000, y: 0, z: 2700 }], { widthMm: 600, heightMm: 400 }));
    expect(planned.pieces.at(-1)?.kind).toBe('end-cap');
    expect(inside(ductBoxesOf(planned), { x: 3005, y: 0, z: 2900 })).toBe(true);
    expect(inside(ductBoxesOf(planned), { x: 3060, y: 0, z: 2900 })).toBe(false);
  });
});
