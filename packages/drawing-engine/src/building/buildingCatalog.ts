/**
 * What the building parts are made of, with the figures practice gives them,
 * and the scenarios that set a whole building section in one click.
 *
 * Pitches: the warning level is the usual minimum for the covering (tile and
 * sheet makers allow less for some profiles; the maker decides). Sources:
 * Marley (clay and concrete tiles), NZ Metal Roofing COP / E2/AS1 and the
 * Australian NCC (metal sheet), FAO and fibre-cement makers (sheets).
 * Ceilings: lay-in tiles need about 3 in. (76 mm) above the grid to be lifted
 * in (Armstrong); ducted units want an access opening of at least 450 × 450 at
 * the control box (Daikin, Airwell, Mitsubishi Electric, RSD manuals).
 */
import type {
  BuildingScenarioId,
  CeilingPart,
  CeilingSystem,
  RoofCovering,
  RoofForm,
  RoofPart,
  RoofStructure,
  SlabPart,
} from '../types/building';

export interface RoofCoveringInfo {
  id: RoofCovering;
  label: string;
  short: string;
  /** The pitch a new roof of it gets (degrees). */
  defaultPitchDeg: number;
  /** Below this the covering needs its maker's say-so (degrees). */
  minPitchDeg: number;
  /** Covering + battens + rafters/purlins, square to the slope (mm). */
  depthMm: number;
  structure: RoofStructure;
  overhangMm: number;
  /** Plan and 3D colours. */
  color: string;
  edgeColor: string;
}

export const ROOF_COVERINGS: readonly RoofCoveringInfo[] = [
  {
    id: 'clay-tile', label: 'Clay tile (Calicut / Mangalore)', short: 'Clay tile', defaultPitchDeg: 30, minPitchDeg: 22.5,
    depthMm: 200, structure: 'timber-rafters', overhangMm: 600, color: '#b5532e', edgeColor: '#7c3218',
  },
  {
    id: 'concrete-tile', label: 'Concrete tile', short: 'Concrete tile', defaultPitchDeg: 25, minPitchDeg: 17.5,
    depthMm: 200, structure: 'timber-rafters', overhangMm: 600, color: '#5f6670', edgeColor: '#3b4048',
  },
  {
    id: 'fibre-cement-sheet', label: 'Fibre-cement (asbestos-cement) sheet', short: 'Fibre-cement sheet', defaultPitchDeg: 18, minPitchDeg: 10,
    depthMm: 150, structure: 'steel-purlins', overhangMm: 450, color: '#a9aca8', edgeColor: '#6e716d',
  },
  {
    id: 'metal-sheet', label: 'Metal sheet (zinc-aluminium, colour-coated)', short: 'Metal sheet', defaultPitchDeg: 10, minPitchDeg: 5,
    depthMm: 150, structure: 'steel-purlins', overhangMm: 450, color: '#4f7aa8', edgeColor: '#2f4f73',
  },
];

export function roofCovering(id: RoofCovering): RoofCoveringInfo {
  return ROOF_COVERINGS.find((covering) => covering.id === id) ?? ROOF_COVERINGS[0]!;
}

export const ROOF_STRUCTURE_LABELS: Record<RoofStructure, string> = {
  'timber-rafters': 'Timber rafters and battens',
  'steel-purlins': 'Steel purlins',
  trusses: 'Roof trusses',
};

export const ROOF_FORM_LABELS: Record<RoofForm, string> = {
  flat: 'Flat',
  mono: 'Mono-pitch (lean-to)',
  gable: 'Gable',
  hip: 'Hip',
};

export interface CeilingSystemInfo {
  id: CeilingSystem;
  label: string;
  short: string;
  /** From the face seen in the room to the top of the system (mm). */
  depthMm: number;
  /** Clear space kept above the system for installing and lifting it (mm). */
  clearAboveMm: number;
  /** The grid: [along, across] (mm); strips and boards: [strip width or board width, board length]. */
  moduleMm: readonly [number, number] | null;
  /** Whether units and branch kits need access panels cut in it. */
  needsAccessPanels: boolean;
  /** The face seen from the room. */
  color: string;
  /** Its grid, strip or joint lines. */
  lineColor: string;
}

export const CEILING_SYSTEMS: readonly CeilingSystemInfo[] = [
  {
    id: 'tile-600', label: 'Lay-in tiles 600 × 600 (2 ft)', short: 'Tiles 600', depthMm: 40, clearAboveMm: 75,
    moduleMm: [600, 600], needsAccessPanels: false, color: '#f4f4f1', lineColor: '#9aa3ad',
  },
  {
    id: 'tile-600x1200', label: 'Lay-in tiles 600 × 1200 (2 × 4 ft)', short: 'Tiles 600×1200', depthMm: 40, clearAboveMm: 75,
    moduleMm: [1200, 600], needsAccessPanels: false, color: '#f4f4f1', lineColor: '#9aa3ad',
  },
  {
    id: 'strip', label: 'Strip ceiling (PVC or metal strips)', short: 'Strips', depthMm: 50, clearAboveMm: 100,
    moduleMm: [200, 0], needsAccessPanels: true, color: '#f7f7f5', lineColor: '#b6bcc3',
  },
  {
    id: 'board', label: 'Ceiling board, flush, painted white', short: 'Board', depthMm: 65, clearAboveMm: 50,
    moduleMm: [1200, 2400], needsAccessPanels: true, color: '#fbfbfa', lineColor: '#d5d9de',
  },
  {
    id: 'open', label: 'None (exposed services)', short: 'No ceiling', depthMm: 0, clearAboveMm: 0,
    moduleMm: null, needsAccessPanels: false, color: '#ffffff', lineColor: '#cbd5e1',
  },
];

