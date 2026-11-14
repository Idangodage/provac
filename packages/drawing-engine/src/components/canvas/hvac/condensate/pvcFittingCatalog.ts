/**
 * Standard PVC drain fittings: the catalogue a drain is built from when its fittings are tees and bends
 * (condensateSettings `fittingSet: 'standard'`), with the dimensions that set the pipe's cut lengths.
 *
 * Every solvent-weld fitting has sockets the pipe is pushed home into. Its laying length Z is the distance from
 * the fitting's centre (where its arms' axes meet) to the bottom of a socket, where the pipe's end stops. Between
 * two fittings whose centres are C apart, the pipe is cut to C minus the Z of each end; it enters each socket by
 * the socket's depth, which is why a short gap between two fittings can leave no pipe at all.
 *
 * Dimensions are the makers' published figures (the source is named on each range); where a range publishes none
 * for a part, the part carries planning figures made from the range's own sockets and is flagged
 * `basis: 'planning'`, never passed off as a catalogue row.
 *
 * Pure data and lookups: no element, store or renderer imports.
 */
import type { CondensatePipeSystemId } from './condensateTypes';

export type PvcFittingKind =
  | 'tee'
  | 'reducing-tee'
  | 'bend-90-short'
  | 'bend-90-long'
  | 'bend-45'
  | 'bend-45-long'
  | 'socket'
  | 'reducer'
  | 'cap';

export interface PvcFittingSpec {
  kind: PvcFittingKind;
  pipeSystem: CondensatePipeSystemId;
  /** The run's nominal size, as the pipe catalogue labels it; a reducer's larger end. */
  size: string;
  /** A reducing tee's branch, a reducer's smaller end. */
  branchSize?: string;
  /** Laying length of the run arms (tee), of both arms (bend), of each side of a socket's stop (mm). */
  zRunMm: number;
  /** Laying length of a tee's branch arm; of a reducer's small side (mm). */
  zBranchMm?: number;
  /** How far the pipe goes into the run sockets (mm). */
  socketDepthMm: number;
  /** ... and into the branch (or small) socket (mm). */
  branchSocketDepthMm?: number;
  /** A long bend's centreline radius (mm). */
  radiusMm?: number;
  /** A cap's overall length (mm). */
  overallMm?: number;
  model?: string;
  basis: 'published' | 'planning';
}

export interface PvcFittingRange {
  pipeSystem: CondensatePipeSystemId;
  maker: string;
  range: string;
  standard: string;
  sourceUrl: string;
  /** What the range does not publish (and is made up from its sockets here). */
  note?: string;
}

const INCH = 25.4;
/** Inches as a catalogue prints them: whole, numerator, denominator. */
const inch = (whole: number, numerator = 0, denominator = 1): number => (whole + numerator / denominator) * INCH;

export const PVC_FITTING_RANGES: Record<CondensatePipeSystemId, PvcFittingRange> = {
  'jis-vp': {
    pipeSystem: 'jis-vp', maker: 'Sekisui Chemical', range: 'Eslon HI-TS / TS fittings', standard: 'JIS K 6743',
    sourceUrl: 'https://eslontimes.com/document/detail/4/751',
  },
  'astm-sch40': {
    pipeSystem: 'astm-sch40', maker: 'Charlotte Pipe', range: 'PVC Schedule 40 pressure fittings', standard: 'ASTM D2466',
    sourceUrl: 'https://www.charlottepipe.com/uploads/documents/technical/DC-PR.pdf',
    note: 'No long-radius 90 in this range: a long bend is made of two 45 degree elbows.',
  },
  'bs-en-1329': {
    pipeSystem: 'bs-en-1329', maker: 'Nicoll (Aliaxis)', range: 'PVC waste fittings, solvent weld', standard: 'NF EN 1329-1',
    sourceUrl: 'https://medias.groupe-samse.fr/Fiche_technique/Fiche_technique_804.pdf',
    note: 'Bends and tees as published; the couplers’ sockets as Nicoll’s coupler sheet (fiche technique 945, M2F to M2L: 23, 27, 32 and 38.5 mm, as the bends’); their 3 mm stop, reducers, caps, the 21.5 mm size and the long-radius bends of 50 and 63 mm are planning figures.',
  },
};

type Row = Omit<PvcFittingSpec, 'pipeSystem' | 'basis'> & { basis?: 'planning' };

