/**
 * What a packaged or rooftop unit stands on, as built on site:
 *
 *  - a down-flow rooftop unit: the maker's roof curb under its air-handling end; its supply and return drop inside it
 *    (Trane RT-PRC121H figure 40);
 *  - a side-discharge unit on a roof, by default: concrete plinths cast on the slab (the roofing turned up over them),
 *    a galvanised steel frame on them and anti-vibration mounts under the unit, its base clear of the roof by its width
 *    so the roof under it can be maintained (AHRI Guideline B, table 1; the authority having jurisdiction may accept
 *    less, so the height can be changed). The frame's rails run along the face its collars are on, 300 mm past the
 *    casing at each end, so nothing stands in front of the discharge (Greenheck, equipment rails);
 *  - or, for a side-discharge unit, a full roof curb with a horizontal-to-down adapter: the curb under the whole unit
 *    and, on the collars' face, a plenum per collar that turns its air down into the curb, so its ducts drop through
 *    the roof inside the curb and nothing runs on the roof (356 mm, 14 in., the makers' factory curbs);
 *  - a unit on the ground: a level concrete pad 150 mm beyond its casing (Carrier, slab mounting).
 *
 * Local frame as the unit's (packagedUnitModel.ts): origin at the casing's footprint centre, x along its width, y along
 * its depth (+y its front), z up from its base; the support is below it, down to the roof's (or the ground's) top at
 * z = -heightMm. Every part is a box, so the 3D body, the plan symbol, the clash solids and the bill of materials read
 * the same list.
 *
 * PURE.
 */
import type { PackagedConfiguration, PackagedOpening } from '../../../../data/packagedUnitSpecifications';
import type { Point2D } from '../../../../types';

export type PackagedSupportKind = 'maker-curb' | 'plinths-frame' | 'curb-adapter' | 'pad';
export type PackagedStandKind = 'roof' | 'ground';

export type PackagedSupportPartKind = 'curb' | 'plinth' | 'leg' | 'rail' | 'cross-member' | 'mount' | 'pad' | 'adapter';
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

export interface PackagedSupport {
  kind: PackagedSupportKind;
  /** The unit's base above the top it stands on (mm). */
  heightMm: number;
  /** The height the rule gives (mm), and where it comes from. */
  ruleHeightMm: number;
  heightSource: string;
  /** The least height the support can be built to (mm); the frame's height can be changed down to it. */
  minHeightMm: number;
  adjustable: boolean;
  parts: PackagedSupportPart[];
  /** Its outline on the roof or the ground (local plan corners). */
  footprint: Point2D[];
  /** A curb adapter's down openings: where its ducts start. */
  adapterOpenings: PackagedAdapterOpening[];
}

/** The unit as its support needs it (packagedUnitModel's casing, configuration, maker's curb and openings). */
export interface PackagedSupportUnit {
  casing: { width: number; depth: number; height: number };
  configuration: PackagedConfiguration;
  curb: { lengthMm: number; widthMm: number; heightMm: number; centreY: number } | null;
  openings: readonly PackagedOpening[];
}

export const PACKAGED_SUPPORT_LABELS: Readonly<Record<PackagedSupportKind, string>> = {
  'maker-curb': 'Maker\'s roof curb',
  'plinths-frame': 'Concrete plinths and steel frame',
  'curb-adapter': 'Full roof curb with adapter',
  pad: 'Concrete pad',
};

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

// --- The frame's members (practice; mm) --------------------------------------------------------------------------

