/**
 * Where the search counts a duct's insulation (docs/hvac-duct-insulation.md, part 1): its body, as wide and as high as
 * the insulation makes it, is what others keep off; the room it keeps itself is the bare duct's, unless its insulation
 * and 25 mm of air take more.
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { addRunObstacles, contextInsulationMm, newBuild, stretchBlocked, type ServiceCtx, type TerminalCtx } from './ductAutoContext';
import { clearanceSkinMm, ownDuctsGapMm } from './ductClearance';
import { planDuctCrossing } from './ductCrossing';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { readDuctTerminalSpec, terminalEnvelope, terminalSpigotPort, typicalTerminalSpec } from './ductTerminals';
import { buildDuctRunElement, type DuctRunSpec, type DuctService } from './ductTypes';
import type { RunDesign } from './optimizer/designTree';
import { buildRoutingGraph } from './optimizer/routingGraph';
import { SizingModel } from './optimizer/sizingModel';
import { selfClashes } from './optimizer/steinerArborescence';

const BOTTOM = 2500;
type Construction = DuctDesignSettings['defaultConstruction'];

/** A service's context: its collar at the origin, its ducts along +x, one diffuser beside its axis. */
function context(construction: Construction, options: { supplyMm?: number; service?: DuctService; obstacles?: ServiceCtx['obstacles']; at?: { x: number; y: number }; rotation?: number; neckMm?: number } = {}): ServiceCtx {
  const neck = options.neckMm ?? 200;
  const spec = typicalTerminalSpec('square-4way', neck);
  const envelope = terminalEnvelope(spec);
  const at = options.at ?? { x: 4000, y: 2500 };
  const element: HvacElement = {
    id: 'terminal', type: 'diffuser', rotation: options.rotation ?? 0, position: { x: at.x - envelope.widthMm / 2, y: at.y - envelope.depthMm / 2 },
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling', label: 'SAD-1', supplyZoneRatio: 0.5,
    properties: { terminal: spec },
  };
  const port = terminalSpigotPort(element)!;
  const terminal: TerminalCtx = { element, spec: readDuctTerminalSpec(element)!, port, lip: port.lip, normal: port.normal, airflowM3h: 400, fixed: true, neck, branch: neck };
  return {
    service: options.service ?? 'supply', unitId: 'unit', frame: { origin: { x: 0, y: 0 }, n: { x: 1, y: 0 }, t: { x: 0, y: 1 } },
    port: { ...port, unitId: 'unit', portId: 'supply', lip: { x: 0, y: 0, z: BOTTOM + 150 }, normal: { x: 1, y: 0 }, widthMm: 600, heightMm: 300 },
    bottomZ: BOTTOM, terminals: [terminal], airflowM3h: 400, baseScene: [element],
    settings: resolveDuctSettings({ soffitMm: 3200, flexibleConnectorAtUnit: false, ...(options.supplyMm ? { nbrSupplyThicknessMm: options.supplyMm } : {}) }),
    obstacles: options.obstacles ?? [], maxHeightMm: 600, construction, ids: () => 'run',
  };
}
const box = (minX: number, maxX: number, minY: number, maxY: number, zMin = BOTTOM, zMax = BOTTOM + 300, id = 'box') => ({ id, minX, maxX, minY, maxY, zMin, zMax });

describe("a context's ducts", () => {
  it('are clad by their service, where their construction is', () => {
    expect(contextInsulationMm(context('gi-bare'))).toBe(0);
    expect(contextInsulationMm(context('gi-nbr'))).toBe(25);
    expect(contextInsulationMm(context('gi-nbr', { service: 'return' }))).toBe(19);
    const model = (construction: Construction, supplyMm?: number) => new SizingModel(context(construction, { ...(supplyMm ? { supplyMm } : {}) }), 'rectangular', 400);
    expect([model('gi-bare').insulationMm, model('gi-bare').skinMm]).toEqual([0, 0]);
    // 25 mm takes the clearance's place; 40 mm takes 15 more. Both are priced whole.
    expect([model('gi-nbr').insulationMm, model('gi-nbr').skinMm, model('gi-nbr').costContext.insulationMm]).toEqual([25, 0, 25]);
    expect([model('gi-nbr', 40).insulationMm, model('gi-nbr', 40).skinMm, model('gi-nbr', 40).costContext.insulationMm]).toEqual([40, 15, 40]);
  });
});

