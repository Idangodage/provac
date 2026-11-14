/**
 * How evenly a room's ceiling diffusers mix its air, by ASHRAE's Air Diffusion
 * Performance Index (ADPI) selection guide (Handbook — Fundamentals, Space Air
 * Diffusion; reproduced in makers' engineering guides, e.g. Price, Holyoake).
 * Each diffuser's isothermal throw to 0.25 m/s (T50) over its characteristic
 * length L — the distance to the nearest wall, or half the distance to its
 * nearest neighbour, where the jets meet — has a range for the room's load in
 * which the ADPI is 80 or better (most of the occupied zone comfortable).
 * Longer, the jets meet or strike the walls and drop as draughts; shorter, the
 * air stagnates between them.
 *
 * Throws are typical: published catalogue data of 600 × 600 four-way ceiling
 * diffusers (Nailor UNI2-SQ, centreline, isothermal, at a ceiling), fitted as
 * T50 = 0.0211 · Q^0.762 · (D/250)^−0.24 m (Q m³/h, D neck mm): 6 % rms over 50
 * points; KOOLAIR KCD-Q's own figures within 3–17 %. Round faces take the same
 * curve (ASHRAE treats circular, square-cone and square-plaque diffusers
 * alike). Perforated and slot faces have no typical curve here. The chosen
 * supplier's throw data replaces it, as its sizes replace the typical terminal
 * sizes (ductTerminalCatalog.ts).
 * Pure.
 */
import type { Point2D } from '../../../../types';

import type { DuctTerminalKind } from './ductTerminalCatalog';

/** One row of the guide (circular ceiling diffusers, square cone and plaque ones included). */
export interface AdpiGuideRow {
  /** Room load (W/m²): 250, 190, 130, 60 (80, 60, 40, 20 Btu/h·ft²). */
  loadWm2: number;
  /** T50/L for the most even air, and the ADPI it gives. */
  bestRatio: number;
  maxAdpi: number;
  /** Within this range of T50/L, the ADPI is at least `adpiAbove`. */
  range: readonly [number, number];
  adpiAbove: number;
}

export const ADPI_CEILING_DIFFUSER_GUIDE: readonly AdpiGuideRow[] = [
  { loadWm2: 250, bestRatio: 0.8, maxAdpi: 76, range: [0.7, 1.3], adpiAbove: 70 },
  { loadWm2: 190, bestRatio: 0.8, maxAdpi: 83, range: [0.7, 1.2], adpiAbove: 80 },
  { loadWm2: 130, bestRatio: 0.8, maxAdpi: 88, range: [0.5, 1.5], adpiAbove: 80 },
  { loadWm2: 60, bestRatio: 0.8, maxAdpi: 93, range: [0.7, 1.3], adpiAbove: 90 },
];

/** The guide's row for a room load: the nearest (the higher load where two are as near). */
export function adpiGuideRow(loadWm2: number): AdpiGuideRow {
  return ADPI_CEILING_DIFFUSER_GUIDE.reduce((best, row) => (Math.abs(row.loadWm2 - loadWm2) < Math.abs(best.loadWm2 - loadWm2) - 1e-9 ? row : best));
}

/** Faces with a typical throw curve. */
const THROWN_FACES: ReadonlySet<DuctTerminalKind> = new Set(['square-4way', 'round']);

/** A ceiling diffuser's typical isothermal throw to 0.25 m/s (m); null for a face with no typical curve. */
export function typicalThrowM(kind: DuctTerminalKind, neckMm: number, airflowM3h: number): number | null {
  if (!THROWN_FACES.has(kind) || !(airflowM3h > 0) || !(neckMm > 0)) return null;
  return 0.0211 * airflowM3h ** 0.762 * (neckMm / 250) ** -0.24;
}

/** Plan distance from a point to the nearest edge of a polygon (mm). */
export function edgeDistanceMm(point: Point2D, vertices: readonly Point2D[]): number {
  let least = Number.POSITIVE_INFINITY;
  for (let index = 0; index < vertices.length; index += 1) {
    const a = vertices[index]!;
    const b = vertices[(index + 1) % vertices.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9)));
    least = Math.min(least, Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t)));
  }
  return least;
}

