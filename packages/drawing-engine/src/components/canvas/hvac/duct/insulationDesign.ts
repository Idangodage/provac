/**
 * How thick a cold duct's insulation has to be to stay dry: its outside no colder than the dew point of the air round it
 * (ASHRAE Handbook, Fundamentals, ch. 23, eq. 14, for a flat surface; a round duct needs no more):
 *
 *   t = (λ / h) · (Tdew − Tduct) / (Tair − Tdew)
 *
 * and the stock sheet of nitrile rubber (NBR, closed cell: its own vapour barrier) that gives it. Leaf: no imports but
 * the types.
 */
import type { DuctService } from './ductTypes';

/** NBR sheet as stocked (mm, practice). */
export const NBR_STOCK_MM: readonly number[] = [13, 19, 25, 32, 40, 50];

/** NBR's conductivity at a cold duct's mean temperature (W/m·K): the makers give 0.033 to 0.036 from 0 to 20 °C, the highest taken. */
const NBR_LAMBDA = 0.036;
/** The surface coefficient ASHRAE works condensation out with: still air, the safe side (1.2 Btu/h·ft²·°F, in W/m²·K). */
const SURFACE_COEFFICIENT = 6.8;

/** Air by its temperature and relative humidity. */
export interface HumidAir {
  tempC: number;
  rhPercent: number;
}

/** The air a ceiling void holds round the ducts (practice, the humid tropics' side of it). */
export const VOID_AIR: HumidAir = { tempC: 28, rhPercent: 80 };
/** The air the ducts carry (practice: an air conditioner's). */
export const DUCT_AIR_C: Readonly<Record<DuctService, number>> = { supply: 13, return: 24 };

/** The dew point (°C) of air (Magnus, over water). */
export function dewPointC({ tempC, rhPercent }: HumidAir): number {
  const gamma = Math.log(Math.max(1, Math.min(100, rhPercent)) / 100) + (17.62 * tempC) / (243.12 + tempC);
  return (243.12 * gamma) / (17.62 - gamma);
}

/** The least thickness (mm) that keeps a duct carrying air at `ductC` dry in `air`; Infinity where none would. */
export function dryThicknessMm(ductC: number, air: HumidAir): number {
  const dew = dewPointC(air);
  if (ductC >= dew) return 0;
  if (air.tempC - dew < 1e-6) return Number.POSITIVE_INFINITY;
  return (1000 * NBR_LAMBDA / SURFACE_COEFFICIENT) * ((dew - ductC) / (air.tempC - dew));
}

/** The thinnest stock sheet (mm) that keeps a service's duct dry in a ceiling void; null where none does. */
export function dryStockMm(service: DuctService, air: HumidAir = VOID_AIR): number | null {
  const least = dryThicknessMm(DUCT_AIR_C[service], air);
  return NBR_STOCK_MM.find((mm) => mm + 1e-6 >= least) ?? null;
}
