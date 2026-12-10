/**
 * SVG markup for duct runs and air ports, in world millimetres. One string
 * builder serves committed runs (memoised per run), the live draft (set
 * imperatively, no React render per pointer move) and later the SVG export.
 * Strokes are non-scaling so line weights stay constant at every zoom.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { HVAC_SERVICE_COLORS } from '../hvacServiceColors';
import { inchesText, sizesText, type HvacUnitSystem } from '../units/hvacUnits';

import type { DuctAirPort } from './ductAirPorts';
import type { DuctPlanPresentation } from './ductPlanPresentation';
import type { DuctSupportPlan } from './ductSupports';
import { polygonObstacle, tagTextBox, TAG_FONT_PX, type PlacedDuctTag, type TagBox, type TagObstacle, type TextMeasure } from './ductTagLayout';
import { localTerminalSpigot, TERMINAL_TAG_PATTERN, terminalTypeTag, type DuctTerminalSpec } from './ductTerminals';

export interface DuctMarkupStyle {
  /** Screen pixels per model millimetre. */
  k: number;
  selected?: boolean;
  draft?: boolean;
  showTags: boolean;
  /** The run draws its own size tags (default); false where the plan's tag layout draws them (ductTagLayout.ts). */
  sectionTags?: boolean;
  showJointTicks: boolean;
  showMarks: boolean;
  showSupports?: boolean;
}

const COLORS = {
  supply: { stroke: HVAC_SERVICE_COLORS.supply.stroke, fill: HVAC_SERVICE_COLORS.supply.fill },
  return: { stroke: HVAC_SERVICE_COLORS.return.stroke, fill: HVAC_SERVICE_COLORS.return.fill },
  error: { stroke: '#dc2626', fill: 'rgba(220,38,38,0.10)' },
  warning: '#d97706',
  selected: '#f59e0b',
  flange: '#334155',
  fabric: '#475569',
  support: '#78350f',
  insulation: '#111827',
  sleeve: '#57534e',
  fireDamper: '#c2410c',
} as const;

function f(value: number): string {
  return Number.isFinite(value) ? (Math.round(value * 100) / 100).toString() : '0';
}

/** A path through `points`; a point that is not finite (CENTRELINE_BREAK) lifts the pen, so one list can branch (a Y's legs). */
export function pathData(points: readonly Point2D[], close = false): string {
  if (points.length === 0) return '';
  let move = true;
  const parts: string[] = [];
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      move = true;
      continue;
    }
    parts.push(`${move ? 'M' : 'L'}${f(point.x)} ${f(point.y)}`);
    move = false;
  }
  return `${parts.join(' ')}${close ? ' Z' : ''}`;
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function textMarkup(point: Point2D, text: string, sizeMm: number, color: string, angleDeg = 0, anchor: 'middle' | 'start' = 'middle'): string {
  const rotate = angleDeg ? ` transform="rotate(${f(angleDeg)} ${f(point.x)} ${f(point.y)})"` : '';
  return `<text x="${f(point.x)}" y="${f(point.y)}"${rotate} font-size="${f(sizeMm)}" font-family="system-ui, sans-serif" text-anchor="${anchor}" dominant-baseline="middle" fill="${color}" stroke="#ffffff" stroke-width="${f(sizeMm * 0.28)}" paint-order="stroke" stroke-linejoin="round">${escapeText(text)}</text>`;
}

