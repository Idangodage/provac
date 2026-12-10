import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';
import { steppedValue } from '../move/DuctResizeGrips';
import { DuctResizeSolver, ductResizeEdit, ductResizeGrips, snapResizeValue } from '../move/ductResize';
import { smoothYShell } from '../three3d/ductMeshes';

import { splitSketchPicture } from './DuctSplitSketch';
import { resolveUnitAirPorts } from './ductAirPorts';
import { buildDuctBom } from './ductBom';
import { splitOrigin } from './ductBranchTargets';
import { legNormal } from './ductBranches';
import { buildDuctRunDraft, buildDuctRunDraftElement } from './ductDraft';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { ductRunElementWithSpec } from './ductFollow';
import { radiusElbowGeometry } from './ductGeometry';
import { insulatedSpec } from './ductInsulation';
import { pathData } from './ductOverlayMarkup';
import { buildDuctPlanPresentation } from './ductPlanPresentation';
import { dividedFlowOutletLossPa, splitOutletLossPa, systemPressure } from './ductPressure';
import { applyDuctSegmentEdit } from './ductSegmentEdits';
import { ductSegmentOptions } from './ductSegmentOptions';
import { ductSegmentOfMark } from './ductSegments';
import { resolveDuctSettings } from './ductSettings';
import { velocityMs } from './ductSizing';
import {
  SMOOTH_Y,
  smoothYCapPlates,
  smoothYCheekLengthMm,
  smoothYOutline,
  smoothYPlanAreaMm2,
  smoothYShape,
  smoothYThroatRatio,
  smoothYToPlan,
  type SmoothYPoint,
} from './ductSmoothY';
import { terminalEnvelope, terminalSpigotPort, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec, roundLeg, splitEnd, type DuctLeg, type DuctSide } from './ductTypes';
import { ductBoxesOf } from './ductVolumes';

const NECK = 50;
const pair = (plus: number, minus: number) => [{ side: 1 as DuctSide, widthMm: plus }, { side: -1 as DuctSide, widthMm: minus }];

/** Whether two segments cross (not just touch at shared ends). */
function crosses(a: SmoothYPoint, b: SmoothYPoint, c: SmoothYPoint, d: SmoothYPoint): boolean {
  const side = (p: SmoothYPoint, q: SmoothYPoint, r: SmoothYPoint) => (q.c - p.c) * (r.a - p.a) - (q.a - p.a) * (r.c - p.c);
  const d1 = side(c, d, a);
  const d2 = side(c, d, b);
  const d3 = side(a, b, c);
  const d4 = side(a, b, d);
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6)) && ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6));
}
function simple(points: readonly SmoothYPoint[]): boolean {
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      if (crosses(points[i]!, points[(i + 1) % n]!, points[j]!, points[(j + 1) % n]!)) return false;
    }
  }
  return true;
}

