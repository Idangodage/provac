/**
 * Air-cooled packaged and rooftop units (self-contained: compressor, condenser, evaporator and supply fan in one
 * casing; no refrigerant pipes leave it): the makers' data the library draws and the duct design reads. Every unit
 * carries its sources; each figure is the maker's own (`published`), read from the maker's dimensioned drawing
 * (`figure`), or a practice value used until the maker's figure is loaded (`planning`). Research and page references:
 * docs/hvac-packaged-rooftop-research.md.
 *
 * Local frame, as the duct ports' (duct/ductAirPorts.ts): origin at the footprint's centre, x along the casing's width,
 * y along its depth (model space, y down: +y is the casing's front, -y its back), z up from the base. Figures in the
 * makers' units are converted here, so the conversion can be checked against the page.
 */
import type { HvacElement } from '../types';

import type { UnitSpecSource } from './unitSpecifications';

/** Where a figure comes from. */
export type FigureBasis = 'published' | 'figure' | 'planning';

/** How a unit sends its air: openings in its base, inside a roof curb (down-flow), or side by side on one face. */
export type PackagedConfiguration = 'downflow' | 'horizontal';

/** Where a unit stands. */
export type PackagedPlacement = 'roof' | 'ground' | 'floor';

export type PackagedFace = 'front' | 'back' | 'left' | 'right' | 'base';

export interface PackagedOpening {
  kind: 'supply' | 'return';
  face: PackagedFace;
  /** The opening's centre in the local frame (mm); on a side face at its plane, in the base at z = 0. */
  centre: { x: number; y: number; z: number };
  /** Clear opening: along the face × up it on a side face; across (x) × along (y) in the base (mm). */
  widthMm: number;
  heightMm: number;
  basis: FigureBasis;
}

/** The supply fan's external static with the maker's standard motor and drive, by airflow (the fan tables). */
export interface PackagedFanPoint { airflowLs: number; minPa: number; maxPa: number }

export interface PackagedUnitSpecification {
  modelCode: string;
  manufacturer: string;
  /** Product range and type as the maker names them. */
  range: string;
  configuration: PackagedConfiguration;
  /** Where the maker shows it standing. */
  placements: PackagedPlacement[];
  nominalTons: number;
  /** Net (or nominal) cooling capacity at the rating conditions (kW). */
  coolingKw: number;
  /** Capacity at a high outdoor temperature where the maker gives it (kW, °C). */
  highAmbient?: { coolingKw: number; outdoorC: number };
  ratingConditions: string;
  /** Supply airflow (L/s); the nominal one is the maker's unless `nominalBasis` says otherwise. */
  airflow: { nominalLs: number; minLs: number | null; maxLs: number | null; nominalBasis?: FigureBasis };
  /** External static: rated, the whole range, and by airflow with the standard drive where the fan tables give it (Pa). */
  esp: { ratedPa: number | null; rangePa: [number, number] | null; standardDrive?: PackagedFanPoint[] };
  /** Casing width (x) × depth (y) × height (mm), outside the corner posts. */
  casingMm: { width: number; depth: number; height: number };
  weightKg: { value: number; basis: FigureBasis } | null;
  /** A roof curb under it (down-flow): outside length (along y) × width (x), height, its centre on the casing (mm). */
  curb?: { lengthMm: number; widthMm: number; heightMm: number; centreY: number; basis: FigureBasis };
  openings: PackagedOpening[];
  drain: { connection: string; diameterMm: number; face: Exclude<PackagedFace, 'base'>; centre: { x: number; y: number; z: number }; basis: FigureBasis };
  /** Clear space kept round it: service and airflow (mm); null where the maker sets none. */
  clearancesMm: { front: number | null; back: number | null; left: number | null; right: number | null; top: number | null; basis: FigureBasis; note: string };
  supplyFan: string;
  /** The condenser's fans on top: how many, their diameter, at which end of the casing (its coil's side). */
  condenserFans: { count: number; diameterMm: number; end: 'back' | 'front'; basis: FigureBasis };
  compressors: string;
  refrigerant: string;
  power: string;
  sources: UnitSpecSource[];
}

