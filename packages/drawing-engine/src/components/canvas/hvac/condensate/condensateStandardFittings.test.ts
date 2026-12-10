// Phase 1 part 2 (14 November 2026): drains built from the pipe system's standard fittings (Drain settings "Fittings:
// Standard tees and bends", the default): tees with the branch dropping in from the top, short and long 90 degree and 45
// degree bends, reducers, couplers at the stock lengths' joints, caps; the pipe cut to the fittings' laying lengths.
import type * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';
import { DEFAULT_PIPE_ROUTING_SETTINGS, setActivePipeRoutingSettings } from '../pipeRoutingSettings';
import { buildHvacElementMesh } from '../three3d/buildHvacElementMesh';

import { buildCondensateBom, condensateBomAsProjectRows } from './condensateBom';
import { relieveShortJogs } from './condensateElements';
import { generateCondensateNetwork, type CondensateGenerationResult } from './condensateGenerator';
import { resolveCondensateSettings, type CondensateDesignSettings, DEFAULT_CONDENSATE_SETTINGS } from './condensateSettings';
import { bendFitting, catalogPart, drainCutPieces, drainCutPiecesByPipe, leastFittingSpacingMm, stockLengthsFor } from './condensateStandardFittings';
import { readCondensatePipeSpec, type Point3 } from './condensateTypes';
import { validateCondensateNetwork } from './condensateValidation';

function cassette(id: string, x: number, y: number): HvacElement {
  return {
    id, type: 'ceiling-cassette-ac', position: { x, y }, rotation: 0, width: 950, depth: 950, height: 272, elevation: 2400,
    mountType: 'ceiling', label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { capacityKw: 2.8 },
  };
}

function gully(id: string, x: number, y: number): HvacElement {
  return {
    id, type: 'condensate-gully', position: { x: x - 100, y: y - 100 }, rotation: 0, width: 200, depth: 200, height: 60, elevation: 0,
    mountType: 'floor', label: id.toUpperCase(), supplyZoneRatio: 0.5,
    properties: { terminationKind: 'floor-gully', inletElevationMm: 50, terminalTrap: 'tundish' },
  };
}

let ids = 0;
function run(scene: HvacElement[], overrides: Partial<CondensateDesignSettings> = {}): CondensateGenerationResult {
  ids = 0;
  return generateCondensateNetwork(scene, { settings: resolveCondensateSettings(overrides), idFactory: (prefix) => `${prefix}-${ids++}` });
}

const scene = () => [cassette('c-1', 0, 0), cassette('c-2', 3000, 0), cassette('c-3', 0, 3000), gully('fg', 6500, 3400)];
const v = (x: number, y: number, z: number): Point3 => ({ x, y, z });

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

