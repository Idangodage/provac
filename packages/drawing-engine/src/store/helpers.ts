/**
 * Store Helper Functions
 *
 * Shared utility functions used by store actions.
 * Extracted for better organization and testability.
 */

import type {
    BuildingPart,
    DetectedElement,
    Dimension2D,
    Annotation2D,
    Sketch2D,
    ElevationView,
    HvacElement,
    SectionLine,
    SymbolInstance2D,
    HistoryEntry,
    Room,
    Wall,
} from '../types';
import { generateId } from '../utils/geometry';

type HistorySnapshotSourceRefs = {
    detectedElements: DetectedElement[];
    dimensions: Dimension2D[];
    annotations: Annotation2D[];
    sketches: Sketch2D[];
    symbols: SymbolInstance2D[];
    walls: Wall[];
    rooms: Room[];
    sectionLines: SectionLine[];
    elevationViews: ElevationView[];
    hvacElements: HvacElement[];
    buildingParts: BuildingPart[];
};

// Only the newest snapshot needs source references for structural sharing.
// Retaining refs for every history entry kept the original live object graphs
// alive alongside their deep-cloned snapshots, nearly doubling history memory.
let latestHistorySnapshot: HistoryEntry['snapshot'] | null = null;
let latestHistorySourceRefs: HistorySnapshotSourceRefs | null = null;

function rememberSnapshotSources(
    snapshot: HistoryEntry['snapshot'],
    sourceRefs: HistorySnapshotSourceRefs,
): void {
    latestHistorySnapshot = snapshot;
    latestHistorySourceRefs = sourceRefs;
}

// =============================================================================
// Deep Clone
// =============================================================================

export function deepClone<T>(value: T): T {
    if (typeof globalThis.structuredClone === 'function') {
        return globalThis.structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value)) as T;
}

// =============================================================================
// History Helpers
// =============================================================================

export function createEmptyHistorySnapshot(): HistoryEntry['snapshot'] {
    const snapshot = {
        detectedElements: [],
        dimensions: [],
        annotations: [],
        sketches: [],
        symbols: [],
        walls: [],
        rooms: [],
        sectionLines: [],
        elevationViews: [],
        activeElevationViewId: null,
        hvacElements: [],
        buildingParts: [],
    };
    rememberSnapshotSources(snapshot, {
        detectedElements: snapshot.detectedElements,
        dimensions: snapshot.dimensions,
        annotations: snapshot.annotations,
        sketches: snapshot.sketches,
        symbols: snapshot.symbols,
        walls: snapshot.walls,
        rooms: snapshot.rooms,
        sectionLines: snapshot.sectionLines,
        elevationViews: snapshot.elevationViews,
        hvacElements: snapshot.hvacElements,
        buildingParts: snapshot.buildingParts,
    });
    return snapshot;
}

/**
 * The selection an undo or redo keeps: the ids still in the drawing it
 * restores (what the step removed drops out), so a panel or inspector on a
 * selected element stays open across Ctrl+Z.
 */
export function selectionInSnapshot(snapshot: HistoryEntry['snapshot'], ids: readonly string[]): string[] {
    if (ids.length === 0) return [];
    const present = new Set<string>();
    const lists: ReadonlyArray<ReadonlyArray<{ id: string }> | undefined> = [
        snapshot.hvacElements, snapshot.walls, snapshot.rooms, snapshot.detectedElements, snapshot.dimensions,
        snapshot.annotations, snapshot.sketches, snapshot.symbols, snapshot.sectionLines, snapshot.buildingParts,
    ];
    for (const list of lists) for (const item of list ?? []) present.add(item.id);
    return ids.filter((id) => present.has(id));
}

export function createHistoryEntry(action: string, snapshot: HistoryEntry['snapshot']): HistoryEntry {
    return {
        id: generateId(),
        timestamp: Date.now(),
        action,
        snapshot,
    };
}

export function createHistorySnapshot(state: {
    detectedElements: DetectedElement[];
    dimensions: Dimension2D[];
    annotations: Annotation2D[];
    sketches: Sketch2D[];
    symbols: SymbolInstance2D[];
    walls: Wall[];
    rooms: Room[];
    sectionLines: SectionLine[];
    elevationViews: ElevationView[];
    activeElevationViewId: string | null;
    hvacElements: HvacElement[];
    buildingParts?: BuildingPart[];
}, previousSnapshot?: HistoryEntry['snapshot']): HistoryEntry['snapshot'] {
    const buildingParts = state.buildingParts ?? [];
    const previousRefs = previousSnapshot === latestHistorySnapshot
        ? latestHistorySourceRefs ?? undefined
        : undefined;
    const snapshot = {
        detectedElements:
            previousSnapshot && previousRefs?.detectedElements === state.detectedElements
                ? previousSnapshot.detectedElements
                : deepClone(state.detectedElements),
        dimensions:
            previousSnapshot && previousRefs?.dimensions === state.dimensions
                ? previousSnapshot.dimensions
                : deepClone(state.dimensions),
        annotations:
            previousSnapshot && previousRefs?.annotations === state.annotations
                ? previousSnapshot.annotations
                : deepClone(state.annotations),
        sketches:
            previousSnapshot && previousRefs?.sketches === state.sketches
                ? previousSnapshot.sketches
                : deepClone(state.sketches),
        symbols:
            previousSnapshot && previousRefs?.symbols === state.symbols
                ? previousSnapshot.symbols
                : deepClone(state.symbols),
        walls:
            previousSnapshot && previousRefs?.walls === state.walls
                ? previousSnapshot.walls
                : deepClone(state.walls),
        rooms:
            previousSnapshot && previousRefs?.rooms === state.rooms
                ? previousSnapshot.rooms
                : deepClone(state.rooms),
        sectionLines:
            previousSnapshot && previousRefs?.sectionLines === state.sectionLines
                ? previousSnapshot.sectionLines
                : deepClone(state.sectionLines),
        elevationViews:
            previousSnapshot && previousRefs?.elevationViews === state.elevationViews
                ? previousSnapshot.elevationViews
                : deepClone(state.elevationViews),
        activeElevationViewId: state.activeElevationViewId,
        hvacElements:
            previousSnapshot && previousRefs?.hvacElements === state.hvacElements
                ? previousSnapshot.hvacElements
                : deepClone(state.hvacElements),
        buildingParts:
            previousSnapshot?.buildingParts && previousRefs?.buildingParts === buildingParts
                ? previousSnapshot.buildingParts
                : deepClone(buildingParts),
    };
    rememberSnapshotSources(snapshot, {
        detectedElements: state.detectedElements,
        dimensions: state.dimensions,
        annotations: state.annotations,
        sketches: state.sketches,
        symbols: state.symbols,
        walls: state.walls,
        rooms: state.rooms,
        sectionLines: state.sectionLines,
        elevationViews: state.elevationViews,
        hvacElements: state.hvacElements,
        buildingParts,
    });
    return snapshot;
}