/** A polygon's area (m²). */
export function polygonAreaM2(vertices: readonly Point2D[]): number {
  let twice = 0;
  for (let index = 0; index < vertices.length; index += 1) {
    const a = vertices[index]!;
    const b = vertices[(index + 1) % vertices.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2 / 1e6;
}

/** Each diffuser's characteristic length (m): its nearest wall, or half the way to its nearest neighbour. */
export function characteristicLengthsM(points: readonly Point2D[], room: readonly Point2D[]): number[] {
  return points.map((point, index) => {
    const wall = edgeDistanceMm(point, room);
    const neighbour = points.reduce((least, other, k) => (k === index ? least : Math.min(least, Math.hypot(point.x - other.x, point.y - other.y))), Number.POSITIVE_INFINITY);
    return Math.min(wall, neighbour / 2) / 1000;
  });
}

/** What a layout of one unit's supply diffusers gives the room. */
export interface AirDistribution {
  /** Each diffuser's typical throw at its share of the air (m). */
  throwM: number;
  /** Their characteristic lengths and T50/L, smallest and largest. */
  lengthM: readonly [number, number];
  ratio: readonly [number, number];
  loadWm2: number;
  guide: AdpiGuideRow;
  /** Diffusers with T50/L within the guide's range, of how many. */
  inRange: number;
  total: number;
  /** All within the range; throws too long somewhere (draughts); too short somewhere (stagnant air); both. */
  verdict: 'even' | 'draughts' | 'stagnant' | 'uneven';
  /** How far outside the range they are, in all (0 within it; a sum of ln(T/L over the bound)). */
  badness: number;
}

/**
 * The air distribution of diffusers of one face and neck at `points`, sharing
 * `airflowM3h` equally, in a room with this outline and load. Null when the
 * face has no typical throw.
 */
export function airDistribution(points: readonly Point2D[], kind: DuctTerminalKind, neckMm: number, airflowM3h: number,
  room: readonly Point2D[], loadWm2: number): AirDistribution | null {
  if (!points.length) return null;
  const throwM = typicalThrowM(kind, neckMm, airflowM3h / points.length);
  if (throwM === null) return null;
  const guide = adpiGuideRow(loadWm2);
  const lengths = characteristicLengthsM(points, room);
  const ratios = lengths.map((length) => throwM / Math.max(length, 0.05));
  const [lo, hi] = guide.range;
  const long = ratios.filter((ratio) => ratio > hi + 1e-9).length;
  const short = ratios.filter((ratio) => ratio < lo - 1e-9).length;
  const badness = ratios.reduce((sum, ratio) => sum + (ratio > hi ? Math.log(ratio / hi) : ratio < lo ? Math.log(lo / ratio) : 0), 0);
  return {
    throwM, lengthM: [Math.min(...lengths), Math.max(...lengths)], ratio: [Math.min(...ratios), Math.max(...ratios)], loadWm2, guide,
    inRange: points.length - long - short, total: points.length,
    verdict: long && short ? 'uneven' : long ? 'draughts' : short ? 'stagnant' : 'even', badness,
  };
}

const span = (pair: readonly [number, number]) => (pair[0].toFixed(1) === pair[1].toFixed(1) ? pair[0].toFixed(1) : `${pair[0].toFixed(1)}–${pair[1].toFixed(1)}`);

/**
 * The sentences a proposal shows for its air distribution. `oneRowAhead`: the
 * room ahead of the supply collar takes one row of diffusers only (so the
 * unit's place, not the diffusers, is what limits it).
 */
export function airDistributionText(air: AirDistribution, oneRowAhead = false): string {
  const [lo, hi] = air.guide.range;
  const guide = `ASHRAE's guide asks ${lo}–${hi} at about ${Math.round(air.loadWm2)} W/m² for an ADPI of ${air.guide.adpiAbove} or better`;
  const each = air.total === 1 ? 'The diffuser' : 'Each diffuser';
  const which = air.inRange ? `, ${air.total - air.inRange} of ${air.total} of them` : air.total > 2 ? `, all ${air.total} of them` : '';
  if (air.verdict === 'even') {
    return `Air: ${each.toLowerCase()} throws about ${air.throwM.toFixed(1)} m and has ${span(air.lengthM)} m to its nearest wall or neighbour `
      + `(T/L ${span(air.ratio)}): within ASHRAE's ${lo}–${hi} at about ${Math.round(air.loadWm2)} W/m², an ADPI of ${air.guide.adpiAbove} or better.`;
  }
  const facts = `Air: ${each.toLowerCase()} throws about ${air.throwM.toFixed(1)} m `;
  if (air.verdict === 'draughts') {
    return `${facts}but has only ${span(air.lengthM)} m to its nearest wall or neighbour (T/L ${span(air.ratio)}${which}). ${guide}: `
      + 'expect draughts where the jets meet or reach the walls. '
      + (oneRowAhead
        ? 'The room ahead of the supply collar takes one row only: moving the unit back towards the wall behind it, or turning it to face the larger part of the room, gives them room.'
        : 'Diffusers blowing two or three ways, away from the nearest walls, suit this room better.');
  }
  if (air.verdict === 'stagnant') {
    return `${facts}and has ${span(air.lengthM)} m to its nearest wall or neighbour (T/L ${span(air.ratio)}${which}). ${guide}: `
      + 'the air will be still between them. A smaller neck (within its velocity limit) throws farther.';
  }
  return `${facts}with ${span(air.lengthM)} m to its nearest wall or neighbour (T/L ${span(air.ratio)}${which}). ${guide}: `
    + 'draughts by some, still air by others.';
}
