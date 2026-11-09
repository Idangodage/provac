/**
 * The building's top: concrete slabs, roofs and the ceilings under them. Each is
 * a part with a plan outline that either follows the drawing (the walls' outer
 * outline, or rooms) or was drawn. All levels are millimetres above the floor.
 */
import type { Point2D } from './index';

export type BuildingPartKind = 'slab' | 'roof' | 'ceiling';

/** A room a part follows: its id, and a point inside it in case room detection renames it. */
export interface BuildingRoomRef {
  id: string;
  anchor: Point2D;
}

/** Where a part's plan outline comes from. */
export type BuildingOutlineSource =
  /** The walls' outer outline (follows the walls). */
  | { kind: 'building' }
  /** These rooms, or every room (follows them). */
  | { kind: 'rooms'; rooms: BuildingRoomRef[] | 'all' }
  /** A drawn polygon (stays where drawn). */
  | { kind: 'drawn'; points: Point2D[] };

export type RoofForm = 'flat' | 'mono' | 'gable' | 'hip';
export type RoofCovering = 'clay-tile' | 'concrete-tile' | 'fibre-cement-sheet' | 'metal-sheet';
export type RoofStructure = 'timber-rafters' | 'steel-purlins' | 'trusses';
export type CeilingSystem = 'tile-600' | 'tile-600x1200' | 'strip' | 'board' | 'open';

interface BuildingPartBase {
  id: string;
  kind: BuildingPartKind;
  name: string;
  source: BuildingOutlineSource;
}

export interface SlabBeams {
  /** How far the beams hang below the slab's soffit (mm). */
  downstandMm: number;
  widthMm: number;
}

export interface SlabPart extends BuildingPartBase {
  kind: 'slab';
  /** Top of the slab (mm above the floor). */
  topMm: number;
  thicknessMm: number;
  /** Downstand beams along the walls under it, or none. */
  beams: SlabBeams | null;
  /** How far the slab projects past its outline (a sunshade or eaves projection; 0 = flush). */
  edgeMm: number;
  /** A roof slab (open to the sky) or the slab of the floor above. */
  role: 'roof' | 'floor';
}

export interface RoofPart extends BuildingPartBase {
  kind: 'roof';
  form: RoofForm;
  pitchDeg: number;
  /** Gable: the ridge's direction; mono-pitch: the direction it slopes down to (degrees from +x on the plan). */
  directionDeg: number;
  /** Where the roof's structure sits on the walls: the underside's level at the outline (mm). */
  wallPlateMm: number;
  overhangMm: number;
  covering: RoofCovering;
  structure: RoofStructure;
  /** Covering + battens + rafters/purlins, square to the slope (mm): no service can use it. */
  depthMm: number;
}

export interface CeilingGrid {
  /** Balanced: equal cut tiles at opposite walls, at least half a tile; corner: whole tiles from the outline's corner. */
  layout: 'balanced' | 'corner';
  angleDeg: number;
  /** Moves the grid's origin from where the layout puts it (mm). */
  offset: Point2D;
}

export interface CeilingAccess {
  /** The access panel under each ducted unit: a square of this size, or the unit's own size. */
  unitPanel: 450 | 600 | 'unit';
  /** A 450 × 450 panel under each refrigerant branch kit. */
  branchKits: boolean;
}

export interface CeilingPart extends BuildingPartBase {
  kind: 'ceiling';
  system: CeilingSystem;
  /** The ceiling's face, seen from the room (mm above the floor). */
  levelMm: number;
  grid: CeilingGrid;
  access: CeilingAccess;
}

export type BuildingPart = SlabPart | RoofPart | CeilingPart;

export type BuildingScenarioId =
  | 'slab-tiles'
  | 'slab-board'
  | 'slab-exposed'
  | 'clay-roof-board'
  | 'metal-roof-tiles'
  | 'fibre-roof-strips'
  | 'slab-under-roof'
  | 'custom';

/** The drawing's building choices: the scenario last applied (null: none yet), and how Auto route reads the building. */
export interface BuildingSettings {
  scenarioId: BuildingScenarioId | null;
  /** Auto route keeps every service inside the ceiling void (between the ceiling and the slab or roof). */
  routeInsideVoid: boolean;
  /** Auto route first seats the units and terminals in the ceiling (those off it). */
  seatUnitsFirst: boolean;
}
