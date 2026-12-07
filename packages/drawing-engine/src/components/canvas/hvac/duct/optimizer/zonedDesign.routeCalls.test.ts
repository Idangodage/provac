/**
 * The zoned designs ask the tree router about each zone, plan after plan and round after round, and often ask the very
 * same question again (the same zone at the same take-off, with the same surroundings and cuts). Those are answered from
 * the unit's share (routeCallShare.ts) as the unit's own router calls are: the designs are exactly those made with every
 * question asked anew.
 */
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../../types';
import { resolveUnitAirPorts } from '../ductAirPorts';
import type { ServiceCtx } from '../ductAutoContext';
import { generateAutoDuct, inspectAutoDuctContexts, type AutoDuctRequest } from '../ductAutoLayout';
import { legNormal } from '../ductBranches';
import { resolveDuctSettings, type DuctDesignSettings } from '../ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from '../ductTerminals';

import type { ZonedResult } from './zonedDesign';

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

/** The supply's context as the auto layout builds it (captured; the plenum layout alone is tried, which is quick). */
function contextOf(scene: HvacElement[], unitId: string, ids: string[], settings: DuctDesignSettings): ServiceCtx {
  let ctx: ServiceCtx | null = null;
  inspectAutoDuctContexts((found) => { if (found.service === 'supply') ctx ??= found; });
  const request: AutoDuctRequest = {
    unitId, terminalIds: ids, fanSpeed: 'hi', layout: 'plenum', shape: 'rectangular', services: { supply: true, return: false }, rebuildExisting: false,
  };
  try {
    generateAutoDuct(scene, request, settings);
  } finally {
    inspectAutoDuctContexts(null);
  }
  return ctx!;
}

/** The designs as text: every field in order, each terminal end by its id, side and lip. */
function designsText(result: ZonedResult): string {
  return JSON.stringify({ designs: result.designs, reasons: result.reasons }, (key, value) => (key === 'terminal'
    ? `T:${value.element.id}:${value.normal.x},${value.normal.y}:${value.lip.x},${value.lip.y}` : value));
}

describe("zoned designs answer a zone's question asked again from the unit's share", () => {
  // An FDU280 in a 24 x 12 m hall: four rows of six diffusers ahead of its supply collar (as zonedDesign.test.ts).
  const settings = resolveDuctSettings({ soffitMm: 3400 });
  const unit = libraryUnit('FDU280KXZE1', 'fdu', { x: 0, y: 0 }, 2750);
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const t = legNormal(port.normal);
  const at = (along: number, side: number): Point2D => ({ x: port.lip.x + port.normal.x * along + t.x * side, y: port.lip.y + port.normal.y * along + t.y * side });
  const back = { x: -port.normal.x, y: -port.normal.y };
  const grid: HvacElement[] = [];
  [2200, 4600, 7000, 9400].forEach((along, row) => [-5500, -3300, -1100, 1100, 3300, 5500].forEach((side, column) => {
    grid.push(terminal(`d${row}${column}`, at(along, side), back, 'square-4way', 200));
  }));
  const ctx = contextOf([unit, ...grid], 'fdu', grid.map((element) => element.id), settings);
  // (No zone stopped by the clock in either run: the time allowed would make them differ for another reason.)
  const options = () => ({
    shapes: ['rectangular'] as const, unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals,
    fanOutletMm: 1000, shortOutletPenaltyPa: 5, espBudgetPa: 150, deadline: Date.now() + 3_600_000,
  });

  // Each run in modules of its own: the zoned designs keep their last results, which would answer a second run whole.
  async function freshZoned() {
    vi.resetModules();
    return { zoned: await import('./zonedDesign'), shares: await import('./routeCallShare') };
  }

  it('the same designs with the share as with every question asked anew', { timeout: 600_000 }, async () => {
    const without = (await freshZoned()).zoned.zonedDesigns(ctx, { ...options(), routeCalls: null });
    const { zoned, shares } = await freshZoned();
    const share = shares.newRouteCallShare();
    const shared = zoned.zonedDesigns(ctx, { ...options(), routeCalls: share });
    expect(without.designs.length).toBeGreaterThan(0);
    expect(share.calls.size).toBeGreaterThan(0);
    expect(designsText(shared)).toBe(designsText(without));
  });

  it("the unit's other design asking its zones again gets each answer from the share: the same designs", { timeout: 600_000 }, async () => {
    const first = await freshZoned();
    const share = first.shares.newRouteCallShare();
    const designed = first.zoned.zonedDesigns(ctx, { ...options(), routeCalls: share });
    const asked = share.calls.size;
    expect(share.reused).toBe(0);
    const again = (await freshZoned()).zoned.zonedDesigns(ctx, { ...options(), routeCalls: share });
    // Every question of the second design was asked by the first: none is solved again, nothing new is kept.
    expect(share.reused).toBeGreaterThanOrEqual(asked);
    expect(share.calls.size).toBe(asked);
    expect(designsText(again)).toBe(designsText(designed));
  });
});
