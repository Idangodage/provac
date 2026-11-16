/**
 * A packaged unit's support as built, part by part, for its 3D body (three3d/supportDetailMeshes.ts): the concrete
 * with chamfered edges and the roofing turned up its sides, galvanised channel and hollow sections (not boxes), base
 * plates on grout with their anchors, flashing boots round posts on the roof, and each isolator with its own parts:
 * ribbed neoprene pads on a load plate, moulded neoprene mounts, coil springs between their plates with the levelling
 * bolt, restrained housings with their limit-stop bolts in neoprene bushings, studs with nuts, washers and neoprene
 * sleeves. The model's boxes (packagedSupport.ts) stay what the plan, the clash solids and the bill read.
 *
 * Local frame as the support's: z up from the unit's base (the support below, to z = -heightMm).
 *
 * PURE.
 */
import type { PackagedBasePlate, PackagedIsolator, PackagedSupport, PackagedSupportPart } from './packagedSupport';

export type SupportDetailMaterial =
  | 'concrete' | 'grout' | 'membrane' | 'sheet' | 'galvanised' | 'zinc' | 'neoprene' | 'spring' | 'powder' | 'aluminium'
  // A split system's units, drawn the same way (split/splitUnitDetails.ts): the painted casing and its darker trim,
  // the condenser and evaporator coils' fins, black guards and louvres, copper, insulation, the openings and filters.
  | 'casing' | 'casing-trim' | 'coil' | 'grille' | 'copper' | 'insulation' | 'supply-mouth' | 'return-mouth' | 'filter';

/** A primitive's axis: x, y, or z (upright, the default). */
export type DetailAxis = 'x' | 'y' | 'z';

type V3 = { x: number; y: number; z: number };

export type SupportPrimitive =
  /** A box, turned (degrees) about x and then z when given (a fan blade's pitch and its angle round the hub). */
  | { shape: 'box'; material: SupportDetailMaterial; centre: V3; size: V3; turnDeg?: { x?: number; z?: number } }
  /** A box whose top edges are chamfered (cast concrete). */
  | { shape: 'chamfered-box'; material: SupportDetailMaterial; centre: V3; size: V3; chamferMm: number }
  /** A cylinder (or frustum; `sides` 6: a hex nut), upright unless along another axis. */
  | { shape: 'cylinder'; material: SupportDetailMaterial; centre: V3; radiusMm: number; radiusTopMm?: number; heightMm: number; sides: number; axis?: DetailAxis }
  /** A ring (a torus) round an axis, upright unless given (a fan guard's wire, a venturi's lip). */
  | { shape: 'ring'; material: SupportDetailMaterial; centre: V3; radiusMm: number; tubeMm: number; axis?: DetailAxis }
  /** A coil spring standing on `base`. */
  | { shape: 'coil'; material: SupportDetailMaterial; base: V3; coilRadiusMm: number; wireRadiusMm: number; heightMm: number; turns: number }
  /** A parallel flange channel along x or y, its flanges toward `opensTo` across it. */
  | { shape: 'channel'; material: SupportDetailMaterial; centre: V3; lengthMm: number; alongX: boolean; depthMm: number; flangeMm: number; webMm: number; flangeThicknessMm: number; opensTo: 1 | -1 }
  /** An upright square hollow section. */
  | { shape: 'hollow-square'; material: SupportDetailMaterial; centre: V3; sizeMm: number; wallMm: number; heightMm: number };

// --- Fixings (mm): M12 studs and bolts, M16 levelling bolts ---------------------------------------------------------

const STUD = { radiusMm: 6, washerRadiusMm: 12, washerMm: 2.5, nutRadiusMm: 10.5, nutMm: 10, sleeveRadiusMm: 9, sleeveMm: 4, beyondMm: 18 };
const LEVELLING = { radiusMm: 8, nutRadiusMm: 13.5, nutMm: 13, washerRadiusMm: 16, washerMm: 3 };
/** How high the roofing is turned up the sides of concrete on a roof, and how far it stands off them (mm). */
const UPSTAND_MM = 150;
const MEMBRANE_MM = 6;
const CHAMFER_MM = 20;

const box = (material: SupportDetailMaterial, centre: V3, size: V3): SupportPrimitive => ({ shape: 'box', material, centre, size });
const cylinder = (material: SupportDetailMaterial, centre: V3, radiusMm: number, heightMm: number, sides = 20, radiusTopMm?: number): SupportPrimitive =>
  ({ shape: 'cylinder', material, centre, radiusMm, heightMm, sides, ...(radiusTopMm !== undefined ? { radiusTopMm } : {}) });

