// TEMPORARY probe (deleted before commit): a corridor building like the user's screenshots (or a golden case), Auto
// route's refrigerant pipes measured: levels, ups and downs along each unit's path, elbows.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./__fixtures__/nodeBuiltins.d.ts" />
import { writeFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../store';
import type { HvacElement, Point2D } from '../../../types';

import { selectCorpusCases } from './__fixtures__/autoRouteCorpus';
import { FROZEN_NOW } from './__fixtures__/autoRouteFingerprint';
import { runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { DEFAULT_PIPE_ROUTING_SETTINGS, resolvePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import type { AutoRouteServices, UnifiedAutoRouteResult } from './unifiedAutoRoute';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const OUT = env.PROBE_OUT ?? 'D:/claude-perf/corridor';
/** PROBE_SETTINGS: JSON of pipe routing settings laid over the defaults. */
const OVERRIDES = env.PROBE_SETTINGS ? JSON.parse(env.PROBE_SETTINGS) as Record<string, unknown> : {};

let serial = 0;
function place(definitionId: string, centre: Point2D, properties: Record<string, unknown> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.name, supplyZoneRatio: def.supplyZoneRatio ?? 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties },
  } as HvacElement;
}

interface Layout { rooms: number; roomWidth: number; roomDepth: number; corridor: number }
const LAYOUT: Layout = { rooms: Number(env.PROBE_ROOMS ?? 5), roomWidth: 5000, roomDepth: 6000, corridor: 2000 };

function applySettings(): void {
  const routing = resolvePipeRoutingSettings({ ...DEFAULT_PIPE_ROUTING_SETTINGS, ...OVERRIDES });
  setActivePipeRoutingSettings(routing);
  useSmartDrawingStore.setState({ pipeRoutingSettings: { ...routing } } as never);
}

function drawCorridor(layout: Layout): void {
  serial = 0;
  const store = useSmartDrawingStore;
  store.setState({ hvacElements: [], walls: [], rooms: [] } as never);
  useCondensatePreviewStore.getState().clear();
  const W = layout.rooms * layout.roomWidth;
  const top = layout.roomDepth;
  const bottom = top + layout.corridor;
  const H = bottom + layout.roomDepth;
  const wall = (a: Point2D, b: Point2D, thickness: number) =>
    store.getState().addWall({ startPoint: a, endPoint: b, thickness } as never, { skipHistory: true, skipRoomDetection: true });
  const corners: Point2D[] = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  corners.forEach((corner, index) => wall(corner, corners[(index + 1) % 4]!, 200));
  wall({ x: 0, y: top }, { x: W, y: top }, 150);
  wall({ x: 0, y: bottom }, { x: W, y: bottom }, 150);
  for (let k = 1; k < layout.rooms; k += 1) {
    wall({ x: k * layout.roomWidth, y: 0 }, { x: k * layout.roomWidth, y: top }, 150);
    wall({ x: k * layout.roomWidth, y: bottom }, { x: k * layout.roomWidth, y: H }, 150);
  }
  const rooms: Array<{ name: string; minX: number; maxX: number; minY: number; maxY: number }> = [];
  for (let k = 0; k < layout.rooms; k += 1) {
    rooms.push({ name: `T${k + 1}`, minX: k * layout.roomWidth, maxX: (k + 1) * layout.roomWidth, minY: 0, maxY: top });
    rooms.push({ name: `B${k + 1}`, minX: k * layout.roomWidth, maxX: (k + 1) * layout.roomWidth, minY: bottom, maxY: H });
  }
  rooms.push({ name: 'Corridor', minX: 0, maxX: W, minY: top, maxY: bottom });
  for (const room of rooms) {
    store.getState().addRoom({ name: room.name, wallIds: [], vertices: [
      { x: room.minX + 90, y: room.minY + 90 }, { x: room.maxX - 90, y: room.minY + 90 }, { x: room.maxX - 90, y: room.maxY - 90 }, { x: room.minX + 90, y: room.maxY - 90 },
    ] } as never);
  }
  const units: HvacElement[] = [];
  for (let k = 0; k < layout.rooms; k += 1) {
    units.push(place('vrf-fdt28kxze1', { x: k * layout.roomWidth + layout.roomWidth / 2, y: top / 2 }));
    units.push(place('vrf-fdt28kxze1', { x: k * layout.roomWidth + layout.roomWidth / 2, y: bottom + layout.roomDepth / 2 }));
  }
  units.push(place('vrf-fdc280kxze1', { x: W + 1500, y: (top + bottom) / 2 }));
  if (env.PROBE_DRAINS === '1') units.push(place('condensate-floor-gully', { x: W - 600, y: (top + bottom) / 2 }));
  const roomList = store.getState().rooms;
  const roomOf = (element: HvacElement) => {
    const x = element.position.x + element.width / 2;
    const y = element.position.y + element.depth / 2;
    return roomList.find((room) => x >= room.vertices[0]!.x && x <= room.vertices[1]!.x && y >= room.vertices[0]!.y && y <= room.vertices[2]!.y)?.id;
  };
  store.getState().commitHvacElementCommand('Place', { add: units.map((element) => {
    const roomId = roomOf(element);
    return roomId ? { ...element, roomId } : element;
  }) });
}

const PIPES_ONLY: AutoRouteServices = { gas: true, liquid: true, condensate: env.PROBE_DRAINS === '1', supplyDuct: false, returnDuct: false };

async function route(services: AutoRouteServices): Promise<UnifiedAutoRouteResult> {
  runAutoRoute({ services, scope: 'drawing', profile: undefined, duct: { shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified) return preview.unified;
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

interface Node3 { x: number; y: number; z: number }
const nodesOf = (element: HvacElement): Node3[] => {
  const raw = element.properties.routeNodes3d as Array<{ x: number; y: number; z?: number }> | undefined;
  if (Array.isArray(raw) && raw.length >= 2) return raw.map((node) => ({ x: node.x, y: node.y, z: node.z ?? 0 }));
  return ((element.properties.routePoints as Point2D[] | undefined) ?? []).map((point) => ({ x: point.x, y: point.y, z: 0 }));
};

interface End { id: string | null; role: string | null }
const endOf = (connection: unknown): End => {
  const raw = (connection && typeof connection === 'object' ? connection : {}) as Record<string, unknown>;
  return { id: typeof raw.sourceElementId === 'string' ? raw.sourceElementId : null, role: typeof raw.terminalRole === 'string' ? raw.terminalRole : null };
};

/** Bends of a run: accumulated change of direction over 90 degrees, split into those with a vertical part and plan ones. */
function bends(nodes: Node3[]) {
  let vertical = 0;
  let plan = 0;
  let previous: Node3 | null = null;
  for (let index = 1; index < nodes.length; index += 1) {
    const a = nodes[index - 1]!;
    const b = nodes[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (length < 0.5) continue;
    const direction = { x: (b.x - a.x) / length, y: (b.y - a.y) / length, z: (b.z - a.z) / length };
    if (previous) {
      const turn = Math.acos(Math.max(-1, Math.min(1, previous.x * direction.x + previous.y * direction.y + previous.z * direction.z))) / (Math.PI / 2);
      if (Math.abs(previous.z) > 0.01 || Math.abs(direction.z) > 0.01) vertical += turn;
      else plan += turn;
    }
    previous = direction;
  }
  return { vertical, plan };
}

function paths(pipes: HvacElement[], units: HvacElement[]) {
  const outdoorIds = new Set(units.filter((unit) => unit.type === 'outdoor-unit' || unit.category === 'outdoor-unit').map((unit) => unit.id));
  const indoor = units.filter((unit) => !outdoorIds.has(unit.id) && unit.category === 'indoor-unit');
  const out: Array<{ unit: string; line: string; levels: number[]; reversals: number }> = [];
  for (const line of ['gas', 'liquid']) {
    const mine = pipes.filter((pipe) => pipe.properties.lineKind === line);
    for (const unit of indoor) {
      let current = mine.find((pipe) => [endOf(pipe.properties.startConnection), endOf(pipe.properties.endConnection)].some((end) => end.id === unit.id));
      if (!current) continue;
      const chain: Node3[][] = [];
      let toward: string = unit.id;
      const seen = new Set<string>();
      for (let guard = 0; current && guard < 60; guard += 1) {
        seen.add(current.id);
        const start = endOf(current.properties.startConnection);
        const end = endOf(current.properties.endConnection);
        const nodes = nodesOf(current);
        const atStart: boolean = start.id === toward;
        chain.push(atStart ? [...nodes].reverse() : nodes);
        const upstream: End = atStart ? end : start;
        if (!upstream.id || outdoorIds.has(upstream.id)) break;
        const kitId: string = upstream.id;
        toward = kitId;
        current = mine.find((pipe) => !seen.has(pipe.id) && [endOf(pipe.properties.startConnection), endOf(pipe.properties.endConnection)]
          .some((candidate) => candidate.id === kitId && candidate.role === 'inlet'));
      }
      const levels: number[] = [];
      for (const node of chain.reverse().flat()) if (!levels.length || Math.abs(node.z - levels.at(-1)!) > 1) levels.push(Math.round(node.z));
      let reversals = 0;
      for (let index = 1; index + 1 < levels.length; index += 1) {
        const before = Math.sign(levels[index]! - levels[index - 1]!);
        const after = Math.sign(levels[index + 1]! - levels[index]!);
        if (before && after && before !== after) reversals += 1;
      }
      // (Sampled S-bends give many levels: keep the ends and the turning points.)
      const turning = levels.filter((level, index) => index === 0 || index === levels.length - 1
        || Math.sign(level - levels[index - 1]!) !== Math.sign(levels[index + 1]! - level));
      out.push({ unit: unit.id, line, levels: turning, reversals });
    }
  }
  return out;
}

describe.runIf(env.PROBE === '1')('corridor probe', () => {
  it('routes and measures', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(FROZEN_NOW);
    if (env.PROBE_TRACE === '1') (globalThis as { __probeTrace?: (name: string, data: unknown) => void }).__probeTrace = (name, data) => console.log('TRACE', name, JSON.stringify(data));
    if (env.PROBE_CANDIDATES === '1') (globalThis as { __debugCandidates?: boolean }).__debugCandidates = true;
    if (env.PROBE_CANDIDATES === '1') (globalThis as { __debugLow?: boolean }).__debugLow = true;
    const corpus = env.PROBE_CASE ? selectCorpusCases(env.PROBE_CASE)[0]! : null;
    if (corpus) corpus.draw();
    else drawCorridor(LAYOUT);
    applySettings();
    const started = performance.now();
    const result = await route(corpus?.services ?? PIPES_ONLY);
    const ms = Math.round(performance.now() - started);
    const refrigerant = result.refrigerant;
    const added = refrigerant?.elementsToAdd ?? [];
    const pipes = added.filter((element) => element.type === 'refrigerant-pipe');
    const kits = added.filter((element) => element.type === 'refrigerant-branch-kit');
    const routes = paths(pipes, useSmartDrawingStore.getState().hvacElements);
    const plans = [...new Set(pipes.map((pipe) => { const plan = pipe.properties.networkLevelPlan as { gasElevationMm?: number; liquidElevationMm?: number; arrangement?: string } | undefined;
      return `${Math.round(plan?.gasElevationMm ?? 0)}/${Math.round(plan?.liquidElevationMm ?? 0)} ${plan?.arrangement}`; }))];
    const total = (line: string, key: 'vertical' | 'plan') => Math.round(pipes.filter((pipe) => pipe.properties.lineKind === line).reduce((sum, pipe) => sum + bends(nodesOf(pipe))[key], 0) * 10) / 10;
    const length = (line: string) => Math.round(pipes.filter((pipe) => pipe.properties.lineKind === line).reduce((sum, pipe) => {
      const nodes = nodesOf(pipe);
      let run = 0;
      for (let index = 1; index < nodes.length; index += 1) run += Math.hypot(nodes[index]!.x - nodes[index - 1]!.x, nodes[index]!.y - nodes[index - 1]!.y, nodes[index]!.z - nodes[index - 1]!.z);
      return sum + run;
    }, 0));
    const drains = result.condensate?.perUnit.map((unit) => unit.status) ?? [];
    console.log('TIMINGS', JSON.stringify(result.timings?.steps ?? []));
    console.log('SUMMARY', JSON.stringify({ ms, connected: refrigerant?.connectedIndoorIds.length, unconnected: refrigerant?.unconnectedIndoorIds.length, plans,
      strategy: result.coordination?.strategy, belowCeilingM: Math.round((result.refrigerantBelowCeilingMm ?? 0) / 100) / 10, clashes: result.clashes.length, blocking: (result.blockingIssues ?? []).length,
      drains: Object.fromEntries([...new Set(drains)].map((status) => [status, drains.filter((entry) => entry === status).length])),
      pipes: pipes.length, kits: kits.length,
      materials: Object.fromEntries(['hard', 'flexible'].map((material) => [material, pipes.filter((pipe) => (pipe.properties.segmentMaterials as string[] | undefined)?.[0] === material).length])),
      gas: { verticalBends: total('gas', 'vertical'), planBends: total('gas', 'plan'), m: length('gas') / 1000, upDownPaths: routes.filter((entry) => entry.line === 'gas' && entry.reversals > 1).length },
      liquid: { verticalBends: total('liquid', 'vertical'), planBends: total('liquid', 'plan'), m: length('liquid') / 1000, upDownPaths: routes.filter((entry) => entry.line === 'liquid' && entry.reversals > 1).length },
      issues: [...new Set([...(result.issues ?? []), ...(refrigerant?.issues ?? [])])].filter((issue) => /side by side|below the|stacked|level|could not|not connected|left out/i.test(issue)).map((issue) => issue.slice(0, 220)) }));
    for (const entry of routes) console.log('PATH', JSON.stringify(entry));
    const scene = { walls: useSmartDrawingStore.getState().walls.map((wall) => ({ a: wall.startPoint, b: wall.endPoint, t: wall.thickness })),
      units: useSmartDrawingStore.getState().hvacElements.map((element) => ({ id: element.id, type: element.type, x: element.position.x, y: element.position.y, w: element.width, d: element.depth })),
      pipes: [...pipes, ...(result.condensate?.elementsToAdd ?? []).filter((element) => Array.isArray(element.properties.routeNodes3d))]
        .map((pipe) => ({ id: pipe.id, line: pipe.properties.lineKind ?? 'condensate', dia: pipe.properties.pipeDiameterMm, od: pipe.properties.outerDiameterMm, nodes: nodesOf(pipe) })),
      kits: kits.map((kit) => ({ id: kit.id, type: kit.type, x: kit.position.x, y: kit.position.y, w: kit.width, d: kit.depth, rotation: kit.rotation })) };
    writeFileSync(`${OUT}-scene.json`, JSON.stringify(scene));
    expect(pipes.length).toBeGreaterThan(0);
  }, 3_600_000);
});