/** 1 cfm in L/s, 1 in. wg in Pa, 1 ft and 1 in. in mm. */
const CFM = 0.4719474;
const IN_WG = 249.089;
const FT = 304.8;
const IN = 25.4;
const cfm = (value: number) => Math.round(value * CFM);
const inWg = (value: number) => Math.round(value * IN_WG);
const ftIn = (feet: number, inches: number) => Math.round(feet * FT + inches * IN);

/** A side-by-side opening on the front face (+y), from the maker's front elevation: its distance from the face's left
 * or right end, width, bottom above the base and height (mm). */
function frontOpening(kind: 'supply' | 'return', casing: { width: number; depth: number }, from: { left: number } | { right: number },
  widthMm: number, bottomMm: number, heightMm: number, basis: FigureBasis): PackagedOpening {
  const x = 'left' in from ? -casing.width / 2 + from.left + widthMm / 2 : casing.width / 2 - from.right - widthMm / 2;
  return { kind, face: 'front', centre: { x, y: casing.depth / 2, z: bottomMm + heightMm / 2 }, widthMm, heightMm, basis };
}

// --- Carrier Desert Master 50TJM, 50 Hz ------------------------------------------------------------------------

const CARRIER_50TJM: UnitSpecSource = {
  id: 'carrier-50tjm-50hz-pdc',
  document: 'Carrier 50TJM single-packaged rooftop units, product data (50 Hz)',
  reference: 'Model number p.5; AHRI capacity ratings p.6; physical data (SI) p.8; unit dimensional drawings pp.9-10; fan performance pp.15-18',
  url: 'https://www.shareddocs.com/hvac/docs/1013/Public/0A/50TJM-PDC04-50hz.pdf',
};

const TJM_SMALL = { width: 2182, depth: 2338, height: 1348 };
const TJM_LARGE = { width: 2432, depth: 3098, height: 1374 };
const TJM_CLEARANCES = {
  front: null, back: 2134, left: 1219, right: 1219, top: 1829, basis: 'published' as const,
  note: 'Rear 2134 mm for coil removal (1219 mm if it comes out through the top); top 1829 mm for the condenser fans; sides 1219 mm for compressor, filter and control access (product data note 4).',
};
const TJM_COMMON = {
  manufacturer: 'Carrier',
  range: 'Desert Master 50TJM · single-packaged rooftop, side-by-side supply and return (50 Hz)',
  configuration: 'horizontal' as const,
  placements: ['roof', 'ground'] as PackagedPlacement[],
  ratingConditions: 'AHRI 210/240 or 360: 80 °F db / 67 °F wb indoor, 95 °F outdoor, side discharge, 0.4 in. wg external static (net)',
  compressors: '2 × scroll, two circuits (50 / 50 %)',
  refrigerant: 'R-410A',
  power: '400 V / 3 ph / 50 Hz',
  sources: [CARRIER_50TJM],
  clearancesMm: TJM_CLEARANCES,
  // Two 762 mm fans over the outdoor coil at the back (physical data p.8; drawings pp.9-10).
  condenserFans: { count: 2, diameterMm: 762, end: 'back' as const, basis: 'published' as const },
};
/** The standard motor and drive's range, from the bold part of a fan table: [cfm, min in. wg, max in. wg]. */
const fanPoints = (rows: Array<[number, number, number]>): PackagedFanPoint[] => rows.map(([flow, min, max]) => ({ airflowLs: cfm(flow), minPa: inWg(min), maxPa: inWg(max) }));

// --- Daikin UATQ-CGXY1U, 50 Hz ---------------------------------------------------------------------------------

const DAIKIN_UATQ: UnitSpecSource = {
  id: 'daikin-uatq-cgxy1u',
  document: 'Daikin MEA, High ambient high efficiency rooftop unit UATQ-CGXY1U 15-25 ton, cooling only 50 Hz (DMEA22-084UAE)',
  reference: 'Technical specifications p.7',
  url: 'https://www.daikinmea.com/content/dam/DameaWebsite/ProductGroups/Rooftops/UATQ-CGXYU%20Catalogue%20UAE.pdf',
};

