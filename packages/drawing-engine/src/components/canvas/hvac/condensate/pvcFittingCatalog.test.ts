import { describe, expect, it } from 'vitest';

import { CONDENSATE_PIPE_SYSTEMS } from './condensatePipeCatalog';
import type { CondensatePipeSystemId } from './condensateTypes';
import { composePvcFitting, findPvcFitting, PVC_FITTING_RANGES, pvcCutLength, pvcFittings } from './pvcFittingCatalog';

const SYSTEMS = Object.keys(CONDENSATE_PIPE_SYSTEMS) as CondensatePipeSystemId[];

describe('the standard PVC drain fittings', () => {
  it('every pipe size of every system has its tee, short 90, 45, socket and cap; every larger size a reducer to each smaller', () => {
    for (const system of SYSTEMS) {
      const sizes = CONDENSATE_PIPE_SYSTEMS[system].sizes.map((size) => size.nominalSize);
      expect(PVC_FITTING_RANGES[system].pipeSystem).toBe(system);
      for (const [index, size] of sizes.entries()) {
        for (const kind of ['tee', 'bend-90-short', 'bend-45', 'socket', 'cap'] as const) {
          const fitting = findPvcFitting(system, kind, size);
          expect(fitting, `${system} ${kind} ${size}`).not.toBeNull();
          expect(fitting!.socketDepthMm).toBeGreaterThan(10);
          expect(fitting!.zRunMm).toBeGreaterThanOrEqual(0);
        }
        // A long 90 and a reducing tee are made one way or another.
        expect(composePvcFitting(system, 'bend-90-long', size), `${system} long 90 ${size}`).not.toBeNull();
        for (const smaller of sizes.slice(0, index)) {
          // (Schedule 40 publishes no 3/4 in. reduction of some sizes' tees; a reducer always.)
          expect(composePvcFitting(system, 'reducer', size, smaller), `${system} reducer ${size} x ${smaller}`).not.toBeNull();
          expect(composePvcFitting(system, 'reducing-tee', size, smaller), `${system} reducing tee ${size} x ${smaller}`).not.toBeNull();
        }
      }
      // Nothing listed for a size the pipe catalogue does not have.
      for (const fitting of pvcFittings(system)) {
        expect(sizes).toContain(fitting.size);
        if (fitting.branchSize) expect(sizes).toContain(fitting.branchSize);
      }
    }
  });

  it('the JIS range is the maker\'s drawing: Z of the elbow and tee, the socket, the long bend with its radius', () => {
    expect(findPvcFitting('jis-vp', 'bend-90-short', 'VP25')).toMatchObject({ zRunMm: 18, socketDepthMm: 40, basis: 'published' });
    expect(findPvcFitting('jis-vp', 'bend-45', 'VP40')).toMatchObject({ zRunMm: 14, socketDepthMm: 55 });
    expect(findPvcFitting('jis-vp', 'tee', 'VP50')).toMatchObject({ zRunMm: 33, zBranchMm: 33, socketDepthMm: 63 });
    expect(findPvcFitting('jis-vp', 'reducing-tee', 'VP40', 'VP25')).toMatchObject({ zRunMm: 18, zBranchMm: 27, socketDepthMm: 55, branchSocketDepthMm: 40 });
    expect(findPvcFitting('jis-vp', 'bend-90-long', 'VP25')).toMatchObject({ zRunMm: 104, radiusMm: 80 });
    expect(findPvcFitting('jis-vp', 'bend-45-long', 'VP30')).toMatchObject({ zRunMm: 59, radiusMm: 90 });
    // A reducing socket: 9 mm between the pipes' ends of a 25 x 20.
    const reducer = findPvcFitting('jis-vp', 'reducer', 'VP25', 'VP20')!;
    expect(reducer.zRunMm + reducer.zBranchMm!).toBe(9);
    // A socket: the two pipes 7 mm apart, 40 mm into each side.
    expect(findPvcFitting('jis-vp', 'socket', 'VP25')).toMatchObject({ zRunMm: 3.5, socketDepthMm: 40 });
  });

  it('Schedule 40 is in the catalogue\'s inches: laying lengths G and J, the socket what is left of centre-to-end', () => {
    const tee = findPvcFitting('astm-sch40', 'tee', '1"')!;
    expect(tee.zRunMm).toBeCloseTo(11 / 16 * 25.4, 6);
    expect(tee.socketDepthMm).toBeCloseTo(7 / 8 * 25.4, 6);
    expect(findPvcFitting('astm-sch40', 'bend-45', '2"')!.zRunMm).toBeCloseTo(21 / 32 * 25.4, 6);
    expect(findPvcFitting('astm-sch40', 'reducing-tee', '2"', '1-1/2"')).toMatchObject({ basis: 'published' });
    expect(findPvcFitting('astm-sch40', 'reducing-tee', '2"', '1-1/2"')!.zBranchMm).toBeCloseTo(1.375 * 25.4, 6);
    // No long 90 in the range: two 45s.
    expect(findPvcFitting('astm-sch40', 'bend-90-long', '1"')).toBeNull();
    const long = composePvcFitting('astm-sch40', 'bend-90-long', '1"')!;
    expect(long.parts.map((part) => part.kind)).toEqual(['bend-45', 'bend-45']);
    expect(long.zRunMm).toBeGreaterThan(findPvcFitting('astm-sch40', 'bend-90-short', '1"')!.zRunMm);
    // No 1-1/4 x 1/2... of some pairs: an equal tee with a bush in its branch.
    const composed = composePvcFitting('astm-sch40', 'reducing-tee', '1-1/2"', '1-1/4"')!;
    expect(composed.parts.map((part) => part.kind)).toEqual(['tee', 'reducer']);
    expect(composed.zBranchMm).toBeCloseTo((1 + 1 / 4) * 25.4, 6);
  });

  it('the metric range says which figures are the maker\'s and which are made up from its sockets', () => {
    expect(findPvcFitting('bs-en-1329', 'bend-90-short', '40')).toMatchObject({ zRunMm: 31, socketDepthMm: 27, basis: 'published' });
    expect(findPvcFitting('bs-en-1329', 'bend-90-long', '32')).toMatchObject({ zRunMm: 34, basis: 'published' });
    expect(findPvcFitting('bs-en-1329', 'tee', '50')).toMatchObject({ zRunMm: 26, zBranchMm: 39, basis: 'published' });
    expect(findPvcFitting('bs-en-1329', 'socket', '50')).toMatchObject({ basis: 'planning' });
    expect(findPvcFitting('bs-en-1329', 'bend-90-short', '21.5')).toMatchObject({ basis: 'planning' });
    expect(PVC_FITTING_RANGES['bs-en-1329'].note).toMatch(/planning/);
  });

  it('a pipe between two fittings is cut to their centres\' distance less each laying length', () => {
    const elbow = findPvcFitting('jis-vp', 'bend-90-short', 'VP25')!;
    const tee = findPvcFitting('jis-vp', 'tee', 'VP25')!;
    const cut = pvcCutLength(1000, { zMm: elbow.zRunMm, socketDepthMm: elbow.socketDepthMm }, { zMm: tee.zRunMm, socketDepthMm: tee.socketDepthMm });
    expect(cut).toEqual({ cutMm: 964, visibleMm: 884, fits: true });
    // 110 mm between centres: 74 mm of pipe, 80 mm of sockets to fill. Too close.
    expect(pvcCutLength(110, { zMm: 18, socketDepthMm: 40 }, { zMm: 18, socketDepthMm: 40 }).fits).toBe(false);
  });
});
