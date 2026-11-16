// The packaged, rooftop and split checks (16 November 2026, C4): isolators against their ratings, split pairing and
// lines (their units, length, rise, size), a trap against its fan, a proposed outlet, a run through a unit's clearance.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { planSplitLines } from '../split/splitRefrigerantPlanner';

import { packagedCheckReport } from './packagedChecks';

const ROOF = 4000;
const OPTIONS = { trapSealMarginMm: 25 };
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

const codes = (scene: readonly HvacElement[]) => packagedCheckReport(scene, OPTIONS).issues.map((issue) => issue.code);

function splitPair(outdoor = '38aumz07', indoor = '40rum07', at = { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } }) {
  const cu = placed('cu', `split-cu-${outdoor}`, at.cu, { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-1' } });
  const ahu = placed('ahu', `split-ahu-${indoor}`, at.ahu, { properties: { splitSystemTag: 'SS-1' } });
  return { cu, ahu };
}

/** A packaged unit with no maker's data: its weight from its capacity (20 kg per kW), on neoprene mounts. */
function bareUnit(capacityKw: number | null): HvacElement {
  return {
    id: 'rtu', type: 'packaged-ac', category: 'packaged-unit', position: { x: 0, y: 0 }, rotation: 0, width: 2000, depth: 1200, height: 1100, elevation: ROOF + 450,
    mountType: 'floor', label: 'RTU-1', supplyZoneRatio: 0.5,
    properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedIsolation: 'neoprene-mount', ...(capacityKw !== null ? { capacityKw } : {}) },
  } as unknown as HvacElement;
}

describe('isolators against their ratings', () => {
  it('overloaded: each one\'s share and the compressor end\'s quarter over the series\' largest rating', () => {
    const report = packagedCheckReport([bareUnit(2000)], OPTIONS);
    const issue = report.issues.find((each) => each.code === 'PK_ISOLATOR_LOAD');
    expect(issue).toBeDefined();
    expect(issue!.message).toMatch(/carry \d+ kg each, \d+ kg at the heavier compressor end: over the \d+ kg the largest of its .+ is rated for\./);
    expect(codes([bareUnit(20)])).not.toContain('PK_ISOLATOR_LOAD');
  });

  it('no weight: not chosen by load, said', () => {
    expect(codes([bareUnit(null)])).toContain('PK_ISOLATOR_WEIGHT');
  });
});

describe('a split system and its lines', () => {
  it('each unit without its partner; a pair without lines; then none once Auto route has laid them', () => {
    const { cu, ahu } = splitPair();
    expect(codes([cu])).toContain('SPLIT_UNPAIRED');
    expect(codes([ahu])).toContain('SPLIT_UNPAIRED');
    expect(codes([cu, ahu])).toContain('SPLIT_NO_LINES');
    const lines = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 20000, 12000)] }).elementsToAdd;
    const after = packagedCheckReport([cu, ahu, ...lines], OPTIONS).issues.filter((issue) => issue.code.startsWith('SPLIT_'));
    expect(after).toEqual([]);
  });

  it('a line whose units are gone', () => {
    const { cu, ahu } = splitPair();
    const lines = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 20000, 12000)] }).elementsToAdd;
    expect(codes([cu, ...lines])).toContain('SPLIT_LINE_ENDS');
  });

  it('a line made smaller by hand: not the maker\'s size for its run, and its fix', () => {
    const { cu, ahu } = splitPair();
    const lines = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 20000, 12000)] }).elementsToAdd;
    const suction = lines.find((line) => (line.properties.splitLine as { line: string }).line === 'suction')!;
    const smaller = { ...suction, properties: { ...suction.properties, pipeDiameterMm: 15.88, nominal_diameter_mm: 15.88 } } as HvacElement;
    const issue = packagedCheckReport([cu, ahu, smaller, ...lines.filter((line) => line !== suction)], OPTIONS).issues.find((each) => each.code === 'SPLIT_LINE_SIZE');
    expect(issue?.fix).toEqual({ kind: 'set-pipe-diameter', diameterMm: 22.23, lineKind: 'gas' });
  });

  it('the condensing unit too far above its air handler for the maker', () => {
    // 38AUM: 60 m above at most; this one 64 m up (a tower's roof over a plant room at its foot).
    const { cu, ahu } = splitPair();
    const high = { ...cu, elevation: ROOF + 64000, properties: { ...cu.properties, packagedBaseTopMm: ROOF + 63390 } } as HvacElement;
    const lines = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 20000, 12000)] }).elementsToAdd;
    expect(codes([high, ahu, ...lines])).toContain('SPLIT_LINE_RISE');
  });
});

