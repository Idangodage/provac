'use client';

/**
 * A split drawn in true proportion, in plan: its run coming up from the foot, its outlets leaving left and right, a
 * stub of each branch beyond. A smooth Y is its real shape (ductSmoothY), with its figures on the Edit view: the inner
 * bend r, the outer bend R = r + W, the outlet's W and the crotch. A bullhead tee is its box with its vanes; a Y junction
 * its two 45° legs. Every picture of one split is to the same scale, so they compare at a glance. Lines take the
 * current colour.
 */
import { formatThroatRatio, smoothYOutline, smoothYShape, type SmoothYPoint } from './ductSmoothY';
import type { DuctSide } from './ductTypes';

const NECK = 50;
/** The run below the fitting and each branch's stub beyond it (mm). */
const TAIL = 0.45;
const STUB = 0.4;

export type SplitSketchForm = 'smooth' | 'y45' | 'bullhead';
type Form = SplitSketchForm;

/** SVG points (y up the page) from the fitting's frame. */
const pts = (points: ReadonlyArray<SmoothYPoint>) => points.map(({ a, c }) => `${c.toFixed(1)},${(-a).toFixed(1)}`).join(' ');

export interface SplitSketchPicture {
  outline: SmoothYPoint[];
  /** Its outlets' faces: their middles, their widths, the side each leaves to. */
  outlets: Array<{ side: DuctSide; at: SmoothYPoint; widthMm: number }>;
  extra: Array<[SmoothYPoint, SmoothYPoint, SmoothYPoint]>;
}

function present(outletWidthsMm: [number, number]): Array<{ side: DuctSide; widthMm: number }> {
  return ([[1, outletWidthsMm[0]], [-1, outletWidthsMm[1]]] as const).filter(([, width]) => width > 0).map(([side, widthMm]) => ({ side, widthMm }));
}

function bullhead(mainWidthMm: number, outletWidthsMm: [number, number]): SplitSketchPicture {
  const half = mainWidthMm / 2;
  const widest = Math.max(1, ...outletWidthsMm);
  const depth = NECK + widest;
  const outline: SmoothYPoint[] = [{ a: 0, c: half }, { a: depth, c: half }, { a: depth, c: -half }, { a: 0, c: -half }];
  const outlets = present(outletWidthsMm).map(({ side, widthMm }) => ({ side, at: { a: NECK + widthMm / 2, c: side * half }, widthMm }));
  // Vanes on each half's diagonal, from the box's far middle to its throat corner: arcs turning the air out.
  const extra: SplitSketchPicture['extra'] = [];
  for (const { side, widthMm } of present(outletWidthsMm)) {
    for (let index = 1; index <= 4; index += 1) {
      const t = index / 5;
      const from = { a: NECK + widthMm * t, c: side * half * (1 - t) };
      const r = Math.min(widthMm, half) / 6;
      extra.push([{ a: from.a, c: from.c - side * r }, { a: from.a + r * 0.6, c: from.c - side * r * 0.4 }, { a: from.a + r, c: from.c }]);
    }
  }
  return { outline, outlets, extra };
}

function y45(mainWidthMm: number, outletWidthsMm: [number, number]): SplitSketchPicture {
  // Each half on a radius elbow turning 45° (its own width, R/W 1.5), its outlet a neck past the bend.
  const half = mainWidthMm / 2;
  const legs = present(outletWidthsMm).map(({ side, widthMm }) => {
    const radius = 1.5 * widthMm;
    const centre = { a: NECK, c: side * (half - widthMm / 2 + radius) };
    const arc = (r: number) => Array.from({ length: 13 }, (_, index) => {
      const angle = (Math.PI / 4) * (index / 12);
      return { a: centre.a + r * Math.sin(angle), c: centre.c - side * r * Math.cos(angle) };
    });
    const throat = arc(radius - widthMm / 2);
    const heel = arc(radius + widthMm / 2);
    const out = { a: Math.SQRT1_2, c: side * Math.SQRT1_2 };
    const run = NECK + widthMm * 0.6;
    const tEnd = throat[throat.length - 1]!;
    const hEnd = heel[heel.length - 1]!;
    const tFar = { a: tEnd.a + out.a * run, c: tEnd.c + out.c * run };
    const hFar = { a: hEnd.a + out.a * run, c: hEnd.c + out.c * run };
    return { side, widthMm, throat, heel, tFar, hFar, mid: { a: (tFar.a + hFar.a) / 2, c: (tFar.c + hFar.c) / 2 } };
  });
  const plus = legs.find((leg) => leg.side === 1);
  const minus = legs.find((leg) => leg.side === -1);
  const outline: SmoothYPoint[] = [{ a: 0, c: half }];
  // Each heel starts past the run's axis (its bend is centred beyond the far wall), so the two heels cross: they are
  // drawn to that crossing, the crotch, and no further.
  const crotch = plus && minus ? crossingOf(plus.heel, minus.heel) : null;
  if (plus) outline.push(...plus.throat, plus.tFar, plus.hFar, ...(crotch ? plus.heel.slice(crotch.i + 1) : [...plus.heel]).reverse());
  else outline.push({ a: NECK, c: half });
  if (crotch) outline.push(crotch.at);
  if (minus) outline.push(...(crotch ? minus.heel.slice(crotch.j + 1) : minus.heel), minus.hFar, minus.tFar, ...[...minus.throat].reverse());
  else outline.push({ a: NECK, c: -half });
  outline.push({ a: 0, c: -half });
  return { outline, outlets: legs.map((leg) => ({ side: leg.side, at: leg.mid, widthMm: leg.widthMm })), extra: [] };
}