export function ductRunMarkup(presentation: DuctPlanPresentation, style: DuctMarkupStyle): string {
  const palette = presentation.status === 'error' ? COLORS.error : COLORS[presentation.service];
  const px = (value: number) => value / Math.max(style.k, 1e-6);
  const stroke = style.selected ? COLORS.selected : palette.stroke;
  const outlineWidth = style.selected ? 2.2 : 1.3;
  const dash = presentation.status === 'error' || style.draft ? ` stroke-dasharray="6 4"` : '';
  const parts: string[] = [];
  parts.push(`<g data-duct-run="${escapeText(presentation.id)}"${style.draft ? ' opacity="0.9"' : ''}>`);
  /** A closed shape's fill and line; `strokes` is its line where that leaves stretches of it open. */
  const shape = (outline: readonly Point2D[], fill: string, line: string, strokes: readonly Point2D[][] | null | undefined) => (strokes
    ? `<path d="${pathData(outline, true)}" fill="${fill}" stroke="none"/><path d="${strokes.map((stroke) => pathData(stroke)).join(' ')}" fill="none" ${line} stroke-linecap="round"/>`
    : `<path d="${pathData(outline, true)}" fill="${fill}" ${line}/>`);
  presentation.insulationOutlines.forEach((outline, index) => {
    parts.push(shape(outline, 'rgba(17,24,39,0.06)', `stroke="${COLORS.insulation}" stroke-width="0.9" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" stroke-linejoin="round"`, presentation.insulationStrokes[index]));
  });
  for (const piece of presentation.piecePolygons) {
    const fill = piece.kind === 'connector' ? 'rgba(71,85,105,0.18)' : palette.fill;
    parts.push(shape(piece.polygon, fill, `stroke="${stroke}" stroke-width="${outlineWidth}" vector-effect="non-scaling-stroke" stroke-linejoin="round"${dash}`, piece.strokes));
  }
  for (const hatch of presentation.connectorHatch) {
    parts.push(`<path d="${pathData(hatch)}" fill="none" stroke="${COLORS.fabric}" stroke-width="0.9" vector-effect="non-scaling-stroke"/>`);
  }
  for (const vane of presentation.vanes) {
    const [a, c, b] = vane as [Point2D, Point2D, Point2D];
    parts.push(`<path d="M${f(a.x)} ${f(a.y)} Q${f(c.x)} ${f(c.y)} ${f(b.x)} ${f(b.y)}" fill="none" stroke="${stroke}" stroke-width="0.9" vector-effect="non-scaling-stroke"/>`);
  }
  for (const [a, b] of presentation.boxDiagonals) {
    parts.push(`<path d="${pathData([a, b])}" stroke="${stroke}" stroke-width="0.7" vector-effect="non-scaling-stroke" opacity="0.7"/>`);
  }
  for (const [a, b] of presentation.goreLines) {
    parts.push(`<path d="${pathData([a, b])}" stroke="${stroke}" stroke-width="0.8" vector-effect="non-scaling-stroke"/>`);
  }
  if (style.showJointTicks) {
    for (const tick of presentation.jointTicks) {
      const width = tick.kind === 'unit-connection' ? 1.2 : 2.2;
      parts.push(`<path d="${pathData([tick.a, tick.b])}" stroke="${COLORS.flange}" stroke-width="${width}" vector-effect="non-scaling-stroke" stroke-linecap="square"/>`);
    }
  }
  parts.push(`<path d="${pathData(presentation.centreline)}" fill="none" stroke="${stroke}" stroke-width="0.7" stroke-dasharray="10 4 2 4" vector-effect="non-scaling-stroke" opacity="0.7"/>`);
  for (const riser of presentation.risers) {
    parts.push(`<path d="${pathData(riser.box, true)}" fill="none" stroke="${stroke}" stroke-width="${outlineWidth + 0.4}" vector-effect="non-scaling-stroke"/>`);
    for (const diagonal of riser.diagonals) {
      parts.push(`<path d="${pathData(diagonal)}" stroke="${stroke}" stroke-width="1" vector-effect="non-scaling-stroke"/>`);
    }
    if (style.showTags) parts.push(textMarkup(riser.labelPoint, riser.label, px(11), palette.stroke, 0, 'start'));
  }
  if (style.showMarks) {
    for (const mark of presentation.marks) parts.push(textMarkup(mark.point, mark.text, px(9), '#334155'));
  }
  // Wall sleeves: the opening through the wall, dashed (a fire-dampered one in the damper's colour).
  for (const sleeve of presentation.sleeves) {
    const color = sleeve.fireDamper ? COLORS.fireDamper : COLORS.sleeve;
    parts.push(`<path d="${pathData(sleeve.outline, true)}" fill="none" stroke="${color}" stroke-width="1.1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    if (style.showTags) parts.push(textMarkup(sleeve.labelPoint, sleeve.label, px(9.5), color, 0, 'start'));
  }
  for (const damper of presentation.fireDampers) {
    parts.push(`<path d="${pathData(damper.box, true)}" fill="rgba(194,65,12,0.14)" stroke="${COLORS.fireDamper}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    parts.push(`<path d="${pathData(damper.diagonal)}" stroke="${COLORS.fireDamper}" stroke-width="1.4" vector-effect="non-scaling-stroke"/>`);
    parts.push(textMarkup(damper.labelPoint, damper.label, px(10), COLORS.fireDamper));
  }
  // Sound attenuators: the casing over the duct, its splitters (or pod), SA.
  for (const attenuator of presentation.attenuators ?? []) {
    parts.push(`<path d="${pathData(attenuator.casing, true)}" fill="rgba(100,116,139,0.16)" stroke="${stroke}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    for (const splitter of attenuator.splitters) parts.push(`<path d="${pathData(splitter)}" stroke="${stroke}" stroke-width="3" stroke-opacity="0.45" vector-effect="non-scaling-stroke" stroke-linecap="round"/>`);
    if (style.showTags) parts.push(textMarkup(attenuator.labelPoint, attenuator.label, px(10), stroke));
  }
  // Access doors: a side door on the duct's side, a bottom door dashed through it; AD with its size.
  for (const door of presentation.accessDoors ?? []) {
    parts.push(`<path d="${pathData(door.door, true)}" fill="${door.below ? 'none' : '#ffffff'}" stroke="${stroke}" stroke-width="1.3"${door.below ? ' stroke-dasharray="4 3"' : ''} vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    if (style.showTags) parts.push(textMarkup(door.labelPoint, door.label, px(9.5), stroke));
  }
  for (const damper of presentation.dampers) {
    parts.push(`<path d="${pathData(damper.blade)}" stroke="${stroke}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linecap="round"/>`);
    parts.push(`<circle cx="${f(damper.quadrant.x)}" cy="${f(damper.quadrant.y)}" r="${f(px(4))}" fill="#ffffff" stroke="${stroke}" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`);
  }
  if (style.showTags && style.sectionTags !== false) {
    for (const tag of presentation.tags) parts.push(textMarkup(tag.point, tag.text, px(TAG_FONT_PX), palette.stroke, tag.angleDeg));
  }
  for (const point of presentation.warningPoints) {
    parts.push(`<circle cx="${f(point.x)}" cy="${f(point.y)}" r="${f(px(7))}" fill="none" stroke="${COLORS.warning}" stroke-width="2" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>`);
  }
  for (const point of presentation.errorPoints) {
    parts.push(`<circle cx="${f(point.x)}" cy="${f(point.y)}" r="${f(px(7))}" fill="none" stroke="${COLORS.error.stroke}" stroke-width="2" vector-effect="non-scaling-stroke"/>`);
  }
  parts.push('</g>');
  return parts.join('');
}

/**
 * What a run draws besides its size tags, for the tag layout to keep off: its
 * pieces (and their insulation), and the labels it draws as `ductRunMarkup`
 * does — fire dampers always; risers, sleeves, attenuators and access doors
 * where tags show; piece marks where they show.
 */
export function ductRunTagObstacles(presentation: DuctPlanPresentation, style: Pick<DuctMarkupStyle, 'k' | 'showTags' | 'showMarks'>, measure: TextMeasure): TagObstacle[] {
  const runId = presentation.id;
  const out: TagObstacle[] = [...presentation.piecePolygons.map((piece) => piece.polygon), ...presentation.insulationOutlines].map((polygon) => polygonObstacle(polygon, runId));
  const label = (point: Point2D, text: string, fontPx: number, anchor: 'middle' | 'start'): TagObstacle => {
    const width = (measure(text) * fontPx) / TAG_FONT_PX;
    const centre = anchor === 'start' ? { x: point.x + width / 2 / Math.max(style.k, 1e-6), y: point.y } : point;
    return { ...tagTextBox(centre, 0, width, style.k), runId };
  };
  for (const damper of presentation.fireDampers) out.push(label(damper.labelPoint, damper.label, 10, 'middle'));
  // A volume damper's quadrant, drawn just outside the duct.
  const quadrant = 6 / Math.max(style.k, 1e-6);
  for (const damper of presentation.dampers) out.push({ centre: damper.quadrant, axis: { x: 1, y: 0 }, halfAlong: quadrant, halfAcross: quadrant, runId });
  if (style.showTags) {
    for (const riser of presentation.risers) out.push(label(riser.labelPoint, riser.label, 11, 'start'));
    for (const sleeve of presentation.sleeves) out.push(label(sleeve.labelPoint, sleeve.label, 9.5, 'start'));
    for (const attenuator of presentation.attenuators ?? []) out.push(label(attenuator.labelPoint, attenuator.label, 10, 'middle'));
    for (const door of presentation.accessDoors ?? []) out.push(label(door.labelPoint, door.label, 9.5, 'middle'));
  }
  if (style.showMarks) for (const mark of presentation.marks) out.push(label(mark.point, mark.text, 9, 'middle'));
  return out;
}

/** A unit's casing on the plan, for the tag layout to keep off. */
export function equipmentTagObstacle(element: Pick<HvacElement, 'position' | 'width' | 'depth'> & Partial<Pick<HvacElement, 'rotation'>>): TagObstacle {
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  return {
    centre: { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 },
    axis: { x: Math.cos(angle), y: Math.sin(angle) }, halfAlong: element.width / 2, halfAcross: element.depth / 2,
  };
}

/** The plan's laid-out size tags (ductTagLayout.ts), one group per run so a run's tags hide with it. */
export function placedDuctTagMarkup(tags: readonly PlacedDuctTag[], k: number): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  const byRun = new Map<string, PlacedDuctTag[]>();
  for (const tag of tags) byRun.set(tag.runId, [...(byRun.get(tag.runId) ?? []), tag]);
  return [...byRun].map(([runId, runTags]) => {
    const draft = runTags[0]!.draft;
    const texts = runTags.map((tag) => textMarkup(tag.point, tag.text, px(TAG_FONT_PX),
      tag.status === 'error' ? COLORS.error.stroke : COLORS[tag.service].stroke, tag.angleDeg));
    return `<g data-duct-tags="${escapeText(runId)}"${draft ? ' opacity="0.9"' : ''}>${texts.join('')}</g>`;
  }).join('');
}

/** Segment focus in plan: violet, apart from the amber of a selected run and the blue / teal of the services. */
export const NETWORK_FOCUS_COLORS = {
  hovered: { stroke: '#0284c7', fill: 'rgba(14,165,233,0.16)' },
  pinned: { stroke: '#0369a1', fill: 'rgba(2,132,199,0.28)', glow: 'rgba(14,165,233,0.24)' },
} as const;

/** A stretch the unit panel points at (sky, apart from the segment cards' violet): hovered, a light fill; pinned, in a halo. */
export function networkFocusMarkup(outlines: readonly Point2D[][], tone: 'hovered' | 'pinned'): string {
  const colors = NETWORK_FOCUS_COLORS[tone];
  return outlines.map((outline) => {
    const d = pathData(outline, true);
    const halo = tone === 'pinned'
      ? `<path d="${d}" fill="none" stroke="${NETWORK_FOCUS_COLORS.pinned.glow}" stroke-width="12" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>` : '';
    return `${halo}<path d="${d}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="${tone === 'pinned' ? 2.4 : 1.8}" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  }).join('');
}

export const SEGMENT_FOCUS_COLORS = {
  hovered: { stroke: '#8b5cf6', fill: 'rgba(139,92,246,0.08)' },
  pinned: { stroke: '#7c3aed', fill: 'rgba(124,58,237,0.26)', glow: 'rgba(124,58,237,0.22)' },
  /** Pieces picked with Ctrl/⌘ or Shift besides the pinned one: its colour, without its brackets. */
  picked: { stroke: '#7c3aed', fill: 'rgba(124,58,237,0.2)', glow: 'rgba(124,58,237,0.16)' },
} as const;

/**
 * A segment in focus. Hovered: a light dashed outline. Pinned (its card
 * open): a filled shape in a soft halo, and brackets at both of its ends —
 * across the duct and a little beyond, with short returns into the segment —
 * so its exact extent reads at any zoom (`k`: screen pixels per mm).
 */
export function segmentFocusMarkup(
  outlines: readonly Point2D[][],
  tone: 'hovered' | 'pinned' | 'picked',
  ends: ReadonlyArray<{ point: Point2D; direction: Point2D; halfWidthMm: number }> = [],
  k = 1,
): string {
  const colors = SEGMENT_FOCUS_COLORS[tone];
  const shapes = outlines.map((outline) => {
    const d = pathData(outline, true);
    if (tone === 'hovered') {
      return `<path d="${d}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
    }
    const glow = tone === 'picked' ? SEGMENT_FOCUS_COLORS.picked.glow : SEGMENT_FOCUS_COLORS.pinned.glow;
    return `<path d="${d}" fill="none" stroke="${glow}" stroke-width="13" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`
      + `<path d="${d}" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="2.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  }).join('');
  if (tone !== 'pinned') return shapes;
  const px = (value: number) => value / Math.max(k, 1e-6);
  const brackets = ends.map((end, index) => {
    const n = { x: -end.direction.y, y: end.direction.x };
    const reach = end.halfWidthMm + px(9);
    const into = (index === 0 ? 1 : -1) * px(8);
    const a = { x: end.point.x + n.x * reach, y: end.point.y + n.y * reach };
    const b = { x: end.point.x - n.x * reach, y: end.point.y - n.y * reach };
    const path = [{ x: a.x + end.direction.x * into, y: a.y + end.direction.y * into }, a, b, { x: b.x + end.direction.x * into, y: b.y + end.direction.y * into }];
    return `<path d="${pathData(path)}" fill="none" stroke="#ffffff" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
      + `<path d="${pathData(path)}" fill="none" stroke="${colors.stroke}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  return shapes + brackets;
}

/** Open ends left by deleted pieces (or by what they hung from going). */
export const OPEN_END_COLORS = { stroke: '#d97706', fill: '#fffbeb', trace: 'rgba(217,119,6,0.55)' } as const;

/**
 * Open ends on the plan: an amber bar across each open socket with a small
 * "+" badge just past it (a gap to reconnect), and the stretch a cut deleted
 * as a faint dashed centreline between its two ends.
 */
export function openEndsMarkup(
  ends: ReadonlyArray<{ runId: string; end: 'start' | 'end'; point: Point2D; outward: Point2D; halfWidthMm: number; gapId: string | null; removed: readonly Point2D[] | null }>,
  k: number,
): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  const traced = new Set<string>();
  const traces = ends.flatMap((end) => {
    if (!end.gapId || !end.removed || end.removed.length < 2 || traced.has(end.gapId)) return [];
    traced.add(end.gapId);
    return [`<path data-duct-gap-trace="${end.gapId}" d="${pathData(end.removed)}" fill="none" stroke="${OPEN_END_COLORS.trace}" stroke-width="1.6" stroke-dasharray="7 5" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`];
  });
  const marks = ends.map((end) => {
    const n = { x: -end.outward.y, y: end.outward.x };
    const reach = end.halfWidthMm + px(4);
    const a = { x: end.point.x + n.x * reach, y: end.point.y + n.y * reach };
    const b = { x: end.point.x - n.x * reach, y: end.point.y - n.y * reach };
    const badge = { x: end.point.x + end.outward.x * px(13), y: end.point.y + end.outward.y * px(13) };
    const r = px(6.5);
    const arm = px(3.2);
    return `<g data-duct-open-end="${end.runId}:${end.end}"${end.gapId ? ` data-duct-gap="${end.gapId}"` : ''}>`
      + `<path d="${pathData([a, b])}" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`
      + `<path d="${pathData([a, b])}" fill="none" stroke="${OPEN_END_COLORS.stroke}" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`
      + `<circle cx="${badge.x}" cy="${badge.y}" r="${r}" fill="${OPEN_END_COLORS.fill}" stroke="${OPEN_END_COLORS.stroke}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`
      + `<path d="${pathData([{ x: badge.x - arm, y: badge.y }, { x: badge.x + arm, y: badge.y }])} ${pathData([{ x: badge.x, y: badge.y - arm }, { x: badge.x, y: badge.y + arm }])}" fill="none" stroke="${OPEN_END_COLORS.stroke}" stroke-width="1.6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`
      + '</g>';
  }).join('');
  return traces.join('') + marks;
}