describe('smooth Y shape', () => {
  it('outlets that fill the run more than once over: concentric heels crossing at the crotch', () => {
    const shape = smoothYShape(600, pair(350, 350), 1, NECK);
    expect(shape.fills).toBe(true);
    const [plus, minus] = shape.legs as [NonNullable<(typeof shape.legs)[number]>, NonNullable<(typeof shape.legs)[number]>];
    expect(plus).toMatchObject({ side: 1, throatMm: 350, heelMm: 700, inletWidthMm: 350 });
    expect(plus.heelCentre).toEqual(plus.throatCentre);
    expect(plus.throatCentre).toEqual({ a: NECK, c: 650 });
    // The crotch on the axis, 50 + √(700² − 650²) past the run's end, the heels meeting at 2 × 21.8°.
    expect(shape.crotch!.c).toBeCloseTo(0, 6);
    expect(shape.crotch!.a).toBeCloseTo(NECK + Math.sqrt(700 ** 2 - 650 ** 2), 6);
    expect((plus.heelStartRad * 180) / Math.PI).toBeCloseTo(21.79, 1);
    expect(minus.heelStartRad).toBeCloseTo(plus.heelStartRad, 9);
    // Outlets a neck past the throats' ends; the fitting reaches its far walls.
    expect(plus.outlet).toEqual({ a: NECK + 350 + 175, c: 700 });
    expect(minus.outlet).toEqual({ a: NECK + 350 + 175, c: -700 });
    expect(shape.reachMm).toBe(NECK + 700);
  });

  it('outlets exactly as wide as the run: the heels touch on the split line', () => {
    const shape = smoothYShape(600, pair(250, 350), 1, NECK);
    expect(shape.crotch!.a).toBeCloseTo(NECK, 6);
    expect(shape.crotch!.c).toBeCloseTo(300 - 250, 6);
    shape.legs.forEach((leg) => expect(leg.heelStartRad).toBeCloseTo(0, 6));
  });

  it('outlets narrower than the run: dual-radius legs (R = r + W) from the split line, in their widths\' share', () => {
    const shape = smoothYShape(600, pair(250, 200), 1, NECK);
    expect(shape.fills).toBe(false);
    const [plus, minus] = shape.legs as [NonNullable<(typeof shape.legs)[number]>, NonNullable<(typeof shape.legs)[number]>];
    expect(plus.inletWidthMm + minus.inletWidthMm).toBeCloseTo(600, 9);
    expect(plus.inletWidthMm).toBeCloseTo((600 * 250) / 450, 9);
    expect(plus.heelMm).toBe(plus.throatMm + 250);
    // The heel's centre moves toward the axis by the leg's narrowing; the heels start together on the split line.
    expect(plus.heelCentre.c).toBeCloseTo(plus.throatCentre.c - (plus.inletWidthMm - 250), 9);
    expect(shape.crotch!.a).toBeCloseTo(NECK, 6);
    expect(shape.crotch!.c).toBeCloseTo(300 - plus.inletWidthMm, 6);
    // Each heel still ends on its outlet's far wall, R past the bends' start, and the outlets do not move.
    expect(plus.outlet).toEqual({ a: NECK + 250 + 125, c: 300 + 250 + NECK });
  });

  it('unequal outlets: the crotch moves to the smaller leg, between the heels\' centres', () => {
    const shape = smoothYShape(600, pair(280, 400), 1, NECK);
    const [plus, minus] = shape.legs as [NonNullable<(typeof shape.legs)[number]>, NonNullable<(typeof shape.legs)[number]>];
    expect(shape.crotch!.c).toBeGreaterThan(0);
    expect(shape.crotch!.c).toBeLessThan(plus.heelCentre.c);
    expect(shape.crotch!.c).toBeGreaterThan(minus.heelCentre.c);
    for (const leg of [plus, minus]) {
      expect(leg.heelStartRad).toBeGreaterThan(0);
      expect(leg.heelStartRad).toBeLessThan(Math.PI / 2);
      // The crotch is on both heels.
      const distance = Math.hypot(shape.crotch!.a - leg.heelCentre.a, shape.crotch!.c - leg.heelCentre.c);
      expect(distance).toBeCloseTo(leg.heelMm, 6);
    }
  });

  it('one outlet: no crotch, the other half capped where the bends start', () => {
    const shape = smoothYShape(600, [{ side: -1, widthMm: 300 }], 1, NECK);
    expect(shape.crotch).toBeNull();
    const outline = smoothYOutline(shape);
    expect(outline.points.some((point) => Math.abs(point.a - NECK) < 1e-9 && Math.abs(point.c - 300) < 1e-9)).toBe(true);
    expect(outline.open).toHaveLength(2);
    expect(simple(outline.points)).toBe(true);
    // The plate the 3D view colours as a cap is the outline's edge across that half, at any skin: from the run's wall
    // to where the other leg's heel starts.
    for (const skin of [0, 1, 25]) {
      const plates = smoothYCapPlates(shape, skin);
      expect(plates).toHaveLength(1);
      const plate = plates[0]!;
      expect(plate).toMatchObject({ side: 1, a: NECK + skin, fromC: 300 + skin });
      const points = smoothYOutline(shape, skin).points;
      const corner = points.findIndex((point) => Math.abs(point.a - plate.a) < 1e-9 && Math.abs(point.c - plate.fromC) < 1e-9);
      expect(corner, `skin ${skin}`).toBeGreaterThanOrEqual(0);
      expect(points[corner + 1]!.a).toBeCloseTo(plate.a, 9);
      expect(points[corner + 1]!.c).toBeCloseTo(plate.toC, 6);
    }
    expect(smoothYCapPlates(smoothYShape(600, pair(300, 300), 1, NECK))).toEqual([]);
    expect(smoothYCapPlates(smoothYShape(600, [], 1, NECK)).map((plate) => [plate.fromC, plate.toC])).toEqual([[300, 0], [-300, 0]]);
  });

  it('every case closes into one simple outline, its inlet and outlets open, any skin outside the clear shape', () => {
    for (const [plus, minus] of [[350, 350], [300, 300], [250, 200], [280, 400], [150, 600], [600, 120]] as const) {
      for (const ratio of [0.25, 0.5, 1, 1.5]) {
        const shape = smoothYShape(600, pair(plus, minus), ratio, NECK);
        for (const skin of [0, 1, 25]) {
          const outline = smoothYOutline(shape, skin, 24);
          expect(outline.open, `${plus}+${minus} r/W ${ratio} skin ${skin}`).toHaveLength(3);
          expect(simple(outline.points), `${plus}+${minus} r/W ${ratio} skin ${skin}`).toBe(true);
        }
        expect(smoothYPlanAreaMm2(shape)).toBeGreaterThan(0);
      }
    }
  });

  it('plan area and cheeks, where the outlets fill the run exactly, as the parts add up', () => {
    const shape = smoothYShape(600, pair(300, 300), 1, NECK);
    const area = 600 * NECK + 2 * (Math.PI / 4) * (600 ** 2 - 300 ** 2) + 2 * 300 * NECK;
    expect(smoothYPlanAreaMm2(shape) / area).toBeCloseTo(1, 3);
    const cheeks = 2 * NECK + 2 * (Math.PI / 2) * 300 + 2 * (Math.PI / 2) * 600 + 4 * NECK;
    expect(smoothYCheekLengthMm(shape) / cheeks).toBeCloseTo(1, 3);
  });

  it('r/W: a stored one within what is made, else the project\'s elbow centreline ratio less a half', () => {
    expect(smoothYThroatRatio(undefined, 1.5)).toBe(1);
    expect(smoothYThroatRatio(undefined, 1)).toBe(0.5);
    expect(smoothYThroatRatio(undefined, 0.4)).toBe(0);
    expect(smoothYThroatRatio(0.1, 1.5)).toBe(SMOOTH_Y.minRatio);
    expect(smoothYThroatRatio(3, 1.5)).toBe(SMOOTH_Y.maxRatio);
    expect(smoothYThroatRatio(0.75, 1.5)).toBe(0.75);
  });

  it('a leg\'s outlet is where a plain Y always put it (its radius elbow\'s end)', () => {
    const origin: Point2D = { x: 1000, y: -200 };
    const d = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
    const n = legNormal(d);
    for (const [main, width, ratio] of [[600, 350, 1], [800, 300, 0.5], [500, 500, 1.5], [400, 150, 0.25]] as const) {
      for (const side of [1, -1] as const) {
        const radius = (ratio + 0.5) * width;
        const corner = { x: origin.x + n.x * side * (main / 2 - width / 2) + d.x * (NECK + radius), y: origin.y + n.y * side * (main / 2 - width / 2) + d.y * (NECK + radius) };
        const old = radiusElbowGeometry(corner, d, { x: n.x * side, y: n.y * side }, radius, NECK).endPoint;
        const leg = smoothYShape(main, [{ side, widthMm: width }], ratio, NECK).legs[0]!;
        const now = smoothYToPlan(origin, d, leg.outlet);
        expect(now.x).toBeCloseTo(old.x, 6);
        expect(now.y).toBeCloseTo(old.y, 6);
      }
    }
  });
});

