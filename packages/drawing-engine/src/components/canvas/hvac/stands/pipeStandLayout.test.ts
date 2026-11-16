// Pipe stands and portals (16 November 2026, C4): the runs over a roof or the ground on stands (a band of lines on one
// stand, spaced as the lines need, near each bend, never on a unit's support), a drain's low stands following its
// fall, a portal where a split system's lines go down through the roof, and the bill.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { readPipeRouteNodes3d } from '../pipeRoute3d';
import { planSplitLines } from '../split/splitRefrigerantPlanner';

import { pipePortalPrimitives, pipeStandPrimitives } from './pipeStandDetails';
import { layoutPipeStands, pipeStandBomRows, runsOnStands, STAND_FOOT, STRUT_MM } from './pipeStandLayout';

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

/** A split system on the roof and its lines as Auto route lays them. */
function splitScene(outdoor: string, indoor: string) {
  const cu = placed('cu', `split-cu-${outdoor}`, { x: 4000, y: 3000 }, { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-1' } });
  const ahu = placed('ahu', `split-ahu-${indoor}`, { x: 12000, y: 8000 }, { properties: { splitSystemTag: 'SS-1' } });
  const plan = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 20000, 12000)] });
  expect(plan.systems[0]).toMatchObject({ status: 'routed' });
  return { cu, ahu, lines: plan.elementsToAdd, scene: [cu, ahu, ...plan.elementsToAdd] };
}

/** Where each clamp holds its line, along the line's roof run (mm from the run's start), per line. */
function clampStations(stands: ReturnType<typeof layoutPipeStands>['stands'], line: HvacElement): number[] {
  const nodes = readPipeRouteNodes3d(line);
  const along = (point: Point2D) => {
    let walked = 0;
    let best = { distance: Infinity, at: 0 };
    for (let index = 1; index < nodes.length; index += 1) {
      const a = nodes[index - 1]!;
      const b = nodes[index]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const t = length > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (length * length))) : 0;
      const distance = Math.hypot(a.x + (b.x - a.x) * t - point.x, a.y + (b.y - a.y) * t - point.y);
      if (distance < best.distance) best = { distance, at: walked + length * t };
      walked += length;
    }
    return best.at;
  };
  return stands.flatMap((stand) => stand.clamps.filter((clamp) => clamp.elementId === line.id).map((clamp) => {
    const across = { x: -stand.axis.y, y: stand.axis.x };
    return along({ x: stand.centre.x + across.x * clamp.offsetMm, y: stand.centre.y + across.y * clamp.offsetMm });
  })).sort((a, b) => a - b);
}

