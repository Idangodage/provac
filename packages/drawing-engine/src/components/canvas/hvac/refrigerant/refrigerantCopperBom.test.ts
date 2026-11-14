// Phase 1 part 3 (14 November 2026): the copper a project's refrigerant pipework is bought as: hard lengths with
// couplings, soft coils (each line one piece, fewest coils, offcuts), socket elbows, flare nuts, brazed joints, branch
// kits by model, insulation by size and wall.
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';
import type { PipeRouteNode3D } from '../pipeRoute3d';

import { copperSizeLabel, copperTakeoff, copperTradeSizeMm, packIntoStock, refrigerantCopperBomRows } from './refrigerantCopperBom';

let serial = 0;
const line = (nodes: PipeRouteNode3D[], properties: Record<string, unknown> = {}): HvacElement => ({
  id: `pipe-${serial++}`, type: 'refrigerant-pipe', label: 'Gas Pipe', position: { x: 0, y: 0 }, width: 100, depth: 100, height: 50,
  elevation: 2000, rotation: 0, mountType: 'ceiling', supplyZoneRatio: 0,
  properties: {
    lineKind: 'gas', pipeDiameterMm: 15.88, outerDiameterMm: 65.88, insulationThicknessMm: 25,
    routePoints: nodes.map(({ x, y }) => ({ x, y })), routeNodes3d: nodes, segmentMaterials: nodes.slice(1).map(() => 'hard'), ...properties,
  },
} as unknown as HvacElement);
const soft = (lengthMm: number, properties: Record<string, unknown> = {}) => line([{ x: 0, y: 0, z: 2600 }, { x: lengthMm, y: 0, z: 2600 }],
  { softCopper: true, fieldBendConstruction: 'formed-tube', segmentMaterials: ['flexible'], pipeDiameterMm: 9.52, outerDiameterMm: 59.52, ...properties });
/** 2 m along x, up 600, 3 m along y: two 90 degree socket elbows. */
const ELBOWED: PipeRouteNode3D[] = [{ x: 0, y: 0, z: 2600 }, { x: 2000, y: 0, z: 2600 }, { x: 2000, y: 0, z: 3200 }, { x: 2000, y: 3000, z: 3200 }];
const row = (rows: ReturnType<typeof refrigerantCopperBomRows>, description: RegExp, size?: string) =>
  rows.find((item) => description.test(item.description) && (size === undefined || item.size === size));

