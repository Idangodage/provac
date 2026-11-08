/**
 * The roof coverings' surfaces, drawn once into small canvases and repeated at
 * real size: clay tile courses (Calicut / Mangalore), concrete tile humps,
 * fibre-cement corrugations and metal sheet ribs. Geometry UVs are millimetres
 * across the slope (u) and up the slope (v), so a texture keeps its scale in
 * every view, and the tiles' courses run level along the eaves.
 */
import * as THREE from 'three';

import { roofCovering } from '../../../building/buildingCatalog';
import type { RoofCovering } from '../../../types';

/** The real size one canvas repeat stands for: across the slope, up the slope (mm). */
export const COVERING_REPEAT_MM: Record<RoofCovering, readonly [number, number]> = {
  'clay-tile': [420, 680],
  'concrete-tile': [600, 660],
  'fibre-cement-sheet': [584, 1200],
  'metal-sheet': [500, 1200],
};

const SIZE = 256;
const cache = new Map<RoofCovering, THREE.CanvasTexture | null>();

function shade(hex: string, factor: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((value >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((value >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((value & 255) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

/** A small, repeatable variation per tile (no randomness: the same every load). */
function jitter(i: number, j: number): number {
  const s = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
  return (s - Math.floor(s) - 0.5) * 0.08;
}

function drawClay(ctx: CanvasRenderingContext2D, base: string): void {
  // 2 tiles across × 2 courses; the canvas's top is down the slope (v grows up the slope).
  const tw = SIZE / 2;
  const th = SIZE / 2;
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 2; col += 1) {
      const x = col * tw;
      const y = row * th;
      const f = 1 + jitter(col, row);
      const gradient = ctx.createLinearGradient(0, y, 0, y + th);
      gradient.addColorStop(0, shade(base, 0.78 * f));
      gradient.addColorStop(0.18, shade(base, 1.06 * f));
      gradient.addColorStop(1, shade(base, 0.92 * f));
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, tw, th);
      // The interlock's two channels down each tile.
      ctx.fillStyle = shade(base, 0.72 * f);
      ctx.fillRect(x + tw * 0.3, y + th * 0.12, tw * 0.07, th * 0.88);
      ctx.fillRect(x + tw * 0.63, y + th * 0.12, tw * 0.07, th * 0.88);
      ctx.fillStyle = shade(base, 1.15 * f);
      ctx.fillRect(x + tw * 0.37, y + th * 0.12, tw * 0.03, th * 0.88);
      ctx.fillRect(x + tw * 0.7, y + th * 0.12, tw * 0.03, th * 0.88);
      // The side lap.
      ctx.fillStyle = shade(base, 0.62);
      ctx.fillRect(x, y, Math.max(1, tw * 0.03), th);
    }
    // The course's shadow where the tile above laps over it (down-slope edge).
    ctx.fillStyle = 'rgba(40, 14, 6, 0.55)';
    ctx.fillRect(0, row * th, SIZE, Math.max(2, th * 0.06));
  }
}

function drawConcreteTile(ctx: CanvasRenderingContext2D, base: string): void {
  const tw = SIZE / 2;
  const th = SIZE / 2;
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 2; col += 1) {
      const x = col * tw;
      const f = 1 + jitter(col + 3, row + 5);
      const gradient = ctx.createLinearGradient(x, 0, x + tw, 0);
      gradient.addColorStop(0, shade(base, 0.7 * f));
      gradient.addColorStop(0.35, shade(base, 1.18 * f));
      gradient.addColorStop(0.65, shade(base, 1.0 * f));
      gradient.addColorStop(1, shade(base, 0.72 * f));
      ctx.fillStyle = gradient;
      ctx.fillRect(x, row * th, tw, th);
    }
    ctx.fillStyle = 'rgba(15, 18, 24, 0.5)';
    ctx.fillRect(0, row * th, SIZE, Math.max(2, th * 0.05));
  }
}

function drawCorrugated(ctx: CanvasRenderingContext2D, base: string, waves: number, lap: boolean): void {
  const period = SIZE / waves;
  for (let x = 0; x < SIZE; x += 1) {
    const phase = Math.sin(((x % period) / period) * Math.PI * 2);
    ctx.fillStyle = shade(base, 1 + phase * 0.16);
    ctx.fillRect(x, 0, 1, SIZE);
  }
  if (lap) {
    ctx.fillStyle = 'rgba(30, 32, 30, 0.35)';
    ctx.fillRect(0, 0, SIZE, 3);
  }
}

function drawRibbed(ctx: CanvasRenderingContext2D, base: string, ribs: number): void {
  ctx.fillStyle = shade(base, 1);
  ctx.fillRect(0, 0, SIZE, SIZE);
  const period = SIZE / ribs;
  for (let k = 0; k < ribs; k += 1) {
    const x = k * period;
    ctx.fillStyle = shade(base, 1.22);
    ctx.fillRect(x, 0, period * 0.14, SIZE);
    ctx.fillStyle = shade(base, 0.72);
    ctx.fillRect(x + period * 0.14, 0, period * 0.05, SIZE);
    ctx.fillStyle = shade(base, 0.92);
    ctx.fillRect(x + period * 0.5, 0, period * 0.02, SIZE);
  }
}

/** The covering's surface texture (null where there is no canvas, e.g. on a server). */
export function coveringTexture(covering: RoofCovering): THREE.CanvasTexture | null {
  if (cache.has(covering)) return cache.get(covering) ?? null;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    cache.set(covering, null);
    return null;
  }
  const base = roofCovering(covering).color;
  if (covering === 'clay-tile') drawClay(ctx, base);
  else if (covering === 'concrete-tile') drawConcreteTile(ctx, base);
  else if (covering === 'fibre-cement-sheet') drawCorrugated(ctx, base, 4, true);
  else drawRibbed(ctx, base, 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = `roof-covering-${covering}`;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.flipY = false;
  const [w, h] = COVERING_REPEAT_MM[covering];
  texture.repeat.set(1 / w, 1 / h);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  cache.set(covering, texture);
  return texture;
}