export function ceilingSystem(id: CeilingSystem): CeilingSystemInfo {
  return CEILING_SYSTEMS.find((system) => system.id === id) ?? CEILING_SYSTEMS[0]!;
}

/** The 3D/plan look of a concrete slab. */
export const SLAB_COLORS = { face: '#c9c8c3', edge: '#8f8e88', beam: '#bdbcb6' } as const;

/** Levels a new building section starts from (mm above the floor). */
export const BUILDING_DEFAULTS = {
  /** The top of the walls, where a roof sits; the slab's soffit sits here too. */
  wallTopMm: 3000,
  ceilingMm: 2700,
  slabThicknessMm: 150,
  beam: { downstandMm: 300, widthMm: 225 },
  /** A roof slab's projection past the walls (tropical sunshade). */
  roofSlabEdgeMm: 600,
  /** The access panel under a ducted unit. */
  unitPanelMm: 600 as const,
  /** Wall thickness the gable ends are drawn with when the drawing does not say. */
  gableWallMm: 200,
} as const;

export interface BuildingScenario {
  id: BuildingScenarioId;
  title: string;
  /** The card's short name. */
  short: string;
  hint: string;
  /** What covers the building. */
  cover: 'slab' | 'roof' | 'slab-and-roof' | 'none';
  roof?: { covering: RoofCovering; form: RoofForm };
  ceiling: CeilingSystem;
}

export const BUILDING_SCENARIOS: readonly BuildingScenario[] = [
  { id: 'slab-tiles', short: 'Slab + tiles', title: 'Concrete slab + tile ceiling', hint: 'Offices: services between 600 × 600 tiles and the slab', cover: 'slab', ceiling: 'tile-600' },
  { id: 'slab-board', short: 'Slab + board', title: 'Concrete slab + board ceiling', hint: 'Flush painted ceiling, access panels under the units', cover: 'slab', ceiling: 'board' },
  { id: 'slab-exposed', short: 'Slab, exposed', title: 'Concrete slab, no ceiling', hint: 'Services exposed under the slab', cover: 'slab', ceiling: 'open' },
  { id: 'clay-roof-board', short: 'Clay roof + board', title: 'Clay tile roof + board ceiling', hint: 'Houses: hip roof at 30°, painted board ceiling', cover: 'roof', roof: { covering: 'clay-tile', form: 'hip' }, ceiling: 'board' },
  { id: 'metal-roof-tiles', short: 'Metal roof + tiles', title: 'Metal sheet roof + tile ceiling', hint: 'Gable metal roof at 10° on purlins, 600 × 600 tiles', cover: 'roof', roof: { covering: 'metal-sheet', form: 'gable' }, ceiling: 'tile-600' },
  { id: 'fibre-roof-strips', short: 'Fibre-cement + strips', title: 'Fibre-cement roof + strip ceiling', hint: 'Asbestos-cement sheet gable at 18°, strip ceiling', cover: 'roof', roof: { covering: 'fibre-cement-sheet', form: 'gable' }, ceiling: 'strip' },
  { id: 'slab-under-roof', short: 'Slab + roof over', title: 'Slab with a roof over it', hint: 'Concrete slab, a clay tile roof above it', cover: 'slab-and-roof', roof: { covering: 'clay-tile', form: 'hip' }, ceiling: 'board' },
  { id: 'custom', short: 'Custom', title: 'Custom', hint: 'Draw slabs, roofs and ceiling zones yourself', cover: 'none', ceiling: 'board' },
];

export function buildingScenario(id: BuildingScenarioId): BuildingScenario {
  return BUILDING_SCENARIOS.find((scenario) => scenario.id === id) ?? BUILDING_SCENARIOS[0]!;
}

/** A new slab's settings (no id, name or outline). */
export function defaultSlab(role: SlabPart['role'] = 'roof'): Omit<SlabPart, 'id' | 'name' | 'source'> {
  return {
    kind: 'slab',
    topMm: BUILDING_DEFAULTS.wallTopMm + BUILDING_DEFAULTS.slabThicknessMm,
    thicknessMm: BUILDING_DEFAULTS.slabThicknessMm,
    beams: null,
    edgeMm: role === 'roof' ? BUILDING_DEFAULTS.roofSlabEdgeMm : 0,
    role,
  };
}

/** A new roof's settings for a covering (no id, name or outline). */
export function defaultRoof(covering: RoofCovering, form: RoofForm, wallPlateMm: number = BUILDING_DEFAULTS.wallTopMm): Omit<RoofPart, 'id' | 'name' | 'source'> {
  const info = roofCovering(covering);
  return {
    kind: 'roof',
    form,
    pitchDeg: form === 'flat' ? 0 : info.defaultPitchDeg,
    directionDeg: 0,
    wallPlateMm,
    overhangMm: info.overhangMm,
    covering,
    structure: info.structure,
    depthMm: info.depthMm,
  };
}

/** A new ceiling's settings for a system (no id, name or outline). */
export function defaultCeiling(system: CeilingSystem, levelMm: number = BUILDING_DEFAULTS.ceilingMm): Omit<CeilingPart, 'id' | 'name' | 'source'> {
  return {
    kind: 'ceiling',
    system,
    levelMm,
    grid: { layout: 'balanced', angleDeg: 0, offset: { x: 0, y: 0 } },
    access: { unitPanel: BUILDING_DEFAULTS.unitPanelMm, branchKits: true },
  };
}
