/**
 * Pipe stands and portals as built, part by part, for the 3D (three3d/supportDetailMeshes.ts merges them per material):
 *  - an H-frame stand: two recycled-rubber feet (chamfered, black), a galvanised base plate on each, a 41 × 41 strut
 *    post on each, the strut across their tops (its slot dark along its top), a bolt head where each post meets it;
 *  - a low stand: the strut on a long rubber block;
 *  - on the strut, each line's clamp: a galvanised band round it (round an insulated line's insert) on a foot, its two
 *    bolted ears either side;
 *  - a pipe portal: its insulated curb (galvanised sheet), the roofing turned up its sides, an aluminium cap with a
 *    drip edge, and on the cap a rubber boot round each line, clamped at its top.
 * Model frame (mm, z up). PURE.
 */
import type { SupportPrimitive } from '../packaged/supportDetails';

import { PORTAL_HEIGHT_MM, STAND_FOOT, STRUT_MM, type PipePortal, type PipeStand } from './pipeStandLayout';

type V3 = { x: number; y: number; z: number };

/** A base plate on each foot, the post's bolt head, a clamp's band and ears (mm). */
const PLATE = { sizeMm: 100, thicknessMm: 6 };
const FOOT_CHAMFER_MM = 12;
const SLOT = { widthMm: 22, depthMm: 1.5 };
const CLAMP = { bandMm: 30, wallMm: 3, earMm: 12, earAcrossMm: 9 };
/** The portal: its curb's wall, the roofing turned up it (height, thickness), the cap (overhang, thickness, skirt). */
const CURB_WALL_MM = 50;
const UPSTAND = { heightMm: 150, thicknessMm: 6 };
const CAP = { overhangMm: 25, thicknessMm: 20, skirtMm: 40, skirtThicknessMm: 2 };
const BOOT = { baseClearMm: 28, topClearMm: 3, heightMm: 90 };

/**
 * Where a part goes in a stand's frame: `along` its run, `across` it (to the run's left), `z` up; and a box's size so.
 * The runs on stands are square to the plan (the routers' corridors), so the boxes stay square to it.
 */
function frame(stand: Pick<PipeStand, 'centre' | 'axis'>) {
  const alongX = Math.abs(stand.axis.x) >= Math.abs(stand.axis.y);
  const across = { x: -stand.axis.y, y: stand.axis.x };
  return {
    alongX,
    at: (along: number, sideways: number, z: number): V3 => ({
      x: stand.centre.x + stand.axis.x * along + across.x * sideways, y: stand.centre.y + stand.axis.y * along + across.y * sideways, z,
    }),
    size: (along: number, sideways: number, height: number): V3 => (alongX ? { x: along, y: sideways, z: height } : { x: sideways, y: along, z: height }),
  };
}

const box = (material: SupportPrimitive['material'], centre: V3, size: V3): SupportPrimitive => ({ shape: 'box', material, centre, size });

/** A stand's parts. */
export function pipeStandPrimitives(stand: PipeStand): SupportPrimitive[] {
  const out: SupportPrimitive[] = [];
  const { alongX, at, size } = frame(stand);
  const runAxis = alongX ? 'x' : 'y';
  const surface = stand.surfaceZ;
  const strutBottom = stand.strutTopZ - STRUT_MM;
  const half = stand.strutLengthMm / 2;
  if (stand.kind === 'h-frame') {
    for (const side of [-1, 1]) {
      const across = side * (half - 30);
      out.push({ shape: 'chamfered-box', material: 'neoprene', centre: at(0, across, surface + STAND_FOOT.heightMm / 2), size: size(STAND_FOOT.alongMm, STAND_FOOT.acrossMm, STAND_FOOT.heightMm), chamferMm: FOOT_CHAMFER_MM });
      const plateTop = surface + STAND_FOOT.heightMm + PLATE.thicknessMm;
      out.push(box('galvanised', at(0, across, plateTop - PLATE.thicknessMm / 2), size(PLATE.sizeMm, PLATE.sizeMm, PLATE.thicknessMm)));
      const post = Math.max(1, strutBottom - plateTop);
      out.push(box('galvanised', at(0, across, plateTop + post / 2), size(STRUT_MM, STRUT_MM, post)));
      // The bolt through the strut into the post's top fitting: its head on the strut.
      out.push({ shape: 'cylinder', material: 'zinc', centre: at(0, across, stand.strutTopZ + 4), radiusMm: 9, heightMm: 8, sides: 6 });
    }
  } else {
    const block = Math.max(20, strutBottom - surface);
    out.push({ shape: 'chamfered-box', material: 'neoprene', centre: at(0, 0, surface + block / 2), size: size(STAND_FOOT.alongMm, stand.strutLengthMm, block), chamferMm: Math.min(FOOT_CHAMFER_MM, block / 3) });
  }
  // The strut across, its slot along its top.
  out.push(box('galvanised', at(0, 0, strutBottom + STRUT_MM / 2), size(STRUT_MM, stand.strutLengthMm, STRUT_MM)));
  out.push(box('neoprene', at(0, 0, stand.strutTopZ + SLOT.depthMm / 2), size(SLOT.widthMm, stand.strutLengthMm - 10, SLOT.depthMm)));
  // Each line's clamp: its band round the line, on a foot from the strut, its ears either side.
  for (const clamp of stand.clamps) {
    const radius = clamp.outerDiameterMm / 2;
    out.push({ shape: 'cylinder', material: 'galvanised', centre: at(0, clamp.offsetMm, clamp.z), radiusMm: radius + CLAMP.wallMm, heightMm: CLAMP.bandMm, sides: 28, axis: runAxis });
    const foot = clamp.z - radius - stand.strutTopZ;
    if (foot > 0.5) out.push(box('zinc', at(0, clamp.offsetMm, stand.strutTopZ + foot / 2), size(CLAMP.bandMm - 6, 34, foot)));
    for (const side of [-1, 1]) {
      out.push(box('zinc', at(0, clamp.offsetMm + side * (radius + CLAMP.wallMm + CLAMP.earAcrossMm / 2), clamp.z), size(CLAMP.bandMm - 8, CLAMP.earAcrossMm, CLAMP.earMm)));
    }
  }
  return out;
}

