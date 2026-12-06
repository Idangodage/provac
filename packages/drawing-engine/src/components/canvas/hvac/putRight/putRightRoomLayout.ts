/**
 * Coordinated Full-Room MEP Re-Layout for Put It Right & One-Click Room Optimization.
 *
 * When local single-terminal nudges (`moveTerminalsForDucts`) and local ±3 m unit
 * shifts (`moveUnitsForServices`) cannot lay a room's ductwork — e.g. a horizontal
 * ceiling-concealed unit sitting in the middle of a 24 m hall with supply and
 * return terminals scattered across both halves — this step synthesizes a complete,
 * technically proper room layout (`roomLayoutPlanner.ts`):
 *  - Relocates and orients unlocked indoor unit(s) into dedicated service zones
 *    (respecting locked units, rooftop units, and hand-drawn pipes/drains);
 *  - Re-necks / adds missing catalogue terminals if neck velocity limits require it;
 *  - Arranges all unlocked supply diffusers and return grilles into segregated,
 *    trunk-street-cleared 300 mm ceiling grids scored by ASHRAE ADPI;
 *  - Verifies top candidates via `ductTrial` before committing to the workspace,
 *    and clears obsolete replaceable auto-generated runs so the next full route
 *    pass lays clean ducts, refrigerant, and condensate together.
 */