describe('the fittings a fitter would use', () => {
  it('is the default, and wyes stay a choice', () => {
    expect(DEFAULT_CONDENSATE_SETTINGS.fittingSet).toBe('standard');
    expect(resolveCondensateSettings({ fittingSet: 'wyes' }).fittingSet).toBe('wyes');
    expect(resolveCondensateSettings({ fittingSet: 'bogus' as never }).fittingSet).toBe('standard');
  });

  it('a long 90 the range does not make is two 45s; a reducing tee it does not make, a tee and a reducer', () => {
    const astmLong = catalogPart('astm-sch40', 'bend-90-long', '1"')!;
    expect(astmLong.count).toBe(2);
    expect(astmLong.bought?.map((item) => item.catalogueKind)).toEqual(['bend-45', 'bend-45']);
    expect(catalogPart('jis-vp', 'tee', 'VP25')).toMatchObject({ count: 1, basis: 'published', maker: 'Sekisui Chemical', model: 'TS-T' });
    const enReducingTee = catalogPart('bs-en-1329', 'reducing-tee', '40', '32')!;
    expect(enReducingTee.bought?.map((item) => item.catalogueKind)).toEqual(['tee', 'reducer']);
  });

  it('a 90 turning along the level or from a fall to the level sweeps (long); into a drop or on a pumped riser it is short; a 45 is a 45', () => {
    const along = v(1, 0, 0); const across = v(0, 1, 0); const down = v(0, 0, -1); const up = v(0, 0, 1);
    expect(bendFitting('bs-en-1329', '32', along, across, 90).part?.catalogueKind).toBe('bend-90-long');
    expect(bendFitting('bs-en-1329', '32', down, along, 90).part?.catalogueKind).toBe('bend-90-long');
    expect(bendFitting('bs-en-1329', '32', along, down, 90).part?.catalogueKind).toBe('bend-90-short');
    // A pumped riser: up into it, over at its top.
    expect(bendFitting('bs-en-1329', '32', along, up, 90).part?.catalogueKind).toBe('bend-90-short');
    expect(bendFitting('bs-en-1329', '32', up, along, 90).part?.catalogueKind).toBe('bend-90-short');
    expect(bendFitting('bs-en-1329', '32', along, v(Math.SQRT1_2, 0, -Math.SQRT1_2), 45)).toMatchObject({ kind: 'elbow-45', part: { catalogueKind: 'bend-45' } });
  });

  it('cuts the pipe between two fittings to their laying lengths, and packs the pieces into stock lengths', () => {
    const bend = catalogPart('bs-en-1329', 'bend-90-short', '32')!;
    const spec = {
      routeNodes3d: [v(0, 0, 2600), v(1000, 0, 2600), v(1000, 1000, 2600)], nominalSize: '32', drainHoseLengthMm: 0,
      fittings: [{ id: 'b', kind: 'elbow-90' as const, point: v(1000, 0, 2600), nominalSize: '32', outerDiameterMm: 32, part: bend }],
    };
    const pieces = drainCutPieces(spec);
    expect(pieces.map((piece) => piece.cutMm)).toEqual([1000 - bend.zRunMm, 1000 - bend.zRunMm]);
    expect(pieces.every((piece) => piece.fits)).toBe(true);
    expect(stockLengthsFor([2000, 1500, 1500, 1000], 3000)).toBe(2);
    expect(stockLengthsFor([2000, 1500, 1200, 900, 400], 3000)).toBe(3);
    expect(leastFittingSpacingMm({ zMm: 11, socketDepthMm: 23 }, { zMm: 11, socketDepthMm: 23 })).toBe(68);
  });
});

