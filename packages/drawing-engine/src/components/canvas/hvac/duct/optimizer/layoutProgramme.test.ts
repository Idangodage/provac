/**
 * The whole-layout search's two programmes against every possibility counted out: what each says is the least is the
 * least, what it gives back costs exactly that, and where it says none fits, none does. The problems are random from a
 * fixed seed, so a failure names a case that can be run again.
 */
import { describe, expect, it } from 'vitest';

import { bestAlongMain, bestBranchWays, type BranchProblem, type MainBranch, type MainEnding, type MainProblem } from './layoutProgramme';

const CASES = 3000;

function seeded(start: number) {
  let seed = start;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  return { next, whole: (from: number, to: number) => from + Math.floor(next() * (to - from + 1)) };
}

/** What a branch's picks cost (Infinity: they don't fit). */
function branchCost(problem: BranchProblem, picks: readonly number[]): number {
  const { ways, clearFrom, reach, perMm, stepCost, capCost } = problem;
  let total = 0;
  for (let k = 0; k < ways.length; k += 1) {
    const way = ways[k]![picks[k]!]!;
    const last = k === ways.length - 1;
    if (way.end && !last) return Infinity;
    if (way.out + (last && !way.end ? way.tail : 0) > reach) return Infinity;
    if (!k) {
      if (way.out - way.window < clearFrom) return Infinity;
      total += perMm[0]! * way.out;
    } else {
      const before = ways[k - 1]![picks[k - 1]!]!;
      if (way.out - before.out < before.window + way.window) return Infinity;
      total += perMm[k]! * (way.out - before.out);
    }
    total += stepCost[k]! + way.cost + (last && !way.end ? perMm[k]! * way.tail + capCost : 0);
  }
  return total;
}

interface TestBranch extends MainBranch {
  p: number;
}

/** Every main the problem allows, each told by its ending, its cost and its branches. */
function everyMain(problem: MainProblem<TestBranch>, keep: (ending: MainEnding, cost: number, branches: readonly TestBranch[]) => void): void {
  const { left, right, stations, apart } = problem;
  const walk = (i: number, j: number, previous: number, total: number, so: readonly TestBranch[]) => {
    const metre = problem.perMm(i, j);
    if (metre === null) return;
    const blocked = problem.blockedUpTo(i, j);
    for (let p = previous < 0 ? 0 : previous + apart; p < stations.length; p += 1) {
      if (previous < 0 ? blocked[p] !== 0 : blocked[p] !== blocked[previous]) continue;
      const here = total + metre * (stations[p]! - (previous < 0 ? 0 : stations[previous]!));
      const ones = i < left ? problem.branches(p, 1, i) : [];
      const others = j < right ? problem.branches(p, -1, j) : [];
      for (const branch of [...ones, ...others]) {
        const nextI = branch.side === 1 ? branch.to : i;
        const nextJ = branch.side === 1 ? j : branch.to;
        if (nextI === left && nextJ === right) {
          keep('turn', here + branch.cost + problem.turned(branch, i, j), [...so, branch]);
          keep('cap', here + branch.cost + problem.capped(branch, i, j, p), [...so, branch]);
        } else {
          walk(nextI, nextJ, p, here + branch.cost + problem.join(branch, i, j), [...so, branch]);
        }
      }
      for (const one of ones) {
        for (const other of others) {
          if (one.to === left && other.to === right) keep('split', here + one.cost + other.cost + problem.split(one, other, i, j), [...so, one, other]);
        }
      }
    }
  };
  walk(0, 0, -1, 0, []);
}

