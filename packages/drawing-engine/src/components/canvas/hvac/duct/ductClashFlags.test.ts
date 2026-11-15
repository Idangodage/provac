// Before Phase 2 Part 4 (15 November 2026): a duct through a duct is never applied and never hidden. The drawing's
// checks flag it on both runs at the point it happens (their signs stand there), say which piece of which run, and
// call it what it is ("Duct crosses duct", not an equipment clearance); the Auto duct card offers a design with an
// error for study only.
import { afterEach, describe, expect, it } from 'vitest';

import { useDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { ductClashTitle } from '../autoRouteReviewModel';
import { checkMarkers } from '../checks/designCheckMarkers';

import { applyAutoDuctPreview } from './ductAutoController';
import { useDuctAutoPreviewStore } from './ductAutoPreviewStore';
import { resolveDuctSettings } from './ductSettings';
import { buildDuctRunElement, type DuctPoint3, type DuctRunSpec } from './ductTypes';
import { validateDuctRuns } from './ductValidation';
import { clashMessage } from './ductVolumes';

const settings = resolveDuctSettings({ soffitMm: 3600 });
const run = (id: string, label: string, path: DuctPoint3[]): HvacElement => {
  const spec: DuctRunSpec = {
    version: 1, service: 'supply', construction: 'gi-bare', path, legs: path.slice(1).map(() => ({ widthMm: 500, heightMm: 300 })), insulationThicknessMm: 0,
    pressureClassPa: null, jointSystem: null, start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
  };
  return { ...buildDuctRunElement(spec, { id, label }), id } as HvacElement;
};

describe('a duct through a duct in the drawing', () => {
  // Two runs at one level crossing at (3000, 0).
  const along = run('a', 'Supply A', [{ x: 0, y: 0, z: 2800 }, { x: 6000, y: 0, z: 2800 }]);
  const across = run('b', 'Supply B', [{ x: 3000, y: -3000, z: 2800 }, { x: 3000, y: 3000, z: 2800 }]);

  it('is flagged on both runs, at the point, naming the piece of the other run', () => {
    const report = validateDuctRuns([along, across], settings);
    const clashes = report.issues.filter((issue) => issue.code === 'DU_CLASH');
    expect(clashes.map((issue) => issue.entityId).sort()).toEqual(['a', 'b']);
    for (const issue of clashes) {
      expect(issue.level).toBe('error');
      expect(issue.point!.x).toBeCloseTo(3000, -2);
      expect(issue.point!.y).toBeCloseTo(0, -2);
      expect(issue.suggestedFix).toMatch(/crossover/);
    }
    expect(clashes.find((issue) => issue.entityId === 'a')!.message).toMatch(/^Supply A: S-\d+ runs through S-\d+ of the duct run Supply B at \(/);
    expect(clashes.find((issue) => issue.entityId === 'b')!.message).toMatch(/^Supply B: S-\d+ has the duct run Supply A through it/);
  });

  it('its signs stand at the point on each run', () => {
    const report = validateDuctRuns([along, across], settings);
    const markers = checkMarkers(report.issues.filter((issue) => issue.code === 'DU_CLASH'), (issue) => [along, across].find((element) => element.id === issue.entityId) ?? null, { showNotes: false });
    expect(markers).toHaveLength(2);
    for (const marker of markers) {
      expect(marker.anchor.x).toBeCloseTo(3000, -2);
      expect(marker.key).toMatch(/@/);
    }
  });

  it('is called what it crosses', () => {
    const duct = { ductId: 'a', mark: 'S-002', otherId: 'b', otherMark: 'S-001', kind: 'duct' as const, point: { x: 0, y: 0, z: 0 } };
    expect(clashMessage(duct)).toBe('S-002 runs through S-001 of another duct.');
    expect(ductClashTitle(clashMessage(duct))).toBe('Duct crosses duct');
    expect(ductClashTitle(clashMessage({ ...duct, kind: 'equipment' }))).toBe('Duct crosses equipment');
    expect(ductClashTitle(clashMessage({ ...duct, kind: 'pipe', service: 'refrigerant pipe' }))).toBe('Duct crosses a pipe');
    expect(ductClashTitle(clashMessage({ ...duct, kind: 'self' }))).toBe('Duct crosses itself');
    expect(ductClashTitle(clashMessage({ ...duct, kind: 'terminal' }))).toBe('Duct crosses an air terminal');
  });
});

describe('the Auto duct card', () => {
  afterEach(() => {
    useDuctAutoPreviewStore.getState().clear();
    useDrawingStore.setState({ hvacElements: [] });
  });

  it('never applies a design with an error: it is for study only', () => {
    const before = [run('existing', 'Existing', [{ x: 0, y: 0, z: 2800 }, { x: 6000, y: 0, z: 2800 }])];
    useDrawingStore.setState({ hvacElements: before });
    const store = useDrawingStore.getState();
    const runs = [run('new', 'New', [{ x: 3000, y: -3000, z: 2800 }, { x: 3000, y: 3000, z: 2800 }])];
    const design = { key: 'd0', label: 'Trunk', services: [], runs, terminalUpdates: [], errors: 1, warnings: 0 };
    const result = { unitId: 'u', runs, removeIds: [], terminalUpdates: [], designs: [design], selected: 0, issues: [], services: [] };
    useDuctAutoPreviewStore.setState({
      result: result as never, request: null, scene: store.hvacElements as never,
      inputs: { settings: store.ductSettings, walls: store.walls } as never, running: null, resizing: false,
    });
    const message = applyAutoDuctPreview();
    expect(useDrawingStore.getState().hvacElements.map((element) => element.id)).toEqual(['existing']);
    expect(message).toMatch(/1 problem listed with it: it is for study only/);
  });
});