/**
 * Supports in plan: each trapeze as its bar across the duct with a dot at
 * each rod, a round band as one rod dot on a short band line, and the riser
 * angles as bars beside the riser.
 */
export function ductSupportMarkup(supports: DuctSupportPlan, k: number): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  const parts: string[] = [`<g data-duct-supports="${escapeText(supports.elementId)}">`];
  const line = (a: Point2D, b: Point2D, width: number) =>
    `<path d="${pathData([a, b])}" stroke="${COLORS.support}" stroke-width="${width}" vector-effect="non-scaling-stroke" stroke-linecap="round"/>`;
  const dot = (point: Point2D) =>
    `<circle cx="${f(point.x)}" cy="${f(point.y)}" r="${f(px(2.6))}" fill="${COLORS.support}" stroke="#ffffff" stroke-width="0.8" vector-effect="non-scaling-stroke"/>`;
  for (const hanger of supports.hangers) {
    const n = { x: -hanger.direction.y, y: hanger.direction.x };
    const reach = hanger.bar ? hanger.bar.lengthMm / 2 : hanger.outerWidthMm / 2 + 20;
    parts.push(line(
      { x: hanger.point.x + n.x * reach, y: hanger.point.y + n.y * reach },
      { x: hanger.point.x - n.x * reach, y: hanger.point.y - n.y * reach },
      hanger.bar ? 1.6 : 1,
    ));
    for (const rod of hanger.rods) parts.push(dot(rod.point));
  }
  for (const riser of supports.risers) {
    const h = riser.heading;
    const n = { x: -h.y, y: h.x };
    for (const side of [1, -1]) {
      const centre = { x: riser.point.x + h.x * side * (riser.outerHeightMm / 2 + 20), y: riser.point.y + h.y * side * (riser.outerHeightMm / 2 + 20) };
      parts.push(line(
        { x: centre.x + n.x * riser.lengthMm / 2, y: centre.y + n.y * riser.lengthMm / 2 },
        { x: centre.x - n.x * riser.lengthMm / 2, y: centre.y - n.y * riser.lengthMm / 2 },
        2,
      ));
    }
  }
  parts.push('</g>');
  return parts.join('');
}