/** Anti-vibration mounts (spring or rubber-in-shear isolators) between the frame and the unit's base rails. */
const MOUNT = { heightMm: 75, sizeMm: 150 };
/** The rails and cross members: parallel flange channel 150 × 90. */
const RAIL = { depthMm: 150, flangeMm: 90 };
/** The rails run this far past the casing at each end (Greenheck: at least 12 in.). */
export const RAIL_OVERHANG_MM = 300;
/** Legs: square hollow section 100 × 100. */
const LEG_MM = 100;
/** Plinths: 400 × 400 concrete, 150 to 300 high (above the roofing; turned up and sealed round them). */
const PLINTH = { sizeMm: 400, minMm: 150, maxMm: 300 };
/** A rail longer than this gets a middle leg and plinth. */
const MAX_SPAN_MM = 3000;
/** The least frame: a plinth, a rail and a mount. */
export const FRAME_MIN_HEIGHT_MM = PLINTH.minMm + RAIL.depthMm + MOUNT.heightMm;

/** A full roof curb: 356 mm (14 in.) high, its rails 60 mm thick. */
export const ROOF_CURB_HEIGHT_MM = 356;
const CURB_RAIL_MM = 60;
/** The adapter's plenum walls (double skin, insulated). */
const ADAPTER_WALL_MM = 50;

/** A concrete pad on the ground: 150 mm thick, 150 mm beyond the casing all round (Carrier: at least 6 in.). */
export const PAD_HEIGHT_MM = 150;
const PAD_OVERHANG_MM = 150;

/** The supports a unit may stand on there: the first is the default. */
export function packagedSupportKinds(configuration: PackagedConfiguration, stand: PackagedStandKind): PackagedSupportKind[] {
  if (stand === 'ground') return ['pad'];
  return configuration === 'downflow' ? ['maker-curb'] : ['plinths-frame', 'curb-adapter'];
}

/** The support asked for (a property), where the unit may stand on it; else the default there. */
export function resolvePackagedSupportKind(requested: unknown, configuration: PackagedConfiguration, stand: PackagedStandKind): PackagedSupportKind {
  const kinds = packagedSupportKinds(configuration, stand);
  return kinds.includes(requested as PackagedSupportKind) ? requested as PackagedSupportKind : kinds[0]!;
}

const box = (part: PackagedSupportPartKind, material: PackagedSupportMaterial, centre: PackagedSupportPart['centre'], size: PackagedSupportPart['size']): PackagedSupportPart => ({ part, material, centre, size });

const rectangle = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

/** The face the side openings are on (the first one's); none: the front. */
function collarFace(unit: PackagedSupportUnit): 'front' | 'back' | 'left' | 'right' {
  const face = unit.openings.find((opening) => opening.face !== 'base')?.face;
  return face === 'back' || face === 'left' || face === 'right' ? face : 'front';
}

/**
 * The frame: two rails along the collars' face under the casing's edges, 300 mm past it at each end, joined by cross
 * members there; mounts under the unit; legs from plinths to the rails (none where the plinths reach them).
 */
