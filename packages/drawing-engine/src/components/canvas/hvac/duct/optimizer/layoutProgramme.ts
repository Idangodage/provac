/**
 * The whole-layout search's two dynamic programmes (layoutSearch.ts), on numbers alone, so each is tested against
 * every possibility counted out (layoutProgramme.test.ts).
 *
 *  - `bestBranchWays`: a branch's diffusers in their order out from the main, one way each.
 *  - `bestAlongMain`: a main's branches, both sides together. A state is how many diffusers each side has hung and
 *    where the last take-off stands; the main's cost to the next is linear in their distance, so a running minimum
 *    finds every state's best arrival in one sweep along the main.
 *
 * Both are exact for what they are given. PURE.
 */

/** One way a diffuser may hang on a branch. */
export interface BranchWay {
  /** How far out along the branch. */
  out: number;
  /** Half the room it takes there. */
  window: number;
  cost: number;
  /** At the branch's end (only the last diffuser's may be). */
  end: boolean;
  /** As the branch's last, not at its end: past it to the cap. */
  tail: number;
}

export interface BranchProblem {
  /** Each diffuser's ways, in the order out from the main. */
  ways: ReadonlyArray<readonly BranchWay[]>;
  /** The first window starts no nearer the main than this. */
  clearFrom: number;
  /** The branch runs no further out than this. */
  reach: number;
  /** A millimetre of the stretch before diffuser k. */
  perMm: readonly number[];
  /** The change of section before diffuser k. */
  stepCost: readonly number[];
  /** The cap. */
  capCost: number;
}

/** The cheapest way for each of a branch's diffusers together (null: none fits). */
export function bestBranchWays(problem: BranchProblem): { cost: number; picks: number[] } | null {
  const { ways, clearFrom, reach, perMm, stepCost, capCost } = problem;
  const count = ways.length;
  if (!count) return null;
  let before: number[] = [];
  const backs: number[][] = [];
  for (let k = 0; k < count; k += 1) {
    const last = k === count - 1;
    const here = ways[k]!;
    const now = new Array<number>(here.length).fill(Infinity);
    const back = new Array<number>(here.length).fill(-1);
    let any = false;
    for (let w = 0; w < here.length; w += 1) {
      const way = here[w]!;
      if (way.end && !last) continue;
      const tail = last && !way.end ? way.tail : 0;
      if (way.out + tail > reach) continue;
      let best = Infinity;
      if (!k) {
        if (way.out - way.window >= clearFrom) best = perMm[0]! * way.out;
      } else {
        const previous = ways[k - 1]!;
        for (let p = 0; p < previous.length; p += 1) {
          if (before[p] === Infinity) continue;
          const distance = way.out - previous[p]!.out;
          if (distance < previous[p]!.window + way.window) continue;
          const cost = before[p]! + perMm[k]! * distance;
          if (cost < best) {
            best = cost;
            back[w] = p;
          }
        }
      }
      if (best === Infinity) continue;
      now[w] = best + stepCost[k]! + way.cost + (last && !way.end ? perMm[k]! * tail + capCost : 0);
      any = true;
    }
    if (!any) return null;
    backs.push(back);
    before = now;
  }
  let pick = 0;
  for (let w = 1; w < before.length; w += 1) if (before[w]! < before[pick]!) pick = w;
  const cost = before[pick]!;
  if (!Number.isFinite(cost)) return null;
  const picks = new Array<number>(count);
  for (let k = count - 1; k >= 0; k -= 1) {
    picks[k] = pick;
    pick = backs[k]![pick]!;
  }
  return { cost, picks };
}

/** A branch as the main's programme reads it: the side it is on, and that it hangs from..to of that side's order. */
export interface MainBranch {
  side: 1 | -1;
  from: number;
  to: number;
  cost: number;
}

export type MainEnding = 'cap' | 'turn' | 'split';

export interface MainProblem<B extends MainBranch> {
  /** Diffusers on the +1 side, and on the −1 side. */
  left: number;
  right: number;
  /** Where take-offs may stand, ascending (measured from the main's origin). */
  stations: readonly number[];
  /** Two take-offs in turn are at least this many stations apart (1 or more). */
  apart: number;
  /** The branches at station p of a side whose first diffuser is `from`. */
  branches(p: number, side: 1 | -1, from: number): readonly B[];
  /** A millimetre of main carrying what is left after i and j are hung (null: no section carries it). */
  perMm(i: number, j: number): number | null;
  /**
   * The blocked stretches up to each station of that main, the first from its origin: it runs from q to p only where
   * the count is the same at both, and from the origin only where it is 0.
   */
  blockedUpTo(i: number, j: number): ArrayLike<number>;
  /** A take-off of `branch` off a main carrying what is left after i and j, and the change of section past it. */
  join(branch: B, i: number, j: number): number;
  /** The last branch as a take-off, the main capped past station p; or as the main turned into it. */
  capped(branch: B, i: number, j: number, p: number): number;
  turned(branch: B, i: number, j: number): number;
  /** The last two, one each side, off a split at the main's end. */
  split(left: B, right: B, i: number, j: number): number;
}

