/**
 * What a packaged or rooftop unit stands on, as built on site: its construction (all concrete, all steel, or both) and
 * the isolators between it and the unit.
 *
 *  - A side-discharge unit on a roof: concrete plinths and a galvanised steel frame (the default); concrete plinths
 *    alone (reinforced strips under its base rails, the roofing turned up their sides); a galvanised steel frame on
 *    steel posts, their base plates anchored to the slab and each post flashed; or a full roof curb with a horizontal-
 *    to-down adapter. Raised on a frame, its base is clear of the roof by its width so the roof under it can be
 *    maintained (AHRI Guideline B, table 1; the authority having jurisdiction may accept less, so the height can be
 *    changed). The frame's rails run along the face its collars are on, 300 mm past the casing at each end, so nothing
 *    stands in front of the discharge (Greenheck, equipment rails).
 *  - A down-flow rooftop unit: the maker's galvanised roof curb (the default; Trane RT-PRC121H figure 40), a cast
 *    concrete kerb on the curb's outline, or the maker's curb on a concrete upstand; its supply and return drop inside.
 *  - On the ground: a level concrete pad 150 mm beyond the casing (Carrier, slab mounting), or a steel skid on
 *    concrete footings.
 *
 * The isolators (VISCMA types; the master specifications' schedules, e.g. University of Houston 23 05 48): ribbed
 * neoprene pads, neoprene mounts, open springs, restrained springs (held against wind: the roof's default), and for a
 * unit on a curb the curb's neoprene strip (the default) or a spring isolation curb rail. Each point isolator carries
 * its share of the unit's weight and is rated for it with a margin.
 *
 * Local frame as the unit's (packagedUnitModel.ts): origin at the casing's footprint centre, x along its width, y along
 * its depth (+y its front), z up from its base; the support is below it, down to the roof's (or the ground's) top at
 * z = -heightMm. The parts are boxes, so the plan symbol, the clash solids and the bill of materials read one list;
 * the isolators and base plates are listed apart, so the 3D body draws each as built (supportDetails.ts).
 *
 * PURE.
 */
import type { PackagedConfiguration, PackagedOpening } from '../../../../data/packagedUnitSpecifications';
import type { Point2D } from '../../../../types';

export type PackagedSupportKind =
  | 'maker-curb' | 'concrete-kerb' | 'curb-upstand'
  | 'plinths-frame' | 'concrete-plinths' | 'steel-frame' | 'curb-adapter'
  | 'pad' | 'skid-footings';
export type PackagedStandKind = 'roof' | 'ground';
/** What a support is built of: the choice on the unit's card. */
export type PackagedSupportConstruction = 'concrete' | 'steel' | 'concrete-steel' | 'curb-adapter';
export type PackagedIsolationKind = 'neoprene-pad' | 'neoprene-mount' | 'open-spring' | 'restrained-spring' | 'neoprene-strip' | 'spring-rail';
/**
 * What the support carries: a packaged unit by its configuration (a down-flow unit on a curb; a side-discharge unit
 * with collars on a face), or a unit with no ducts at its base (a split system's condensing unit; an air handler
 * standing on a plant-room floor): frames, plinths, a pad or a skid, never a curb.
 */
export type PackagedSupportConfiguration = PackagedConfiguration | 'free-standing';

export type PackagedSupportPartKind =
  | 'curb' | 'kerb' | 'upstand' | 'plinth' | 'footing' | 'pad'
  | 'leg' | 'rail' | 'cross-member' | 'skid' | 'base-plate'
  | 'mount' | 'strip' | 'spring-rail' | 'adapter';
export type PackagedSupportMaterial = 'concrete' | 'steel' | 'galvanised-sheet' | 'isolator';

export interface PackagedSupportPart {
  part: PackagedSupportPartKind;
  material: PackagedSupportMaterial;
  /** The box's centre and size in the local frame (mm). */
  centre: { x: number; y: number; z: number };
  size: { x: number; y: number; z: number };
}

/** A curb adapter's plenum turns a side opening's air down into the curb: the opening its duct drops from. */
export interface PackagedAdapterOpening {
  kind: 'supply' | 'return';
  /** The down opening's centre on the curb's top (local, z = 0). */
  centre: { x: number; y: number; z: number };
  /** Across (x) × along (y), mm: the side opening's width, and its height (the same area). */
  widthMm: number;
  heightMm: number;
  /** The way its duct turns in the void by default: out from the face, as the side opening blew. */
  normal: Point2D;
}

/** The isolation under the unit: its kind and the deflection it is chosen at. */
export interface PackagedIsolation {
  kind: PackagedIsolationKind;
  label: string;
  /** Static deflection at its rated load (mm), and the deflections it can be chosen at. */
  deflectionMm: number;
  deflections: number[];
  /** Its operating height under the unit (mm). */
  heightMm: number;
  source: string;
}

/** A point isolator under the unit's base. */
export interface PackagedIsolator {
  /** Its base's centre on its seat (local; z = the seat's top). */
  at: { x: number; y: number; z: number };
  /** Its base plate along the support line and across it (mm); the line runs along x where `alongX`. */
  baseMm: { along: number; across: number };
  alongX: boolean;
  heightMm: number;
  /** What it stands on: concrete (fixed by cast-in studs) or a steel member (bolted through its flange). */
  seat: 'concrete' | 'steel';
  /** The weight it carries and the rating chosen for it, with a quarter more for an uneven load (kg). */
  loadKg: number | null;
  ratedKg: number | null;
}

/** A steel post's base plate: on a concrete plinth (cast-in studs) or on the roof slab (chemical anchors, flashed). */
export interface PackagedBasePlate {
  /** Its centre on the grout bed's top (local). */
  at: { x: number; y: number; z: number };
  sizeMm: number;
  thicknessMm: number;
  seat: 'plinth' | 'slab';
  /** The grout bed under it (mm). */
  groutMm: number;
  /** The post on it (square hollow section, mm). */
  postMm: number;
}

export interface PackagedSupport {
  kind: PackagedSupportKind;
  construction: PackagedSupportConstruction;
  stand: PackagedStandKind;
  /** The unit's base above the top it stands on (mm). */
  heightMm: number;
  /** The height the rule gives (mm), and where it comes from. */
  ruleHeightMm: number;
  heightSource: string;
  /** The least height the support can be built to (mm); an adjustable support's height can be changed down to it. */
  minHeightMm: number;
  adjustable: boolean;
  /** A caution about it where it stands (concrete plinths lower than the clearance the rule asks for). */
  note: string | null;
  isolation: PackagedIsolation;
  isolators: PackagedIsolator[];
  basePlates: PackagedBasePlate[];
  parts: PackagedSupportPart[];
  /** Its outline on the roof or the ground (local plan corners). */
  footprint: Point2D[];
  /** A curb adapter's down openings: where its ducts start. */
  adapterOpenings: PackagedAdapterOpening[];
  /** The unit's weight its isolators carry (kg), and where it comes from. */
  weight: { kg: number; basis: 'published' | 'planning' } | null;
}

