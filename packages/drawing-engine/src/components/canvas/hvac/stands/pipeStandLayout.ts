/**
 * Pipe stands and portals (16 November 2026, part C4 of the packaged, rooftop and split plan). The runs that lie over
 * the surface a unit stands on rest on stands there, not on rods from a soffit:
 *  - a split system's refrigerant lines over its condensing unit's roof (or the ground beside it);
 *  - a rooftop or ground packaged unit's drain over its roof or the ground, to its roof drain or gully.
 * As site practice builds them (stands/pipeStandDetails.ts): an H-frame of galvanised 41 × 41 strut (two posts on
 * recycled-rubber feet, a strut across at the lines' underside) or, under a low run, the strut on a rubber block; a
 * clamp round each line (with an insulation insert round an insulated refrigerant line); a band of lines on one stand.
 * Spacing: copper as the soffit clips (refrigerantSupports.ts: 1.5 m to 19.05 mm OD, 2 m above), a band's smallest
 * line governing; PVC drains 1.2 m (IPC Table 308.5: 4 ft); the first and last stand of a stretch near its bends.
 * Stands keep off the units' supports and out of the portals. Where a split system's lines go down through the roof,
 * a pipe portal: an insulated curb flashed into the roof, its cap with a rubber boot clamped round each line.
 *
 * Derived from the routes, never stored: the 3D, the plan and the bill follow every edit. PURE.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { condensateInsulatedRadiusMm, isCondensatePipe, isSurfaceDrainNetworkId, readCondensatePipeSpec, SURFACE_DRAIN_NETWORK_PREFIX } from '../condensate/condensateTypes';
import type { DuctBomRow } from '../duct/ductBom';
import { packagedBaseTopMm } from '../packaged/packagedPlacement';
import { normalizePipeRouteNodes3d } from '../pipeRoute3d';
import { resolveRefrigerantPipeSpec } from '../refrigerantPipePairModel';
import { refrigerantClipSpacingMm } from '../refrigerantSupports';
import { isSplitLineElement } from '../split/splitLineMark';
import { condensingUnitStand } from '../split/splitUnitModel';

type V3 = { x: number; y: number; z: number };

export type StandSurfaceKind = 'roof' | 'ground';

/** A line held by a stand. */
export interface PipeStandClamp {
  elementId: string;
  service: 'refrigerant' | 'drain';
  /** Across the stand from its middle (mm, + to the left of its axis). */
  offsetMm: number;
  /** The line's centre height there (mm). */
  z: number;
  /** The line's outside (over its insulation, mm). */
  outerDiameterMm: number;
}

export interface PipeStand {
  id: string;
  /** The run it holds: a split system's lines (`split:SS-1`), a drain (`drain:<network>`). */
  group: string;
  surface: StandSurfaceKind;
  surfaceZ: number;
  /** Its strut's middle (plan), and the run's direction through it (plan, unit). */
  centre: Point2D;
  axis: Point2D;
  /** The strut across the run: its length and its top, under the lowest line (mm). */
  strutLengthMm: number;
  strutTopZ: number;
  /** An H-frame (a post at each end of the strut, each on a rubber foot), or the strut on a rubber block (low). */
  kind: 'h-frame' | 'block';
  clamps: PipeStandClamp[];
}

export interface PipePortal {
  id: string;
  group: string;
  surfaceZ: number;
  /** Its curb's plan box (mm). */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  heightMm: number;
  /** Each line through its cap. */
  pipes: Array<{ elementId: string; x: number; y: number; outerDiameterMm: number }>;
}

export interface PipeStandLayout {
  stands: PipeStand[];
  portals: PipePortal[];
}

