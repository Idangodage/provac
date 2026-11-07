import { describe, expect, it } from 'vitest';

import { condensateLabelRequests, previewUnitTagText, runFallText, turnTagText } from '../condensate/condensatePlanLabels';
import { tagBoxesOverlap } from '../duct/ductTagLayout';

import { compactUnitName, layoutPlanLabels, placesAlong, placesAround, planTagBox } from './planLabelLayout';

const k = 0.05;

describe('the plan label placer', () => {
  it('places the most important first, each clear of the others and of obstacles, else leaves it out', () => {
    const at = { x: 1000, y: 1000 };
    const placed = layoutPlanLabels([
      { id: 'low', text: 'IL 2416', priority: 10, places: [{ point: at, angleDeg: 0 }] },
      { id: 'high', text: 'FDU224KXZE1 · pump +420 mm', priority: 50, places: [{ point: at, angleDeg: 0 }] },
      { id: 'moves', text: 'CD 32 · 1:81 →', priority: 30, places: placesAround(at, k, 22, 90) },
    ], k);
    expect(placed.map((label) => label.id)).toEqual(['high', 'moves']);
    expect(tagBoxesOverlap(placed[0]!.box, placed[1]!.box)).toBe(false);
  });

  it('keeps a label wholly inside the visible plan', () => {
    // At k 0.05 the label is about 3.4 m long: by the edge it would be cut, in the middle it fits.
    const visible = { minX: 0, minY: 0, maxX: 10000, maxY: 10000 };
    const placed = layoutPlanLabels([
      { id: 'edge', text: 'A long label near the edge', priority: 1, places: [{ point: { x: 9990, y: 5000 }, angleDeg: 0 }, { point: { x: 5000, y: 5000 }, angleDeg: 0 }] },
    ], k, { visible });
    expect(placed[0]!.point).toEqual({ x: 5000, y: 5000 });
  });

  it('sizes a tag as it is drawn and keeps the text upright along a straight', () => {
    const box = planTagBox({ x: 0, y: 0 }, 0, 'CD 32 · 1:81 →', k);
    expect(box.halfAcross * k).toBeCloseTo(9, 5);
    expect(placesAlong({ x: 1000, y: 0 }, { x: 0, y: 0 })[0]!.angleDeg).toBe(0);
  });
});

describe('the drain overlay\'s tags', () => {
  it('name units by their model code and say only what is unusual in a preview', () => {
    expect(compactUnitName('MHI 4-Way Cassette — FDT28KXZE1 (3D)')).toBe('FDT28KXZE1');
    expect(compactUnitName('MHI Ducted High Static — FDU224KXZE1')).toBe('FDU224KXZE1');
    expect(compactUnitName('Office unit')).toBe('Office unit');
    const unit = { unitId: 'u', label: 'MHI Ducted High Static — FDU224KXZE1', start: { x: 0, y: 0 } };
    expect(previewUnitTagText({ ...unit, status: 'pumped', liftMm: 420 })).toBe('FDU224KXZE1 · pump +420 mm');
    expect(previewUnitTagText({ ...unit, status: 'gravity' })).toBeNull();
    expect(turnTagText({ label: 'MHI 4-Way Cassette — FDT28KXZE1 (3D)', angleDeg: 180 })).toBe('FDT28KXZE1 · turned 180°');
  });

  it('give a drain\'s fall tag the fall of the straight it sits on, the arrow downstream', () => {
    const run = { a: { x: 4000, y: 0 }, b: { x: 0, y: 0 }, zA: 2500, zB: 2450, lengthMm: 4000, slopePercent: 1.25 };
    expect(runFallText('32', run)).toBe('CD 32 · 1:80 ←');
    const requests = condensateLabelRequests({
      k, showDetail: true, showFallTags: true, showLevelTags: false,
      committed: [{ view: { id: 'cd1', spec: { nominalSize: '32' }, runs: [run], levelTags: [] } as never, selected: false }],
      editViews: [], previewViews: [], gullies: [], previewUnits: [], turns: [],
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.places[0]!.text).toBe('CD 32 · 1:80 ←');
  });
});