/** A portal's parts. */
export function pipePortalPrimitives(portal: PipePortal): SupportPrimitive[] {
  const out: SupportPrimitive[] = [];
  const width = portal.maxX - portal.minX;
  const depth = portal.maxY - portal.minY;
  const cx = (portal.minX + portal.maxX) / 2;
  const cy = (portal.minY + portal.maxY) / 2;
  const z0 = portal.surfaceZ;
  const height = portal.heightMm || PORTAL_HEIGHT_MM;
  // The curb's four walls, and the roofing turned up their outside faces.
  const walls: Array<{ centre: { x: number; y: number }; size: { x: number; y: number }; out: { x: number; y: number } }> = [
    { centre: { x: cx, y: portal.minY + CURB_WALL_MM / 2 }, size: { x: width, y: CURB_WALL_MM }, out: { x: 0, y: -1 } },
    { centre: { x: cx, y: portal.maxY - CURB_WALL_MM / 2 }, size: { x: width, y: CURB_WALL_MM }, out: { x: 0, y: 1 } },
    { centre: { x: portal.minX + CURB_WALL_MM / 2, y: cy }, size: { x: CURB_WALL_MM, y: depth - 2 * CURB_WALL_MM }, out: { x: -1, y: 0 } },
    { centre: { x: portal.maxX - CURB_WALL_MM / 2, y: cy }, size: { x: CURB_WALL_MM, y: depth - 2 * CURB_WALL_MM }, out: { x: 1, y: 0 } },
  ];
  for (const wall of walls) {
    out.push(box('sheet', { ...wall.centre, z: z0 + height / 2 }, { ...wall.size, z: height }));
    const face = { x: wall.centre.x + wall.out.x * (CURB_WALL_MM / 2 + UPSTAND.thicknessMm / 2), y: wall.centre.y + wall.out.y * (CURB_WALL_MM / 2 + UPSTAND.thicknessMm / 2) };
    const along = wall.out.x === 0 ? { x: wall.size.x + 2 * UPSTAND.thicknessMm, y: UPSTAND.thicknessMm } : { x: UPSTAND.thicknessMm, y: depth + 2 * UPSTAND.thicknessMm };
    out.push(box('membrane', { ...face, z: z0 + UPSTAND.heightMm / 2 }, { ...along, z: UPSTAND.heightMm }));
  }
  // The cap, its drip edge round it.
  const capTop = z0 + height + CAP.thicknessMm;
  out.push(box('aluminium', { x: cx, y: cy, z: z0 + height + CAP.thicknessMm / 2 }, { x: width + 2 * CAP.overhangMm, y: depth + 2 * CAP.overhangMm, z: CAP.thicknessMm }));
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
    const centre = { x: cx + dx * (width / 2 + CAP.overhangMm), y: cy + dy * (depth / 2 + CAP.overhangMm), z: capTop - CAP.thicknessMm - CAP.skirtMm / 2 };
    out.push(box('aluminium', centre, dx === 0
      ? { x: width + 2 * CAP.overhangMm, y: CAP.skirtThicknessMm, z: CAP.skirtMm }
      : { x: CAP.skirtThicknessMm, y: depth + 2 * CAP.overhangMm, z: CAP.skirtMm }));
  }
  // A boot round each line, clamped at its top.
  for (const pipe of portal.pipes) {
    const radius = pipe.outerDiameterMm / 2;
    out.push({ shape: 'cylinder', material: 'neoprene', centre: { x: pipe.x, y: pipe.y, z: capTop + BOOT.heightMm / 2 }, radiusMm: radius + BOOT.baseClearMm, radiusTopMm: radius + BOOT.topClearMm, heightMm: BOOT.heightMm, sides: 28 });
    out.push({ shape: 'ring', material: 'zinc', centre: { x: pipe.x, y: pipe.y, z: capTop + BOOT.heightMm - 12 }, radiusMm: radius + BOOT.topClearMm + 1.5, tubeMm: 2.5 });
  }
  return out;
}