/** The unit as its support needs it (packagedUnitModel's casing, configuration, maker's curb, openings, weight). */
export interface PackagedSupportUnit {
  casing: { width: number; depth: number; height: number };
  configuration: PackagedSupportConfiguration;
  curb: { lengthMm: number; widthMm: number; heightMm: number; centreY: number } | null;
  openings: readonly PackagedOpening[];
  weight?: { kg: number; basis: 'published' | 'planning' } | null;
}

/** What the unit's properties ask of its support (each falls back to the default where the unit stands). */
export interface PackagedSupportRequest {
  kind?: unknown;
  heightMm?: unknown;
  isolation?: unknown;
  deflectionMm?: unknown;
}

export const PACKAGED_SUPPORT_LABELS: Readonly<Record<PackagedSupportKind, string>> = {
  'maker-curb': 'Maker\'s steel roof curb',
  'concrete-kerb': 'Concrete kerb on the curb line',
  'curb-upstand': 'Maker\'s curb on a concrete upstand',
  'plinths-frame': 'Concrete plinths and steel frame',
  'concrete-plinths': 'Concrete plinths',
  'steel-frame': 'Steel frame on steel posts',
  'curb-adapter': 'Full roof curb with adapter',
  pad: 'Concrete pad',
  'skid-footings': 'Steel skid on concrete footings',
};

export const PACKAGED_CONSTRUCTION_LABELS: Readonly<Record<PackagedSupportConstruction, string>> = {
  concrete: 'Concrete',
  steel: 'Steel',
  'concrete-steel': 'Concrete + steel',
  'curb-adapter': 'Curb with adapter',
};

const CONSTRUCTION: Readonly<Record<PackagedSupportKind, PackagedSupportConstruction>> = {
  'maker-curb': 'steel',
  'concrete-kerb': 'concrete',
  'curb-upstand': 'concrete-steel',
  'plinths-frame': 'concrete-steel',
  'concrete-plinths': 'concrete',
  'steel-frame': 'steel',
  'curb-adapter': 'curb-adapter',
  pad: 'concrete',
  'skid-footings': 'concrete-steel',
};

/** Supports a unit stands on along a curb (its isolation runs round the curb's top), not on point isolators. */
const CURB_KINDS: ReadonlySet<PackagedSupportKind> = new Set(['maker-curb', 'concrete-kerb', 'curb-upstand', 'curb-adapter']);

/**
 * Clear height under rooftop equipment by its width, so the roof under it can be maintained (AHRI Guideline B,
 * table 1; formerly IBC 1509.7.2): up to 24 in. wide 14 in.; to 36 in. 18 in.; to 48 in. 24 in.; to 60 in. 30 in.;
 * wider 48 in. (mm, converted).
 */
const CLEARANCE_BY_WIDTH: ReadonlyArray<{ upToMm: number; clearMm: number }> = [
  { upToMm: 610, clearMm: 356 },
  { upToMm: 914, clearMm: 457 },
  { upToMm: 1219, clearMm: 610 },
  { upToMm: 1524, clearMm: 762 },
  { upToMm: Infinity, clearMm: 1219 },
];

/** The clear height a unit of this width wants under it (mm): its width is its shorter side in plan. */
export function roofClearanceMm(widthMm: number): number {
  return CLEARANCE_BY_WIDTH.find((row) => widthMm <= row.upToMm + 0.5)!.clearMm;
}

// --- The isolators (practice; mm, kg) -----------------------------------------------------------------------------

interface IsolatorSpec {
  label: string;
  /** In a word or two (a bill row, the card's load line). */
  short: string;
  /** Operating height under the unit at each deflection it is offered at (mm). */
  heights: Readonly<Record<number, number>>;
  deflections: readonly number[];
  /** Its base plate along the support line and across it (mm); a curb's isolation is continuous (0 along). */
  baseMm: { along: number; across: number };
  /** Planning ratings to choose from (kg); the first at least its load with a quarter more. */
  ratingsKg: readonly number[];
  source: string;
}

const SPRING_RATINGS_KG = [90, 135, 180, 270, 360, 450, 600, 800, 1000, 1360] as const;

const ISOLATORS: Readonly<Record<PackagedIsolationKind, IsolatorSpec>> = {
  'neoprene-pad': {
    label: 'Neoprene pads (type 1)', short: 'neoprene pad', heights: { 4: 32 }, deflections: [4], baseMm: { along: 150, across: 150 },
    ratingsKg: [280, 630, 1120],
    source: 'Two 10 mm ribbed neoprene layers bonded to a galvanised separator plate, a steel load plate on top, 3 to 4 mm deflection; bolted through with a neoprene sleeve under the washer (VISCMA type 1; University of Houston 23 05 48)',
  },
  'neoprene-mount': {
    label: 'Neoprene mounts (type 2)', short: 'neoprene mount', heights: { 10: 65 }, deflections: [10], baseMm: { along: 150, across: 90 },
    ratingsKg: [45, 115, 230, 400, 680],
    source: 'Double-deflection moulded neoprene, 10 mm (3/8 in.) deflection, bolt holes in the base, a levelling bolt into the unit (VISCMA type 2)',
  },
  'open-spring': {
    label: 'Open spring mounts (type 3)', short: 'open spring', heights: { 25: 140, 50: 200 }, deflections: [25, 50], baseMm: { along: 160, across: 110 },
    ratingsKg: SPRING_RATINGS_KG,
    source: 'Free-standing, laterally stable steel springs, a 6 mm neoprene pad under the base plate, a levelling bolt; 25 mm for air-cooled units of 7.5 to 20 tons on a roof (VISCMA type 3; the master specifications\' schedules)',
  },
  'restrained-spring': {
    label: 'Restrained spring mounts (type 4)', short: 'restrained spring', heights: { 25: 180, 50: 240 }, deflections: [25, 50], baseMm: { along: 220, across: 140 },
    ratingsKg: SPRING_RATINGS_KG,
    source: 'Springs in a housing with limit-stop bolts in neoprene bushings, at most 6 mm movement: outdoor equipment held against wind (VISCMA type 4; 50 psf wind, the master specifications)',
  },
  'neoprene-strip': {
    label: 'Neoprene strip on the curb', short: 'curb strip', heights: { 3: 10 }, deflections: [3], baseMm: { along: 0, across: 50 },
    ratingsKg: [],
    source: 'The curb\'s neoprene strip under the unit\'s base rails: rooftop units on a curb with type 1 isolation (the master specifications\' schedules)',
  },
  'spring-rail': {
    label: 'Spring isolation curb rail', short: 'spring rail', heights: { 25: 120, 50: 170 }, deflections: [25, 50], baseMm: { along: 0, across: 60 },
    ratingsKg: [],
    source: 'Aluminium rails on 25 or 50 mm springs, weather sealed and wind restrained, on the curb (Kinetics, Mason, Thybar curb rails)',
  },
};