describe("the layout search's programmes", () => {
  it('a branch: the cheapest way for each diffuser, or none where none fits', () => {
    const { next, whole } = seeded(20261122);
    const wrong: string[] = [];
    let fitting = 0;
    for (let n = 0; n < CASES; n += 1) {
      const count = whole(1, 5);
      const ways = Array.from({ length: count }, (_, k) => Array.from({ length: whole(1, 5) }, () => ({
        out: 300 + 700 * k + whole(0, 14) * 100, window: whole(1, 4) * 100, cost: whole(0, 300), end: next() < 0.2, tail: whole(2, 8) * 100,
      })));
      const problem: BranchProblem = {
        ways, clearFrom: whole(0, 5) * 100, reach: 1000 + 700 * count + whole(-8, 14) * 100,
        perMm: ways.map(() => whole(1, 9) / 10), stepCost: ways.map((_, k) => (k ? whole(0, 80) : 0)), capCost: whole(0, 50),
      };
      let least = Infinity;
      const every = (picks: number[]) => {
        if (picks.length === count) least = Math.min(least, branchCost(problem, picks));
        else for (let w = 0; w < ways[picks.length]!.length; w += 1) every([...picks, w]);
      };
      every([]);
      const found = bestBranchWays(problem);
      if (least === Infinity) {
        if (found) wrong.push(`case ${n}: found where none fits`);
        continue;
      }
      fitting += 1;
      if (!found || Math.abs(found.cost - least) > 1e-6) wrong.push(`case ${n}: ${found?.cost} where ${least} is the least`);
      else if (Math.abs(branchCost(problem, found.picks) - found.cost) > 1e-6) wrong.push(`case ${n}: its picks don't cost what it says`);
    }
    expect(wrong.slice(0, 8)).toEqual([]);
    expect(fitting).toBeGreaterThan(CASES / 3);
  });

  it('a main: the cheapest of every sequence of branches, for each way it may end', () => {
    const { next, whole } = seeded(7004622);
    const wrong: string[] = [];
    const ended: Record<MainEnding, number> = { cap: 0, turn: 0, split: 0 };
    for (let n = 0; n < CASES; n += 1) {
      const left = whole(0, 4);
      const right = whole(left ? 0 : 1, 4);
      const count = whole(1, 8);
      const stations: number[] = [];
      let station = whole(1, 8) * 100;
      for (let p = 0; p < count; p += 1) {
        stations.push(station);
        station += whole(1, 3) * 100;
      }
      const table = new Map<string, TestBranch[]>();
      for (let p = 0; p < count; p += 1) {
        for (const [side, members] of [[1, left], [-1, right]] as const) {
          for (let from = 0; from < members; from += 1) {
            const list: TestBranch[] = [];
            for (let to = from + 1; to <= members; to += 1) if (next() < 0.7) list.push({ side, from, to, p, cost: whole(0, 900) });
            table.set(`${p}|${side}|${from}`, list);
          }
        }
      }
      const perMm: Array<number | null> = [];
      const blocks: Uint16Array[] = [];
      const prices: number[][] = [];
      for (let state = 0; state < (left + 1) * (right + 1); state += 1) {
        perMm.push(next() < 0.05 ? null : whole(1, 12) / 10);
        const upTo = new Uint16Array(count);
        let blocked = next() < 0.1 ? 1 : 0;
        for (let p = 0; p < count; p += 1) {
          if (p && next() < 0.12) blocked += 1;
          upTo[p] = blocked;
        }
        blocks.push(upTo);
        prices.push([whole(0, 120), whole(0, 120), whole(0, 120), whole(0, 120)]);
      }
      const at = (i: number, j: number) => i * (right + 1) + j;
      const problem: MainProblem<TestBranch> = {
        left, right, stations, apart: whole(1, 3),
        branches: (p, side, from) => table.get(`${p}|${side}|${from}`) ?? [],
        perMm: (i, j) => perMm[at(i, j)]!,
        blockedUpTo: (i, j) => blocks[at(i, j)]!,
        join: (branch, i, j) => prices[at(i, j)]![0]! + (branch.to - branch.from),
        capped: (branch, i, j, p) => ((p + i + j) % 7 === 3 ? Infinity : prices[at(i, j)]![1]! + branch.to),
        turned: (branch, i, j) => prices[at(i, j)]![2]! + branch.from,
        split: (one, other, i, j) => prices[at(i, j)]![3]! + one.from + other.from,
      };
      const least = new Map<MainEnding, number>();
      const costOf = new Map<string, number>();
      const named = (ending: MainEnding, branches: readonly TestBranch[]) => `${ending}:${branches.map((b) => `${b.side}/${b.p}/${b.from}-${b.to}`).join(',')}`;
      everyMain(problem, (ending, cost, branches) => {
        if (!Number.isFinite(cost)) return;
        costOf.set(named(ending, branches), cost);
        if (cost < (least.get(ending) ?? Infinity)) least.set(ending, cost);
      });
      const found = bestAlongMain(problem);
      if (found.length !== least.size) wrong.push(`case ${n}: ${found.map((entry) => entry.ending)} where ${[...least.keys()]} are possible`);
      for (const { ending, cost, branches } of found) {
        ended[ending] += 1;
        if (Math.abs(cost - (least.get(ending) ?? Infinity)) > 1e-6) wrong.push(`case ${n}, ${ending}: ${cost} where ${least.get(ending)} is the least`);
        else if (Math.abs((costOf.get(named(ending, branches)) ?? Infinity) - cost) > 1e-6) wrong.push(`case ${n}, ${ending}: its branches are no main that costs that`);
      }
    }
    expect(wrong.slice(0, 8)).toEqual([]);
    for (const ending of ['cap', 'turn', 'split'] as const) expect(ended[ending], ending).toBeGreaterThan(CASES / 5);
  });
});
