/**
 * Soft (annealed) copper is bent, not fitted. A change of level or of side between two parallel straights is an
 * offset of two formed bends, an S: the tube turns through an angle, runs on, and turns back.
 *
 * For an offset h between the two straights' lines and a centreline bend radius R, the bends turning through θ with
 * a straight of length L between them:
 *
 *   h   = 2R(1 − cos θ) + L sin θ          (across the run)
 *   run = 2R sin θ + L cos θ               (along it, tangent point to tangent point)
 *
 * The shortest is the pure S (L = 0, the two arcs meeting): cos θ = 1 − h/2R and run = √(h(4R − h)), for h ≤ 2R.
 * Above 2R the bends are quarter turns with a plumb straight between them, and the run is 2R.
 *
 * A route here is a line of sharp corners, each rounded at R when it is built. In that model the offset is two
 * corners d apart along the run with the sloping leg between them: tan θ = h/d, and each corner takes
 * t = R tan(θ/2) of the straight beside it. The sloping leg must hold both corners' share, √(d² + h²) ≥ 2t, which
 * gives the least d:
 *
 *   d ≥ (2R − h) √(h / (4R − h))   for h < 2R,   d ≥ 0 for h ≥ 2R (the plumb step).
 *
 * Pure: numbers in, numbers out.
 */

const EPS = 1e-9;

export interface FormedOffset {
  /** Across the run: the level (or side) difference taken (mm, positive). */
  heightMm: number;
  /** Corner to corner along the run (mm): the plan length of the sloping leg. 0: a plumb step. */
  runMm: number;
  /** The turn at each corner (degrees, 0 to 90). */
  angleDeg: number;
  /** The straight each corner takes beside it, on the level side and on the sloping leg (mm). */
  tangentMm: number;
  /** Along the run from where the first bend starts to where the second ends (mm): runMm + 2 tangentMm. */
  totalRunMm: number;
  /** The tube in the offset, first tangent point to last (mm): two arcs and the straight between them. */
  developedLengthMm: number;
}

/** The least corner-to-corner run an offset of `heightMm` can have at bend radius `radiusMm` (mm). */
export function leastFormedOffsetRunMm(heightMm: number, radiusMm: number): number {
  const h = Math.abs(heightMm);
  const R = Math.max(0, radiusMm);
  if (h <= EPS || h >= 2 * R) return 0;
  return (2 * R - h) * Math.sqrt(h / (4 * R - h));
}

/** The offset whose corners are `runMm` apart (not checked against the least run). */
export function formedOffsetAt(heightMm: number, radiusMm: number, runMm: number): FormedOffset {
  const h = Math.abs(heightMm);
  const R = Math.max(0, radiusMm);
  const d = Math.max(0, runMm);
  const angle = Math.atan2(h, d);
  const tangent = R * Math.tan(angle / 2);
  const sloping = Math.hypot(d, h);
  return {
    heightMm: h, runMm: d, angleDeg: angle * 180 / Math.PI, tangentMm: tangent, totalRunMm: d + 2 * tangent,
    developedLengthMm: 2 * R * angle + Math.max(0, sloping - 2 * tangent),
  };
}

export interface FormedOffsetOptions {
  /** The turn wanted where there is room (degrees). 45: the set a pipe fitter makes; steeper only where it must be. */
  preferredAngleDeg?: number;
  /** The straight there is for the whole offset, first tangent point to last (mm). Unlimited when left out. */
  availableRunMm?: number;
}

/**
 * The offset to make for a level (or side) difference: at the preferred angle where the straight has room, steeper
 * where it has not, never tighter than the bend radius allows. Null: no offset fits the straight there is; or there
 * is nothing to offset.
 */
export function planFormedOffset(heightMm: number, radiusMm: number, options: FormedOffsetOptions = {}): FormedOffset | null {
  const h = Math.abs(heightMm);
  if (h <= 1e-6 || !(radiusMm >= 0)) return null;
  const preferred = Math.max(1, Math.min(90, options.preferredAngleDeg ?? 45)) * Math.PI / 180;
  const least = leastFormedOffsetRunMm(h, radiusMm);
  const wanted = Math.max(least, preferred >= Math.PI / 2 - 1e-9 ? 0 : h / Math.tan(preferred));
  const available = options.availableRunMm ?? Infinity;
  const fits = (run: number) => formedOffsetAt(h, radiusMm, run).totalRunMm <= available + 1e-6;
  if (fits(wanted)) return formedOffsetAt(h, radiusMm, wanted);
  // Steeper, in even steps down to the least run: the first that fits is the gentlest of them.
  const STEPS = 24;
  for (let step = 1; step <= STEPS; step += 1) {
    const run = wanted + (least - wanted) * (step / STEPS);
    if (fits(run)) return formedOffsetAt(h, radiusMm, run);
  }
  return null;
}
