/**
 * The room a duct keeps round it where it is routed, bare or insulated: one rule for the routers, the layouts and the
 * ceiling void's numbers (docs/hvac-duct-insulation.md).
 *
 * A bare duct keeps ROUTE_CLEARANCE_MM off what stands at its level. An insulated one keeps INSULATION_AIR_MM of air
 * outside its insulation: 25 mm of rubber and 25 mm of air are the 50 mm a bare duct keeps, so 25 mm takes no more room,
 * and a thicker sheet only what it is thicker. The same 25 mm is kept between two insulated ducts where they cross
 * (ductCrossing.ts). (The maker advises 100 mm between insulated cold lines, for air to pass: a ceiling void seldom has
 * it, and the thickness is worked out for still air.) Leaf: no imports.
 */

/** Kept between a duct and an obstacle (mm, practice). */
export const ROUTE_CLEARANCE_MM = 50;
/** Air kept outside a duct's insulation where it is routed (mm, practice). */
export const INSULATION_AIR_MM = 25;

/** What a run's insulation adds to the clearance it keeps off an obstacle (mm; none while that leaves its air). */
export function clearanceSkinMm(insulationMm: number): number {
  return Math.max(0, insulationMm + INSULATION_AIR_MM - ROUTE_CLEARANCE_MM);
}

/**
 * What two ducts of one design keep between their routed halves (mm; each half counting clearanceSkinMm already): the
 * clearance, or both insulations and the air between them where that is more.
 */
export function ownDuctsGapMm(insulationMm: number): number {
  return Math.max(ROUTE_CLEARANCE_MM, insulationMm > 0 ? 2 * insulationMm + INSULATION_AIR_MM : 0) - 2 * clearanceSkinMm(insulationMm);
}

/** What a duct's sheet keeps under the soffit (mm): the hangers' gap, or its insulation and its air where that is more. */
export function soffitGapMm(hangerGapMm: number, insulationMm: number): number {
  return insulationMm > 0 ? Math.max(hangerGapMm, insulationMm + INSULATION_AIR_MM) : hangerGapMm;
}
