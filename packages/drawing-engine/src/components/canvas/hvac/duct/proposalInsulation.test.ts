/**
 * The insulation of an Auto route proposal (docs/hvac-duct-insulation.md, part 2): its switch before Apply, kept on the
 * unit once applied; a unit's own choice when its ducts are laid; and a unit no insulated layout takes.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import { drawSyntheticBuilding } from '../__fixtures__/autoRouteCorpus';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { DEFAULT_AUTO_DUCT_SHAPE } from './ductAutoLayout';
import { bareMayBeLaid } from './ductAutoRoute';
import { resolveDuctSettings, type DuctDesignSettings } from './ductSettings';
import { readDuctRunSpec } from './ductTypes';
import { proposalInsulation, switchProposalInsulation } from './insulationPreviewController';
import { readUnitInsulation } from './unitInsulation';

const state = () => useSmartDrawingStore.getState();
const preview = () => useCondensatePreviewStore.getState();

async function route(rebuildExisting = false): Promise<UnifiedAutoRouteResult> {
  return withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined,
      duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting } });
    for (;;) {
      if (preview().unified && !preview().running) return preview().unified!;
      if (preview().message && !preview().running) throw new Error(preview().message!);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
}

/** One ducted unit between its diffusers and its grilles (the bay of insulatedRouting.test.ts). */
function draw(settings: Partial<DuctDesignSettings>): void {
  discardAutoRoutePreview();
  useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  drawSyntheticBuilding({ ducted: 1, terminals: 3, cassettes: 0 });
  state().setDuctSettings({ transitionTaperDeg: 14, minMakeUpPieceMm: 200, ...settings });
  state().saveToHistory('Load');
}
const specs = (result: UnifiedAutoRouteResult) => result.ducts!.elementsToAdd.map((element) => readDuctRunSpec(element)!);
const made = (result: UnifiedAutoRouteResult) => new Set(specs(result).map((spec) => `${spec.service} ${spec.construction} ${spec.insulationThicknessMm}`));
const unitId = () => state().hvacElements.find((element) => element.type === 'ducted-ac')!.id;
const choice = () => readUnitInsulation(state().hvacElements.find((element) => element.id === unitId()));

describe("a proposal's switch", () => {
  afterEach(() => discardAutoRoutePreview());

  it('makes its ducts bare, and insulated again, where they lie; applied, the unit keeps the choice', { timeout: 240_000 }, async () => {
    draw({ defaultConstruction: 'gi-nbr' });
    const insulated = await route();
    const { signatures } = preview();
    expect(proposalInsulation(insulated)).toMatchObject({ state: 'nbr', short: 0 });
    expect(proposalInsulation(insulated, unitId())).toEqual(proposalInsulation(insulated));

    await switchProposalInsulation('bare', [unitId()]);
    const bare = preview().unified!;
    expect(preview().reworking).toBeNull();
    expect(preview().signatures).toBe(signatures);
    expect(made(bare)).toEqual(new Set(['supply gi-bare 0', 'return gi-bare 0']));
    // The same ducts, where they lay: nothing routed again.
    expect(bare.ducts!.elementsToAdd.map((element) => element.id)).toEqual(insulated.ducts!.elementsToAdd.map((element) => element.id));
    expect(specs(bare).map((spec) => [spec.path, spec.legs])).toEqual(specs(insulated).map((spec) => [spec.path, spec.legs]));
    const [before] = insulated.ducts!.units;
    const [after] = bare.ducts!.units;
    const rubber = before!.accessories!.insulation.filter((line) => line.carried).reduce((sum, line) => sum + line.cost, 0);
    expect(rubber).toBeGreaterThan(100);
    expect(before!.firstCost! - after!.firstCost!).toBeCloseTo(rubber, 6);
    expect(before!.lifeCycleCost! - after!.lifeCycleCost!).toBeCloseTo(rubber, 6);
    expect(after!.accessories!.insulation.every((line) => !line.carried)).toBe(true);
    expect(after!.insulation).toEqual({ to: 'bare', short: [] });
    expect(bare.blockingIssues ?? []).toEqual([]);
    expect(bare.routeFaults!.length).toBeLessThanOrEqual(insulated.routeFaults!.length);

    await switchProposalInsulation('nbr');
    expect(made(preview().unified!)).toEqual(made(insulated));
    expect(preview().unified!.ducts!.units[0]!.firstCost).toBeCloseTo(before!.firstCost!, 6);
    await switchProposalInsulation('bare');

    // (The drawing is as it was: the proposal alone changed.)
    expect(choice()).toBeNull();
    expect(applyAutoRoutePreview()).toMatch(/^Auto route applied/);
    expect(state().hvacElements.filter((element) => readDuctRunSpec(element)).every((element) => readDuctRunSpec(element)!.construction === 'gi-bare')).toBe(true);
    expect(choice()).toBe('bare');
    // Laid again, its ducts are bare: the unit's choice, not the project's.
    expect(made(await route(true))).toEqual(new Set(['supply gi-bare 0', 'return gi-bare 0']));
    discardAutoRoutePreview();
    state().undo();
    expect(choice()).toBeNull();
    expect(state().hvacElements.some((element) => readDuctRunSpec(element))).toBe(false);
  });

  it('is not made on a drawing that has changed since, and Apply waits while it is worked out', { timeout: 240_000 }, async () => {
    draw({ defaultConstruction: 'gi-nbr' });
    const insulated = await route();
    preview().setReworking('Removing the insulation');
    expect(applyAutoRoutePreview()).toMatch(/in a moment/);
    preview().setReworking(null);
    state().setDuctSettings({ hangerSpacingMm: 1500 });
    await switchProposalInsulation('bare');
    expect(preview().unified).toBe(insulated);
    expect(preview().message).toMatch(/drawing changed/);
  });
});

describe('a unit no insulated layout takes', () => {
  it('might be laid bare, but not where its terminals or a far too shallow void are why', () => {
    const settings = resolveDuctSettings({ defaultConstruction: 'gi-nbr' });
    const service = (extra: object) => ({ staticServices: [{ service: 'supply', issues: [], ...extra }] as never });
    const unreached = (extra: object) => service({ unreached: { behind: [], overloaded: [], stranded: [], underMain: [], ...extra } });
    expect(bareMayBeLaid(service({}), settings)).toBe(true);
    expect(bareMayBeLaid(service({ voidShortfall: { soffitMm: 3000, neededSoffitMm: 3060 } }), settings)).toBe(true);
    expect(bareMayBeLaid(service({ voidShortfall: { soffitMm: 3000, neededSoffitMm: 3300 } }), settings)).toBe(false);
    expect(bareMayBeLaid(service({ voidShortfall: { soffitMm: 3000, neededSoffitMm: null } }), settings)).toBe(false);
    expect(bareMayBeLaid(unreached({ stranded: ['t'] }), settings)).toBe(true);
    expect(bareMayBeLaid(unreached({ behind: ['t'] }), settings)).toBe(false);
    expect(bareMayBeLaid(unreached({ overloaded: ['t'] }), settings)).toBe(false);
    expect(bareMayBeLaid(unreached({ behind: ['t'], underMain: ['v'] }), settings)).toBe(true);
  });
});