/** Where segment ab crosses segment cd, or null. */
function segmentCrossing(a: SmoothYPoint, b: SmoothYPoint, c: SmoothYPoint, d: SmoothYPoint): SmoothYPoint | null {
  const r = { a: b.a - a.a, c: b.c - a.c };
  const s = { a: d.a - c.a, c: d.c - c.c };
  const denominator = r.c * s.a - r.a * s.c;
  if (Math.abs(denominator) < 1e-9) return null;
  const t = ((c.c - a.c) * s.a - (c.a - a.a) * s.c) / denominator;
  const u = ((c.c - a.c) * r.a - (c.a - a.a) * r.c) / denominator;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { a: a.a + t * r.a, c: a.c + t * r.c } : null;
}

/** The first place two polylines cross: the index of each one's segment there, and the point. */
function crossingOf(p: readonly SmoothYPoint[], q: readonly SmoothYPoint[]): { i: number; j: number; at: SmoothYPoint } | null {
  for (let i = 0; i + 1 < p.length; i += 1) {
    for (let j = 0; j + 1 < q.length; j += 1) {
      const at = segmentCrossing(p[i]!, p[i + 1]!, q[j]!, q[j + 1]!);
      if (at) return { i, j, at };
    }
  }
  return null;
}

function smooth(mainWidthMm: number, outletWidthsMm: [number, number], throatRatio: number): SplitSketchPicture & { shape: ReturnType<typeof smoothYShape> } {
  const shape = smoothYShape(mainWidthMm, present(outletWidthsMm), throatRatio, NECK);
  return {
    shape,
    outline: smoothYOutline(shape, 0, 24).points,
    outlets: shape.legs.map((leg) => ({ side: leg.side, at: leg.outlet, widthMm: leg.widthMm })),
    extra: [],
  };
}

/** A split's picture in the fitting's frame (a: along the run, c: across to side +1): its outline, outlets and vanes. */
export function splitSketchPicture(form: Form, mainWidthMm: number, outletWidthsMm: [number, number], throatRatio = 1): SplitSketchPicture {
  return form === 'smooth' ? smooth(mainWidthMm, outletWidthsMm, throatRatio) : form === 'bullhead' ? bullhead(mainWidthMm, outletWidthsMm) : y45(mainWidthMm, outletWidthsMm);
}

/** The box a sketch is drawn in, with room round its parts for the branches' stubs and the figures. */
function boxOf(picture: SplitSketchPicture, mainWidthMm: number, pad: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(mainWidthMm, 1);
  const cs = picture.outline.map((point) => point.c);
  const as = picture.outline.map((point) => point.a);
  const stubs = picture.outlets.map((outlet) => outlet.at.c + outlet.side * STUB * scale);
  const minC = Math.min(...cs, ...stubs) - pad * scale;
  const maxC = Math.max(...cs, ...stubs) + pad * scale;
  const minA = -TAIL * scale;
  const maxA = Math.max(...as) + pad * scale;
  return { x: minC, y: -maxA, width: maxC - minC, height: maxA - minA };
}