/**
 * Daikin does not publish the UATQ-C's openings, drain or clearances in this catalogue: side-by-side openings on the
 * front face sized for 5 m/s at the rated airflow, as tall as half the casing (planning, until its dimension drawing).
 */
function planningFrontOpenings(casing: { width: number; depth: number; height: number }, airflowLs: number): PackagedOpening[] {
  const heightMm = Math.round(casing.height * 0.5);
  const widthMm = Math.min(Math.round(casing.width * 0.4), Math.round((airflowLs / 1000 / 5) / (heightMm / 1000) * 1000));
  const bottomMm = Math.round(casing.height * 0.15);
  const gap = Math.round(casing.width * 0.05);
  return [
    frontOpening('supply', casing, { left: gap }, widthMm, bottomMm, heightMm, 'planning'),
    frontOpening('return', casing, { right: gap }, widthMm, bottomMm, heightMm, 'planning'),
  ];
}
const DAIKIN_COMMON = {
  manufacturer: 'Daikin',
  range: 'UATQ-CGXY1U · high-ambient rooftop, cooling only (50 Hz)',
  configuration: 'horizontal' as const,
  placements: ['roof', 'ground'] as PackagedPlacement[],
  ratingConditions: '27 °C db / 19 °C wb indoor, 35 °C outdoor (T1); 46 °C outdoor (T3)',
  supplyFan: 'Belt driven (adjustable for airflow and static)',
  compressors: 'Scroll',
  refrigerant: 'R-410A',
  power: '380-415 V / 3 ph / 50 Hz',
  sources: [DAIKIN_UATQ],
  condenserFans: { count: 2, diameterMm: 762, end: 'back' as const, basis: 'planning' as const },
  clearancesMm: {
    front: 1200, back: 1200, left: 1200, right: 1200, top: 1500, basis: 'planning' as const,
    note: 'Not in the catalogue: practice values until Daikin\'s installation drawing is loaded.',
  },
};
const daikinDrain = (casing: { width: number; depth: number }) => ({
  connection: '3/4 in. (planning)', diameterMm: 19.05, face: 'right' as const,
  centre: { x: casing.width / 2, y: casing.depth / 2 - 500, z: 150 }, basis: 'planning' as const,
});

// --- Trane IntelliPak 1, 60 Hz ---------------------------------------------------------------------------------

const TRANE_INTELLIPAK: UnitSpecSource = {
  id: 'trane-rt-prc121h',
  document: 'Trane, Packaged rooftop air conditioners IntelliPak 1 with Symbio 800, 20 to 130 tons (RT-PRC121H-EN, 22 Aug 2026)',
  reference: 'General data p.48 (table 21); dimensions p.141 (table 97); downflow roof curb p.145 (figure 40, table 101); weights p.149 (table 103); static budget p.39',
  url: 'https://elibrary.tranetechnologies.com/public/commercial-hvac/Literature/Product%20Catalog/RT-PRC121H-EN_08222026.pdf',
};

/**
 * Down-flow: the curb under the air-handling end (y from -depth/2, its return end), the return opening 6 in. in from the
 * curb's end, the supply ahead of it towards the condenser section (positions read from figure 40; sizes table 101).
 */