import type { DrawingState } from '../../../../store';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement, Point2D } from '../../../../types';
import { generateId } from '../../../../utils/geometry';
import { replaceableGeneratedRefrigerantIds } from '../autoRouteNetwork';
import { replaceableCondensatePipeIds } from '../condensate/condensateEnvironment';
import { isPackagedUnit } from '../duct/airSystemUnits';
import { airSystemTags, servingUnits } from '../duct/ductAirSystems';
import { AUTO_DUCT_ID_PREFIX, removalTree } from '../duct/ductAutoLayout';
import { readDuctTerminalSpec } from '../duct/ductTerminals';
import { isDuctElement, readDuctRunSpec } from '../duct/ductTypes';
import {
  partitionMultiUnitRooms,
  planUnitRoomLayouts,
  type UnitRoomLayoutCandidate,
} from '../duct/roomLayoutPlanner';
import { centreOf } from '../duct/terminalPlacement';
import { getAutoRouteOwnership } from '../pipeEditRetention';
import type { AutoRouteServices, UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { unitRuns } from '../unitOrientation';

import { liveWorkspace, type DrawingWorkspace } from './drawingWorkspace';
import { changesLocked, isLockedElement } from './locks';
import type { PutRightChange, PutRightPlace } from './putRightFixes';
import type { DuctTrial } from './putRightMoves';

const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'] as const;
const directionWords = (dx: number, dy: number): string =>
  COMPASS[Math.round((((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360) / 45) % 8]!;

const placeOf = (element: HvacElement): PutRightPlace => ({
  id: element.id,
  x: element.position.x,
  y: element.position.y,
  width: element.width,
  depth: element.depth,
  rotation: element.rotation ?? 0,
});

/**
 * Returns the IDs of auto-generated, unlocked, non-retained pipe and duct elements
 * that an active routing pass for `services` is allowed to replace cleanly.
 * Hand-drawn, locked, or out-of-scope runs are never included.
 */
export function replaceableServiceRunIds(
  state: Pick<DrawingState, 'hvacElements' | 'condensateSettings' | 'pipeRoutingSettings' | 'walls' | 'rooms'>,
  services: AutoRouteServices,
  options: { includeAutoDucts?: boolean } = {},
): Set<string> {
  const ids = new Set<string>();
  if (services.condensate) {
    for (const id of replaceableCondensatePipeIds(state.hvacElements, state.condensateSettings)) {
      ids.add(id);
    }
  }
  if (services.gas && services.liquid) {
    for (const id of replaceableGeneratedRefrigerantIds([...state.hvacElements], {
      rebuildExisting: true,
    })) {
      ids.add(id);
    }
  }
  if (options.includeAutoDucts && (services.supplyDuct || services.returnDuct)) {
    for (const el of state.hvacElements) {
      if (isDuctElement(el) && el.id.startsWith(AUTO_DUCT_ID_PREFIX) && !readDuctRunSpec(el)?.locked && !isLockedElement(el)) {
        ids.add(el.id);
      }
    }
  }
  return ids;
}

/**
 * When a unit relocates or turns and had replaceable auto-generated pipes/ducts,
 * collects the full replaceable network/run IDs that must be cleared so no
 * orphaned branch kits or floating pipe stubs remain at its old position.
 */
export function staleReplaceableIdsForMovedUnits(
  scene: readonly HvacElement[],
  movedUnitIds: ReadonlySet<string>,
  replaceable: ReadonlySet<string>,
): string[] {
  if (!movedUnitIds.size || !replaceable.size) return [];
  const remove = new Set<string>();
  const touchedNetworkIds = new Set<string>();

  for (const unitId of movedUnitIds) {
    for (const run of unitRuns(scene, unitId)) {
      if (!replaceable.has(run.id)) continue;
      remove.add(run.id);
      const owner = getAutoRouteOwnership(run);
      if (owner?.networkId) touchedNetworkIds.add(owner.networkId);
      if (isDuctElement(run)) {
        for (const id of removalTree(run.id, scene)) {
          if (replaceable.has(id)) remove.add(id);
        }
      }
    }
  }

  // Remove complete replaceable refrigerant networks and replaceable condensate trees so rerouting starts from clean ports.
  if (touchedNetworkIds.size > 0) {
    for (const el of scene) {
      const owner = getAutoRouteOwnership(el);
      if (owner && touchedNetworkIds.has(owner.networkId) && replaceable.has(el.id)) {
        remove.add(el.id);
      }
    }
  }
  // Condensate mains merge branches from multiple units; if any moved unit had a replaceable drain, clear replaceable drains.
  const movedHadDrain = [...remove].some((id) => scene.find((el) => el.id === id)?.type === 'condensate-pipe');
  if (movedHadDrain) {
    for (const el of scene) {
      if (el.type === 'condensate-pipe' && replaceable.has(el.id)) remove.add(el.id);
    }
  }

  return [...remove];
}

/** Applies a candidate layout to `scene` (for fast `ductTrial` evaluation). */
function sceneWithCandidate(
  scene: readonly HvacElement[],
  candidate: UnitRoomLayoutCandidate,
  staleRemoveIds: ReadonlySet<string>,
): HvacElement[] {
  const updatesById = new Map<string, HvacElement>(candidate.terminalUpdates.map((u) => [u.id, u]));
  const next = scene
    .filter((el) => !staleRemoveIds.has(el.id))
    .map((el) => {
      if (el.id === candidate.unitId) return candidate.unitPose;
      const updated = updatesById.get(el.id);
      return updated ?? el;
    });
  return [...next, ...candidate.addedTerminals];
}

/** Builds human-readable `PutRightChange` records for an accepted room layout candidate. */
function buildCandidateChanges(
  beforeById: ReadonlyMap<string, HvacElement>,
  unitLabel: string,
  candidate: UnitRoomLayoutCandidate,
): PutRightChange[] {
  const out: PutRightChange[] = [];
  const origUnit = beforeById.get(candidate.unitId);

  if (origUnit && (candidate.unitMoved || candidate.unitTurnedDeg !== 0)) {
    const dx = candidate.unitPose.position.x - origUnit.position.x;
    const dy = candidate.unitPose.position.y - origUnit.position.y;
    const distMm = Math.round(Math.hypot(dx, dy) / 10) * 10;
    const moveDesc = [
      distMm >= 10 ? `${distMm.toLocaleString('en-GB')} mm ${directionWords(dx, dy)}` : null,
      candidate.unitTurnedDeg ? `turned ${candidate.unitTurnedDeg}°` : null,
    ]
      .filter(Boolean)
      .join(' and ');
    out.push({
      key: `room-move-unit:${candidate.unitId}:${Math.round(dx)},${Math.round(dy)},${candidate.unitTurnedDeg}`,
      kind: 'move-unit',
      elementIds: [candidate.unitId],
      unitIds: [candidate.unitId],
      tag: distMm >= 10 ? 'moved' : `turned ${candidate.unitTurnedDeg}°`,
      before: [placeOf(origUnit)],
      title: distMm >= 10
        ? `Moved ${unitLabel} ${moveDesc} into a dedicated service zone`
        : `Turned ${unitLabel} ${candidate.unitTurnedDeg}° (${Math.round(candidate.unitPose.rotation ?? 0)}°)`,
      why: `${unitLabel}'s supply and return collars needed clear forward zones to lay balanced, clash-free ductwork.`,
    });
  }

  const movedUpdates = candidate.terminalUpdates.filter((updated) => {
    const was = beforeById.get(updated.id);
    return was && Math.hypot(centreOf(was).x - centreOf(updated).x, centreOf(was).y - centreOf(updated).y) > 5;
  });
  const resizedUpdates = candidate.terminalUpdates.filter((updated) => {
    const was = beforeById.get(updated.id);
    return was && readDuctTerminalSpec(was)?.neckDiameterMm !== readDuctTerminalSpec(updated)?.neckDiameterMm;
  });

  if (candidate.addedTerminals.length > 0 || resizedUpdates.length > 0) {
    for (const service of ['supply', 'return'] as const) {
      const addedSvc = candidate.addedTerminals.filter((t) => readDuctTerminalSpec(t)?.service === service);
      const resizedSvc = resizedUpdates.filter((t) => readDuctTerminalSpec(t)?.service === service);
      if (!addedSvc.length && !resizedSvc.length) continue;
      const movedSvc = movedUpdates.filter((t) => readDuctTerminalSpec(t)?.service === service);
      const totalSvc = candidate.terminalUpdates.filter((t) => readDuctTerminalSpec(t)?.service === service).length + addedSvc.length;
      const neckMm = (service === 'supply' ? candidate.supplyNeckMm : candidate.returnNeckMm) ?? 250;
      const noun = service === 'supply' ? 'diffuser' : 'return grille';
      out.push({
        key: `room-terminals:${candidate.unitId}:${service}`,
        kind: 'add-terminals',
        elementIds: [...addedSvc.map((t) => t.id), ...movedSvc.map((t) => t.id), ...resizedSvc.map((t) => t.id)],
        addedIds: addedSvc.map((t) => t.id),
        unitIds: [candidate.unitId],
        ...(movedSvc.length ? { before: movedSvc.map((t) => placeOf(beforeById.get(t.id)!)) } : {}),
        title: addedSvc.length
          ? `Added ${addedSvc.length} ${noun}${addedSvc.length === 1 ? '' : 's'} for ${unitLabel}: ${totalSvc} × Ø${neckMm} in rows${movedSvc.length ? `, ${movedSvc.length} there moved` : ''}`
          : `Made ${unitLabel}'s ${noun}s Ø${neckMm}${movedSvc.length ? `, ${movedSvc.length} there moved` : ''}`,
        why: `Sized within neck velocity limits and arranged in balanced ceiling rows for ${unitLabel}.`,
      });
    }
  }

  // Emit `relay-terminals` for services whose terminals were arranged into balanced rows without adding/resizing:
  const coveredByAdd = new Set(
    out.filter((c) => c.kind === 'add-terminals').flatMap((c) => c.elementIds),
  );
  const pureMoved = movedUpdates.filter((t) => !coveredByAdd.has(t.id));
  if (pureMoved.length > 0) {
    const supplyCount = pureMoved.filter((t) => readDuctTerminalSpec(t)?.service === 'supply').length;
    const returnCount = pureMoved.filter((t) => readDuctTerminalSpec(t)?.service === 'return').length;
    const parts = [
      supplyCount ? `${supplyCount} diffuser${supplyCount === 1 ? '' : 's'}` : null,
      returnCount ? `${returnCount} return grille${returnCount === 1 ? '' : 's'}` : null,
    ].filter(Boolean);
    out.push({
      key: `room-relay:${candidate.unitId}`,
      kind: 'relay-terminals',
      elementIds: pureMoved.map((t) => t.id),
      unitIds: [candidate.unitId],
      tag: 'moved',
      before: pureMoved.map((t) => placeOf(beforeById.get(t.id)!)),
      title: `Laid ${unitLabel}'s ${parts.join(' and ')} out in balanced ceiling rows`,
      why: `Separated supply and return zones with a clear central trunk street so ${unitLabel}'s ducts route cleanly without short-circuiting.`,
    });
  }

  return out;
}

/**
 * Put It Right step: proposes and worker-verifies coordinated full-room MEP
 * layouts for ducted units that local terminal/unit nudges could not route.
 */
export async function relayoutRoomsForDucts(
  best: UnifiedAutoRouteResult,
  tried: Set<string>,
  context: {
    say: (stage: string) => void;
    ductTrial: DuctTrial;
    deadline: number;
    workspace?: DrawingWorkspace;
    allowMoveUnit?: boolean;
    allowAddTerminals?: boolean;
  },
): Promise<PutRightChange[] | 'stop'> {
  const ws = context.workspace ?? liveWorkspace();
  const allowMoveUnit = context.allowMoveUnit ?? true;
  const allowAddTerminals = context.allowAddTerminals ?? true;

  const failedUnits = (best.ducts?.units ?? []).filter((u) => u.status !== 'designed');
  if (!failedUnits.length) return [];

  const initialState = ws.state();
  const replaceable = replaceableServiceRunIds(initialState, best.services, { includeAutoDucts: true });
  const multiRoomPlans = partitionMultiUnitRooms(
    initialState.hvacElements,
    initialState.rooms,
    new Set(failedUnits.map((u) => u.unitId)),
  );
  const multiPlanForUnit = (unitId: string) => {
    for (const plan of multiRoomPlans.values()) {
      if (plan.unitIds.includes(unitId)) return plan;
    }
    return null;
  };

  const changes: PutRightChange[] = [];
  let proposedDucts = [...(best.ducts?.elementsToAdd ?? [])];

  for (const unitResult of failedUnits) {
    if (Date.now() > context.deadline) break;
    const modeKey = `room-relayout:${unitResult.unitId}:${allowMoveUnit ? 'move' : 'fixed'}:${allowAddTerminals ? 'add' : 'keep'}`;
    if (tried.has(modeKey)) continue;
    tried.add(modeKey);

    const state = ws.state();
    const unit = state.hvacElements.find((el) => el.id === unitResult.unitId);
    if (!unit) continue;

    const existingRuns = unitRuns(state.hvacElements, unit.id);
    const hasProtectedRuns = existingRuns.some((run) => !replaceable.has(run.id));
    const canRelocateUnit = allowMoveUnit && !isLockedElement(unit) && !isPackagedUnit(unit) && !hasProtectedRuns;

    const mPlan = multiPlanForUnit(unit.id);
    const assignedIds = mPlan?.terminalsByUnit.get(unit.id) ?? unitResult.terminalIds ?? [];
    const stripClip = mPlan?.stripsByUnit.get(unit.id) ?? null;

    const candidates = planUnitRoomLayouts(
      state.hvacElements,
      state.rooms,
      state.walls,
      unit.id,
      state.ductSettings,
      {
        canRelocateUnit,
        allowAddAndReneck: allowAddTerminals,
        assignedTerminalIds: assignedIds,
        stripClip,
        maxCandidates: 4,
        newId: generateId,
      },
    );
    if (!candidates.length) continue;

    const unitLabel = unitResult.tag ?? unitResult.unitLabel;
    let bestChoice: { candidate: UnitRoomLayoutCandidate; warnings: number; staleIds: string[] } | null = null;

    for (const [idx, candidate] of candidates.entries()) {
      if (Date.now() > context.deadline) break;
      const movedSet = candidate.unitMoved || candidate.unitTurnedDeg !== 0 ? new Set([unit.id]) : new Set<string>();
      const staleIds = staleReplaceableIdsForMovedUnits(state.hvacElements, movedSet, replaceable);
      const trialScene = [...sceneWithCandidate(state.hvacElements, candidate, new Set(staleIds)), ...proposedDucts];
      const trialTerminalIds = [
        ...assignedIds.filter((id) => {
          const el = state.hvacElements.find((e) => e.id === id);
          return el && isLockedElement(el);
        }),
        ...candidate.terminalUpdates.map((t) => t.id),
        ...candidate.addedTerminals.map((t) => t.id),
      ];

      const trialResult = await context.ductTrial(
        trialScene,
        unit.id,
        trialTerminalIds,
        `testing room layout ${idx + 1} of ${candidates.length} for ${unitLabel}`,
      );
      if (trialResult === 'stop') return 'stop';
      if (trialResult?.status !== 'designed') continue;

      const warnings = (trialResult.diagnostics ?? []).filter((d) => d.severity === 'warning' || d.severity === 'error').length;
      if (!bestChoice || warnings < bestChoice.warnings) {
        bestChoice = { candidate, warnings, staleIds };
      }
      // Zero-warning layout verified: accept immediately without spending extra worker time!
      if (warnings === 0) break;
    }

    if (!bestChoice) continue;

    const { candidate, staleIds } = bestChoice;
    const beforeById = new Map(state.hvacElements.map((el) => [el.id, el]));
    const updates: Array<{ id: string; updates: Partial<HvacElement> }> = [];

    if (candidate.unitMoved || candidate.unitTurnedDeg !== 0) {
      updates.push({
        id: unit.id,
        updates: {
          position: candidate.unitPose.position,
          rotation: candidate.unitPose.rotation,
          properties: candidate.unitPose.properties,
        },
      });
    }
    for (const updated of candidate.terminalUpdates) {
      updates.push({
        id: updated.id,
        updates: {
          modelLabel: updated.modelLabel,
          subtype: updated.subtype,
          position: updated.position,
          width: updated.width,
          depth: updated.depth,
          height: updated.height,
          properties: updated.properties,
        },
      });
    }

    const command = {
      ...(candidate.addedTerminals.length ? { add: candidate.addedTerminals } : {}),
      ...(updates.length ? { updates } : {}),
      ...(staleIds.length ? { removeIds: staleIds } : {}),
    };
    if (changesLocked(state.hvacElements, command)) continue;

    context.say(`Arranging ${unitLabel} and its room terminals into a balanced layout`);
    ws.commitHvac('Optimize room layout', command);
    // Keep newly laid unit body out of collisions for subsequent units in the same multi-unit hall
    proposedDucts = proposedDucts.filter((d) => !staleIds.includes(d.id));
    changes.push(...buildCandidateChanges(beforeById, unitLabel, candidate));
  }

  return changes;
}

/**
 * Direct one-click room layout action (used by `AutoRouteResultPanel` and
 * `AirSystemCard`): arranges the room's unit(s) and unlocked supply/return
 * terminals into a balanced MEP ceiling layout as ONE undo step, clearing any
 * replaceable auto-generated runs that belonged to moved units/terminals.
 */
export function applyOptimalRoomLayout(
  unitId: string,
  options: { includeRoomMates?: boolean } = {},
): { ok: true; summary: string } | { ok: false; reason: string } {
  const state = useSmartDrawingStore.getState();
  const targetUnit = state.hvacElements.find((el) => el.id === unitId);
  if (!targetUnit) return { ok: false, reason: 'Unit not found on the drawing.' };

  // Optionally include other unlocked ducted units in the same room so multi-unit halls balance together
  const targetIds = new Set<string>([unitId]);
  if (options.includeRoomMates) {
    const unitCentre = centreOf(targetUnit);
    const room = state.rooms.find(
      (r) => r.vertices.length >= 3 && unitCentre.x >= Math.min(...r.vertices.map((v) => v.x)) && unitCentre.x <= Math.max(...r.vertices.map((v) => v.x))
        && unitCentre.y >= Math.min(...r.vertices.map((v) => v.y)) && unitCentre.y <= Math.max(...r.vertices.map((v) => v.y)),
    );
    if (room) {
      for (const el of state.hvacElements) {
        if (el.type === 'ducted-ac' && !isLockedElement(el)) {
          const c = centreOf(el);
          if (
            c.x >= Math.min(...room.vertices.map((v) => v.x)) &&
            c.x <= Math.max(...room.vertices.map((v) => v.x)) &&
            c.y >= Math.min(...room.vertices.map((v) => v.y)) &&
            c.y <= Math.max(...room.vertices.map((v) => v.y))
          ) {
            targetIds.add(el.id);
          }
        }
      }
    }
  }

  const allServices: AutoRouteServices = {
    gas: true,
    liquid: true,
    condensate: true,
    supplyDuct: true,
    returnDuct: true,
  };
  const replaceable = replaceableServiceRunIds(state, allServices, { includeAutoDucts: true });
  const multiPlans = partitionMultiUnitRooms(state.hvacElements, state.rooms, targetIds);
  const multiPlanForUnit = (id: string) => {
    for (const plan of multiPlans.values()) {
      if (plan.unitIds.includes(id)) return plan;
    }
    return null;
  };

  // Also clear auto-generated ducts serving any target unit whose terminals are rearranged
  const servedBy = servingUnits(state.hvacElements);
  const updates: Array<{ id: string; updates: Partial<HvacElement> }> = [];
  const adds: HvacElement[] = [];
  const removeSet = new Set<string>();
  const tags = airSystemTags(state.hvacElements);
  const arrangedLabels: string[] = [];

  for (const id of targetIds) {
    const unit = state.hvacElements.find((el) => el.id === id);
    if (!unit) continue;
    const runs = unitRuns(state.hvacElements, id);
    const hasProtectedRuns = runs.some((r) => !replaceable.has(r.id));
    const canRelocateUnit = !isLockedElement(unit) && !isPackagedUnit(unit) && !hasProtectedRuns;
    const mPlan = multiPlanForUnit(id);

    const candidates = planUnitRoomLayouts(
      state.hvacElements,
      state.rooms,
      state.walls,
      id,
      state.ductSettings,
      {
        canRelocateUnit,
        allowAddAndReneck: true,
        ...(mPlan?.terminalsByUnit.get(id) ? { assignedTerminalIds: mPlan.terminalsByUnit.get(id)! } : {}),
        stripClip: mPlan?.stripsByUnit.get(id) ?? null,
        maxCandidates: 1,
        newId: generateId,
      },
    );
    const best = candidates[0];
    if (!best) continue;

    // If existing hand-drawn ducts serve unlocked terminals of this unit, block unless those ducts are replaceable auto-ducts
    const unitAutoDuctRuns = runs.filter((r) => isDuctElement(r));
    if (unitAutoDuctRuns.some((r) => !replaceable.has(r.id))) continue;
    for (const r of unitAutoDuctRuns) {
      for (const treeId of removalTree(r.id, state.hvacElements)) {
        if (replaceable.has(treeId)) removeSet.add(treeId);
      }
    }
    void servedBy;

    if (best.unitMoved || best.unitTurnedDeg !== 0) {
      updates.push({
        id: unit.id,
        updates: {
          position: best.unitPose.position,
          rotation: best.unitPose.rotation,
          properties: best.unitPose.properties,
        },
      });
      for (const staleId of staleReplaceableIdsForMovedUnits(state.hvacElements, new Set([unit.id]), replaceable)) {
        removeSet.add(staleId);
      }
    }

    for (const updated of best.terminalUpdates) {
      updates.push({
        id: updated.id,
        updates: {
          modelLabel: updated.modelLabel,
          subtype: updated.subtype,
          position: updated.position,
          width: updated.width,
          depth: updated.depth,
          height: updated.height,
          properties: updated.properties,
        },
      });
    }
    adds.push(...best.addedTerminals);
    arrangedLabels.push(tags.get(id) ?? unit.label ?? unit.modelLabel ?? 'unit');
  }

  if (!updates.length && !adds.length) {
    return {
      ok: false,
      reason: 'Could not arrange the room layout: check that the unit sits inside a room and its elements are not locked or piped by hand.',
    };
  }

  const command = {
    ...(adds.length ? { add: adds } : {}),
    ...(updates.length ? { updates } : {}),
    ...(removeSet.size ? { removeIds: [...removeSet] } : {}),
  };
  if (changesLocked(state.hvacElements, command)) {
    return { ok: false, reason: 'Locked elements prevent changing this room layout.' };
  }

  state.commitHvacElementCommand('Optimize room layout', command);
  return {
    ok: true,
    summary: `Arranged ${arrangedLabels.join(', ')} and room terminals into a balanced supply/return ceiling layout.`,
  };
}
