// Where a duct doubles back to its terminal: the shapes in the user's 10 Nov screenshots, and the shapes that do not.
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import { buildDuctRunDraftElement } from './ductDraft';
import { DOUBLE_BACK_MM, DOUBLE_BACK_PATH_MM, awayAndBack, doublingBacks, terminalPaths } from './ductRouteShape';
import { readDuctRunSpec, roundLeg, type DuctRunSpec } from './ductTypes';

describe('a duct going away from its spigot and back', () => {
  it('the U before SAD-4: runs on past it, drops, and comes back up into a spigot facing away', () => {
    const { awayMm, at, atSegment } = awayAndBack([{ x: 5668, y: 1939 }, { x: 11237, y: 1939 }, { x: 11237, y: 3639 }, { x: 12562, y: 3639 }, { x: 12562, y: 1128 }], { x: 12562, y: 1128 });
    expect(awayMm).toBeGreaterThan(1200);
    expect(at).toEqual({ x: 11237, y: 1939 });
    // (The nearest it had come: the end of the first leg.)
    expect(atSegment).toBe(0);
  });

  it('the hump before RAG-3: rises over the line it arrives on and comes down into the grille', () => {
    const { awayMm } = awayAndBack([{ x: 5000, y: 5500 }, { x: 1500, y: 5500 }, { x: 1500, y: 4800 }, { x: 596, y: 4800 }, { x: 596, y: 6616 }], { x: 596, y: 6616 });
    expect(awayMm).toBeGreaterThan(DOUBLE_BACK_MM);
  });

  it('a hump with a 45° piece in it doubles back the same', () => {
    const { awayMm } = awayAndBack([{ x: 6000, y: 5500 }, { x: 2300, y: 5500 }, { x: 2300, y: 4900 }, { x: 1900, y: 4500 }, { x: 1400, y: 4500 }, { x: 1400, y: 6600 }], { x: 1400, y: 6600 });
    expect(awayMm).toBeGreaterThan(DOUBLE_BACK_MM);
  });

  it('one elbow, or a step aside into a spigot facing it, never goes away', () => {
    expect(awayAndBack([{ x: 5668, y: 1939 }, { x: 12562, y: 1939 }, { x: 12562, y: 1128 }], { x: 12562, y: 1128 }).awayMm).toBe(0);
    expect(awayAndBack([{ x: 5668, y: 1939 }, { x: 11000, y: 1939 }, { x: 11000, y: 803 }, { x: 12262, y: 803 }], { x: 12262, y: 803 }).awayMm).toBe(0);
  });

  it('a trunk stepping aside round a terminal on its axis goes away only by the step\'s slant', () => {
    // Up 900 off the collar, 600 aside, up past the first diffuser, a branch back across into the last one.
    const { awayMm } = awayAndBack([{ x: 0, y: 0 }, { x: 0, y: -900 }, { x: 600, y: -900 }, { x: 600, y: -4500 }, { x: 300, y: -4500 }], { x: 300, y: -4500 });
    expect(awayMm).toBeLessThan(DOUBLE_BACK_MM);
  });
});