/** Highest a run may lie over its surface and still stand on stands (mm): above it, it is held from what it rises to. */
const STAND_MAX_MM = 1500;
/** The strut (galvanised 41 × 41), the rubber feet, how far the strut runs past the outermost line, its least length. */
export const STRUT_MM = 41;
export const STAND_FOOT = { alongMm: 240, acrossMm: 160, heightMm: 70 } as const;
const STRUT_BEYOND_MM = 75;
const LEAST_STRUT_MM = 300;
/** Under this much post the strut sits on a rubber block instead (mm). */
const LEAST_POST_MM = 40;
/** The first and last stand of a stretch: near its bends, but on its straight (mm). */
const NEAR_BEND_MM = 300;
const LEAST_FROM_END_MM = 150;
/** A clamp keeps this far onto a line's straight (mm). */
const CLAMP_ON_STRAIGHT_MM = 100;
/** Lines this near side by side share stands (mm). */
const BAND_MM = 600;
/** A stand in the way of a support or a portal moves along its run by this much at a time (mm). */
const SHIFT_STEP_MM = 50;
/** A stretch's fall still held on stands (a drain's slope, as a part of its length). */
const MAX_FALL = 0.05;
/** PVC drains on stands (IPC Table 308.5: 4 ft, horizontal). */
const PVC_SPACING_MM = 1200;
/** A pipe portal: its curb's height over the roof (the roofing turned up it: 200 mm, 8 in.), its clearance round each
 * line, its least side, and the lines one portal takes (mm). */
export const PORTAL_HEIGHT_MM = 200;
const PORTAL_CLEAR_MM = 75;
const LEAST_PORTAL_MM = 300;
const PORTAL_CLUSTER_MM = 600;

export const PIPE_STAND_SPACING_BASIS = 'Copper 1.5 m to Ø19.05 OD, 2 m above (as the soffit clips); PVC 1.2 m (IPC Table 308.5, 4 ft); the first and last of a stretch near its bends';

const leftOf = (d: Point2D): Point2D => ({ x: -d.y + 0, y: d.x + 0 });
const minus = (a: Point2D, b: Point2D): Point2D => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y;
const cross = (a: Point2D, b: Point2D) => a.x * b.y - a.y * b.x;

/** A run over a surface: its line, the surface, its group and its stand spacing. */
interface StandRun {
  element: HvacElement;
  nodes: V3[];
  radiusMm: number;
  surface: StandSurfaceKind;
  surfaceZ: number;
  group: string;
  service: 'refrigerant' | 'drain';
  spacingMm: number;
  /** A split system's line, going down through the roof by a portal. */
  portal: boolean;
}

/** The runs that lie over a surface a unit stands on: split systems' lines, rooftop and ground units' drains. */
function standRuns(scene: readonly HvacElement[]): StandRun[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  const runs: StandRun[] = [];
  for (const element of scene) {
    if (isSplitLineElement(element)) {
      const mark = element.properties.splitLine as { tag: string; condensingUnitId?: unknown };
      const cu = typeof mark.condensingUnitId === 'string' ? byId.get(mark.condensingUnitId) : undefined;
      const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
      if (!cu || cu.type !== 'condensing-unit' || nodes.length < 2) continue;
      const surface = condensingUnitStand(cu);
      runs.push({
        element, nodes, radiusMm: resolveRefrigerantPipeSpec(element.properties).outerDiameterMm / 2, surface, surfaceZ: packagedBaseTopMm(cu),
        group: `split:${mark.tag}`, service: 'refrigerant', spacingMm: refrigerantClipSpacingMm(element), portal: surface === 'roof',
      });
      continue;
    }
    if (isCondensatePipe(element)) {
      const networkId = (element.properties.condensateNetwork as { networkId?: unknown } | undefined)?.networkId;
      if (typeof networkId !== 'string' || !isSurfaceDrainNetworkId(networkId)) continue;
      // (A packaged unit's drain over its roof or the ground; an air handler's runs on its plant room's floor.)
      const unit = byId.get(networkId.slice(SURFACE_DRAIN_NETWORK_PREFIX.length));
      const spec = readCondensatePipeSpec(element);
      if (!unit || unit.type !== 'packaged-ac' || spec.routeNodes3d.length < 2) continue;
      runs.push({
        element, nodes: spec.routeNodes3d, radiusMm: condensateInsulatedRadiusMm(spec), surface: unit.properties.packagedStand === 'ground' ? 'ground' : 'roof',
        surfaceZ: packagedBaseTopMm(unit), group: `drain:${networkId}`, service: 'drain', spacingMm: PVC_SPACING_MM, portal: false,
      });
    }
  }
  return runs;
}

/** A straight stretch of a run over its surface, level or falling: its nodes, its plan direction and length. */
interface Stretch {
  run: StandRun;
  nodes: V3[];
  axis: Point2D;
  lengthMm: number;
}

