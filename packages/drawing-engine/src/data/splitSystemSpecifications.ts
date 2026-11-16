/**
 * Air-cooled split systems of high capacity (ducted): a packaged air handler indoors (its DX coil, supply fan and
 * filters) and an air-cooled condensing unit outside (compressors, condenser coil and fans), joined by a suction and a
 * liquid line per refrigerant circuit. The makers' data the library draws, the duct design and the refrigerant sizing
 * read. Every figure carries its basis: the maker's own (`published`), read from the maker's dimensioned drawing or
 * table (`figure`), or a practice value until the maker's figure is loaded (`planning`). Research and page references:
 * docs/hvac-packaged-rooftop-research.md, "Split systems".
 *
 * First library (16 November 2026): Carrier's PowerCOOL 40RUM air handlers with 38AUM condensing units, 50 Hz, made
 * in Jeddah for the Middle East (6 to 15 TR), and the 40RUA28 with the 38AUD25 (20 TR, 50 Hz). Trane's Odyssey
 * (TWE/TTA) waits for its condensing units' published data.
 *
 * Frames: an air handler standing upright, x along its front (its width), y its depth (+y its front), z up from its
 * base; a condensing unit as a packaged unit's (x its width, y its depth, z up).
 */
import type { FigureBasis } from './packagedUnitSpecifications';
import type { UnitSpecSource } from './unitSpecifications';

/** How an air handler is set: standing upright (its fan outlet on top) or on its side, hung (the outlet at an end). */
export type SplitArrangement = 'vertical' | 'horizontal';

export interface SplitAirHandlerSpecification {
  modelCode: string;
  manufacturer: string;
  range: string;
  nominalTons: number;
  /** Nominal cooling (kW), as the maker's model number gives it. */
  coolingKw: number;
  /** Refrigerant circuits in its coil: one, or two (a face-split coil, each half its own circuit). */
  circuits: 1 | 2;
  airflow: { nominalLs: number; minLs: number; maxLs: number };
  /** External static at its nominal airflow with the maker's factory motor and drive options (the fan tables, Pa). */
  maxEspPa: { value: number; basis: FigureBasis };
  /** Standing upright: width along its front (x), depth (y), height (z), mm. */
  casingMm: { width: number; depth: number; height: number };
  weightKg: { value: number; basis: FigureBasis };
  /** The fan outlets on its top (upright): each centre along the width from the left end, and its size (mm). */
  supplyOutlets: Array<{ centreX: number; widthMm: number; depthMm: number }>;
  /** The return through the filter section low in its front (upright): width, bottom above its base, height (mm). */
  returnOpening: { widthMm: number; bottomMm: number; heightMm: number };
  /** Its coil's connections on its right side: per circuit, suction and liquid OD (mm). */
  connections: { suctionOdMm: number; liquidOdMm: number };
  /** The condensate drain: on which side, its size, its height above the base (upright, mm). */
  drain: { connection: string; diameterMm: number; face: 'left' | 'right'; heightMm: number };
  arrangements: SplitArrangement[];
  /** Clear space kept round it for service and airflow (upright, mm). */
  clearancesMm: { front: number; back: number; left: number; right: number; basis: FigureBasis; note: string };
  sources: UnitSpecSource[];
}

/** The maker's line sizes for one band of run lengths, per circuit (OD as on the page, and mm). */
export interface SplitPipingBand {
  /** The band's longest linear and equivalent run (m). */
  upToLinearM: number;
  upToEquivalentM: number;
  liquid: { odIn: string; odMm: number; maxLiftM: number };
  /** A larger liquid line the maker allows in the band, for more lift. */
  liquidLarger?: { odIn: string; odMm: number; maxLiftM: number };
  suction: { odIn: string; odMm: number };
}