/** The isolations a unit on this support may have there: the first is the default. */
export function packagedIsolationKinds(kind: PackagedSupportKind, stand: PackagedStandKind): PackagedIsolationKind[] {
  if (CURB_KINDS.has(kind)) return ['neoprene-strip', 'spring-rail'];
  return stand === 'roof'
    ? ['restrained-spring', 'open-spring', 'neoprene-mount', 'neoprene-pad']
    : ['neoprene-pad', 'neoprene-mount', 'open-spring', 'restrained-spring'];
}

export const PACKAGED_ISOLATION_LABELS: Readonly<Record<PackagedIsolationKind, string>> = Object.fromEntries(
  (Object.keys(ISOLATORS) as PackagedIsolationKind[]).map((kind) => [kind, ISOLATORS[kind].label]),
) as Record<PackagedIsolationKind, string>;

/** The isolation asked for where the support may have it (else its default), at a deflection it is offered at. */
function resolveIsolation(request: PackagedSupportRequest, kind: PackagedSupportKind, stand: PackagedStandKind): PackagedIsolation {
  const kinds = packagedIsolationKinds(kind, stand);
  const chosen = kinds.includes(request.isolation as PackagedIsolationKind) ? request.isolation as PackagedIsolationKind : kinds[0]!;
  const spec = ISOLATORS[chosen];
  const deflectionMm = spec.deflections.includes(request.deflectionMm as number) ? request.deflectionMm as number : spec.deflections[0]!;
  return { kind: chosen, label: spec.label, deflectionMm, deflections: [...spec.deflections], heightMm: spec.heights[deflectionMm]!, source: spec.source };
}

/** The isolators along a line `lengthMm` long: at least two, no more than 1200 mm apart, their bases inside its ends. */
function isolatorStations(lengthMm: number, baseAlongMm: number): number[] {
  const inset = baseAlongMm / 2 + 25;
  const span = Math.max(0, lengthMm - 2 * inset);
  const count = Math.max(2, Math.ceil(span / ISOLATOR_SPACING_MM) + 1);
  return Array.from({ length: count }, (_, index) => -span / 2 + (span * index) / (count - 1));
}

/** The most a rail between isolators spans (mm): it deflects no more than 1/360 of its span (master specifications). */
const ISOLATOR_SPACING_MM = 1200;
/** A quarter more than each isolator's share: the compressor end is heavier (planning). The checks read it too. */
export const ISOLATOR_LOAD_MARGIN = 1.25;

/** Each isolator's share of the unit's weight, and the rating chosen for it. */
function loadIsolators(isolators: PackagedIsolator[], spec: IsolatorSpec, weight: PackagedSupport['weight']): PackagedIsolator[] {
  if (!weight || !isolators.length) return isolators;
  const loadKg = Math.round(weight.kg / isolators.length);
  const wanted = loadKg * ISOLATOR_LOAD_MARGIN;
  const ratedKg = spec.ratingsKg.find((rating) => rating >= wanted - 1e-9) ?? (spec.ratingsKg.length ? spec.ratingsKg[spec.ratingsKg.length - 1]! : null);
  return isolators.map((isolator) => ({ ...isolator, loadKg, ratedKg }));
}

// --- The members (practice; mm) -----------------------------------------------------------------------------------

/** The rails, cross members and skid: parallel flange channel 150 × 90. */
const RAIL = { depthMm: 150, flangeMm: 90 };
/** The rails run this far past the casing at each end (Greenheck: at least 12 in.). */
export const RAIL_OVERHANG_MM = 300;
/** Posts: square hollow section 100 × 100. */
const LEG_MM = 100;
/** A post on a concrete plinth: its base plate and the grout under it (mm). */
const PLINTH_PLATE = { sizeMm: 220, thicknessMm: 12, groutMm: 20 };
/** A post on the roof slab: a larger base plate on non-shrink grout, four chemical anchors, flashed (mm). */
const SLAB_PLATE = { sizeMm: 250, thicknessMm: 15, groutMm: 25 };
/** A post's least length between its base plate and the rail. */
const LEG_MIN_MM = 100;
/** Plinths under a frame's posts: 400 × 400 concrete, 150 to 300 high (above the roofing; turned up and sealed round them). */
const PLINTH = { sizeMm: 400, minMm: 150, maxMm: 300 };
/** A rail longer than this gets a middle post. */
const MAX_SPAN_MM = 3000;
/** Concrete plinths alone: strips under the base rails, 300 high by default, 150 to 1500. */
const STRIP = { defaultMm: 300, minMm: 150, maxMm: 1500, beyondMm: 150, edgeMm: 100, leastWidthMm: 300 };
/** The least frame on plinths: a plinth, a rail and the isolator (the posts drop out where the plinths reach the rails). */
export const FRAME_MIN_HEIGHT_MM = PLINTH.minMm + RAIL.depthMm + ISOLATORS['restrained-spring'].heights[25]!;

/** A full roof curb: 356 mm (14 in.) high, its rails 60 mm thick. */
export const ROOF_CURB_HEIGHT_MM = 356;
const CURB_RAIL_MM = 60;
/** The adapter's plenum walls (double skin, insulated). */
const ADAPTER_WALL_MM = 50;
/** A concrete kerb's walls and an upstand under a curb (mm). */
const KERB_WALL_MM = 150;
const UPSTAND = { heightMm: 150, wallMm: 200 };

/** A concrete pad on the ground: 150 mm thick, 150 mm beyond the casing all round (Carrier: at least 6 in.). */
export const PAD_HEIGHT_MM = 150;
const PAD_OVERHANG_MM = 150;
/** Footings under a skid on the ground: 400 × 400, 150 above the ground. */
const FOOTING = { sizeMm: 400, heightMm: 150 };

