/**
 * A split system's two units in their local frames (origin at the footprint's centre, x along the element's width, y
 * its depth with +y its front, z up from its base), from the makers' data (data/splitSystemSpecifications.ts):
 *
 *  - the air handler, standing upright (its fan outlets on top, its return low in its front, its coil's connections
 *    on its right side, its drain low on its left) on a plant-room floor, on a pad and isolators; or lying on its left
 *    side, hung from the structure on rods with spring hangers (the outlets then at its -x end, the connections on
 *    top, the drain underneath, the return still in its front): the 40RUM's multi-position arrangements;
 *  - the condensing unit: its fans on top, its coil round its sides, its service valves on one side, standing on the
 *    supports a packaged unit stands on (packaged/packagedSupport.ts), on a roof or the ground.
 *
 * A unit drawn to another size keeps the maker's positions in proportion. PURE.
 */
import {
  SPLIT_AIR_HANDLERS,
  SPLIT_CONDENSING_UNITS,
  splitPairFor,
  type SplitAirHandlerSpecification,
  type SplitArrangement,
  type SplitCondensingUnitSpecification,
  type SplitSystemPair,
} from '../../../../data/splitSystemSpecifications';
import type { HvacElement } from '../../../../types';
import { packagedSupport, type PackagedStandKind, type PackagedSupport, type PackagedSupportUnit } from '../packaged/packagedSupport';

type V3 = { x: number; y: number; z: number };
type UnitShape = Pick<HvacElement, 'width' | 'depth' | 'height' | 'properties'>;

/** An opening on a face of the air handler: its centre on the face, its outward normal, along-face and other size. */
export interface AirHandlerOpening {
  kind: 'supply' | 'return';
  centre: V3;
  normal: V3;
  /** Its size: across (horizontal on a side face; along x on the top) and the other way (mm). */
  widthMm: number;
  heightMm: number;
}

/** A refrigerant circuit's two stubs on the air handler (or service valves on the condensing unit). */
export interface SplitCircuitConnection {
  circuit: 1 | 2;
  suction: V3;
  liquid: V3;
  /** The outward normal of the face they come out of. */
  normal: V3;
  suctionOdMm: number;
  liquidOdMm: number;
}

export interface AirHandlerModel {
  spec: SplitAirHandlerSpecification | null;
  pair: SplitSystemPair | null;
  arrangement: SplitArrangement;
  casing: { width: number; depth: number; height: number };
  supplyOutlets: AirHandlerOpening[];
  returnOpening: AirHandlerOpening;
  connections: SplitCircuitConnection[];
  drain: { centre: V3; normal: V3; diameterMm: number };
  /** Upright: its pad and isolators (as a packaged unit's on the ground). On its side: none (it hangs). */
  support: PackagedSupport | null;
  /**
   * On its side: hung on a trapeze, a galvanised strut channel under each end of it, each end of each channel on a
   * threaded rod beside the casing up to the structure with a spring hanger in it. The rods' plan points (the
   * element's frame, as it lies, in either model).
   */
  hangers: Array<{ x: number; y: number }>;
  /** The trapeze channels under it (on its side): each across its depth at x, and its length (mm). */
  trapeze: Array<{ x: number; lengthMm: number }>;
  airflowLs: number;
  maxEspPa: number | null;
  circuits: 1 | 2;
}

export interface CondensingUnitModel {
  spec: SplitCondensingUnitSpecification | null;
  pair: SplitSystemPair | null;
  casing: { width: number; depth: number; height: number };
  fans: Array<{ x: number; y: number; diameterMm: number }>;
  /** The faces the coil takes its air in through (louvred), each over its span outside the compartment. */
  coilFaces: Array<'front' | 'back' | 'left' | 'right'>;
  /**
   * The compressor and control compartment, at one end of its longer side (its valves' end, else the front), behind
   * solid access panels: along `axis` from `from` to `to` (local mm).
   */
  compartment: { axis: 'x' | 'y'; from: number; to: number };
  valves: SplitCircuitConnection[];
  support: PackagedSupport;
  circuits: 1 | 2;
}

/** A split unit's refrigerant stub where it stands (mm): a service valve's or a coil connection's, its outward normal. */
export interface SplitPipeSocket {
  circuit: 1 | 2;
  /** The line it takes: the suction (a refrigerant pipe's gas line) or the liquid. */
  line: 'suction' | 'liquid';
  point: V3;
  normal: V3;
}

