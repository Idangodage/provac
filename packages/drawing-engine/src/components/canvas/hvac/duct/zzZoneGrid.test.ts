// Zoned designs (17 November 2026, the user's IntelliPak-50 hall): a service with more terminals than the tree router
// takes in one search is designed as mains with zones off them, each zone's tree the router's. The zones, their
// take-offs, the re-framing at each take-off and the stitched tree.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';
import { resolveUnitAirPorts } from './ductAirPorts';
import { toLocal, type ServiceCtx } from './ductAutoContext';
import { findDuctClashes } from './ductVolumes';
import { generateAutoDuct, inspectAutoDuctContexts, inspectAutoDuctOptions, type AutoDuctRequest } from './ductAutoLayout';
import { legNormal } from './ductBranches';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';

import { velocityMs } from './ductSizing';

import { allRuns, runLengthMm, servedTerminals, type RunDesign, type ServiceDesign } from './optimizer/designTree';
import { MAX_RECT_HEIGHT_MM, SizingModel } from './optimizer/sizingModel';
import { zonedDesigns } from './optimizer/zonedDesign';

function libraryUnit(modelCode: string, id: string, centre: Point2D, elevation: number, extra: Partial<HvacElement> = {}): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  return {
    id, type: definition.type, position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation, mountType: definition.mountType ?? 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties },
    ...extra,
  } as HvacElement;
}

/** A down-flow packaged unit on the roof (its curb's top at `elevation`), centred at `centre`. */
function rooftop(modelCode: string, centre: Point2D, elevation: number): HvacElement {
  const unit = libraryUnit(modelCode, 'pk', centre, elevation, { type: 'packaged-ac', category: 'packaged-unit', mountType: 'floor' } as Partial<HvacElement>);
  return upgradePackagedSupport({ ...unit, properties: { ...unit.properties, packagedStand: 'roof' } });
}

/** A terminal centred at `centre` in a ceiling at `elevation`, its spigot facing `facing` (world). */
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

/** The service's context as the auto layout builds it (captured; the plenum layout alone is tried, which is quick). */
function contextOf(scene: HvacElement[], unitId: string, ids: string[], service: 'supply' | 'return', settings: DuctDesignSettings): ServiceCtx {
  let ctx: ServiceCtx | null = null;
  inspectAutoDuctContexts((found) => { if (found.service === service) ctx ??= found; });
  const request: AutoDuctRequest = {
    unitId, terminalIds: ids, fanSpeed: 'hi', layout: 'plenum', shape: 'rectangular',
    services: { supply: service === 'supply', return: service === 'return' }, rebuildExisting: false,
  };
  try {
    generateAutoDuct(scene, request, settings);
  } finally {
    inspectAutoDuctContexts(null);
  }
  return ctx!;
}

const options = (ctx: ServiceCtx, layouts?: Array<'axis' | 'split'>) => ({
  shapes: ['rectangular'] as const, unitAirflowM3h: ctx.airflowM3h, zoneSize: ctx.settings.autoExactTerminals,
  fanOutletMm: 1000, shortOutletPenaltyPa: 5, espBudgetPa: 150, deadline: Date.now() + 120_000, ...(layouts ? { layouts } : {}),
});

/** Every structural rule a stitched design keeps: each terminal served once, unique run keys, flows adding up. */
function expectWellFormed(ctx: ServiceCtx, design: ServiceDesign) {
  const served = servedTerminals(design.root).map((terminal) => terminal.element.id).sort();
  expect(served).toEqual(ctx.terminals.map((terminal) => terminal.element.id).sort());
  const runs = allRuns(design.root);
  expect(new Set(runs.map((run) => run.key)).size).toBe(runs.length);
  expect(design.root.airflowM3h).toBeCloseTo(ctx.airflowM3h, 3);
  for (const run of runs) {
    // Take-offs in order along their run, on it, and each branch leaving square from its centreline.
    const stations = run.taps.map((tap) => tap.station);
    expect([...stations].sort((a, b) => a - b)).toEqual(stations);
    for (const tap of run.taps) {
      expect(tap.station).toBeGreaterThan(0);
      expect(tap.station).toBeLessThan(runLengthMm(run));
      expect(tap.child.start.kind).toBe('tap');
    }
  }
}

