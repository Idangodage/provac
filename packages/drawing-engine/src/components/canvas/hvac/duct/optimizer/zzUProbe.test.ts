// SCRATCH (never commit): the U test's design, printed.
import fs from 'node:fs';

import { it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../../types';
import { resolveUnitAirPorts } from '../ductAirPorts';
import type { ServiceCtx } from '../ductAutoContext';
import { generateAutoDuct, inspectAutoDuctContexts, type AutoDuctRequest } from '../ductAutoLayout';
import { legNormal } from '../ductBranches';
import { resolveDuctSettings, type DuctDesignSettings } from '../ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from '../ductTerminals';

import { servedTerminals } from './designTree';
import { zonedDesigns } from './zonedDesign';

function libraryUnit(modelCode: string, id: string, centre: Point2D, elevation: number): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  return {
    id, type: definition.type, position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation, mountType: definition.mountType ?? 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties },
  } as HvacElement;
}
function terminal(id: string, centre: Point2D, facing: Point2D, kind: DuctTerminalKind, neck: number, elevation = 2700): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  const rotation = (((Math.atan2(facing.x, -facing.y) * 180) / Math.PI) + 360) % 360;
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}
function contextOf(scene: HvacElement[], unitId: string, ids: string[], service: 'supply' | 'return', settings: DuctDesignSettings): ServiceCtx {
  let ctx: ServiceCtx | null = null;
  inspectAutoDuctContexts((found) => { if (found.service === service) ctx ??= found; });
  const request: AutoDuctRequest = { unitId, terminalIds: ids, fanSpeed: 'hi', layout: 'plenum', shape: 'rectangular', services: { supply: service === 'supply', return: service === 'return' }, rebuildExisting: false };
  try { generateAutoDuct(scene, request, settings); } finally { inspectAutoDuctContexts(null); }
  return ctx!;
}

it('probe', () => {
  const out: string[] = [];
  const say = (...parts: unknown[]) => out.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  const settings = resolveDuctSettings({ soffitMm: 3400 });
  const unit = libraryUnit('FDU280KXZE1', 'fdu', { x: 0, y: 0 }, 2750);
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const t = legNormal(port.normal);
  const at = (along: number, side: number): Point2D => ({ x: port.lip.x + port.normal.x * along + t.x * side, y: port.lip.y + port.normal.y * along + t.y * side });
  const toward = (side: number): Point2D => ({ x: t.x * side, y: t.y * side });
  const back = { x: -port.normal.x, y: -port.normal.y };
  const row = [-12000, -9500, -7000, -4500, -2000, 2000, 4500, 7000, 9500, 12000].map((side, index) => terminal(`r${index}`, at(7000, side), back, 'square-4way', 200));
  const columns = [-1, 1].flatMap((wall) => [-8000, -5500, -3000, -500, 2000, 4500].map((along, index) => terminal(`c${wall > 0 ? 'e' : 'w'}${index}`, at(along, wall * 13500), toward(-wall), 'square-4way', 200)));
  const diffusers = [...row, ...columns];
  const ctx = contextOf([unit, ...diffusers], 'fdu', diffusers.map((element) => element.id), 'supply', settings);
  const result = zonedDesigns(ctx, { shapes: ['rectangular'], unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals, fanOutletMm: 1000, shortOutletPenaltyPa: 5, espBudgetPa: 150, deadline: Date.now() + 120_000, layouts: ['split'] });
  say('REASONS', result.reasons);
  const design = result.designs[0]!;
  const mains = design.root.end.kind === 'split' ? design.root.end.children : [design.root];
  say('ROOT', JSON.stringify(design.root.vertices));
  for (const main of mains) {
    say('MAIN', main.key, JSON.stringify(main.vertices.map((v) => [Math.round(v.x), Math.round(v.y)])), 'end', main.end.kind);
    for (const tap of main.taps) say('  TAP', Math.round(tap.station), tap.side, servedTerminals(tap.child).map((terminal) => terminal.element.id).join(','));
  }
  for (const terminal of ctx.terminals) {
    const c = { x: terminal.element.position.x + terminal.element.width / 2, y: terminal.element.position.y + terminal.element.depth / 2 };
    const local = { x: (c.x - ctx.frame.origin.x) * ctx.frame.n.x + (c.y - ctx.frame.origin.y) * ctx.frame.n.y, y: (c.x - ctx.frame.origin.x) * ctx.frame.t.x + (c.y - ctx.frame.origin.y) * ctx.frame.t.y };
    say('T', terminal.element.id, 'centre', Math.round(local.x), Math.round(local.y), 'lip', Math.round(terminal.lip.x), Math.round(terminal.lip.y), 'n', terminal.normal.x, terminal.normal.y);
  }
  fs.writeFileSync('D:/claude-perf/audit-probes/uprobe.txt', out.join(String.fromCharCode(10)));
});