/** The cheapest main for each way it may end. */
export function bestAlongMain<B extends MainBranch>(problem: MainProblem<B>): Array<{ ending: MainEnding; cost: number; branches: B[] }> {
  const { left, right, stations, apart } = problem;
  const count = stations.length;
  const states = (left + 1) * (right + 1);
  const stateOf = (i: number, j: number) => i * (right + 1) + j;
  const cost = new Float64Array(states * count).fill(Infinity);
  const through = new Array<B | undefined>(states * count);
  const fromState = new Int32Array(states * count);
  const fromStation = new Int32Array(states * count);
  const arrival = new Float64Array(count);
  const arrivedFrom = new Int32Array(count);
  const best = new Map<MainEnding, { cost: number; last: B[]; state: number; station: number }>();
  /** `station`: the take-off before the ending's own (-1: the origin). */
  const finish = (ending: MainEnding, value: number, last: B[], state: number, station: number) => {
    if (!Number.isFinite(value)) return;
    const known = best.get(ending);
    if (!known || value < known.cost) best.set(ending, { cost: value, last, state, station });
  };

  // States by how many are hung: a branch always adds.
  for (let done = 0; done < left + right; done += 1) {
    for (let i = Math.max(0, done - right); i <= Math.min(left, done); i += 1) {
      const j = done - i;
      const perMm = problem.perMm(i, j);
      if (perMm === null) continue;
      const state = stateOf(i, j);
      const blocked = problem.blockedUpTo(i, j);
      arrival.fill(Infinity);
      arrivedFrom.fill(-1);
      if (!done) {
        for (let p = 0; p < count && !blocked[p]; p += 1) arrival[p] = perMm * stations[p]!;
      } else {
        let least = Infinity;
        let leastAt = -1;
        let floor = -1;
        for (let p = apart; p < count; p += 1) {
          const q = p - apart;
          if (blocked[q] !== floor) {
            floor = blocked[q]!;
            least = Infinity;
            leastAt = -1;
          }
          const here = cost[state * count + q]! - perMm * stations[q]!;
          if (here < least) {
            least = here;
            leastAt = q;
          }
          if (leastAt >= 0 && blocked[p] === floor) {
            arrival[p] = least + perMm * stations[p]!;
            arrivedFrom[p] = leastAt;
          }
        }
      }
      for (let p = 0; p < count; p += 1) {
        const at = arrival[p]!;
        if (at === Infinity) continue;
        const ones = i < left ? problem.branches(p, 1, i) : [];
        const others = j < right ? problem.branches(p, -1, j) : [];
        for (const list of [ones, others]) {
          for (const branch of list) {
            const nextI = branch.side === 1 ? branch.to : i;
            const nextJ = branch.side === 1 ? j : branch.to;
            if (nextI === left && nextJ === right) {
              finish('turn', at + branch.cost + problem.turned(branch, i, j), [branch], state, arrivedFrom[p]!);
              finish('cap', at + branch.cost + problem.capped(branch, i, j, p), [branch], state, arrivedFrom[p]!);
              continue;
            }
            const value = at + branch.cost + problem.join(branch, i, j);
            const slot = stateOf(nextI, nextJ) * count + p;
            if (value < cost[slot]!) {
              cost[slot] = value;
              through[slot] = branch;
              fromState[slot] = state;
              fromStation[slot] = arrivedFrom[p]!;
            }
          }
        }
        if (i < left && j < right) {
          for (const one of ones) {
            if (one.to !== left) continue;
            for (const other of others) {
              if (other.to === right) finish('split', at + one.cost + other.cost + problem.split(one, other, i, j), [one, other], state, arrivedFrom[p]!);
            }
          }
        }
      }
    }
  }

  return [...best].map(([ending, end]) => {
    const branches: B[] = [];
    let state = end.state;
    let station = end.station;
    while (state !== 0) {
      const slot = state * count + station;
      branches.push(through[slot]!);
      station = fromStation[slot]!;
      state = fromState[slot]!;
    }
    branches.reverse();
    return { ending, cost: end.cost, branches: [...branches, ...end.last] };
  });
}