/** A split unit's stubs in world terms (its valves, or its coil's connections, as it is turned); none for other elements. */
export function splitUnitPipeSockets(element: Pick<HvacElement, 'type' | 'position' | 'width' | 'depth' | 'height' | 'elevation' | 'rotation' | 'properties'>): SplitPipeSocket[] {
  const stubs = element.type === 'condensing-unit' ? condensingUnitModel(element).valves
    : element.type === 'air-handler' ? airHandlerModel(element).connections : null;
  if (!stubs) return [];
  const turnDeg = ((element.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(turnDeg);
  const sin = Math.sin(turnDeg);
  const cx = element.position.x + element.width / 2;
  const cy = element.position.y + element.depth / 2;
  const turn = (p: V3): V3 => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos, z: p.z });
  return stubs.flatMap((stub) => (['suction', 'liquid'] as const).map((line): SplitPipeSocket => {
    const local = turn(stub[line]);
    return { circuit: stub.circuit, line, point: { x: cx + local.x, y: cy + local.y, z: element.elevation + local.z }, normal: turn(stub.normal) };
  }));
}

/** The structure a hung air handler hangs from (mm above the floor), as its card recorded it when it was hung. */
export function airHandlerHangSoffitMm(element: Pick<HvacElement, 'properties'>): number | null {
  const recorded = element.properties?.splitHangSoffitMm;
  return typeof recorded === 'number' && Number.isFinite(recorded) ? recorded : null;
}

/** How an air handler is set, as its properties record it (upright by default). */
export function airHandlerArrangement(element: Pick<HvacElement, 'properties'>): SplitArrangement {
  return element.properties?.splitArrangement === 'horizontal' ? 'horizontal' : 'vertical';
}

export function splitAirHandlerSpecFor(element: Pick<HvacElement, 'properties'>): SplitAirHandlerSpecification | null {
  const code = element.properties?.modelCode;
  return typeof code === 'string' ? SPLIT_AIR_HANDLERS[code] ?? null : null;
}

export function splitCondensingUnitSpecFor(element: Pick<HvacElement, 'properties'>): SplitCondensingUnitSpecification | null {
  const code = element.properties?.modelCode;
  return typeof code === 'string' ? SPLIT_CONDENSING_UNITS[code] ?? null : null;
}

/** The upright casing of an air handler: its spec's, else the element's own (upright, or turned back from its side). */
function uprightCasing(element: UnitShape, spec: SplitAirHandlerSpecification | null, arrangement: SplitArrangement) {
  if (spec) return { ...spec.casingMm };
  return arrangement === 'horizontal'
    ? { width: Math.max(1, element.height), depth: Math.max(1, element.depth), height: Math.max(1, element.width) }
    : { width: Math.max(1, element.width), depth: Math.max(1, element.depth), height: Math.max(1, element.height) };
}

/**
 * The element's size for an air handler in an arrangement: upright, its casing as it stands; on its left side, its
 * height lies along x, its width stands up.
 */
export function airHandlerElementSize(spec: Pick<SplitAirHandlerSpecification, 'casingMm'>, arrangement: SplitArrangement): { width: number; depth: number; height: number } {
  const { width, depth, height } = spec.casingMm;
  return arrangement === 'horizontal' ? { width: height, depth, height: width } : { width, depth, height };
}

/** The air handler's weight its isolators carry (kg): the maker's, else 9 kg per kW (planning). */
function airHandlerWeight(spec: SplitAirHandlerSpecification | null, element: UnitShape): PackagedSupport['weight'] {
  if (spec) return { kg: spec.weightKg.value, basis: spec.weightKg.basis === 'published' ? 'published' : 'planning' };
  const kw = typeof element.properties?.capacityKw === 'number' ? element.properties.capacityKw : null;
  return kw ? { kg: Math.round(kw * 9), basis: 'planning' } : null;
}

/**
 * Laying an upright air handler on its left side: a point (upright frame) to where it is lying (its height then
 * along x, its width up), a direction likewise, and a box's size.
 */
export function airHandlerLay(upright: { width: number; height: number }, arrangement: SplitArrangement) {
  const { width: W, height: H } = upright;
  const horizontal = arrangement === 'horizontal';
  return {
    point: (p: V3): V3 => (horizontal ? { x: H / 2 - p.z, y: p.y, z: p.x + W / 2 } : p),
    direction: (n: V3): V3 => (horizontal ? { x: -n.z, y: n.y, z: n.x } : n),
    size: (s: V3): V3 => (horizontal ? { x: s.z, y: s.y, z: s.x } : s),
  };
}

/** The air handler as it stands upright (its own frame), whatever its arrangement: what its details are drawn in. */
export function airHandlerUprightModel(element: UnitShape): AirHandlerModel {
  return airHandlerModelIn(element, 'vertical');
}

export function airHandlerModel(element: UnitShape): AirHandlerModel {
  return airHandlerModelIn(element, airHandlerArrangement(element));
}