export interface SplitCondensingUnitSpecification {
  modelCode: string;
  manufacturer: string;
  range: string;
  nominalTons: number;
  coolingKw: number;
  circuits: 1 | 2;
  /** Width along its front (x), depth (y), height (z), mm. */
  casingMm: { width: number; depth: number; height: number };
  weightKg: { value: number; basis: FigureBasis };
  /** The condenser fans on top, blowing up. */
  fans: { count: number; diameterMm: number; basis: FigureBasis };
  /** Its service valves, per circuit, on which side and how high (mm). */
  serviceValves: { face: 'left' | 'right'; suctionOdMm: number; liquidOdMm: number; heightMm: number };
  /** The coil's air (in at the sides, out at the top) and the service and electrical access (mm). */
  clearancesMm: { coilSide: number; otherCoilSide: number; overhead: number; controlBox: number; basis: FigureBasis; note: string };
  piping: {
    /** The longest runs the table covers (beyond: the maker's advice), m. */
    maxLinearM: number;
    maxEquivalentM: number;
    /** The condensing unit above its air handler: at most this (m); a suction riser no larger than this (OD, mm), for oil. */
    maxAboveM: number;
    maxRiserSuctionOdMm: number;
    /** A liquid-line solenoid valve where the liquid line is longer than this (m). */
    solenoidOverM: number | null;
    bands: SplitPipingBand[];
  };
  sources: UnitSpecSource[];
}

/** An air handler and the condensing unit the maker matches it with. */
export interface SplitSystemPair {
  id: string;
  label: string;
  indoor: string;
  outdoor: string;
  nominalTons: number;
  /** The system's net cooling at the rating conditions (kW). */
  coolingKw: number;
  coolingBasis: FigureBasis;
  ratingConditions: string;
  sources: UnitSpecSource[];
}

/** Tube OD in mm from the inch sizes the tables give. */
export const TUBE_OD_MM: Readonly<Record<string, number>> = {
  '3/8': 9.53, '1/2': 12.7, '5/8': 15.88, '3/4': 19.05, '7/8': 22.23, '1-1/8': 28.58, '1-3/8': 34.93, '1-5/8': 41.28, '2-1/8': 53.98,
};
const od = (inches: string) => TUBE_OD_MM[inches]!;
const FT = 0.3048;

// --- Sources ----------------------------------------------------------------------------------------------------

const CARRIER_40RUM: UnitSpecSource = {
  id: 'carrier-40rum-50hz-iom',
  document: 'Carrier 40RUM packaged air handler units, 50 Hz, R-410A, 6 to 15 tons: installation, operation and maintenance (Saudi Airconditioning Manufacturing Co., Jeddah)',
  reference: 'Physical data (SI) p.4; base unit dimensions pp.5-6; clearances p.7; fan performance (SI) p.22',
  url: 'https://www.carrier.com/commercial/en/ae/media/40RUM%2050Hz%20IOM_tcm478-51384.pdf',
};
const CARRIER_38AUM: UnitSpecSource = {
  id: 'carrier-38aum-50hz-iom',
  document: 'Carrier 38AUM air-cooled condensing units, 50 Hz, R-410A, 6 to 15 tons: installation, operation and maintenance (Saudi Airconditioning Manufacturing Co., Jeddah)',
  reference: 'Physical data (SI) p.4; base unit dimensions pp.5-6; refrigerant piping pp.10-13; piping recommendation p.29',
  url: 'https://www.carrier.com/commercial/en/ae/media/38AUM%2050Hz%20IOM_tcm478-51385.pdf',
};
const CARRIER_POWERCOOL_PAIRS: UnitSpecSource = {
  id: 'carrier-38au-40ru-sa',
  document: 'Carrier 38AU/40RU commercial air-cooled split system (Carrier Building Solutions Middle East, Saudi Arabia)',
  reference: 'Ratings table: net cooling capacity by 38AUM/40RUM pair',
  url: 'https://carrier.com/commercial/en/sa/products/residential/ducted-split-systems/38au-40ru',
};
const CARRIER_40RUA: UnitSpecSource = {
  id: 'carrier-40rf-ru-50hz-pd',
  document: 'Carrier 40RFA/40RUA packaged air-handling units, 21-106 kW, 50 Hz, product data (form 40RF-RU-7-30-C01PD)',
  reference: 'Model number p.4; physical data p.6; base unit dimensions 40RU**28-30 p.13; fan performance 40RUA*14-30 (SI) p.38',
  url: 'https://brandportal.carrier.com/asset/27075f70-8336-4fad-a97c-87015d65cf19/40RF-RU-7-30-C01PD.pdf',
};
const CARRIER_38AUD: UnitSpecSource = {
  id: 'carrier-38aud-16-25-50hz-si',
  document: 'Carrier 38AUD air-cooled condensing units, 50 Hz, R-410A, sizes 16-25: installation, start-up and service instructions',
  reference: 'Unit dimensions p.4 (fig. 2); physical data (SI) table 1A; piping recommendations table 4; maximum suction size table 5',
  url: 'https://www.shareddocs.com/hvac/docs/1009/Public/0D/38AU-C02SI.pdf',
};

