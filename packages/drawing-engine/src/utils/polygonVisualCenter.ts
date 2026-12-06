/**
 * The visual centre of a polygon: the interior point farthest from its edges (the pole of
 * inaccessibility), found with the polylabel quadtree search (V. Agafonkin, Mapbox, 2016).
 *
 * Plain plane geometry in the drawing's millimetres. Do not reach for turf's `pointOnFeature`
 * instead: when the vertex average falls outside, it returns turf `nearestPoint`, which measures
 * great-circle distance, and on millimetre coordinates that picks an arbitrary corner.
 */
import type { Point2D } from '../types';

export interface VisualCenter {
  point: Point2D;
  /** Distance from the point to the nearest edge: the radius of the largest circle that fits. */
  distance: number;
}

type Ring = readonly Point2D[];

function segmentDistanceSq(point: Point2D, a: Point2D, b: Point2D): number {
  let x = a.x;
  let y = a.y;
  const dx = b.x - x;
  const dy = b.y - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((point.x - x) * dx + (point.y - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b.x;
      y = b.y;
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  return (point.x - x) ** 2 + (point.y - y) ** 2;
}

/** Distance from a point to the polygon's boundary: positive inside, negative outside (holes are outside). */
export function signedDistanceToPolygon(point: Point2D, outer: Ring, holes: readonly Ring[] = []): number {
  let inside = false;
  let minSq = Infinity;
  for (const ring of [outer, ...holes]) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const a = ring[i]!;
      const b = ring[j]!;
      if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
      minSq = Math.min(minSq, segmentDistanceSq(point, a, b));
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(minSq);
}

interface Cell {
  x: number;
  y: number;
  /** Half the cell's side. */
  h: number;
  /** Signed distance from the cell's centre to the polygon. */
  d: number;
  /** The most any point in the cell can be inside by. */
  max: number;
}

/** A binary max-heap on `max`: the cell that could still hold the best point comes out first. */
class CellQueue {
  private cells: Cell[] = [];

  get size(): number {
    return this.cells.length;
  }

  push(cell: Cell): void {
    const cells = this.cells;
    cells.push(cell);
    let index = cells.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (cells[parent]!.max >= cell.max) break;
      cells[index] = cells[parent]!;
      index = parent;
    }
    cells[index] = cell;
  }

  pop(): Cell | undefined {
    const cells = this.cells;
    const top = cells[0];
    const last = cells.pop();
    if (cells.length === 0 || !last) return top;
    let index = 0;
    for (;;) {
      const left = 2 * index + 1;
      if (left >= cells.length) break;
      const right = left + 1;
      const child = right < cells.length && cells[right]!.max > cells[left]!.max ? right : left;
      if (cells[child]!.max <= last.max) break;
      cells[index] = cells[child]!;
      index = child;
    }
    cells[index] = last;
    return top;
  }
}

/** Polylabel gives up refining after this many cells (a safety net; real rooms need a few hundred). */
const MAX_CELLS = 20_000;

/**
 * The pole of inaccessibility of a polygon with holes, to within `precision` millimetres (default:
 * 1/500 of the polygon's smaller extent, at least 1 mm). A polygon with fewer than three corners
 * gets their average, at distance 0.
 */
export function polygonVisualCenter(outer: Ring, holes: readonly Ring[] = [], precision?: number): VisualCenter {
  if (outer.length === 0) return { point: { x: 0, y: 0 }, distance: 0 };
  if (outer.length < 3) {
    const point = {
      x: outer.reduce((sum, vertex) => sum + vertex.x, 0) / outer.length,
      y: outer.reduce((sum, vertex) => sum + vertex.y, 0) / outer.length,
    };
    return { point, distance: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const vertex of outer) {
    minX = Math.min(minX, vertex.x);
    minY = Math.min(minY, vertex.y);
    maxX = Math.max(maxX, vertex.x);
    maxY = Math.max(maxY, vertex.y);
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const cellSize = Math.min(width, height);
  if (!(cellSize > 0)) return { point: { x: minX, y: minY }, distance: 0 };
  const tolerance = precision ?? Math.max(1, cellSize / 500);

  const makeCell = (x: number, y: number, h: number): Cell => {
    const d = signedDistanceToPolygon({ x, y }, outer, holes);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };

  const queue = new CellQueue();
  const half = cellSize / 2;
  for (let x = minX; x < maxX; x += cellSize) {
    for (let y = minY; y < maxY; y += cellSize) {
      queue.push(makeCell(x + half, y + half, half));
    }
  }

  // First guesses: the centre of area, then the centre of the bounds.
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = outer.length - 1; i < outer.length; j = i, i += 1) {
    const a = outer[i]!;
    const b = outer[j]!;
    const f = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
    area += f * 3;
  }
  let best = area !== 0 ? makeCell(cx / area, cy / area, 0) : makeCell(minX + width / 2, minY + height / 2, 0);
  const boundsCell = makeCell(minX + width / 2, minY + height / 2, 0);
  if (boundsCell.d > best.d) best = boundsCell;

  let visited = 0;
  while (queue.size > 0 && visited < MAX_CELLS) {
    const cell = queue.pop()!;
    visited += 1;
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= tolerance) continue;
    const h = cell.h / 2;
    queue.push(makeCell(cell.x - h, cell.y - h, h));
    queue.push(makeCell(cell.x + h, cell.y - h, h));
    queue.push(makeCell(cell.x - h, cell.y + h, h));
    queue.push(makeCell(cell.x + h, cell.y + h, h));
  }

  return { point: { x: best.x, y: best.y }, distance: best.d };
}
