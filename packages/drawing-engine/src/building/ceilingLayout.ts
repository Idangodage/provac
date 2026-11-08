/**
 * What a ceiling looks like on the reflected ceiling plan and in 3D: its grid
 * (lay-in tiles), strips or board joints; the openings the cassettes and air
 * terminals sit in; and the access panels board and strip ceilings need under
 * the units and branch kits.
 *
 *  - Balanced grid: the tiles are centred so the cut tiles at opposite walls are
 *    equal, and at least half a tile wherever the room allows (practice: no
 *    slivers at the walls).
 *  - Access panels: one under each ducted unit at its control-box side (makers
 *    ask for at least 450 × 450 there; the control box sits with the piping, so
 *    the side the drain and pipes leave from), and 450 × 450 under each branch
 *    kit when asked. Cassettes need none: their panel is the access.
 * Pure.
 */
import type { HvacElement, Point2D } from '../types';

import type { ResolvedCeiling } from './buildingModel';
import { lineIntervals, pointInPolygon, type Polygon, type Ring } from './polygon2d';

export interface CeilingLine {
  a: Point2D;
  b: Point2D;
  /** Main runners of a tile grid draw a little heavier than cross tees. */
  major: boolean;
}

export interface CeilingOpening {
  elementId: string;
  ring: Ring;
}

export interface AccessPanel {
  /** A stable key: the element it serves and what for. */
  key: string;
  elementId: string;
  kind: 'unit' | 'branch-kit';
  center: Point2D;
  widthMm: number;
  depthMm: number;
  angleDeg: number;
  ring: Ring;
}

const BRANCH_KIT_PANEL_MM = 450;
/** How far an access panel sits in from the unit's edge (mm). */
const PANEL_INSET_MM = 50;

function frame(angleDeg: number): { u: Point2D; v: Point2D } {
  const a = (angleDeg * Math.PI) / 180;
  return { u: { x: Math.cos(a), y: Math.sin(a) }, v: { x: -Math.sin(a), y: Math.cos(a) } };
}

const dot = (p: Point2D, d: Point2D) => p.x * d.x + p.y * d.y;

/** Where a balanced grid puts its first line on an axis: centred on a line or on a tile, whichever leaves the wider border. */
function balancedOrigin(lo: number, hi: number, module: number): number {
  const centre = (lo + hi) / 2;
  const half = (hi - lo) / 2;
  const borderOnLine = ((half % module) + module) % module;
  const borderOnTile = (((half - module / 2) % module) + module) % module;
  return borderOnLine >= borderOnTile ? centre : centre + module / 2;
}

/** Lines across one axis of the frame, every `module`, clipped to the zone. */
function linesAcross(zone: Polygon, along: Point2D, across: Point2D, module: number, origin: number, lo: number, hi: number, major: boolean, limit: number): CeilingLine[] {
  if (module <= 0) return [];
  const out: CeilingLine[] = [];
  const first = Math.ceil((lo - origin) / module);
  const last = Math.floor((hi - origin) / module);
  if (last - first > limit) return out;
  for (let k = first; k <= last; k += 1) {
    const s = origin + k * module;
    if (s <= lo + 1 || s >= hi - 1) continue;
    const base = { x: across.x * s, y: across.y * s };
    for (const [t0, t1] of lineIntervals(base, along, zone)) {
      out.push({ a: { x: base.x + along.x * t0, y: base.y + along.y * t0 }, b: { x: base.x + along.x * t1, y: base.y + along.y * t1 }, major });
    }
  }
  return out;
}

/** The grid, strip or joint lines of a ceiling zone (none for an open ceiling). `limit` caps lines per direction. */
export function ceilingLines(ceiling: Pick<ResolvedCeiling, 'part' | 'system'>, zone: Polygon, limit = 400): CeilingLine[] {
  const module = ceiling.system.moduleMm;
  if (!module || ceiling.part.system === 'open') return [];
  const { u, v } = frame(ceiling.part.grid.angleDeg);
  const outer = zone[0] ?? [];
  if (outer.length < 3) return [];
  const us = outer.map((point) => dot(point, u));
  const vs = outer.map((point) => dot(point, v));
  const uLo = Math.min(...us);
  const uHi = Math.max(...us);
  const vLo = Math.min(...vs);
  const vHi = Math.max(...vs);
  const offset = ceiling.part.grid.offset;
  const [mu, mv] = module;
  const origin = (lo: number, hi: number, m: number, shift: number) => (ceiling.part.grid.layout === 'balanced' ? balancedOrigin(lo, hi, m) : lo) + shift;
  const ou = dot(offset, u);
  const ov = dot(offset, v);
  if (ceiling.part.system === 'strip') {
    // Strips run along u: their joints are lines along u, a strip's width apart across.
    return linesAcross(zone, u, v, mu, origin(vLo, vHi, mu, ov), vLo, vHi, false, limit);
  }
  // Tile grids: main runners across u every mu (lines along v), cross tees every mv; boards: joints alike.
  return [
    ...linesAcross(zone, v, u, mu, origin(uLo, uHi, mu, ou), uLo, uHi, true, limit),
    ...linesAcross(zone, u, v, mv, origin(vLo, vHi, mv, ov), vLo, vHi, false, limit),
  ];
}

