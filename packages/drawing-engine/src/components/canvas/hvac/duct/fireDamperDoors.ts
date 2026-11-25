/**
 * Which access door serves which fire damper of a run: a damper in a wall is inspected and reset through a door in the
 * duct beside it (NFPA 90A, SMACNA Fig. 7-2 practice). A door drawn on the damper's own straight within reach is that
 * door: it is drawn, scheduled with its section and priced once, as an accessory; a damper without one has its door
 * listed and priced with it, set by hand. One answer for the prices, the bill of materials and Auto route's placing
 * (fireDamperDoorPlacement.ts). Pure.
 */
import type { DuctFabricationPlan, DuctPiece } from './ductFabricationPlanner';

/** How far from a fire damper's sleeve its door may be (mm): an arm's reach into the duct (practice). */
export const FIRE_DAMPER_DOOR_REACH_MM = 600;

/** The clear length of duct between two pieces of a run (mm; negative: they overlap). */
function gapMm(a: DuctPiece, b: DuctPiece): number {
  return Math.max(a.stationStartMm - b.stationEndMm, b.stationStartMm - a.stationEndMm);
}

/** The door that serves each fire damper of a plan: by the damper's penetration key, its access-door piece (dampers without one are not there). */
export function doorsBesideDampers(plan: Pick<DuctFabricationPlan, 'pieces'>): Map<string, DuctPiece> {
  const dampers = plan.pieces.filter((piece) => piece.kind === 'fire-damper' && piece.penetrationKey !== undefined);
  if (!dampers.length) return new Map();
  const doors = plan.pieces.filter((piece) => piece.kind === 'access-door');
  const pairs = dampers.flatMap((damper) => doors
    .filter((door) => door.legIndex === damper.legIndex)
    .map((door) => ({ damper, door, gap: gapMm(damper, door) })))
    .filter(({ gap }) => gap >= -1 && gap <= FIRE_DAMPER_DOOR_REACH_MM)
    .sort((a, b) => a.gap - b.gap || a.damper.stationStartMm - b.damper.stationStartMm);
  // The nearest first; a door serves one damper.
  const out = new Map<string, DuctPiece>();
  const used = new Set<DuctPiece>();
  for (const { damper, door } of pairs) {
    if (out.has(damper.penetrationKey!) || used.has(door)) continue;
    out.set(damper.penetrationKey!, door);
    used.add(door);
  }
  return out;
}
