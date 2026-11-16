// What a split system's lines take besides their copper (17 November 2026): per circuit a filter drier and a sight
// glass at the coil, a solenoid valve past the maker's length, an oil trap at a tall suction riser's foot; UV
// protection over the insulation where the lines run outdoors.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { readPipeRouteNodes3d } from '../pipeRoute3d';

import { splitLineAccessoryRows } from './splitLineBom';
import { planSplitLines } from './splitRefrigerantPlanner';

const ROOF = 4000;
const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

function placed(id: string, entryId: string, centre: Point2D, overrides: Partial<HvacElement> & { properties?: Record<string, unknown> } = {}): HvacElement {
  const entry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.id === entryId)!;
  const { properties, ...rest } = overrides;
  return {
    id, type: entry.type, category: entry.equipmentCategory, position: { x: centre.x - entry.widthMm / 2, y: centre.y - entry.depthMm / 2 }, rotation: 0,
    width: entry.widthMm, depth: entry.depthMm, height: entry.heightMm, elevation: entry.elevationMm, mountType: entry.mountType, label: id,
    supplyZoneRatio: 0.5, properties: { ...entry.defaultProperties, ...(properties ?? {}) }, ...rest,
  } as HvacElement;
}

function pair(outdoor: string, indoor: string, at: { cu: Point2D; ahu: Point2D }, ring = square(0, 0, 20000, 12000)) {
  const cu = placed('cu', `split-cu-${outdoor}`, at.cu, { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-1' } });
  const ahu = placed('ahu', `split-ahu-${indoor}`, at.ahu, { properties: { splitSystemTag: 'SS-1' } });
  const lines = planSplitLines([cu, ahu], { roofOutlines: [ring] }).elementsToAdd;
  expect(lines.length).toBeGreaterThan(0);
  return [cu, ahu, ...lines];
}

const row = (rows: ReturnType<typeof splitLineAccessoryRows>, pattern: RegExp) => rows.find((each) => pattern.test(each.description));

describe('the split lines\' accessories', () => {
  it('one circuit 4.5 m below its condensing unit: a drier and a sight glass at the coil, an oil trap at the riser\'s foot', () => {
    const rows = splitLineAccessoryRows(pair('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } }));
    expect(row(rows, /^Filter drier/)).toMatchObject({ quantity: 1, size: expect.stringMatching(/3\/8/) });
    expect(row(rows, /^Sight glass/)).toMatchObject({ quantity: 1 });
    expect(row(rows, /^Oil trap/)).toMatchObject({ quantity: 1, size: expect.stringMatching(/7\/8/) });
    // About 19 m of line: under the maker's 23 m for a solenoid valve.
    expect(row(rows, /solenoid/)).toBeUndefined();
  });

  it('two circuits: a drier and a sight glass on each', () => {
    const rows = splitLineAccessoryRows(pair('38aumd12', '40rum12', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } }));
    expect(row(rows, /^Filter drier/)!.quantity).toBe(2);
    expect(row(rows, /^Sight glass/)!.quantity).toBe(2);
  });

  it('a liquid line past the maker\'s 23 m: its solenoid valve', () => {
    const scene = pair('38aumz07', '40rum07', { cu: { x: 2000, y: 2000 }, ahu: { x: 18000, y: 12000 } }, square(0, 0, 24000, 16000));
    const liquid = scene.find((element) => (element.properties.splitLine as { line?: string } | undefined)?.line === 'liquid')!;
    const nodes = readPipeRouteNodes3d(liquid);
    const lengthM = nodes.slice(1).reduce((sum, node, index) => sum + Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y, node.z - nodes[index]!.z), 0) / 1000;
    expect(lengthM).toBeGreaterThan(23);
    expect(row(splitLineAccessoryRows(scene), /solenoid/)).toMatchObject({ quantity: 1 });
  });

  it('UV protection over the insulation: each line\'s length above the roof, not indoors', () => {
    const scene = pair('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const uv = row(splitLineAccessoryRows(scene), /^UV protection/)!;
    expect(uv).toMatchObject({ category: 'Insulation', unit: 'm' });
    // The lines' lengths above the roof, summed independently: out of the valves, down to the stands, along the roof
    // and down to it at the portal; none of their drop below the roof or their legs beside the air handler.
    let outdoorsM = 0;
    let wholeM = 0;
    for (const line of scene.filter((element) => element.properties.splitLine)) {
      const nodes = readPipeRouteNodes3d(line);
      for (let index = 1; index < nodes.length; index += 1) {
        const a = nodes[index - 1]!;
        const b = nodes[index]!;
        const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 1000;
        wholeM += length;
        if (Math.min(a.z, b.z) >= ROOF) outdoorsM += length;
        else if (Math.max(a.z, b.z) > ROOF) outdoorsM += (Math.max(a.z, b.z) - ROOF) / 1000;
      }
    }
    expect(uv.quantity).toBeCloseTo(outdoorsM, 1);
    expect(uv.quantity).toBeLessThan(wholeM - 5);
  });

  it('no split lines: nothing', () => {
    expect(splitLineAccessoryRows([])).toEqual([]);
  });
});