// --- Air handlers -------------------------------------------------------------------------------------------------

const RUM_CLEARANCES = {
  front: 762, back: 914, left: 762, right: 1067, basis: 'published' as const,
  note: 'Rear 914 mm (762 mm with the electric heat accessory), front 762 mm, right side 1067 mm (the coil connections), left 762 mm (installation, general).',
};
const RUM_SMALL = { width: 1254, depth: 719, height: 1424 };
const RUM_LARGE = { width: 2261, depth: 719, height: 1424 };
const RUM_COMMON = {
  manufacturer: 'Carrier', range: 'PowerCOOL 40RUM packaged air handler, R-410A, 50 Hz', arrangements: ['vertical', 'horizontal'] as SplitArrangement[],
  drain: { connection: '1-5/8 in. OD', diameterMm: 41.3, face: 'left' as const, heightMm: 29 },
  clearancesMm: RUM_CLEARANCES, sources: [CARRIER_40RUM],
};

export const SPLIT_AIR_HANDLERS: Readonly<Record<string, SplitAirHandlerSpecification>> = {
  '40RUM07': {
    ...RUM_COMMON, modelCode: '40RUM07', nominalTons: 6, coolingKw: 21.1, circuits: 1,
    airflow: { nominalLs: 1133, minLs: 850, maxLs: 1416 }, maxEspPa: { value: 400, basis: 'figure' },
    casingMm: RUM_SMALL, weightKg: { value: 181, basis: 'published' },
    supplyOutlets: [{ centreX: 541, widthMm: 466, depthMm: 407 }], returnOpening: { widthMm: 1086, bottomMm: 187, heightMm: 438 },
    connections: { suctionOdMm: od('7/8'), liquidOdMm: od('3/8') },
  },
  '40RUM08': {
    ...RUM_COMMON, modelCode: '40RUM08', nominalTons: 7.5, coolingKw: 26.4, circuits: 1,
    airflow: { nominalLs: 1604, minLs: 1203, maxLs: 2006 }, maxEspPa: { value: 500, basis: 'figure' },
    casingMm: RUM_SMALL, weightKg: { value: 183, basis: 'published' },
    supplyOutlets: [{ centreX: 541, widthMm: 466, depthMm: 407 }], returnOpening: { widthMm: 1086, bottomMm: 187, heightMm: 438 },
    connections: { suctionOdMm: od('7/8'), liquidOdMm: od('1/2') },
  },
  '40RUM12': {
    ...RUM_COMMON, modelCode: '40RUM12', nominalTons: 10, coolingKw: 35.2, circuits: 2,
    airflow: { nominalLs: 1888, minLs: 1416, maxLs: 2360 }, maxEspPa: { value: 450, basis: 'figure' },
    casingMm: RUM_SMALL, weightKg: { value: 193, basis: 'published' },
    supplyOutlets: [{ centreX: 541, widthMm: 466, depthMm: 407 }], returnOpening: { widthMm: 1086, bottomMm: 187, heightMm: 438 },
    connections: { suctionOdMm: od('7/8'), liquidOdMm: od('3/8') },
  },
  '40RUM14': {
    ...RUM_COMMON, modelCode: '40RUM14', nominalTons: 12.5, coolingKw: 44.0, circuits: 2,
    airflow: { nominalLs: 2360, minLs: 1770, maxLs: 2949 }, maxEspPa: { value: 400, basis: 'figure' },
    casingMm: RUM_LARGE, weightKg: { value: 315, basis: 'published' },
    supplyOutlets: [{ centreX: 666, widthMm: 466, depthMm: 407 }, { centreX: 1521, widthMm: 466, depthMm: 407 }],
    returnOpening: { widthMm: 2102, bottomMm: 187, heightMm: 470 },
    connections: { suctionOdMm: od('7/8'), liquidOdMm: od('1/2') },
  },
  '40RUM16': {
    ...RUM_COMMON, modelCode: '40RUM16', nominalTons: 15, coolingKw: 52.8, circuits: 2,
    airflow: { nominalLs: 2831, minLs: 2124, maxLs: 3539 }, maxEspPa: { value: 400, basis: 'figure' },
    casingMm: RUM_LARGE, weightKg: { value: 323, basis: 'published' },
    supplyOutlets: [{ centreX: 666, widthMm: 466, depthMm: 407 }, { centreX: 1521, widthMm: 466, depthMm: 407 }],
    returnOpening: { widthMm: 2102, bottomMm: 187, heightMm: 470 },
    connections: { suctionOdMm: od('7/8'), liquidOdMm: od('1/2') },
  },
  '40RUA28': {
    modelCode: '40RUA28', manufacturer: 'Carrier', range: '40RUA packaged air-handling unit, R-410A, 50 Hz', nominalTons: 20, coolingKw: 67.9, circuits: 2,
    airflow: { nominalLs: 4719, minLs: 3539, maxLs: 5899 }, maxEspPa: { value: 500, basis: 'figure' },
    casingMm: { width: 2515, depth: 829, height: 1665 }, weightKg: { value: 477, basis: 'published' },
    supplyOutlets: [{ centreX: 693, widthMm: 548, depthMm: 484 }, { centreX: 1720, widthMm: 548, depthMm: 484 }],
    returnOpening: { widthMm: 2356, bottomMm: 172, heightMm: 627 },
    connections: { suctionOdMm: od('1-3/8'), liquidOdMm: od('5/8') },
    drain: { connection: '1 in. PVC (5/8 in. ODM / 1-1/4 in. IDF)', diameterMm: 31.75, face: 'left', heightMm: 80 },
    arrangements: ['vertical', 'horizontal'],
    clearancesMm: { front: 762, back: 762, left: 762, right: 762, basis: 'published', note: 'Rear, front, right and left 762 mm (2 ft 6 in., the dimensional drawing); local codes may prevail.' },
    sources: [CARRIER_40RUA],
  },
};

