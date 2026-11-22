/**
 * The drawing's check of a sized system's rule reads the criteria the system was designed by: its unit's own, else its
 * rooms', else the project's (unitCriteria.ts). Read by the project's alone, a neck within its unit's limit was flagged,
 * and one over its room's limit stopped being flagged once the route was applied.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Room } from '../../../../types';
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from '../autoRouteController';
import { drawingDesignChecks } from '../checks/drawingDesignChecks';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { inlineTaskRunner, withTaskRunner } from '../parallel/taskRunner';

import { resolveUnitAirPorts } from './ductAirPorts';
import { designCriteriaLimits, type DesignCriteria } from './ductDesignCriteria';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';

/** One diffuser straight ahead of an FDUM22: 600 m³/h through a Ø300 neck, 2.4 m/s. */
const NECK_MS = 600 / 3600 / ((Math.PI * 0.3 * 0.3) / 4);

function draw(where: { projectNeckMs: number; unit?: DesignCriteria; room?: DesignCriteria }): void {
  const unit = {
    id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400, mountType: 'ceiling',
    label: 'FDUM22', supplyZoneRatio: 0.5, roomId: 'room',
    properties: { modelCode: 'FDUM22KXE6F-W', airSystemTag: 'DU-1', ...(where.unit ? { designCriteria: where.unit } : {}) },
  } as unknown as HvacElement;
  const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
  const spec = typicalTerminalSpec('square-4way', 300);
  const box = terminalEnvelope(spec);
  const diffuser = {
    id: 'sd1', type: 'diffuser', rotation: 0, label: 'SD1', supplyZoneRatio: 0.5, roomId: 'room',
    position: { x: supply.lip.x - box.widthMm / 2, y: supply.lip.y - 3000 - box.depthMm / 2 },
    width: box.widthMm, depth: box.depthMm, height: box.heightMm, elevation: 2400, mountType: 'ceiling', properties: { terminal: spec },
  } as unknown as HvacElement;
  const room = {
    id: 'room', name: 'Room', wallIds: [], designCriteria: where.room ?? null,
    vertices: [{ x: -3000, y: -5000 }, { x: 4000, y: -5000 }, { x: 4000, y: 3000 }, { x: -3000, y: 3000 }],
  } as unknown as Room;
  const { ductSettings } = useSmartDrawingStore.getState();
  useSmartDrawingStore.setState({
    hvacElements: [unit, diffuser], rooms: [room],
    ductSettings: { ...ductSettings, designCriteria: null, autoMaxNeckVelocitySupplyMs: where.projectNeckMs },
  } as never);
}

async function neckFaults(): Promise<{ said: number; shownOnceApplied: number }> {
  await withTaskRunner(inlineTaskRunner, async () => {
    runAutoRoute({ services: { gas: false, liquid: false, condensate: false, supplyDuct: true, returnDuct: false }, scope: 'drawing', profile: undefined,
      duct: { shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false } });
    for (;;) {
      const preview = useCondensatePreviewStore.getState();
      if (preview.unified && !preview.running) break;
      if (preview.message && !preview.running) throw new Error(preview.message);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
  const result = useCondensatePreviewStore.getState().unified!;
  expect(result.ducts!.units.map((entry) => entry.status)).toEqual(['designed']);
  const said = result.routeFaults!.filter((fault) => fault.code === 'DU_TERMINAL_VELOCITY').length;
  expect(applyAutoRoutePreview()).toMatch(/applied/i);
  const drawn = useSmartDrawingStore.getState();
  // (The check reads systems sized by constant friction, which keep their rule.)
  expect(drawn.hvacElements.some((element) => readDuctRunSpec(element)?.sizing)).toBe(true);
  const shownOnceApplied = drawingDesignChecks(drawn.hvacElements, {
    walls: drawn.walls, rooms: drawn.rooms, buildingParts: drawn.buildingParts, routeInsideVoid: drawn.buildingSettings.routeInsideVoid,
    pipeRoutingSettings: drawn.pipeRoutingSettings, condensateSettings: drawn.condensateSettings, ductSettings: drawn.ductSettings,
  }).filter((issue) => issue.code === 'DU_TERMINAL_VELOCITY').length;
  return { said, shownOnceApplied };
}

describe("a system's rule is checked by the criteria it was designed by", () => {
  beforeEach(() => {
    discardAutoRoutePreview();
    useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  });

  it("no false alarm: within its unit's own limit, over the project's", { timeout: 120_000 }, async () => {
    const own: DesignCriteria = { room: 'gymnasium', location: 'suspended' };
    expect(NECK_MS).toBeGreaterThan(2);
    expect(NECK_MS).toBeLessThan(designCriteriaLimits(own).neckSupplyMs);
    draw({ projectNeckMs: 2, unit: own });
    expect(await neckFaults()).toEqual({ said: 0, shownOnceApplied: 0 });
  });

  it("none missed: over its room's limit, within the project's, before Apply and after it", { timeout: 120_000 }, async () => {
    const rooms: DesignCriteria = { room: 'teleconference', location: 'suspended' };
    expect(NECK_MS).toBeGreaterThan(designCriteriaLimits(rooms).neckSupplyMs);
    expect(NECK_MS).toBeLessThan(3);
    draw({ projectNeckMs: 3, room: rooms });
    expect(await neckFaults()).toEqual({ said: 1, shownOnceApplied: 1 });
  });
});