describe('copper as it is bought', () => {
  it('packs pieces into stock lengths, longest first, and names a tube size with its inch size', () => {
    expect(packIntoStock([4000, 3000, 2000, 1500, 1000], 5800)).toEqual({ stocks: 3, offcutsMm: [300, 800, 4800] });
    expect(copperSizeLabel(9.52)).toBe('Ø9.52 (3/8″)');
    expect(copperSizeLabel(15.88)).toBe('Ø15.88 (5/8″)');
    // One size however it was worked out (3/8 in is 9.525 mm; 3/4 in in floating point 19.049999…).
    expect(copperTradeSizeMm(9.525)).toBe(9.52);
    expect(copperTradeSizeMm(19.049999999999997)).toBe(19.05);
    expect(copperTradeSizeMm(18)).toBe(18);
  });

  it('hard tube: the pieces between socket elbows cut from 5.8 m lengths; the elbows and their brazed joints', () => {
    const scene = [line(ELBOWED)];
    const [take] = copperTakeoff(scene);
    expect(take).toMatchObject({ soft: false, elbows90: 2, elbows45: 0, formedBends: 0, tubeOdMm: 15.88 });
    expect(take!.piecesMm).toHaveLength(3);
    // (Along the elbows' arcs: a little shorter than the square corners' 5.6 m.)
    expect(take!.lengthMm).toBeGreaterThan(5550);
    expect(take!.lengthMm).toBeLessThan(5600);
    const rows = refrigerantCopperBomRows(scene);
    expect(row(rows, /^Hard copper tube, straight lengths/)).toMatchObject({ quantity: 1, basis: expect.stringMatching(/^Lengths of 5\.8 m: 3 pieces/) });
    expect(row(rows, /^Hard copper tube, drawn/)?.quantity).toBeCloseTo(5.6, 1);
    expect(row(rows, /^Socket elbow 90°/, 'Ø15.88 (5/8″)')?.quantity).toBe(2);
    expect(row(rows, /^Brazed joints/)?.quantity).toBe(4);
    // (The model insulates no thinner than an inch.)
    expect(row(rows, /insulation, 25\.4 mm \(1″\) wall/)).toMatchObject({ category: 'Insulation', size: 'Ø15.88 (5/8″)' });
  });

  it('a straight longer than a length: whole lengths joined by couplings', () => {
    const rows = refrigerantCopperBomRows([line([{ x: 0, y: 0, z: 2600 }, { x: 13000, y: 0, z: 2600 }])]);
    expect(row(rows, /^Hard copper tube, straight lengths/)?.quantity).toBe(3);
    expect(row(rows, /^Coupling/)?.quantity).toBe(2);
    expect(row(rows, /^Brazed joints/)?.quantity).toBe(4);
    // Lengths of 3 m instead (Route defaults): five lengths, four couplings.
    const shorter = refrigerantCopperBomRows([line([{ x: 0, y: 0, z: 2600 }, { x: 13000, y: 0, z: 2600 }])], { softCoilLengthMm: 15000, hardStockLengthMm: 3000 });
    expect(row(shorter, /^Hard copper tube, straight lengths/)).toMatchObject({ quantity: 5, basis: expect.stringMatching(/^Lengths of 3 m/) });
    expect(row(shorter, /^Coupling/)?.quantity).toBe(4);
  });

  it('soft tube: each line one piece, packed into fewest coils, the offcuts listed; a line longer than a coil named', () => {
    const rows = refrigerantCopperBomRows([soft(7000), soft(6000), soft(5000)]);
    const coils = row(rows, /^Soft copper tube, coils/, 'Ø9.52 (3/8″)');
    expect(coils?.quantity).toBe(2);
    expect(coils?.basis).toMatch(/^Coils of 15 m: 3 soft lines, each one piece without a joint/);
    expect(coils?.basis).toMatch(/offcuts 10 m, 2 m/);
    expect(row(rows, /^Socket elbow/)).toBeUndefined();
    const long = refrigerantCopperBomRows([soft(16000)]);
    expect(row(long, /longer than a coil/)).toMatchObject({ category: 'Issues', quantity: 1, basis: 'Coils of 15 m; longest line 16 m' });
    expect(row(long, /^Soft copper tube, coils/)?.quantity).toBe(2);
  });

  it('branch kits by the maker\'s box: a gas kit and a liquid kit at one split are one box', () => {
    const kit = (id: string, lineKind: 'gas' | 'liquid' | undefined, x: number) => ({
      id, type: 'refrigerant-branch-kit', label: id, modelLabel: lineKind ? `DIS-22-1G ${lineKind === 'gas' ? 'Gas' : 'Liquid'}` : 'DIS-22-1G', subtype: 'dis-22-1g',
      position: { x, y: 1000 }, width: 441, depth: 170, height: 120, elevation: 2500, rotation: 0, mountType: 'ceiling', supplyZoneRatio: 0,
      properties: { branchKitType: 'dis-22-1g', ...(lineKind ? { branchKitLineKind: lineKind } : {}) },
    }) as unknown as HvacElement;
    const rows = refrigerantCopperBomRows([kit('g1', 'gas', 0), kit('l1', 'liquid', 0), kit('g2', 'gas', 3000), kit('l2', 'liquid', 3000), kit('both', undefined, 6000)]);
    expect(rows.filter((item) => item.category === 'Branch kits')).toEqual([expect.objectContaining({ description: 'Branch kit DIS-22-1G', quantity: 3 })]);
  });

  it('a flare nut where a line meets an indoor unit; brazed where it meets an outdoor unit', () => {
    const indoor = { id: 'iu-1', type: 'ceiling-cassette-ac', category: 'indoor-unit', position: { x: 0, y: 0 }, width: 950, depth: 950, height: 272,
      elevation: 2400, rotation: 0, mountType: 'ceiling', supplyZoneRatio: 0.5, properties: {} } as unknown as HvacElement;
    const outdoor = { ...indoor, id: 'odu-1', type: 'outdoor-unit', category: 'outdoor-unit' } as unknown as HvacElement;
    const at = (sourceElementId: string, x: number) => ({ portPoint: { x, y: 0 }, direction: { x: 1, y: 0 }, elevationMm: 2600, connectionKind: 'unit-port', sourceElementId });
    const pipe = line([{ x: 0, y: 0, z: 2600 }, { x: 4000, y: 0, z: 2600 }], { startConnection: at('odu-1', 0), endConnection: at('iu-1', 4000) });
    const [take] = copperTakeoff([indoor, outdoor, pipe]);
    expect(take).toMatchObject({ flareEnds: 1, brazedEnds: 1, sharedEnds: 0 });
    const rows = refrigerantCopperBomRows([indoor, outdoor, pipe]);
    expect(row(rows, /^Flare nut at an indoor unit/, 'Ø15.88 (5/8″)')?.quantity).toBe(1);
    expect(row(rows, /^Brazed joints/)?.quantity).toBe(1);
  });
});