/** The tag a terminal shows: its own short label ("RAG-3"), else its type ("RAG"). */
export function terminalDisplayTag(element: Partial<Pick<HvacElement, 'label'>>, spec: Pick<DuctTerminalSpec, 'kind' | 'service'>): string {
  const label = (element.label ?? '').trim();
  return TERMINAL_TAG_PATTERN.test(label) ? label : terminalTypeTag(spec);
}

/**
 * An air terminal as a ceiling plan shows it: the face with its pattern (the
 * 4-way throw, rings, slots, the egg-crate grid, louvre blades or the
 * perforation), a zig-zag where a filter sits behind the face, its spigot above
 * the ceiling (dashed) and a tag such as "RAG-2 · 595 · Ø250 · G4" in the
 * service's colour. The plan's 3D top view sees only the plenum box, so the
 * symbol is drawn here, over it.
 */
export function airTerminalMarkup(
  element: Pick<HvacElement, 'id' | 'position' | 'width' | 'depth' | 'rotation'> & Partial<Pick<HvacElement, 'label'>>,
  spec: DuctTerminalSpec,
  k: number,
  showTags: boolean,
  system: HvacUnitSystem = 'si',
): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const at = (x: number, y: number): Point2D => ({ x: centre.x + x * cos - y * sin, y: centre.y + x * sin + y * cos });
  const rect = (halfX: number, halfY: number): Point2D[] => [at(-halfX, -halfY), at(halfX, -halfY), at(halfX, halfY), at(-halfX, halfY)];
  const color = spec.service === 'return' ? COLORS.return : COLORS.supply;
  const hw = spec.faceWidthMm / 2;
  const hd = spec.faceDepthMm / 2;
  const line = (a: Point2D, b: Point2D, width = 0.9) => `<path d="${pathData([a, b])}" stroke="${color.stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/>`;
  const outline = (points: Point2D[], width = 0.9, fill = 'none') => `<path d="${pathData(points, true)}" fill="${fill}" stroke="${color.stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  const circle = (radius: number, width = 0.9, fill = 'none') => `<circle cx="${f(centre.x)}" cy="${f(centre.y)}" r="${f(radius)}" fill="${fill}" stroke="${color.stroke}" stroke-width="${width}" vector-effect="non-scaling-stroke"/>`;
  const parts: string[] = [`<g data-duct-terminal="${escapeText(element.id)}">`];
  const face = 'rgba(255,255,255,0.82)';
  if (spec.kind === 'round') {
    parts.push(circle(hw, 1.3, face), circle(hw * 0.66), circle(hw * 0.36));
  } else {
    parts.push(outline(rect(hw, hd), 1.3, face));
    if (spec.kind === 'square-4way') {
      const neck = Math.min(hw, hd) * 0.34;
      parts.push(outline(rect(hw * 0.78, hd * 0.78)), outline(rect(neck, neck)));
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) parts.push(line(at(sx * neck, sy * neck), at(sx * hw, sy * hd), 0.8));
    } else if (spec.kind === 'linear-slot') {
      const slots = spec.slots ?? 2;
      for (let index = 0; index < slots; index += 1) {
        const y = -hd + 25 + 20 * (index + 0.5);
        parts.push(line(at(-hw + 15, y), at(hw - 15, y), 1.4));
      }
    } else if (spec.kind === 'louvred') {
      // Fixed blades, one direction (sight-proof): parallel lines across the core.
      parts.push(outline(rect(hw * 0.9, hd * 0.9)));
      for (let index = 1; index < 8; index += 1) {
        const y = -hd * 0.9 + (1.8 * hd * index) / 8;
        parts.push(line(at(-hw * 0.9, y), at(hw * 0.9, y), 0.8));
      }
    } else if (spec.kind === 'perforated') {
      // Perforated plate inside its border: a dot grid.
      parts.push(outline(rect(hw * 0.86, hd * 0.86)));
      const dot = Math.min(hw, hd) * 0.035;
      for (let i = 0; i < 5; i += 1) {
        for (let j = 0; j < 5; j += 1) {
          const p = at(-hw * 0.64 + (1.28 * hw * i) / 4, -hd * 0.64 + (1.28 * hd * j) / 4);
          parts.push(`<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(dot)}" fill="${color.stroke}" stroke="none"/>`);
        }
      }
    } else {
      // The egg-crate grid, its cells square (a two-tile face has twice as many along its length).
      const along = Math.max(5, Math.round((5 * hw) / hd));
      for (let index = 1; index < along; index += 1) {
        const x = -hw + (2 * hw * index) / along;
        parts.push(line(at(x, -hd), at(x, hd), 0.6));
        if (index < 5) {
          const y = -hd + (2 * hd * index) / 5;
          parts.push(line(at(-hw, y), at(hw, y), 0.6));
        }
      }
    }
  }
  if (spec.filter) {
    // Filter media behind the face: the usual zig-zag symbol across the core.
    const teeth = 8;
    const reach = (spec.kind === 'round' ? hw * 0.7 : hw * 0.8);
    const amplitude = Math.min(hd, hw) * 0.12;
    const zig = Array.from({ length: teeth * 2 + 1 }, (_, index) => at(-reach + (2 * reach * index) / (teeth * 2), index % 2 ? -amplitude : amplitude));
    parts.push(`<path d="${pathData(zig)}" fill="none" stroke="${color.stroke}" stroke-width="1.3" vector-effect="non-scaling-stroke" stroke-linejoin="round" data-terminal-filter="${spec.filter}"/>`);
  }
  // The spigot, above the ceiling: dashed from the plenum box to its lip (a grille open to the void has none).
  const spigot = localTerminalSpigot(spec);
  const r = spec.neckDiameterMm / 2;
  if (spec.openToVoid) {
    // (Nothing above the face: its air goes back through the ceiling void.)
  } else if (spigot.vertical) {
    // A top collar: dashed above the box's centre, its axis marked.
    parts.push(`<circle cx="${f(centre.x)}" cy="${f(centre.y)}" r="${f(r)}" fill="none" stroke="${color.stroke}" stroke-width="0.9" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" data-terminal-collar="top"/>`);
    parts.push(line(at(-r * 0.35, 0), at(r * 0.35, 0), 0.7), line(at(0, -r * 0.35), at(0, r * 0.35), 0.7));
  } else {
    const from = Math.abs(spigot.normal.x) > 0.5 ? spec.plenumWidthMm / 2 : spec.plenumDepthMm / 2;
    const to = from + spec.spigotLengthMm;
    const side = (distance: number, across: number) => at(spigot.normal.x * distance - spigot.normal.y * across, spigot.normal.y * distance + spigot.normal.x * across);
    parts.push(`<path d="${pathData([side(from, r), side(to, r), side(to, -r), side(from, -r)], true)}" fill="none" stroke="${color.stroke}" stroke-width="0.9" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" data-terminal-collar="side"/>`);
  }
  if (showTags) {
    const tag = airTerminalTag(element, spec, k, system);
    parts.push(textMarkup(tag.point, tag.text, px(TAG_FONT_PX), color.stroke));
  }
  parts.push('</g>');
  return parts.join('');
}