// ---- As the planner builds it ----

const settings = resolveDuctSettings({});
const unit: HvacElement = {
  id: 'u', type: 'ducted-ac', position: { x: -542, y: -348.5 }, rotation: 0, width: 1084, depth: 697, height: 300,
  elevation: 3000, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, roomId: 'r', properties: { modelCode: 'FDUM22KXE6F-W', airSystemTag: 'DU-1' },
};
const port = resolveUnitAirPorts(unit).find((entry) => entry.kind === 'supply')!;
const along = port.normal;
const across = legNormal(along);
const at = (a: number, c = 0): Point2D => ({ x: port.lip.x + along.x * a + across.x * c, y: port.lip.y + along.y * a + across.y * c });
const rect = (widthMm: number, heightMm = 250): DuctLeg => ({ widthMm, heightMm });

function diffuser(id: string, centre: Point2D, airflowM3h: number): HvacElement {
  const spec = { ...typicalTerminalSpec('square-4way', 200), designAirflowM3h: airflowM3h };
  const envelope = terminalEnvelope(spec);
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 }, rotation: 0,
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2600, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}

/**
 * A 600×250 main 2,000 mm off the collar ending in a Y (`end`), each outlet's run 1,200 mm straight on: capped, or
 * with `diffusers`, on into a diffuser by a flexible runout.
 */
