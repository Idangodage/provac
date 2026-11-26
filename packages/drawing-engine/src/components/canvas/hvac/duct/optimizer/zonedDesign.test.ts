// Zoned designs (17 November 2026, the user's IntelliPak-50 hall): a service with more terminals than the tree router
// takes in one search is designed as mains with zones off them, each zone's tree the router's. The zones, their
// take-offs, the re-framing at each take-off and the stitched tree. (The whole-layout search stands in for them where
// it lays a room without a fault: docs/hvac-route-quality.md, step 2.)
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../../store';
import type { HvacElement, Point2D } from '../../../../../types';
import { drawingDesignChecks } from '../../checks/drawingDesignChecks';
import { resolveUnitAirPorts } from '../ductAirPorts';
import { toLocal, type ServiceCtx } from '../ductAutoContext';
import { generateAutoDuct, inspectAutoDuctContexts, inspectAutoDuctOptions, noLayoutMessage, type AutoDuctRequest } from '../ductAutoLayout';
import { planAutoRouteDucts } from '../ductAutoRoute';
import { legNormal } from '../ductBranches';
import { resolveDuctSettings, type DuctDesignSettings } from '../ductSettings';
import { velocityMs } from '../ductSizing';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from '../ductTerminals';
import { readDuctRunSpec } from '../ductTypes';
import { ductRouteVolumes } from '../ductVolumes';

import { allRuns, runLengthMm, servedTerminals, type RunDesign, type ServiceDesign } from './designTree';
import type * as LayoutSearch from './layoutSearch';
import { MAX_RECT_HEIGHT_MM, SizingModel } from './sizingModel';
import { zonedDesigns } from './zonedDesign';

/** The whole-layout search finds nothing while set: what is then offered is the zoned designs' own. */
const search = vi.hoisted(() => ({ findsNothing: false }));
vi.mock('./layoutSearch', async (importOriginal) => {
  const real = await importOriginal<typeof LayoutSearch>();
  return {
    ...real,
    searchLayouts: (...args: Parameters<typeof real.searchLayouts>) => (search.findsNothing ? { layouts: [], timeLimited: false } : real.searchLayouts(...args)),
  };
});