// ---------------------------------------------------------------------------------------------------------------
// JIS K 6743 (Sekisui Eslon HI-TS approval drawings W-HITS-001 to 026, 31 July 2020). Sizes as the pipe catalogue's.
// ---------------------------------------------------------------------------------------------------------------
const JIS_SOCKET: Record<string, number> = { VP20: 35, VP25: 40, VP30: 44, VP40: 55, VP50: 63 };
const jisEqual = (size: string, values: { elbow: number; elbow45: number; bend: [number, number]; bend45: [number, number]; cap: number }): Row[] => [
  // Tee (HI-T): L1 = L2, Z1 = Z2 = the elbow's.
  { kind: 'tee', size, zRunMm: values.elbow, zBranchMm: values.elbow, socketDepthMm: JIS_SOCKET[size]!, branchSocketDepthMm: JIS_SOCKET[size]!, model: 'TS-T' },
  { kind: 'bend-90-short', size, zRunMm: values.elbow, socketDepthMm: JIS_SOCKET[size]!, model: 'TS-L' },
  { kind: 'bend-90-long', size, zRunMm: values.bend[0], radiusMm: values.bend[1], socketDepthMm: JIS_SOCKET[size]!, model: 'TS-90B' },
  { kind: 'bend-45', size, zRunMm: values.elbow45, socketDepthMm: JIS_SOCKET[size]!, model: 'TS-45L' },
  { kind: 'bend-45-long', size, zRunMm: values.bend45[0], radiusMm: values.bend45[1], socketDepthMm: JIS_SOCKET[size]!, model: 'TS-45B' },
  // Socket (HI-S): 7 mm between the pipes' ends.
  { kind: 'socket', size, zRunMm: 3.5, socketDepthMm: JIS_SOCKET[size]!, model: 'TS-S' },
  { kind: 'cap', size, zRunMm: 0, socketDepthMm: JIS_SOCKET[size]!, overallMm: values.cap, model: 'TS-C' },
];
const JIS_ROWS: Row[] = [
  ...jisEqual('VP20', { elbow: 15, elbow45: 9, bend: [72, 50], bend45: [43, 50], cap: 50 }),
  ...jisEqual('VP25', { elbow: 18, elbow45: 11, bend: [104, 80], bend45: [58, 80], cap: 58.5 }),
  ...jisEqual('VP30', { elbow: 21, elbow45: 12, bend: [101, 90], bend45: [59, 90], cap: 65.5 }),
  ...jisEqual('VP40', { elbow: 27, elbow45: 14, bend: [132, 110], bend45: [76, 110], cap: 82 }),
  ...jisEqual('VP50', { elbow: 33, elbow45: 18, bend: [187, 150], bend45: [99, 150], cap: 96.5 }),
  // Reducing tees (HI-T, run x branch): Z1 along the run, Z2 along the branch.
  ...([['VP25', 'VP20', 15, 18], ['VP30', 'VP20', 15, 21], ['VP30', 'VP25', 18, 21], ['VP40', 'VP20', 15, 27], ['VP40', 'VP25', 18, 27],
    ['VP40', 'VP30', 21, 27], ['VP50', 'VP20', 15, 33], ['VP50', 'VP25', 18, 33], ['VP50', 'VP30', 21, 33], ['VP50', 'VP40', 27, 33]] as const)
    .map(([size, branchSize, zRun, zBranch]): Row => ({ kind: 'reducing-tee', size, branchSize, zRunMm: zRun, zBranchMm: zBranch,
      socketDepthMm: JIS_SOCKET[size]!, branchSocketDepthMm: JIS_SOCKET[branchSize]!, model: 'TS-T' })),
  // Reducing sockets (HI-R, large x small): Z between the two pipes' ends.
  ...([['VP25', 'VP20', 9], ['VP30', 'VP20', 14], ['VP30', 'VP25', 9], ['VP40', 'VP20', 23], ['VP40', 'VP25', 19], ['VP40', 'VP30', 15],
    ['VP50', 'VP20', 18], ['VP50', 'VP25', 37], ['VP50', 'VP30', 29], ['VP50', 'VP40', 18]] as const)
    .map(([size, branchSize, gap]): Row => ({ kind: 'reducer', size, branchSize, zRunMm: gap / 2, zBranchMm: gap / 2,
      socketDepthMm: JIS_SOCKET[size]!, branchSocketDepthMm: JIS_SOCKET[branchSize]!, model: 'TS-R' })),
];