function intellipakOpenings(casing: { width: number; depth: number }, curbLength: number, supplyAlong: number): PackagedOpening[] {
  const curbBack = -casing.depth / 2;
  const returnAlong = ftIn(2, 0); // K
  const returnAcross = ftIn(5, 8 + 13 / 16); // J
  const supplyAcross = ftIn(5, 9.5); // P
  return [
    { kind: 'return', face: 'base', centre: { x: 0, y: curbBack + 6 * IN + returnAlong / 2, z: 0 }, widthMm: returnAcross, heightMm: returnAlong, basis: 'figure' },
    { kind: 'supply', face: 'base', centre: { x: 0, y: curbBack + curbLength - 6 * IN - supplyAlong / 2, z: 0 }, widthMm: supplyAcross, heightMm: supplyAlong, basis: 'figure' },
  ];
}
const IPAK_SMALL = { width: ftIn(7, 6.5), depth: ftIn(24, 1 + 3 / 8), height: ftIn(7, 3) };
const IPAK_LARGE = { width: ftIn(7, 6.5), depth: ftIn(32, 10.5), height: ftIn(7, 3) };
const IPAK_CURB_SMALL = ftIn(16, 3 + 7 / 8);
const IPAK_CURB_LARGE = ftIn(19, 1 + 15 / 16);
const ipakCurb = (casing: { depth: number }, length: number) => ({
  lengthMm: length, widthMm: ftIn(7, 13 / 16), heightMm: ftIn(1, 2 + 1 / 16), centreY: -casing.depth / 2 + length / 2, basis: 'published' as const,
});
/** (Trane gives the supply fan's airflow range per size, no nominal airflow: 400 cfm per nominal ton, practice, until selected.) */
const IPAK_COMMON = {
  manufacturer: 'Trane',
  range: 'IntelliPak 1 · packaged rooftop, down-flow on a roof curb (60 Hz)',
  configuration: 'downflow' as const,
  placements: ['roof'] as PackagedPlacement[],
  ratingConditions: 'Nominal tons (AHRI 340/360; units above 63 t outside the certification)',
  supplyFan: 'Forward-curved, belt drive (FC) or eDrive direct-drive plenum',
  refrigerant: 'R-454B',
  power: '460 V / 3 ph / 60 Hz (others to order)',
  sources: [TRANE_INTELLIPAK],
  clearancesMm: {
    front: ftIn(8, 0), back: ftIn(6, 0), left: ftIn(6, 0), right: ftIn(6, 0), top: null, basis: 'figure' as const,
    note: '6 ft service clearance round the air-handling section and 8 ft at the condenser end (figure 37); units side by side 150 % apart (p.28).',
  },
};
/** Condenser fans 2 or 4 × 30 in. at the condenser end (table 21; figure 37 shows them at the end opposite the return). */
const ipakFans = (count: number) => ({ count, diameterMm: 30 * IN, end: 'front' as const, basis: 'published' as const });
const ipakDrain = (casing: { width: number; depth: number }) => ({
  connection: '1 in. NPT-F, both sides', diameterMm: 25.4, face: 'right' as const,
  centre: { x: casing.width / 2, y: -casing.depth / 2 + ftIn(7, 0), z: 6 * IN }, basis: 'figure' as const,
});