describe('a leg too short for its two bends is taken out', () => {
  // A pumped unit: port, riser foot 150 mm out (+y), riser top; `least` 105 mm between two turns.
  const port = v(0, 0, 2624); const foot = v(0, 150, 2624); const top = v(0, 150, 2850);

  it('at a riser top, back over the hose: the riser moves back along the stub', () => {
    const points = [port, foot, top, v(0, 125, 2850), v(3000, 125, 2820), v(3000, 125, 2650)];
    expect(relieveShortJogs(points, 105, { leastStubMm: 60 })).toEqual([port, v(0, 125, 2624), v(0, 125, 2850), v(3000, 125, 2820), v(3000, 125, 2650)]);
    // Not to leave the stub shorter than the nearest riser foot: kept as it is (the check names it).
    const tight = [port, v(0, 100, 2624), v(0, 100, 2850), v(0, 40, 2850), v(3000, 40, 2820), v(3000, 40, 2650)];
    expect(relieveShortJogs(tight, 105, { leastStubMm: 60 })).toEqual(tight);
  });

  it('after a riser, the run moves across; a 45 degree leg beyond it keeps its angle and its far end', () => {
    const points = [port, foot, top, v(25, 150, 2850), v(25, 3000, 2820), v(175, 3150, 2818), v(175, 3150, 2650)];
    const out = relieveShortJogs(points, 105, { leastStubMm: 60 });
    // (The stretch it changed falls evenly from the riser's top to the 45's end: its corner keeps no level of its own.)
    const expected = [port, foot, top, v(0, 2975, 2850 - 32 * (2825 / (2825 + 175 * Math.SQRT2))), v(175, 3150, 2818), v(175, 3150, 2650)];
    expect(out).toHaveLength(expected.length);
    out.forEach((point, index) => {
      for (const axis of ['x', 'y', 'z'] as const) expect(point[axis], `point ${index} ${axis}`).toBeCloseTo(expected[index]![axis], 6);
    });
  });

  it('a repair is made only where its new legs are clear; where moving the run is not, the corner is cut at 45 degrees', () => {
    const points = [v(0, -1000, 2860), v(0, 0, 2850), v(1000, 0, 2840), v(1000, 75, 2839), v(1000, 75, 2700)];
    // Another drain along y = 75: the run may not move onto it.
    const clear = (legs: ReadonlyArray<readonly [Point3, Point3]>) => legs.every(([a, b]) => !(Math.abs(a.y - 75) < 1 && Math.abs(b.y - 75) < 1 && Math.abs(b.x - a.x) > 500));
    // With no 45 degree cut offered: the run moves away instead, the jog lengthened to 105. The stretch falls evenly
    // again (kept at its 1 mm, the jog lengthened to 105 mm would fall 0.95 %, under the least).
    const close = (out: ReadonlyArray<Point3>, expected: ReadonlyArray<Point3>) => {
      expect(out).toHaveLength(expected.length);
      out.forEach((point, index) => {
        for (const axis of ['x', 'y', 'z'] as const) expect(point[axis], `point ${index} ${axis}`).toBeCloseTo(expected[index]![axis], 6);
      });
    };
    close(relieveShortJogs(points, 105, { clear }), [
      v(0, -1000, 2860), v(0, -30, 2860 - 21 * (970 / 2075)), v(1000, -30, 2860 - 21 * (1970 / 2075)), v(1000, 75, 2839), v(1000, 75, 2700),
    ]);
    const out = relieveShortJogs(points, 105, { clear, leastDiagonalMm: 82 });
    close(out, [v(0, -1000, 2860), v(0, 0, 2850), v(925, 0, 2850 - 11 * (925 / (925 + 75 * Math.SQRT2))), v(1000, 75, 2839), v(1000, 75, 2700)]);
    // Nothing clear: kept as it is (the check names the gap).
    expect(relieveShortJogs(points, 105, { clear: () => false, leastDiagonalMm: 82 })).toEqual(points);
  });

  it('where taking the jog out is not clear and it is too short to cut at 45 degrees, the run moves away: the jog lengthened', () => {
    // Riser top, a 54 mm jog back over a 100 mm stub (the stub may not go below 60), a run along +x, a leg beyond along +y.
    const points = [port, v(0, 100, 2624), v(0, 100, 2850), v(0, 46, 2849), v(3000, 46, 2820), v(3000, 400, 2815), v(3000, 400, 2650)];
    // Something along y = 100 (the run may not come back onto the riser's line).
    const clear = (legs: ReadonlyArray<readonly [Point3, Point3]>) => legs.every(([a, b]) => !(Math.abs(a.y - 100) < 1 && Math.abs(b.y - 100) < 1 && Math.abs(b.x - a.x) > 500));
    const out = relieveShortJogs(points, 105, { leastStubMm: 60, leastDiagonalMm: 82, clear });
    // (From the riser's top to the last corner, evenly: 0.997 %, the stretch's own fall.)
    const expected = [[0, 0, 2624], [0, 100, 2624], [0, 100, 2850], [0, -5, 2850 - 35 * (105 / 3510)], [3000, -5, 2850 - 35 * (3105 / 3510)], [3000, 400, 2815], [3000, 400, 2650]];
    expect(out).toHaveLength(expected.length);
    out.forEach((point, index) => {
      (['x', 'y', 'z'] as const).forEach((axis, k) => expect(point[axis], `point ${index} ${axis}`).toBeCloseTo(expected[index]![k]!, 6));
    });
  });

  it('after a riser with no leg beyond the run to meet, the corner after the jog is cut at 45 degrees', () => {
    const points = [port, foot, top, v(60, 150, 2850), v(60, 3000, 2820), v(60, 3000, 2650)];
    const out = relieveShortJogs(points, 105, { leastStubMm: 60, leastDiagonalMm: 82 });
    const expected = [port, foot, top, v(60, 210, 2850 - 30 * ((60 * Math.SQRT2) / (60 * Math.SQRT2 + 2790))), v(60, 3000, 2820), v(60, 3000, 2650)];
    expect(out).toHaveLength(expected.length);
    out.forEach((point, index) => {
      for (const axis of ['x', 'y', 'z'] as const) expect(point[axis], `point ${index} ${axis}`).toBeCloseTo(expected[index]![axis], 6);
    });
  });

  it('a short last leg after a drop into a junction: the drop slides back along the run before it', () => {
    const points = [v(0, 0, 2850), v(1000, 0, 2840), v(1100, 0, 2839), v(1100, 0, 2655), v(1191, 0, 2654)];
    expect(relieveShortJogs(points, 105)).toEqual([v(0, 0, 2850), v(1000, 0, 2840), v(1086, 0, 2839), v(1086, 0, 2655), v(1191, 0, 2654)]);
  });

  it('a branch ends straight over its main: no bend in plan before its drop into the tee', () => {
    const result = run(scene());
    for (const element of result.elementsToAdd) {
      const nodes = readCondensatePipeSpec(element).routeNodes3d;
      for (let index = 1; index < nodes.length; index += 1) {
        const dx = Math.abs(nodes[index]!.x - nodes[index - 1]!.x); const dy = Math.abs(nodes[index]!.y - nodes[index - 1]!.y);
        expect(Math.min(dx, dy), `${element.id} leg ${index}`).toBeLessThan(1);
      }
    }
  });
});

