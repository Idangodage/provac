'use client';

/**
 * Shared SVG glyphs of the condensate plan: the insulated tube with flow
 * arrows and riser / drop marks, fitting symbols and tags (model millimetres;
 * `hpx` converts screen pixels to millimetres at the current zoom).
 */
import type { Point2D } from '../../../../types';
import { HVAC_SERVICE_COLORS } from '../hvacServiceColors';
import { estimatePlanTagTextPx, PLAN_TAG_FONT_PX } from '../labels/planLabelLayout';

import { condensateFlowArrows, type CondensatePlanPresentation } from './condensatePlanPresentation';
import type { CondensateFitting } from './condensateTypes';

/** The drain's colours (hvacServiceColors.ts): green, never read as the blue gas line or the teal return duct. */
export const TUBE = {
  edge: HVAC_SERVICE_COLORS.drain.edge,
  insulation: HVAC_SERVICE_COLORS.drain.insulation,
  sheen: HVAC_SERVICE_COLORS.drain.sheen,
  selected: HVAC_SERVICE_COLORS.drain.selected,
  text: HVAC_SERVICE_COLORS.drain.text,
  tagFill: HVAC_SERVICE_COLORS.drain.tagFill,
  tagStroke: HVAC_SERVICE_COLORS.drain.tagStroke,
};

export function pathData(points: readonly Point2D[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
}

/**
 * A plan tag: one style for every service (planLabelLayout.ts sizes it the same way, so placed tags never overlap):
 * a white pill, a thin border in the tone's colour, 11 px text, a soft shadow.
 */
export function Tag({ x, y, text, hpx, angle = 0, tone = 'info' }: {
  x: number; y: number; text: string; hpx: (n: number) => number; angle?: number; tone?: 'info' | 'ok' | 'warn' | 'bad' | 'pump';
}) {
  const palette = {
    info: { stroke: '#4ade80', text: TUBE.text },
    ok: { stroke: '#5eead4', text: '#115e59' },
    warn: { stroke: '#facc15', text: '#713f12' },
    bad: { stroke: '#f87171', text: '#7f1d1d' },
    pump: { stroke: '#a5b4fc', text: '#3730a3' },
  }[tone];
  const width = hpx(estimatePlanTagTextPx(text) + 12);
  const height = hpx(18);
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} data-plan-tag={tone}>
      <rect x={-width / 2} y={-height / 2 + hpx(1)} width={width} height={height} rx={hpx(5)} fill="rgba(15,23,42,0.10)" />
      <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={hpx(5)} fill="#ffffff" fillOpacity={0.97} stroke={palette.stroke} strokeWidth={hpx(1)} />
      <text x={0} y={hpx(3.9)} textAnchor="middle" fontSize={hpx(PLAN_TAG_FONT_PX)} fontWeight={500} fontFamily="Inter, ui-sans-serif, system-ui, sans-serif" fill={palette.text}>{text}</text>
    </g>
  );
}