// ---------------------------------------------------------------------------------------------------------------
// ASTM D2466 (Charlotte Pipe DC-PR). Laying lengths G (tee, 90), J (45), N (coupling's stop); sockets from H - G.
// ---------------------------------------------------------------------------------------------------------------
interface AstmSize { size: string; tee: [number, number]; elbow: [number, number]; elbow45: [number, number]; coupling: [number, number]; cap: number }
// [centre to end H, centre to socket bottom G]; coupling [overall L, stop N].
const ASTM_SIZES: AstmSize[] = [
  { size: '3/4"', tee: [inch(1, 1, 2), inch(0, 9, 16)], elbow: [inch(1, 5, 16), inch(0, 9, 16)], elbow45: [inch(1, 1, 16), inch(0, 11, 32)], coupling: [inch(1, 11, 16), inch(0, 3, 32)], cap: inch(1) },
  { size: '1"', tee: [inch(1, 9, 16), inch(0, 11, 16)], elbow: [inch(1, 19, 32), inch(0, 11, 16)], elbow45: [inch(1, 7, 16), inch(0, 5, 16)], coupling: [inch(2, 3, 32), inch(0, 3, 32)], cap: inch(1, 5, 8) },
  { size: '1-1/4"', tee: [inch(2, 1, 8), inch(0, 7, 8)], elbow: [inch(2, 1, 8), inch(0, 7, 8)], elbow45: [inch(1, 3, 4), inch(0, 1, 2)], coupling: [inch(2, 5, 8), inch(0, 1, 8)], cap: inch(1, 13, 16) },
  { size: '1-1/2"', tee: [inch(2, 5, 16), inch(1)], elbow: [inch(2, 1, 8), inch(1)], elbow45: [inch(1, 29, 32), inch(0, 19, 32)], coupling: [inch(2, 3, 4), inch(0, 1, 8)], cap: inch(1, 11, 16) },
  { size: '2"', tee: [inch(2, 13, 32), inch(1, 1, 4)], elbow: [inch(2, 7, 16), inch(1, 9, 32)], elbow45: [inch(1, 31, 32), inch(0, 21, 32)], coupling: [inch(2, 7, 8), inch(0, 1, 8)], cap: inch(1, 27, 32) },
];
const astmSocket = (size: string): number => { const row = ASTM_SIZES.find((entry) => entry.size === size)!; return row.tee[0] - row.tee[1]; };
const ASTM_ROWS: Row[] = [
  ...ASTM_SIZES.flatMap((row): Row[] => [
    { kind: 'tee', size: row.size, zRunMm: row.tee[1], zBranchMm: row.tee[1], socketDepthMm: row.tee[0] - row.tee[1], branchSocketDepthMm: row.tee[0] - row.tee[1], model: '401' },
    { kind: 'bend-90-short', size: row.size, zRunMm: row.elbow[1], socketDepthMm: row.elbow[0] - row.elbow[1], model: '406' },
    { kind: 'bend-45', size: row.size, zRunMm: row.elbow45[1], socketDepthMm: row.elbow45[0] - row.elbow45[1], model: '417' },
    { kind: 'socket', size: row.size, zRunMm: row.coupling[1] / 2, socketDepthMm: (row.coupling[0] - row.coupling[1]) / 2, model: '429' },
    { kind: 'cap', size: row.size, zRunMm: 0, socketDepthMm: astmSocket(row.size), overallMm: row.cap, model: '447' },
  ]),
  // Reducing tees (401, run x run x branch): [G run, H1 branch centre to end, G1 branch].
  ...([['1"', '3/4"', inch(0, 5, 8), inch(1, 13, 16), inch(0, 13, 16)],
    ['1-1/4"', '3/4"', inch(0, 11, 16), inch(2), inch(1)], ['1-1/4"', '1"', inch(0, 13, 16), inch(2, 1, 8), inch(1)],
    ['1-1/2"', '3/4"', inch(0, 21, 32), inch(2), inch(1)], ['1-1/2"', '1"', inch(0, 13, 16), inch(2, 7, 32), inch(1, 3, 32)],
    ['2"', '3/4"', inch(0, 21, 32), inch(2, 3, 8), inch(1, 3, 8)], ['2"', '1"', inch(0, 13, 16), inch(2, 17, 32), inch(1, 3, 8)],
    ['2"', '1-1/4"', inch(1), inch(2, 5, 8), inch(1, 3, 8)], ['2"', '1-1/2"', inch(1, 1, 8), inch(2, 11, 16), inch(1, 3, 8)]] as const)
    .map(([size, branchSize, zRun, branchEnd, zBranch]): Row => ({ kind: 'reducing-tee', size, branchSize, zRunMm: zRun, zBranchMm: zBranch,
      socketDepthMm: astmSocket(size), branchSocketDepthMm: branchEnd - zBranch, model: '401' })),
  // Reducer bushings, flush style (437, spigot x socket): the bush goes home into the larger fitting's socket; N is
  // from there to the bottom of its own socket. As a reducer between two pipes it sits in a coupling: the coupling's
  // stop on the large side, N on the small.
  ...([['1"', '3/4"', inch(0, 3, 16)], ['1-1/4"', '3/4"', inch(0, 1, 2)], ['1-1/4"', '1"', inch(0, 7, 16)],
    ['1-1/2"', '3/4"', inch(0, 1, 2)], ['1-1/2"', '1"', inch(0, 11, 32)], ['1-1/2"', '1-1/4"', inch(0, 1, 4)],
    ['2"', '3/4"', inch(0, 19, 32)], ['2"', '1"', inch(0, 1, 2)], ['2"', '1-1/4"', inch(0, 3, 8)], ['2"', '1-1/2"', inch(0, 15, 32)]] as const)
    .map(([size, branchSize, laying]): Row => ({ kind: 'reducer', size, branchSize, zRunMm: 0, zBranchMm: laying,
      socketDepthMm: astmSocket(size), branchSocketDepthMm: astmSocket(branchSize), model: '437' })),
];

