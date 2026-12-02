/**
 * The tree router's answers shared between a unit's two designs (routeCallShare.ts): taken only for exactly the same
 * question, and then exactly the answer the router gives — the same object down to the order of its keys, its terminal
 * ends the asking design's own — and a copy nothing done to it can change.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../../types';
import { resolveUnitAirPorts } from '../ductAirPorts';
import type { ServiceCtx } from '../ductAutoContext';
import { generateAutoDuct, inspectAutoDuctRouting, type AutoDuctRequest } from '../ductAutoLayout';
import { DEFAULT_DUCT_SETTINGS } from '../ductSettings';
import { defaultSizingBasis } from '../ductSystemSizing';
import { terminalEnvelope, typicalTerminalSpec } from '../ductTerminals';

import type { RunDesign, ServiceDesign } from './designTree';
import { newRouteCallShare, reuseRouteCall, routeCallKey, storeRouteCall } from './routeCallShare';
import type { RoutingGraph } from './routingGraph';
import { SizingModel } from './sizingModel';
import { emptyCuts, routeTrees, type SteinerOptions, type SteinerSolution } from './steinerArborescence';

const unit: HvacElement = {
  id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
  elevation: 2400, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, roomId: 'r', properties: { modelCode: 'FDUM22KXE6F-W', airSystemTag: 'DU-1' },
};
function diffuser(id: string, centre: Point2D): HvacElement {
  const spec = typicalTerminalSpec('square-4way', 200);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 }, rotation: 0,
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, roomId: 'r', properties: { terminal: spec },
  };
}
const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
const scene = [unit, ...[-3600, -1200, 1200, 3600].map((across, index) => diffuser(`d${index + 1}`, { x: supply.lip.x + across, y: supply.lip.y - 2800 }))];
const request: AutoDuctRequest = {
  unitId: 'fdum', terminalIds: ['d1', 'd2', 'd3', 'd4'], fanSpeed: 'hi', layout: 'auto', services: { supply: true, return: false },
  rebuildExisting: false, shape: 'rect', sizing: { supply: defaultSizingBasis(DEFAULT_DUCT_SETTINGS, 'supply', null, 'hi') },
};

/** A design's supply context and its rect router's grid, as Auto duct builds them (each call builds them anew). */
function contextAndGrid(): { ctx: ServiceCtx; graph: RoutingGraph } {
  let found: { ctx: ServiceCtx; graph: RoutingGraph } | null = null;
  inspectAutoDuctRouting((entry) => { if (!found && entry.shape === 'rect') found = { ctx: entry.ctx, graph: entry.graph }; });
  try {
    generateAutoDuct(scene, request, DEFAULT_DUCT_SETTINGS);
  } finally {
    inspectAutoDuctRouting(null);
  }
  return found!;
}

const AIRFLOW = 600;
function question(ctx: ServiceCtx): { model: SizingModel; options: SteinerOptions } {
  const model = new SizingModel(ctx, 'rect', AIRFLOW);
  return { model, options: { lambda: model.pricePerPa, label: 'tree', fanOutletMm: 1100, shortOutletPenaltyPa: 0, maxTerminals: 8, cuts: emptyCuts() } };
}

/** The answer as text, each terminal end by its id, side and lip (so equal text is the same answer, keys in order). */
function answerText(solution: SteinerSolution | null): string {
  if (!solution) return 'null';
  return JSON.stringify({
    designs: solution.designs.map((design) => JSON.stringify(design, (key, value) => (key === 'terminal'
      ? `T:${value.element.id}:${value.normal.x},${value.normal.y}:${value.lip.x},${value.lip.y}` : value))),
    usages: solution.usages.map((usage) => [[...usage.edges], [...usage.nodes]]), modelCost: solution.modelCost, repairs: solution.repairs ?? null,
    keys: Object.keys(solution),
  });
}
function terminalEnds(design: ServiceDesign): unknown[] {
  const ends: unknown[] = [];
  const walk = (run: RunDesign) => {
    if (run.end.kind === 'terminal') ends.push(run.end.terminal);
    run.taps.forEach((tap) => walk(tap.child));
    if (run.end.kind === 'split') run.end.children.forEach(walk);
  };
  walk(design.root);
  return ends;
}

