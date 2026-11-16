/**
 * A split system's two units drawn as built, part by part (merged per material by three3d/supportDetailMeshes.ts, as
 * the packaged units' supports are):
 *
 *  - the air handler: its painted casing on a base rail, the band where the fan section sits on the coil section,
 *    corner trims, quarter-turn latches on its access panels and the maker's plate; the supply collars on top with
 *    their flanges and the dark mouths; the return low in its front, a flanged frame round the filters' pleated media;
 *    each circuit's copper stubs out of its right side through rubber grommets, the suction's insulation started on
 *    it; the drain nipple low on its left. Upright, on its pad and isolators (the support's parts); on its side, the
 *    same body turned and hung on a trapeze: a strut channel under each end on threaded rods beside the casing, nuts
 *    and washers under and over each channel, a spring hanger high in each rod, the rod's plate at the structure;
 *  - the condensing unit: its base rail with rigging slots, corner posts and top deck, the condenser coil's fins
 *    behind louvres round three sides, the compressor and control compartment behind solid panels at one end, each
 *    fan in its venturi with three pitched blades under a black wire guard, the service valves in their recess (a
 *    brass body, a stem cap, a gauge port and the copper stub per line), and its support's parts.
 *
 * Local frames as the element's (origin at its footprint centre, z up from its base). PURE.
 */
import type { HvacElement } from '../../../../types';
import { coilTurns, detailBox as box, detailCylinder as cylinder, supportDetailPrimitives, type DetailAxis, type SupportDetailMaterial, type SupportPrimitive } from '../packaged/supportDetails';

import {
  airHandlerLay,
  airHandlerModel,
  airHandlerUprightModel,
  condensingUnitModel,
  TRAPEZE_STRUT_MM,
  type CondensingUnitModel,
} from './splitUnitModel';

type V3 = { x: number; y: number; z: number };
type UnitShape = Pick<HvacElement, 'width' | 'depth' | 'height' | 'properties'>;

const ring = (material: SupportDetailMaterial, centre: V3, radiusMm: number, tubeMm: number, axis?: DetailAxis): SupportPrimitive =>
  ({ shape: 'ring', material, centre, radiusMm, tubeMm, ...(axis ? { axis } : {}) });
const along = (material: SupportDetailMaterial, centre: V3, radiusMm: number, lengthMm: number, axis: DetailAxis, sides = 20): SupportPrimitive =>
  ({ shape: 'cylinder', material, centre, radiusMm, heightMm: lengthMm, sides, axis });

/** A rectangular collar `heightMm` high standing on z0, round an opening w x d, its walls `wallMm` thick. */
function collar(out: SupportPrimitive[], material: SupportDetailMaterial, centre: { x: number; y: number }, w: number, d: number, z0: number, heightMm: number, wallMm: number): void {
  const z = z0 + heightMm / 2;
  out.push(box(material, { x: centre.x, y: centre.y - d / 2 + wallMm / 2, z }, { x: w, y: wallMm, z: heightMm }));
  out.push(box(material, { x: centre.x, y: centre.y + d / 2 - wallMm / 2, z }, { x: w, y: wallMm, z: heightMm }));
  out.push(box(material, { x: centre.x - w / 2 + wallMm / 2, y: centre.y, z }, { x: wallMm, y: d - 2 * wallMm, z: heightMm }));
  out.push(box(material, { x: centre.x + w / 2 - wallMm / 2, y: centre.y, z }, { x: wallMm, y: d - 2 * wallMm, z: heightMm }));
}

/** A frame on the front face (y = yFace, standing `proudMm` out): round an opening w x h centred at (x, z), `barMm` wide. */
function frontFrame(out: SupportPrimitive[], material: SupportDetailMaterial, x: number, z: number, w: number, h: number, yFace: number, barMm: number, proudMm: number): void {
  const y = yFace + proudMm / 2;
  out.push(box(material, { x, y, z: z + h / 2 + barMm / 2 }, { x: w + 2 * barMm, y: proudMm, z: barMm }));
  out.push(box(material, { x, y, z: z - h / 2 - barMm / 2 }, { x: w + 2 * barMm, y: proudMm, z: barMm }));
  out.push(box(material, { x: x - w / 2 - barMm / 2, y, z }, { x: barMm, y: proudMm, z: h }));
  out.push(box(material, { x: x + w / 2 + barMm / 2, y, z }, { x: barMm, y: proudMm, z: h }));
}