function smoothSystem(end: ReturnType<typeof splitEnd>, plus: DuctLeg, minus: DuctLeg, diffusers = false) {
  let main = buildDuctRunDraftElement({ port, points: [at(2000)], legSizes: [rect(600)] }, 'main');
  main = ductRunElementWithSpec(main, { ...readDuctRunSpec(main)!, end });
  const scene: HvacElement[] = [unit, main];
  for (const [side, section, id] of [[1, plus, 'plus'], [-1, minus, 'minus']] as const) {
    const origin = splitOrigin(main, settings, { side, style: 'y', vcd: false }, section)!;
    if (origin.kind !== 'split') throw new Error('no outlet');
    const tip = { x: origin.point.x + origin.direction.x * 1200, y: origin.point.y + origin.direction.y * 1200 };
    if (!diffusers) {
      scene.push(buildDuctRunDraft({ origin, points: [{ ...tip, z: origin.bottomZ }], legSizes: [section] }, id, scene).element);
      continue;
    }
    const terminal = diffuser(`d-${id}`, { x: tip.x + origin.direction.x * 900, y: tip.y + origin.direction.y * 900 }, 500);
    const lip = terminalSpigotPort(terminal)!.lip;
    scene.push(terminal, buildDuctRunDraft({
      origin, points: [{ ...tip, z: origin.bottomZ }, { x: lip.x, y: lip.y, z: lip.z }], legSizes: [section, roundLeg(200)],
      end: { kind: 'terminal', terminalId: terminal.id, portId: 'spigot', flex: true },
    }, id, scene).element);
  }
  return scene;
}
const planOf = (scene: readonly HvacElement[], id: string) => getDuctRunPlan(scene.find((element) => element.id === id)!, scene, settings)!;
const withUpdates = (before: readonly HvacElement[], updates: readonly HvacElement[]) => {
  const replaced = new Map(updates.map((element) => [element.id, element]));
  return before.map((element) => replaced.get(element.id) ?? element);
};
const splitOf = (scene: readonly HvacElement[]) => planOf(scene, 'main').pieces.find((piece) => piece.kind === 'split')!.split!;
const staleOf = (scene: readonly HvacElement[], id: string) => planOf(scene, id).issues.filter((issue) => issue.code === 'DU_STALE');
/** Each outlet's run starts on its outlet's flange, and says nothing of its parent having moved. */
function expectAttached(scene: readonly HvacElement[]) {
  const split = splitOf(scene);
  for (const [id, side] of [['plus', 1], ['minus', -1]] as const) {
    expect(staleOf(scene, id), id).toHaveLength(0);
    const start = readDuctRunSpec(scene.find((element) => element.id === id)!)!.path[0]!;
    const outlet = split.branches.find((branch) => branch.side === side)!.outlet.point;
    expect(Math.hypot(start.x - outlet.x, start.y - outlet.y), id).toBeLessThan(1e-6);
  }
}