describe('a duct already laid', () => {
  const run = (construction: DuctRunSpec['construction'], insulationThicknessMm: number) => buildDuctRunElement({
    version: 1, service: 'supply', construction, path: [{ x: 0, y: 0, z: BOTTOM }, { x: 4000, y: 0, z: BOTTOM }], legs: [{ widthMm: 600, heightMm: 300 }],
    insulationThicknessMm, pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
  }, { id: 'main' }) as HvacElement;
  const body = (construction: DuctRunSpec['construction'], insulationThicknessMm: number) => {
    const build = newBuild();
    addRunObstacles(context('gi-nbr'), build, run(construction, insulationThicknessMm));
    const { minY, maxY, zMin, zMax } = build.extra[0]!;
    return { minY, maxY, zMin, zMax };
  };

  it('is as wide and as high as its insulation makes it, in the way of what comes after', () => {
    expect(body('gi-bare', 0)).toEqual({ minY: -300, maxY: 300, zMin: 2500, zMax: 2800 });
    expect(body('gi-nbr', 32)).toEqual({ minY: -332, maxY: 332, zMin: 2468, zMax: 2832 });
    // (Laid before its own thickness was written: the project's, as its plan reads it.)
    expect(body('gi-nbr', 0)).toEqual({ minY: -325, maxY: 325, zMin: 2475, zMax: 2825 });
  });
});

describe('a straight of a branch', () => {
  const blocked = (construction: Construction, obstacle: ReturnType<typeof box>, supplyMm?: number) =>
    stretchBlocked(context(construction, { obstacles: [obstacle], ...(supplyMm ? { supplyMm } : {}) }), { x: 0, y: 0 }, { x: 1000, y: 0 }, 200, BOTTOM, new Set());

  it('keeps 50 mm off what stands beside it, bare or with 25 mm; with 40 mm, 65', () => {
    const beside = (gap: number) => box(400, 600, 100 + gap, 400);
    for (const construction of ['gi-bare', 'gi-nbr'] as const) {
      expect(blocked(construction, beside(49))).toBe(true);
      expect(blocked(construction, beside(51))).toBe(false);
    }
    expect(blocked('gi-nbr', beside(64), 40)).toBe(true);
    expect(blocked('gi-nbr', beside(66), 40)).toBe(false);
  });

  it("its insulation's height counts: what stands 10 mm under the sheet is in its way", () => {
    const under = box(400, 600, -50, 50, 2300, BOTTOM - 10);
    const over = box(400, 600, -50, 50, BOTTOM + 210, 3000);
    expect(blocked('gi-bare', under)).toBe(false);
    expect(blocked('gi-nbr', under)).toBe(true);
    expect(blocked('gi-bare', over)).toBe(false);
    expect(blocked('gi-nbr', over)).toBe(true);
  });
});

describe("the router's grid", () => {
  it('passes over what is clear of the insulation, not of the sheet alone', () => {
    const nodes = (construction: Construction, topMm: number) => {
      const ctx = context(construction, { obstacles: [box(1500, 3500, -1200, 1200, 2300, topMm)] });
      const graph = buildRoutingGraph(ctx, new SizingModel(ctx, 'rectangular', 400), 600);
      let inside = 0;
      for (let v = 0; v < graph.nodeCount; v += 1) if (graph.nodeX[v]! > 1500 && graph.nodeX[v]! < 3500 && Math.abs(graph.nodeY[v]!) < 1200) inside += 1;
      return inside;
    };
    expect(nodes('gi-bare', BOTTOM - 10)).toBeGreaterThan(0);
    expect(nodes('gi-nbr', BOTTOM - 10)).toBe(0);
    expect(nodes('gi-nbr', BOTTOM - 30)).toBeGreaterThan(0);
  });
});