/** A terminal's plan tag, under its face: "RAG-2 · 595 · Ø250 · G4" (in IP its face and neck in inches: "RAG-2 · 23.4 in · Ø9.8 in · G4"). */
export function airTerminalTag(
  element: Pick<HvacElement, 'position' | 'width' | 'depth'> & Partial<Pick<HvacElement, 'label'>>,
  spec: DuctTerminalSpec,
  k: number,
  system: HvacUnitSystem = 'si',
): { point: Point2D; text: string } {
  const length = (mm: number) => (system === 'ip' ? `${inchesText(mm)} in` : `${Math.round(mm)}`);
  const size = spec.kind === 'round' ? `Ø${length(spec.faceWidthMm)}`
    : spec.kind === 'linear-slot' ? `${length(spec.faceWidthMm)}×${spec.slots ?? 2} slots`
      // (A two-tile face: both its sides, "1195×595".)
      : Math.abs(spec.faceWidthMm - spec.faceDepthMm) > 1 ? `${length(spec.faceWidthMm)}×${length(spec.faceDepthMm)}` : length(spec.faceWidthMm);
  const reach = Math.max(spec.faceWidthMm, spec.faceDepthMm) / 2;
  const filter = spec.filter ? ` · ${spec.filter}` : '';
  return {
    point: { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 + reach + 12 / Math.max(k, 1e-6) },
    // (A grille open to the ceiling void: "open" where a ducted one gives its neck.)
    text: `${terminalDisplayTag(element, spec)} · ${size} · ${spec.openToVoid ? 'open' : `Ø${length(spec.neckDiameterMm)}`}${filter}`,
  };
}

