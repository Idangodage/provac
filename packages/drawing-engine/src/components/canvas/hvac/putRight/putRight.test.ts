/**
 * Put it right on the FDU224 of the user's top hall (23 October 2026): turned away from its terminals by hand, with two
 * Ø250 diffusers and two Ø250 grilles for 4,320 m³/h. Auto route leaves it without ducts (it never turns a unit turned
 * by hand) and advises a half turn and more terminals; one click makes both changes and lays it, Apply keeps the
 * changes and the ducts as one undo step, Discard and Cancel put the drawing back as it was.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { readDuctRunSpec } from '../duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { canPutRight, cancelPutRight, PUT_IT_RIGHT_STEP, putItRight } from './putRightController';
import { putRightProblems, putRightScore, scoreImproves } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

let serial = 0;
function place(definitionId: string, centre: Point2D, extra: Partial<HvacElement> = {}, properties: Record<string, unknown> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.type === 'diffuser' ? `SAD-${serial}` : def.type === 'return-grille' ? `RAG-${serial}` : def.name, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties }, ...extra,
  } as HvacElement;
}

const UNIT = 'vrf-fdu224kxze1-1';
const HALL: Room = {
  id: 'room-hall', name: 'Hall', wallIds: [],
  vertices: [{ x: 0, y: 0 }, { x: 18400, y: 0 }, { x: 18400, y: 9400 }, { x: 0, y: 9400 }],
} as unknown as Room;

/** The hall as drawn: the unit turned away from its terminals by hand. */
function drawTheHall(): HvacElement[] {
  serial = 0;
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  const unit = place('vrf-fdu224kxze1', { x: 9200, y: 4700 }, { rotation: 0, elevation: 2400 }, { airSystemTag: 'DU-1', orientationSetBy: 'user' });
  const terminals = [
    place('terminal-square-595-250', { x: 2200, y: 1300 }), place('terminal-square-595-250', { x: 15400, y: 1500 }),
    place('terminal-return-eggcrate-595-250', { x: 2900, y: 7600 }), place('terminal-return-eggcrate-595-250', { x: 15800, y: 7600 }),
  ].map((terminal) => ({ ...terminal, elevation: 2400, properties: { ...terminal.properties, airSystem: { unitId: unit.id } } }));
  const elements = [unit, ...terminals];
  useSmartDrawingStore.setState({ hvacElements: elements, rooms: [HALL], walls: [], buildingParts: [], selectedIds: [], selectedElementIds: [] } as never);
  // (The drawing as drawn is the newest undo step, as it is after any edit.)
  useSmartDrawingStore.getState().saveToHistory('Draw the hall');
  return elements;
}

/** Auto route of the ducts, as the toolbar runs it; resolves with the preview. */
async function autoRouteDucts(): Promise<UnifiedAutoRouteResult> {
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true }, scope: 'drawing', profile: undefined,
    duct: { shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** The drawing's HVAC elements as plain data (to compare with how it was). */
const plain = (elements: readonly HvacElement[]) => JSON.stringify([...elements].sort((a, b) => a.id.localeCompare(b.id)));

afterEach(() => {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
});

describe('Put it right: what a run left undone, and whether a run lays more', () => {
  const result = (units: Array<'designed' | 'kept'>, extra: Partial<UnifiedAutoRouteResult> = {}) => ({
    services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: true },
    ducts: { elementsToAdd: [], removeElementIds: [], terminalUpdates: [], issues: [], units: units.map((status, index) => ({
      unitId: `u${index}`, unitLabel: `Unit ${index}`, status, services: [], requiredEspPa: null, maxEspPa: null, firstCost: null,
      lifeCycleCost: null, currency: 'EUR', runIds: [], exact: null, notes: [],
      diagnostics: status === 'kept' ? [{ code: 'DU_AUTO_NO_LAYOUT', severity: 'error' as const, message: 'No buildable layout.' }] : [],
    })) },
    refrigerant: null, condensate: null, clashes: [], issues: [], ...extra,
  }) as unknown as UnifiedAutoRouteResult;

  it('lists each unit without ducts, and nothing for a run that laid everything', () => {
    expect(putRightProblems(result(['designed', 'kept'])).map((problem) => problem.kind === 'ducts' && problem.unitId)).toEqual(['u1']);
    expect(putRightProblems(result(['designed', 'designed']))).toEqual([]);
  });

  it('a run nearer done: fewer things undone first, then fewer blocking problems, then more laid', () => {
    const one = putRightScore(result(['designed', 'kept']));
    const none = putRightScore(result(['designed', 'designed']));
    expect(scoreImproves(none, one)).toBe(true);
    expect(scoreImproves(one, none)).toBe(false);
    expect(scoreImproves(one, one)).toBe(false);
    const blocked = putRightScore(result(['designed', 'designed'], { blockingIssues: ['A duct crosses a pipe.'] }));
    expect(blocked.open).toBe(0);
    expect(scoreImproves(none, blocked)).toBe(true);
  });
});