/**
 * A stud or bolt through a plate: the stud from `seatZ` (the plate's underside) past the plate's top, a neoprene
 * sleeve where the isolator is isolated from its fixing, a washer and a nut.
 */
function fixing(out: SupportPrimitive[], x: number, y: number, seatZ: number, plateMm: number, sleeve: boolean): void {
  const top = seatZ + plateMm;
  let z = top;
  if (sleeve) {
    out.push(cylinder('neoprene', { x, y, z: z + STUD.sleeveMm / 2 }, STUD.sleeveRadiusMm, STUD.sleeveMm, 16));
    z += STUD.sleeveMm;
  }
  out.push(cylinder('zinc', { x, y, z: z + STUD.washerMm / 2 }, STUD.washerRadiusMm, STUD.washerMm, 18));
  z += STUD.washerMm;
  out.push(cylinder('zinc', { x, y, z: z + STUD.nutMm / 2 }, STUD.nutRadiusMm, STUD.nutMm, 6));
  const stud = z + STUD.beyondMm - seatZ;
  out.push(cylinder('zinc', { x, y, z: seatZ + stud / 2 }, STUD.radiusMm, stud, 10));
}

/** The levelling bolt from a top plate up into the unit's base rail (z = 0): its washer and lock nut on the plate. */
function levelling(out: SupportPrimitive[], x: number, y: number, plateTopZ: number): void {
  out.push(cylinder('zinc', { x, y, z: plateTopZ + LEVELLING.washerMm / 2 }, LEVELLING.washerRadiusMm, LEVELLING.washerMm, 18));
  out.push(cylinder('zinc', { x, y, z: plateTopZ + LEVELLING.washerMm + LEVELLING.nutMm / 2 }, LEVELLING.nutRadiusMm, LEVELLING.nutMm, 6));
  out.push(cylinder('zinc', { x, y, z: plateTopZ / 2 }, LEVELLING.radiusMm, Math.max(1, -plateTopZ), 12));
}

/** A loaded spring's turns: its coils about 2.4 wire diameters apart, never closed up (2.5 to 6 turns). */
function coilTurns(heightMm: number, wireRadiusMm: number): number {
  return Math.max(2.5, Math.min(6, heightMm / (2.4 * 2 * wireRadiusMm)));
}

/** Plan offsets (along, across) of an isolator mapped to x/y. */
function placer(isolator: PackagedIsolator) {
  return (along: number, across: number): { x: number; y: number } => (isolator.alongX
    ? { x: isolator.at.x + along, y: isolator.at.y + across }
    : { x: isolator.at.x + across, y: isolator.at.y + along });
}

/** A box sized along and across the isolator's line, mapped to x/y. */
function sized(isolator: PackagedIsolator, along: number, across: number, height: number): V3 {
  return isolator.alongX ? { x: along, y: across, z: height } : { x: across, y: along, z: height };
}

/** Ribbed neoprene pads: two layers of ribs on a galvanised separator plate, a steel load plate on top. */
function neopreneParts(out: SupportPrimitive[], isolator: PackagedIsolator): void {
  const { along, across } = isolator.baseMm;
  const at = placer(isolator);
  const z0 = isolator.at.z;
  const ribs = 7;
  const pitch = across / ribs;
  const layer = (bottom: number) => {
    out.push(box('neoprene', { ...at(0, 0), z: bottom + 2 }, sized(isolator, along, across, 4)));
    for (let k = 0; k < ribs; k += 1) {
      out.push(box('neoprene', { ...at(0, -across / 2 + pitch * (k + 0.5)), z: bottom + 4 + 3 }, sized(isolator, along, pitch * 0.62, 6)));
    }
  };
  layer(z0);
  out.push(box('galvanised', { ...at(0, 0), z: z0 + 10 + 0.75 }, sized(isolator, along + 2, across + 2, 1.5)));
  layer(z0 + 11.5);
  const plate = isolator.heightMm - 21.5;
  out.push(box('galvanised', { ...at(0, 0), z: z0 + 21.5 + plate / 2 }, sized(isolator, along, across, plate)));
}