/** The supports a unit may stand on there: the first is the default. */
export function packagedSupportKinds(configuration: PackagedSupportConfiguration, stand: PackagedStandKind): PackagedSupportKind[] {
  if (stand === 'ground') return ['pad', 'skid-footings'];
  if (configuration === 'free-standing') return ['plinths-frame', 'concrete-plinths', 'steel-frame'];
  return configuration === 'downflow' ? ['maker-curb', 'concrete-kerb', 'curb-upstand'] : ['plinths-frame', 'concrete-plinths', 'steel-frame', 'curb-adapter'];
}

/** The support asked for (a property), where the unit may stand on it; else the default there. */
export function resolvePackagedSupportKind(requested: unknown, configuration: PackagedSupportConfiguration, stand: PackagedStandKind): PackagedSupportKind {
  const kinds = packagedSupportKinds(configuration, stand);
  return kinds.includes(requested as PackagedSupportKind) ? requested as PackagedSupportKind : kinds[0]!;
}

/** What a support kind is built of. */
export function packagedSupportConstruction(kind: PackagedSupportKind): PackagedSupportConstruction {
  return CONSTRUCTION[kind];
}

const box = (part: PackagedSupportPartKind, material: PackagedSupportMaterial, centre: PackagedSupportPart['centre'], size: PackagedSupportPart['size']): PackagedSupportPart => ({ part, material, centre, size });