// --- The air handler ------------------------------------------------------------------------------------------------

const AHU = { baseMm: 50, trimMm: 30, bandMm: 8, collarMm: 35, flangeMm: 25, sheetMm: 3, stubMm: 90, insulationMm: 19 };

/** A primitive drawn upright, laid where the unit lies (a box's size swapped, a cylinder's or ring's axis turned). */
function layPrimitive(primitive: SupportPrimitive, laid: ReturnType<typeof airHandlerLay>, horizontal: boolean): SupportPrimitive {
  if (!horizontal) return primitive;
  const axisOf = (axis: DetailAxis | undefined): DetailAxis => (axis === 'x' ? 'z' : axis === 'y' ? 'y' : 'x');
  switch (primitive.shape) {
    case 'box':
      return { ...primitive, centre: laid.point(primitive.centre), size: laid.size(primitive.size) };
    case 'cylinder':
    case 'ring':
      return { ...primitive, centre: laid.point(primitive.centre), axis: axisOf(primitive.axis) };
    default:
      return primitive;
  }
}

/** The air handler's body in its upright frame. */
function airHandlerBody(element: UnitShape): SupportPrimitive[] {
  const model = airHandlerUprightModel(element);
  const { width: W, depth: D, height: H } = model.casing;
  const out: SupportPrimitive[] = [];
  const body = H - AHU.baseMm;
  out.push(box('casing-trim', { x: 0, y: 0, z: AHU.baseMm / 2 }, { x: W - 8, y: D - 8, z: AHU.baseMm }));
  out.push(box('casing', { x: 0, y: 0, z: AHU.baseMm + body / 2 }, { x: W, y: D, z: body }));
  // The fan section on the coil section: the band where they meet, round all four sides.
  const seamZ = AHU.baseMm + body * 0.5;
  out.push(box('casing-trim', { x: 0, y: 0, z: seamZ }, { x: W + 4, y: D + 4, z: AHU.bandMm }));
  // Corner trims up its vertical edges.
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    out.push(box('casing-trim', { x: sx * (W / 2 - AHU.trimMm / 2 + 1), y: sy * (D / 2 - AHU.trimMm / 2 + 1), z: AHU.baseMm + body / 2 }, { x: AHU.trimMm, y: AHU.trimMm, z: body }));
  }
  // The fan section's access panels: a seam between them on a wide unit, two latches each, the maker's plate.
  const panels = W > 1800 ? 2 : 1;
  const panelZ = seamZ + (H - seamZ) / 2;
  for (let k = 1; k < panels; k += 1) {
    out.push(box('casing-trim', { x: -W / 2 + (W * k) / panels, y: D / 2 + 1, z: panelZ }, { x: 5, y: 2, z: H - seamZ - 20 }));
  }
  for (let k = 0; k < panels; k += 1) {
    const x0 = -W / 2 + (W * k) / panels;
    for (const x of [x0 + 70, x0 + W / panels - 70]) {
      out.push(along('zinc', { x, y: D / 2 + 4, z: panelZ }, 14, 8, 'y', 18));
      out.push(box('casing-trim', { x, y: D / 2 + 9, z: panelZ }, { x: 6, y: 4, z: 22 }));
    }
  }
  out.push(box('filter', { x: W / 2 - 200, y: D / 2 + 1, z: H - 150 }, { x: 220, y: 2, z: 90 }));
  // The supply collars on top: the dark mouth, the collar, its flange turned out.
  for (const outlet of model.supplyOutlets) {
    const c = outlet.centre;
    out.push(box('supply-mouth', { x: c.x, y: c.y, z: H + 2 }, { x: outlet.widthMm - 2 * AHU.sheetMm, y: outlet.heightMm - 2 * AHU.sheetMm, z: 4 }));
    collar(out, 'casing-trim', c, outlet.widthMm, outlet.heightMm, H, AHU.collarMm, AHU.sheetMm);
    const top = H + AHU.collarMm - AHU.sheetMm / 2;
    const fw = outlet.widthMm + 2 * AHU.flangeMm;
    out.push(box('casing-trim', { x: c.x, y: c.y - outlet.heightMm / 2 - AHU.flangeMm / 2, z: top }, { x: fw, y: AHU.flangeMm, z: AHU.sheetMm }));
    out.push(box('casing-trim', { x: c.x, y: c.y + outlet.heightMm / 2 + AHU.flangeMm / 2, z: top }, { x: fw, y: AHU.flangeMm, z: AHU.sheetMm }));
    out.push(box('casing-trim', { x: c.x - outlet.widthMm / 2 - AHU.flangeMm / 2, y: c.y, z: top }, { x: AHU.flangeMm, y: outlet.heightMm, z: AHU.sheetMm }));
    out.push(box('casing-trim', { x: c.x + outlet.widthMm / 2 + AHU.flangeMm / 2, y: c.y, z: top }, { x: AHU.flangeMm, y: outlet.heightMm, z: AHU.sheetMm }));
  }
  // The return low in its front: the dark opening, the filters' pleated media in their rack, the flanged frame.
  const ret = model.returnOpening;
  const rw = ret.widthMm;
  const rh = ret.heightMm;
  const rz = ret.centre.z;
  out.push(box('return-mouth', { x: 0, y: D / 2 + 1, z: rz }, { x: rw, y: 2, z: rh }));
  out.push(box('filter', { x: 0, y: D / 2 + 3, z: rz }, { x: rw - 50, y: 2, z: rh - 50 }));
  const pleats = Math.max(4, Math.floor((rw - 50) / 45));
  for (let k = 1; k < pleats; k += 1) {
    out.push(box('return-mouth', { x: -(rw - 50) / 2 + ((rw - 50) * k) / pleats, y: D / 2 + 4.5, z: rz }, { x: 3, y: 1, z: rh - 50 }));
  }
  if (rw > 900) out.push(box('casing-trim', { x: 0, y: D / 2 + 5, z: rz }, { x: 24, y: 6, z: rh - 50 }));
  frontFrame(out, 'casing-trim', 0, rz, rw, rh, D / 2, 25, 20);
  // Each circuit's stubs out of its right side through grommets; the suction's insulation started on it.
  for (const circuit of model.connections) {
    const plateZ = (circuit.liquid.z + circuit.suction.z) / 2;
    out.push(box('casing-trim', { x: W / 2 + 1, y: circuit.liquid.y, z: plateZ }, { x: 2, y: 120, z: circuit.suction.z - circuit.liquid.z + 120 }));
    for (const [point, odMm, insulated] of [[circuit.liquid, circuit.liquidOdMm, false], [circuit.suction, circuit.suctionOdMm, true]] as const) {
      const r = odMm / 2;
      out.push(ring('neoprene', { x: W / 2 + 3, y: point.y, z: point.z }, r + 7, 4, 'x'));
      out.push(along('copper', { x: W / 2 + AHU.stubMm / 2, y: point.y, z: point.z }, r, AHU.stubMm, 'x', 16));
      if (insulated) out.push(along('insulation', { x: W / 2 + 10 + 25, y: point.y, z: point.z }, r + AHU.insulationMm, 50, 'x', 20));
    }
  }
  // The drain nipple low on its left side, a coupling on its end.
  const drain = model.drain;
  const dx = drain.centre.x + Math.sign(drain.normal.x) * 35;
  out.push(along('zinc', { x: dx, y: drain.centre.y, z: drain.centre.z }, drain.diameterMm / 2, 70, 'x', 18));
  out.push(along('zinc', { x: drain.centre.x + Math.sign(drain.normal.x) * 62, y: drain.centre.y, z: drain.centre.z }, drain.diameterMm / 2 + 5, 18, 'x', 6));
  return out;
}

