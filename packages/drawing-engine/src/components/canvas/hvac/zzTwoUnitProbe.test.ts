// SCRATCH (never commit): two ducted units in one office under a slab with a tile ceiling: unit A's supply main down
// the middle, unit B's diffusers beyond it. Auto route (ducts only) as the app runs it; the crossovers and errors.
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, HvacElement, Point2D } from '../../../types';

import { runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { resolveUnitAirPorts } from './duct/ductAirPorts';
import { readDuctRunSpec } from './duct/ductTypes';
import { DEFAULT_PIPE_ROUTING_SETTINGS, setActivePipeRoutingSettings } from './pipeRoutingSettings';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SOFFIT = Number(env.PROBE_SOFFIT ?? 3800);
const CEILING = Number(env.PROBE_CEILING ?? 2700);
let serial = 0;
function place(definitionId: string, centre: Point2D, overrides: Partial<HvacElement> = {}, properties: Record<string, unknown> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  const rotation = overrides.rotation ?? 0;
  const turned = rotation % 180 !== 0;
  const w = turned ? def.depthMm : def.widthMm;
  const d = turned ? def.widthMm : def.depthMm;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.name, supplyZoneRatio: def.supplyZoneRatio ?? 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties },
    ...overrides,
    ...(w && d ? {} : {}),
  } as HvacElement;
}