/** What a terminal covers on the plan, for the duct tags to keep off: its face, and its tag where terminal tags show. */
export function airTerminalTagObstacles(
  element: Pick<HvacElement, 'position' | 'width' | 'depth'> & Partial<Pick<HvacElement, 'label' | 'rotation'>>,
  spec: DuctTerminalSpec,
  k: number,
  showTags: boolean,
  measure: TextMeasure,
  system: HvacUnitSystem = 'si',
): TagBox[] {
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  const face: TagBox = {
    centre: { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 },
    axis: { x: Math.cos(angle), y: Math.sin(angle) }, halfAlong: spec.faceWidthMm / 2, halfAcross: spec.faceDepthMm / 2,
  };
  if (!showTags) return [face];
  const tag = airTerminalTag(element, spec, k, system);
  return [face, tagTextBox(tag.point, 0, measure(tag.text), k)];
}

/** Collar and terminal-spigot markers shown while the duct tool is active. */
export function airPortMarkup(ports: readonly DuctAirPort[], k: number, hoveredKey: string | null, occupiedKeys: ReadonlySet<string>, system: HvacUnitSystem = 'si'): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  return ports.map((port) => {
    const key = `${port.unitId}:${port.portId}`;
    const hovered = key === hoveredKey;
    const occupied = occupiedKeys.has(key);
    const color = port.kind === 'supply' ? COLORS.supply.stroke : COLORS.return.stroke;
    const width = hovered ? 6 : 3.5;
    const out = { x: port.lip.x + port.normal.x * px(18), y: port.lip.y + port.normal.y * px(18) };
    const size = port.diameterMm !== undefined ? `spigot Ø${Math.round(port.diameterMm)}` : `${port.widthMm}×${port.heightMm}`;
    const label = `${port.kind === 'supply' ? 'SUPPLY' : 'RETURN'} ${sizesText(size, system)}${port.source === 'procedural' ? ' (approx.)' : ''}${occupied ? ' · connected' : ''}`;
    return [
      `<path d="${pathData([port.edgeA, port.edgeB])}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="${occupied && !hovered ? 0.45 : 1}"/>`,
      hovered ? textMarkup(out, label, px(11), color) : '',
    ].join('');
  }).join('');
}