function frameParts(unit: PackagedSupportUnit, heightMm: number): { parts: PackagedSupportPart[]; footprint: Point2D[] } {
  const face = collarFace(unit);
  // (Worked along "a", the rails' direction, and "b" across them; mapped to x/y at the end.)
  const alongX = face === 'front' || face === 'back';
  const lengthA = alongX ? unit.casing.width : unit.casing.depth;
  const lengthB = alongX ? unit.casing.depth : unit.casing.width;
  const map = (a: number, b: number, z: number) => (alongX ? { x: a, y: b, z } : { x: b, y: a, z });
  const size = (a: number, b: number, z: number) => (alongX ? { x: a, y: b, z } : { x: b, y: a, z });
  const railB = lengthB / 2 - RAIL.flangeMm / 2;
  const endA = lengthA / 2 + RAIL_OVERHANG_MM - RAIL.flangeMm / 2;
  const railTop = -MOUNT.heightMm;
  const railBottom = railTop - RAIL.depthMm;
  const plinth = Math.min(PLINTH.maxMm, Math.max(PLINTH.minMm, heightMm - MOUNT.heightMm - RAIL.depthMm));
  const plinthTop = -heightMm + plinth;
  const parts: PackagedSupportPart[] = [];
  const railLength = 2 * endA + RAIL.flangeMm;
  for (const b of [-railB, railB]) {
    parts.push(box('rail', 'steel', map(0, b, (railTop + railBottom) / 2), size(railLength, RAIL.flangeMm, RAIL.depthMm)));
    // (The mounts under the casing's base rail, on the frame's rail: inside the casing's edge.)
    const mountB = Math.sign(b) * (lengthB / 2 - MOUNT.sizeMm / 2);
    const mounts = lengthA > 2000 ? [-(lengthA / 2 - MOUNT.sizeMm), 0, lengthA / 2 - MOUNT.sizeMm] : [-(lengthA / 2 - MOUNT.sizeMm), lengthA / 2 - MOUNT.sizeMm];
    for (const a of mounts) parts.push(box('mount', 'isolator', map(a, mountB, -MOUNT.heightMm / 2), size(MOUNT.sizeMm, MOUNT.sizeMm, MOUNT.heightMm)));
  }
  for (const a of [-endA, endA]) {
    parts.push(box('cross-member', 'steel', map(a, 0, (railTop + railBottom) / 2), size(RAIL.flangeMm, 2 * railB - RAIL.flangeMm, RAIL.depthMm)));
  }
  const legsA = railLength > MAX_SPAN_MM ? [-endA, 0, endA] : [-endA, endA];
  for (const a of legsA) {
    for (const b of [-railB, railB]) {
      if (railBottom - plinthTop > 1) {
        parts.push(box('leg', 'steel', map(a, b, (railBottom + plinthTop) / 2), size(LEG_MM, LEG_MM, railBottom - plinthTop)));
      }
      parts.push(box('plinth', 'concrete', map(a, b, -heightMm + plinth / 2), size(PLINTH.sizeMm, PLINTH.sizeMm, plinth)));
    }
  }
  const reachA = endA + PLINTH.sizeMm / 2;
  const reachB = railB + PLINTH.sizeMm / 2;
  return { parts, footprint: alongX ? rectangle(-reachA, -reachB, reachA, reachB) : rectangle(-reachB, -reachA, reachB, reachA) };
}

/**
 * A full roof curb with its adapter: the curb under the casing and, on the collars' face, as far out as the plenums
 * reach; a plenum per side opening, its down opening the opening's width by its height (the same area).
 */
function curbAdapterParts(unit: PackagedSupportUnit): { parts: PackagedSupportPart[]; footprint: Point2D[]; adapterOpenings: PackagedAdapterOpening[] } {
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
  const h = ROOF_CURB_HEIGHT_MM;
  const t = CURB_RAIL_MM;
  const z = -h / 2;
  const spanX = bounds.x1 - bounds.x0;
  const spanY = bounds.y1 - bounds.y0;
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cy = (bounds.y0 + bounds.y1) / 2;
  const parts: PackagedSupportPart[] = [
    box('curb', 'galvanised-sheet', { x: cx, y: bounds.y0 + t / 2, z }, { x: spanX, y: t, z: h }),
    box('curb', 'galvanised-sheet', { x: cx, y: bounds.y1 - t / 2, z }, { x: spanX, y: t, z: h }),
    box('curb', 'galvanised-sheet', { x: bounds.x0 + t / 2, y: cy, z }, { x: t, y: spanY - 2 * t, z: h }),
    box('curb', 'galvanised-sheet', { x: bounds.x1 - t / 2, y: cy, z }, { x: t, y: spanY - 2 * t, z: h }),
  ];
  // The casing's own edge on the collars' face is carried by a curb rail across the curb too.
  const faceRail = face === 'front' ? { x: cx, y: depth / 2 - t / 2 } : face === 'back' ? { x: cx, y: -depth / 2 + t / 2 }
    : face === 'left' ? { x: -width / 2 + t / 2, y: cy } : { x: width / 2 - t / 2, y: cy };
  const acrossFace = face === 'front' || face === 'back';
  parts.push(box('curb', 'galvanised-sheet', { ...faceRail, z }, acrossFace ? { x: spanX - 2 * t, y: t, z: h } : { x: t, y: spanY - 2 * t, z: h }));
  const normal = face === 'front' ? { x: 0, y: 1 } : face === 'back' ? { x: 0, y: -1 } : face === 'left' ? { x: -1, y: 0 } : { x: 1, y: 0 };
  const adapterOpenings: PackagedAdapterOpening[] = [];
  for (const opening of side) {
    const top = opening.centre.z + opening.heightMm / 2 + ADAPTER_WALL_MM;
    const out = extension / 2;
    const centre = { x: opening.centre.x + normal.x * out, y: opening.centre.y + normal.y * out };
    const across = opening.widthMm + 2 * ADAPTER_WALL_MM;
    parts.push(box('adapter', 'galvanised-sheet', { ...centre, z: top / 2 }, acrossFace ? { x: across, y: extension, z: top } : { x: extension, y: across, z: top }));
    adapterOpenings.push({
      kind: opening.kind, centre: { ...centre, z: 0 },
      widthMm: acrossFace ? opening.widthMm : opening.heightMm,
      heightMm: acrossFace ? opening.heightMm : opening.widthMm,
      normal,
    });
  }
  return { parts, footprint: rectangle(bounds.x0, bounds.y0, bounds.x1, bounds.y1), adapterOpenings };
}