export function DuctSplitSketch({ form, mainWidthMm, outletWidthsMm, throatRatio = 1, view = 'tile', length = (mm) => String(Math.round(mm)), className }: {
  form: Form;
  mainWidthMm: number;
  /** Side +1's outlet, side −1's (0 = no branch yet). */
  outletWidthsMm: [number, number];
  throatRatio?: number;
  view?: 'tile' | 'edit';
  /** A length on the Edit view's figures, in the drawing's units. */
  length?: (mm: number) => string;
  className?: string;
}) {
  const picture = splitSketchPicture(form, mainWidthMm, outletWidthsMm, throatRatio);
  const box = boxOf(picture, mainWidthMm, view === 'edit' ? 0.22 : 0.08);
  const unit = Math.max(box.width, box.height);
  const stroke = unit / 130;
  const half = mainWidthMm / 2;
  const tail = TAIL * mainWidthMm;
  const stub = STUB * mainWidthMm;
  const shape = 'shape' in picture ? (picture as ReturnType<typeof smooth>).shape : null;
  const plus = shape?.legs.find((leg) => leg.side === 1) ?? shape?.legs[0];
  const font = unit / 13;
  return (
    <svg viewBox={`${box.x.toFixed(1)} ${box.y.toFixed(1)} ${box.width.toFixed(1)} ${box.height.toFixed(1)}`} preserveAspectRatio="xMidYMid meet" className={className}
      aria-hidden="true" focusable="false" data-split-sketch={form} data-throat-ratio={form === 'smooth' ? throatRatio : undefined}>
      <rect x={-half} y={0} width={mainWidthMm} height={tail} className="fill-slate-200/70" />
      {picture.outlets.map((outlet) => (
        <rect key={outlet.side} x={outlet.side > 0 ? outlet.at.c : outlet.at.c - stub} y={-(outlet.at.a + outlet.widthMm / 2)} width={stub} height={outlet.widthMm}
          className="fill-slate-200/70" transform={form === 'y45' ? `rotate(${outlet.side > 0 ? -45 : 45} ${outlet.at.c.toFixed(1)} ${(-outlet.at.a).toFixed(1)})` : undefined} />
      ))}
      <polygon points={pts(picture.outline)} fill="currentColor" fillOpacity={0.12} stroke="currentColor" strokeWidth={stroke} strokeLinejoin="round" />
      {picture.extra.map((arc, index) => (
        <polyline key={index} points={pts(arc)} fill="none" stroke="currentColor" strokeWidth={stroke * 0.8} strokeLinecap="round" />
      ))}
      {view === 'edit' && shape && plus ? (
        <g data-split-figures="">
          {/* The inner bend's centre and radius, the outer bend's radius (R = r + W), the outlet's width, the crotch. */}
          <circle cx={plus.throatCentre.c} cy={-plus.throatCentre.a} r={stroke * 1.6} fill="currentColor" />
          <path d={`M${plus.throatCentre.c} ${-plus.throatCentre.a}L${(plus.throatCentre.c - plus.side * plus.throatMm * Math.SQRT1_2).toFixed(1)} ${(-(plus.throatCentre.a + plus.throatMm * Math.SQRT1_2)).toFixed(1)}`}
            stroke="currentColor" strokeWidth={stroke * 0.8} strokeDasharray={`${stroke * 3} ${stroke * 2}`} />
          <path d={`M${plus.heelCentre.c} ${-plus.heelCentre.a}L${(plus.heelCentre.c - plus.side * plus.heelMm * Math.cos(1.02)).toFixed(1)} ${(-(plus.heelCentre.a + plus.heelMm * Math.sin(1.02))).toFixed(1)}`}
            stroke="currentColor" strokeWidth={stroke * 0.7} strokeDasharray={`${stroke * 3} ${stroke * 2}`} opacity={0.6} />
          <text x={plus.throatCentre.c + plus.side * font * 0.3} y={-plus.throatCentre.a + font * 1.1} textAnchor={plus.side > 0 ? 'start' : 'end'} fontSize={font} fontWeight={650} fill="currentColor">
            r {length(plus.throatMm)}
          </text>
          {/* (Beside the end of its radius, in the notch between the heels: clear of the leg's body.) */}
          <text x={plus.heelCentre.c - plus.side * plus.heelMm * Math.cos(1.02) - plus.side * font * 0.3} y={-(plus.heelCentre.a + plus.heelMm * Math.sin(1.02)) - font * 0.25}
            textAnchor={plus.side > 0 ? 'end' : 'start'} fontSize={font * 0.9} fontWeight={550} fill="currentColor" opacity={0.8}>
            R {length(plus.heelMm)}
          </text>
          {shape.crotch ? <circle cx={shape.crotch.c} cy={-shape.crotch.a} r={stroke * 1.6} fill="currentColor" /> : null}
          <path d={`M${(plus.outlet.c + plus.side * stub * 0.55).toFixed(1)} ${-(plus.outlet.a - plus.widthMm / 2)}V${-(plus.outlet.a + plus.widthMm / 2)}`} stroke="#475569" strokeWidth={stroke * 0.7} />
          <text x={plus.outlet.c + plus.side * stub * 0.62} y={-plus.outlet.a + font * 0.35} textAnchor={plus.side > 0 ? 'start' : 'end'} fontSize={font * 0.85} fontWeight={500} fill="#64748b">
            W {length(plus.widthMm)}
          </text>
          {/* (In the foot's free corner, away from the r beside the inner bend's centre.) */}
          <text x={plus.side > 0 ? box.x + font * 0.3 : box.x + box.width - font * 0.3} y={box.y + box.height - font * 0.35} textAnchor={plus.side > 0 ? 'start' : 'end'}
            fontSize={font * 0.9} fontWeight={650} fill="currentColor">
            r/W {formatThroatRatio(throatRatio)}
          </text>
        </g>
      ) : null}
    </svg>
  );
}
