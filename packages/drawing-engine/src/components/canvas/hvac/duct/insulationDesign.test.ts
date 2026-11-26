/**
 * How thick a cold duct's insulation has to be to stay dry (docs/hvac-duct-insulation.md, part 2): ASHRAE Fundamentals
 * ch. 23, eq. 14, worked by hand here.
 */
import { describe, expect, it } from 'vitest';

import { DUCT_AIR_C, dewPointC, dryStockMm, dryThicknessMm, NBR_STOCK_MM, VOID_AIR } from './insulationDesign';

describe("the air's dew point", () => {
  it('as the psychrometric tables give it', () => {
    expect(dewPointC({ tempC: 28, rhPercent: 80 })).toBeCloseTo(24.2, 1);
    expect(dewPointC({ tempC: 24, rhPercent: 50 })).toBeCloseTo(12.9, 1);
    expect(dewPointC({ tempC: 28, rhPercent: 100 })).toBeCloseTo(28, 6);
  });
});

describe('the least thickness that keeps a duct dry', () => {
  it('is the conductivity over the surface coefficient, by how far the air is over its dew point', () => {
    // 28 °C and 80 %: dew point 24.22. Supply at 13: 0.036 / 6.8 × (24.22 − 13) / (28 − 24.22) = 15.7 mm.
    expect(dryThicknessMm(DUCT_AIR_C.supply, VOID_AIR)).toBeGreaterThan(15);
    expect(dryThicknessMm(DUCT_AIR_C.supply, VOID_AIR)).toBeLessThan(16.2);
    // Return at 24, just under the dew point: next to nothing.
    expect(dryThicknessMm(DUCT_AIR_C.return, VOID_AIR)).toBeLessThan(1);
    // A duct warmer than the dew point needs none; air at its dew point, no thickness would do.
    expect(dryThicknessMm(20, { tempC: 24, rhPercent: 50 })).toBe(0);
    expect(dryThicknessMm(13, { tempC: 28, rhPercent: 100 })).toBe(Number.POSITIVE_INFINITY);
  });

  it('a stock sheet at or over it', () => {
    expect([dryStockMm('supply'), dryStockMm('return')]).toEqual([19, 13]);
    // Damper air wants more: 90 % about 39 mm (the next sheet, 40), 95 % more than any sheet.
    expect(dryStockMm('supply', { tempC: 28, rhPercent: 90 })).toBe(40);
    expect(dryStockMm('supply', { tempC: 28, rhPercent: 95 })).toBeNull();
    expect([...NBR_STOCK_MM]).toEqual([13, 19, 25, 32, 40, 50]);
  });
});