describe('smooth Y in the fitting', () => {
  it('a Y made now: one body at its r/W, its depth the far walls, its outlets\' runs attached', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(350));
    const split = splitOf(scene);
    expect(split.smooth).not.toBeNull();
    expect(split.throatRatio).toBe(1);
    expect(split.share).toBeNull();
    expect(split.splitter).toBeNull();
    expect(split.depthMm).toBe(settings.elbowNeckMm + 700);
    expect(split.smooth!.crotch!.c).toBeCloseTo(0, 6);
    expect(staleOf(scene, 'plus')).toHaveLength(0);
    expect(staleOf(scene, 'minus')).toHaveLength(0);
  });

  it('a plain Y drawn before reads as a smooth Y at the project\'s proportions, its outlets where they were', () => {
    const scene = smoothSystem(splitEnd('y'), rect(350), rect(350));
    const split = splitOf(scene);
    expect(split.smooth).not.toBeNull();
    expect(split.throatRatio).toBe(1);
    expect(staleOf(scene, 'plus')).toHaveLength(0);
    // Outlets wider than the run together are no longer an error.
    expect(planOf(scene, 'main').issues.filter((issue) => issue.code === 'DU_SPLIT_SIZE')).toHaveLength(0);
  });

  it('made now, a shallower outlet follows a transition after its leg (the leg at the run\'s depth)', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350, 200), rect(350));
    const split = splitOf(scene);
    const plus = split.branches.find((branch) => branch.side === 1)!;
    expect(plus.leg).toEqual({ widthMm: 350, heightMm: 250 });
    expect(plus.transition).not.toBeNull();
    expect(split.branches.find((branch) => branch.side === -1)!.transition).toBeNull();
    expect(staleOf(scene, 'plus')).toHaveLength(0);
  });

  it('a plain Y drawn before with a shallower outlet keeps its two elbows and its outlets', () => {
    const scene = smoothSystem(splitEnd('y'), rect(350, 200), rect(350));
    const split = splitOf(scene);
    expect(split.smooth).toBeNull();
    expect(split.throatRatio).toBe(1);
    expect(split.branches.every((branch) => branch.transition === null)).toBe(true);
    expect(staleOf(scene, 'plus')).toHaveLength(0);
  });

  it('a divided-flow Y and a Y junction are no smooth Ys', () => {
    expect(splitOf(smoothSystem(splitEnd('y', 90, 0.5), rect(300), rect(300))).smooth).toBeNull();
    expect(splitOf(smoothSystem(splitEnd('y', 45), rect(250), rect(250))).smooth).toBeNull();
  });

  it('is drawn in plan as one outline, its legs\' centrelines branching from the run\'s axis, its insulation round it', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(350));
    const plan = planOf(scene, 'main');
    const piece = plan.pieces.find((candidate) => candidate.kind === 'split')!;
    const presentation = buildDuctPlanPresentation(plan);
    const polygons = presentation.piecePolygons.filter((polygon) => polygon.mark === piece.mark);
    expect(polygons).toHaveLength(1);
    const split = piece.split!;
    const crotch = smoothYToPlan(split.origin, split.direction, smoothYOutline(split.smooth!, piece.sheetThicknessMm ?? 1).points.find((point) => Math.abs(point.c) < 1e-6 && point.a > NECK)!);
    expect(polygons[0]!.polygon.some((point) => Math.hypot(point.x - crotch.x, point.y - crotch.y) < 1e-6)).toBe(true);
    // Two pen lifts in the centreline: each leg drawn from the run's axis, nothing across the fitting.
    expect(presentation.centreline.filter((point) => !Number.isFinite(point.x))).toHaveLength(2);
    expect((pathData(presentation.centreline).match(/M/g) ?? []).length).toBe(3);
    const insulated = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(350)).map((element) => {
      const spec = readDuctRunSpec(element);
      return spec ? ductRunElementWithSpec(element, insulatedSpec(spec, 25)) : element;
    });
    const insulatedPlan = planOf(insulated, 'main');
    expect(insulatedPlan.insulationMm).toBe(25);
    const insulatedPiece = insulatedPlan.pieces.find((candidate) => candidate.kind === 'split')!;
    const skinCrotch = smoothYToPlan(split.origin, split.direction, smoothYOutline(insulatedPiece.split!.smooth!, (insulatedPiece.sheetThicknessMm ?? 1) + 25).points
      .find((point) => Math.abs(point.c) < 1e-6 && point.a > NECK)!);
    const skins = buildDuctPlanPresentation(insulatedPlan).insulationOutlines;
    expect(skins.some((outline) => outline.some((point) => Math.hypot(point.x - skinCrotch.x, point.y - skinCrotch.y) < 1e-6))).toBe(true);
  });

  it('is one 3D shell: flat top and bottom on its outline, its cheeks round it, every face to its normal', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(350));
    const piece = planOf(scene, 'main').pieces.find((candidate) => candidate.kind === 'split')!;
    const split = piece.split!;
    const t = piece.sheetThicknessMm ?? 1;
    const shell = smoothYShell(split, t);
    const position = shell.getAttribute('position');
    const normal = shell.getAttribute('normal');
    const at = (attribute: typeof position, index: number) => new THREE.Vector3().fromBufferAttribute(attribute as THREE.BufferAttribute, index);
    let topArea = 0;
    for (let index = 0; index < position.count; index += 3) {
      const a = at(position, index);
      const facing = new THREE.Vector3().crossVectors(at(position, index + 1).sub(a), at(position, index + 2).sub(a));
      if (facing.length() < 1e-6) continue;
      expect(facing.dot(at(normal, index))).toBeGreaterThan(0);
      const n = at(normal, index);
      if (n.z > 0.99) topArea += facing.length() / 2;
      else if (n.z > -0.99) expect(Math.abs(n.z)).toBeLessThan(1e-9);
    }
    const outline = smoothYOutline(split.smooth!, t, 24).points;
    const area = Math.abs(outline.reduce((sum, point, index) => {
      const next = outline[(index + 1) % outline.length]!;
      return sum + point.c * next.a - next.c * point.a;
    }, 0)) / 2;
    expect(topArea / area).toBeCloseTo(1, 6);
    const box = new THREE.Box3().setFromBufferAttribute(position as THREE.BufferAttribute);
    expect(box.min.z).toBeCloseTo(split.bottomZ - t, 2);
    expect(box.max.z).toBeCloseTo(split.bottomZ + 250 + t, 2);
    shell.dispose();
  });

  it('its clash body covers its legs and leaves the space past the crotch, between its outlets, clear', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(350));
    const plan = planOf(scene, 'main');
    const piece = plan.pieces.find((candidate) => candidate.kind === 'split')!;
    const split = piece.split!;
    const boxes = ductBoxesOf(plan).filter((candidate) => candidate.mark === piece.mark);
    const z = split.bottomZ + 125;
    const inside = (point: Point2D) => boxes.some((candidate) => {
      const d = { x: point.x - candidate.centre.x, y: point.y - candidate.centre.y, z: z - candidate.centre.z };
      const along = (axis: { x: number; y: number; z: number }) => Math.abs(d.x * axis.x + d.y * axis.y + d.z * axis.z);
      return along(candidate.axisT) <= candidate.halfLength && along(candidate.axisN) <= candidate.halfWidth && along(candidate.axisU) <= candidate.halfHeight;
    });
    const leg = split.smooth!.legs[0]!;
    const midBend = { a: NECK + (leg.throatMm + leg.widthMm / 2) * Math.SQRT1_2, c: leg.throatCentre.c - (leg.throatMm + leg.widthMm / 2) * Math.SQRT1_2 };
    expect(inside(smoothYToPlan(split.origin, split.direction, midBend))).toBe(true);
    expect(inside(smoothYToPlan(split.origin, split.direction, { a: NECK / 2, c: 0 }))).toBe(true);
    expect(inside(smoothYToPlan(split.origin, split.direction, { a: 700, c: 0 }))).toBe(false);
  });

  it('prices its sheet from its true shape, and says what it is', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(350));
    const plan = planOf(scene, 'main');
    const piece = plan.pieces.find((candidate) => candidate.kind === 'split')!;
    const shape = piece.split!.smooth!;
    const bare = (2 * smoothYPlanAreaMm2(shape) + 250 * smoothYCheekLengthMm(shape)) / 1e6;
    expect(piece.sheetAreaM2).toBeGreaterThanOrEqual(bare - 1e-9);
    expect(piece.sheetAreaM2).toBeLessThan(bare * 1.15);
    expect(ductSegmentOfMark(plan, piece.mark)?.title).toBe('Smooth Y');
    const rows = buildDuctBom([plan]);
    expect(rows.some((row) => row.description === 'Smooth Y, radius bends r/W 1.0 (inner 350 + 350 mm), heels meeting at the crotch, 600×250 to 350×250 + 350×250 (SMACNA Fig. 2-5 Type 1)')).toBe(true);
  });

  it('loses at each outlet its bend at its own radius and the change of speed into it, less than a bullhead', () => {
    const lossAt = (end: ReturnType<typeof splitEnd>) => {
      const scene = smoothSystem(end, rect(350), rect(350));
      // (Each outlet's run read as ending on a diffuser of its own name, so the pressure walks its path.)
      const plans = ['main', 'plus', 'minus'].map((id) => {
        const plan = planOf(scene, id);
        return id === 'main' ? plan : { ...plan, spec: { ...plan.spec, end: { kind: 'terminal' as const, terminalId: id, portId: 'spigot', flex: false } } };
      });
      return systemPressure(plans, new Map([['plus', 1000], ['minus', 1000]]), settings, 'supply').terminals.find((terminal) => terminal.runId === 'plus')!.fittingsPa;
    };
    const smooth = (ratio: number) => dividedFlowOutletLossPa({ inlet: rect(600), leg: rect(350), outlet: rect(350), radiusRatio: ratio + 0.5, angleDeg: 90, transitionSlopeMm: null }, 2000, 1000);
    const bullhead = splitOutletLossPa('bullhead', velocityMs(rect(350), 1000), velocityMs(rect(600), 2000));
    expect(lossAt(splitEnd('y', 90, null, false, 1)) - lossAt(splitEnd('bullhead'))).toBeCloseTo(smooth(1) - bullhead, 6);
    expect(lossAt(splitEnd('y', 90, null, false, 0.5)) - lossAt(splitEnd('y', 90, null, false, 1))).toBeCloseTo(smooth(0.5) - smooth(1), 6);
    expect(smooth(1)).toBeLessThan(bullhead);
  });

  it('the card: Smooth Y current with its picture, the bullhead tee and the Y junction to swap, quick radii to tune', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(300));
    const options = ductSegmentOptions(scene, settings, 'main', 'end:split');
    expect(options.find((option) => option.id === 'split:y')).toMatchObject({
      title: 'Smooth Y', current: true, tile: { split: 'smooth', mainWidthMm: 600, outletWidthsMm: [350, 300], throatRatio: 1 },
    });
    expect(options.find((option) => option.id === 'split:bullhead')).toMatchObject({ title: 'Bullhead tee', tile: { split: 'bullhead' } });
    expect(options.find((option) => option.id === 'split:bullhead')!.current).toBeUndefined();
    expect(options.find((option) => option.id === 'split:y45')).toMatchObject({ title: 'Y junction 45°', tile: { split: 'y45' } });
    expect(options.filter((option) => option.id.startsWith('split-throat:')).map((option) => [option.title, option.current ?? false]))
      .toEqual([['0.25', false], ['0.5', false], ['1.0', true], ['1.5', false]]);
    expect(options.some((option) => option.id === 'split:share')).toBe(false);
  });

  it('a bullhead tee or a divided-flow Y made a smooth Y in one edit: its outlets\' runs follow, nothing broken', () => {
    for (const end of [splitEnd('bullhead'), splitEnd('y', 90, 0.55)]) {
      const scene = smoothSystem(end, rect(350), rect(300));
      const result = applyDuctSegmentEdit(scene, settings, { kind: 'split', runId: 'main', style: 'y', angleDeg: 90 });
      expect(result.refused).toBeUndefined();
      const after = withUpdates(scene, result.updates);
      expect(readDuctRunSpec(after.find((element) => element.id === 'main')!)!.end).toEqual({ kind: 'split', style: 'y', throatRatio: 1 });
      expectAttached(after);
      expect(planOf(after, 'main').issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    }
  });

  it('its inner radius set in one edit: the outer bends follow, its outlets\' runs follow, a diffuser\'s end kept', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(300), true);
    const ends = ['plus', 'minus'].map((id) => readDuctRunSpec(scene.find((element) => element.id === id)!)!.path.at(-1)!);
    const result = applyDuctSegmentEdit(scene, settings, { kind: 'split-throat', runId: 'main', throatRatio: 0.5 });
    expect(result.refused).toBeUndefined();
    expect(result.action).toBe('Smooth Y: inner radius r/W 0.5');
    const after = withUpdates(scene, result.updates);
    const split = splitOf(after);
    expect(split.throatRatio).toBe(0.5);
    expect(split.smooth!.legs.map((leg) => [leg.throatMm, leg.heelMm])).toEqual([[175, 525], [150, 450]]);
    expectAttached(after);
    for (const [index, id] of ['plus', 'minus'].entries()) {
      const tip = readDuctRunSpec(after.find((element) => element.id === id)!)!.path.at(-1)!;
      expect(Math.hypot(tip.x - ends[index]!.x, tip.y - ends[index]!.y)).toBeLessThan(1);
    }
    expect(applyDuctSegmentEdit(after, settings, { kind: 'split-throat', runId: 'main', throatRatio: 0.5 }).refused).toBe('The Y is at that radius already.');
    expect(applyDuctSegmentEdit(smoothSystem(splitEnd('bullhead'), rect(350), rect(300)), settings, { kind: 'split-throat', runId: 'main', throatRatio: 0.5 }).refused)
      .toBe('The run does not end in a smooth Y.');
  });

  it('a grip on each throat drags the inner radius in r/W 0.05 steps, the outer bends and the outlets following', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 1), rect(350), rect(300));
    const grips = ductResizeGrips(scene, settings, 'main', 'end:split');
    expect(grips.map((grip) => [grip.kind, grip.side, Math.round(grip.value)])).toEqual([['y-throat', 1, 350], ['y-throat', -1, 300]]);
    const grip = grips[0]!;
    // Its middle on the throat, moving out along the way the throat's middle goes as it grows.
    const split = splitOf(scene);
    const leg = split.smooth!.legs[0]!;
    const middle = smoothYToPlan(split.origin, split.direction, { a: NECK + 350 * Math.SQRT1_2, c: leg.throatCentre.c - 350 * Math.SQRT1_2 });
    expect(Math.hypot(grip.point.x - middle.x, grip.point.y - middle.y)).toBeLessThan(1e-6);
    expect(snapResizeValue(grip, 263, settings)).toBeCloseTo(0.75 * 350, 9);
    expect(snapResizeValue(grip, 10, settings)).toBeCloseTo(0.25 * 350, 9);
    // Finely (Alt): r/W 0.01 steps, as the Y's end keeps its r/W, so the radius shown is the radius made.
    expect(snapResizeValue(grip, 263, settings, true)).toBeCloseTo(0.75 * 350, 9);
    expect(snapResizeValue(grip, 265, settings, true)).toBeCloseTo(0.76 * 350, 9);
    expect(steppedValue(grip, 1, { shiftKey: false, altKey: true }, settings)).toBeCloseTo(1.01 * 350, 9);
    expect(steppedValue(grip, -1, { shiftKey: true, altKey: false }, settings)).toBeCloseTo(0.75 * 350, 9);
    expect(ductResizeEdit(scene, grip, 0.5 * 350)).toEqual({ kind: 'split-throat', runId: 'main', throatRatio: 0.5 });
    // Dragged: the solver makes it, and says it as the Y's inner radius.
    const plan = new DuctResizeSolver(scene, settings, grip).plan(0.5 * 350);
    expect(plan.resize.made).toBeCloseTo(175, 9);
    expect(plan.limitedBy).toBeNull();
    const after = withUpdates(scene, plan.updated);
    expect(splitOf(after).throatRatio).toBe(0.5);
    expectAttached(after);
  });

  it('keeps its r/W through a save and a reload', () => {
    const scene = smoothSystem(splitEnd('y', 90, null, false, 0.75), rect(350), rect(350));
    const main = scene.find((element) => element.id === 'main')!;
    const reread = readDuctRunSpec(JSON.parse(JSON.stringify(main)) as HvacElement)!;
    expect(reread.end).toEqual({ kind: 'split', style: 'y', throatRatio: 0.75 });
    expect(splitEnd('y', 90, null, false, 9).throatRatio).toBe(1.5);
    expect(splitEnd('y', 45, null, false, 1).throatRatio).toBeUndefined();
    expect(splitEnd('y', 90, 0.4, false, 1)).toEqual({ kind: 'split', style: 'y', share: 0.4 });
  });
});

describe('the split pictures on the card (DuctSplitSketch)', () => {
  it('each is one simple outline: a smooth Y at any r/W, a Y junction 45° with its heels drawn to the crotch, a bullhead tee', () => {
    for (const [main, plus, minus] of [[600, 350, 350], [600, 300, 250], [800, 400, 0], [500, 350, 350]] as const) {
      for (const ratio of [0.25, 0.5, 1, 1.5]) {
        expect(simple(splitSketchPicture('smooth', main, [plus, minus], ratio).outline), `smooth ${main}: ${plus} + ${minus} at r/W ${ratio}`).toBe(true);
      }
      expect(simple(splitSketchPicture('y45', main, [plus, minus]).outline), `Y junction ${main}: ${plus} + ${minus}`).toBe(true);
      expect(simple(splitSketchPicture('bullhead', main, [plus, minus]).outline), `bullhead ${main}: ${plus} + ${minus}`).toBe(true);
    }
    // The Y junction's heels meet on the run's axis when its outlets are alike (they were drawn past each other).
    const crotch = splitSketchPicture('y45', 600, [350, 350]).outline.filter((point) => Math.abs(point.c) < 1e-6 && point.a > NECK);
    expect(crotch).toHaveLength(1);
  });
});