function airHandlerModelIn(element: UnitShape, frame: SplitArrangement): AirHandlerModel {
  const spec = splitAirHandlerSpecFor(element);
  const arrangement = airHandlerArrangement(element);
  const upright = uprightCasing(element, spec, arrangement);
  const { width: W, depth: D, height: H } = upright;
  // Upright positions (origin at the footprint centre, z up from the base), turned for the frame asked for.
  const laid = airHandlerLay(upright, frame);
  const lay = laid.point;
  const turn = laid.direction;
  const outlets = spec?.supplyOutlets ?? [{ centreX: W / 2, widthMm: Math.min(W * 0.4, 600), depthMm: Math.min(D * 0.55, 450) }];
  const outletDepth = (depthMm: number) => -D / 2 + 41 + depthMm / 2;
  const supplyOutlets = outlets.map((outlet): AirHandlerOpening => ({
    kind: 'supply',
    centre: lay({ x: -W / 2 + outlet.centreX, y: outletDepth(outlet.depthMm), z: H }),
    normal: turn({ x: 0, y: 0, z: 1 }),
    // (On top: across x, then along y. On its -x end: across y, then up z, the unit lying on its left side.)
    widthMm: frame === 'horizontal' ? outlet.depthMm : outlet.widthMm,
    heightMm: frame === 'horizontal' ? outlet.widthMm : outlet.depthMm,
  }));
  const back = spec?.returnOpening ?? { widthMm: W * 0.86, bottomMm: H * 0.13, heightMm: H * 0.31 };
  const returnOpening: AirHandlerOpening = {
    kind: 'return',
    centre: lay({ x: 0, y: D / 2, z: back.bottomMm + back.heightMm / 2 }),
    normal: { x: 0, y: 1, z: 0 },
    // Upright: across the front (x) by its height (z); on its side the opening's along-face size is along x (its height).
    widthMm: frame === 'horizontal' ? back.heightMm : back.widthMm,
    heightMm: frame === 'horizontal' ? back.widthMm : back.heightMm,
  };
  const circuits = spec?.circuits ?? 1;
  const suctionOdMm = spec?.connections.suctionOdMm ?? 22.23;
  const liquidOdMm = spec?.connections.liquidOdMm ?? 9.53;
  // The coil's stubs on the right side, near its front: circuit 1 low (the lower coil segment), circuit 2's a segment
  // above it (300 mm: an estimate, the IOM gives no positions), its liquid stub clear of circuit 1's insulated suction.
  const connections: SplitCircuitConnection[] = Array.from({ length: circuits }, (_, index): SplitCircuitConnection => {
    const z0 = index === 0 ? 195 : 495;
    return {
      circuit: (index + 1) as 1 | 2,
      liquid: lay({ x: W / 2, y: D / 2 - 110, z: z0 }),
      suction: lay({ x: W / 2, y: D / 2 - 110, z: z0 + 162 }),
      normal: turn({ x: 1, y: 0, z: 0 }),
      suctionOdMm, liquidOdMm,
    };
  });
  const drainSpec = spec?.drain ?? { diameterMm: 32, heightMm: 30, face: 'left' as const };
  const drainX = drainSpec.face === 'left' ? -W / 2 : W / 2;
  const drain = { centre: lay({ x: drainX, y: D / 2 - 90, z: drainSpec.heightMm + drainSpec.diameterMm / 2 }), normal: turn({ x: Math.sign(drainX), y: 0, z: 0 }), diameterMm: drainSpec.diameterMm };
  const casing = frame === 'horizontal' ? { width: H, depth: D, height: W } : { ...upright };
  const weight = airHandlerWeight(spec, element);
  const properties = element.properties ?? {};
  // Upright on a plant-room floor: a pad and isolators (on grade, the pad's neoprene by default).
  const support = arrangement === 'vertical'
    ? packagedSupport({ casing: upright, configuration: 'free-standing', curb: null, openings: [], weight }, 'ground', {
      kind: properties.packagedSupport, isolation: properties.packagedIsolation, deflectionMm: properties.packagedIsolationDeflectionMm,
    })
    : null;
  // On its side, its length (the upright height) along x: a trapeze channel under each end, inset from the end, the
  // rods beside the casing (clear of its sides by the channel's overhang).
  const trapeze = arrangement === 'horizontal'
    ? [-1, 1].map((sx) => ({ x: sx * (H / 2 - TRAPEZE_INSET_MM), lengthMm: D + 2 * TRAPEZE_OVERHANG_MM }))
    : [];
  const rodY = D / 2 + TRAPEZE_OVERHANG_MM - TRAPEZE_ROD_FROM_END_MM;
  const hangers = trapeze.flatMap((channel) => [{ x: channel.x, y: -rodY }, { x: channel.x, y: rodY }]);
  return {
    spec, pair: spec ? splitPairFor(spec.modelCode) : null, arrangement, casing, supplyOutlets, returnOpening, connections, drain,
    support, hangers, trapeze, airflowLs: spec?.airflow.nominalLs ?? 1000, maxEspPa: spec?.maxEspPa.value ?? null, circuits,
  };
}

