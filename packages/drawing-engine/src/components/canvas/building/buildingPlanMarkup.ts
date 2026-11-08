/**
 * The building's top on the plan, drafted as an architect would: roofs and
 * slabs are above the cut plane, so their outlines are dashed (eaves and slab
 * edges), ridges, hips and valleys dash-dotted, each roof face with its slope
 * arrow and pitch; beams as dashed double lines. Ceilings make the reflected
 * ceiling plan: a faint tile grid, strips or board joints, access panels (a
 * square with its diagonals) and the ceiling level per zone. The void map
 * shades the usable depth over the ceilings.
 * Geometry is in model millimetres (the overlay's group carries the view);
 * strokes and text keep their screen size.
 * Pure.
 */
import { roofCovering, SLAB_COLORS } from '../../../building/buildingCatalog';
import type { ResolvedCeiling, ResolvedRoof, ResolvedSlab, VoidGrid } from '../../../building/buildingModel';
import { labelPoint } from '../../../building/buildingOutline';
import { accessPanels, ceilingLines, ceilingOpenings, type ControlSide } from '../../../building/ceilingLayout';
import { interiorPoint, type Polygon } from '../../../building/polygon2d';
import type { HvacElement, Point2D } from '../../../types';

export interface BuildingPlanStyle {
  /** Screen pixels per model millimetre. */
  k: number;
  selected: boolean;
}

const SELECTED = '#0284c7';
const f = (value: number) => (Math.round(value * 100) / 100).toString();

function ringPath(ring: readonly Point2D[]): string {
  return ring.length ? `M${ring.map((point) => `${f(point.x)} ${f(point.y)}`).join(' L')} Z` : '';
}