describe('on built runs: the path from the collar', () => {
  const unit: HvacElement = {
    id: 'u', type: 'ducted-ac', position: { x: -542, y: -348.5 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400,
    mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
  } as HvacElement;
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const lip = port.lip;
  const run = (id: string, points: Array<{ x: number; y: number }>, terminalId: string) => buildDuctRunDraftElement({
    port, points: points.map((point) => ({ ...point, z: 2470 })), legSizes: points.map(() => roundLeg(200)),
    end: { kind: 'terminal', terminalId, portId: 'spigot', flex: true },
  }, id);
  /** A branch taken off `parentRunId`'s leg `legIndex` at `stationMm` (at `from`), along `points`. */
  const tapOff = (id: string, parentRunId: string, legIndex: number, stationMm: number, from: { x: number; y: number }, points: Array<{ x: number; y: number }>, terminalId: string): HvacElement => {
    const element = run(id, points, terminalId);
    const spec = readDuctRunSpec(element)!;
    const start: DuctRunSpec['start'] = { kind: 'tap', parentRunId, legIndex, stationMm, side: 1, style: 'shoe-45', vcd: true };
    const path = [from, ...points].map((point) => ({ x: point.x, y: point.y, z: 2470 }));
    return { ...element, properties: { ...element.properties, ductRun: { ...spec, start, path, legs: path.slice(1).map(() => roundLeg(200)) } } };
  };

  it('names the terminal, how far, where and on which run', () => {
    const looping = run('run', [{ x: lip.x, y: lip.y - 1000 }, { x: lip.x + 3000, y: lip.y - 1000 }, { x: lip.x + 3000, y: lip.y - 300 }, { x: lip.x + 4000, y: lip.y - 300 }, { x: lip.x + 4000, y: lip.y - 1800 }], 'sd');
    const found = doublingBacks([looping]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ runId: 'run', terminalId: 'sd', unitId: 'u', atRunId: 'run' });
    expect(found[0]!.awayMm).toBeGreaterThan(DOUBLE_BACK_MM);
    const straight = run('run', [{ x: lip.x, y: lip.y - 1000 }, { x: lip.x + 4000, y: lip.y - 1000 }, { x: lip.x + 4000, y: lip.y - 1800 }], 'sd');
    expect(doublingBacks([straight])).toEqual([]);
  });

  it('a trunk carried beyond the row, its branch coming back to its terminal: the trunk is where it turns away', () => {
    // Up the axis 4,000 mm, past a row whose spigots face away at 2,300; across; a branch back down into sd2's.
    const trunk = run('trunk', [{ x: lip.x, y: lip.y - 4000 }, { x: lip.x + 2400, y: lip.y - 4000 }, { x: lip.x + 2400, y: lip.y - 2300 }], 'sd3');
    const branch = tapOff('branch', 'trunk', 1, 1200, { x: lip.x + 1200, y: lip.y - 4000 }, [{ x: lip.x + 1200, y: lip.y - 2300 }], 'sd2');
    const paths = terminalPaths([trunk, branch]);
    const toSd2 = paths.find((path) => path.terminalId === 'sd2')!;
    // From the collar up the trunk to the take-off, then the branch.
    expect(toSd2.points[0]).toEqual({ x: lip.x, y: lip.y });
    expect(toSd2.points.at(-1)).toEqual({ x: lip.x + 1200, y: lip.y - 2300 });
    expect(toSd2.unitId).toBe('u');
    expect(toSd2.segmentRuns.length).toBe(toSd2.points.length - 1);
    expect(toSd2.segmentRuns[0]).toBe('trunk');
    expect(toSd2.segmentRuns.at(-1)).toBe('branch');
    const found = doublingBacks([trunk, branch]).find((entry) => entry.terminalId === 'sd2')!;
    expect(found.awayMm).toBeGreaterThan(DOUBLE_BACK_PATH_MM);
    expect(found.atRunId).toBe('trunk');
    // (sd3, at the trunk's end 2.4 m across: its path goes away by less, and its own branch straight on into it.)
    expect(doublingBacks([trunk, branch]).map((entry) => entry.terminalId)).toEqual(['sd2']);
  });

  it('a trunk stepped aside round the first terminal on its axis, its branch back into it: not doubling back', () => {
    // Up 800, 1,200 aside, up past sd1 to sd2; sd1 taken off the riser, back across into its side.
    const trunk = run('trunk', [{ x: lip.x, y: lip.y - 800 }, { x: lip.x + 1200, y: lip.y - 800 }, { x: lip.x + 1200, y: lip.y - 3000 }, { x: lip.x + 300, y: lip.y - 3000 }], 'sd2');
    const branch = tapOff('branch', 'trunk', 2, 700, { x: lip.x + 1200, y: lip.y - 1500 }, [{ x: lip.x + 300, y: lip.y - 1500 }], 'sd1');
    const toSd1 = terminalPaths([trunk, branch]).find((path) => path.terminalId === 'sd1')!;
    const whole = awayAndBack(toSd1.points, toSd1.points.at(-1)!).awayMm;
    expect(whole).toBeGreaterThan(DOUBLE_BACK_MM);
    expect(whole).toBeLessThan(DOUBLE_BACK_PATH_MM);
    expect(doublingBacks([trunk, branch])).toEqual([]);
  });

  it('a take-off straight off the trunk into its terminal does not', () => {
    const trunk = run('trunk', [{ x: lip.x, y: lip.y - 2000 }, { x: lip.x + 2400, y: lip.y - 2000 }, { x: lip.x + 2400, y: lip.y - 2600 }], 'sd3');
    const branch = tapOff('branch', 'trunk', 1, 1200, { x: lip.x + 1200, y: lip.y - 2000 }, [{ x: lip.x + 1200, y: lip.y - 2600 }], 'sd2');
    expect(doublingBacks([trunk, branch])).toEqual([]);
  });
});