/** A hung air handler's trapeze (mm): each channel this far in from an end, past the casing's sides, the rods in from its ends. */
const TRAPEZE_INSET_MM = 150;
const TRAPEZE_OVERHANG_MM = 110;
const TRAPEZE_ROD_FROM_END_MM = 40;
/** The trapeze's strut channel (41 x 41 mm, galvanised). */
export const TRAPEZE_STRUT_MM = 41;

/** Where a condensing unit stands, as its placement recorded it (not yet placed: on a roof). */
export function condensingUnitStand(element: Pick<HvacElement, 'properties'>): PackagedStandKind {
  return element.properties?.packagedStand === 'ground' ? 'ground' : 'roof';
}

/** The weight a condensing unit's isolators carry: the maker's (null: unknown). */
function condensingUnitWeight(spec: SplitCondensingUnitSpecification | null): PackagedSupport['weight'] {
  return spec ? { kg: spec.weightKg.value, basis: spec.weightKg.basis === 'published' ? 'published' : 'planning' } : null;
}

/** A condensing unit as its support sees it (packaged/packagedSupport.ts): a free-standing casing of its weight. */
export function condensingUnitSupportUnit(element: UnitShape): PackagedSupportUnit {
  const casing = { width: Math.max(1, element.width), depth: Math.max(1, element.depth), height: Math.max(1, element.height) };
  return { casing, configuration: 'free-standing', curb: null, openings: [], weight: condensingUnitWeight(splitCondensingUnitSpecFor(element)) };
}

export function condensingUnitModel(element: UnitShape): CondensingUnitModel {
  const spec = splitCondensingUnitSpecFor(element);
  const unit = condensingUnitSupportUnit(element);
  const { casing } = unit;
  const sy = spec ? casing.depth / spec.casingMm.depth : 1;
  const count = spec?.fans.count ?? 2;
  const diameterMm = spec?.fans.diameterMm ?? Math.min(660, Math.min(casing.width, casing.depth) * 0.5);
  // Two fans along the longer side; four, two by two.
  const fans: CondensingUnitModel['fans'] = count >= 4
    ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([fx, fy]) => ({ x: fx! * casing.width / 4, y: fy! * casing.depth / 4, diameterMm }))
    : casing.width >= casing.depth
      ? Array.from({ length: count }, (_, index) => ({ x: (-casing.width / 2) + (casing.width * (index + 0.5)) / count, y: 0, diameterMm }))
      : Array.from({ length: count }, (_, index) => ({ x: 0, y: (-casing.depth / 2) + (casing.depth * (index + 0.5)) / count, diameterMm }));
  const circuits = spec?.circuits ?? 1;
  const valveFace = spec?.serviceValves.face ?? 'right';
  // The compartment at the valves' end of a unit longer across its front, else at its front; the coil round the rest.
  const alongX = casing.width >= casing.depth;
  const compartmentMm = Math.round(Math.min(600, Math.max(350, 0.28 * Math.max(casing.width, casing.depth))));
  const compartment: CondensingUnitModel['compartment'] = alongX
    ? (valveFace === 'left' ? { axis: 'x', from: -casing.width / 2, to: -casing.width / 2 + compartmentMm } : { axis: 'x', from: casing.width / 2 - compartmentMm, to: casing.width / 2 })
    : { axis: 'y', from: casing.depth / 2 - compartmentMm, to: casing.depth / 2 };
  const coilFaces: CondensingUnitModel['coilFaces'] = alongX ? ['front', 'back', valveFace === 'left' ? 'right' : 'left'] : ['left', 'right', 'back'];
  const vx = valveFace === 'left' ? -casing.width / 2 : casing.width / 2;
  const valveZ = spec?.serviceValves.heightMm ?? 280;
  const valves: SplitCircuitConnection[] = Array.from({ length: circuits }, (_, index): SplitCircuitConnection => {
    const y = casing.depth / 2 - (150 + index * 155) * sy;
    return {
      circuit: (index + 1) as 1 | 2,
      suction: { x: vx, y, z: valveZ + 136 },
      liquid: { x: vx, y: y - 60, z: valveZ },
      normal: { x: Math.sign(vx), y: 0, z: 0 },
      suctionOdMm: spec?.serviceValves.suctionOdMm ?? 28.58,
      liquidOdMm: spec?.serviceValves.liquidOdMm ?? 9.53,
    };
  });
  const properties = element.properties ?? {};
  const support = packagedSupport(unit, condensingUnitStand(element), {
    kind: properties.packagedSupport, heightMm: properties.packagedSupportHeightMm,
    isolation: properties.packagedIsolation, deflectionMm: properties.packagedIsolationDeflectionMm,
  });
  return { spec, pair: spec ? splitPairFor(spec.modelCode) : null, casing, fans, coilFaces, compartment, valves, support, circuits };
}