/** The mains of a zoned design (the run off the collar, or the two after its split) and the zones off them. */
function mainsOf(design: ServiceDesign): RunDesign[] {
  return design.root.end.kind === 'split' ? design.root.end.children : [design.root];
}

describe('zoned designs', () => {
  // An FDU280 (4320 m³/h) in a 24 × 12 m hall: four rows of six diffusers ahead of its supply collar, on both sides
  // of its axis, their spigots facing it.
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
  const ctx = contextOf([unit, ...grid], 'fdu', grid.map((element) => element.id), 'supply', settings);

  it('24 diffusers in zones of at most eight, each zone one take-off off the main, every diffuser served once', () => {
    (globalThis as { ZDBG?: boolean }).ZDBG = true;
    expect(ctx.terminals).toHaveLength(24);
    const result = zonedDesigns(ctx, { ...options(ctx, ['axis']), onZone: (entry) => { if (!entry.ok) console.log('ZONE', JSON.stringify(entry).slice(0, 300)); } });
    console.log('REASONS', JSON.stringify(result.reasons));
    expect(result.reasons).toEqual([]);
    expect(result.designs).toHaveLength(1);
    const design = result.designs[0]!;
    expectWellFormed(ctx, design);
    const [main] = mainsOf(design);
    expect(main!.start.kind).toBe('unit');
    expect(main!.end.kind).toBe('cap');
    // Both sides of the axis, each zone at most the router's exact count.
    expect(new Set(main!.taps.map((tap) => tap.side))).toEqual(new Set([1, -1]));
    for (const tap of main!.taps) expect(servedTerminals(tap.child).length).toBeLessThanOrEqual(8);
    expect(main!.taps.length).toBeGreaterThanOrEqual(4);
    // Each zone's branch leaves the main's centreline at its station, square to it (the main runs along x).
    for (const tap of main!.taps) {
      const [first, second] = tap.child.vertices as [Point2D, Point2D];
      expect(first.x).toBeCloseTo(tap.station, 6);
      expect(first.y).toBeCloseTo(0, 6);
      expect(second.x).toBeCloseTo(first.x, 6);
      expect(Math.sign(second.y)).toBe(tap.side);
    }
    expect(design.label).toMatch(/^Zoned main \+ branches \(\d+ zones, not exact\)$/);
    expect(design.notes.map((note) => note.code)).toContain('DU_AUTO_ZONED');
  });

  it('more terminals than the tree router takes: the auto layout designs them zoned, sized, built and verified clean', { timeout: 600_000 }, () => {
    const zonedClean: string[] = [];
    inspectAutoDuctOptions((_ctx, found) => {
      for (const option of found) {
        console.log('OPT', option.label.slice(0, 50), 'errors', option.errors, JSON.stringify(option.issues.filter((issue) => issue.severity === 'error').map((issue) => `${issue.code}: ${issue.message.slice(0, 120)}`)).slice(0, 700));
        if (option.label.startsWith('Zoned') && option.errors === 0) zonedClean.push(option.label);
      }
      const zoned = found.find((option) => option.label.startsWith('Zoned main'));
      if (zoned) {
        const turned = new Map(zoned.terminalUpdates.map((element) => [element.id, element]));
        const scene = [..._ctx.baseScene.map((element) => turned.get(element.id) ?? element), ...zoned.runs];
        for (const clash of findDuctClashes(scene, _ctx.settings, [])) {
          if (!zoned.runKeys?.has(clash.ductId) && !zoned.runKeys?.has(clash.otherId)) continue;
          const at = toLocal(_ctx.frame, clash.point);
          console.log('PAIR', clash.kind, zoned.runKeys?.get(clash.ductId) ?? clash.ductId, clash.mark, '<>', zoned.runKeys?.get(clash.otherId) ?? clash.otherId, clash.otherMark ?? '', Math.round(at.x), Math.round(at.y));
        }
      }
    });
    let result: ReturnType<typeof generateAutoDuct>;
    try {
      result = generateAutoDuct([unit, ...grid], {
        unitId: 'fdu', terminalIds: grid.map((element) => element.id), fanSpeed: 'hi', layout: 'auto', shape: 'rectangular',
        services: { supply: true, return: false }, rebuildExisting: false,
      }, settings);
    } finally {
      inspectAutoDuctOptions(null);
    }
    // A zoned design among the verified options with no error at all (its sizes, fittings, clashes, approaches).
    expect(zonedClean.length).toBeGreaterThan(0);
    // The design offered is clean and serves every diffuser.
    const design = result.designs[result.selected]!;
    expect(design.errors).toBe(0);
    const served = new Set(design.services.flatMap((service) => service.terminals.map((entry) => entry.terminalId)));
    expect(grid.every((element) => served.has(element.id))).toBe(true);
  });

  it('split at the collar: two mains across its axis, each with zones both sides', () => {
    const result = zonedDesigns(ctx, options(ctx, ['split']));
    expect(result.reasons).toEqual([]);
    const design = result.designs[0]!;
    expectWellFormed(ctx, design);
    expect(design.root.end.kind).toBe('split');
    const mains = mainsOf(design);
    expect(mains).toHaveLength(2);
    for (const main of mains) {
      expect(main.start.kind).toBe('split');
      expect(main.taps.length).toBeGreaterThan(0);
      // Across the collar's axis, from the split point.
      expect(main.vertices[1]!.x).toBeCloseTo(main.vertices[0]!.x, 6);
    }
  });
});