/**
 * The unit's support where it stands: the kind asked for (else the default there) and, for the frame, the height
 * asked for (not under the least it can be built to; else the rule's).
 */
export function packagedSupport(unit: PackagedSupportUnit, stand: PackagedStandKind, request: { kind?: unknown; heightMm?: unknown } = {}): PackagedSupport {
  const kind = resolvePackagedSupportKind(request.kind, unit.configuration, stand);
  const { width, depth } = unit.casing;
  if (kind === 'maker-curb') {
    // (A down-flow unit without the maker's curb in the data: a full curb under its casing, planning.)
    const { lengthMm, widthMm, heightMm, centreY } = unit.curb ?? { lengthMm: depth, widthMm: width, heightMm: ROOF_CURB_HEIGHT_MM, centreY: 0 };
    return {
      kind, heightMm, ruleHeightMm: heightMm, heightSource: unit.curb ? 'The maker\'s curb' : 'A 356 mm (14 in.) curb under the casing (planning: no maker\'s curb in the data)',
      minHeightMm: heightMm, adjustable: false,
      parts: [box('curb', 'galvanised-sheet', { x: 0, y: centreY, z: -heightMm / 2 }, { x: widthMm, y: lengthMm, z: heightMm })],
      footprint: rectangle(-widthMm / 2, centreY - lengthMm / 2, widthMm / 2, centreY + lengthMm / 2),
      adapterOpenings: [],
    };
  }
  if (kind === 'pad') {
    const x = width / 2 + PAD_OVERHANG_MM;
    const y = depth / 2 + PAD_OVERHANG_MM;
    return {
      kind: 'pad', heightMm: PAD_HEIGHT_MM, ruleHeightMm: PAD_HEIGHT_MM, heightSource: 'A level pad 150 mm beyond the casing (Carrier: slab mounting)',
      minHeightMm: PAD_HEIGHT_MM, adjustable: false,
      parts: [box('pad', 'concrete', { x: 0, y: 0, z: -PAD_HEIGHT_MM / 2 }, { x: 2 * x, y: 2 * y, z: PAD_HEIGHT_MM })],
      footprint: rectangle(-x, -y, x, y), adapterOpenings: [],
    };
  }
  if (kind === 'curb-adapter') {
    const made = curbAdapterParts(unit);
    return {
      kind, heightMm: ROOF_CURB_HEIGHT_MM, ruleHeightMm: ROOF_CURB_HEIGHT_MM, heightSource: 'A 356 mm (14 in.) curb, as the makers\' factory curbs; its flashing at least 203 mm above the roofing (NRCA)',
      minHeightMm: ROOF_CURB_HEIGHT_MM, adjustable: false, ...made,
    };
  }
  const rule = roofClearanceMm(Math.min(width, depth));
  const asked = typeof request.heightMm === 'number' && Number.isFinite(request.heightMm) ? request.heightMm : rule;
  const heightMm = Math.max(FRAME_MIN_HEIGHT_MM, Math.round(asked));
  return {
    kind, heightMm, ruleHeightMm: rule,
    heightSource: `${rule} mm clear for a unit ${Math.round(Math.min(width, depth))} mm wide (AHRI Guideline B, table 1); the authority may accept less`,
    minHeightMm: FRAME_MIN_HEIGHT_MM, adjustable: true, ...frameParts(unit, heightMm), adapterOpenings: [],
  };
}