describe('pipe stands under a split system\'s lines on the roof', () => {
  it('one stand across the pair, H-frames under its run, never on the condensing unit\'s support', () => {
    const { cu, lines, scene } = splitScene('38aumz07', '40rum07');
    const { stands, portals } = layoutPipeStands(scene);
    expect(stands.length).toBeGreaterThan(8);
    for (const stand of stands) {
      expect(stand).toMatchObject({ group: 'split:SS-1', surface: 'roof', surfaceZ: ROOF, kind: 'h-frame' });
      // The pair on one stand where both run (the strut under them: their centres 300 over the roof).
      for (const clamp of stand.clamps) {
        expect(Math.abs(clamp.z - (ROOF + 300))).toBeLessThan(1);
        expect(stand.strutTopZ).toBeLessThanOrEqual(clamp.z - clamp.outerDiameterMm / 2 + 1e-6);
      }
      // Off the condensing unit and the frame it stands on (300 mm past its casing).
      const off = (axis: 'x' | 'y', size: number) => Math.abs(stand.centre[axis] - (cu.position[axis] + size / 2)) - size / 2;
      expect(Math.max(off('x', cu.width), off('y', cu.depth))).toBeGreaterThan(300);
    }
    expect(stands.filter((stand) => stand.clamps.length === 2).length / stands.length).toBeGreaterThan(0.8);
    expect(new Set(stands.flatMap((stand) => stand.clamps.map((clamp) => clamp.elementId)))).toEqual(new Set(lines.map((line) => line.id)));
    // Their runs on stands, not on rods from a soffit.
    expect([...runsOnStands(scene)].sort()).toEqual(lines.map((line) => line.id).sort());
    // One portal where the pair goes down through the roof beside the air handler, both lines through its cap.
    expect(portals).toHaveLength(1);
    expect(portals[0]!.pipes.map((pipe) => pipe.elementId).sort()).toEqual(lines.map((line) => line.id).sort());
    for (const stand of stands) {
      const inside = stand.centre.x > portals[0]!.minX && stand.centre.x < portals[0]!.maxX && stand.centre.y > portals[0]!.minY && stand.centre.y < portals[0]!.maxY;
      expect(inside).toBe(false);
    }
  });

  it('spaced as the smaller line needs (1.5 m to 19.05 mm OD), the first and last of each straight near its bends', () => {
    const { lines, scene } = splitScene('38aumz07', '40rum07');
    const { stands } = layoutPipeStands(scene);
    for (const line of lines) {
      expect(clampStations(stands, line).length).toBeGreaterThan(4);
      const roof = readPipeRouteNodes3d(line).filter((node) => Math.abs(node.z - (ROOF + 300)) < 1);
      const clamps = stands.flatMap((stand) => stand.clamps.filter((clamp) => clamp.elementId === line.id).map((clamp) => {
        const across = { x: -stand.axis.y, y: stand.axis.x };
        return { x: stand.centre.x + across.x * clamp.offsetMm, y: stand.centre.y + across.y * clamp.offsetMm };
      }));
      let straights = 0;
      for (let index = 1; index < roof.length; index += 1) {
        const a = roof[index - 1]!;
        const b = roof[index]!;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length < 2000) continue;
        straights += 1;
        const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
        const on = clamps.filter((p) => Math.abs((p.x - a.x) * u.y - (p.y - a.y) * u.x) < 1)
          .map((p) => (p.x - a.x) * u.x + (p.y - a.y) * u.y).filter((t) => t > 0 && t < length).sort((p, q) => p - q);
        expect(on.length).toBeGreaterThan(1);
        expect(on[0]!).toBeLessThan(650);
        expect(length - on[on.length - 1]!).toBeLessThan(650);
        for (let k = 1; k < on.length; k += 1) expect(on[k]! - on[k - 1]!).toBeLessThanOrEqual(1500 + 1e-6);
      }
      expect(straights).toBeGreaterThan(0);
    }
  });

  it('two circuits: a band of four lines, one stand across all four', () => {
    const { lines, scene } = splitScene('38aumd12', '40rum12');
    const { stands, portals } = layoutPipeStands(scene);
    expect(lines).toHaveLength(4);
    expect(stands.some((stand) => stand.clamps.length === 4)).toBe(true);
    for (const stand of stands) {
      const offsets = stand.clamps.map((clamp) => clamp.offsetMm).sort((a, b) => a - b);
      for (let index = 1; index < offsets.length; index += 1) expect(offsets[index]! - offsets[index - 1]!).toBeGreaterThan(70);
      expect(stand.strutLengthMm).toBeGreaterThan(offsets[offsets.length - 1]! - offsets[0]!);
    }
    expect(portals).toHaveLength(1);
    expect(portals[0]!.pipes).toHaveLength(4);
  });
});

