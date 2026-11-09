/**
 * Building parts read back from a saved drawing (or anything else outside the
 * store): every field checked, clamped to what can be built, defaulted when
 * missing; a part that cannot be made sense of is dropped.
 * Pure.
 */
import type {
  BuildingOutlineSource,
  BuildingPart,
  BuildingRoomRef,
  BuildingScenarioId,
  BuildingSettings,
  CeilingPart,
  CeilingSystem,
  Point2D,
  RoofCovering,
  RoofForm,
  RoofPart,
  RoofStructure,
  SlabPart,
} from '../types';

import { BUILDING_DEFAULTS, BUILDING_SCENARIOS, CEILING_SYSTEMS, ROOF_COVERINGS, defaultCeiling, defaultRoof, defaultSlab } from './buildingCatalog';

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown, fallback: number, min: number, max: number): number => (
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
);
const str = (value: unknown, fallback: string): string => (typeof value === 'string' && value.trim() ? value : fallback);
const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => (
  typeof value === 'string' && (options as readonly string[]).includes(value) ? value as T : fallback
);

function point(value: unknown): Point2D | null {
  if (!isRecord(value)) return null;
  const { x, y } = value;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function source(value: unknown): BuildingOutlineSource | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'building') return { kind: 'building' };
  if (value.kind === 'rooms') {
    if (value.rooms === 'all') return { kind: 'rooms', rooms: 'all' };
    if (!Array.isArray(value.rooms)) return null;
    const rooms = value.rooms.flatMap((entry): BuildingRoomRef[] => {
      if (!isRecord(entry) || typeof entry.id !== 'string') return [];
      const anchor = point(entry.anchor);
      return anchor ? [{ id: entry.id, anchor }] : [];
    });
    return rooms.length ? { kind: 'rooms', rooms } : null;
  }
  if (value.kind === 'drawn' && Array.isArray(value.points)) {
    const points = value.points.map(point).filter((entry): entry is Point2D => entry !== null);
    return points.length >= 3 ? { kind: 'drawn', points } : null;
  }
  return null;
}

const FORMS: readonly RoofForm[] = ['flat', 'mono', 'gable', 'hip'];
const STRUCTURES: readonly RoofStructure[] = ['timber-rafters', 'steel-purlins', 'trusses'];
const COVERINGS = ROOF_COVERINGS.map((covering) => covering.id) as readonly RoofCovering[];
const SYSTEMS = CEILING_SYSTEMS.map((system) => system.id) as readonly CeilingSystem[];

function slab(raw: Raw, base: { id: string; name: string; source: BuildingOutlineSource }): SlabPart {
  const d = defaultSlab(raw.role === 'floor' ? 'floor' : 'roof');
  const beams = isRecord(raw.beams)
    ? { downstandMm: num(raw.beams.downstandMm, BUILDING_DEFAULTS.beam.downstandMm, 50, 1500), widthMm: num(raw.beams.widthMm, BUILDING_DEFAULTS.beam.widthMm, 100, 1000) }
    : null;
  return {
    ...d,
    ...base,
    topMm: num(raw.topMm, d.topMm, 500, 60000),
    thicknessMm: num(raw.thicknessMm, d.thicknessMm, 75, 600),
    beams,
    edgeMm: num(raw.edgeMm, d.edgeMm, 0, 3000),
  };
}

function roof(raw: Raw, base: { id: string; name: string; source: BuildingOutlineSource }): RoofPart {
  const covering = oneOf(raw.covering, COVERINGS, 'clay-tile');
  const form = oneOf(raw.form, FORMS, 'gable');
  const d = defaultRoof(covering, form);
  return {
    ...d,
    ...base,
    pitchDeg: num(raw.pitchDeg, d.pitchDeg, 0, 75),
    directionDeg: num(raw.directionDeg, 0, -3600, 3600),
    wallPlateMm: num(raw.wallPlateMm, d.wallPlateMm, 500, 60000),
    overhangMm: num(raw.overhangMm, d.overhangMm, 0, 3000),
    structure: oneOf(raw.structure, STRUCTURES, d.structure),
    depthMm: num(raw.depthMm, d.depthMm, 25, 1500),
  };
}

function ceiling(raw: Raw, base: { id: string; name: string; source: BuildingOutlineSource }): CeilingPart {
  const system = oneOf(raw.system, SYSTEMS, 'board');
  const d = defaultCeiling(system);
  const grid = isRecord(raw.grid) ? raw.grid : {};
  const access = isRecord(raw.access) ? raw.access : {};
  const unitPanel = access.unitPanel === 450 || access.unitPanel === 600 || access.unitPanel === 'unit' ? access.unitPanel : d.access.unitPanel;
  return {
    ...d,
    ...base,
    levelMm: num(raw.levelMm, d.levelMm, 1500, 60000),
    grid: {
      layout: grid.layout === 'corner' ? 'corner' : 'balanced',
      angleDeg: num(grid.angleDeg, 0, -360, 360),
      offset: point(grid.offset) ?? { x: 0, y: 0 },
    },
    access: { unitPanel, branchKits: typeof access.branchKits === 'boolean' ? access.branchKits : d.access.branchKits },
  };
}

/** One part, or null when it cannot be read. */
export function normalizeBuildingPart(value: unknown): BuildingPart | null {
  if (!isRecord(value)) return null;
  const kind = value.kind;
  if (kind !== 'slab' && kind !== 'roof' && kind !== 'ceiling') return null;
  const outline = source(value.source);
  if (!outline) return null;
  if (kind === 'ceiling' && outline.kind === 'building') return null;
  const base = { id: str(value.id, ''), name: str(value.name, ''), source: outline };
  if (!base.id) return null;
  if (kind === 'slab') return slab(value, base);
  if (kind === 'roof') return roof(value, base);
  return ceiling(value, base);
}

/** A saved list of parts (ids made unique). */
export function normalizeBuildingParts(value: unknown): BuildingPart[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.map(normalizeBuildingPart).filter((part): part is BuildingPart => {
    if (!part || seen.has(part.id)) return false;
    seen.add(part.id);
    return true;
  });
}

export const DEFAULT_BUILDING_SETTINGS: BuildingSettings = { scenarioId: null, routeInsideVoid: true, seatUnitsFirst: true };

export function normalizeBuildingSettings(value: unknown): BuildingSettings {
  if (!isRecord(value)) return { ...DEFAULT_BUILDING_SETTINGS };
  const ids = BUILDING_SCENARIOS.map((scenario) => scenario.id) as readonly BuildingScenarioId[];
  return {
    scenarioId: typeof value.scenarioId === 'string' && (ids as readonly string[]).includes(value.scenarioId) ? value.scenarioId as BuildingScenarioId : null,
    routeInsideVoid: typeof value.routeInsideVoid === 'boolean' ? value.routeInsideVoid : DEFAULT_BUILDING_SETTINGS.routeInsideVoid,
    seatUnitsFirst: typeof value.seatUnitsFirst === 'boolean' ? value.seatUnitsFirst : DEFAULT_BUILDING_SETTINGS.seatUnitsFirst,
  };
}