describe('a runout off a main', () => {
  it("stays out of the main's insulation", () => {
    // A Ø450 runout (with its jacket) reaches back to the wall of the main it leaves, past its collar and damper: a bare
    // one it may touch, insulation it would be in.
    const places: Array<[number, number, number]> = [];
    for (const rotation of [0, 90, 180, 270]) {
      for (let x = -1500; x <= 1500; x += 100) for (let y = 300; y <= 1800; y += 100) places.push([rotation, x, y]);
    }
    const fits = (construction: Construction, neckMm: number) => places.filter(([rotation, x, y]) => {
      const ctx = context(construction, { at: { x, y: 300 + y }, rotation, neckMm });
      return new SizingModel(ctx, 'rectangular', 400).stubRunoutFits({ x: 0, y: 0 }, { x: 0, y: 1 }, { widthMm: 600, heightMm: 300 }, 'spin-in', ctx.terminals[0]!, BOTTOM);
    }).length;
    expect(fits('gi-bare', 450)).toBeGreaterThan(0);
    expect(fits('gi-nbr', 450)).toBe(0);
    expect(fits('gi-bare', 250)).toBeGreaterThan(0);
    expect(fits('gi-nbr', 250)).toBe(fits('gi-bare', 250));
  });
});

describe('crossing over another duct', () => {
  it('its sheet keeps the gap under the soffit, its insulation within it', () => {
    const settings = resolveDuctSettings({});
    const section = { widthMm: 500, heightMm: 300 };
    const over = (insulationMm: number, soffitZ: number) => planDuctCrossing(section, { crossedBottomZ: 3325, crossedTopZ: 3775, soffitZ, floorZ: null, levelZ: 3450, insulationMm }, settings);
    // Bare: 3775 + 25 and 300 and 50 under the soffit. With 25 mm: its underside 25 higher, 50 from its sheet to the soffit.
    expect(over(0, 4150).ok && (over(0, 4150) as { plan: { section: unknown } }).plan.section).toBe(section);
    expect(over(25, 4175).ok && (over(25, 4175) as { plan: { section: unknown } }).plan.section).toBe(section);
    const short = over(25, 4174);
    expect(short.ok && short.plan.section).not.toBe(section);
  });
});

describe('two runs of one design side by side', () => {
  it('both insulations and 25 mm between their sheets', () => {
    expect([0, 13, 19, 25, 32, 40].map((mm) => 2 * clearanceSkinMm(mm) + ownDuctsGapMm(mm))).toEqual([50, 51, 63, 75, 89, 105]);
  });

  it('which a routed tree keeps', () => {
    const branch = (key: string, y: number): RunDesign => ({
      key, start: { kind: 'tap' }, vertices: [{ x: 0, y }, { x: 2000, y }], taps: [], end: { kind: 'cap' }, airflowM3h: 100, allFlex: false,
      route: { set: 1 } as RunDesign['route'],
    });
    // Two 200 mm branches (their halves 101 as the router counts them), `apart` from centre to centre.
    const close = (construction: Construction, apart: number) => {
      const ctx = context(construction);
      const root: RunDesign = {
        key: 'main', start: { kind: 'unit' }, vertices: [{ x: -3000, y: 0 }, { x: -2000, y: 0 }], end: { kind: 'cap' }, airflowM3h: 200, allFlex: false,
        taps: [{ station: 100, side: 1, child: branch('a', 0) }, { station: 600, side: 1, child: branch('b', apart) }],
      };
      return selfClashes(ctx, new SizingModel(ctx, 'rectangular', 400), root, () => 101, () => 100).length;
    };
    expect([close('gi-bare', 251), close('gi-bare', 253)]).toEqual([1, 0]);
    expect([close('gi-nbr', 276), close('gi-nbr', 278)]).toEqual([1, 0]);
  });
});
