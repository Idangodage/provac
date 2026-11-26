/**
 * Whether new ducts are insulated (docs/hvac-duct-insulation.md, part 2): a drawing's default, a unit's own choice, and
 * ducts designed again as they were made.
 */
import { describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { ductSettingsInBuilding } from '../buildingRoutingState';

import { RECOMMENDED_DESIGN_CRITERIA, designCriteriaLimits, designCriteriaSettings } from './ductDesignCriteria';
import { ductDesignSettingsKey, resolveDuctSettings, savedDuctSettings } from './ductSettings';
import { buildDuctRunElement, type DuctRunSpec } from './ductTypes';
import { designSettingsForUnit, unitCriteria } from './unitCriteria';
import { readUnitInsulation, settingsLikeRuns, settingsWithInsulation } from './unitInsulation';

describe("a drawing's new ducts", () => {
  it('insulated in a new drawing, and in a saved one that never chose; bare where it chose bare', () => {
    expect(savedDuctSettings({}).defaultConstruction).toBe('gi-nbr');
    expect(savedDuctSettings({ defaultConstruction: 'gi-bare' }).defaultConstruction).toBe('gi-nbr');
    expect(savedDuctSettings({ defaultConstruction: 'gi-nbr' }).defaultConstruction).toBe('gi-nbr');
    expect(savedDuctSettings({ defaultConstruction: 'gi-bare', insulationChosen: true }).defaultConstruction).toBe('gi-bare');
    const store = useSmartDrawingStore;
    store.setState(store.getInitialState(), true);
    store.getState().loadData({ version: '1.0' } as never);
    expect(store.getState().ductSettings.defaultConstruction).toBe('gi-nbr');
    expect(store.getState().ductSettings.insulationChosen).toBe(false);
    // Chosen bare, saved and opened again: bare.
    store.getState().setDuctSettings({ defaultConstruction: 'gi-bare', insulationChosen: true });
    const saved = store.getState().exportData();
    store.getState().loadData({ version: '1.0' } as never);
    store.getState().loadData(saved as never);
    expect(store.getState().ductSettings.defaultConstruction).toBe('gi-bare');
    store.setState(store.getInitialState(), true);
  });

  it('the ducts drawn in a saved drawing stay as they are', () => {
    const store = useSmartDrawingStore;
    store.setState(store.getInitialState(), true);
    store.getState().loadData({ version: '1.0', ductSettings: { defaultConstruction: 'gi-bare' }, hvacElements: [run('old', {})] } as never);
    const [element] = store.getState().hvacElements;
    expect((element!.properties.ductRun as DuctRunSpec).construction).toBe('gi-bare');
    expect(store.getState().ductSettings.defaultConstruction).toBe('gi-nbr');
    store.setState(store.getInitialState(), true);
  });

  it('who chose it changes no design', () => {
    expect(ductDesignSettingsKey(resolveDuctSettings({ insulationChosen: true }))).toBe(ductDesignSettingsKey(resolveDuctSettings({})));
    expect(ductDesignSettingsKey(resolveDuctSettings({ defaultConstruction: 'gi-nbr' }))).not.toBe(ductDesignSettingsKey(resolveDuctSettings({})));
  });
});

const unit = (choice?: unknown, criteria?: unknown): HvacElement => ({
  id: 'u', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2600, mountType: 'ceiling', label: 'u',
  supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W', ...(choice !== undefined ? { ductInsulation: choice } : {}), ...(criteria ? { designCriteria: criteria } : {}) },
});

describe("a unit's own choice", () => {
  const project = resolveDuctSettings({ ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA), defaultConstruction: 'gi-nbr' });
  const where = { scene: [], rooms: [] };

  it('goes before the project’s, whosever design criteria it follows', () => {
    expect([readUnitInsulation(unit()), readUnitInsulation(unit('bare')), readUnitInsulation(unit('nbr')), readUnitInsulation(unit('wool')), readUnitInsulation(null)])
      .toEqual([null, 'bare', 'nbr', null, null]);
    expect(designSettingsForUnit(project, unit(), where)).toBe(project);
    expect(designSettingsForUnit(project, unit('nbr'), where)).toBe(project);
    expect(designSettingsForUnit(project, unit('bare'), where).defaultConstruction).toBe('gi-bare');
    expect(designSettingsForUnit(project, unit('bare')).defaultConstruction).toBe('gi-bare');
    const office = { room: 'private-office', location: 'suspended' } as const;
    const own = unitCriteria(project, unit('bare', office), where);
    expect([own.settings.defaultConstruction, own.settings.autoMaxVelocityTrunkMs]).toEqual(['gi-bare', designCriteriaLimits(office).mainMs]);
    expect(unitCriteria(resolveDuctSettings({}), unit('nbr'), where).settings.defaultConstruction).toBe('gi-nbr');
  });

  it('gives the same settings each time (what is planned with them stays planned)', () => {
    expect(designSettingsForUnit(project, unit('bare'), where)).toBe(designSettingsForUnit(project, unit('bare'), where));
    expect(settingsWithInsulation(project, 'bare')).toBe(settingsWithInsulation(project, 'bare'));
    expect(settingsWithInsulation(project, 'nbr')).toBe(project);
    expect(settingsWithInsulation(project, null)).toBe(project);
    // (Under a building too: its soffit in them, the same object for the same soffit.)
    const inside = ductSettingsInBuilding(project, { soffitMm: 3200 });
    expect([inside.soffitMm, ductSettingsInBuilding(project, { soffitMm: 3200 })]).toEqual([3200, inside]);
    expect(ductSettingsInBuilding(project, { soffitMm: 3200 })).toBe(inside);
    expect(ductSettingsInBuilding(project, { soffitMm: 3300 }).soffitMm).toBe(3300);
    expect(ductSettingsInBuilding(project, null)).toBe(project);
  });
});

function run(id: string, spec: Partial<DuctRunSpec>): HvacElement {
  return {
    ...buildDuctRunElement({
      version: 1, service: 'supply', construction: 'gi-bare', path: [{ x: 0, y: 0, z: 2700 }, { x: 3000, y: 0, z: 2700 }], legs: [{ widthMm: 400, heightMm: 250 }],
      insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false, ...spec,
    }, { id }), id,
  } as HvacElement;
}

describe('ducts designed again', () => {
  const project = resolveDuctSettings({ defaultConstruction: 'gi-nbr' });
  it('are made as the ones they replace', () => {
    expect(settingsLikeRuns(project, [run('a', {}), run('b', { service: 'return' })]).defaultConstruction).toBe('gi-bare');
    expect(settingsLikeRuns(project, [run('a', { construction: 'gi-nbr', insulationThicknessMm: 25 })])).toBe(project);
    const thick = settingsLikeRuns(resolveDuctSettings({}), [run('a', { construction: 'gi-nbr', insulationThicknessMm: 40 }), run('b', { service: 'return', construction: 'gi-nbr', insulationThicknessMm: 13 })]);
    expect([thick.defaultConstruction, thick.nbrSupplyThicknessMm, thick.nbrReturnThicknessMm]).toEqual(['gi-nbr', 40, 13]);
    // Nothing to go by: as the project says.
    expect(settingsLikeRuns(project, [])).toBe(project);
  });
});