function stretchesOf(run: StandRun): Stretch[] {
  const out: Stretch[] = [];
  const nodes = run.nodes;
  let index = 1;
  while (index < nodes.length) {
    const a = nodes[index - 1]!;
    const b = nodes[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1 || Math.abs(b.z - a.z) > MAX_FALL * length + 1) { index += 1; continue; }
    const axis = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    let end = index;
    while (end + 1 < nodes.length) {
      const p = nodes[end]!;
      const q = nodes[end + 1]!;
      const next = Math.hypot(q.x - p.x, q.y - p.y);
      if (next < 1 || Math.abs(q.z - p.z) > MAX_FALL * next + 1 || (q.x - p.x) * axis.x + (q.y - p.y) * axis.y < next * (1 - 1e-6)) break;
      end += 1;
    }
    const stretch = nodes.slice(index - 1, end + 1);
    const lowest = Math.min(...stretch.map((node) => node.z)) - run.surfaceZ;
    const highest = Math.max(...stretch.map((node) => node.z)) - run.surfaceZ;
    // Over its surface (clear of it), and low enough to stand on it; not the stub out of (or into) a unit's
    // connection: the unit and the riser beyond it hold that.
    const stub = index - 1 === 0 || end === nodes.length - 1;
    if (!stub && lowest > run.radiusMm - 1 && highest <= STAND_MAX_MM) {
      out.push({ run, nodes: stretch, axis, lengthMm: Math.hypot(stretch[stretch.length - 1]!.x - stretch[0]!.x, stretch[stretch.length - 1]!.y - stretch[0]!.y) });
    }
    index = end + 1;
  }
  return out;
}

/** A stretch's centre height where its line passes `at` (plan, on its line): along its nodes. */
function heightAlong(stretch: Stretch, at: Point2D): number {
  const first = stretch.nodes[0]!;
  const along = dot(minus(at, first), stretch.axis);
  let walked = 0;
  for (let index = 1; index < stretch.nodes.length; index += 1) {
    const a = stretch.nodes[index - 1]!;
    const b = stretch.nodes[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (along <= walked + length || index === stretch.nodes.length - 1) {
      const t = length > 0 ? Math.max(0, Math.min(1, (along - walked) / length)) : 0;
      return a.z + (b.z - a.z) * t;
    }
    walked += length;
  }
  return first.z;
}

/** Stretches of one group side by side (parallel, within a band, overlapping along it): they share stands. */
function bundlesOf(stretches: readonly Stretch[]): Stretch[][] {
  const parent = stretches.map((_, index) => index);
  const find = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]!]!;
    return index;
  };
  for (let i = 0; i < stretches.length; i += 1) {
    for (let j = i + 1; j < stretches.length; j += 1) {
      const a = stretches[i]!;
      const b = stretches[j]!;
      if (a.run.group !== b.run.group || Math.abs(cross(a.axis, b.axis)) > 0.01) continue;
      const origin = a.nodes[0]!;
      if (Math.abs(dot(minus(b.nodes[0]!, origin), leftOf(a.axis))) > BAND_MM) continue;
      const ends = [dot(minus(b.nodes[0]!, origin), a.axis), dot(minus(b.nodes[b.nodes.length - 1]!, origin), a.axis)];
      if (Math.min(a.lengthMm, Math.max(...ends)) - Math.max(0, Math.min(...ends)) <= 0) continue;
      parent[find(i)] = find(j);
    }
  }
  const bundles = new Map<number, Stretch[]>();
  stretches.forEach((stretch, index) => {
    const root = find(index);
    bundles.set(root, [...(bundles.get(root) ?? []), stretch]);
  });
  return [...bundles.values()];
}

interface PlanBox { minX: number; minY: number; maxX: number; maxY: number; surfaceZ?: number }
const overlapsBox = (a: PlanBox, b: PlanBox) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
/** A unit's box blocks the stands on its own surface only (one on the ground does not block the roof over it). */
const SAME_SURFACE_MM = 500;

/** What a stand may not stand on: the units standing on a surface, their supports reaching 300 mm past them. */
function unitBoxes(scene: readonly HvacElement[]): PlanBox[] {
  return scene.filter((element) => element.type === 'packaged-ac' || element.type === 'condensing-unit').map((element) => {
    const grow = 300;
    const c = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
    const r = ((element.rotation ?? 0) * Math.PI) / 180;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const local = { x: sx! * (element.width / 2 + grow), y: sy! * (element.depth / 2 + grow) };
      return { x: c.x + local.x * Math.cos(r) - local.y * Math.sin(r), y: c.y + local.x * Math.sin(r) + local.y * Math.cos(r) };
    });
    return {
      minX: Math.min(...corners.map((p) => p.x)), minY: Math.min(...corners.map((p) => p.y)), maxX: Math.max(...corners.map((p) => p.x)), maxY: Math.max(...corners.map((p) => p.y)),
      surfaceZ: packagedBaseTopMm(element),
    };
  });
}