/** A double-deflection neoprene mount: its base plate fixed by two studs, the moulded body, the cap and the bolt. */
function mountParts(out: SupportPrimitive[], isolator: PackagedIsolator): void {
  const { along, across } = isolator.baseMm;
  const at = placer(isolator);
  const z0 = isolator.at.z;
  const plate = 6;
  out.push(box('galvanised', { ...at(0, 0), z: z0 + plate / 2 }, sized(isolator, along, across, plate)));
  for (const a of [-(along / 2 - 20), along / 2 - 20]) fixing(out, at(a, 0).x, at(a, 0).y, z0, plate, false);
  const body = isolator.heightMm - plate - 8 - LEVELLING.nutMm - LEVELLING.washerMm;
  const centre = at(0, 0);
  out.push(cylinder('neoprene', { ...centre, z: z0 + plate + body / 2 }, across / 2 - 3, body, 24, across / 2 - 15));
  const capTop = z0 + plate + body + 8;
  out.push(cylinder('galvanised', { ...centre, z: capTop - 4 }, across / 2 - 14, 8, 24));
  levelling(out, centre.x, centre.y, capTop);
}

/** An open spring mount: its base plate on a neoprene pad, two studs, the spring, its top plate and levelling bolt. */
function springParts(out: SupportPrimitive[], isolator: PackagedIsolator, deflectionMm: number): void {
  const { along, across } = isolator.baseMm;
  const at = placer(isolator);
  const z0 = isolator.at.z;
  const pad = 6;
  const plate = 8;
  out.push(box('neoprene', { ...at(0, 0), z: z0 + pad / 2 }, sized(isolator, along + 8, across + 8, pad)));
  out.push(box('powder', { ...at(0, 0), z: z0 + pad + plate / 2 }, sized(isolator, along, across, plate)));
  for (const a of [-(along / 2 - 18), along / 2 - 18]) fixing(out, at(a, 0).x, at(a, 0).y, z0 + pad, plate, true);
  const top = 12;
  const head = LEVELLING.nutMm + LEVELLING.washerMm + 8;
  const coil = isolator.heightMm - pad - plate - top - head;
  const centre = at(0, 0);
  const coilRadius = across / 2 - 12;
  const wire = deflectionMm > 30 ? 7.5 : 6.5;
  out.push({ shape: 'coil', material: 'spring', base: { ...centre, z: z0 + pad + plate }, coilRadiusMm: coilRadius, wireRadiusMm: wire, heightMm: coil, turns: coilTurns(coil, wire) });
  out.push(cylinder('powder', { ...centre, z: z0 + pad + plate + coil + top / 2 }, coilRadius + 9, top, 24));
  levelling(out, centre.x, centre.y, z0 + pad + plate + coil + top);
}

/**
 * A restrained spring mount: its base plate on a neoprene pad fixed by four studs, the housing's two side plates, the
 * floating top plate held by two limit-stop bolts in neoprene bushings, the spring inside, the levelling bolt.
 */
