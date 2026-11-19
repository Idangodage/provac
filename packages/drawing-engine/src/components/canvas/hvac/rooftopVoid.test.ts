/**
 * The user's open space of 19 November 2026 (their JSON export, trimmed: __fixtures__/users-rooftop-room.json), through
 * Auto route as the toolbar runs it: a 47.5 x 27.0 m room, a Daikin UATQ180 (11,892 m³/h) on the roof slab, 36 square
 * diffusers in three rows. The slab's underside is at 2.9 m and the diffusers' spigots at 2.65 m: 150 mm of duct
 * height, where the deepest duct that fits would carry the air at 36.7 m/s. Auto route searched for 87 s (5 minutes on
 * a busy computer) and said "no branch reaches SAD-7". Now it says at once that the void is too shallow and what it
 * needs, and its one-click advice (the roof slab raised, the walls following, the unit riding with it) gets the room
 * laid, in the toolbar's own shape (rectangular throughout: its constant friction sizing first widened the zones' ducts
 * past what they were laid out for, and nothing was laid).
 */
import { describe, expect, it } from 'vitest';

import { raiseSoffitCommand } from '../../../building/buildingCommands';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, HvacElement, SlabPart, Wall } from '../../../types';

import scene from './__fixtures__/users-rooftop-room.json';
import { discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { DEFAULT_AUTO_DUCT_SHAPE } from './duct/ductAutoLayout';
import type { AutoRouteDuctUnit } from './duct/ductAutoRoute';
import { isDuctTerminalElement } from './duct/ductTerminals';
import { readDuctRunSpec } from './duct/ductTypes';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';
import type { UnifiedAutoRouteResult } from './unifiedAutoRoute';

const UNIT = '1795037570516-vnoac57yt';

function drawTheRoom(): void {
  discardAutoRoutePreview();
  useSmartDrawingStore.setState({ ...(scene as unknown as Record<string, unknown>), selectedIds: [] } as never);
}

async function autoRoute(): Promise<{ result: UnifiedAutoRouteResult; unit: AutoRouteDuctUnit; seconds: number }> {
  const started = Date.now();
  const result = await withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
      // (The toolbar's own shape: rectangular throughout.)
      duct: { shape: DEFAULT_AUTO_DUCT_SHAPE, fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified) return preview.unified;
      if (preview.message) throw new Error(preview.message);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  return { result, unit: result.ducts!.units.find((entry) => entry.unitId === UNIT)!, seconds: (Date.now() - started) / 1000 };
}

describe("the user's rooftop unit over a 150 mm void", () => {
  it('says at once that the void is too shallow, and its advice gets the room laid', { timeout: 900_000 }, async () => {
    drawTheRoom();
    const drawn = await autoRoute();
    // At once: no search (it took 87 s to fail).
    expect(drawn.seconds).toBeLessThan(15);
    expect(drawn.unit.status).toBe('kept');
    const reason = (drawn.unit.diagnostics ?? []).find((issue) => issue.code === 'DU_AUTO_NO_LAYOUT')!.message;
    expect(reason).toMatch(/^The ceiling void is too shallow for the supply ducts: 150 mm of duct height between the terminals' spigots \(2650 mm\) and the soffit \(2900 mm\)\./);
    expect(reason).toMatch(/would carry 11892 m³\/h at 36\.7 m\/s \(limit 10\.8 m\/s\)/);
    expect(reason).toMatch(/the soffit at 3200 mm or higher\.$/);
    const advice = drawn.unit.advice?.find((entry) => entry.kind === 'raise-soffit');
    expect(advice).toMatchObject({ kind: 'raise-soffit', soffitMm: 2900, neededSoffitMm: 3200 });

    // The advice, as its button applies it: the roof slab up 300 mm, its walls with it, the unit riding on it.
    const state = useSmartDrawingStore.getState();
    const before = state.hvacElements.find((element) => element.id === UNIT)!;
    const made = raiseSoffitCommand(2900, 3200, state.buildingParts, state.walls, state.rooms, state.hvacElements, before.properties.packagedRoofPartId as string)!;
    expect(made.part.kind).toBe('slab');
    expect(made.topMm).toBe(3350);
    state.commitBuildingCommand('Raise the slab', made.command);
    const after = useSmartDrawingStore.getState();
    const slab = after.buildingParts.find((part: BuildingPart) => part.kind === 'slab') as SlabPart;
    expect(slab.topMm).toBe(3350);
    expect(after.walls.map((wall: Wall) => wall.properties3D?.height)).toEqual([3200, 3200, 3200, 3200]);
    const lifted = after.hvacElements.find((element: HvacElement) => element.id === UNIT)!;
    expect(lifted.elevation).toBe(before.elevation + 300);
    expect(lifted.properties.packagedBaseTopMm).toBe(3350);

    discardAutoRoutePreview();
    const raised = await autoRoute();
    expect(raised.unit.status, raised.unit.notes.slice(0, 4).join(' | ')).toBe('designed');
    expect((raised.unit.diagnostics ?? []).filter((issue) => issue.severity === 'error')).toEqual([]);
    // Every diffuser served, once.
    const ends = raised.result.ducts!.elementsToAdd.flatMap((run) => {
      const end = readDuctRunSpec(run)?.end;
      return end?.kind === 'terminal' ? [end.terminalId] : [];
    });
    const diffusers = after.hvacElements.filter(isDuctTerminalElement).map((element) => element.id);
    expect([...new Set(ends)].sort()).toEqual([...diffusers].sort());
    expect(ends).toHaveLength(36);
    // Tidy: the front row by the main (its spigots facing the unit) on short branches straight off it, at most one
    // diffuser reached the long way round. Its pairs along the main used to loop round to three of them: 14 to 20 m
    // of duct for diffusers 3 to 6 m from the unit.
    const winding = raised.unit.notes.filter((note) => /winds round/.test(note));
    expect(winding.length, winding.join(' | ')).toBeLessThanOrEqual(1);
  });
});