/** A spring hanger in a rod at `z` (its housing's bottom): plates and straps, the spring, the neoprene element. */
function springHanger(out: SupportPrimitive[], x: number, y: number, z: number): void {
  const housing = 130;
  out.push(box('powder', { x, y, z: z + 3 }, { x: 70, y: 70, z: 6 }));
  out.push(box('powder', { x, y, z: z + housing - 3 }, { x: 70, y: 70, z: 6 }));
  for (const side of [-1, 1]) out.push(box('powder', { x: x + side * 38, y, z: z + housing / 2 }, { x: 6, y: 50, z: housing }));
  const springMm = 80;
  out.push({ shape: 'coil', material: 'spring', base: { x, y, z: z + 6 }, coilRadiusMm: 24, wireRadiusMm: 4, heightMm: springMm, turns: coilTurns(springMm, 4) });
  out.push(cylinder('neoprene', { x, y, z: z + housing - 6 - 12 }, 22, 24, 20));
}

/** A nut over a washer on a rod, the washer's face at `faceZ`, toward `dir` (+1 up, -1 down). */
function nutAndWasher(out: SupportPrimitive[], x: number, y: number, faceZ: number, dir: 1 | -1): void {
  out.push(cylinder('zinc', { x, y, z: faceZ + dir * 1.5 }, 13, 3, 18));
  out.push(cylinder('zinc', { x, y, z: faceZ + dir * (3 + 5) }, 10.5, 10, 6));
}

