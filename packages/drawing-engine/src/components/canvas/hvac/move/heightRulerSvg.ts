/**
 * The height ruler painted into the move readout (dark): the slab or roof, the void's floor and the ceiling as
 * labelled lines, the unit as a bar (green in the void, amber in the clear space or off the ceiling's face, red into
 * the structure or below the ceiling), its hanger rods up to the structure, its stops as ticks, and its clearances in
 * one line below. A tall stretch (a roof far over the unit) is drawn short across a break, and labels never overlap.
 * Built imperatively (the readout is repainted each frame without React).
 */
import { heightRulerScale, spreadLabelYs, type HvacHeightRulerView } from './heightRuler';

export type HeightRulerView = HvacHeightRulerView;

const SVG_NS = 'http://www.w3.org/2000/svg';
const WIDTH = 230;
const HEIGHT = 112;
const PAD_TOP = 8;
const PAD_BOTTOM = 8;
const LABEL_RIGHT = 92;
const UNIT_LEFT = 132;
const UNIT_RIGHT = 186;
/** Where the levels end: right of it, the stops' column. */
const LEVEL_RIGHT = UNIT_RIGHT + 2;
const BACKGROUND = '#0f172a';

const STATUS = {
  fits: { fill: '#34d399', text: 'text-emerald-300' },
  'clear-space': { fill: '#fbbf24', text: 'text-amber-300' },
  clash: { fill: '#f87171', text: 'text-rose-300' },
} as const;

const mm = (value: number) => Math.round(value).toLocaleString('en-GB');

/** A break across the ruler at `y` (its lines cut, two zigzags): a stretch left out. */
export function rulerBreakPath(left: number, right: number, y: number): string {
  const zig = (offset: number) => {
    let d = `M${left} ${y + offset}`;
    for (let x = left + 4, up = true; x <= right; x += 4, up = !up) d += ` L${x} ${y + offset + (up ? -1.5 : 1.5)}`;
    return d;
  };
  return `${zig(-2)} ${zig(2)}`;
}

export function paintHeightRuler(view: HeightRulerView): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'mt-1.5';
  wrap.dataset.testid = 'hvac-height-ruler';
  const scale = heightRulerScale(view, PAD_TOP, HEIGHT - PAD_BOTTOM);
  const y = scale.y;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(WIDTH));
  svg.setAttribute('height', String(HEIGHT));
  svg.setAttribute('viewBox', `0 0 ${WIDTH} ${HEIGHT}`);
  const add = (name: string, attributes: Record<string, string | number>, text?: string) => {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = text;
    svg.appendChild(node);
    return node;
  };
  // The levels, their labels moved apart where they would overlap.
  const levels = [
    { value: view.structureMm, label: view.structureWord.charAt(0).toUpperCase() + view.structureWord.slice(1), stroke: '#f59e0b', dash: null, width: 2.5 },
    { value: view.voidBottomMm, label: 'Clear', stroke: '#7dd3fc', dash: '3 3', width: 1 },
    { value: view.ceilingFaceMm, label: 'Ceiling', stroke: '#38bdf8', dash: null, width: 1.5 },
  ].filter((level): level is typeof level & { value: number } => level.value !== null);
  const labelYs = spreadLabelYs(levels.map((level) => y(level.value) + 3), 10, HEIGHT - 2);
  // The ceiling board under its face, faint.
  if (view.ceilingFaceMm !== null) add('rect', { x: LABEL_RIGHT + 4, y: y(view.ceilingFaceMm), width: LEVEL_RIGHT - LABEL_RIGHT - 4, height: Math.max(0, HEIGHT - PAD_BOTTOM - y(view.ceilingFaceMm)), fill: '#38bdf8', 'fill-opacity': 0.08 });
  levels.forEach((level, index) => {
    const at = y(level.value);
    add('line', { x1: LABEL_RIGHT + 4, y1: at, x2: LEVEL_RIGHT, y2: at, stroke: level.stroke, 'stroke-width': level.width, ...(level.dash ? { 'stroke-dasharray': level.dash } : {}) });
    add('text', { x: LABEL_RIGHT, y: labelYs[index]!, 'text-anchor': 'end', 'font-size': 9, fill: '#cbd5e1', 'font-family': 'ui-sans-serif, system-ui' }, `${level.label} ${mm(level.value)}`);
  });
  // The unit's hanger rods up to the structure.
  if (view.structureMm !== null) {
    for (const x of [UNIT_LEFT + 6, UNIT_RIGHT - 6]) add('line', { x1: x, y1: y(view.topMm), x2: x, y2: y(view.structureMm), stroke: '#94a3b8', 'stroke-width': 1, 'stroke-dasharray': '1 2' });
  }
  // Where a tall stretch is left out.
  for (const at of scale.breaks) {
    add('rect', { x: LABEL_RIGHT + 2, y: at - 4, width: LEVEL_RIGHT - LABEL_RIGHT, height: 8, fill: BACKGROUND });
    add('path', { d: rulerBreakPath(LABEL_RIGHT + 4, LEVEL_RIGHT, at), fill: 'none', stroke: '#64748b', 'stroke-width': 1 });
  }
  const status = STATUS[view.status];
  add('rect', { x: UNIT_LEFT, y: y(view.topMm), width: UNIT_RIGHT - UNIT_LEFT, height: Math.max(2, y(view.bottomMm) - y(view.topMm)), rx: 2, fill: status.fill, 'fill-opacity': 0.85, stroke: BACKGROUND, 'stroke-width': 1 });
  // Its stops: a tick each beside it, the one it sits at marked.
  const stopYs = spreadLabelYs(view.stops.map((stop) => y(stop.mm) + 3), 9, HEIGHT - 2);
  view.stops.forEach((stop, index) => {
    const held = Math.abs(stop.mm - view.bottomMm) < 0.5;
    const at = y(stop.mm);
    add('line', { x1: UNIT_RIGHT + 3, y1: at, x2: UNIT_RIGHT + (held ? 13 : 9), y2: at, stroke: held ? '#5eead4' : '#2dd4bf', 'stroke-width': held ? 2.5 : 1.25, 'stroke-opacity': held ? 1 : 0.7 });
    add('text', { x: UNIT_RIGHT + 15, y: stopYs[index]!, 'font-size': 8, fill: held ? '#99f6e4' : '#64748b', 'font-family': 'ui-sans-serif, system-ui' }, stop.label === 'highest that fits' ? 'top' : stop.label);
  });
  wrap.appendChild(svg);
  const summary = document.createElement('div');
  summary.className = `max-w-[240px] text-[11px] leading-4 ${status.text}`;
  summary.textContent = view.summary;
  wrap.appendChild(summary);
  return wrap;
}