/**
 * Every ducted unit's collars marked in plan, outside the duct tool too: the
 * collar's edge in its service's colour and "SA" or "RA" just outside it, so
 * a unit placed facing away from its terminals shows at a glance.
 */
export function collarMarksMarkup(ports: readonly DuctAirPort[], k: number): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  return ports.filter((port) => port.diameterMm === undefined).map((port) => {
    const color = port.kind === 'supply' ? COLORS.supply.stroke : COLORS.return.stroke;
    const out = { x: port.lip.x + port.normal.x * px(11), y: port.lip.y + port.normal.y * px(11) };
    return [
      `<g data-collar-mark="${escapeText(`${port.unitId}:${port.portId}`)}">`,
      `<path d="${pathData([port.edgeA, port.edgeB])}" stroke="${color}" stroke-width="2.2" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="0.85"/>`,
      textMarkup(out, port.kind === 'supply' ? 'SA' : 'RA', px(9), color),
      '</g>',
    ].join('');
  }).join('');
}

/** Where a click would start a branch: the wall a take-off opens, or the split side. */
export function branchTargetMarkup(target: { kind: 'tap' | 'split' | 'spigot'; marker: readonly [Point2D, Point2D]; label: string }, k: number): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  const [a, b] = target.marker;
  return [
    `<path d="${pathData([a, b])}" stroke="${COLORS.selected}" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity="0.9"/>`,
    `<circle cx="${f(b.x)}" cy="${f(b.y)}" r="${f(px(5))}" fill="#ffffff" stroke="${COLORS.selected}" stroke-width="2" vector-effect="non-scaling-stroke"/>`,
    textMarkup({ x: b.x + px(12), y: b.y - px(12) }, target.label, px(11), '#92400e', 0, 'start'),
  ].join('');
}

/** Live length label next to the leg being drawn. */
export function draftLabelMarkup(point: Point2D, text: string, k: number): string {
  const px = (value: number) => value / Math.max(k, 1e-6);
  return textMarkup({ x: point.x + px(14), y: point.y - px(14) }, text, px(11), '#0f172a', 0, 'start');
}