describe("the tree router's answers shared between a unit's designs", () => {
  it('the same question from the other design (its own context, built anew) gets exactly the answer the router gives it, ends at its own terminals', { timeout: 120_000 }, () => {
    const first = contextAndGrid();
    const second = contextAndGrid();
    expect(second.ctx).not.toBe(first.ctx);
    const asked = question(first.ctx);
    const answer = routeTrees(first.ctx, asked.model, first.graph, asked.options);
    expect(answer?.designs.length).toBeGreaterThan(0);
    const share = newRouteCallShare();
    const key = routeCallKey(first.ctx, asked.model, AIRFLOW, asked.options, undefined);
    storeRouteCall(share, key, first.graph, first.ctx, answer);
    const again = question(second.ctx);
    const secondKey = routeCallKey(second.ctx, again.model, AIRFLOW, again.options, undefined);
    expect(secondKey).toBe(key);
    const reused = reuseRouteCall(share, secondKey, second.graph, second.ctx);
    expect(share.reused).toBe(1);
    // Exactly what the router answers the second design itself.
    expect(answerText(reused ?? null)).toBe(answerText(routeTrees(second.ctx, again.model, second.graph, again.options)));
    // Its terminal ends are the second design's terminal objects (or their spigot sides), not the first's.
    const own = new Set(second.ctx.terminals.flatMap((terminal) => [terminal, ...(terminal.variants ?? [])]));
    for (const design of reused!.designs) for (const end of terminalEnds(design)) expect(own.has(end as never)).toBe(true);
    // A copy: what the second design does to its trees reaches neither the first's nor the next copy.
    reused!.designs[0]!.root.vertices.push({ x: 1e9, y: 1e9 });
    expect(answerText(reuseRouteCall(share, secondKey, second.graph, second.ctx) ?? null)).toBe(answerText(answer));
  });

  it('another question is never answered from the share: other cuts, another price of pressure, another grid', { timeout: 120_000 }, () => {
    const { ctx, graph } = contextAndGrid();
    const asked = question(ctx);
    const share = newRouteCallShare();
    const key = routeCallKey(ctx, asked.model, AIRFLOW, asked.options, undefined);
    storeRouteCall(share, key, graph, ctx, routeTrees(ctx, asked.model, graph, asked.options));
    const cut = emptyCuts();
    cut.tees.set(1, new Set([0]));
    expect(routeCallKey(ctx, asked.model, AIRFLOW, { ...asked.options, cuts: cut }, undefined)).not.toBe(key);
    expect(routeCallKey(ctx, asked.model, AIRFLOW, { ...asked.options, lambda: asked.options.lambda * 2 }, undefined)).not.toBe(key);
    expect(routeCallKey(ctx, asked.model, AIRFLOW + 1, asked.options, undefined)).not.toBe(key);
    // (The memo and the deadline are not part of the question: they never change an answer.)
    expect(routeCallKey(ctx, asked.model, AIRFLOW, { ...asked.options, deadline: Date.now() }, undefined)).toBe(key);
    const shifted: RoutingGraph = { ...graph, edgeLength: Float64Array.from(graph.edgeLength, (length, index) => (index === 0 ? length + 1 : length)) };
    expect(reuseRouteCall(share, key, shifted, ctx)).toBeUndefined();
    expect(reuseRouteCall(share, key, graph, ctx)).toBeDefined();
  });

  it('keeps "no tree" as an answer too', () => {
    const { ctx, graph } = contextAndGrid();
    const share = newRouteCallShare();
    storeRouteCall(share, 'q', graph, ctx, null);
    expect(reuseRouteCall(share, 'q', graph, ctx)).toBeNull();
    expect(reuseRouteCall(share, 'other', graph, ctx)).toBeUndefined();
  });
});
