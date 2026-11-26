/**
 * Insulated ducts route as bare ones do (docs/hvac-duct-insulation.md, part 1): a run keeps 25 mm of air outside its
 * insulation, not the bare duct's clearance on top of it, so what 25 mm of rubber leaves room for bare it leaves room
 * for insulated. Measured first, 25 November: with the insulation and the whole clearance, five of the saved drawings
 * that routed bare lost units.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { drawSyntheticBuilding } from '../__fixtures__/autoRouteCorpus';
import { drawUsersHall } from '../__fixtures__/usersHall';
import { discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { listNetworkPipeLanes } from '../networkPipeClearance';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import { applyServiceRouteCommand } from '../serviceRouteValidation';
import { unifiedRouteCommand, type UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { voidNeed } from './ceilingClearance';
import { DEFAULT_AUTO_DUCT_SHAPE } from './ductAutoLayout';
import { clearanceSkinMm, INSULATION_AIR_MM, ownDuctsGapMm, ROUTE_CLEARANCE_MM, soffitGapMm } from './ductClearance';
import { buildDuctRunDraftElement } from './ductDraft';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { resolveSoffitZ } from './ductSupports';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { ductBoxesOf, findDuctClashes } from './ductVolumes';

describe('the room a run keeps round it where it is routed', () => {
  it('its clearance, or its insulation and 25 mm of air where that is more', () => {
    expect([ROUTE_CLEARANCE_MM, INSULATION_AIR_MM]).toEqual([50, 25]);
    for (const [insulation, skin] of [[0, 0], [13, 0], [19, 0], [25, 0], [32, 7], [40, 15]] as const) {
      expect(clearanceSkinMm(insulation)).toBe(skin);
      expect(ROUTE_CLEARANCE_MM + clearanceSkinMm(insulation)).toBe(Math.max(50, insulation + 25));
    }
  });

  it('two ducts of one design: both insulations and 25 mm between them', () => {
    expect(ownDuctsGapMm(0)).toBe(50);
    expect(ownDuctsGapMm(19)).toBe(63);
    expect(ownDuctsGapMm(25)).toBe(75);
    // (Their halves in the search have the thicker skin already: what is left to keep.)
    expect(2 * clearanceSkinMm(40) + ownDuctsGapMm(40)).toBe(105);
  });

  it("under the soffit: the hangers' gap, or the insulation and its air; bare, just the gap", () => {
    expect(soffitGapMm(50, 0)).toBe(50);
    expect(soffitGapMm(0, 0)).toBe(0);
    expect(soffitGapMm(50, 25)).toBe(50);
    expect(soffitGapMm(50, 40)).toBe(65);
    expect(soffitGapMm(100, 25)).toBe(100);
    expect(soffitGapMm(0, 25)).toBe(50);
  });

  it('a void gives an insulated main the height it gives a bare one', () => {
    const spec = typicalTerminalSpec('square-4way', 250);
    const envelope = terminalEnvelope(spec);
    const terminal: HvacElement = {
      id: 't', type: 'diffuser', rotation: 0, position: { x: 0, y: 0 }, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm,
      elevation: 2400, mountType: 'ceiling', label: 'T', supplyZoneRatio: 0.5, properties: { terminal: spec },
    };
    const need = (insulationMm: number) => voidNeed({
      service: 'supply', settings: resolveDuctSettings({}), round: false, airflowM3h: 4000, soffitMm: 3300, floorMm: 2700, insulationMm, terminals: [terminal],
    });
    expect(need(0).heightMm).toBe(550);
    expect(need(25).heightMm).toBe(550);
    expect(need(25).neededSoffitMm).toBe(need(0).neededSoffitMm);
    expect(need(40).heightMm).toBe(535);
  });
});

/** The proposal `draw`'s drawing gets with its new ducts bare or insulated, and the drawing with it in place. */
async function routed(draw: () => void, construction: DuctDesignSettings['defaultConstruction']): Promise<{ run: UnifiedAutoRouteResult; drawing: HvacElement[]; settings: DuctDesignSettings }> {
  discardAutoRoutePreview();
  useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  draw();
  useSmartDrawingStore.getState().setDuctSettings({ defaultConstruction: construction });
  return withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined,
      duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified && !preview.running) {
        const state = useSmartDrawingStore.getState();
        return { run: preview.unified, drawing: applyServiceRouteCommand(state.hvacElements, unifiedRouteCommand(preview.unified)), settings: state.ductSettings };
      }
      if (preview.message && !preview.running) throw new Error(preview.message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
}
const runsOf = (run: UnifiedAutoRouteResult) => run.ducts!.elementsToAdd.map((element) => readDuctRunSpec(element)!);
/** Where the runs with a leg of that section turn (to 100 mm). */
const cornersOf = (run: UnifiedAutoRouteResult, section: string) => runsOf(run)
  .filter((spec) => spec.legs.some((leg) => leg.diameterMm === undefined && `${leg.widthMm}x${leg.heightMm}` === section))
  .map((spec) => spec.path.filter((point, index, path) => {
    const before = path[index - 1];
    const after = path[index + 1];
    if (!before || !after) return true;
    const [u, v] = [[point.x - before.x, point.y - before.y, point.z - before.z], [after.x - point.x, after.y - point.y, after.z - point.z]] as const;
    return (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v) || 1) < 0.999;
  }).map((point) => [point.x, point.y, point.z].map((value) => Math.round(value / 100) * 100)));
const tally = (run: UnifiedAutoRouteResult) => {
  const counts: Record<string, number> = {};
  for (const fault of run.routeFaults ?? []) counts[fault.code] = (counts[fault.code] ?? 0) + 1;
  return counts;
};