describe('a drain network from standard fittings', () => {
  it('joins each branch with a tee from the top, the branch dropping into it plumb; every bend, tee and cap a catalogue part', () => {
    const result = run(scene());
    expect(result.metrics.unitsConnected).toBe(3);
    const specs = result.elementsToAdd.map((element) => readCondensatePipeSpec(element));
    expect(specs.some((spec) => spec.fittings.some((fitting) => fitting.kind === 'wye'))).toBe(false);
    const branches = specs.filter((spec) => spec.fittings.some((fitting) => fitting.kind === 'tee'));
    expect(branches.length).toBeGreaterThanOrEqual(1);
    for (const spec of branches) {
      const tee = spec.fittings.find((fitting) => fitting.kind === 'tee')!;
      expect(tee.branchAxis).toEqual({ x: 0, y: 0, z: 1 });
      expect(tee.part?.catalogueKind === 'tee' || tee.part?.catalogueKind === 'reducing-tee').toBe(true);
      // Into the tee's top: the branch's last leg is plumb, above the main's centre.
      const nodes = spec.routeNodes3d;
      const last = nodes[nodes.length - 1]!; const before = nodes[nodes.length - 2]!;
      expect(Math.hypot(last.x - before.x, last.y - before.y)).toBeLessThan(1);
      expect(before.z).toBeGreaterThan(last.z);
      expect(last.z).toBeGreaterThanOrEqual(tee.point.z + tee.outerDiameterMm / 2 - 0.5);
    }
    for (const spec of specs) {
      for (const fitting of spec.fittings) {
        if (fitting.kind === 'elbow-90' || fitting.kind === 'elbow-45' || fitting.kind === 'tee' || fitting.kind === 'cleanout' || fitting.kind === 'socket') {
          expect(fitting.part, `${fitting.kind} at ${fitting.id}`).toBeDefined();
          expect(fitting.part!.maker).toBe('Nicoll (Aliaxis)');
        }
      }
    }
  });

  it('leaves no two fittings closer than a pipe between them allows; the checks agree', () => {
    const result = run(scene());
    const pipes = result.elementsToAdd.filter((element) => element.type === 'condensate-pipe');
    const cuts = drainCutPiecesByPipe(pipes.map((pipe) => ({ id: pipe.id, spec: readCondensatePipeSpec(pipe) })));
    for (const [id, pieces] of cuts) for (const piece of pieces) expect(piece.fits, `${id}: ${piece.visibleMm} mm`).toBe(true);
    const report = validateCondensateNetwork([...scene(), ...result.elementsToAdd], { settings: resolveCondensateSettings({}), routingSettings: DEFAULT_PIPE_ROUTING_SETTINGS });
    expect(report.issues.filter((issue) => issue.code === 'CD_FITTING_GAP')).toEqual([]);
  });

  it('a coupler at each stock length along a long straight', () => {
    const result = run(scene(), { pipeStockLengthMm: 1000 });
    const sockets = result.elementsToAdd.flatMap((element) => readCondensatePipeSpec(element).fittings.filter((fitting) => fitting.kind === 'socket'));
    expect(sockets.length).toBeGreaterThan(3);
    expect(sockets.every((socket) => socket.part?.catalogueKind === 'socket')).toBe(true);
  });

  it('lists what is bought: the parts by maker, the stock lengths the cut pieces are packed into', () => {
    const result = run(scene());
    const rows = buildCondensateBom([...scene(), ...result.elementsToAdd], resolveCondensateSettings({}));
    const descriptions = rows.map((row) => row.description);
    expect(descriptions.some((text) => /tee \(branch from the top\) \(Nicoll \(Aliaxis\) XTS\)/.test(text))).toBe(true);
    expect(descriptions.some((text) => /^90° bend/.test(text))).toBe(true);
    expect(descriptions.some((text) => /stock lengths \(3 m, cut pieces packed\)/.test(text))).toBe(true);
    expect(descriptions.some((text) => /cut pieces \(\d+ to \d+ mm\)/.test(text))).toBe(true);
    expect(descriptions.some((text) => /wye/i.test(text))).toBe(false);
  });

  it('the drains in the project’s bill of materials, under Drainage', () => {
    const result = run(scene());
    const drains = buildCondensateBom([...scene(), ...result.elementsToAdd], resolveCondensateSettings({}));
    const rows = condensateBomAsProjectRows(drains);
    expect(rows).toHaveLength(drains.length);
    expect(rows.every((row) => row.category === 'Drainage')).toBe(true);
    const lengths = rows.find((row) => /stock lengths/.test(row.description))!;
    expect(lengths.unit).toBe('no.');
    expect(rows.find((row) => /Equal tee/.test(row.description))).toMatchObject({ basis: 'Drain fittings as drawn', unit: 'no.' });
  });

  it('draws the tee, its branch up, in 3D', () => {
    const result = run(scene());
    const branch = result.elementsToAdd.find((element) => readCondensatePipeSpec(element).fittings.some((fitting) => fitting.kind === 'tee'))!;
    const mesh = buildHvacElementMesh(branch, { allElements: [...scene(), ...result.elementsToAdd] }) as THREE.Object3D;
    const names: string[] = [];
    mesh.traverse((child) => names.push(child.name));
    expect(names).toContain('condensate-fitting-tee');
    expect(names).toContain('condensate-fitting-tee-branch');
  });

  it('wyes and long bends, when asked: as before, no catalogue parts', () => {
    const result = run(scene(), { fittingSet: 'wyes' });
    const fittings = result.elementsToAdd.flatMap((element) => readCondensatePipeSpec(element).fittings);
    expect(fittings.some((fitting) => fitting.kind === 'wye')).toBe(true);
    expect(fittings.some((fitting) => fitting.kind === 'tee' || fitting.kind === 'socket')).toBe(false);
    expect(fittings.every((fitting) => fitting.part === undefined)).toBe(true);
  });
});