/** Where a split system's lines go down through the roof, a portal round them (each group's crossings, clustered). */
function portalsOf(runs: readonly StandRun[]): PipePortal[] {
  const crossings = runs.filter((run) => run.portal).flatMap((run) => {
    const out: Array<{ run: StandRun; x: number; y: number }> = [];
    for (let index = 1; index < run.nodes.length; index += 1) {
      const a = run.nodes[index - 1]!;
      const b = run.nodes[index]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) > 1) continue;
      if (Math.max(a.z, b.z) > run.surfaceZ + 1 && Math.min(a.z, b.z) < run.surfaceZ - 1) out.push({ run, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
    return out;
  });
  const portals: PipePortal[] = [];
  const taken = new Set<number>();
  for (let seed = 0; seed < crossings.length; seed += 1) {
    if (taken.has(seed)) continue;
    const cluster = [seed];
    taken.add(seed);
    for (let k = 0; k < cluster.length; k += 1) {
      const at = crossings[cluster[k]!]!;
      crossings.forEach((other, index) => {
        if (taken.has(index) || other.run.group !== at.run.group || Math.hypot(other.x - at.x, other.y - at.y) > PORTAL_CLUSTER_MM) return;
        taken.add(index);
        cluster.push(index);
      });
    }
    const members = cluster.map((index) => crossings[index]!);
    const box = {
      minX: Math.min(...members.map((m) => m.x - m.run.radiusMm - PORTAL_CLEAR_MM)), minY: Math.min(...members.map((m) => m.y - m.run.radiusMm - PORTAL_CLEAR_MM)),
      maxX: Math.max(...members.map((m) => m.x + m.run.radiusMm + PORTAL_CLEAR_MM)), maxY: Math.max(...members.map((m) => m.y + m.run.radiusMm + PORTAL_CLEAR_MM)),
    };
    const grow = (lo: number, hi: number) => (hi - lo >= LEAST_PORTAL_MM ? [lo, hi] : [(lo + hi) / 2 - LEAST_PORTAL_MM / 2, (lo + hi) / 2 + LEAST_PORTAL_MM / 2]);
    const [minX, maxX] = grow(box.minX, box.maxX);
    const [minY, maxY] = grow(box.minY, box.maxY);
    const group = members[0]!.run.group;
    portals.push({
      id: `${group}:portal:${portals.filter((portal) => portal.group === group).length + 1}`, group, surfaceZ: members[0]!.run.surfaceZ,
      minX: minX!, minY: minY!, maxX: maxX!, maxY: maxY!, heightMm: PORTAL_HEIGHT_MM,
      pipes: members.map((m) => ({ elementId: m.run.element.id, x: m.x, y: m.y, outerDiameterMm: 2 * m.run.radiusMm })),
    });
  }
  return portals;
}

/** The stands of a band of stretches: along it, each across every line it passes under. */
function bundleStands(bundle: readonly Stretch[], blocked: readonly PlanBox[], count: () => number): PipeStand[] {
  const reference = bundle[0]!;
  const axis = reference.axis;
  const across = leftOf(axis);
  const origin = reference.nodes[0]!;
  const spans = bundle.map((stretch) => {
    const a = dot(minus(stretch.nodes[0]!, origin), axis);
    const b = dot(minus(stretch.nodes[stretch.nodes.length - 1]!, origin), axis);
    return { stretch, lo: Math.min(a, b), hi: Math.max(a, b), offset: dot(minus(stretch.nodes[0]!, origin), across) };
  });
  const minLo = Math.min(...spans.map((span) => span.lo));
  const maxLo = Math.max(...spans.map((span) => span.lo));
  const minHi = Math.min(...spans.map((span) => span.hi));
  const maxHi = Math.max(...spans.map((span) => span.hi));
  const spacing = Math.min(...bundle.map((stretch) => stretch.run.spacingMm));
  // The first and last near the bends (past every line's own bend), the rest evenly between, no farther apart than the
  // spacing; a stretch too short for two ends' worth is held by its neighbours' stands.
  const start = Math.max(maxLo + LEAST_FROM_END_MM, minLo + NEAR_BEND_MM);
  const end = Math.min(minHi - LEAST_FROM_END_MM, maxHi - NEAR_BEND_MM);
  if (end < start) return [];
  const stationCount = Math.max(1, Math.ceil((end - start) / spacing) + 1);
  const stations = stationCount === 1 ? [(start + end) / 2] : Array.from({ length: stationCount }, (_, k) => start + ((end - start) * k) / (stationCount - 1));
  const gap = stationCount > 1 ? (end - start) / (stationCount - 1) : spacing;
  const stands: PipeStand[] = [];
  const surface = reference.run;
  for (const [index, station] of stations.entries()) {
    // Where it may go if something is in its way (a unit's support, a portal): an end stand inward by up to half its
    // gap, a middle one within the spacing's slack, so no gap grows past the spacing; a lone stand either way.
    const first = index === 0;
    const last = index === stations.length - 1;
    const room = first && last ? spacing / 2 : first || last ? gap / 2 : Math.max(0, spacing - gap);
    const shifts = [0];
    for (let step = SHIFT_STEP_MM; step <= room + 1e-6; step += SHIFT_STEP_MM) {
      if (!first || last) shifts.push(-step);
      if (!last || first) shifts.push(step);
    }
    for (const shift of shifts) {
      const stand = standAt(station + shift);
      if (stand) {
        stands.push({ ...stand, id: `${surface.group}:stand:${count()}` });
        break;
      }
    }
  }
  return stands;

  /** The stand at a station, if it holds a line there and nothing is in its way. */
  function standAt(station: number): PipeStand | null {
    const held = spans.filter((span) => station >= span.lo + CLAMP_ON_STRAIGHT_MM - 1e-6 && station <= span.hi - CLAMP_ON_STRAIGHT_MM + 1e-6);
    if (!held.length) return null;
    const offsets = held.map((span) => span.offset);
    const middle = (Math.min(...offsets) + Math.max(...offsets)) / 2;
    const centre = { x: origin.x + axis.x * station + across.x * middle, y: origin.y + axis.y * station + across.y * middle };
    const clamps: PipeStandClamp[] = held.map((span) => {
      const at = { x: origin.x + axis.x * station + across.x * span.offset, y: origin.y + axis.y * station + across.y * span.offset };
      return {
        elementId: span.stretch.run.element.id, service: span.stretch.run.service, offsetMm: span.offset - middle,
        z: heightAlong(span.stretch, at), outerDiameterMm: 2 * span.stretch.run.radiusMm,
      };
    });
    const strutTopZ = Math.min(...clamps.map((clamp) => clamp.z - clamp.outerDiameterMm / 2));
    const reach = Math.max(...clamps.map((clamp) => Math.abs(clamp.offsetMm) + clamp.outerDiameterMm / 2));
    const strutLengthMm = Math.max(LEAST_STRUT_MM, 2 * (reach + STRUT_BEYOND_MM));
    // Its footprint: the strut's length across, a foot's along.
    const half = { along: STAND_FOOT.alongMm / 2, across: strutLengthMm / 2 };
    const footprint = {
      minX: centre.x - Math.abs(axis.x) * half.along - Math.abs(across.x) * half.across, maxX: centre.x + Math.abs(axis.x) * half.along + Math.abs(across.x) * half.across,
      minY: centre.y - Math.abs(axis.y) * half.along - Math.abs(across.y) * half.across, maxY: centre.y + Math.abs(axis.y) * half.along + Math.abs(across.y) * half.across,
    };
    if (blocked.some((box) => (box.surfaceZ === undefined || Math.abs(box.surfaceZ - surface.surfaceZ) < SAME_SURFACE_MM) && overlapsBox(footprint, box))) return null;
    const post = strutTopZ - STRUT_MM - STAND_FOOT.heightMm - surface.surfaceZ;
    return {
      id: '', group: surface.group, surface: surface.surface, surfaceZ: surface.surfaceZ,
      centre, axis: { ...axis }, strutLengthMm: Math.round(strutLengthMm), strutTopZ, kind: post >= LEAST_POST_MM ? 'h-frame' : 'block', clamps,
    };
  }
}

/** The stands and portals of every run over a roof or the ground, from the scene as it is. */
export function layoutPipeStands(scene: readonly HvacElement[]): PipeStandLayout {
  const runs = standRuns(scene);
  if (!runs.length) return { stands: [], portals: [] };
  const portals = portalsOf(runs);
  const blocked: PlanBox[] = [
    ...unitBoxes(scene),
    ...portals.map((portal) => ({ minX: portal.minX - 30, minY: portal.minY - 30, maxX: portal.maxX + 30, maxY: portal.maxY + 30 })),
  ];
  const counters = new Map<string, number>();
  const stands: PipeStand[] = [];
  const groups = [...new Set(runs.map((run) => run.group))].sort();
  for (const group of groups) {
    const stretches = runs.filter((run) => run.group === group).flatMap(stretchesOf);
    for (const bundle of bundlesOf(stretches)) {
      stands.push(...bundleStands(bundle, blocked, () => {
        const next = (counters.get(group) ?? 0) + 1;
        counters.set(group, next);
        return next;
      }));
    }
  }
  return { stands, portals };
}

/** The elements whose level stretches stand on stands: a split system's lines over its roof or the ground. */
export function runsOnStands(scene: readonly HvacElement[]): Set<string> {
  return new Set(standRuns(scene).map((run) => run.element.id));
}

/** The bill: the stands by kind, their strut, the clamps by line, the portals and their boots. */
export function pipeStandBomRows(layout: PipeStandLayout): DuctBomRow[] {
  const rows: DuctBomRow[] = [];
  const frames = layout.stands.filter((stand) => stand.kind === 'h-frame');
  const blocks = layout.stands.filter((stand) => stand.kind === 'block');
  const where = (stands: readonly PipeStand[]) => (stands.every((stand) => stand.surface === 'ground') ? 'on the ground' : stands.every((stand) => stand.surface === 'roof') ? 'on the roof' : 'on the roof and ground');
  if (frames.length) {
    rows.push({ category: 'Supports', description: `Pipe stand ${where(frames)}, H-frame: two recycled-rubber feet, two galvanised 41 × 41 strut posts, a strut across`, size: '41 × 41', quantity: frames.length, unit: 'no.', basis: PIPE_STAND_SPACING_BASIS });
  }
  if (blocks.length) {
    rows.push({ category: 'Supports', description: `Pipe stand ${where(blocks)}, low: a recycled-rubber block with a galvanised 41 × 41 strut on it`, size: '41 × 41', quantity: blocks.length, unit: 'no.', basis: PIPE_STAND_SPACING_BASIS });
  }
  if (layout.stands.length) {
    const strutMm = layout.stands.reduce((total, stand) => total + stand.strutLengthMm
      + (stand.kind === 'h-frame' ? 2 * Math.max(0, stand.strutTopZ - STRUT_MM - STAND_FOOT.heightMm - stand.surfaceZ) : 0), 0);
    rows.push({ category: 'Supports', description: 'Strut channel 41 × 41, hot-dip galvanised (the stands\' struts and posts)', size: '41 × 41', quantity: Math.round(strutMm / 100) / 10, unit: 'm', basis: 'Each stand: its strut across the lines, an H-frame\'s two posts' });
    const clamps = new Map<string, number>();
    for (const clamp of layout.stands.flatMap((stand) => stand.clamps)) {
      const key = `${clamp.service}|${Math.round(clamp.outerDiameterMm)}`;
      clamps.set(key, (clamps.get(key) ?? 0) + 1);
    }
    for (const [key, quantity] of [...clamps].sort()) {
      const [service, size] = key.split('|');
      rows.push({
        category: 'Supports', description: service === 'refrigerant' ? 'Pipe clamp on a stand\'s strut, an insulation insert round the insulated refrigerant line' : 'Pipe clamp on a stand\'s strut, round the drain',
        size: `Ø${size}`, quantity, unit: 'no.', basis: 'One per line at each stand',
      });
    }
  }
  if (layout.portals.length) {
    rows.push({ category: 'Supports', description: `Pipe portal: an insulated curb ${PORTAL_HEIGHT_MM} mm high flashed into the roof, its cap with a rubber boot round each line`, size: '', quantity: layout.portals.length, unit: 'no.', basis: 'Where a split system\'s lines go down through the roof' });
    rows.push({ category: 'Supports', description: 'Rubber boot with a stainless clamp, round a line through a portal\'s cap', size: '', quantity: layout.portals.reduce((total, portal) => total + portal.pipes.length, 0), unit: 'no.', basis: 'One per line' });
  }
  return rows;
}