/** A hung air handler's trapeze, rods and spring hangers (its own frame, as it lies), the rods up to `rodTopMm`. */
function airHandlerHangers(element: UnitShape, rodTopMm: number): SupportPrimitive[] {
  const model = airHandlerModel(element);
  const out: SupportPrimitive[] = [];
  const strut = TRAPEZE_STRUT_MM;
  for (const channel of model.trapeze) {
    out.push({
      shape: 'channel', material: 'galvanised', centre: { x: channel.x, y: 0, z: -strut / 2 }, lengthMm: channel.lengthMm, alongX: false,
      depthMm: strut, flangeMm: strut, webMm: 2.5, flangeThicknessMm: 2.5, opensTo: channel.x > 0 ? 1 : -1,
    });
  }
  const top = Math.max(model.casing.height + 250, rodTopMm);
  for (const rod of model.hangers) {
    const bottom = -strut - 3 - 10 - 25;
    out.push(cylinder('zinc', { x: rod.x, y: rod.y, z: (bottom + top) / 2 }, 6, top - bottom, 10));
    nutAndWasher(out, rod.x, rod.y, -strut, -1);
    nutAndWasher(out, rod.x, rod.y, 0, 1);
    // The spring hanger high in the rod, clear of the casing's top.
    const hangerZ = Math.max(model.casing.height + 60, top - 120 - 130);
    springHanger(out, rod.x, rod.y, hangerZ);
    out.push(box('galvanised', { x: rod.x, y: rod.y, z: top - 3 }, { x: 80, y: 80, z: 6 }));
  }
  return out;
}

/**
 * The air handler's parts as built (its own frame). `rodTopMm`: on its side, where the structure it hangs from is
 * above its base (else 400 mm over its top).
 */
export function airHandlerDetailPrimitives(element: UnitShape, options: { rodTopMm?: number | null } = {}): SupportPrimitive[] {
  const upright = airHandlerUprightModel(element);
  const horizontal = upright.arrangement === 'horizontal';
  const laid = airHandlerLay(upright.casing, upright.arrangement);
  const out = airHandlerBody(element).map((primitive) => layPrimitive(primitive, laid, horizontal));
  if (horizontal) {
    const lyingHeight = upright.casing.width;
    const rodTop = typeof options.rodTopMm === 'number' && Number.isFinite(options.rodTopMm) ? options.rodTopMm : lyingHeight + 400;
    out.push(...airHandlerHangers(element, rodTop));
  } else if (upright.support) {
    out.push(...supportDetailPrimitives(upright.support));
  }
  return out;
}

// --- The condensing unit --------------------------------------------------------------------------------------------

const CU = { baseMm: 70, deckMm: 40, postMm: 70, slatPitchMm: 40, slatMm: 14, coilInsetMm: 12, coilMm: 30, guardLiftMm: 42 };

type Face = 'front' | 'back' | 'left' | 'right';

/** A face's plane and its run: along x (front, back) or y (left, right), outward sign, the casing's half-sizes. */
function faceFrame(face: Face, casing: CondensingUnitModel['casing']) {
  const alongX = face === 'front' || face === 'back';
  const sign = face === 'front' || face === 'right' ? 1 : -1;
  const half = alongX ? casing.depth / 2 : casing.width / 2;
  const runHalf = alongX ? casing.width / 2 : casing.depth / 2;
  return { alongX, sign, half, runHalf };
}

/** A face's run outside the compartment (from, to along its run). */
function coilSpan(face: Face, model: CondensingUnitModel): { from: number; to: number } | null {
  const frame = faceFrame(face, model.casing);
  let from = -frame.runHalf + CU.postMm;
  let to = frame.runHalf - CU.postMm;
  const runAxis = frame.alongX ? 'x' : 'y';
  if (model.compartment.axis === runAxis) {
    if (model.compartment.from <= from + 1) from = Math.max(from, model.compartment.to);
    else to = Math.min(to, model.compartment.from);
  }
  return to - from > 100 ? { from, to } : null;
}