/** A bill-of-materials row for a support (Part 4 lists them in the project's bill). */
export interface PackagedSupportBillRow {
  item: string;
  /** The item in a word or two, for a summary line. */
  short: string;
  quantity: number;
  unit: 'no.' | 'm' | 'm3' | 'kg' | 'm2';
}

/** Parallel flange channel 150 × 90 and square hollow section 100 × 100 × 5 (kg/m). */
const STEEL_KG_PER_M: Readonly<Record<'rail' | 'leg', number>> = { rail: 17.9, leg: 14.7 };

/** What the support is built from: counts, lengths, volumes, weights (planning quantities). */
export function packagedSupportBill(support: PackagedSupport): PackagedSupportBillRow[] {
  const count = (part: PackagedSupportPartKind) => support.parts.filter((piece) => piece.part === part).length;
  const volume = (part: PackagedSupportPartKind) => support.parts.filter((piece) => piece.part === part)
    .reduce((total, piece) => total + (piece.size.x * piece.size.y * piece.size.z) / 1e9, 0);
  // (A rail's or a curb rail's length is its longest side in plan; a leg's, its height.)
  const length = (parts: PackagedSupportPartKind[]) => support.parts.filter((piece) => parts.includes(piece.part))
    .reduce((total, piece) => total + (piece.part === 'leg' ? piece.size.z : Math.max(piece.size.x, piece.size.y)) / 1000, 0);
  const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
  switch (support.kind) {
    case 'plinths-frame': {
      const rails = length(['rail', 'cross-member']);
      const legs = length(['leg']);
      return [
        { item: 'Concrete plinth 400 × 400, cast on the slab, roofing turned up and sealed', short: 'plinths', quantity: count('plinth'), unit: 'no.' },
        { item: 'Concrete in plinths', short: 'concrete', quantity: round(volume('plinth'), 3), unit: 'm3' },
        { item: 'Galvanised steel channel 150 × 90 (rails and cross members)', short: 'channel', quantity: round(rails), unit: 'm' },
        ...(legs > 0 ? [{ item: 'Galvanised steel SHS 100 × 100 × 5 (legs)', short: 'legs', quantity: round(legs), unit: 'm' as const }] : []),
        { item: 'Steel in the frame', short: 'steel', quantity: round(rails * STEEL_KG_PER_M.rail + legs * STEEL_KG_PER_M.leg, 1), unit: 'kg' },
        { item: 'Anti-vibration mount', short: 'mounts', quantity: count('mount'), unit: 'no.' },
      ];
    }
    case 'curb-adapter':
      return [
        { item: `Full roof curb ${ROOF_CURB_HEIGHT_MM} mm high, flashed into the roof`, short: 'curb', quantity: round(length(['curb'])), unit: 'm' },
        { item: 'Horizontal-to-down adapter plenum, insulated', short: 'adapter plenums', quantity: count('adapter'), unit: 'no.' },
      ];
    case 'maker-curb':
      return [{ item: 'Roof curb (the maker\'s), flashed into the roof', short: 'curb', quantity: 1, unit: 'no.' }];
    case 'pad':
      return [{ item: `Concrete pad ${PAD_HEIGHT_MM} mm thick`, short: 'concrete', quantity: round(volume('pad'), 3), unit: 'm3' }];
  }
}