function rectRing(center: Point2D, width: number, depth: number, angleDeg: number): Ring {
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = (sx! * width) / 2;
    const y = (sy! * depth) / 2;
    return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos };
  });
}

function centerOf(element: Pick<HvacElement, 'position' | 'width' | 'depth'>): Point2D {
  return { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
}

const FLUSH_TYPES = new Set<HvacElement['type']>(['ceiling-cassette-ac', 'diffuser', 'return-grille']);

/** Where cassettes and air terminals cut the ceiling (their face, inside the zone). */
export function ceilingOpenings(zone: Polygon, elements: readonly HvacElement[]): CeilingOpening[] {
  const out: CeilingOpening[] = [];
  for (const element of elements) {
    if (!FLUSH_TYPES.has(element.type) || element.width <= 0 || element.depth <= 0) continue;
    const ring = rectRing(centerOf(element), element.width, element.depth, element.rotation ?? 0);
    if (ring.every((point) => pointInPolygon(point, zone))) out.push({ elementId: element.id, ring });
  }
  return out;
}

/**
 * The unit's side its control box is on, in its own frame (unit vector along +x,
 * −x, +y or −y): the side its drain or pipes leave from, else its +x side.
 */
export type ControlSide = (element: HvacElement) => Point2D | null;

/** The access panels a board or strip ceiling needs in this zone. */
export function accessPanels(
  ceiling: Pick<ResolvedCeiling, 'part' | 'system'>,
  zone: Polygon,
  elements: readonly HvacElement[],
  controlSide: ControlSide = () => null,
): AccessPanel[] {
  if (!ceiling.system.needsAccessPanels) return [];
  const out: AccessPanel[] = [];
  for (const element of elements) {
    if (element.type === 'ducted-ac' && element.width > 0 && element.depth > 0) {
      const center = centerOf(element);
      if (!pointInPolygon(center, zone)) continue;
      const angle = element.rotation ?? 0;
      const panel = ceiling.part.access.unitPanel;
      const own = panel === 'unit';
      const size = panel === 'unit' ? 0 : panel;
      const width = own ? element.width + 2 * PANEL_INSET_MM : Math.min(size, element.width);
      const depth = own ? element.depth + 2 * PANEL_INSET_MM : Math.min(size, element.depth);
      let local = { x: 0, y: 0 };
      if (!own) {
        const side = controlSide(element) ?? { x: 1, y: 0 };
        local = Math.abs(side.x) >= Math.abs(side.y)
          ? { x: Math.sign(side.x || 1) * Math.max(0, element.width / 2 - width / 2 - PANEL_INSET_MM), y: 0 }
          : { x: 0, y: Math.sign(side.y) * Math.max(0, element.depth / 2 - depth / 2 - PANEL_INSET_MM) };
      }
      const a = (angle * Math.PI) / 180;
      const panelCenter = { x: center.x + local.x * Math.cos(a) - local.y * Math.sin(a), y: center.y + local.x * Math.sin(a) + local.y * Math.cos(a) };
      out.push({
        key: `unit:${element.id}`, elementId: element.id, kind: 'unit', center: panelCenter, widthMm: width, depthMm: depth, angleDeg: angle,
        ring: rectRing(panelCenter, width, depth, angle),
      });
    } else if (element.type === 'refrigerant-branch-kit' && ceiling.part.access.branchKits) {
      const center = centerOf(element);
      if (!pointInPolygon(center, zone)) continue;
      out.push({
        key: `kit:${element.id}`, elementId: element.id, kind: 'branch-kit', center, widthMm: BRANCH_KIT_PANEL_MM, depthMm: BRANCH_KIT_PANEL_MM,
        angleDeg: element.rotation ?? 0, ring: rectRing(center, BRANCH_KIT_PANEL_MM, BRANCH_KIT_PANEL_MM, element.rotation ?? 0),
      });
    }
  }
  return out;
}
