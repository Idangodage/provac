// Phase 2 part 1 (15 November 2026): the makers' data for air-cooled packaged and rooftop units.
import { describe, expect, it } from 'vitest';

import { availableStaticPa, PACKAGED_UNIT_SPECIFICATIONS, packagedSpecificationFor } from './packagedUnitSpecifications';

const specs = Object.values(PACKAGED_UNIT_SPECIFICATIONS);

describe('packaged and rooftop units: the makers\' data', () => {
  it('every unit names its source and gives capacity, airflow, static, casing and openings', () => {
    expect(specs.map((spec) => spec.modelCode).sort()).toEqual([
      '50TJM-18', '50TJM-24', '50TJM-28', '50TJM-34', 'IntelliPak-20', 'IntelliPak-30', 'IntelliPak-40', 'IntelliPak-50',
      'UATQ180CGXY1U', 'UATQ210CGXY1U', 'UATQ240CGXY1U', 'UATQ300CGXY1U',
    ]);
    for (const spec of specs) {
      expect(spec.sources.length, spec.modelCode).toBeGreaterThan(0);
      expect(spec.coolingKw, spec.modelCode).toBeGreaterThan(40);
      expect(spec.airflow.nominalLs, spec.modelCode).toBeGreaterThan(1000);
      expect(spec.esp.rangePa ?? spec.esp.standardDrive, spec.modelCode).toBeTruthy();
      expect(spec.openings.map((opening) => opening.kind).sort(), spec.modelCode).toEqual(['return', 'supply']);
    }
  });

  it('converts the makers\' figures: 5,300 cfm is 2,501 L/s, 0.4 in. wg is 100 Pa, 14 in. of curb is 357 mm', () => {
    const tjm = PACKAGED_UNIT_SPECIFICATIONS['50TJM-18']!;
    expect(tjm.airflow.nominalLs).toBe(2501);
    expect(tjm.esp.ratedPa).toBe(100);
    expect(PACKAGED_UNIT_SPECIFICATIONS['IntelliPak-30']!.curb?.heightMm).toBe(357);
    expect(PACKAGED_UNIT_SPECIFICATIONS['IntelliPak-30']!.casingMm).toEqual({ width: 2299, depth: 7350, height: 2210 });
  });

  it('each opening lies on its face, inside the casing; a base opening inside the curb', () => {
    for (const spec of specs) {
      const { width, depth, height } = spec.casingMm;
      for (const opening of spec.openings) {
        const label = `${spec.modelCode} ${opening.kind}`;
        if (opening.face === 'front') expect(opening.centre.y, label).toBeCloseTo(depth / 2, 6);
        if (opening.face === 'base') expect(opening.centre.z, label).toBe(0);
        const halfAlong = opening.widthMm / 2;
        if (opening.face === 'front' || opening.face === 'back') {
          expect(Math.abs(opening.centre.x) + halfAlong, label).toBeLessThanOrEqual(width / 2 + 1e-6);
          expect(opening.centre.z + opening.heightMm / 2, label).toBeLessThanOrEqual(height + 1e-6);
          expect(opening.centre.z - opening.heightMm / 2, label).toBeGreaterThanOrEqual(0);
        }
        if (opening.face === 'base') {
          const curb = spec.curb!;
          expect(Math.abs(opening.centre.x) + opening.widthMm / 2, label).toBeLessThanOrEqual(curb.widthMm / 2);
          expect(Math.abs(opening.centre.y - curb.centreY) + opening.heightMm / 2, label).toBeLessThanOrEqual(curb.lengthMm / 2);
        }
      }
      if (spec.configuration === 'downflow') expect(spec.curb, spec.modelCode).toBeDefined();
    }
  });

  it('marks what a maker does not publish: Daikin\'s openings and clearances, IntelliPak\'s nominal airflow', () => {
    const daikin = PACKAGED_UNIT_SPECIFICATIONS.UATQ240CGXY1U!;
    expect(daikin.openings.every((opening) => opening.basis === 'planning')).toBe(true);
    expect(daikin.clearancesMm.basis).toBe('planning');
    expect(PACKAGED_UNIT_SPECIFICATIONS['IntelliPak-40']!.airflow.nominalBasis).toBe('planning');
    expect(PACKAGED_UNIT_SPECIFICATIONS['50TJM-34']!.openings.every((opening) => opening.basis === 'published')).toBe(true);
  });

  it('the fan\'s available static at an airflow: the standard drive\'s range between table points, else the published range', () => {
    const tjm = PACKAGED_UNIT_SPECIFICATIONS['50TJM-18']!;
    // 5,000 cfm: 0.8-1.8 in. wg; 5,250 cfm halfway to 5,500 (0.6-1.6).
    expect(availableStaticPa(tjm, 2360)).toMatchObject({ basis: 'standard-drive', minPa: 199, maxPa: 448 });
    const half = availableStaticPa(tjm, (2360 + 2596) / 2)!;
    expect(half.minPa).toBeCloseTo((199 + 149) / 2, 0);
    expect(availableStaticPa(tjm, 3500)).toBeNull(); // past the table: no standard drive
    expect(availableStaticPa(PACKAGED_UNIT_SPECIFICATIONS.UATQ300CGXY1U!, 4000)).toEqual({ minPa: 50, maxPa: 500, basis: 'range' });
  });

  it('finds a placed unit\'s data by its model code', () => {
    expect(packagedSpecificationFor({ properties: { modelCode: '50TJM-24' } })?.nominalTons).toBe(19);
    expect(packagedSpecificationFor({ properties: { model: 'FDU280KXZE1' } })).toBeNull();
  });
});