describe('Put it right on the hall: turned by hand away from its terminals, too few of them', () => {
  it('one click turns the unit and adds the terminals, lays it, and Apply keeps it all as one undo step', { timeout: 600_000 }, async () => {
    const drawn = drawTheHall();
    await withTaskRunner(inlineTaskRunner, async () => {
      const asDrawn = await autoRouteDucts();
      expect(asDrawn.ducts!.units[0]!.status).toBe('kept');
      expect(canPutRight(asDrawn)).toBe(true);

      const outcome = await putItRight();
      expect(outcome, 'Put it right did not run').not.toBeNull();
      expect(outcome!.changes.map((change) => change.kind)).toEqual(['turn', 'add-terminals', 'add-terminals']);
      expect(outcome!.changes[0]!.title).toBe('Turned DU-1 180° (to 180°)');
      expect(outcome!.stillOpen).toEqual([]);
      expect(outcome!.rounds).toBe(1);

      // The drawing: the unit turned (Auto route's turn now, not the hand's), the terminals the advice asked for.
      const state = useSmartDrawingStore.getState();
      const unit = state.hvacElements.find((element) => element.id === UNIT)!;
      expect(unit.rotation).toBe(180);
      expect(unit.properties.orientationSetBy).toBe('auto-route');
      const terminals = state.hvacElements.filter((element) => element.id !== UNIT);
      expect(terminals.filter((element) => element.type === 'diffuser')).toHaveLength(6);
      expect(terminals.filter((element) => element.type === 'return-grille')).toHaveLength(5);
      // Its preview: the unit laid, every terminal reached.
      const preview = useCondensatePreviewStore.getState().unified!;
      expect(preview).toBe(outcome!.result);
      expect(preview.ducts!.units[0]!.status).toBe('designed');
      const reached = new Set(preview.ducts!.elementsToAdd.flatMap((run) => {
        const end = readDuctRunSpec(run)?.end;
        return end?.kind === 'terminal' ? [end.terminalId] : [];
      }));
      expect(reached.size).toBe(11);
      expect(state.history[state.historyIndex]!.action).toBe(PUT_IT_RIGHT_STEP);

      // Apply: the changes and the ducts one step.
      expect(applyAutoRoutePreview()).toMatch(/applied/i);
      const applied = useSmartDrawingStore.getState();
      expect(applied.history[applied.historyIndex]!.action).toBe(PUT_IT_RIGHT_STEP);
      expect(applied.hvacElements.length).toBeGreaterThan(11);
      expect(usePutRightStore.getState().outcome).toBeNull();
      // One undo: the hall as drawn.
      applied.undo();
      expect(plain(useSmartDrawingStore.getState().hvacElements)).toBe(plain(drawn));
    });
  });

  it('Discard puts the drawing back as it was, and Redo does not bring the changes back', { timeout: 600_000 }, async () => {
    const drawn = drawTheHall();
    await withTaskRunner(inlineTaskRunner, async () => {
      await autoRouteDucts();
      const outcome = await putItRight();
      expect(outcome?.changes.length).toBeGreaterThan(0);
      discardAutoRoutePreview();
      const state = useSmartDrawingStore.getState();
      expect(plain(state.hvacElements)).toBe(plain(drawn));
      expect(state.history[state.historyIndex]!.action).toBe('Draw the hall');
      expect(state.canRedo).toBe(false);
      expect(useCondensatePreviewStore.getState().unified).toBeNull();
    });
  });

  it('Cancel while it works puts the drawing back, with the run it had', { timeout: 600_000 }, async () => {
    const drawn = drawTheHall();
    await withTaskRunner(inlineTaskRunner, async () => {
      const asDrawn = await autoRouteDucts();
      const working = putItRight();
      // (It has changed the drawing and started its round.)
      expect(useSmartDrawingStore.getState().hvacElements.length).toBeGreaterThan(drawn.length);
      cancelPutRight();
      expect(await working).toBeNull();
      const state = useSmartDrawingStore.getState();
      expect(plain(state.hvacElements)).toBe(plain(drawn));
      expect(state.history[state.historyIndex]!.action).toBe('Draw the hall');
      expect(useCondensatePreviewStore.getState().unified).toBe(asDrawn);
      expect(useCondensatePreviewStore.getState().message).toMatch(/cancelled/);
    });
  });
});