describe('Auto route with insulated ducts', () => {
  afterEach(() => discardAutoRoutePreview());
  // (With the tapers the benchmark's drawing of it was saved with: the bay that lost its layout, insulated.)
  const bay = () => {
    drawSyntheticBuilding({ ducted: 1, terminals: 3, cassettes: 0 });
    useSmartDrawingStore.getState().setDuctSettings({ transitionTaperDeg: 14, minMakeUpPieceMm: 200 });
  };

  it('a ducted unit between its diffusers and its grilles: routed as it is bare, with no more faults', { timeout: 240_000 }, async () => {
    const bare = await routed(bay, 'gi-bare');
    const insulated = await routed(bay, 'gi-nbr');
    expect(bare.run.ducts!.units.map((unit) => unit.status)).toEqual(['designed']);
    expect(insulated.run.ducts!.units.map((unit) => unit.status)).toEqual(['designed']);
    expect(tally(insulated.run)).toEqual(tally(bare.run));
    // Each run says the thickness it was laid with (the project's defaults may change after it).
    expect(new Set(runsOf(insulated.run).map((spec) => `${spec.service} ${spec.construction} ${spec.insulationThicknessMm}`)))
      .toEqual(new Set(['supply gi-nbr 25', 'return gi-nbr 19']));
    expect(new Set(runsOf(bare.run).map((spec) => `${spec.construction} ${spec.insulationThicknessMm}`))).toEqual(new Set(['gi-bare 0']));
    // Nothing runs through the rubber, and 25 mm of air is left between it and the soffit.
    expect(findDuctClashes(insulated.drawing, insulated.settings, listNetworkPipeLanes(insulated.drawing))).toEqual([]);
    const ducts = insulated.drawing.filter((element) => readDuctRunSpec(element));
    const tops = ducts.flatMap((element) => ductBoxesOf(getDuctRunPlan(element, insulated.drawing, insulated.settings)!).map((box) => box.bounds.maxZ));
    expect(Math.max(...tops)).toBeLessThanOrEqual(resolveSoffitZ(insulated.settings) - INSULATION_AIR_MM + 2);
  });

  it('in a damper ceiling space (28 °C, 90 %): the supply laid with what keeps it dry, 40 mm', { timeout: 240_000 }, async () => {
    const damp = await routed(() => {
      bay();
      useSmartDrawingStore.getState().setDuctSettings({ insulationVoidRhPercent: 90 });
    }, 'gi-nbr');
    expect(damp.run.ducts!.units.map((unit) => unit.status)).toEqual(['designed']);
    // (A run with no room for it carries less and remembers what it was to carry: its check says so.)
    expect(new Set(runsOf(damp.run).map((spec) => `${spec.service} ${spec.insulationWantedMm ?? spec.insulationThicknessMm}`)))
      .toEqual(new Set(['supply 40', 'return 19']));
  });

  it("the user's hall of 22 November: the bare hall's route, no faults, the rubber on top of its cost", { timeout: 240_000 }, async () => {
    const bare = await routed(drawUsersHall, 'gi-bare');
    const insulated = await routed(drawUsersHall, 'gi-nbr');
    const [bareUnit] = bare.run.ducts!.units;
    const [unit] = insulated.run.ducts!.units;
    expect([bareUnit!.status, unit!.status]).toEqual(['designed', 'designed']);
    expect(insulated.run.routeFaults).toEqual([]);
    // The same main, turn by turn, with the same branches off it (its reducers may lie a little along it: the rubber has a price).
    const main = cornersOf(insulated.run, '950x400');
    expect(main).toHaveLength(1);
    expect(main).toEqual(cornersOf(bare.run, '950x400'));
    expect(runsOf(insulated.run).map((spec) => spec.start.kind).sort()).toEqual(runsOf(bare.run).map((spec) => spec.start.kind).sort());
    const rubber = unit!.accessories!.insulation.filter((line) => line.carried).reduce((sum, line) => sum + line.cost, 0);
    expect(rubber).toBeGreaterThan(3000);
    // (Its hangers and their inserts cost a little more than the bare hall's.)
    expect(Math.abs(unit!.firstCost! - bareUnit!.firstCost! - rubber)).toBeLessThan(0.03 * bareUnit!.firstCost!);
  });
});

describe('a main already laid, in the way of the runouts of a later branch', () => {
  it('is as high and as wide as its insulation makes it', () => {
    const settings = resolveDuctSettings({ defaultConstruction: 'gi-nbr' });
    const run = buildDuctRunDraftElement({
      port: { unitId: 'u', portId: 'p', kind: 'supply', lip: { x: 0, y: 0, z: 2700 }, normal: { x: 1, y: 0 }, widthMm: 600, heightMm: 300, collarDepthMm: 0,
        edgeA: { x: 0, y: -300 }, edgeB: { x: 0, y: 300 }, source: 'procedural', provenance: { sourceId: 'project-practice', verified: false, note: '' } },
      points: [{ x: 4000, y: 0, z: 2550 }], legSizes: [{ widthMm: 600, heightMm: 300 }], construction: 'gi-nbr', insulationThicknessMm: 25, end: 'end-cap',
    }, 'main');
    expect(readDuctRunSpec(run)!.insulationThicknessMm).toBe(25);
    const plan = getDuctRunPlan(run, [run], settings)!;
    const [box] = ductBoxesOf(plan);
    expect(box!.bounds.maxZ - box!.bounds.minZ).toBeGreaterThanOrEqual(350);
  });
});