const rectangle = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** The face the side openings are on (the first one's); none: the front. */
function collarFace(unit: PackagedSupportUnit): 'front' | 'back' | 'left' | 'right' {
  const face = unit.openings.find((opening) => opening.face !== 'base')?.face;
  return face === 'back' || face === 'left' || face === 'right' ? face : 'front';
}

/**
 * The support's lines run along the collars' face ("a"), across it is "b"; mapped to the local x/y. A unit with no
 * collars at its base stands on lines along its longer side, under its base rails.
 */
function linesFrame(unit: PackagedSupportUnit) {
  const face = collarFace(unit);
  const alongX = unit.configuration === 'free-standing' ? unit.casing.width >= unit.casing.depth : face === 'front' || face === 'back';
  return {
    alongX,
    lengthA: alongX ? unit.casing.width : unit.casing.depth,
    lengthB: alongX ? unit.casing.depth : unit.casing.width,
    map: (a: number, b: number, z: number) => (alongX ? { x: a, y: b, z } : { x: b, y: a, z }),
    size: (a: number, b: number, z: number) => (alongX ? { x: a, y: b, z } : { x: b, y: a, z }),
    outline: (reachA: number, reachB: number) => (alongX ? rectangle(-reachA, -reachB, reachA, reachB) : rectangle(-reachB, -reachA, reachB, reachA)),
  };
}

interface Made {
  parts: PackagedSupportPart[];
  footprint: Point2D[];
  isolators: PackagedIsolator[];
  basePlates: PackagedBasePlate[];
}

/**
 * A frame (on concrete plinths, or on steel posts to the slab): two rails along the collars' face under the casing's
 * edges, 300 mm past it at each end, joined by cross members there; the isolators on the rails under the unit; posts
 * from base plates to the rails (none where the plinths reach them).
 */
function frameParts(unit: PackagedSupportUnit, heightMm: number, isolation: PackagedIsolation, onPlinths: boolean): Made {
  const { alongX, lengthA, lengthB, map, size, outline } = linesFrame(unit);
  const spec = ISOLATORS[isolation.kind];
  const railB = lengthB / 2 - RAIL.flangeMm / 2;
  const endA = lengthA / 2 + RAIL_OVERHANG_MM - RAIL.flangeMm / 2;
  const railTop = -isolation.heightMm;
  const railBottom = railTop - RAIL.depthMm;
  const parts: PackagedSupportPart[] = [];
  const isolators: PackagedIsolator[] = [];
  const basePlates: PackagedBasePlate[] = [];
  const railLength = 2 * endA + RAIL.flangeMm;
  // (The isolators under the casing's base rails, inside its edge: never in front of the discharge.)
  const isolatorB = lengthB / 2 - spec.baseMm.across / 2;
  for (const sign of [-1, 1]) {
    parts.push(box('rail', 'steel', map(0, sign * railB, (railTop + railBottom) / 2), size(railLength, RAIL.flangeMm, RAIL.depthMm)));
    for (const a of isolatorStations(lengthA, spec.baseMm.along)) {
      parts.push(box('mount', 'isolator', map(a, sign * isolatorB, railTop + isolation.heightMm / 2), size(spec.baseMm.along, spec.baseMm.across, isolation.heightMm)));
      isolators.push({ at: map(a, sign * isolatorB, railTop), baseMm: { ...spec.baseMm }, alongX, heightMm: isolation.heightMm, seat: 'steel', loadKg: null, ratedKg: null });
    }
  }
  for (const a of [-endA, endA]) {
    parts.push(box('cross-member', 'steel', map(a, 0, (railTop + railBottom) / 2), size(RAIL.flangeMm, 2 * railB - RAIL.flangeMm, RAIL.depthMm)));
  }
  const postsA = railLength > MAX_SPAN_MM ? [-endA, 0, endA] : [-endA, endA];
  const plate = onPlinths ? PLINTH_PLATE : SLAB_PLATE;
  const plinth = onPlinths ? Math.min(PLINTH.maxMm, Math.max(PLINTH.minMm, heightMm - isolation.heightMm - RAIL.depthMm)) : 0;
  const seatTop = -heightMm + plinth;
  for (const a of postsA) {
    for (const b of [-railB, railB]) {
      const plateTop = seatTop + plate.groutMm + plate.thicknessMm;
      if (railBottom - seatTop > 1) {
        // A post on its base plate, on grout, on the plinth or the slab.
        basePlates.push({ at: map(a, b, seatTop + plate.groutMm), sizeMm: plate.sizeMm, thicknessMm: plate.thicknessMm, seat: onPlinths ? 'plinth' : 'slab', groutMm: plate.groutMm, postMm: LEG_MM });
        parts.push(box('base-plate', 'steel', map(a, b, seatTop + plate.groutMm + plate.thicknessMm / 2), size(plate.sizeMm, plate.sizeMm, plate.thicknessMm)));
        if (railBottom - plateTop > 1) parts.push(box('leg', 'steel', map(a, b, (railBottom + plateTop) / 2), size(LEG_MM, LEG_MM, railBottom - plateTop)));
      }
      if (onPlinths) parts.push(box('plinth', 'concrete', map(a, b, -heightMm + plinth / 2), size(PLINTH.sizeMm, PLINTH.sizeMm, plinth)));
    }
  }
  const reachA = endA + Math.max(onPlinths ? PLINTH.sizeMm : SLAB_PLATE.sizeMm, RAIL.flangeMm) / 2;
  const reachB = railB + Math.max(onPlinths ? PLINTH.sizeMm : SLAB_PLATE.sizeMm, RAIL.flangeMm) / 2;
  return { parts, footprint: outline(reachA, reachB), isolators, basePlates };
}

/** Concrete plinths alone: a reinforced strip under each base rail, the isolators on it, 150 mm beyond the outer ones. */
function stripParts(unit: PackagedSupportUnit, heightMm: number, isolation: PackagedIsolation): Made {
  const { alongX, lengthA, lengthB, map, size, outline } = linesFrame(unit);
  const spec = ISOLATORS[isolation.kind];
  const stations = isolatorStations(lengthA, spec.baseMm.along);
  const width = Math.max(STRIP.leastWidthMm, spec.baseMm.across + 2 * STRIP.edgeMm);
  const b0 = lengthB / 2 - spec.baseMm.across / 2;
  const reachA = Math.max(...stations.map(Math.abs)) + spec.baseMm.along / 2 + STRIP.beyondMm;
  const strip = heightMm - isolation.heightMm;
  const parts: PackagedSupportPart[] = [];
  const isolators: PackagedIsolator[] = [];
  for (const b of [-b0, b0]) {
    parts.push(box('plinth', 'concrete', map(0, b, -heightMm + strip / 2), size(2 * reachA, width, strip)));
    for (const a of stations) {
      parts.push(box('mount', 'isolator', map(a, b, -isolation.heightMm / 2), size(spec.baseMm.along, spec.baseMm.across, isolation.heightMm)));
      isolators.push({ at: map(a, b, -isolation.heightMm), baseMm: { ...spec.baseMm }, alongX, heightMm: isolation.heightMm, seat: 'concrete', loadKg: null, ratedKg: null });
    }
  }
  return { parts, footprint: outline(reachA, b0 + width / 2), isolators, basePlates: [] };
}

/** A skid on footings on the ground: two channels along the collars' face on concrete footings, the isolators on them. */
function skidParts(unit: PackagedSupportUnit, isolation: PackagedIsolation): Made {
  const { alongX, lengthA, lengthB, map, size, outline } = linesFrame(unit);
  const spec = ISOLATORS[isolation.kind];
  const railB = lengthB / 2 - RAIL.flangeMm / 2;
  const endA = lengthA / 2 + RAIL.flangeMm;
  const skidTop = -isolation.heightMm;
  const skidBottom = skidTop - RAIL.depthMm;
  const heightMm = FOOTING.heightMm + RAIL.depthMm + isolation.heightMm;
  const parts: PackagedSupportPart[] = [];
  const isolators: PackagedIsolator[] = [];
  for (const b of [-railB, railB]) {
    parts.push(box('skid', 'steel', map(0, b, (skidTop + skidBottom) / 2), size(2 * endA, RAIL.flangeMm, RAIL.depthMm)));
    for (const a of isolatorStations(lengthA, spec.baseMm.along)) {
      parts.push(box('mount', 'isolator', map(a, b, skidTop + isolation.heightMm / 2), size(spec.baseMm.along, spec.baseMm.across, isolation.heightMm)));
      isolators.push({ at: map(a, b, skidTop), baseMm: { ...spec.baseMm }, alongX, heightMm: isolation.heightMm, seat: 'steel', loadKg: null, ratedKg: null });
    }
  }
  for (const a of [-(endA - RAIL.flangeMm / 2), endA - RAIL.flangeMm / 2]) {
    parts.push(box('cross-member', 'steel', map(a, 0, (skidTop + skidBottom) / 2), size(RAIL.flangeMm, 2 * railB - RAIL.flangeMm, RAIL.depthMm)));
  }
  const footingsA = 2 * endA > MAX_SPAN_MM ? [-(endA - FOOTING.sizeMm / 2), 0, endA - FOOTING.sizeMm / 2] : [-(endA - FOOTING.sizeMm / 2), endA - FOOTING.sizeMm / 2];
  for (const a of footingsA) {
    for (const b of [-railB, railB]) parts.push(box('footing', 'concrete', map(a, b, -heightMm + FOOTING.heightMm / 2), size(FOOTING.sizeMm, FOOTING.sizeMm, FOOTING.heightMm)));
  }
  return { parts, footprint: outline(endA, railB + FOOTING.sizeMm / 2), isolators, basePlates: [] };
}

/** A pad on the ground, the isolators on it under the casing's edges along the collars' face. */
function padParts(unit: PackagedSupportUnit, isolation: PackagedIsolation): Made {
  const { alongX, lengthA, lengthB, map } = linesFrame(unit);
  const spec = ISOLATORS[isolation.kind];
  const { width, depth } = unit.casing;
  const x = width / 2 + PAD_OVERHANG_MM;
  const y = depth / 2 + PAD_OVERHANG_MM;
  const heightMm = PAD_HEIGHT_MM + isolation.heightMm;
  const parts: PackagedSupportPart[] = [box('pad', 'concrete', { x: 0, y: 0, z: -heightMm + PAD_HEIGHT_MM / 2 }, { x: 2 * x, y: 2 * y, z: PAD_HEIGHT_MM })];
  const isolators: PackagedIsolator[] = [];
  const b0 = lengthB / 2 - spec.baseMm.across / 2;
  for (const b of [-b0, b0]) {
    for (const a of isolatorStations(lengthA, spec.baseMm.along)) {
      const at = map(a, b, -isolation.heightMm);
      parts.push(box('mount', 'isolator', { ...at, z: -isolation.heightMm / 2 }, alongX ? { x: spec.baseMm.along, y: spec.baseMm.across, z: isolation.heightMm } : { x: spec.baseMm.across, y: spec.baseMm.along, z: isolation.heightMm }));
      isolators.push({ at, baseMm: { ...spec.baseMm }, alongX, heightMm: isolation.heightMm, seat: 'concrete', loadKg: null, ratedKg: null });
    }
  }
  return { parts, footprint: rectangle(-x, -y, x, y), isolators, basePlates: [] };
}

/** The four walls of a rectangular curb or kerb (outline x0..x1, y0..y1), `thickness` thick, from `z0` up `height`. */
function walls(part: PackagedSupportPartKind, material: PackagedSupportMaterial, bounds: { x0: number; y0: number; x1: number; y1: number }, thickness: number, z0: number, height: number): PackagedSupportPart[] {
  const spanX = bounds.x1 - bounds.x0;
  const spanY = bounds.y1 - bounds.y0;
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cy = (bounds.y0 + bounds.y1) / 2;
  const z = z0 + height / 2;
  return [
    box(part, material, { x: cx, y: bounds.y0 + thickness / 2, z }, { x: spanX, y: thickness, z: height }),
    box(part, material, { x: cx, y: bounds.y1 - thickness / 2, z }, { x: spanX, y: thickness, z: height }),
    box(part, material, { x: bounds.x0 + thickness / 2, y: cy, z }, { x: thickness, y: spanY - 2 * thickness, z: height }),
    box(part, material, { x: bounds.x1 - thickness / 2, y: cy, z }, { x: thickness, y: spanY - 2 * thickness, z: height }),
  ];
}

/** The isolation on a curb's top round its outline: the neoprene strip, or the spring rail (its own height). */
function curbIsolationParts(bounds: { x0: number; y0: number; x1: number; y1: number }, isolation: PackagedIsolation): PackagedSupportPart[] {
  const spec = ISOLATORS[isolation.kind];
  return walls(isolation.kind === 'spring-rail' ? 'spring-rail' : 'strip', 'isolator', bounds, spec.baseMm.across, -isolation.heightMm, isolation.heightMm);
}

/**
 * A full roof curb with its adapter: the curb under the casing and, on the collars' face, as far out as the plenums
 * reach; a plenum per side opening, its down opening the opening's width by its height (the same area).
 */
function curbAdapterParts(unit: PackagedSupportUnit, isolation: PackagedIsolation): Made & { adapterOpenings: PackagedAdapterOpening[] } {
  const { width, depth } = unit.casing;
  const face = collarFace(unit);
  const side = unit.openings.filter((opening) => opening.face === face);
  const extension = Math.max(0, ...side.map((opening) => opening.heightMm)) + 2 * ADAPTER_WALL_MM;
  // The curb's outline: the casing's, grown on the collars' face by the plenums' depth.
  const bounds = { x0: -width / 2, y0: -depth / 2, x1: width / 2, y1: depth / 2 };
  if (face === 'front') bounds.y1 += extension;
  else if (face === 'back') bounds.y0 -= extension;
  else if (face === 'left') bounds.x0 -= extension;
  else bounds.x1 += extension;
  // (The strip sits within the curb's height; a spring rail raises the unit by its own.)
  const lift = isolation.kind === 'spring-rail' ? isolation.heightMm : 0;
  const strip = isolation.kind === 'neoprene-strip' ? isolation.heightMm : 0;
  const h = ROOF_CURB_HEIGHT_MM - strip;
  const t = CURB_RAIL_MM;
  const top = -lift - strip;
  const z0 = top - h;
  const spanX = bounds.x1 - bounds.x0;
  const spanY = bounds.y1 - bounds.y0;
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cy = (bounds.y0 + bounds.y1) / 2;
  const parts: PackagedSupportPart[] = walls('curb', 'galvanised-sheet', bounds, t, z0, h);
  // The casing's own edge on the collars' face is carried by a curb rail across the curb too.
  const faceRail = face === 'front' ? { x: cx, y: depth / 2 - t / 2 } : face === 'back' ? { x: cx, y: -depth / 2 + t / 2 }
    : face === 'left' ? { x: -width / 2 + t / 2, y: cy } : { x: width / 2 - t / 2, y: cy };
  const acrossFace = face === 'front' || face === 'back';
  parts.push(box('curb', 'galvanised-sheet', { ...faceRail, z: z0 + h / 2 }, acrossFace ? { x: spanX - 2 * t, y: t, z: h } : { x: t, y: spanY - 2 * t, z: h }));
  // The isolation round the curb's top (the plenums ride on it with the unit).
  parts.push(...curbIsolationParts(bounds, isolation));
  const normal = face === 'front' ? { x: 0, y: 1 } : face === 'back' ? { x: 0, y: -1 } : face === 'left' ? { x: -1, y: 0 } : { x: 1, y: 0 };
  const adapterOpenings: PackagedAdapterOpening[] = [];
  for (const opening of side) {
    const plenumTop = opening.centre.z + opening.heightMm / 2 + ADAPTER_WALL_MM;
    const out = extension / 2;
    const centre = { x: opening.centre.x + normal.x * out, y: opening.centre.y + normal.y * out };
    const across = opening.widthMm + 2 * ADAPTER_WALL_MM;
    // (From the unit's base up the face: the plenum rides with the unit on the curb's isolation.)
    parts.push(box('adapter', 'galvanised-sheet', { ...centre, z: plenumTop / 2 }, acrossFace ? { x: across, y: extension, z: plenumTop } : { x: extension, y: across, z: plenumTop }));
    adapterOpenings.push({
      kind: opening.kind, centre: { ...centre, z: 0 },
      widthMm: acrossFace ? opening.widthMm : opening.heightMm,
      heightMm: acrossFace ? opening.heightMm : opening.widthMm,
      normal,
    });
  }
  return { parts, footprint: rectangle(bounds.x0, bounds.y0, bounds.x1, bounds.y1), adapterOpenings, isolators: [], basePlates: [] };
}

/** A down-flow unit's curb: the maker's (or a planning one), on the slab, a concrete upstand, or as a concrete kerb. */
function downflowCurbParts(unit: PackagedSupportUnit, kind: PackagedSupportKind, isolation: PackagedIsolation): Made & { heightMm: number; curbMm: number } {
  const { width, depth } = unit.casing;
  const curb = unit.curb ?? { lengthMm: depth, widthMm: width, heightMm: ROOF_CURB_HEIGHT_MM, centreY: 0 };
  const bounds = { x0: -curb.widthMm / 2, y0: curb.centreY - curb.lengthMm / 2, x1: curb.widthMm / 2, y1: curb.centreY + curb.lengthMm / 2 };
  const lift = isolation.kind === 'spring-rail' ? isolation.heightMm : 0;
  const strip = isolation.kind === 'neoprene-strip' ? isolation.heightMm : 0;
  const upstand = kind === 'curb-upstand' ? UPSTAND.heightMm : 0;
  const heightMm = curb.heightMm + lift + upstand;
  const top = -lift - strip;
  const curbH = curb.heightMm - strip;
  const parts: PackagedSupportPart[] = kind === 'concrete-kerb'
    ? walls('kerb', 'concrete', bounds, KERB_WALL_MM, top - curbH, curbH)
    : walls('curb', 'galvanised-sheet', bounds, CURB_RAIL_MM, top - curbH, curbH);
  if (upstand) {
    const grow = (UPSTAND.wallMm - CURB_RAIL_MM) / 2;
    parts.push(...walls('upstand', 'concrete', { x0: bounds.x0 - grow, y0: bounds.y0 - grow, x1: bounds.x1 + grow, y1: bounds.y1 + grow }, UPSTAND.wallMm, -heightMm, upstand));
  }
  parts.push(...curbIsolationParts(bounds, isolation));
  const out = upstand ? (UPSTAND.wallMm - CURB_RAIL_MM) / 2 : 0;
  return {
    parts, heightMm, curbMm: curb.heightMm,
    footprint: rectangle(bounds.x0 - out, bounds.y0 - out, bounds.x1 + out, bounds.y1 + out), isolators: [], basePlates: [],
  };
}

/**
 * The unit's support where it stands: the kind asked for (else the default there), its isolation, and for an
 * adjustable support the height asked for (not under the least it can be built to; else the rule's).
 */
export function packagedSupport(unit: PackagedSupportUnit, stand: PackagedStandKind, request: PackagedSupportRequest = {}): PackagedSupport {
  const kind = resolvePackagedSupportKind(request.kind, unit.configuration, stand);
  const isolation = resolveIsolation(request, kind, stand);
  const spec = ISOLATORS[isolation.kind];
  const weight = unit.weight ?? null;
  const { width, depth } = unit.casing;
  const asked = typeof request.heightMm === 'number' && Number.isFinite(request.heightMm) ? request.heightMm : null;
  const base = { kind, construction: CONSTRUCTION[kind], stand, isolation, weight, note: null as string | null };
  const finish = (made: Made, rest: Pick<PackagedSupport, 'heightMm' | 'ruleHeightMm' | 'heightSource' | 'minHeightMm' | 'adjustable'> & { adapterOpenings?: PackagedAdapterOpening[]; note?: string | null }): PackagedSupport => ({
    ...base, ...rest, note: rest.note ?? null, parts: made.parts, footprint: made.footprint, adapterOpenings: rest.adapterOpenings ?? [],
    isolators: loadIsolators(made.isolators, spec, weight), basePlates: made.basePlates,
  });
  if (kind === 'maker-curb' || kind === 'concrete-kerb' || kind === 'curb-upstand') {
    const made = downflowCurbParts(unit, kind, isolation);
    const source = unit.curb ? 'The maker\'s curb' : 'A 356 mm (14 in.) curb under the casing (planning: no maker\'s curb in the data)';
    const heightSource = kind === 'concrete-kerb' ? `A concrete kerb ${made.curbMm} mm high on the curb's outline, the roofing turned up its sides (${source.toLowerCase()}'s height)`
      : kind === 'curb-upstand' ? `${source} on a ${UPSTAND.heightMm} mm concrete upstand, the roofing turned up the upstand` : source;
    return finish(made, { heightMm: made.heightMm, ruleHeightMm: made.heightMm, heightSource, minHeightMm: made.heightMm, adjustable: false });
  }
  if (kind === 'pad') {
    const made = padParts(unit, isolation);
    const heightMm = PAD_HEIGHT_MM + isolation.heightMm;
    return finish(made, { heightMm, ruleHeightMm: heightMm, heightSource: `A level pad ${PAD_HEIGHT_MM} mm thick, ${PAD_OVERHANG_MM} mm beyond the casing (Carrier: slab mounting), the isolators on it`, minHeightMm: heightMm, adjustable: false });
  }
  if (kind === 'skid-footings') {
    const made = skidParts(unit, isolation);
    const heightMm = FOOTING.heightMm + RAIL.depthMm + isolation.heightMm;
    return finish(made, { heightMm, ruleHeightMm: heightMm, heightSource: `A galvanised channel skid on concrete footings ${FOOTING.heightMm} mm above the ground, the isolators on it`, minHeightMm: heightMm, adjustable: false });
  }
  if (kind === 'curb-adapter') {
    const made = curbAdapterParts(unit, isolation);
    const heightMm = ROOF_CURB_HEIGHT_MM + (isolation.kind === 'spring-rail' ? isolation.heightMm : 0);
    return finish(made, {
      heightMm, ruleHeightMm: heightMm, heightSource: 'A 356 mm (14 in.) curb, as the makers\' factory curbs; its flashing at least 203 mm above the roofing (NRCA)',
      minHeightMm: heightMm, adjustable: false, adapterOpenings: made.adapterOpenings,
    });
  }
  const rule = roofClearanceMm(Math.min(width, depth));
  const ruleText = `${rule} mm clear for a unit ${Math.round(Math.min(width, depth))} mm wide (AHRI Guideline B, table 1)`;
  if (kind === 'concrete-plinths') {
    const least = STRIP.minMm + isolation.heightMm;
    const heightMm = Math.min(STRIP.maxMm + isolation.heightMm, Math.max(least, Math.round(asked ?? STRIP.defaultMm + isolation.heightMm)));
    return finish(stripParts(unit, heightMm, isolation), {
      heightMm, ruleHeightMm: rule, heightSource: `Reinforced plinths ${heightMm - isolation.heightMm} mm high under the base rails, the roofing turned up their sides`,
      minHeightMm: least, adjustable: true,
      note: heightMm < rule ? `The roof under the unit cannot be maintained between the plinths: ${ruleText} where it must be; agree it with the authority, or stand it on a steel frame.` : null,
    });
  }
  const onPlinths = kind === 'plinths-frame';
  const least = onPlinths
    ? PLINTH.minMm + RAIL.depthMm + isolation.heightMm
    : SLAB_PLATE.groutMm + SLAB_PLATE.thicknessMm + LEG_MIN_MM + RAIL.depthMm + isolation.heightMm;
  const heightMm = Math.max(least, Math.round(asked ?? rule));
  return finish(frameParts(unit, heightMm, isolation, onPlinths), {
    heightMm, ruleHeightMm: rule, heightSource: `${ruleText}; the authority may accept less`, minHeightMm: least, adjustable: true,
  });
}

/** A bill-of-materials row for a support (the project's bill lists them). */
export interface PackagedSupportBillRow {
  item: string;
  /** The item in a word or two, for a summary line. */
  short: string;
  quantity: number;
  unit: 'no.' | 'm' | 'm3' | 'kg' | 'm2';
}

/** Parallel flange channel 150 × 90 and square hollow section 100 × 100 × 5 (kg/m). */
const STEEL_KG_PER_M: Readonly<Record<'rail' | 'leg', number>> = { rail: 17.9, leg: 14.7 };
/** Steel plate (kg per m² per mm thickness). */
const PLATE_KG_PER_M2_MM = 7.85;
/** Reinforcement in plinths, kerbs and pads: a planning allowance (kg/m³). */
const REBAR_KG_PER_M3 = 80;
/** Anchors and bolts: M12 studs or bolts. */
const ANCHOR = 'M12';

/** What the support is built from: counts, lengths, volumes, weights (planning quantities). */
export function packagedSupportBill(support: PackagedSupport): PackagedSupportBillRow[] {
  const of = (parts: PackagedSupportPartKind[]) => support.parts.filter((piece) => parts.includes(piece.part));
  const volume = (parts: PackagedSupportPartKind[]) => of(parts).reduce((total, piece) => total + (piece.size.x * piece.size.y * piece.size.z) / 1e9, 0);
  // (A rail's or a curb's length is its longest side in plan; a post's, its height.)
  const length = (parts: PackagedSupportPartKind[]) => of(parts).reduce((total, piece) => total + (piece.part === 'leg' ? piece.size.z : Math.max(piece.size.x, piece.size.y)) / 1000, 0);
  const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
  const rows: PackagedSupportBillRow[] = [];
  const concreteParts: PackagedSupportPartKind[] = ['plinth', 'kerb', 'upstand', 'footing', 'pad'];
  const concrete = volume(concreteParts);
  if (concrete > 0) {
    const pieces = of(['plinth', 'footing']).length;
    if (pieces) rows.push({ item: support.kind === 'concrete-plinths' ? 'Reinforced concrete plinth (strip under a base rail)' : support.kind === 'skid-footings' ? 'Concrete footing 400 × 400' : 'Concrete plinth 400 × 400, cast on the slab', short: support.kind === 'skid-footings' ? 'footings' : 'plinths', quantity: pieces, unit: 'no.' });
    rows.push({ item: 'Concrete', short: 'concrete', quantity: round(concrete, 3), unit: 'm3' });
    rows.push({ item: `Reinforcement (planning, ${REBAR_KG_PER_M3} kg/m³)`, short: 'reinforcement', quantity: round(concrete * REBAR_KG_PER_M3, 1), unit: 'kg' });
    if (support.stand === 'roof') {
      const perimeter = of(['plinth', 'kerb', 'upstand']).reduce((total, piece) => total + 2 * (piece.size.x + piece.size.y) / 1000, 0);
      rows.push({ item: 'Roofing turned up the concrete\'s sides and sealed (upstand)', short: 'roofing upstand', quantity: round(perimeter), unit: 'm' });
    }
  }
  const channels = length(['rail', 'cross-member', 'skid']);
  const posts = length(['leg']);
  if (channels > 0) rows.push({ item: 'Galvanised steel channel 150 × 90 (rails and cross members)', short: 'channel', quantity: round(channels), unit: 'm' });
  if (posts > 0) rows.push({ item: 'Galvanised steel SHS 100 × 100 × 5 (posts)', short: 'posts', quantity: round(posts), unit: 'm' });
  const plates = support.basePlates.reduce((total, plate) => total + (plate.sizeMm / 1000) ** 2 * plate.thicknessMm * PLATE_KG_PER_M2_MM, 0);
  if (channels + posts > 0) rows.push({ item: 'Steel in the frame (hot-dip galvanised)', short: 'steel', quantity: round(channels * STEEL_KG_PER_M.rail + posts * STEEL_KG_PER_M.leg + plates, 1), unit: 'kg' });
  if (support.basePlates.length) {
    const plate = support.basePlates[0]!;
    rows.push({ item: `Base plate ${plate.sizeMm} × ${plate.sizeMm} × ${plate.thicknessMm}, on ${plate.groutMm} mm non-shrink grout`, short: 'base plates', quantity: support.basePlates.length, unit: 'no.' });
    const onSlab = support.basePlates.filter((each) => each.seat === 'slab').length;
    const onPlinth = support.basePlates.length - onSlab;
    if (onSlab) rows.push({ item: `Chemical anchor ${ANCHOR} with nut and washer (base plates on the slab)`, short: 'chemical anchors', quantity: 4 * onSlab, unit: 'no.' });
    if (onPlinth) rows.push({ item: `Cast-in anchor stud ${ANCHOR} with nut and washer (base plates on the plinths)`, short: 'cast-in studs', quantity: 4 * onPlinth, unit: 'no.' });
    if (onSlab) rows.push({ item: 'Flashing boot round a post, clamped and sealed', short: 'flashing boots', quantity: onSlab, unit: 'no.' });
  }
  if (support.isolators.length) {
    const isolator = support.isolators[0]!;
    const rated = isolator.ratedKg ? `, rated ${isolator.ratedKg} kg` : '';
    rows.push({ item: `${support.isolation.label}, ${support.isolation.deflectionMm} mm deflection${rated}`, short: ISOLATORS[support.isolation.kind].short + 's', quantity: support.isolators.length, unit: 'no.' });
    const fixings = support.isolators.length * (support.isolation.kind === 'neoprene-pad' ? 1 : support.isolation.kind === 'restrained-spring' ? 4 : 2);
    rows.push({ item: isolator.seat === 'concrete' ? `Cast-in anchor stud ${ANCHOR}, nut, washers and neoprene sleeve (isolator bases)` : `Bolt ${ANCHOR}, nut, washers and neoprene sleeve (isolator bases to the steel)`, short: 'isolator fixings', quantity: fixings, unit: 'no.' });
  }
  switch (support.kind) {
    case 'curb-adapter':
      rows.push({ item: `Full roof curb ${ROOF_CURB_HEIGHT_MM} mm high, flashed into the roof`, short: 'curb', quantity: round(length(['curb'])), unit: 'm' });
      rows.push({ item: 'Horizontal-to-down adapter plenum, insulated', short: 'adapter plenums', quantity: of(['adapter']).length, unit: 'no.' });
      break;
    case 'maker-curb':
    case 'curb-upstand':
      rows.push({ item: 'Roof curb (the maker\'s), flashed', short: 'curb', quantity: 1, unit: 'no.' });
      break;
    default:
      break;
  }
  const curbIsolation = of(['strip', 'spring-rail']);
  if (curbIsolation.length) {
    rows.push({ item: support.isolation.kind === 'spring-rail' ? `${support.isolation.label}, ${support.isolation.deflectionMm} mm springs` : support.isolation.label, short: ISOLATORS[support.isolation.kind].short, quantity: round(length(['strip', 'spring-rail'])), unit: 'm' });
  }
  return rows;
}
