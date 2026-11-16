// Split systems' data (16 November 2026): every pair names an air handler and a condensing unit that exist, with the
// same circuits and size; the makers' line-size tables read as the pages print them.
import { describe, expect, it } from 'vitest';

import {
  SPLIT_AIR_HANDLERS,
  SPLIT_CONDENSING_UNITS,
  SPLIT_SYSTEM_PAIRS,
  splitLineSizes,
  splitPairFor,
  TUBE_OD_MM,
} from './splitSystemSpecifications';

describe('the split systems library', () => {
  it('six pairs from 6 to 20 TR, each air handler with the condensing unit the maker matches it with', () => {
    expect(SPLIT_SYSTEM_PAIRS.map((pair) => pair.nominalTons)).toEqual([6, 7.5, 10, 12.5, 15, 20]);
    for (const pair of SPLIT_SYSTEM_PAIRS) {
      const indoor = SPLIT_AIR_HANDLERS[pair.indoor]!;
      const outdoor = SPLIT_CONDENSING_UNITS[pair.outdoor]!;
      expect(indoor, pair.id).toBeDefined();
      expect(outdoor, pair.id).toBeDefined();
      // A two-circuit condensing unit needs a two-circuit (face-split) coil, and the other way round.
      expect(indoor.circuits, pair.id).toBe(outdoor.circuits);
      expect([indoor.nominalTons, outdoor.nominalTons], pair.id).toEqual([pair.nominalTons, pair.nominalTons]);
      expect(pair.sources.length, pair.id).toBeGreaterThan(0);
      expect(splitPairFor(pair.indoor)).toBe(pair);
      expect(splitPairFor(pair.outdoor)).toBe(pair);
    }
    expect(splitPairFor('50TJM-24')).toBeNull();
  });

  it('each air handler: its airflow range round its nominal, outlets within its top, its return in its front', () => {
    for (const unit of Object.values(SPLIT_AIR_HANDLERS)) {
      expect(unit.airflow.minLs, unit.modelCode).toBeLessThanOrEqual(unit.airflow.nominalLs);
      expect(unit.airflow.maxLs, unit.modelCode).toBeGreaterThanOrEqual(unit.airflow.nominalLs);
      expect(unit.supplyOutlets).toHaveLength(unit.casingMm.width > 2000 ? 2 : 1);
      for (const outlet of unit.supplyOutlets) {
        expect(outlet.centreX - outlet.widthMm / 2, unit.modelCode).toBeGreaterThan(0);
        expect(outlet.centreX + outlet.widthMm / 2, unit.modelCode).toBeLessThan(unit.casingMm.width);
        expect(outlet.depthMm, unit.modelCode).toBeLessThan(unit.casingMm.depth);
      }
      expect(unit.returnOpening.widthMm, unit.modelCode).toBeLessThan(unit.casingMm.width);
      expect(unit.returnOpening.bottomMm + unit.returnOpening.heightMm, unit.modelCode).toBeLessThan(unit.casingMm.height);
      expect(unit.connections.suctionOdMm, unit.modelCode).toBeGreaterThan(unit.connections.liquidOdMm);
      expect(unit.arrangements, unit.modelCode).toEqual(['vertical', 'horizontal']);
    }
  });

  it('each condensing unit\'s piping table: longer bands, the suction never smaller, the lift positive, within its limits', () => {
    for (const unit of Object.values(SPLIT_CONDENSING_UNITS)) {
      const bands = unit.piping.bands;
      expect(bands.length, unit.modelCode).toBe(5);
      for (let k = 1; k < bands.length; k += 1) {
        expect(bands[k]!.upToLinearM, unit.modelCode).toBeGreaterThan(bands[k - 1]!.upToLinearM);
        expect(bands[k]!.suction.odMm, unit.modelCode).toBeGreaterThanOrEqual(bands[k - 1]!.suction.odMm);
      }
      expect(bands.at(-1)!.upToLinearM).toBe(unit.piping.maxLinearM);
      expect(bands.at(-1)!.upToEquivalentM).toBe(unit.piping.maxEquivalentM);
      for (const band of bands) {
        expect(band.liquid.maxLiftM, unit.modelCode).toBeGreaterThan(0);
        expect(band.suction.odMm, unit.modelCode).toBeGreaterThan(band.liquid.odMm);
        expect(band.suction.odMm, unit.modelCode).toBeLessThanOrEqual(unit.piping.maxRiserSuctionOdMm);
        expect(TUBE_OD_MM[band.suction.odIn], unit.modelCode).toBe(band.suction.odMm);
      }
      expect(unit.piping.maxAboveM).toBe(60);
    }
  });

  it('the line sizes for a run, as the maker\'s tables print them; beyond the table, the maker\'s advice', () => {
    // 38AUMZ07 table: 3/8 in. liquid, 7/8 in. suction throughout; its lift 25, 50, 75, 100, 125 ft.
    const z07 = SPLIT_CONDENSING_UNITS['38AUMZ07']!;
    expect(splitLineSizes(z07, 10, 15)).toMatchObject({ upToLinearM: 15, liquid: { odIn: '3/8', maxLiftM: 15.2 }, suction: { odIn: '7/8' } });
    // A run inside the linear band but long in fittings: the equivalent length decides.
    expect(splitLineSizes(z07, 7, 20)!.upToLinearM).toBe(15);
    expect(splitLineSizes(z07, 40, 50)).toBeNull();
    // 38AUD25 (two circuits, each): 1-1/8 in. suction from 7.5 m; 1-3/8 in. in the longest band, with a 5/8 in.
    // liquid line allowed for more lift.
    const d25 = SPLIT_CONDENSING_UNITS['38AUD25']!;
    expect(splitLineSizes(d25, 5, 8)!.suction.odIn).toBe('7/8');
    expect(splitLineSizes(d25, 12, 20)!.suction.odIn).toBe('1-1/8');
    expect(splitLineSizes(d25, 35, 55)).toMatchObject({ suction: { odIn: '1-3/8' }, liquid: { maxLiftM: 23 }, liquidLarger: { odIn: '5/8', maxLiftM: 33 } });
  });
});