// --- Condensing units ---------------------------------------------------------------------------------------------

const AU_CLEARANCES = {
  coilSide: 914, otherCoilSide: 305, overhead: 1524, controlBox: 1067, basis: 'published' as const,
  note: 'Outdoor coil 36 in. (914 mm) one side, 12 in. (305 mm) the other; overhead 60 in. (1524 mm) for the fans; 42 in. (1067 mm) at the control box side (NEC).',
};
/** The 38AUM's table: linear bands to 8, 15, 23, 30 and 38 m (equivalent 12, 23, 34, 46, 57 m). */
const AUM_BANDS_M: ReadonlyArray<[number, number]> = [[8, 12], [15, 23], [23, 34], [30, 46], [38, 57]];
function aumBands(liquidIn: string, liftsFt: readonly number[]): SplitPipingBand[] {
  return AUM_BANDS_M.map(([linear, equivalent], index) => ({
    upToLinearM: linear, upToEquivalentM: equivalent,
    liquid: { odIn: liquidIn, odMm: od(liquidIn), maxLiftM: Math.round(liftsFt[index]! * FT * 10) / 10 },
    suction: { odIn: '7/8', odMm: od('7/8') },
  }));
}
const AUM_COMMON = {
  manufacturer: 'Carrier', range: 'PowerCOOL 38AUM air-cooled condensing unit, R-410A, 50 Hz', clearancesMm: AU_CLEARANCES, sources: [CARRIER_38AUM],
};
const AUM_PIPING = { maxLinearM: 38, maxEquivalentM: 57, maxAboveM: 60, solenoidOverM: 23 };

