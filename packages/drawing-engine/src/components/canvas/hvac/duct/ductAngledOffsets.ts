/**
 * Angled offsets (plans/hvac-routing-quality-fabrication-program.md, Part 1; the user's choice: 45°, else 60° or
 * 30°). Where a run steps sideways — a level leg square to the level legs either side of it, the run going on the
 * same way after it (an S-step) — the step is made at an angle with two angled elbows instead of two square ones,
 * where the legs either side leave room. Its two corners slide along the run, back and forward by half the step's
 * new run-on: the path keeps its points (so its node overrides keep their elbows' styles) and every leg its
 * section. The planner makes such a jog a mitred offset (SMACNA Fig. 2-7 Type 2, at most 60°: ductOffsets.ts) or
 * two angled elbows. Shorter duct (at 45° by 0.59 of the step), and much less pressure lost in the elbows (a 45°
 * elbow about half a 90°: ASHRAE fittings CR3-1, CD3-1). A step whose legs carry take-offs is left square (their
 * stations would move). Pure: each candidate is judged by the caller (the planner, the clearances) and kept or not.
 */
import type { DuctPoint3, DuctRunSpec } from './ductTypes';

/** The angles tried for an offset, in order (degrees from the run's line). */
export const OFFSET_ANGLES_DEG: readonly number[] = [45, 60, 30];
/** What must stay of the legs either side of an offset (mm): an angled elbow's setback and neck at least (practice). */
export const OFFSET_MIN_LEG_MM = 300;
/** A step narrower than this is not worth an offset (mm). */
const OFFSET_MIN_STEP_MM = 100;

export interface OffsetCandidate {
  /** The leg that steps sideways (it becomes the angled one). */
  legIndex: number;
  angleDeg: number;
  /** How far the step goes sideways (mm). */
  stepMm: number;
  spec: DuctRunSpec;
}

const level = (a: DuctPoint3, b: DuctPoint3) => Math.abs(a.z - b.z) < 0.5 && Math.hypot(b.x - a.x, b.y - a.y) > 0.5;
const direction = (a: DuctPoint3, b: DuctPoint3) => {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length, length };
};

/**
 * The run's sideways steps, each made at the angles its legs leave room for (in the order given): leg `k` square to
 * legs `k − 1` and `k + 1`, which run the same way, all three level.
 */
export function offsetCandidates(spec: DuctRunSpec, options: { anglesDeg?: readonly number[]; avoidLegs?: ReadonlySet<number>; minLegMm?: number } = {}): OffsetCandidate[][] {
  const angles = options.anglesDeg ?? OFFSET_ANGLES_DEG;
  const minLeg = options.minLegMm ?? OFFSET_MIN_LEG_MM;
  const path = spec.path;
  const out: OffsetCandidate[][] = [];
  // The rigid legs only: a run ending on a terminal's flexible runout has it as its last leg.
  const lastRigidLeg = spec.end.kind === 'terminal' && spec.end.flex ? path.length - 3 : path.length - 2;
  for (let k = 1; k + 1 <= lastRigidLeg; k += 1) {
    if (options.avoidLegs && (options.avoidLegs.has(k - 1) || options.avoidLegs.has(k) || options.avoidLegs.has(k + 1))) continue;
    const [p0, p1, p2, p3] = [path[k - 1]!, path[k]!, path[k + 1]!, path[k + 2]!];
    if (!level(p0, p1) || !level(p1, p2) || !level(p2, p3)) continue;
    const before = direction(p0, p1);
    const step = direction(p1, p2);
    const after = direction(p2, p3);
    // Square to the run, the run going on the same way.
    if (Math.abs(before.x * step.x + before.y * step.y) > 1e-3 || before.x * after.x + before.y * after.y < 1 - 1e-3) continue;
    if (step.length < OFFSET_MIN_STEP_MM) continue;
    const options2: OffsetCandidate[] = [];
    for (const angleDeg of angles) {
      // The step's run-on along the run, split between the two legs.
      const runOn = step.length / Math.tan((angleDeg * Math.PI) / 180);
      if (before.length - runOn / 2 < minLeg || after.length - runOn / 2 < minLeg) continue;
      const moved = path.map((point) => ({ ...point }));
      moved[k] = { ...p1, x: p1.x - before.x * (runOn / 2), y: p1.y - before.y * (runOn / 2) };
      moved[k + 1] = { ...p2, x: p2.x + before.x * (runOn / 2), y: p2.y + before.y * (runOn / 2) };
      options2.push({ legIndex: k, angleDeg, stepMm: step.length, spec: { ...spec, path: moved } });
    }
    if (options2.length) out.push(options2);
  }
  return out;
}

/**
 * The run with its sideways steps made at an angle where `accept` takes one: each step in turn, its angles in order,
 * the first accepted kept (judged on the run as it stands, earlier steps made).
 */
export function withAngledOffsets(
  spec: DuctRunSpec,
  accept: (candidate: OffsetCandidate) => boolean,
  options: { anglesDeg?: readonly number[]; avoidLegs?: ReadonlySet<number>; minLegMm?: number } = {},
): { spec: DuctRunSpec; made: Array<{ legIndex: number; angleDeg: number }> } {
  let current = spec;
  const made: Array<{ legIndex: number; angleDeg: number }> = [];
  const steps = offsetCandidates(spec, options).map((candidates) => candidates[0]!.legIndex);
  for (const legIndex of steps) {
    const candidates = offsetCandidates(current, options).find((entry) => entry[0]!.legIndex === legIndex) ?? [];
    const taken = candidates.find((candidate) => accept(candidate));
    if (!taken) continue;
    current = taken.spec;
    made.push({ legIndex, angleDeg: taken.angleDeg });
  }
  return { spec: current, made };
}