export function FittingGlyph({ fitting, hpx }: { fitting: CondensateFitting; hpx: (n: number) => number }) {
  const { x, y } = fitting.point;
  const axis = fitting.axis ?? { x: 1, y: 0, z: 0 };
  const planAxisLength = Math.hypot(axis.x, axis.y);
  const angle = planAxisLength > 1e-6 ? (Math.atan2(axis.y, axis.x) * 180) / Math.PI : 0;
  const s = hpx(1);
  const stroke = TUBE.edge;
  switch (fitting.kind) {
    case 'wye':
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`}>
          <circle r={6 * s} fill="#fff" stroke={stroke} strokeWidth={1.2 * s} />
          <path d={`M${-4 * s} ${-3 * s} L0 0 L${-4 * s} ${3 * s} M0 0 L${5 * s} 0`} fill="none" stroke={stroke} strokeWidth={1.3 * s} />
        </g>
      );
    case 'tee':
      // A tee from the top: the branch comes down into it (a dot in a circle, the main through it).
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`} data-drain-fitting="tee">
          <circle r={6 * s} fill="#fff" stroke={stroke} strokeWidth={1.2 * s} />
          <path d={`M${-6 * s} 0 L${6 * s} 0`} fill="none" stroke={stroke} strokeWidth={1.3 * s} />
          <circle r={2 * s} fill={stroke} />
        </g>
      );
    case 'socket':
      // A coupler where two stock lengths join: two short ticks across the run.
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`} data-drain-fitting="socket">
          <path d={`M${-1.5 * s} ${-4.5 * s} L${-1.5 * s} ${4.5 * s} M${1.5 * s} ${-4.5 * s} L${1.5 * s} ${4.5 * s}`} stroke={stroke} strokeWidth={1.1 * s} />
        </g>
      );
    case 'reducer':
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`} data-drain-fitting="reducer">
          <path d={`M${-5 * s} ${-3 * s} L${4 * s} ${-5 * s} L${4 * s} ${5 * s} L${-5 * s} ${3 * s} Z`} fill="#fff" stroke={stroke} strokeWidth={1.2 * s} />
        </g>
      );
    case 'cleanout':
      return (
        <g transform={`translate(${x} ${y})`}>
          <circle r={6.5 * s} fill="#fff" stroke={stroke} strokeWidth={1.3 * s} />
          <text y={3 * s} textAnchor="middle" fontSize={7 * s} fontFamily="system-ui, sans-serif" fill={stroke}>CO</text>
        </g>
      );
    case 'air-vent':
      return (
        <g transform={`translate(${x + 9 * s} ${y - 9 * s})`}>
          <circle r={5.5 * s} fill="#fff" stroke="#4338ca" strokeWidth={1.2 * s} />
          <text y={2.6 * s} textAnchor="middle" fontSize={6 * s} fontFamily="system-ui, sans-serif" fill="#4338ca">AV</text>
        </g>
      );
    case 'p-trap':
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`}>
          <path d={`M${-5 * s} ${-5 * s} L${-5 * s} ${2 * s} Q${-5 * s} ${7 * s} 0 ${7 * s} Q${5 * s} ${7 * s} ${5 * s} ${2 * s} L${5 * s} ${-5 * s}`} fill="none" stroke="#9a3412" strokeWidth={1.6 * s} />
        </g>
      );
    case 'tundish':
      return (
        <g transform={`translate(${x} ${y})`}>
          <path d={`M${-8 * s} ${-6 * s} L${8 * s} ${-6 * s} L0 ${7 * s} Z`} fill="#fff" stroke={stroke} strokeWidth={1.3 * s} />
        </g>
      );
    case 'hepvo':
      return <rect x={x - 5 * s} y={y - 5 * s} width={10 * s} height={10 * s} fill="#1f2937" stroke="#fff" strokeWidth={s} />;
    case 'wall-sleeve':
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`}>
          <path d={`M${-4 * s} ${-9 * s} L${-4 * s} ${9 * s} M${4 * s} ${-9 * s} L${4 * s} ${9 * s}`} stroke="#475569" strokeWidth={1.6 * s} />
        </g>
      );
    case 'terminal-outlet':
      return (
        <g transform={`translate(${x} ${y}) rotate(${angle})`}>
          <path d={`M0 0 L${10 * s} 0 M${6 * s} ${-4 * s} L${10 * s} 0 L${6 * s} ${4 * s}`} fill="none" stroke={stroke} strokeWidth={1.5 * s} />
        </g>
      );
    default:
      return null;
  }
}

export function PipeTube({ view, hpx, k, selected, colorFor, opacity = 1, showArrows, dashed = false }: {
  view: CondensatePlanPresentation;
  hpx: (n: number) => number;
  k: number;
  selected: boolean;
  colorFor?: (run: { a: Point2D }) => string;
  opacity?: number;
  showArrows: boolean;
  dashed?: boolean;
}) {
  const width = Math.max(view.insulatedDiameterMm, hpx(3));
  const arrows = showArrows ? condensateFlowArrows(view.runs, Math.max(600, hpx(140)), hpx(60)) : [];
  return (
    <g opacity={opacity}>
      {selected ? <path d={pathData(view.path)} fill="none" stroke={TUBE.selected} strokeOpacity={0.35} strokeWidth={width + hpx(9)} strokeLinecap="round" strokeLinejoin="round" /> : null}
      <path d={pathData(view.path)} fill="none" stroke={TUBE.edge} strokeWidth={width + hpx(1.4)} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dashed ? `${hpx(10)} ${hpx(6)}` : undefined} />
      {colorFor
        ? view.runs.map((run, index) => (
          <path key={index} d={pathData([run.a, run.b])} fill="none" stroke={colorFor(run)} strokeWidth={width} strokeLinecap="round" />
        ))
        : <path d={pathData(view.path)} fill="none" stroke={TUBE.insulation} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />}
      {k > 0.08 ? <path d={pathData(view.path)} fill="none" stroke={TUBE.sheen} strokeOpacity={0.75} strokeWidth={width * 0.28} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {arrows.map((arrow, index) => (
        <path key={index} transform={`translate(${arrow.point.x} ${arrow.point.y}) rotate(${arrow.angleDeg})`}
          d={`M${-hpx(4)} ${-hpx(4)} L${hpx(2)} 0 L${-hpx(4)} ${hpx(4)}`} fill="none" stroke={TUBE.edge} strokeWidth={hpx(1.5)} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {view.verticals.map((mark, index) => (
        <g key={`v${index}`} transform={`translate(${mark.point.x} ${mark.point.y})`}>
          <circle r={Math.max(width / 2 + hpx(2), hpx(6))} fill="#fff" stroke={TUBE.edge} strokeWidth={hpx(1.4)} />
          {mark.direction === 'down'
            ? <path d={`M${-hpx(4)} ${-hpx(4)} L${hpx(4)} ${hpx(4)} M${hpx(4)} ${-hpx(4)} L${-hpx(4)} ${hpx(4)}`} stroke={TUBE.edge} strokeWidth={hpx(1.3)} />
            : <circle r={hpx(2.2)} fill={TUBE.edge} />}
        </g>
      ))}
    </g>
  );
}