export function polygonsPath(polygons: readonly Polygon[]): string {
  return polygons.map((polygon) => polygon.map(ringPath).join(' ')).join(' ');
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Text that keeps its screen size, with a white halo so it reads over lines. */
function text(at: Point2D, value: string, k: number, options: { size?: number; color?: string; weight?: number; anchor?: 'start' | 'middle' | 'end'; rotateDeg?: number } = {}): string {
  const size = (options.size ?? 10) / Math.max(k, 1e-9);
  const rotate = options.rotateDeg ? ` transform="rotate(${f(options.rotateDeg)} ${f(at.x)} ${f(at.y)})"` : '';
  const common = `x="${f(at.x)}" y="${f(at.y)}" font-size="${f(size)}" font-family="Inter, ui-sans-serif, system-ui, sans-serif" text-anchor="${options.anchor ?? 'middle'}" dominant-baseline="middle"${rotate}`;
  return `<text ${common} fill="none" stroke="#ffffff" stroke-width="${f(3 / Math.max(k, 1e-9))}" stroke-linejoin="round" opacity="0.9">${escapeText(value)}</text>`
    + `<text ${common} fill="${options.color ?? '#334155'}" font-weight="${options.weight ?? 500}">${escapeText(value)}</text>`;
}

function line(a: Point2D, b: Point2D, stroke: string, width: number, dash: string | null, opacity = 1): string {
  return `<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round" opacity="${opacity}" vector-effect="non-scaling-stroke"/>`;
}

/** A roof on the plan: the eaves dashed, ridges/hips/valleys dash-dotted, a slope arrow with the pitch on each face. */
export function roofPlanMarkup(roof: ResolvedRoof, style: BuildingPlanStyle, tagAt: Point2D | null = null): string {
  const info = roofCovering(roof.part.covering);
  const color = style.selected ? SELECTED : info.edgeColor;
  const k = style.k;
  let out = `<g data-building-roof="${roof.part.id}">`;
  for (const roofLine of roof.geometry.lines) {
    if (roofLine.kind === 'eave' || roofLine.kind === 'verge') out += line(roofLine.a, roofLine.b, color, style.selected ? 2 : 1.4, '9 5', 0.9);
    else out += line(roofLine.a, roofLine.b, color, roofLine.kind === 'ridge' ? 1.3 : 1, '12 4 2 4', roofLine.kind === 'valley' ? 0.75 : 0.85);
  }
  // Slope arrows: down each sloping face, with the pitch (shown where the face is big enough on screen).
  if (roof.part.form !== 'flat') {
    for (const face of roof.geometry.faces) {
      const d = face.downhill;
      if (!d) continue;
      const centre = interiorPoint(face.polygon);
      const lengthMm = Math.min(1600, 70 / Math.max(k, 1e-9));
      if (lengthMm * k < 30) continue;
      const a = { x: centre.x - (d.x * lengthMm) / 2, y: centre.y - (d.y * lengthMm) / 2 };
      const b = { x: centre.x + (d.x * lengthMm) / 2, y: centre.y + (d.y * lengthMm) / 2 };
      const head = 7 / Math.max(k, 1e-9);
      const left = { x: b.x - d.x * head - d.y * head * 0.55, y: b.y - d.y * head + d.x * head * 0.55 };
      const right = { x: b.x - d.x * head + d.y * head * 0.55, y: b.y - d.y * head - d.x * head * 0.55 };
      out += line(a, b, color, 1.2, null, 0.8);
      out += `<path d="M${f(left.x)} ${f(left.y)} L${f(b.x)} ${f(b.y)} L${f(right.x)} ${f(right.y)}" fill="none" stroke="${color}" stroke-width="1.2" stroke-linejoin="round" opacity="0.8" vector-effect="non-scaling-stroke"/>`;
      const side = { x: -d.y, y: d.x };
      const labelAt = { x: centre.x + side.x * (9 / k), y: centre.y + side.y * (9 / k) };
      let angle = (Math.atan2(d.y, d.x) * 180) / Math.PI;
      if (angle > 90) angle -= 180;
      if (angle < -90) angle += 180;
      out += text(labelAt, `${Math.round(roof.part.pitchDeg * 10) / 10}°`, k, { size: 9.5, color, rotateDeg: angle });
    }
  }
  // The name where it is picked by (a roof with no ridge or hip has only its tag), or when selected.
  const flat = !roof.geometry.lines.some((roofLine) => roofLine.kind === 'ridge' || roofLine.kind === 'hip');
  const at = tagAt ?? labelPoint(roof.geometry.eaveOutlines);
  if (at && (style.selected || flat)) out += text(at, `${roof.part.name} · ${roof.part.form === 'flat' ? 'flat' : `${roof.part.pitchDeg}°`}`, k, { size: 10, color, weight: 600 });
  return `${out}</g>`;
}

/** A slab on the plan: its edge dashed, beams as dashed double lines along the walls. */
export function slabPlanMarkup(slab: ResolvedSlab, style: BuildingPlanStyle, tagAt: Point2D | null = null, showTag = false): string {
  const color = style.selected ? SELECTED : SLAB_COLORS.edge;
  let out = `<g data-building-slab="${slab.part.id}">`;
  out += `<path d="${polygonsPath(slab.polygons)}" fill="none" stroke="${color}" stroke-width="${style.selected ? 2 : 1.3}" stroke-dasharray="10 5" opacity="0.9" vector-effect="non-scaling-stroke"/>`;
  for (const beam of slab.beams) {
    const length = Math.hypot(beam.b.x - beam.a.x, beam.b.y - beam.a.y) || 1;
    const n = { x: (-(beam.b.y - beam.a.y) / length) * (beam.widthMm / 2), y: ((beam.b.x - beam.a.x) / length) * (beam.widthMm / 2) };
    for (const sign of [1, -1]) {
      out += line({ x: beam.a.x + n.x * sign, y: beam.a.y + n.y * sign }, { x: beam.b.x + n.x * sign, y: beam.b.y + n.y * sign }, color, 0.9, '6 4', 0.75);
    }
  }
  // Its tag: what it is picked by on the plan.
  const at = tagAt ?? labelPoint(slab.polygons);
  if (at && (style.selected || showTag)) out += text(at, `Slab · soffit ${Math.round(slab.soffitMm)}`, style.k, { size: 9, color: style.selected ? color : '#57534e', weight: style.selected ? 600 : 500 });
  return `${out}</g>`;
}

export interface CeilingPlanOptions {
  hvacElements: readonly HvacElement[];
  controlSide?: ControlSide;
  /** Draw the ceiling level tag in each zone. */
  tags: boolean;
}

/** A ceiling as the reflected ceiling plan draws it. */
export function ceilingPlanMarkup(ceiling: ResolvedCeiling, style: BuildingPlanStyle, options: CeilingPlanOptions): string {
  if (ceiling.part.system === 'open') return '';
  const k = style.k;
  let out = `<g data-building-ceiling="${ceiling.part.id}">`;
  const module = ceiling.system.moduleMm;
  const step = module ? Math.min(...module.filter((value) => value > 0)) : 0;
  const lineColor = style.selected ? SELECTED : ceiling.system.lineColor;
  for (const zone of ceiling.zones) {
    if (style.selected) out += `<path d="${polygonsPath([zone])}" fill="${SELECTED}" fill-opacity="0.05" stroke="${SELECTED}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`;
    // The grid only once its modules stand apart on screen.
    if (step * k >= 6) {
      const segments = ceilingLines(ceiling, zone, 600);
      if (segments.length) {
        const d = segments.map((segment) => `M${f(segment.a.x)} ${f(segment.a.y)} L${f(segment.b.x)} ${f(segment.b.y)}`).join(' ');
        const opacity = ceiling.part.system === 'board' ? 0.35 : ceiling.part.system === 'strip' ? 0.4 : 0.55;
        out += `<path d="${d}" fill="none" stroke="${lineColor}" stroke-width="0.7" opacity="${opacity}" vector-effect="non-scaling-stroke"/>`;
      }
    }
    for (const opening of ceilingOpenings(zone, options.hvacElements)) {
      out += `<path d="${ringPath(opening.ring)}" fill="none" stroke="#64748b" stroke-width="0.8" stroke-dasharray="3 2" opacity="0.6" vector-effect="non-scaling-stroke"/>`;
    }
    for (const panel of accessPanels(ceiling, zone, options.hvacElements, options.controlSide)) {
      const [a, b, c, dd] = panel.ring as [Point2D, Point2D, Point2D, Point2D];
      out += `<g data-access-panel="${panel.key}"><path d="${ringPath(panel.ring)}" fill="#ffffff" fill-opacity="0.55" stroke="#334155" stroke-width="1.1" vector-effect="non-scaling-stroke"/>`
        + line(a, c, '#334155', 0.8, null, 0.8) + line(b, dd, '#334155', 0.8, null, 0.8);
      if (Math.min(panel.widthMm, panel.depthMm) * k >= 22) out += text(panel.center, 'AP', k, { size: 8.5, color: '#334155', weight: 700 });
      out += '</g>';
    }
    if (options.tags && zone[0]) {
      const at = tagPoint(zone, options.hvacElements, 60 / Math.max(k, 1e-9));
      out += text(at, `CL ${Math.round(ceiling.faceMm)} · ${ceiling.system.short}`, k, { size: 9, color: style.selected ? SELECTED : '#64748b' });
    }
  }
  return `${out}</g>`;
}

/**
 * Where a zone's tag goes: the point inside it farthest from the units and terminals (and the zone's own edge), on a
 * coarse grid, so the tag does not sit on equipment. `halfWidthMm`: the tag's half width on the plan.
 */
export function tagPoint(zone: Polygon, elements: readonly HvacElement[], halfWidthMm: number): Point2D {
  const outer = zone[0] ?? [];
  if (outer.length < 3) return interiorPoint(zone);
  const xs = outer.map((point) => point.x);
  const ys = outer.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const boxes = elements.filter((element) => element.width > 0 && element.depth > 0 && element.type !== 'refrigerant-pipe' && element.type !== 'condensate-pipe' && element.type !== 'duct')
    .map((element) => ({ minX: element.position.x, minY: element.position.y, maxX: element.position.x + element.width, maxY: element.position.y + element.depth }))
    .filter((box) => box.maxX > minX && box.minX < maxX && box.maxY > minY && box.minY < maxY);
  const edgeDistance = (point: Point2D) => {
    let best = Infinity;
    for (const ring of zone) {
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9)));
        best = Math.min(best, Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t)));
      }
    }
    return best;
  };
  let best: { point: Point2D; score: number } | null = null;
  const n = 9;
  for (let i = 1; i < n; i += 1) {
    for (let j = 1; j < n; j += 1) {
      const point = { x: minX + ((maxX - minX) * i) / n, y: minY + ((maxY - minY) * j) / n };
      if (!pointInPolygonSimple(point, zone)) continue;
      // Clearance to equipment (the tag's half width counted along x) and to the zone's edge.
      let clearance = edgeDistance(point) - halfWidthMm;
      for (const box of boxes) {
        const dx = Math.max(box.minX - (point.x + halfWidthMm), 0, (point.x - halfWidthMm) - box.maxX);
        const dy = Math.max(box.minY - point.y, 0, point.y - box.maxY);
        clearance = Math.min(clearance, Math.hypot(dx, dy));
      }
      if (!best || clearance > best.score) best = { point, score: clearance };
    }
  }
  return best?.point ?? interiorPoint(zone);
}