describe('a rooftop unit\'s drain', () => {
  const unit = placed('rtu', DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.type === 'packaged-ac')!.id, { x: 3000, y: 3000 },
    { elevation: ROOF + 450, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF } });
  const outlet = {
    id: 'rd-1', type: 'condensate-gully', category: 'accessory', position: { x: 9000, y: 3000 }, rotation: 0, width: 200, depth: 200, height: 50, elevation: ROOF, mountType: 'floor',
    label: 'RD-1', supplyZoneRatio: 0.5, properties: { terminationKind: 'roof-drain', inletElevationMm: ROOF, proposedBy: 'auto-route', proposedFor: 'rtu' },
  } as unknown as HvacElement;
  const drain = (trapMm: number) => ({
    id: 'cd-1', type: 'condensate-pipe', category: 'accessory', position: { x: 4000, y: 3000 }, rotation: 0, width: 5000, depth: 40, height: 600, elevation: ROOF, mountType: 'ceiling',
    label: 'CD 32', supplyZoneRatio: 0.5,
    properties: {
      routeNodes3d: [{ x: 4300, y: 3000, z: ROOF + 600 }, { x: 4600, y: 3000, z: ROOF + 600 }, { x: 4600, y: 3000, z: ROOF + 150 }, { x: 9000, y: 3000, z: ROOF + 100 }],
      outerDiameterMm: 32, innerDiameterMm: 28, insulationThicknessMm: 0,
      drainEnd: { kind: 'gully', gullyId: 'rd-1', point: { x: 9000, y: 3000 }, z: ROOF },
      fittings: [{ id: 't', kind: 'p-trap', point: { x: 4400, y: 3000, z: ROOF + 600 }, axis: { x: 1, y: 0, z: 0 }, nominalSize: '32', outerDiameterMm: 32, note: `${trapMm}` }],
      condensateNetwork: { version: 1, networkId: 'surface-rtu', gullyId: 'rd-1', unitIds: ['rtu'], signature: '' },
    },
  } as unknown as HvacElement);

  it('its trap shallower than its fan now asks: re-run; deep enough: nothing', () => {
    const shallow = packagedCheckReport([unit, outlet, drain(10)], OPTIONS).issues.find((issue) => issue.code === 'PK_TRAP_DEPTH');
    expect(shallow?.fix).toEqual({ kind: 'regenerate-condensate' });
    expect(codes([unit, outlet, drain(500)])).not.toContain('PK_TRAP_DEPTH');
  });

  it('ending at a roof drain Auto route proposed: to check on the roof', () => {
    expect(codes([unit, outlet, drain(500)])).toContain('PK_DRAIN_OUTLET');
    const confirmed = { ...outlet, properties: { ...outlet.properties, proposedBy: undefined } } as HvacElement;
    expect(codes([unit, confirmed, drain(500)])).not.toContain('PK_DRAIN_OUTLET');
  });
});

describe('a run through another unit\'s clearance', () => {
  it('a split system\'s lines past another condensing unit\'s coil: said; clear of it: not', () => {
    const { cu, ahu } = splitPair();
    const lines = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 20000, 12000)] }).elementsToAdd;
    expect(codes([cu, ahu, ...lines])).not.toContain('PK_CLEARANCE');
    // Another condensing unit set right beside the pair's roof run: its coil's air path crossed.
    const run = lines[0]!.properties.routeNodes3d as Array<{ x: number; y: number; z: number }>;
    const onRoof = run.filter((node) => Math.abs(node.z - (ROOF + 300)) < 1);
    const [a, b] = [onRoof[1]!, onRoof[2]!];
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const alongX = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
    const other = placed('cu-2', 'split-cu-38aumz07', alongX ? { x: middle.x, y: middle.y + 950 } : { x: middle.x + 950, y: middle.y },
      { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-2' } });
    const issues = packagedCheckReport([cu, ahu, other, ...lines], OPTIONS).issues.filter((issue) => issue.code === 'PK_CLEARANCE');
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]!.message).toMatch(/cu-2/);
  });
});