function restrainedParts(out: SupportPrimitive[], isolator: PackagedIsolator, deflectionMm: number): void {
  const { along, across } = isolator.baseMm;
  const at = placer(isolator);
  const z0 = isolator.at.z;
  const pad = 6;
  const plate = 10;
  out.push(box('neoprene', { ...at(0, 0), z: z0 + pad / 2 }, sized(isolator, along + 8, across + 8, pad)));
  out.push(box('powder', { ...at(0, 0), z: z0 + pad + plate / 2 }, sized(isolator, along, across, plate)));
  for (const a of [-(along / 2 - 20), along / 2 - 20]) {
    for (const b of [-(across / 2 - 18), across / 2 - 18]) fixing(out, at(a, b).x, at(a, b).y, z0 + pad, plate, true);
  }
  const head = LEVELLING.nutMm + LEVELLING.washerMm + 8;
  const topPlate = 12;
  const sides = isolator.heightMm - pad - plate - head;
  const wall = 10;
  // The housing's side plates at the ends, a lip on each carrying a limit-stop bolt.
  for (const sign of [-1, 1]) {
    const a = sign * (along / 2 - 40 - wall / 2);
    out.push(box('powder', { ...at(a, 0), z: z0 + pad + plate + sides / 2 }, sized(isolator, wall, across - 24, sides)));
    out.push(box('powder', { ...at(sign * (along / 2 - 40 + 12), 0), z: z0 + pad + plate + sides - 5 }, sized(isolator, 34, across - 24, 10)));
  }
  // The floating top plate between them, 6 mm clear of the lips' bolts' bushings.
  const topZ = z0 + pad + plate + sides - topPlate - 16;
  out.push(box('powder', { ...at(0, 0), z: topZ + topPlate / 2 }, sized(isolator, along - 2 * (40 + wall) - 8, across - 30, topPlate)));
  for (const sign of [-1, 1]) {
    const bolt = at(sign * (along / 2 - 40 + 14), 0);
    const lipTop = z0 + pad + plate + sides;
    out.push(cylinder('neoprene', { ...bolt, z: lipTop + 5 }, 11, 10, 16));
    out.push(cylinder('zinc', { ...bolt, z: lipTop + 10 + STUD.nutMm / 2 }, STUD.nutRadiusMm, STUD.nutMm, 6));
    out.push(cylinder('zinc', { ...bolt, z: lipTop - 20 + 25 }, STUD.radiusMm + 1, 50, 10));
  }
  const coil = topZ - (z0 + pad + plate);
  const centre = at(0, 0);
  const wire = deflectionMm > 30 ? 7.5 : 6.5;
  out.push({ shape: 'coil', material: 'spring', base: { ...centre, z: z0 + pad + plate }, coilRadiusMm: Math.min(across / 2 - 22, 46), wireRadiusMm: wire, heightMm: coil, turns: coilTurns(coil, wire) });
  levelling(out, centre.x, centre.y, topZ + topPlate);
}

/** A curb's spring rail: aluminium rails top and bottom, springs between them, a weather seal low on its outer face. */
function springRailParts(out: SupportPrimitive[], part: PackagedSupportPart, deflectionMm: number): void {
  const alongX = part.size.x >= part.size.y;
  const length = alongX ? part.size.x : part.size.y;
  const across = alongX ? part.size.y : part.size.x;
  const rail = 25;
  const bottom = part.centre.z - part.size.z / 2;
  const top = part.centre.z + part.size.z / 2;
  const at = (a: number) => (alongX ? { x: part.centre.x + a, y: part.centre.y } : { x: part.centre.x, y: part.centre.y + a });
  const size = (l: number, w: number, h: number): V3 => (alongX ? { x: l, y: w, z: h } : { x: w, y: l, z: h });
  out.push(box('aluminium', { ...at(0), z: bottom + rail / 2 }, size(length, across, rail)));
  out.push(box('aluminium', { ...at(0), z: top - rail / 2 }, size(length, across, rail)));
  const count = Math.max(2, Math.floor(length / 450) + 1);
  for (let k = 0; k < count; k += 1) {
    const a = -length / 2 + 80 + ((length - 160) * k) / (count - 1);
    const wire = deflectionMm > 30 ? 5 : 4.5;
    out.push({ shape: 'coil', material: 'spring', base: { ...at(a), z: bottom + rail }, coilRadiusMm: across / 2 - 6, wireRadiusMm: wire, heightMm: part.size.z - 2 * rail, turns: coilTurns(part.size.z - 2 * rail, wire) });
  }
  // (The seal hangs on the outer face: the side away from the curb's centre.)
  const outward = alongX ? Math.sign(part.centre.y) || 1 : Math.sign(part.centre.x) || 1;
  const sealAt = alongX ? { x: part.centre.x, y: part.centre.y + outward * (across / 2 + 2) } : { x: part.centre.x + outward * (across / 2 + 2), y: part.centre.y };
  out.push(box('neoprene', { ...sealAt, z: bottom + rail + 18 }, alongX ? { x: length, y: 3, z: 36 } : { x: 3, y: length, z: 36 }));
}

