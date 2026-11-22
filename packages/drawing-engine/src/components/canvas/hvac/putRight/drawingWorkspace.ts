/**
 * Where Put it right's changes go: the drawing itself, or a copy of it. On a copy, Auto route's fixes are tried
 * without anyone seeing the drawing change (the review offers a fix only once it has been tried); the commands made
 * there are kept, in order, and made again on the drawing when the user accepts it, so the drawing becomes what the
 * copy was and the routes laid on the copy fit it.
 *
 * A copy changes as the drawing would: its HVAC elements and building parts through the store's own pure functions
 * (hvacElementsAfterCommand, buildingAfterCommand), its walls' heights merged as a building command sets them.
 */
import type { BuildingCommand } from '../../../../building/buildingCommands';
import {
  buildingAfterCommand,
  hvacElementsAfterCommand,
  useSmartDrawingStore,
  type DrawingState,
  type HvacDrawingSnapshot,
  type HvacElementCommand,
} from '../../../../store';
import type { Wall } from '../../../../types';

/** A command made in a workspace, as it is made again on the drawing. */
export type WorkspaceCommand =
  | { kind: 'hvac'; action: string; command: HvacElementCommand }
  | { kind: 'building'; action: string; command: BuildingCommand };

/** The drawing as a workspace holds it at one moment, and how many commands it had made by then. */
export interface WorkspaceMark {
  drawing: HvacDrawingSnapshot;
  commands: number;
}

export interface DrawingWorkspace {
  /** True: the drawing itself (its commands are the store's, without an undo step of their own). */
  readonly live: boolean;
  /** The store's state with this workspace's drawing: its settings are the drawing's, its elements and building its own. */
  state(): DrawingState;
  /** Its drawing alone (a run on a copy routes it). */
  drawing(): HvacDrawingSnapshot;
  commitHvac(action: string, command: HvacElementCommand): void;
  commitBuilding(action: string, command: BuildingCommand): void;
  /** Where it is now, to come back to (a round that laid no more is taken back). */
  mark(): WorkspaceMark;
  restore(mark: WorkspaceMark): void;
  /** Every command it has made and kept, in order. */
  commands(): WorkspaceCommand[];
}

function storeDrawing(): HvacDrawingSnapshot {
  const state = useSmartDrawingStore.getState();
  return { hvacElements: state.hvacElements, buildingParts: state.buildingParts, walls: state.walls, rooms: state.rooms };
}

/** The drawing itself: commands go to the store without undo steps (the caller makes the one step, or restores). */
export function liveWorkspace(): DrawingWorkspace {
  const log: WorkspaceCommand[] = [];
  return {
    live: true,
    state: () => useSmartDrawingStore.getState(),
    drawing: storeDrawing,
    commitHvac(action, command) {
      useSmartDrawingStore.getState().commitHvacElementCommand(action, command, { skipHistory: true });
      log.push({ kind: 'hvac', action, command });
    },
    commitBuilding(action, command) {
      useSmartDrawingStore.getState().commitBuildingCommand(action, command, { skipHistory: true });
      log.push({ kind: 'building', action, command });
    },
    mark: () => ({ drawing: storeDrawing(), commands: log.length }),
    restore(mark) {
      useSmartDrawingStore.getState().restoreDrawing(mark.drawing);
      log.length = mark.commands;
    },
    commands: () => [...log],
  };
}

/** Walls after a building command's wall updates (heights): each update merged into its wall. */
function wallsAfter(walls: readonly Wall[], updates: BuildingCommand['wallUpdates']): Wall[] {
  if (!updates?.length) return [...walls];
  const byId = new Map(updates.map((entry) => [entry.id, entry.updates]));
  return walls.map((wall) => {
    const changes = byId.get(wall.id);
    return changes ? { ...wall, ...changes, id: wall.id } : wall;
  });
}

/** A copy of `from` (the drawing as it is now, by default): nothing the user sees changes. */
export function copyWorkspace(from: HvacDrawingSnapshot = storeDrawing()): DrawingWorkspace {
  let drawing: HvacDrawingSnapshot = { ...from };
  const log: WorkspaceCommand[] = [];
  const applyHvac = (command: HvacElementCommand) => {
    drawing = { ...drawing, hvacElements: hvacElementsAfterCommand(drawing.hvacElements, command).elements };
  };
  return {
    live: false,
    state: () => ({ ...useSmartDrawingStore.getState(), ...drawing }),
    drawing: () => drawing,
    commitHvac(action, command) {
      applyHvac(command);
      log.push({ kind: 'hvac', action, command });
    },
    commitBuilding(action, command) {
      const after = buildingAfterCommand(drawing.buildingParts, drawing.rooms, command);
      drawing = { ...drawing, buildingParts: after.buildingParts, rooms: after.rooms, walls: wallsAfter(drawing.walls, command.wallUpdates) };
      if (command.hvac && (command.hvac.add?.length || command.hvac.removeIds?.length || command.hvac.updates?.length)) applyHvac(command.hvac);
      log.push({ kind: 'building', action, command });
    },
    mark: () => ({ drawing, commands: log.length }),
    restore(mark) {
      drawing = mark.drawing;
      log.length = mark.commands;
    },
    commands: () => [...log],
  };
}

/** Makes `commands` again on the drawing, without undo steps of their own (Accept makes them one). */
export function replayOnDrawing(commands: readonly WorkspaceCommand[]): void {
  const store = useSmartDrawingStore.getState();
  for (const entry of commands) {
    if (entry.kind === 'hvac') store.commitHvacElementCommand(entry.action, entry.command, { skipHistory: true });
    else store.commitBuildingCommand(entry.action, entry.command, { skipHistory: true });
  }
}
