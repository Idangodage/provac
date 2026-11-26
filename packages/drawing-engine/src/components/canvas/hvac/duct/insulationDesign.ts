/**
 * How thick a duct's nitrile rubber (NBR, closed cell: its own vapour barrier) is, and why:
 *
 *  - dry: its outside no colder than the dew point of the air round it (ASHRAE Handbook, Fundamentals, ch. 23, eq. 14,
 *    for a flat surface; a round duct needs no more):  t = (λ / h) · (Tdew − Tduct) / (Tair − Tdew).
 *    The air round it: the ceiling space's, or the outside air's where the duct is outdoors (a rooftop unit's duct
 *    before it goes through the roof). Bright aluminium cladding radiates little: its surface coefficient is the lower;
 *  - the project's thickness for its service, never less than keeps it dry; outdoors never under the outdoor thickness
 *    (ASHRAE 90.1: R-6 on supply ducts outside the building, 38 mm of NBR at 0.036 W/m·K: 40 mm);
 *  - a stock sheet: 13, 19, 25, 32, 40, 50 mm.
 *
 * The settings may predate these (a scene's settings as saved): their defaults stand in. Leaf: types only.
 */
import type { DuctDesignSettings } from './ductSettings';
import type { DuctService } from './ductTypes';

/** NBR sheet as stocked (mm, practice). */
export const NBR_STOCK_MM: readonly number[] = [13, 19, 25, 32, 40, 50];

/** NBR's conductivity at a cold duct's mean temperature (W/m·K): the makers give 0.033 to 0.036 from 0 to 20 °C, the highest taken. */
const NBR_LAMBDA = 0.036;
/**
 * The surface coefficient condensation is worked out with (W/m²·K): ASHRAE's still air, 1.2 Btu/h·ft²·°F, on the rubber;
 * under bright aluminium cladding, which radiates little, 0.8 (practice, taken low: the safe side).
 */
const SURFACE_COEFFICIENT: Readonly<Record<InsulationPlace, number>> = { void: 6.8, outdoors: 4.5 };

/** Where a duct's insulation is: in the ceiling space, or outside the building (clad). */
export type InsulationPlace = 'void' | 'outdoors';

/** Air by its temperature and relative humidity. */
export interface HumidAir {
  tempC: number;
  rhPercent: number;
}

/** What the thickness is worked out from: the settings that say it (each with its default where a setting predates it). */
export type InsulationAirSettings = Partial<Pick<DuctDesignSettings,
  | 'insulationVoidTempC' | 'insulationVoidRhPercent' | 'insulationOutdoorTempC' | 'insulationOutdoorRhPercent'
  | 'insulationSupplyAirC' | 'insulationReturnAirC' | 'nbrSupplyThicknessMm' | 'nbrReturnThicknessMm' | 'nbrOutdoorThicknessMm'>>;

/** The defaults: a tropical ceiling space and summer, an air conditioner's air (practice; the project sets its own). */
export const INSULATION_AIR_DEFAULTS = {
  insulationVoidTempC: 28,
  insulationVoidRhPercent: 80,
  insulationOutdoorTempC: 32,
  insulationOutdoorRhPercent: 80,
  insulationSupplyAirC: 13,
  insulationReturnAirC: 24,
  nbrSupplyThicknessMm: 25,
  nbrReturnThicknessMm: 19,
  nbrOutdoorThicknessMm: 40,
} as const;

const value = <K extends keyof typeof INSULATION_AIR_DEFAULTS>(settings: InsulationAirSettings, key: K): number => {
  const given = settings[key];
  return typeof given === 'number' && Number.isFinite(given) ? given : INSULATION_AIR_DEFAULTS[key];
};

/** The air round a duct's insulation. */
export function airAround(settings: InsulationAirSettings, place: InsulationPlace = 'void'): HumidAir {
  return place === 'outdoors'
    ? { tempC: value(settings, 'insulationOutdoorTempC'), rhPercent: value(settings, 'insulationOutdoorRhPercent') }
    : { tempC: value(settings, 'insulationVoidTempC'), rhPercent: value(settings, 'insulationVoidRhPercent') };
}

/** The air a duct carries (°C). */
export function ductAirC(service: DuctService, settings: InsulationAirSettings): number {
  return service === 'return' ? value(settings, 'insulationReturnAirC') : value(settings, 'insulationSupplyAirC');
}

/** The dew point (°C) of air (Magnus, over water). */
export function dewPointC({ tempC, rhPercent }: HumidAir): number {
  const gamma = Math.log(Math.max(1, Math.min(100, rhPercent)) / 100) + (17.62 * tempC) / (243.12 + tempC);
  return (243.12 * gamma) / (17.62 - gamma);
}

/** The least thickness (mm) that keeps a duct carrying air at `ductC` dry in `air`; Infinity where none would. */
export function dryThicknessMm(ductC: number, air: HumidAir, place: InsulationPlace = 'void'): number {
  const dew = dewPointC(air);
  if (ductC >= dew) return 0;
  if (air.tempC - dew < 1e-6) return Number.POSITIVE_INFINITY;
  return (1000 * NBR_LAMBDA / SURFACE_COEFFICIENT[place]) * ((dew - ductC) / (air.tempC - dew));
}

/** The thinnest stock sheet (mm) that keeps a service's duct dry where it is; null where none does. */
export function dryStockMm(service: DuctService, settings: InsulationAirSettings = {}, place: InsulationPlace = 'void'): number | null {
  const least = dryThicknessMm(ductAirC(service, settings), airAround(settings, place), place);
  return NBR_STOCK_MM.find((mm) => mm + 1e-6 >= least) ?? null;
}

/**
 * The thickness a service's ducts are given (mm): the project's, never less than keeps them dry (the thickest stock
 * sheet where none would), and outdoors never under the outdoor thickness.
 */
export function insulationThicknessFor(service: DuctService, settings: InsulationAirSettings, place: InsulationPlace = 'void'): number {
  const own = service === 'return' ? value(settings, 'nbrReturnThicknessMm') : value(settings, 'nbrSupplyThicknessMm');
  const placed = place === 'outdoors' ? Math.max(own, value(settings, 'nbrOutdoorThicknessMm')) : own;
  return Math.max(placed, dryStockMm(service, settings, place) ?? NBR_STOCK_MM[NBR_STOCK_MM.length - 1]!);
}

/** The air round it and the air in it, in words: "28 °C, 80 % round a 13 °C supply duct". */
export function insulationAirText(service: DuctService, settings: InsulationAirSettings, place: InsulationPlace = 'void'): string {
  const air = airAround(settings, place);
  return `${Math.round(air.tempC)} °C, ${Math.round(air.rhPercent)} % round a ${Math.round(ductAirC(service, settings))} °C ${service} duct`;
}