/** A base plate on grout with its anchors; on the roof slab, the flashing boot round its post. */
function basePlateParts(out: SupportPrimitive[], plate: PackagedBasePlate, roof: boolean): void {
  const { x, y } = plate.at;
  const groutTop = plate.at.z;
  out.push(box('grout', { x, y, z: groutTop - plate.groutMm / 2 }, { x: plate.sizeMm + 30, y: plate.sizeMm + 30, z: plate.groutMm }));
  out.push(box('galvanised', { x, y, z: groutTop + plate.thicknessMm / 2 }, { x: plate.sizeMm, y: plate.sizeMm, z: plate.thicknessMm }));
  const inset = plate.sizeMm / 2 - 35;
  for (const dx of [-inset, inset]) {
    for (const dy of [-inset, inset]) fixing(out, x + dx, y + dy, groutTop, plate.thicknessMm, false);
  }
  // Gussets between the plate and the post, one each side.
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const reach = (plate.sizeMm - plate.postMm) / 2 - 10;
    out.push(box('galvanised', { x: x + dx * (plate.postMm / 2 + reach / 2), y: y + dy * (plate.postMm / 2 + reach / 2), z: groutTop + plate.thicknessMm + 30 },
      dx ? { x: reach, y: 8, z: 60 } : { x: 8, y: reach, z: 60 }));
  }
  if (plate.seat === 'slab' && roof) {
    const r = plate.postMm / 2;
    out.push(cylinder('membrane', { x, y, z: groutTop + plate.thicknessMm + 75 }, r + 55, 150, 24, r + 6));
    out.push(cylinder('zinc', { x, y, z: groutTop + plate.thicknessMm + 150 + 8 }, r + 8, 16, 24));
  }
}

/** The small builders, for the units drawn the same way (split/splitUnitDetails.ts). */
export { box as detailBox, cylinder as detailCylinder, coilTurns };

/** The support's 3D parts as built. */
export function supportDetailPrimitives(support: PackagedSupport): SupportPrimitive[] {
  const out: SupportPrimitive[] = [];
  const roof = support.stand === 'roof';
  for (const part of support.parts) {
    const { centre, size } = part;
    switch (part.part) {
      case 'plinth':
      case 'kerb':
      case 'upstand':
      case 'footing':
      case 'pad': {
        const chamfer = Math.min(CHAMFER_MM, size.z / 4, Math.min(size.x, size.y) / 4);
        out.push({ shape: 'chamfered-box', material: 'concrete', centre, size, chamferMm: chamfer });
        if (roof) {
          // The roofing turned up its sides and sealed under the chamfer.
          const up = Math.min(UPSTAND_MM, size.z - chamfer - 5);
          out.push(box('membrane', { x: centre.x, y: centre.y, z: centre.z - size.z / 2 + up / 2 }, { x: size.x + 2 * MEMBRANE_MM, y: size.y + 2 * MEMBRANE_MM, z: up }));
        }
        break;
      }
      case 'rail':
      case 'cross-member':
      case 'skid': {
        const alongX = size.x >= size.y;
        const across = alongX ? centre.y : centre.x;
        out.push({
          shape: 'channel', material: 'galvanised', centre, lengthMm: alongX ? size.x : size.y, alongX,
          depthMm: size.z, flangeMm: alongX ? size.y : size.x, webMm: 6.5, flangeThicknessMm: 9.5, opensTo: across > 0 ? -1 : 1,
        });
        break;
      }
      case 'leg':
        out.push({ shape: 'hollow-square', material: 'galvanised', centre, sizeMm: size.x, wallMm: 5, heightMm: size.z });
        // The cap plate welded on top, under the rail.
        out.push(box('galvanised', { x: centre.x, y: centre.y, z: centre.z + size.z / 2 - 5 }, { x: size.x + 20, y: size.y + 20, z: 10 }));
        break;
      case 'curb': {
        out.push(box('sheet', centre, size));
        if (roof) {
          const up = Math.min(UPSTAND_MM, size.z - 40);
          out.push(box('membrane', { x: centre.x, y: centre.y, z: centre.z - size.z / 2 + up / 2 }, { x: size.x + 2 * MEMBRANE_MM, y: size.y + 2 * MEMBRANE_MM, z: up }));
        }
        break;
      }
      case 'strip':
        out.push(box('neoprene', centre, size));
        break;
      case 'spring-rail':
        springRailParts(out, part, support.isolation.deflectionMm);
        break;
      default:
        // (Base plates and isolators are drawn from their own lists below; the adapter in the unit's own colour.)
        break;
    }
  }
  for (const plate of support.basePlates) basePlateParts(out, plate, roof);
  for (const isolator of support.isolators) {
    switch (support.isolation.kind) {
      case 'neoprene-pad': neopreneParts(out, isolator); break;
      case 'neoprene-mount': mountParts(out, isolator); break;
      case 'open-spring': springParts(out, isolator, support.isolation.deflectionMm); break;
      case 'restrained-spring': restrainedParts(out, isolator, support.isolation.deflectionMm); break;
      default: break;
    }
  }
  return out;
}