export const PACKAGED_UNIT_SPECIFICATIONS: Readonly<Record<string, PackagedUnitSpecification>> = {
  '50TJM-18': {
    ...TJM_COMMON, modelCode: '50TJM-18', nominalTons: 15, coolingKw: 50.6,
    airflow: { nominalLs: cfm(5300), minLs: cfm(4000), maxLs: cfm(7000) },
    esp: { ratedPa: inWg(0.4), rangePa: [inWg(0.2), inWg(1.8)], standardDrive: fanPoints([[4000, 0.8, 1.8], [4500, 0.8, 1.8], [5000, 0.8, 1.8], [5500, 0.6, 1.6], [6000, 0.6, 1.6], [6500, 0.4, 1.2], [7000, 0.2, 1.0]]) },
    casingMm: TJM_SMALL, weightKg: { value: 860, basis: 'published' },
    openings: [frontOpening('supply', TJM_SMALL, { left: 186 }, 638, 225, 898, 'published'), frontOpening('return', TJM_SMALL, { right: 243 }, 850, 225, 1000, 'published')],
    drain: { connection: '3/4 in.', diameterMm: 19.05, face: 'right', centre: { x: TJM_SMALL.width / 2, y: TJM_SMALL.depth / 2 - 562, z: 142 }, basis: 'figure' },
    supplyFan: 'Centrifugal forward-curved, belt drive, 3.0 kW',
  },
  '50TJM-24': {
    ...TJM_COMMON, modelCode: '50TJM-24', nominalTons: 19, coolingKw: 61.2,
    airflow: { nominalLs: cfm(6700), minLs: cfm(5000), maxLs: cfm(7500) },
    esp: { ratedPa: inWg(0.4), rangePa: [inWg(0.2), inWg(2.0)], standardDrive: fanPoints([[5000, 0.8, 2.0], [5500, 0.8, 1.8], [6000, 0.6, 1.8], [6500, 0.6, 1.6], [7000, 0.4, 1.2], [7500, 0.2, 0.8]]) },
    casingMm: TJM_SMALL, weightKg: { value: 880, basis: 'published' },
    openings: [frontOpening('supply', TJM_SMALL, { left: 186 }, 638, 225, 898, 'published'), frontOpening('return', TJM_SMALL, { right: 243 }, 850, 225, 1000, 'published')],
    drain: { connection: '3/4 in.', diameterMm: 19.05, face: 'right', centre: { x: TJM_SMALL.width / 2, y: TJM_SMALL.depth / 2 - 562, z: 142 }, basis: 'figure' },
    supplyFan: 'Centrifugal forward-curved, belt drive, 4.0 kW',
  },
  '50TJM-28': {
    ...TJM_COMMON, modelCode: '50TJM-28', nominalTons: 23, coolingKw: 76.0,
    airflow: { nominalLs: cfm(8000), minLs: cfm(5000), maxLs: cfm(8500) },
    esp: { ratedPa: inWg(0.4), rangePa: [inWg(0.4), inWg(2.0)], standardDrive: fanPoints([[5000, 1.0, 2.0], [5500, 1.0, 2.0], [6000, 1.0, 2.0], [6500, 1.0, 2.0], [7000, 0.8, 1.6], [7500, 0.6, 1.4], [8000, 0.4, 1.0], [8500, 0.4, 0.4]]) },
    casingMm: TJM_LARGE, weightKg: { value: 1125, basis: 'published' },
    openings: [frontOpening('supply', TJM_LARGE, { left: 252 }, 753, 260, 998, 'published'), frontOpening('return', TJM_LARGE, { right: 241 }, 850, 248, 1000, 'published')],
    drain: { connection: '3/4 in.', diameterMm: 19.05, face: 'right', centre: { x: TJM_LARGE.width / 2, y: TJM_LARGE.depth / 2 - 586, z: 165 }, basis: 'figure' },
    supplyFan: 'Centrifugal forward-curved, belt drive, 4.0 kW',
  },
  '50TJM-34': {
    ...TJM_COMMON, modelCode: '50TJM-34', nominalTons: 28, coolingKw: 88.8,
    airflow: { nominalLs: cfm(9000), minLs: cfm(7000), maxLs: cfm(10000) },
    esp: { ratedPa: inWg(0.4), rangePa: [inWg(0.2), inWg(2.0)], standardDrive: fanPoints([[7000, 0.6, 2.0], [7500, 0.6, 1.8], [8000, 0.4, 1.8], [8500, 0.2, 1.6], [9000, 0.2, 1.2], [9500, 0.2, 0.8], [10000, 0.2, 0.4]]) },
    casingMm: TJM_LARGE, weightKg: { value: 1150, basis: 'published' },
    openings: [frontOpening('supply', TJM_LARGE, { left: 252 }, 753, 260, 998, 'published'), frontOpening('return', TJM_LARGE, { right: 241 }, 850, 248, 1000, 'published')],
    drain: { connection: '3/4 in.', diameterMm: 19.05, face: 'right', centre: { x: TJM_LARGE.width / 2, y: TJM_LARGE.depth / 2 - 586, z: 165 }, basis: 'figure' },
    supplyFan: 'Centrifugal forward-curved, belt drive, 5.5 kW',
  },
  UATQ180CGXY1U: {
    ...DAIKIN_COMMON, modelCode: 'UATQ180CGXY1U', nominalTons: 15, coolingKw: 51.3, highAmbient: { coolingKw: 44.8, outdoorC: 46 },
    airflow: { nominalLs: cfm(7000), minLs: null, maxLs: null }, esp: { ratedPa: null, rangePa: [50, 500] },
    casingMm: { width: 1988, depth: 2079, height: 1690 }, weightKg: { value: 840, basis: 'published' },
    openings: planningFrontOpenings({ width: 1988, depth: 2079, height: 1690 }, cfm(7000)), drain: daikinDrain({ width: 1988, depth: 2079 }),
  },
  UATQ210CGXY1U: {
    ...DAIKIN_COMMON, modelCode: 'UATQ210CGXY1U', nominalTons: 17.5, coolingKw: 61.3, highAmbient: { coolingKw: 53.0, outdoorC: 46 },
    airflow: { nominalLs: cfm(7600), minLs: null, maxLs: null }, esp: { ratedPa: null, rangePa: [50, 500] },
    casingMm: { width: 2430, depth: 2190, height: 1650 }, weightKg: { value: 930, basis: 'published' },
    openings: planningFrontOpenings({ width: 2430, depth: 2190, height: 1650 }, cfm(7600)), drain: daikinDrain({ width: 2430, depth: 2190 }),
  },
  UATQ240CGXY1U: {
    ...DAIKIN_COMMON, modelCode: 'UATQ240CGXY1U', nominalTons: 20, coolingKw: 68.8, highAmbient: { coolingKw: 59.3, outdoorC: 46 },
    airflow: { nominalLs: cfm(8000), minLs: null, maxLs: null }, esp: { ratedPa: null, rangePa: [50, 500] },
    casingMm: { width: 2430, depth: 2190, height: 1650 }, weightKg: { value: 940, basis: 'published' },
    openings: planningFrontOpenings({ width: 2430, depth: 2190, height: 1650 }, cfm(8000)), drain: daikinDrain({ width: 2430, depth: 2190 }),
  },
  UATQ300CGXY1U: {
    ...DAIKIN_COMMON, modelCode: 'UATQ300CGXY1U', nominalTons: 25, coolingKw: 83.5, highAmbient: { coolingKw: 71.2, outdoorC: 46 },
    airflow: { nominalLs: cfm(9000), minLs: null, maxLs: null }, esp: { ratedPa: null, rangePa: [50, 500] },
    casingMm: { width: 2430, depth: 2210, height: 1950 }, weightKg: { value: 1090, basis: 'published' },
    openings: planningFrontOpenings({ width: 2430, depth: 2210, height: 1950 }, cfm(9000)), drain: daikinDrain({ width: 2430, depth: 2210 }),
  },
  'IntelliPak-20': {
    ...IPAK_COMMON, condenserFans: ipakFans(2), modelCode: 'IntelliPak-20', nominalTons: 20, coolingKw: Math.round(20 * 3.51685 * 10) / 10,
    airflow: { nominalLs: cfm(8000), minLs: cfm(4000), maxLs: cfm(9000), nominalBasis: 'planning' }, esp: { ratedPa: null, rangePa: [inWg(0.25), inWg(4.0)] },
    casingMm: IPAK_SMALL, weightKg: null, curb: ipakCurb(IPAK_SMALL, IPAK_CURB_SMALL),
    openings: intellipakOpenings(IPAK_SMALL, IPAK_CURB_SMALL, ftIn(2, 3 + 5 / 16)), drain: ipakDrain(IPAK_SMALL),
    compressors: 'Scroll, 1 circuit (100/82/40/23 %)',
  },
  'IntelliPak-30': {
    ...IPAK_COMMON, condenserFans: ipakFans(2), modelCode: 'IntelliPak-30', nominalTons: 30, coolingKw: Math.round(30 * 3.51685 * 10) / 10,
    airflow: { nominalLs: cfm(12000), minLs: cfm(6000), maxLs: cfm(13500), nominalBasis: 'planning' }, esp: { ratedPa: null, rangePa: [inWg(0.25), inWg(4.0)] },
    casingMm: IPAK_SMALL, weightKg: { value: Math.round(6309 * 0.45359237), basis: 'planning' }, curb: ipakCurb(IPAK_SMALL, IPAK_CURB_SMALL),
    openings: intellipakOpenings(IPAK_SMALL, IPAK_CURB_SMALL, ftIn(2, 3 + 5 / 16)), drain: ipakDrain(IPAK_SMALL),
    compressors: 'Scroll, 1 circuit (100/79/61/39/21 %)',
  },
  'IntelliPak-40': {
    ...IPAK_COMMON, condenserFans: ipakFans(4), modelCode: 'IntelliPak-40', nominalTons: 40, coolingKw: Math.round(40 * 3.51685 * 10) / 10,
    airflow: { nominalLs: cfm(16000), minLs: cfm(8000), maxLs: cfm(18000), nominalBasis: 'planning' }, esp: { ratedPa: null, rangePa: [inWg(0.25), inWg(4.0)] },
    casingMm: IPAK_LARGE, weightKg: { value: Math.round(10076 * 0.45359237), basis: 'planning' }, curb: ipakCurb(IPAK_LARGE, IPAK_CURB_LARGE),
    openings: intellipakOpenings(IPAK_LARGE, IPAK_CURB_LARGE, ftIn(2, 5 + 15 / 16)), drain: ipakDrain(IPAK_LARGE),
    compressors: 'Scroll, 2 circuits (100/74/48/24 %)',
  },
  'IntelliPak-50': {
    ...IPAK_COMMON, condenserFans: ipakFans(4), modelCode: 'IntelliPak-50', nominalTons: 50, coolingKw: Math.round(50 * 3.51685 * 10) / 10,
    airflow: { nominalLs: cfm(20000), minLs: cfm(10000), maxLs: cfm(22500), nominalBasis: 'planning' }, esp: { ratedPa: null, rangePa: [inWg(0.25), inWg(4.0)] },
    casingMm: IPAK_LARGE, weightKg: { value: Math.round(10076 * 0.45359237), basis: 'planning' }, curb: ipakCurb(IPAK_LARGE, IPAK_CURB_LARGE),
    openings: intellipakOpenings(IPAK_LARGE, IPAK_CURB_LARGE, ftIn(2, 5 + 15 / 16)), drain: ipakDrain(IPAK_LARGE),
    compressors: 'Scroll, 2 circuits (100/73/46/23 %)',
  },
};