export const SPLIT_CONDENSING_UNITS: Readonly<Record<string, SplitCondensingUnitSpecification>> = {
  '38AUMZ07': {
    ...AUM_COMMON, modelCode: '38AUMZ07', nominalTons: 6, coolingKw: 21.1, circuits: 1,
    casingMm: { width: 1161, depth: 1504, height: 1165 }, weightKg: { value: 176, basis: 'published' },
    fans: { count: 2, diameterMm: 560, basis: 'figure' },
    serviceValves: { face: 'right', suctionOdMm: od('1-1/8'), liquidOdMm: od('3/8'), heightMm: 287 },
    piping: { ...AUM_PIPING, maxRiserSuctionOdMm: od('1-3/8'), bands: aumBands('3/8', [25, 50, 75, 100, 125]) },
  },
  '38AUMZ08': {
    ...AUM_COMMON, modelCode: '38AUMZ08', nominalTons: 7.5, coolingKw: 26.4, circuits: 1,
    casingMm: { width: 1161, depth: 1504, height: 1165 }, weightKg: { value: 177, basis: 'published' },
    fans: { count: 2, diameterMm: 560, basis: 'figure' },
    serviceValves: { face: 'right', suctionOdMm: od('1-1/8'), liquidOdMm: od('1/2'), heightMm: 287 },
    piping: { ...AUM_PIPING, maxRiserSuctionOdMm: od('1-5/8'), bands: aumBands('1/2', [25, 50, 75, 100, 93]) },
  },
  '38AUMD12': {
    ...AUM_COMMON, modelCode: '38AUMD12', nominalTons: 10, coolingKw: 35.2, circuits: 2,
    casingMm: { width: 1161, depth: 1504, height: 1368 }, weightKg: { value: 234, basis: 'published' },
    fans: { count: 2, diameterMm: 560, basis: 'figure' },
    serviceValves: { face: 'right', suctionOdMm: od('1-1/8'), liquidOdMm: od('3/8'), heightMm: 287 },
    piping: { ...AUM_PIPING, maxRiserSuctionOdMm: od('1-3/8'), bands: aumBands('3/8', [25, 50, 75, 83, 62]) },
  },
  '38AUMD14': {
    ...AUM_COMMON, modelCode: '38AUMD14', nominalTons: 12.5, coolingKw: 44.0, circuits: 2,
    casingMm: { width: 1161, depth: 1504, height: 1368 }, weightKg: { value: 297, basis: 'published' },
    fans: { count: 2, diameterMm: 560, basis: 'figure' },
    serviceValves: { face: 'right', suctionOdMm: od('1-3/8'), liquidOdMm: od('1/2'), heightMm: 287 },
    piping: { ...AUM_PIPING, maxRiserSuctionOdMm: od('1-3/8'), bands: aumBands('3/8', [25, 50, 75, 54, 45]) },
  },
  '38AUMD16': {
    ...AUM_COMMON, modelCode: '38AUMD16', nominalTons: 15, coolingKw: 52.8, circuits: 2,
    casingMm: { width: 2157, depth: 1143, height: 1339 }, weightKg: { value: 332, basis: 'published' },
    fans: { count: 2, diameterMm: 660, basis: 'figure' },
    serviceValves: { face: 'left', suctionOdMm: od('1-3/8'), liquidOdMm: od('1/2'), heightMm: 285 },
    piping: { ...AUM_PIPING, maxRiserSuctionOdMm: od('1-3/8'), bands: aumBands('1/2', [25, 50, 75, 54, 45]) },
  },
  '38AUD25': {
    modelCode: '38AUD25', manufacturer: 'Carrier', range: '38AUD air-cooled condensing unit, R-410A, 50 Hz', nominalTons: 20, coolingKw: 70.3, circuits: 2,
    casingMm: { width: 2187, depth: 1704, height: 1279 }, weightKg: { value: 409, basis: 'published' },
    fans: { count: 4, diameterMm: 560, basis: 'published' },
    serviceValves: { face: 'left', suctionOdMm: od('1-3/8'), liquidOdMm: od('1/2'), heightMm: 280 },
    clearancesMm: AU_CLEARANCES,
    piping: {
      maxLinearM: 38, maxEquivalentM: 57, maxAboveM: 60, solenoidOverM: null, maxRiserSuctionOdMm: od('1-5/8'),
      bands: [
        { upToLinearM: 7.5, upToEquivalentM: 12, liquid: { odIn: '1/2', odMm: od('1/2'), maxLiftM: 7.5 }, suction: { odIn: '7/8', odMm: od('7/8') } },
        { upToLinearM: 15, upToEquivalentM: 23, liquid: { odIn: '1/2', odMm: od('1/2'), maxLiftM: 15 }, suction: { odIn: '1-1/8', odMm: od('1-1/8') } },
        { upToLinearM: 23, upToEquivalentM: 34, liquid: { odIn: '1/2', odMm: od('1/2'), maxLiftM: 23 }, suction: { odIn: '1-1/8', odMm: od('1-1/8') } },
        { upToLinearM: 30, upToEquivalentM: 46, liquid: { odIn: '1/2', odMm: od('1/2'), maxLiftM: 20 }, liquidLarger: { odIn: '5/8', odMm: od('5/8'), maxLiftM: 28 }, suction: { odIn: '1-1/8', odMm: od('1-1/8') } },
        { upToLinearM: 38, upToEquivalentM: 57, liquid: { odIn: '1/2', odMm: od('1/2'), maxLiftM: 23 }, liquidLarger: { odIn: '5/8', odMm: od('5/8'), maxLiftM: 33 }, suction: { odIn: '1-3/8', odMm: od('1-3/8') } },
      ],
    },
    sources: [CARRIER_38AUD],
  },
};

