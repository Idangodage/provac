/**
 * The tree router's answers shared between a unit's designs (generateAutoDuctInShape: rectangular throughout, then a
 * rectangular main with round branches). Each design builds its first service's context from the same drawing, the
 * same settings and the same terminals, so where it asks the router the very same question the first design asked
 * (the same grid, the same prices, the same cuts) the answer is the same: it is taken from the first instead of being
 * solved again. In the user's room of 1 December 2026 that was every one of the supply's three rect-router calls of the
 * second design (each 16 repair rounds that found no tree: about 150 s of a 900 s search).
 *
 * Exact by construction: a call is shared only when everything the router reads is equal — the context's terminals,
 * obstacles, collar, levels, crossings and settings, the sizing model's shape and airflow, every array of the grid
 * (compared element by element, not by a hash), the price of pressure, the cuts, the blocks and every other option —
 * and only when its first asking finished before its deadline (so no repair round of it was cut by the clock). The
 * answer is handed out as a deep copy whose terminal ends are the asking design's own terminals (same index, same
 * spigot side), so nothing one design does to its trees reaches the other.
 */
import type { ServiceCtx, TerminalCtx } from '../ductAutoContext';

import type { RunDesign, ServiceDesign } from './designTree';
import type { RoutingGraph } from './routingGraph';
import type { SizingModel } from './sizingModel';
import type { RouterCuts, SteinerOptions, SteinerSolution } from './steinerArborescence';

/** A terminal end as stored: its index in the context's terminals, and which of its spigot sides (−1: the terminal itself). */
interface StoredTerminal { index: number; variant: number }

interface StoredCall {
  graph: RoutingGraph;
  /** The answer with every terminal end replaced by where it is in the context (null: the router found no tree). */
  solution: StoredSolution | null;
}

interface StoredSolution {
  /** Each design's fields in their own order (a copy is the same object, down to the order of its keys), its root by place. */
  designs: Array<Array<[string, unknown]>>;
  usages: Array<{ edges: Array<[number, number[]]>; nodes: Array<[number, Array<{ run: string; set: number; start: boolean }>]> }>;
  modelCost: number;
  seconds: number;
  repairs?: number;
  halves: Float64Array | null;
}

export interface RouteCallShare {
  calls: Map<string, StoredCall[]>;
  /** How many calls were answered from the share (for the tests and the probes). */
  reused: number;
}

export function newRouteCallShare(): RouteCallShare {
  return { calls: new Map(), reused: 0 };
}

/** JSON with every number told apart exactly as the router would (−0, ∞ and NaN are not folded into 0 or null). */
function exactText(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (typeof entry === 'number') {
      if (Object.is(entry, -0)) return '-0';
      if (!Number.isFinite(entry)) return String(entry);
    }
    if (entry instanceof Map) return { map: [...entry.entries()].map(([key, item]) => [key, item instanceof Set ? [...item].sort((a, b) => a - b) : item]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) };
    if (entry instanceof Set) return { set: [...entry].sort() };
    if (ArrayBuffer.isView(entry)) return { typed: Array.from(entry as unknown as ArrayLike<number>, (item) => (Object.is(item, -0) ? '-0' : Number.isFinite(item) ? item : String(item))) };
    return entry;
  });
}

/** A terminal as the router reads it: its own fields, its spigot sides' (without their own list of sides, which points back). */
function terminalText(terminal: TerminalCtx): unknown {
  const { variants, ...own } = terminal as TerminalCtx & { variants?: TerminalCtx[] };
  return { ...own, variants: (variants ?? []).map((variant) => { const { variants: _sides, ...side } = variant as TerminalCtx & { variants?: TerminalCtx[] }; return side; }) };
}

/** Everything of the context the router and its checks read, as text (its id maker aside: the router makes no ids). */
function contextText(ctx: ServiceCtx): unknown {
  const { ids: _ids, terminals, baseScene: _scene, behindCollar, ...rest } = ctx;
  return { ...rest, behindCollar: behindCollar ? [...behindCollar].sort() : null, terminals: terminals.map(terminalText), scene: ctx.baseScene };
}

function cutsText(cuts: RouterCuts | undefined): unknown {
  return cuts ?? null;
}

/**
 * The question as text: context, model and options (the grid is compared separately, array by array). The memo and the
 * deadline are left out: a memo never changes an answer (it keeps layers whose inputs did not change), and only calls
 * that finished before their deadline are stored.
 */
export function routeCallKey(ctx: ServiceCtx, model: SizingModel, airflowM3h: number, options: SteinerOptions, rounds: number | undefined): string {
  const { memo: _memo, deadline: _deadline, cuts, ...rest } = options;
  return exactText({ ctx: contextText(ctx), model: { shape: model.shape, airflowM3h }, options: rest, cuts: cutsText(cuts), rounds: rounds ?? null });
}

function sameArray(a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index]!;
    const y = b[index]!;
    if (!(x === y ? x !== 0 || Object.is(x, y) : Number.isNaN(x) && Number.isNaN(y))) return false;
  }
  return true;
}