/** The specification of a placed packaged unit, by its model code (or model), else null. */
export function packagedSpecificationFor(element: Pick<HvacElement, 'properties'>): PackagedUnitSpecification | null {
  for (const key of ['modelCode', 'model']) {
    const value = element.properties?.[key];
    if (typeof value === 'string' && PACKAGED_UNIT_SPECIFICATIONS[value]) return PACKAGED_UNIT_SPECIFICATIONS[value]!;
  }
  return null;
}

/**
 * The external static the unit's fan has at an airflow (Pa): with the standard drive where the fan tables give it
 * (between their points, straight lines; outside them, none), else the published range; null where neither is given.
 */
export function availableStaticPa(spec: Pick<PackagedUnitSpecification, 'esp'>, airflowLs: number): { minPa: number; maxPa: number; basis: 'standard-drive' | 'range' } | null {
  const points = spec.esp.standardDrive;
  if (points?.length) {
    const sorted = [...points].sort((a, b) => a.airflowLs - b.airflowLs);
    if (airflowLs < sorted[0]!.airflowLs - 1e-6 || airflowLs > sorted.at(-1)!.airflowLs + 1e-6) return null;
    for (let index = 1; index < sorted.length; index += 1) {
      const a = sorted[index - 1]!; const b = sorted[index]!;
      if (airflowLs > b.airflowLs + 1e-6) continue;
      const t = b.airflowLs > a.airflowLs ? (airflowLs - a.airflowLs) / (b.airflowLs - a.airflowLs) : 0;
      return { minPa: a.minPa + (b.minPa - a.minPa) * t, maxPa: a.maxPa + (b.maxPa - a.maxPa) * t, basis: 'standard-drive' };
    }
    return { minPa: sorted[0]!.minPa, maxPa: sorted[0]!.maxPa, basis: 'standard-drive' };
  }
  return spec.esp.rangePa ? { minPa: spec.esp.rangePa[0], maxPa: spec.esp.rangePa[1], basis: 'range' } : null;
}
