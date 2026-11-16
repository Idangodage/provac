/**
 * The units that supply air through ducts: a ducted indoor unit (in the ceiling void, side collars) and a packaged or
 * rooftop unit (outside: on a flat roof, its openings in its base or on its side, or on the ground beside the
 * building). Every piece of duct code that serves "a unit with supply and return collars" asks here, so a new kind of
 * air unit is added in one place. (A packaged unit's ducts reach the void through a connection of their own:
 * packagedDuctConnection.ts.)
 *
 * PURE. No imports from the rest of the duct code (ductAirPorts and ductAirSystems both read it).
 */
import type { HvacElement } from '../../../../types';

export const AIR_SYSTEM_UNIT_TYPES: ReadonlySet<HvacElement['type']> = new Set<HvacElement['type']>(['ducted-ac', 'packaged-ac', 'air-handler']);

/** A unit with supply and return collars that ducts start from. */
export function isAirSystemUnit(element: Pick<HvacElement, 'type'>): boolean {
  return AIR_SYSTEM_UNIT_TYPES.has(element.type);
}

/** A packaged or rooftop unit: outside the building, its ducts reach the void through the roof or an outside wall. */
export function isPackagedUnit(element: Pick<HvacElement, 'type'>): boolean {
  return element.type === 'packaged-ac';
}

/**
 * The taper (degrees a side) of the transition where a packaged unit's connection ends, at least: from the unit's
 * opening (1.75 m wide on a 20-ton rooftop unit) to the designed main, as steep as SMACNA Fig. 2-7 allows either way
 * (45° included), where the project's gentler taper would run it metres along the void before the first take-off.
 */
export const PACKAGED_COLLAR_TAPER_DEG = 22;

/** A packaged unit standing on the roof: as its placement recorded it, else (no record) its base above the soffit. */
export function packagedStandsOnRoof(unit: Pick<HvacElement, 'elevation' | 'properties'>, soffitZ: number): boolean {
  const stand = unit.properties.packagedStand;
  if (stand === 'roof') return true;
  if (stand === 'ground') return false;
  return unit.elevation >= soffitZ;
}