// ---------------------------------------------------------------------------------------------------------------
// NF EN 1329-1 (Nicoll, fiches techniques 803 and 804, January 2019; tee sheet XTS). True outside diameters.
// ---------------------------------------------------------------------------------------------------------------
interface EnSize { size: string; socket: number; bend: number; bend45: number; teeBranch: number; teeRun: number; long?: number; published: boolean }
const EN_SIZES: EnSize[] = [
  // (21.5 mm overflow pipe: not in the range's sheets; figures in proportion to the 32 mm part.)
  { size: '21.5', socket: 17, bend: 17, bend45: 8, teeBranch: 17, teeRun: 12, published: false },
  { size: '32', socket: 23, bend: 25, bend45: 11, teeBranch: 25, teeRun: 17, long: 34, published: true },
  { size: '40', socket: 27, bend: 31, bend45: 13, teeBranch: 31, teeRun: 21, long: 42, published: true },
  { size: '50', socket: 32, bend: 39, bend45: 17, teeBranch: 39, teeRun: 26, published: true },
  { size: '63', socket: 38.5, bend: 48, bend45: 21, teeBranch: 48, teeRun: 33, published: true },
];
const planning = (published: boolean): { basis?: 'planning' } => (published ? {} : { basis: 'planning' });
const EN_ROWS: Row[] = [
  ...EN_SIZES.flatMap((row): Row[] => [
    { kind: 'tee', size: row.size, zRunMm: row.teeRun, zBranchMm: row.teeBranch, socketDepthMm: row.socket, branchSocketDepthMm: row.socket, model: 'XTS', ...planning(row.published) },
    { kind: 'bend-90-short', size: row.size, zRunMm: row.bend, socketDepthMm: row.socket, model: 'C.88', ...planning(row.published) },
    ...(row.long ? [{ kind: 'bend-90-long', size: row.size, zRunMm: row.long, socketDepthMm: row.socket, model: 'C..8 GR' } as Row] : []),
    { kind: 'bend-45', size: row.size, zRunMm: row.bend45, socketDepthMm: row.socket, model: 'C.44', ...planning(row.published) },
    // (Not in the sheets: a 3 mm stop between the pipes' ends, the range's sockets; a cap its socket and a 3 mm end.)
    { kind: 'socket', size: row.size, zRunMm: 1.5, socketDepthMm: row.socket, basis: 'planning' },
    { kind: 'cap', size: row.size, zRunMm: 0, socketDepthMm: row.socket, overallMm: row.socket + 3, basis: 'planning' },
  ]),
  // (Reducers, not in the sheets: a spigot that goes home into the larger socket, the smaller pipe a socket deep in it.)
  ...EN_SIZES.flatMap((large, index): Row[] => EN_SIZES.slice(0, index).map((small): Row => ({
    kind: 'reducer', size: large.size, branchSize: small.size, zRunMm: 0, zBranchMm: Math.max(3, large.socket - small.socket),
    socketDepthMm: large.socket, branchSocketDepthMm: small.socket, basis: 'planning' }))),
  // (Reducing tees, not in the sheets: the equal tee of the run's size with a reducer in its branch.)
];

