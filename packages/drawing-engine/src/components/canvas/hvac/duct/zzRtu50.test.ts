// Scratch (not committed): a 50 RT rooftop demonstration for the user (18 November 2026). A Trane IntelliPak-50 (50 TR,
// 33,978 m³/h, down-flow on its curb) on the roof of a 40 x 30 m open hall (roof top 4600, ceiling 2700), the supply
// diffusers and return grilles Propose terminals gives it, the project criteria of a new document (open-plan office,
// RC 40). Writes the app scene D:/claude-perf/scenes/rtu50-1118.json; with PROBE_ROUTE, Auto route in the engine too.
import fs from 'node:fs';

import { describe, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import type { ServiceCtx } from './ductAutoContext';
import { inspectAutoDuctContexts } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { zonedDesigns } from './optimizer/zonedDesign';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { proposeTerminals } from './ductUnitAdvice';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const W = Number(env.PROBE_W ?? 52000);
const H = Number(env.PROBE_H ?? 36000);
const ROOF_TOP = Number(env.PROBE_ROOF ?? 4600);
const CEILING = Number(env.PROBE_CEILING ?? 2700);

describe('rtu50', () => {
  it('writes the scene (and routes it with PROBE_ROUTE)', { timeout: 1_500_000 }, () => {
    const capture = JSON.parse(fs.readFileSync('D:/claude-perf/scenes/user-hall-1117.json', 'utf8')).scene;
    const t = 75;
    const walls = capture.walls.map((wall: Record<string, unknown> & { startPoint: Point2D; endPoint: Point2D }) => {
      const horizontal = Math.abs(wall.startPoint.y - wall.endPoint.y) < 1;
      const low = horizontal ? wall.startPoint.y < 3000 : wall.startPoint.x < 5000;
      const map = (p: Point2D) => (horizontal
        ? { x: p.x < 5000 ? -t : W + t, y: low ? -t : H + t }
        : { x: low ? -t : W + t, y: p.y < 3000 ? -t : H + t });
      const startPoint = map(wall.startPoint);
      const endPoint = map(wall.endPoint);
      const inward = horizontal ? { x: 0, y: low ? t : -t } : { x: low ? t : -t, y: 0 };
      const line = (sign: number) => ({ start: { x: startPoint.x + inward.x * sign, y: startPoint.y + inward.y * sign }, end: { x: endPoint.x + inward.x * sign, y: endPoint.y + inward.y * sign } });
      const length = Math.hypot(endPoint.x - startPoint.x, endPoint.y - startPoint.y);
      return { ...wall, startPoint, endPoint, interiorLine: line(1), exteriorLine: line(-1), properties3D: { ...(wall.properties3D as object), height: ROOF_TOP - 200, computedLength: length } };
    });
    const room = {
      ...capture.rooms[0], id: 'hall', name: 'Open hall',
      vertices: [{ x: W, y: H }, { x: 0, y: H }, { x: 0, y: 0 }, { x: W, y: 0 }],
      area: W * H, perimeter: 2 * (W + H), centroid: { x: W / 2, y: H / 2 },
      properties3D: { ...capture.rooms[0].properties3D, ceilingHeight: CEILING, computedAreaM2: (W * H) / 1e6, computedVolumeM3: (W * H * CEILING) / 1e9 },
    };
    const settings = resolveDuctSettings({ ...capture.ductSettings, soffitMm: ROOF_TOP - 200, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) });
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
    const curb = 357;
    const unit = upgradePackagedSupport({
      id: 'rtu', type: 'packaged-ac', category: 'packaged-unit', subtype: definition.subtype, modelLabel: definition.modelLabel,
      position: { x: W / 2 - definition.widthMm / 2, y: H / 2 - definition.depthMm / 2 },
      rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: ROOF_TOP + curb, mountType: 'floor',
      label: definition.name, supplyZoneRatio: 0.5,
      properties: { definitionId: definition.id, ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'RTU-1', ...(env.PROBE_DUCTED ? {} : { returnAir: 'ceiling' }) },
    } as HvacElement);
    // One of each placed by hand (as the user starts), then Propose terminals fills the room with what the air needs.
    const seed = (id: string, label: string, centre: Point2D, kind: DuctTerminalKind): HvacElement => {
      const spec = typicalTerminalSpec(kind, 300);
      const envelope = terminalEnvelope(spec);
      return {
        id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
        rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: CEILING, mountType: 'ceiling',
        label, supplyZoneRatio: 0.5, roomId: 'hall', properties: { terminal: spec, airSystem: { unitId: 'rtu' } },
      } as HvacElement;
    };
    let elements: HvacElement[] = [unit, seed('sd-seed', 'SAD-1', { x: 6000, y: 6000 }, 'square-4way'), seed('rg-seed', 'RAG-1', { x: 14000, y: 24000 }, 'return-egg-crate')];
    if (env.PROBE_GRID) {
      // As a designer lays them out: the diffusers on a regular ceiling grid (8 x 6), the return grilles between their
      // rows (8 x 5), every one Ø300.
      const columns = 8;
      const dx = W / columns;
      const dy = H / 6;
      elements = [unit];
      for (let row = 0; row < 6; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          elements.push(seed(`sd${row * columns + column + 1}`, `SAD-${row * columns + column + 1}`, { x: dx / 2 + column * dx, y: dy / 2 + row * dy }, 'square-4way'));
        }
      }
      for (let row = 0; row < 5; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          elements.push(seed(`rg${row * columns + column + 1}`, `RAG-${row * columns + column + 1}`, { x: dx / 2 + column * dx + dx / 2 * (row % 2 ? 1 : 0) - dx / 4, y: dy + row * dy }, 'return-egg-crate'));
        }
      }
    }
    let counter = 0;
    const airflow = 33978;
    for (const service of env.PROBE_GRID ? [] : (['supply', 'return'] as const)) {
      const ids = elements.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id);
      const proposal = proposeTerminals(elements, [room as unknown as Room], 'rtu', ids, service, airflow, settings, () => `rtu50-${service}-${(counter += 1)}`);
      if (!proposal) throw new Error(`no ${service} proposal`);
      const updates = new Map(proposal.updates.map((update) => [update.id, update]));
      elements = [...elements.map((element) => updates.get(element.id) ?? element), ...proposal.add];
    }
    // In the 2700 ceiling, each for the unit's air system.
    elements = elements.map((element) => (element.type === 'diffuser' || element.type === 'return-grille'
      ? { ...element, elevation: CEILING, roomId: 'hall', properties: { ...element.properties, airSystem: { unitId: 'rtu' } } } : element));
    const scene = {
      ...capture, hvacElements: elements, walls, rooms: [room],
      ductSettings: { ...capture.ductSettings, soffitMm: ROOF_TOP - 200, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) },
      buildingParts: [{ id: 'hall-roof', kind: 'slab', name: 'Roof slab', source: { kind: 'rooms', rooms: 'all' }, topMm: ROOF_TOP, thicknessMm: 200, beams: null, edgeMm: 0, role: 'roof' }],
    };
    fs.writeFileSync('D:/claude-perf/scenes/rtu50-1118.json', JSON.stringify({ scene }));
    const out: string[] = [];
    const supply = elements.filter((element) => element.type === 'diffuser');
    const grilles = elements.filter((element) => element.type === 'return-grille');
    out.push(`SCENE unit el ${unit.elevation} supply ${supply.length} (${[...new Set(supply.map((element) => `${(element.properties.terminal as { kind: string; neckDiameterMm: number }).kind} Ø${(element.properties.terminal as { neckDiameterMm: number }).neckDiameterMm}`))].join(', ')}) return ${grilles.length} (${[...new Set(grilles.map((element) => `${(element.properties.terminal as { kind: string }).kind} Ø${(element.properties.terminal as { neckDiameterMm: number }).neckDiameterMm}`))].join(', ')})`);
    if (env.PROBE_ROUTE) {
      let supplyCtx: ServiceCtx | null = null;
      inspectAutoDuctContexts((found) => { if (found.service === 'supply') supplyCtx ??= found; });
      const started = Date.now();
      const result = planAutoRouteDucts(elements, { supply: true, return: true }, {
        settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...room, designCriteria: null }],
      } as unknown as Parameters<typeof planAutoRouteDucts>[2]);
      const entry = result.units[0]!;
      const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
      out.push(`ROUTE ${((Date.now() - started) / 1000).toFixed(0)} s ${entry.status} runs ${result.elementsToAdd.length} served ${new Set(ends).size}/${supply.length + grilles.length}`);
      out.push(...entry.services.map((service) => `  ${service.service}: ${service.layout}`));
      out.push(...(entry.notes ?? []).filter((note) => !/ neck at /.test(note)).slice(0, 12).map((note) => `  NOTE ${note.slice(0, 300)}`));
      out.push(...(entry.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => `  ERROR ${issue.code} ${issue.message.slice(0, 300)}`));
      out.push(...(entry.advice ?? []).map((advice) => `  ADVICE ${advice.kind}`));
      inspectAutoDuctContexts(null);
      if (env.PROBE_ZONES && supplyCtx) {
        const ctx = supplyCtx as ServiceCtx;
        const centre = (id: string) => { const element = elements.find((candidate) => candidate.id === id)!; return { x: Math.round(element.position.x + element.width / 2), y: Math.round(element.position.y + element.depth / 2) }; };
        out.push(`CTX port ${JSON.stringify({ lip: ctx.port.lip, n: ctx.port.normal, w: ctx.port.widthMm, h: ctx.port.heightMm })} bottomZ ${ctx.bottomZ} maxH ${ctx.maxHeightMm} obstacles ${ctx.obstacles.length}`);
        const sad33 = ctx.terminals.find((terminal) => terminal.element.label === 'SAD-33');
        if (sad33) out.push(`SAD-33 at ${JSON.stringify(centre(sad33.element.id))} lip ${JSON.stringify(sad33.port.lip)} n ${JSON.stringify(sad33.port.normal)}`);
        for (const layouts of [['split'], ['axis']] as const) {
          const zoned = zonedDesigns(ctx, {
            shapes: ['rectangular'], unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals, fanOutletMm: 1000, shortOutletPenaltyPa: 5,
            espBudgetPa: 600, deadline: Date.now() + 300_000, layouts: [...layouts],
            onZone: (zone) => { if (!zone.ok || zone.stranded.length) out.push(`  ZONE ${layouts[0]} [${zone.labels.join(',')}] ok ${zone.ok} nodes ${zone.nodes} roots ${zone.roots} stranded ${zone.stranded.join(' | ')}`); },
          });
          out.push(`ZONED ${layouts.join()} designs ${JSON.stringify(zoned.designs.map((design) => design.label))} reasons ${JSON.stringify(zoned.reasons)}`);
        }
      }
    }
    fs.writeFileSync(`D:/claude-perf/audit-probes/rtu50-${env.PROBE_TAG ?? ''}.txt`, out.join(String.fromCharCode(10)));
  });
});
