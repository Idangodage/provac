/**
 * Where the drawing's design-check markers go, and which of them merge: pure, so the overlay only draws.
 *
 * - One marker per element with checks of the levels shown: errors and warnings always, notes (advisories) only when
 *   asked; never information, and never a project-wide fact (the same on every element, so one entry in the list).
 * - A marker sits at a run's middle, or at a unit's or terminal's top-right corner, clear of the body a press drags.
 * - On screen, markers closer than a marker's reach merge into one cluster, the most severe first (like a map): zoom
 *   in and they part.
 */
import type { HvacElement, Point2D } from '../../../../types';
import type { ValidationLevel, VrfValidationIssue } from '../../../../vrf/rules/validation-engine';
import { readPipeRouteNodes3d } from '../pipeRoute3d';

import { isProjectWideCheck } from './designCheckCatalog';

export type MarkerLevel = Exclude<ValidationLevel, 'information'>;

export const LEVEL_RANK: Readonly<Record<ValidationLevel, number>> = { error: 0, warning: 1, advisory: 2, information: 3 };

export interface CheckMarker {
  /** The element's id, and the point for checks found at one (two clashes on a run are two signs). */
  key: string;
  element: HvacElement;
  /** Its checks, most severe first. */
  issues: VrfValidationIssue[];
  level: MarkerLevel;
  /** Model millimetres. */
  anchor: Point2D;
}

export interface ScreenMarker extends CheckMarker {
  /** Screen pixels in the overlay. */
  x: number;
  y: number;
}

export interface MarkerCluster {
  /** Stable while the same markers stay together: the seat marker's element id. */
  key: string;
  x: number;
  y: number;
  /** Most severe first; the first is the seat. */
  members: ScreenMarker[];
  level: MarkerLevel;
  issueCount: number;
}

export interface ModelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function midpoint(points: readonly Point2D[]): Point2D | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0]!;
  const lengths: number[] = [];
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const length = Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y);
    lengths.push(length);
    total += length;
  }
  if (total <= 1e-9) return points[0]!;
  let remaining = total / 2;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index]!;
    if (remaining > length) {
      remaining -= length;
      continue;
    }
    const start = points[index]!;
    const end = points[index + 1]!;
    const t = length <= 1e-9 ? 0 : remaining / length;
    return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
  }
  return points[points.length - 1]!;
}

/** A run's plan points (its 3D route, else its stored route points); none for a unit or terminal. */
export function routePoints(element: HvacElement): Point2D[] {
  const route3d = readPipeRouteNodes3d(element);
  if (route3d.length > 0) return route3d.map(({ x, y }) => ({ x, y }));
  const value = element.properties.routePoints;
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (!candidate || typeof candidate !== 'object') return [];
    const point = candidate as { x?: unknown; y?: unknown };
    return typeof point.x === 'number' && typeof point.y === 'number' ? [{ x: point.x, y: point.y }] : [];
  });
}

function footprint(element: HvacElement): Point2D[] {
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = (sx! * element.width) / 2;
    const y = (sy! * element.depth) / 2;
    return { x: centre.x + x * cos - y * sin, y: centre.y + x * sin + y * cos };
  });
}

/** Where an element's marker sits: on a run, its middle; on a unit or terminal, its top-right corner on screen. */
export function elementAnchor(element: HvacElement): Point2D {
  const route = midpoint(routePoints(element));
  if (route) return route;
  // Top-right on screen (y runs down): the largest x − y.
  return footprint(element).reduce((best, corner) => (corner.x - corner.y > best.x - best.y ? corner : best));
}

/** An element's extent on the plan (model mm): a run's points, else its footprint. */
export function elementBounds(element: HvacElement): ModelBounds {
  const route = routePoints(element);
  const points = route.length ? route : footprint(element);
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

/**
 * The markers to draw: one per element, with its checks of the levels shown (errors and warnings, and notes when
 * `showNotes`), most severe first. Information and project-wide facts never get one.
 */
export function checkMarkers(
  issues: readonly VrfValidationIssue[],
  resolve: (issue: VrfValidationIssue) => HvacElement | null,
  options: { showNotes: boolean },
): CheckMarker[] {
  const byElement = new Map<string, { element: HvacElement; issues: VrfValidationIssue[]; point: Point2D | null }>();
  for (const issue of issues) {
    if (issue.level === 'information' || (issue.level === 'advisory' && !options.showNotes) || isProjectWideCheck(issue.code)) continue;
    const element = resolve(issue);
    if (!element) continue;
    // (A check found at a point, a clash, has its own sign there.)
    const key = issue.point ? `${element.id}@${Math.round(issue.point.x)},${Math.round(issue.point.y)}` : element.id;
    const entry = byElement.get(key);
    if (entry) entry.issues.push(issue);
    else byElement.set(key, { element, issues: [issue], point: issue.point ? { x: issue.point.x, y: issue.point.y } : null });
  }
  return [...byElement.entries()].map(([key, { element, issues: own, point }]) => {
    const sorted = [...own].sort((left, right) => LEVEL_RANK[left.level] - LEVEL_RANK[right.level]);
    return { key, element, issues: sorted, level: sorted[0]!.level as MarkerLevel, anchor: point ?? elementAnchor(element) };
  });
}

/**
 * Markers closer than `radiusPx` on screen merge: the most severe (then the one with most checks) takes the seat and
 * the others within reach of it join; the rest seat clusters of their own.
 */
export function clusterMarkers(markers: readonly ScreenMarker[], radiusPx = 26): MarkerCluster[] {
  const order = [...markers].sort((left, right) => LEVEL_RANK[left.level] - LEVEL_RANK[right.level]
    || right.issues.length - left.issues.length || left.key.localeCompare(right.key));
  const clusters: MarkerCluster[] = [];
  for (const marker of order) {
    const home = clusters.find((cluster) => Math.hypot(cluster.x - marker.x, cluster.y - marker.y) < radiusPx);
    if (home) {
      home.members.push(marker);
      home.issueCount += marker.issues.length;
    } else {
      clusters.push({ key: marker.key, x: marker.x, y: marker.y, members: [marker], level: marker.level, issueCount: marker.issues.length });
    }
  }
  return clusters;
}

/** `bounds` grown about its centre to at least `minSpanMm` each way. */
export function grownBounds(bounds: ModelBounds, minSpanMm: number): ModelBounds {
  const growX = Math.max(0, minSpanMm - (bounds.maxX - bounds.minX)) / 2;
  const growY = Math.max(0, minSpanMm - (bounds.maxY - bounds.minY)) / 2;
  return { minX: bounds.minX - growX, minY: bounds.minY - growY, maxX: bounds.maxX + growX, maxY: bounds.maxY + growY };
}

/** The plan area to show for these markers: their anchors, grown to at least `minSpanMm` each way. */
export function boundsOfAnchors(markers: readonly CheckMarker[], minSpanMm = 3000): ModelBounds {
  const xs = markers.map((marker) => marker.anchor.x);
  const ys = markers.map((marker) => marker.anchor.y);
  const grow = (min: number, max: number) => {
    const extra = Math.max(0, minSpanMm - (max - min)) / 2;
    return [min - extra, max + extra] as const;
  };
  const [minX, maxX] = grow(Math.min(...xs), Math.max(...xs));
  const [minY, maxY] = grow(Math.min(...ys), Math.max(...ys));
  return { minX, minY, maxX, maxY };
}