const ROWS: Record<CondensatePipeSystemId, Row[]> = { 'jis-vp': JIS_ROWS, 'astm-sch40': ASTM_ROWS, 'bs-en-1329': EN_ROWS };

/** Every fitting of a pipe system's range. */
export function pvcFittings(pipeSystem: CondensatePipeSystemId): PvcFittingSpec[] {
  return (ROWS[pipeSystem] ?? []).map((row) => ({ ...row, pipeSystem, basis: row.basis ?? 'published' }));
}

/**
 * The fitting of a kind and size (a reducing tee's or a reducer's second size in `branchSize`). Null: the range has
 * none (see `composePvcFitting` for what is then built from two parts).
 */
export function findPvcFitting(pipeSystem: CondensatePipeSystemId, kind: PvcFittingKind, size: string, branchSize?: string): PvcFittingSpec | null {
  const row = (ROWS[pipeSystem] ?? []).find((entry) => entry.kind === kind && entry.size === size && (entry.branchSize ?? null) === (branchSize ?? null));
  return row ? { ...row, pipeSystem, basis: row.basis ?? 'published' } : null;
}

export interface PvcFittingAssembly {
  /** The parts, in the order the water meets them. */
  parts: PvcFittingSpec[];
  /** Laying length of the whole along the run arms, and along the branch (or second arm) (mm). */
  zRunMm: number;
  zBranchMm: number;
  /** Why it is more than one part. */
  note?: string;
}

/**
 * What a junction, a turn or a change of size is built from in a range. One catalogue part where there is one; else
 * the parts a fitter would use instead:
 *  - a long 90 degree bend the range does not make: two 45 degree bends, a socket's depth of pipe between them;
 *  - a reducing tee it does not make: the equal tee with a reducer in its branch.
 * Null when the range cannot make it at all.
 */
export function composePvcFitting(pipeSystem: CondensatePipeSystemId, kind: PvcFittingKind, size: string, branchSize?: string): PvcFittingAssembly | null {
  const direct = findPvcFitting(pipeSystem, kind, size, branchSize);
  if (direct) return { parts: [direct], zRunMm: direct.zRunMm, zBranchMm: direct.zBranchMm ?? direct.zRunMm };
  if (kind === 'bend-90-long') {
    const half = findPvcFitting(pipeSystem, 'bend-45', size);
    if (!half) return null;
    // Two 45s, their centres c apart along the diagonal: each end of the whole is its 45's Z plus c / sqrt(2) from
    // the corner. The pipe between them is cut to one socket's depth more than the two sockets take: it shows.
    const between = 2 * half.zRunMm + half.socketDepthMm;
    const reach = half.zRunMm + between / Math.SQRT2;
    return { parts: [half, half], zRunMm: reach, zBranchMm: reach, note: 'two 45 degree bends (no long 90 in this range)' };
  }
  // (A long 45 the range does not make is its ordinary 45.)
  if (kind === 'bend-45-long') {
    const short = findPvcFitting(pipeSystem, 'bend-45', size);
    return short ? { parts: [short], zRunMm: short.zRunMm, zBranchMm: short.zRunMm, note: 'the 45 degree bend (no long one in this range)' } : null;
  }
  if (kind === 'reducing-tee' && branchSize) {
    const tee = findPvcFitting(pipeSystem, 'tee', size);
    const reducer = findPvcFitting(pipeSystem, 'reducer', size, branchSize);
    if (!tee || !reducer) return null;
    return { parts: [tee, reducer], zRunMm: tee.zRunMm, zBranchMm: (tee.zBranchMm ?? tee.zRunMm) + reducer.zRunMm + (reducer.zBranchMm ?? 0),
      note: 'equal tee with a reducer in its branch (no reducing tee of these sizes in this range)' };
  }
  return null;
}

/**
 * The pipe between two fittings: their centres `centreToCentreMm` apart, each taking its laying length. What is cut
 * (`cutMm`, to the sockets' bottoms) and what shows between the fittings' mouths (`visibleMm`). `fits` false: the
 * fittings stand closer than their sockets allow (no pipe, or less than enters both sockets).
 */
export function pvcCutLength(centreToCentreMm: number, from: { zMm: number; socketDepthMm: number }, to: { zMm: number; socketDepthMm: number }):
  { cutMm: number; visibleMm: number; fits: boolean } {
  const cutMm = centreToCentreMm - from.zMm - to.zMm;
  const visibleMm = cutMm - from.socketDepthMm - to.socketDepthMm;
  return { cutMm, visibleMm, fits: visibleMm >= -1e-6 };
}