describe('trunk sections for a large unit (34,000 m³/h, the IntelliPak-50)', () => {
  const settings = resolveDuctSettings({ soffitMm: 3400 });
  const unit = libraryUnit('FDU280KXZE1', 'fdu', { x: 0, y: 0 }, 2750);
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const diffuser = terminal('d', { x: port.lip.x + port.normal.x * 3000, y: port.lip.y + port.normal.y * 3000 }, { x: -port.normal.x, y: -port.normal.y }, 'square-4way', 200);
  const ctx = contextOf([unit, diffuser], 'fdu', ['d'], 'supply', settings);
  const cap = settings.autoMaxVelocityTrunkMs;
  const flow = 34000;

  it('deeper than 600 where the void takes it and nothing 600 deep keeps within the trunk velocity', () => {
    const model = new SizingModel({ ...ctx, maxHeightMm: 750 }, 'rectangular', flow);
    const sections = model.trunkOptions(flow);
    expect(sections.length).toBeGreaterThan(0);
    for (const leg of sections) {
      expect(leg.heightMm).toBeGreaterThan(MAX_RECT_HEIGHT_MM);
      expect(leg.heightMm).toBeLessThanOrEqual(750);
      expect(leg.widthMm).toBeLessThanOrEqual(4 * leg.heightMm);
      expect(velocityMs(leg, flow)).toBeLessThanOrEqual(cap * 1.001);
    }
    expect(model.trunkOverCap(flow)).toBeNull();
    // An ordinary flow keeps the ordinary catalogue (nothing deeper than 600).
    expect(model.trunkOptions(4000).every((leg) => leg.heightMm <= MAX_RECT_HEIGHT_MM)).toBe(true);
  });

  it('a void too shallow for any: the slowest sections it takes, and the service told how fast its main runs', () => {
    const model = new SizingModel({ ...ctx, maxHeightMm: 610 }, 'rectangular', flow);
    const sections = model.trunkOptions(flow);
    expect(sections.length).toBeGreaterThan(0);
    const slowest = Math.min(...sections.map((leg) => velocityMs(leg, flow)));
    expect(slowest).toBeGreaterThan(cap);
    // 2400 × 600, the largest a 600 deep section may be (aspect 4): 6.6 m/s.
    expect(slowest).toBeCloseTo(velocityMs({ widthMm: 2400, heightMm: 600 }, flow), 6);
    const over = model.trunkOverCap(flow)!;
    expect(over.capMs).toBe(cap);
    expect(over.velocityMs).toBeCloseTo(slowest, 6);
    expect(over.section).toEqual({ widthMm: 2400, heightMm: 600 });
  });
});