it('two unit probe', { timeout: 1_800_000 }, async () => {
  setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS);
  const store = useSmartDrawingStore;
  store.setState({ hvacElements: [], walls: [], rooms: [], buildingParts: [], pipeRoutingSettings: { ...DEFAULT_PIPE_ROUTING_SETTINGS } } as never);
  useCondensatePreviewStore.getState().clear();
  const W = 16000;
  const D = 10000;
  const wall = (a: Point2D, b: Point2D) => store.getState().addWall({ startPoint: a, endPoint: b, thickness: 200 } as never, { skipHistory: true, skipRoomDetection: true });
  const corners: Point2D[] = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: D }, { x: 0, y: D }];
  corners.forEach((corner, index) => wall(corner, corners[(index + 1) % 4]!));
  store.getState().addRoom({ name: 'Office', wallIds: [], vertices: [{ x: 100, y: 100 }, { x: W - 100, y: 100 }, { x: W - 100, y: D - 100 }, { x: 100, y: D - 100 }] } as never);
  const parts: BuildingPart[] = [
    { id: 'slab', kind: 'slab', name: 'Slab', source: { kind: 'rooms', rooms: 'all' }, topMm: SOFFIT + 200, thicknessMm: 200, beams: null, edgeMm: 0, role: 'floor' } as BuildingPart,
    { id: 'ceiling', kind: 'ceiling', name: 'Ceiling', source: { kind: 'rooms', rooms: 'all' }, system: 'tile-600', levelMm: CEILING,
      grid: { layout: 'balanced', angleDeg: 0, offset: { x: 0, y: 0 } }, access: { unitPanel: 600, branchKits: true } } as BuildingPart,
  ];
  store.setState({ buildingParts: parts, buildingSettings: { ...store.getState().buildingSettings, routeInsideVoid: true, seatUnitsFirst: false } } as never);
  // A: FDUM140 at the west, its supply east down the middle. B: FDUM22 north of A's main, hung a little lower, its
  // supply south across A's main.
  const aDef = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === 'vrf-fdum140kxe6f')!;
  void aDef;
  const a = place('vrf-fdum140kxe6f', { x: 2500, y: 5000 }, { rotation: Number(env.PROBE_A_ROT ?? 90), elevation: Number(env.PROBE_A_ELEV ?? 3130) }, { airSystemTag: 'DU-1', airflowLps: Number(env.PROBE_A_LPS ?? 450) });
  const b = place('vrf-fdum22kxe6f-w', { x: Number(env.PROBE_B_X ?? 9500), y: Number(env.PROBE_B_Y ?? 2200) }, { rotation: Number(env.PROBE_B_ROT ?? 180), elevation: Number(env.PROBE_B_ELEV ?? 3130) }, { airSystemTag: 'DU-2' });
  const sq = (x: number, y: number) => ({ ...place('terminal-square-595-300', { x, y }), elevation: CEILING });
  const rg = (x: number, y: number) => ({ ...place('terminal-return-eggcrate-595-300', { x, y }), elevation: CEILING });
  const aXs = (env.PROBE_A_XS ?? '6000,9500,13000').split(',').map(Number);
  const aTerminals = [...aXs.map((x) => sq(x, 3500)), ...aXs.map((x) => sq(x, 6500)), rg(2500, 1500), rg(2500, 8500)];
  const bTerminals = [sq(8000, 8400), sq(11000, 8400), rg(Number(env.PROBE_B_RG_X ?? 6500), Number(env.PROBE_B_RG_Y ?? 1600))];
  const assign = (element: HvacElement, unit: HvacElement) => ({ ...element, properties: { ...element.properties, airSystem: { unitId: unit.id } } });
  const all = [a, b, ...aTerminals.map((element) => (env.PROBE_ASSIGN !== '0' ? assign(element, a) : element)), ...bTerminals.map((element) => (env.PROBE_ASSIGN !== '0' ? assign(element, b) : element))];
  store.getState().commitHvacElementCommand('Place', { add: all.map((element) => ({ ...element, roomId: store.getState().rooms[0]!.id })) });
  if (env.PROBE_DUMP) {
    const now = store.getState();
    const scene = { hvacElements: now.hvacElements, walls: now.walls, rooms: now.rooms, pipeRoutingSettings: now.pipeRoutingSettings, ductSettings: now.ductSettings,
      condensateSettings: now.condensateSettings, buildingParts: now.buildingParts, buildingSettings: now.buildingSettings };
    fs.writeFileSync(env.PROBE_DUMP, JSON.stringify({ scene, unitA: a.id, unitB: b.id }));
  }
  const out: string[] = [];
  const line = (...parts2: unknown[]) => out.push(parts2.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  for (const unit of [a, b]) line('PORTS', unit.id, resolveUnitAirPorts(unit).map((port) => ({ kind: port.kind, lip: { x: Math.round(port.lip.x), y: Math.round(port.lip.y), z: Math.round(port.lip.z) }, normal: { x: Math.round(port.normal.x), y: Math.round(port.normal.y) }, w: port.widthMm, h: port.heightMm })));
  const started = Date.now();
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true }, scope: 'drawing', inlineTasks: true, duct: { shape: (env.PROBE_SHAPE ?? 'rectangular') as never, fanSpeed: 'hi', rebuildExisting: true } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified) break;
    if (preview.message) { line('MESSAGE', preview.message); break; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const unified = useCondensatePreviewStore.getState().unified;
  line('MS', Date.now() - started);
  for (const entry of unified?.ducts?.units ?? []) {
    line('UNIT', entry.unitId, entry.status, 'runs', entry.runIds.length, 'served', entry.terminalIds.length);
    for (const note of entry.notes.slice(0, 12)) line('   NOTE', note.slice(0, 220));
  }
  for (const run of unified?.ducts?.elementsToAdd ?? []) {
    const spec = readDuctRunSpec(run);
    if (!spec) continue;
    const crossings = Object.entries(spec.nodeOverrides).filter(([, value]) => (value as { crossing?: unknown }).crossing);
    if (!crossings.length && env.PROBE_ALL !== '1') continue;
    line('RUN', run.id, spec.service, spec.start.kind, '->', spec.end.kind, crossings.length ? `CROSSINGS ${JSON.stringify(crossings)}` : '');
    line('   PATH', spec.path.map((point) => [Math.round(point.x), Math.round(point.y), Math.round(point.z)]));
    line('   LEGS', spec.legs.map((leg) => (leg.diameterMm ? `d${leg.diameterMm}` : `${leg.widthMm}x${leg.heightMm}`)));
  }
  for (const issue of unified?.issues ?? []) line('ISSUE', issue.slice(0, 220));
  // B alone around A's design as applied: everything the designer says.
  {
    const { generateAutoDuctInShape } = await import('./duct/ductAutoLayout');
    const { ductDesignInBuilding } = await import('./drawingBuilding');
    const { setActiveRoutingBuilding } = await import('./buildingRoutingState');
    const { ductWallInputs } = await import('./duct/ductBuilding');
    const state = store.getState();
    const scene = [...state.hvacElements, ...(unified?.ducts?.elementsToAdd ?? []).filter((run) => (readDuctRunSpec(run)?.start as { unitId?: string } | undefined)?.unitId === a.id || true)];
    const inBuilding = ductDesignInBuilding(state.ductSettings);
    const previous = setActiveRoutingBuilding(inBuilding.building);
    try {
      const own = bTerminals.map((element) => element.id);
      const auto = generateAutoDuctInShape(scene.filter((element) => !(element.type === 'duct' && JSON.stringify(element.properties).includes(b.id))), {
        unitId: b.id, terminalIds: env.PROBE_B_SUPPLY_ONLY === '1' ? own.slice(0, 2) : own, fanSpeed: 'hi', layout: 'auto', shape: (env.PROBE_SHAPE ?? 'rectangular') as never,
        services: { supply: true, return: env.PROBE_B_SUPPLY_ONLY !== '1' }, rebuildExisting: true, walls: ductWallInputs(state.walls), rooms: state.rooms.map((room) => ({ id: room.id, vertices: room.vertices })),
      }, inBuilding.settings);
      line('B ALONE designs', auto.designs.length, 'errors', auto.designs.map((design) => design.errors));
      for (const issue of [...auto.issues, ...auto.services.flatMap((service) => service.issues)]) line('   B', issue.severity, issue.code, issue.message.slice(0, 260));
      const design = auto.designs[auto.selected];
      for (const run of design?.runs ?? []) {
        const spec = readDuctRunSpec(run)!;
        const crossings = Object.entries(spec.nodeOverrides).filter(([, value]) => (value as { crossing?: unknown }).crossing);
        line('   B RUN', spec.service, spec.start.kind, '->', spec.end.kind, crossings.length ? `CROSSINGS ${JSON.stringify(crossings)}` : '', JSON.stringify(spec.path.map((point) => [Math.round(point.x), Math.round(point.y), Math.round(point.z)])));
      }
    } finally {
      setActiveRoutingBuilding(previous);
    }
  }
  fs.writeFileSync(`D:/claude-perf/audit-probes/two-unit-${env.PROBE_TAG ?? 'now'}.txt`, out.join('\n'));
});