// --- The pairs ----------------------------------------------------------------------------------------------------

const BTU_H_KW = 0.00029307107;
const net = (btuPerHour: number) => Math.round(btuPerHour * BTU_H_KW * 10) / 10;
const AHRI_CONDITIONS = 'Net cooling at 27 °C dry bulb / 19 °C wet bulb indoor, 35 °C outdoor (AHRI)';

export const SPLIT_SYSTEM_PAIRS: readonly SplitSystemPair[] = [
  { id: 'carrier-38aumz07-40rum07', label: 'Carrier PowerCOOL 6 TR split', indoor: '40RUM07', outdoor: '38AUMZ07', nominalTons: 6, coolingKw: net(69000), coolingBasis: 'published', ratingConditions: AHRI_CONDITIONS, sources: [CARRIER_POWERCOOL_PAIRS] },
  { id: 'carrier-38aumz08-40rum08', label: 'Carrier PowerCOOL 7.5 TR split', indoor: '40RUM08', outdoor: '38AUMZ08', nominalTons: 7.5, coolingKw: net(93000), coolingBasis: 'published', ratingConditions: AHRI_CONDITIONS, sources: [CARRIER_POWERCOOL_PAIRS] },
  { id: 'carrier-38aumd12-40rum12', label: 'Carrier PowerCOOL 10 TR split', indoor: '40RUM12', outdoor: '38AUMD12', nominalTons: 10, coolingKw: net(120000), coolingBasis: 'published', ratingConditions: AHRI_CONDITIONS, sources: [CARRIER_POWERCOOL_PAIRS] },
  { id: 'carrier-38aumd14-40rum14', label: 'Carrier PowerCOOL 12.5 TR split', indoor: '40RUM14', outdoor: '38AUMD14', nominalTons: 12.5, coolingKw: net(148000), coolingBasis: 'published', ratingConditions: AHRI_CONDITIONS, sources: [CARRIER_POWERCOOL_PAIRS] },
  { id: 'carrier-38aumd16-40rum16', label: 'Carrier PowerCOOL 15 TR split', indoor: '40RUM16', outdoor: '38AUMD16', nominalTons: 15, coolingKw: net(188000), coolingBasis: 'published', ratingConditions: AHRI_CONDITIONS, sources: [CARRIER_POWERCOOL_PAIRS] },
  { id: 'carrier-38aud25-40rua28', label: 'Carrier 20 TR split', indoor: '40RUA28', outdoor: '38AUD25', nominalTons: 20, coolingKw: 67.9, coolingBasis: 'planning', ratingConditions: 'The air handler\'s nominal 67.9 kW (model number); no combined 50 Hz rating published for the pair', sources: [CARRIER_40RUA, CARRIER_38AUD] },
];

/** The pair an air handler or condensing unit model belongs to. */
export function splitPairFor(modelCode: string | null | undefined): SplitSystemPair | null {
  if (!modelCode) return null;
  return SPLIT_SYSTEM_PAIRS.find((pair) => pair.indoor === modelCode || pair.outdoor === modelCode) ?? null;
}

/**
 * The maker's line sizes for a circuit run of this linear and equivalent length (the first band holding both), or
 * null beyond the table (the maker's advice then).
 */
export function splitLineSizes(outdoor: SplitCondensingUnitSpecification, linearM: number, equivalentM: number): SplitPipingBand | null {
  return outdoor.piping.bands.find((band) => linearM <= band.upToLinearM + 1e-9 && equivalentM <= band.upToEquivalentM + 1e-9) ?? null;
}