describe('a rooftop unit\'s drain on low stands', () => {
  const rtu = { id: 'rtu', type: 'packaged-ac', category: 'packaged', position: { x: 0, y: 0 }, rotation: 0, width: 2000, depth: 1200, height: 1100, elevation: ROOF + 450,
    mountType: 'floor', label: 'RTU-1', supplyZoneRatio: 0.5, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF } } as unknown as HvacElement;
  // From the unit's trap down to 150 mm over the roof, falling 1 % along the roof to its roof drain 8 m away.
  const nodes = [{ x: 2100, y: 600, z: ROOF + 700 }, { x: 2400, y: 600, z: ROOF + 700 }, { x: 2400, y: 600, z: ROOF + 150 }, { x: 10400, y: 600, z: ROOF + 70 }, { x: 10400, y: 600, z: ROOF + 10 }];
  const drain = {
    id: 'cd-1', type: 'condensate-pipe', category: 'accessory', position: { x: 2100, y: 580 }, rotation: 0, width: 8300, depth: 40, height: 700, elevation: ROOF, mountType: 'ceiling',
    label: 'CD 32', supplyZoneRatio: 0.5,
    properties: { routeNodes3d: nodes, outerDiameterMm: 32, innerDiameterMm: 28, insulationThicknessMm: 0, condensateNetwork: { version: 1, networkId: 'surface-rtu', gullyId: 'rd-1', unitIds: ['rtu'], signature: '' } },
  } as unknown as HvacElement;

  it('stands every 1.2 m along its fall, each strut under it where it passes, low (on a rubber block)', () => {
    const { stands, portals } = layoutPipeStands([rtu, drain]);
    expect(portals).toEqual([]);
    expect(stands.length).toBeGreaterThanOrEqual(7);
    for (const stand of stands) {
      expect(stand).toMatchObject({ group: 'drain:surface-rtu', surface: 'roof', kind: 'block' });
      const clamp = stand.clamps[0]!;
      expect(clamp.service).toBe('drain');
      // Its height follows the fall: 150 mm over the roof at x 2400 to 70 at x 10400.
      const expected = ROOF + 150 - ((stand.centre.x - 2400) / 8000) * 80;
      expect(Math.abs(clamp.z - expected)).toBeLessThan(0.5);
      expect(stand.strutTopZ).toBeCloseTo(clamp.z - 16, 6);
    }
    const xs = stands.map((stand) => stand.centre.x).sort((a, b) => a - b);
    expect(xs[0]!).toBeCloseTo(2700, 0);
    for (let index = 1; index < xs.length; index += 1) expect(xs[index]! - xs[index - 1]!).toBeLessThanOrEqual(1200 + 1e-6);
  });

  it('none under a drain in a ceiling void (it hangs from the soffit), nor under an air handler\'s on its floor', () => {
    const voidDrain = { ...drain, id: 'cd-2', properties: { ...drain.properties, condensateNetwork: { version: 1, networkId: 'net-1', gullyId: 'g', unitIds: ['fcu'], signature: '' } } } as HvacElement;
    expect(layoutPipeStands([rtu, voidDrain]).stands).toEqual([]);
    const ahu = { ...rtu, id: 'ahu', type: 'air-handler' } as HvacElement;
    const floorDrain = { ...drain, id: 'cd-3', properties: { ...drain.properties, condensateNetwork: { version: 1, networkId: 'surface-ahu', gullyId: 'g', unitIds: ['ahu'], signature: '' } } } as HvacElement;
    expect(layoutPipeStands([ahu, floorDrain]).stands).toEqual([]);
  });
});

describe('drawn as built, and billed', () => {
  it('an H-frame: two feet, two plates, two posts, the strut, its slot; a band and its ears per line; a portal\'s curb, cap and boots', () => {
    const { scene } = splitScene('38aumz07', '40rum07');
    const { stands, portals } = layoutPipeStands(scene);
    const parts = pipeStandPrimitives(stands[0]!);
    expect(parts.filter((part) => part.shape === 'chamfered-box' && part.material === 'neoprene')).toHaveLength(2);
    const posts = parts.filter((part) => part.shape === 'box' && part.material === 'galvanised' && part.size.z > 50 && Math.min(part.size.x, part.size.y) === STRUT_MM);
    expect(posts).toHaveLength(2);
    // Each post from its foot's plate up to under the strut.
    for (const post of posts) {
      if (post.shape !== 'box') continue;
      expect(post.centre.z - post.size.z / 2).toBeCloseTo(ROOF + STAND_FOOT.heightMm + 6, 6);
      expect(post.centre.z + post.size.z / 2).toBeCloseTo(stands[0]!.strutTopZ - STRUT_MM, 6);
    }
    expect(parts.filter((part) => part.shape === 'cylinder' && part.material === 'galvanised')).toHaveLength(stands[0]!.clamps.length);
    const portal = pipePortalPrimitives(portals[0]!);
    expect(portal.filter((part) => part.material === 'sheet')).toHaveLength(4);
    expect(portal.filter((part) => part.material === 'membrane')).toHaveLength(4);
    expect(portal.filter((part) => part.shape === 'cylinder' && part.material === 'neoprene')).toHaveLength(portals[0]!.pipes.length);
  });

  it('the bill: stands, strut, a clamp per line per stand, the portal and its boots', () => {
    const { scene } = splitScene('38aumz07', '40rum07');
    const layout = layoutPipeStands(scene);
    const rows = pipeStandBomRows(layout);
    expect(rows.find((row) => /H-frame/.test(row.description))!.quantity).toBe(layout.stands.length);
    const clamps = rows.filter((row) => /Pipe clamp/.test(row.description)).reduce((total, row) => total + row.quantity, 0);
    expect(clamps).toBe(layout.stands.reduce((total, stand) => total + stand.clamps.length, 0));
    expect(rows.find((row) => /Pipe portal/.test(row.description))!.quantity).toBe(1);
    expect(rows.find((row) => /Rubber boot/.test(row.description))!.quantity).toBe(2);
    expect(rows.find((row) => /Strut channel/.test(row.description))!.quantity).toBeGreaterThan(0);
  });
});