function pointInPolygonSimple(point: Point2D, polygon: Polygon): boolean {
  let inside = false;
  polygon.forEach((ring, index) => {
    let within = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const a = ring[i]!;
      const b = ring[j]!;
      if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) within = !within;
    }
    if (index === 0) inside = within;
    else if (within) inside = false;
  });
  return inside;
}

/** The void map's colour for a depth (mm): red under 250, amber to 450, green above. */
export function voidColor(depthMm: number): string {
  if (depthMm < 250) return '#ef4444';
  if (depthMm < 450) return '#f59e0b';
  return '#22c55e';
}

/** The void map: the grid's cells shaded by depth, runs of one colour merged per row. */
export function voidMapMarkup(grid: VoidGrid): string {
  let out = '<g data-building-void-map="">';
  for (let row = 0; row < grid.rows; row += 1) {
    let runStart = -1;
    let runColor = '';
    const flush = (end: number) => {
      if (runStart < 0) return;
      const x = grid.originX + runStart * grid.cellMm;
      const y = grid.originY + row * grid.cellMm;
      out += `<rect x="${f(x)}" y="${f(y)}" width="${f((end - runStart) * grid.cellMm)}" height="${f(grid.cellMm)}" fill="${runColor}"/>`;
      runStart = -1;
    };
    for (let column = 0; column < grid.columns; column += 1) {
      const depth = grid.depths[row * grid.columns + column]!;
      const color = Number.isFinite(depth) ? voidColor(depth) : '';
      if (color !== runColor || !color) {
        flush(column);
        if (color) {
          runStart = column;
          runColor = color;
        } else runColor = '';
      }
    }
    flush(grid.columns);
  }
  return `${out}</g>`;
}