/** Whether two grids are the same, every array element by element (and their leaves, roots and crossings). */
function sameGraph(a: RoutingGraph, b: RoutingGraph): boolean {
  if (a === b) return true;
  return a.nodeCount === b.nodeCount
    && sameArray(a.xs, b.xs) && sameArray(a.ys, b.ys) && sameArray(a.nodeX, b.nodeX) && sameArray(a.nodeY, b.nodeY)
    && sameArray(a.neighbour, b.neighbour) && sameArray(a.edgeLength, b.edgeLength) && sameArray(a.corridor, b.corridor)
    && sameArray(a.nodeClear, b.nodeClear) && sameArray(a.cross, b.cross) && sameArray(a.crossCost, b.crossCost)
    && sameArray(a.crossBefore, b.crossBefore) && sameArray(a.crossAfter, b.crossAfter)
    && exactText([a.leaves, a.roots, a.leafReport ?? null, a.reachesBehind ?? null, a.crossWalls ?? null, a.crossDucts ?? null])
      === exactText([b.leaves, b.roots, b.leafReport ?? null, b.reachesBehind ?? null, b.crossWalls ?? null, b.crossDucts ?? null]);
}

/** Every terminal end of the router's trees: the context's terminal or one of its spigot sides, by index and side. */
function terminalPlaces(ctx: ServiceCtx): Map<TerminalCtx, StoredTerminal> {
  const places = new Map<TerminalCtx, StoredTerminal>();
  ctx.terminals.forEach((terminal, index) => {
    places.set(terminal, { index, variant: -1 });
    (terminal.variants ?? []).forEach((variant, side) => { if (!places.has(variant)) places.set(variant, { index, variant: side }); });
  });
  return places;
}

/** A deep copy of a run tree, each terminal end mapped through `terminalOf`. */
function copyRun(run: RunDesign, terminalOf: (terminal: unknown) => unknown): unknown {
  const copy = structuredClone({ ...run, taps: [], end: { kind: 'cap' } }) as Record<string, unknown>;
  copy.taps = run.taps.map((tap) => ({ ...structuredClone({ station: tap.station, side: tap.side }), child: copyRun(tap.child, terminalOf) }));
  const end = run.end;
  if (end.kind === 'terminal') copy.end = { ...end, terminal: terminalOf(end.terminal) };
  else if (end.kind === 'split') copy.end = { kind: 'split', children: end.children.map((child) => copyRun(child, terminalOf)) };
  else if (end.kind === 'plenum') copy.end = { ...structuredClone({ ...end, spigots: [] }), spigots: end.spigots.map((spigot) => ({ ...structuredClone({ ...spigot, child: null }), child: copyRun(spigot.child, terminalOf) })) };
  else copy.end = structuredClone(end);
  return copy;
}

/** The router's answer to this question if a design of the unit asked it already (a deep copy, the asker's own terminals). */
export function reuseRouteCall(share: RouteCallShare, key: string, graph: RoutingGraph, ctx: ServiceCtx): SteinerSolution | null | undefined {
  const stored = share.calls.get(key)?.find((entry) => sameGraph(entry.graph, graph));
  if (!stored) return undefined;
  share.reused += 1;
  if (!stored.solution) return null;
  const solution = stored.solution;
  const terminalOf = (place: unknown): TerminalCtx => {
    const { index, variant } = place as StoredTerminal;
    const terminal = ctx.terminals[index]!;
    return variant < 0 ? terminal : terminal.variants![variant]!;
  };
  const designs = solution.designs.map((fields) => Object.fromEntries(fields.map(([key, value]) => [key,
    key === 'root' ? copyRun(value as RunDesign, terminalOf as (terminal: unknown) => unknown) : structuredClone(value)])) as unknown as ServiceDesign);
  const halves = solution.halves;
  // (In the order routeTrees gives them: steinerTrees' fields, then its repair count.)
  return {
    designs,
    usages: solution.usages.map((usage) => ({ edges: new Map(structuredClone(usage.edges)), nodes: new Map(structuredClone(usage.nodes)) })),
    modelCost: solution.modelCost,
    seconds: solution.seconds,
    ...(halves ? { halfOf: (set: number) => halves[set] ?? 0 } : {}),
    ...(solution.repairs !== undefined ? { repairs: solution.repairs } : {}),
  };
}

/** Keeps the router's answer to this question for the unit's next design (a deep copy, terminal ends by place). */
export function storeRouteCall(share: RouteCallShare, key: string, graph: RoutingGraph, ctx: ServiceCtx, solution: SteinerSolution | null): void {
  let stored: StoredSolution | null = null;
  if (solution) {
    const places = terminalPlaces(ctx);
    const placeOf = (terminal: unknown): StoredTerminal => {
      const place = places.get(terminal as TerminalCtx);
      if (!place) throw new Error('routeCallShare: a tree ends at a terminal that is not in its context');
      return place;
    };
    const full = (1 << ctx.terminals.length) - 1;
    const halves = solution.halfOf ? Float64Array.from({ length: full + 1 }, (_, set) => solution.halfOf!(set)) : null;
    stored = {
      designs: solution.designs.map((design) => Object.entries(design).map(([key, value]): [string, unknown] => [key,
        key === 'root' ? copyRun(value as RunDesign, placeOf) : structuredClone(value)])),
      usages: solution.usages.map((usage) => ({ edges: structuredClone([...usage.edges.entries()]), nodes: structuredClone([...usage.nodes.entries()]) })),
      modelCost: solution.modelCost,
      seconds: solution.seconds,
      ...(solution.repairs !== undefined ? { repairs: solution.repairs } : {}),
      halves,
    };
  }
  const list = share.calls.get(key) ?? [];
  list.push({ graph, solution: stored });
  share.calls.set(key, list);
}