function condensingUnitBody(model: CondensingUnitModel): SupportPrimitive[] {
  const { width: W, depth: D, height: H } = model.casing;
  const out: SupportPrimitive[] = [];
  const coilBottom = CU.baseMm;
  const coilTop = H - CU.deckMm;
  const coilH = coilTop - coilBottom;
  const midZ = coilBottom + coilH / 2;
  // The base rail, its rigging slots along the longer sides.
  out.push(box('casing-trim', { x: 0, y: 0, z: CU.baseMm / 2 }, { x: W, y: D, z: CU.baseMm }));
  const longX = W >= D;
  for (const sign of [-1, 1]) {
    for (const t of [-0.3, 0.3]) {
      out.push(longX
        ? box('grille', { x: t * W, y: sign * (D / 2 + 0.5), z: CU.baseMm / 2 }, { x: 180, y: 2, z: 30 })
        : box('grille', { x: sign * (W / 2 + 0.5), y: t * D, z: CU.baseMm / 2 }, { x: 2, y: 180, z: 30 }));
    }
  }
  // The interior in shadow, the corner posts, the top deck.
  out.push(box('grille', { x: 0, y: 0, z: midZ }, { x: W - 2 * (CU.coilInsetMm + CU.coilMm), y: D - 2 * (CU.coilInsetMm + CU.coilMm), z: coilH }));
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    out.push(box('casing', { x: sx * (W / 2 - CU.postMm / 2), y: sy * (D / 2 - CU.postMm / 2), z: midZ }, { x: CU.postMm, y: CU.postMm, z: coilH }));
  }
  out.push(box('casing', { x: 0, y: 0, z: H - CU.deckMm / 2 }, { x: W, y: D, z: CU.deckMm }));
  // The compressor and control compartment: solid panels, a seam and two latches on each outer face, the maker's plate.
  const c = model.compartment;
  const cLen = c.to - c.from;
  const cMid = (c.from + c.to) / 2;
  out.push(c.axis === 'x'
    ? box('casing', { x: cMid, y: 0, z: midZ }, { x: cLen, y: D, z: coilH })
    : box('casing', { x: 0, y: cMid, z: midZ }, { x: W, y: cLen, z: coilH }));
  const outerFaces: Face[] = c.axis === 'x' ? ['front', 'back', c.from <= -W / 2 + 1 ? 'left' : 'right'] : ['left', 'right', 'front'];
  for (const face of outerFaces) {
    const f = faceFrame(face, model.casing);
    const onRun = (f.alongX ? 'x' : 'y') === c.axis;
    const runMid = onRun ? cMid : 0;
    const runLen = onRun ? cLen : (f.alongX ? W : D);
    const point = (run: number, z: number): V3 => (f.alongX ? { x: run, y: f.sign * (f.half + 1), z } : { x: f.sign * (f.half + 1), y: run, z });
    const size = (run: number, z: number): V3 => (f.alongX ? { x: run, y: 2, z } : { x: 2, y: run, z });
    out.push(box('casing-trim', point(runMid, midZ), size(runLen - 2 * CU.postMm, 4)));
    for (const run of [runMid - runLen / 2 + CU.postMm + 60, runMid + runLen / 2 - CU.postMm - 60]) {
      for (const z of [midZ - coilH / 4, midZ + coilH / 4]) {
        out.push(f.alongX ? along('zinc', { x: run, y: f.sign * (f.half + 3), z }, 12, 6, 'y', 18) : along('zinc', { x: f.sign * (f.half + 3), y: run, z }, 12, 6, 'x', 18));
      }
    }
    if (face === outerFaces[2]) out.push(box('filter', point(runMid, coilTop - 140), size(Math.min(220, runLen - 2 * CU.postMm - 40), 90)));
  }
  // The condenser coil behind its louvres on each coil face.
  const slats = Math.max(4, Math.floor(coilH / CU.slatPitchMm));
  for (const face of model.coilFaces) {
    const span = coilSpan(face, model);
    if (!span) continue;
    const f = faceFrame(face, model.casing);
    const run = span.to - span.from;
    const runMid = (span.from + span.to) / 2;
    const coilAt = f.sign * (f.half - CU.coilInsetMm - CU.coilMm / 2);
    out.push(f.alongX
      ? box('coil', { x: runMid, y: coilAt, z: midZ }, { x: run, y: CU.coilMm, z: coilH })
      : box('coil', { x: coilAt, y: runMid, z: midZ }, { x: CU.coilMm, y: run, z: coilH }));
    for (let k = 0; k < slats; k += 1) {
      const z = coilBottom + (coilH * (k + 0.5)) / slats;
      const slatAt = f.sign * (f.half - 4);
      out.push(f.alongX
        ? box('casing', { x: runMid, y: slatAt, z }, { x: run, y: 8, z: CU.slatMm })
        : box('casing', { x: slatAt, y: runMid, z }, { x: 8, y: run, z: CU.slatMm }));
    }
  }
  // Each fan in its venturi, three pitched blades under a black wire guard.
  for (const fan of model.fans) {
    const r = fan.diameterMm / 2;
    out.push(ring('casing', { x: fan.x, y: fan.y, z: H + 6 }, r + 12, 10));
    out.push(cylinder('grille', { x: fan.x, y: fan.y, z: H + 1 }, r + 4, 2, 40));
    out.push(cylinder('casing-trim', { x: fan.x, y: fan.y, z: H + 14 }, r * 0.16, 22, 20));
    for (let k = 0; k < 3; k += 1) {
      const angle = (2 * Math.PI * k) / 3 + Math.PI / 6;
      out.push({
        shape: 'box', material: 'casing-trim',
        centre: { x: fan.x + Math.cos(angle) * r * 0.55, y: fan.y + Math.sin(angle) * r * 0.55, z: H + 14 },
        size: { x: r * 0.78, y: r * 0.36, z: 4 }, turnDeg: { x: 22, z: (angle * 180) / Math.PI },
      });
    }
    const guardZ = H + CU.guardLiftMm;
    for (const t of [0.22, 0.42, 0.62, 0.82, 1]) out.push(ring('grille', { x: fan.x, y: fan.y, z: guardZ }, (r + 8) * t, 2.5));
    for (let k = 0; k < 8; k += 1) {
      const angle = (Math.PI * k) / 8;
      out.push({ shape: 'box', material: 'grille', centre: { x: fan.x, y: fan.y, z: guardZ }, size: { x: 2 * (r + 8), y: 4, z: 4 }, turnDeg: { z: (angle * 180) / Math.PI } });
    }
    out.push(cylinder('grille', { x: fan.x, y: fan.y, z: guardZ }, r * 0.12, 5, 20));
    for (let k = 0; k < 4; k += 1) {
      const angle = (Math.PI * k) / 2 + Math.PI / 4;
      out.push(box('grille', { x: fan.x + Math.cos(angle) * (r + 8), y: fan.y + Math.sin(angle) * (r + 8), z: H + CU.guardLiftMm / 2 }, { x: 6, y: 6, z: CU.guardLiftMm }));
    }
  }
  // The service valves in their recess: per line a brass body, its stem cap, a gauge port, the copper stub.
  for (const valve of model.valves) {
    const nx = Math.sign(valve.normal.x) || 1;
    const face = nx * (W / 2);
    out.push(box('casing-trim', { x: face + nx, y: (valve.suction.y + valve.liquid.y) / 2, z: (valve.suction.z + valve.liquid.z) / 2 }, { x: 2, y: 150, z: valve.suction.z - valve.liquid.z + 120 }));
    for (const [point, odMm] of [[valve.liquid, valve.liquidOdMm], [valve.suction, valve.suctionOdMm]] as const) {
      const r = odMm / 2;
      const body = r + 10;
      out.push(along('copper', { x: face + nx * 22, y: point.y, z: point.z }, body, 44, 'x', 6));
      out.push(cylinder('zinc', { x: face + nx * 22, y: point.y, z: point.z + body + 11 }, 11, 22, 6));
      out.push(along('zinc', { x: face + nx * 14, y: point.y - body - 6, z: point.z }, 5, 12, 'y', 8));
      out.push(along('copper', { x: face + nx * (44 + 35), y: point.y, z: point.z }, r, 70, 'x', 16));
    }
  }
  return out;
}

/** The condensing unit's parts as built (its own frame): its body and its support's parts. */
export function condensingUnitDetailPrimitives(element: UnitShape): SupportPrimitive[] {
  const model = condensingUnitModel(element);
  return [...condensingUnitBody(model), ...supportDetailPrimitives(model.support)];
}
