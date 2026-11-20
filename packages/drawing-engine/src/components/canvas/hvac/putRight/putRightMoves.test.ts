/**
 * Put it right's diffuser moves. An FDUM140 with three diffusers in a row 4 m ahead of its supply collar, and a
 * fourth 300 mm in front of the collar, in the straight run where the duct leaves it: no layout clears it (its trunk
 * runs through the diffuser, its ducts double back to reach it). The run names no turn or terminals to add; one click
 * moves that diffuser out of the collar's way, the smallest move a try lays, and the unit is laid.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { resolveUnitAirPorts } from '../duct/ductAirPorts';
import { readDuctRunSpec } from '../duct/ductTypes';
import { relayTerminals } from '../duct/ductUnitAdvice';
import { centreOf, terminalSpotRules } from '../duct/terminalPlacement';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { PUT_IT_RIGHT_STEP, putItRight } from './putRightController';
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

const ROOM: Room = {
  id: 'room-office', name: 'Office', wallIds: [],
  vertices: [{ x: -1000, y: -1500 }, { x: 11000, y: -1500 }, { x: 11000, y: 8000 }, { x: -1000, y: 8000 }],
} as unknown as Room;

/** The unit, its supply collar's frame, and the diffusers: three in a row 4 m ahead, one 300 mm in front of the collar. */
function drawTheOffice() {
  serial = 0;
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
  const unit = place('vrf-fdum140kxe6f', { x: 5000, y: 5000 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
  const collar = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply' && !port.vertical)!;
  const n = collar.normal;
  const at = (ahead: number, across: number) => ({ x: collar.lip.x + n.x * ahead - n.y * across, y: collar.lip.y + n.y * ahead + n.x * across });
  const terminals = [
    place('terminal-square-595-250', at(4000, -1800)), place('terminal-square-595-250', at(4000, 0)), place('terminal-square-595-250', at(4000, 1800)),
    place('terminal-square-595-250', at(300, 0)),
  ].map((terminal) => ({ ...terminal, elevation: 2400, properties: { ...terminal.properties, airSystem: { unitId: unit.id } } }));
  const elements = [unit, ...terminals];
  useSmartDrawingStore.setState({ hvacElements: elements, rooms: [ROOM], walls: [], buildingParts: [], selectedIds: [], selectedElementIds: [] } as never);
  useSmartDrawingStore.getState().saveToHistory('Draw the office');
  return { elements, unit, close: terminals[3]! };
}

async function autoRouteSupply(shape: 'optimal' | 'rectangular'): Promise<UnifiedAutoRouteResult> {
  runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
    duct: { shape, fanSpeed: 'hi', rebuildExisting: false } });
  for (;;) {
    const preview = useCondensatePreviewStore.getState();
    if (preview.unified && !preview.running) return preview.unified;
    if (preview.message) throw new Error(preview.message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const plain = (elements: readonly HvacElement[]) => JSON.stringify([...elements].sort((a, b) => a.id.localeCompare(b.id)));

afterEach(() => {
  discardAutoRoutePreview();
  usePutRightStore.getState().clear();
});

describe('Put it right moves a diffuser no duct can clear', () => {
  // With round branches its best design runs through the diffuser (the points where its checks failed say which);
  // rectangular throughout (the app's default) there is no design at all, and none named: the diffuser breaking the
  // placement rules (300 mm ahead of the collar, where they ask 1.5 m) is the one to move.
  it.each(['optimal', 'rectangular'] as const)('%s: moves the diffuser in front of the collar out of the way, lays the unit; one undo puts it back', { timeout: 600_000 }, async (shape) => {
    const { elements, unit, close } = drawTheOffice();
    await withTaskRunner(inlineTaskRunner, async () => {
      const asDrawn = await autoRouteSupply(shape);
      const kept = asDrawn.ducts!.units[0]!;
      expect(kept.status).toBe('kept');
      // Why, where Put it right can act on it (the golden master never sees it).
      if (shape === 'optimal') expect(kept.diagnosis?.some((entry) => entry.why === 'clash' && entry.point)).toBe(true);
      expect(kept.advice ?? []).toEqual([]);

      const outcome = await putItRight();
      expect(outcome, 'Put it right did not run').not.toBeNull();
      expect(outcome!.changes.map((change) => `${change.kind}:${change.elementIds.join(',')}`)).toEqual([`move-terminal:${close.id}`]);
      expect(outcome!.changes[0]!.title).toMatch(/^Moved SAD-5 \d+ mm (east|west|north|south|north-east|north-west|south-east|south-west) \(DU-1\)$/);
      expect(outcome!.stillOpen).toEqual([]);

      // Where it went: within 1.5 m, out of the straight run ahead of the collar, a place a designer keeps.
      const state = useSmartDrawingStore.getState();
      const moved = state.hvacElements.find((element) => element.id === close.id)!;
      const from = centreOf(close);
      const to = centreOf(moved);
      expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeLessThanOrEqual(1501);
      const rules = terminalSpotRules(state.hvacElements, state.rooms, unit, 'supply', moved.width / 2, new Set(elements.slice(1).map((element) => element.id)));
      expect(rules.fits(to)).toBe(true);
      expect(rules.ahead(to)).toBe(true);
      expect(Math.abs(rules.collarFrame(to)!.across)).toBeGreaterThanOrEqual(900);
      // Laid: every diffuser reached.
      const preview = useCondensatePreviewStore.getState().unified!;
      expect(preview.ducts!.units[0]!.status).toBe('designed');
      const reached = new Set(preview.ducts!.elementsToAdd.flatMap((run) => {
        const end = readDuctRunSpec(run)?.end;
        return end?.kind === 'terminal' ? [end.terminalId] : [];
      }));
      expect(reached.size).toBe(4);
      expect(state.history[state.historyIndex]!.action).toBe(PUT_IT_RIGHT_STEP);

      expect(applyAutoRoutePreview()).toMatch(/applied/i);
      useSmartDrawingStore.getState().undo();
      expect(plain(useSmartDrawingStore.getState().hvacElements)).toBe(plain(elements));
    });
  });
});

describe('the re-lay, where no single move lets a duct reach them', () => {
  it('lays the same diffusers out again in rows ahead of the collar, each a place a designer keeps', () => {
    const { elements, unit } = drawTheOffice();
    const state = useSmartDrawingStore.getState();
    // Two of them behind the collar too.
    const scattered = elements.map((element, index) => (index === 1 || index === 2
      ? { ...element, position: { x: element.position.x, y: unit.position.y + unit.depth + 900 } } : element));
    const ids = scattered.slice(1).map((element) => element.id);
    const relaid = relayTerminals(scattered, state.rooms, unit.id, ids, 'supply', 1920);
    expect(relaid?.size).toBe(4);
    const rules = terminalSpotRules(scattered, state.rooms, unit, 'supply', scattered[1]!.width / 2, new Set(ids));
    const places = [...relaid!.values()];
    for (const point of places) {
      expect(rules.fits(point)).toBe(true);
      expect(rules.ahead(point)).toBe(true);
    }
    for (const [i, a] of places.entries()) for (const b of places.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(rules.gapMm);
  });
});