function libraryUnit(modelCode: string, id: string, centre: Point2D, elevation: number, extra: Partial<HvacElement> = {}): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  return {
    id, type: definition.type, position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation, mountType: definition.mountType ?? 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties },
    ...extra,
  } as HvacElement;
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
    expect(ctx.terminals).toHaveLength(24);
    const result = zonedDesigns(ctx, options(ctx, ['axis']));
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

  it('insulated, the mains, the zones and the room they are held to are the bare ones: 25 mm of rubber and 25 mm of air are the clearance', () => {
    const insulated = contextOf([unit, ...grid], 'fdu', grid.map((element) => element.id), 'supply', resolveDuctSettings({ soffitMm: 3400, defaultConstruction: 'gi-nbr' }));
    expect(insulated.construction).toBe('gi-nbr');
    expect(insulated.maxHeightMm).toBe(ctx.maxHeightMm);
    const told = (context: ServiceCtx) => (['axis', 'split'] as const).map((layout) => {
      const [design] = zonedDesigns(context, options(context, [layout])).designs;
      return mainsOf(design!).map((main) => ({
        vertices: main.vertices.map((point) => [Math.round(point.x), Math.round(point.y)]),
        corridors: (main.corridors ?? []).map((limit) => Math.round(limit.halfWidthMm)),
        // (A zone's take-off may stand a little along its main: its tree has its own price, the rubber's in it.)
        zones: main.taps.map((tap) => `${tap.side}: ${servedTerminals(tap.child).map((entry) => entry.element.id).sort().join()}`).sort(),
      }));
    });
    expect(told(insulated)).toEqual(told(ctx));
    // Each its own designs, whichever was asked for first (the last few services' are kept).
    expect(zonedDesigns(insulated, options(insulated, ['axis'])).designs[0]).not.toBe(zonedDesigns(ctx, options(ctx, ['axis'])).designs[0]);
  });

  const assigned = grid.map((element) => ({ ...element, properties: { ...element.properties, airSystem: { unitId: 'fdu' } } }));
  const routeTheGrid = () => planAutoRouteDucts([unit, ...assigned], { supply: true, return: false },
    { settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing' });

  it('more terminals than the tree router takes, and no whole layout found: Auto route designs them zoned, sized, built, verified clean, and says so', { timeout: 600_000 }, () => {
    const zonedClean: string[] = [];
    inspectAutoDuctOptions((_ctx, found) => {
      for (const option of found) if (option.label.startsWith('Zoned') && option.errors === 0) zonedClean.push(option.label);
    });
    let result: ReturnType<typeof planAutoRouteDucts>;
    search.findsNothing = true;
    try {
      result = routeTheGrid();
    } finally {
      search.findsNothing = false;
      inspectAutoDuctOptions(null);
    }
    // A zoned design among the verified options with no error at all (its sizes, fittings, clashes, approaches).
    expect(zonedClean.length).toBeGreaterThan(0);
    // The unit is laid, every diffuser served.
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.join(' | ')).toBe('designed');
    const served = new Set(result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; }));
    expect(grid.every((element) => served.has(element.id))).toBe(true);
    // Its card names the zoned layout and its zones; its notes say how many zones, off which mains.
    expect(entry.services[0]!.layout).toMatch(/^Zoned (split )?main \+ branches \(\d+ zones\)/);
    expect(entry.notes.some((note) => /^24 terminals in \d+ zones off (one main|2 mains split at the collar), each zone's branch designed by the tree router/.test(note))).toBe(true);
  });

  // Those clean zoned designs cost 6,280 (placeholder rates), and the drawing's own checks found 39 faults in the one
  // laid: 22 hangers with no seat, 10 doublings back, 4 fed from behind, 3 winding round.
  it("the whole layout stands in for them here: none of the drawing's duct checks, at no more than 0.6 of their cost", { timeout: 600_000 }, () => {
    const result = routeTheGrid();
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.join(' | ')).toBe('designed');
    expect(entry.services[0]!.layout).toMatch(/^Whole layout: straight main, \d+ branches/);
    expect(entry.firstCost!).toBeLessThanOrEqual(0.6 * 6280);
    const turned = new Map(result.terminalUpdates.map((element) => [element.id, element]));
    const drawn = [unit, ...assigned.map((element) => turned.get(element.id) ?? element), ...result.elementsToAdd] as HvacElement[];
    const project = useSmartDrawingStore.getInitialState();
    const said = drawingDesignChecks(drawn, {
      walls: [], rooms: [], buildingParts: [], routeInsideVoid: false,
      pipeRoutingSettings: project.pipeRoutingSettings, condensateSettings: project.condensateSettings, ductSettings: settings,
    }).filter((issue) => issue.code.startsWith('DU_') && (issue.level === 'error' || issue.level === 'warning'));
    expect(said.map((issue) => `${issue.code}: ${issue.message}`)).toEqual([]);
    const served = new Set(result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; }));
    expect(grid.every((element) => served.has(element.id))).toBe(true);
  });

  // The user's second room of 18 November: walls 2,700 high and ducts at 2,905. Over a wall's top the engine lets a
  // duct pass, so a main's capped end stood 646 mm outside the building, and no check said so.
  it('a whole layout stays inside its room, though the walls end below its ducts', { timeout: 600_000 }, () => {
    const inner = { from: -2500, to: 10_100, half: 6300 };
    const corners = [at(inner.from, -inner.half), at(inner.to, -inner.half), at(inner.to, inner.half), at(inner.from, inner.half)];
    const thick = 150;
    const outer = [
      at(inner.from - thick / 2, -inner.half - thick / 2), at(inner.to + thick / 2, -inner.half - thick / 2),
      at(inner.to + thick / 2, inner.half + thick / 2), at(inner.from - thick / 2, inner.half + thick / 2),
    ];
    const walls = outer.map((point, index) => ({ id: `w${index}`, startPoint: point, endPoint: outer[(index + 1) % 4]!, thickness: thick, baseZ: 0, topZ: 2700 }));
    const rooms = [{ id: 'hall', name: 'Hall', vertices: corners }];
    const result = planAutoRouteDucts([unit, ...assigned], { supply: true, return: false },
      { settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls, rooms });
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.join(' | ')).toBe('designed');
    expect(entry.services[0]!.layout).toMatch(/^Whole layout/);
    const turned = new Map(result.terminalUpdates.map((element) => [element.id, element]));
    const drawn = [unit, ...assigned.map((element) => turned.get(element.id) ?? element), ...result.elementsToAdd] as HvacElement[];
    const past = result.elementsToAdd.flatMap((run) => ductRouteVolumes(run as HvacElement, drawn, settings).flatMap((volume) => volume.corners.map((corner) => {
      const along = (corner.x - port.lip.x) * port.normal.x + (corner.y - port.lip.y) * port.normal.y;
      const side = (corner.x - port.lip.x) * t.x + (corner.y - port.lip.y) * t.y;
      return { run: run.id, pastMm: Math.round(Math.max(inner.from - along, along - inner.to, Math.abs(side) - inner.half)) };
    }))).filter((corner) => corner.pastMm > 2);
    expect(past.sort((a, b) => b.pastMm - a.pastMm).slice(0, 3)).toEqual([]);
  });

  it('a large service with no layout says why each zoned layout found none, never a bare "no layout"', () => {
    const reasons = ["One main along the collar's axis: SAD-15 lies under its main, where no branch off it reaches", 'Two mains split at the collar: no branch from the main reaches SAD-3 clear of what is round it'];
    expect(noLayoutMessage('rectangular', null, reasons, null))
      .toBe("No buildable layout for these terminals. One main along the collar's axis: SAD-15 lies under its main, where no branch off it reaches. Two mains split at the collar: no branch from the main reaches SAD-3 clear of what is round it.");
    expect(noLayoutMessage('rectangular', null, reasons, 'no crossover fits past the duct in the way: void 920 mm, the two ducts need 987'))
      .toMatch(/ No crossover fits past the duct in the way: void 920 mm, the two ducts need 987\.$/);
    // The tree router's own reason first, where it searched; as before.
    expect(noLayoutMessage('rectangular', 'SAD-4 is behind the supply collar', [], null)).toBe('No buildable layout for these terminals: SAD-4 is behind the supply collar.');
    expect(noLayoutMessage('round', null, [], null)).toMatch(/^No buildable round layout for these terminals/);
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

/** Each straight of a run's centreline as a unit direction. */
function legDirections(run: RunDesign): Point2D[] {
  return run.vertices.slice(1).map((vertex, index) => {
    const from = run.vertices[index]!;
    const length = Math.hypot(vertex.x - from.x, vertex.y - from.y);
    return { x: (vertex.x - from.x) / length, y: (vertex.y - from.y) / length };
  });
}

describe('mains that turn along a long row across their end (18 November 2026, the user\'s room)', () => {
  // As the user's 29.8 x 20.4 m room: a unit in the middle, diffusers along three walls and none along the fourth (a
  // row of ten across the room ahead of the supply collar, and a column of six down each side wall reaching back past
  // the unit). Straight mains cannot serve it: a side wall's column would be one zone hanging 13 m off a main's end.
  const settings = resolveDuctSettings({ soffitMm: 3400 });
  const unit = libraryUnit('FDU280KXZE1', 'fdu', { x: 0, y: 0 }, 2750);
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const t = legNormal(port.normal);
  const at = (along: number, side: number): Point2D => ({ x: port.lip.x + port.normal.x * along + t.x * side, y: port.lip.y + port.normal.y * along + t.y * side });
  const toward = (side: number): Point2D => ({ x: t.x * side, y: t.y * side });
  const back = { x: -port.normal.x, y: -port.normal.y };
  const row = [-12000, -9500, -7000, -4500, -2000, 2000, 4500, 7000, 9500, 12000].map((side, index) => terminal(`r${index}`, at(7000, side), back, 'square-4way', 200));
  const columns = [-1, 1].flatMap((wall) => [-8000, -5500, -3000, -500, 2000, 4500]
    .map((along, index) => terminal(`c${wall > 0 ? 'e' : 'w'}${index}`, at(along, wall * 13500), toward(-wall), 'square-4way', 200)));
  const diffusers = [...row, ...columns];
  const ctx = contextOf([unit, ...diffusers], 'fdu', diffusers.map((element) => element.id), 'supply', settings);

  it('a U: split ahead of the collar, each main turning back along its side wall\'s column, every diffuser served once', () => {
    expect(ctx.terminals).toHaveLength(22);
    const result = zonedDesigns(ctx, options(ctx, ['split']));
    expect(result.reasons).toEqual([]);
    const design = result.designs[0]!;
    expectWellFormed(ctx, design);
    expect(design.root.end.kind).toBe('split');
    const mains = mainsOf(design);
    expect(mains).toHaveLength(2);
    for (const main of mains) {
      // Across the collar's axis from the bullhead, then an elbow and back along the wall (towards the unit's side).
      expect(main.vertices).toHaveLength(3);
      const [across, along] = legDirections(main) as [Point2D, Point2D];
      expect(Math.abs(across.x)).toBeLessThan(1e-9);
      expect(along.x).toBeCloseTo(-1, 9);
      // Every column diffuser behind the mains (nearer the unit than the bullhead) comes off the leg past the corner;
      // one ahead of them is served off the main before it, with the row.
      const corner = Math.abs(main.vertices[1]!.y - main.vertices[0]!.y);
      const bullhead = main.vertices[0]!.x;
      const behind = (terminal: { element: HvacElement }) => toLocal(ctx.frame, { x: terminal.element.position.x + terminal.element.width / 2, y: terminal.element.position.y + terminal.element.depth / 2 }).x < bullhead;
      let offLeg = 0;
      for (const tap of main.taps) {
        const column = servedTerminals(tap.child).filter((terminal) => terminal.element.id.startsWith('c') && behind(terminal));
        if (column.length) expect(tap.station).toBeGreaterThan(corner);
        offLeg += column.length;
      }
      expect(offLeg).toBeGreaterThanOrEqual(4);
      // No zone takes more than four of a column.
      for (const tap of main.taps) expect(servedTerminals(tap.child).length).toBeLessThanOrEqual(4);
    }
    expect(design.label).toMatch(/^Zoned split main \+ branches, turning at the ends \(\d+ zones, not exact\)$/);
    expect(design.notes[0]!.message).toMatch(/^22 terminals in \d+ zones off 2 mains split at the collar, each turning at its end along a long row of terminals across it/);
  });

  it('measured first: the main straight on from the collar, leaving the walls\' columns behind it, is not routed', () => {
    const result = zonedDesigns(ctx, options(ctx));
    expect(result.designs).toHaveLength(1);
    expect(result.designs[0]!.label).toMatch(/^Zoned split main/);
    expect(result.reasons).toEqual(["One main along the collar's axis: its main leaves the terminals much further from it than the other layout does"]);
  });

  it('an L: a unit in a corner, its main along one wall turning down the far wall\'s column', () => {
    // Nine diffusers beside the collar's axis, along the near wall, and eight down the far wall across its end.
    const near = [1800, 3900, 6000, 8100, 10200, 12300, 14400, 16500, 18600].map((along, index) => terminal(`n${index}`, at(along, -2500), toward(1), 'square-4way', 200));
    const far = [3000, 5000, 7000, 9000, 11000, 13000, 15000, 17000].map((side, index) => terminal(`f${index}`, at(21000, side), back, 'square-4way', 200));
    const corner = contextOf([unit, ...near, ...far], 'fdu', [...near, ...far].map((element) => element.id), 'supply', settings);
    expect(corner.terminals).toHaveLength(17);
    const result = zonedDesigns(corner, options(corner, ['axis']));
    expect(result.reasons).toEqual([]);
    const design = result.designs[0]!;
    expectWellFormed(corner, design);
    const [main] = mainsOf(design);
    expect(main!.vertices).toHaveLength(3);
    const [first, second] = legDirections(main!) as [Point2D, Point2D];
    expect(first.x).toBeCloseTo(1, 9);
    expect(second.y).toBeCloseTo(1, 9);
    const bend = main!.vertices[1]!.x - main!.vertices[0]!.x;
    for (const tap of main!.taps) {
      const served = servedTerminals(tap.child).map((terminal) => terminal.element.id);
      expect(served.every((id) => id.startsWith('f')) ? tap.station > bend : served.every((id) => id.startsWith('n'))).toBe(true);
    }
    expect(design.label).toMatch(/^Zoned main \+ branches, turning at the end \(\d+ zones, not exact\)$/);
  });
});

describe('a main never runs right over a terminal (18 November 2026, the user\'s second room)', () => {
  // Two columns of nine diffusers either side of the collar's axis, and one more right on the axis: a main straight on
  // would run over it (no branch off a main reaches a terminal under it, and the layout was given up). The main steps
  // across to a street clear of every terminal instead.
  const settings = resolveDuctSettings({ soffitMm: 3400 });
  const unit = libraryUnit('FDU280KXZE1', 'fdu', { x: 0, y: 0 }, 2750);
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const t = legNormal(port.normal);
  const at = (along: number, side: number): Point2D => ({ x: port.lip.x + port.normal.x * along + t.x * side, y: port.lip.y + port.normal.y * along + t.y * side });
  const toward = (side: number): Point2D => ({ x: t.x * side, y: t.y * side });
  const back = { x: -port.normal.x, y: -port.normal.y };
  const columns = [-1, 1].flatMap((side) => [2000, 4000, 6000, 8000, 10000, 12000, 14000, 16000, 18000]
    .map((along, index) => terminal(`c${side > 0 ? 'e' : 'w'}${index}`, at(along, side * 3500), toward(-side), 'square-4way', 200)));
  const onAxis = terminal('axis', at(9000, 0), back, 'square-4way', 200);
  const diffusers = [...columns, onAxis];
  const ctx = contextOf([unit, ...diffusers], 'fdu', diffusers.map((element) => element.id), 'supply', settings);

  it('the main steps across to a street beside the terminal on its axis, every diffuser served', () => {
    expect(ctx.terminals).toHaveLength(19);
    const result = zonedDesigns(ctx, options(ctx, ['axis']));
    expect(result.reasons).toEqual([]);
    const design = result.designs[0]!;
    expectWellFormed(ctx, design);
    // A lead off the collar and a step across: the straight it then runs along is off the axis.
    const [main] = mainsOf(design);
    expect(main!.vertices.length).toBeGreaterThanOrEqual(4);
    const along = main!.vertices.at(-1)!;
    expect(Math.abs(along.y)).toBeGreaterThan(600);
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
