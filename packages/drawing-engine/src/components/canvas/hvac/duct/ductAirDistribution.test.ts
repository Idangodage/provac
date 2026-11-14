// Proposed supply diffusers laid out for the air they throw (ASHRAE's ADPI selection guide), 14 November 2026.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room } from '../../../../types';

import { adpiGuideRow, airDistribution, airDistributionText, characteristicLengthsM, typicalThrowM } from './ductAirDistribution';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { proposeTerminals } from './ductUnitAdvice';

let serial = 0;
function place(definitionId: string, centre: Point2D, extra: Partial<HvacElement> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: 2400, mountType: def.mountType,
    label: def.type === 'diffuser' ? `SAD-${serial}` : def.name, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}) }, ...extra,
  } as HvacElement;
}
const rectangle = (minX: number, minY: number, maxX: number, maxY: number): Point2D[] => [
  { x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY },
];

describe('the air ceiling diffusers give a room (ASHRAE ADPI)', () => {
  it('typical throw: the catalogue curve of 600 × 600 four-way diffusers; none for faces without one', () => {
    // Nailor UNI2-SQ 10" at 382 cfm (649 m³/h): 13 ft from the corner, 25 % less along the centreline = 2.97 m.
    expect(Math.abs(typicalThrowM('square-4way', 254, 649)! / 2.97 - 1)).toBeLessThan(0.1);
    expect(typicalThrowM('square-4way', 300, 720)).toBeCloseTo(3.04, 2);
    expect(typicalThrowM('round', 300, 720)).toBeCloseTo(3.04, 2);
    // A larger neck throws a little shorter at the same air.
    expect(typicalThrowM('square-4way', 300, 640)!).toBeLessThan(typicalThrowM('square-4way', 250, 640)!);
    expect(typicalThrowM('perforated', 300, 720)).toBeNull();
    expect(typicalThrowM('linear-slot', 300, 720)).toBeNull();
  });

  it("the guide's row for the room's load: the nearest, the higher load where two are as near", () => {
    expect(adpiGuideRow(146)).toMatchObject({ loadWm2: 130, range: [0.5, 1.5], adpiAbove: 80 });
    expect(adpiGuideRow(194)).toMatchObject({ loadWm2: 190, range: [0.7, 1.2], adpiAbove: 80 });
    expect(adpiGuideRow(220)).toMatchObject({ loadWm2: 250, range: [0.7, 1.3], adpiAbove: 70 });
    expect(adpiGuideRow(40)).toMatchObject({ loadWm2: 60, range: [0.7, 1.3], adpiAbove: 90 });
  });

  it('a characteristic length is the nearest wall, or half the way to the nearest neighbour', () => {
    const room = rectangle(0, 0, 10000, 6000);
    expect(characteristicLengthsM([{ x: 3000, y: 3000 }, { x: 7000, y: 3000 }], room).map((value) => Number(value.toFixed(2)))).toEqual([2, 2]);
    expect(characteristicLengthsM([{ x: 1200, y: 3000 }, { x: 7000, y: 3000 }], room).map((value) => Number(value.toFixed(2)))).toEqual([1.2, 2.9]);
  });

  it('within the range: even air; a throw too long: draughts; too short: still air', () => {
    const room = rectangle(0, 0, 10000, 6000);
    const two = [{ x: 2500, y: 3000 }, { x: 7500, y: 3000 }];
    // 900 m³/h each through Ø300: 3.6 m of throw over 2.5 m: T/L 1.44, within 0.5-1.5 at 130 W/m², above 1.2 at 190.
    expect(airDistribution(two, 'square-4way', 300, 1800, room, 130)).toMatchObject({ verdict: 'even', inRange: 2, total: 2 });
    expect(airDistribution(two, 'square-4way', 300, 1800, room, 190)?.verdict).toBe('draughts');
    expect(airDistribution(two, 'square-4way', 300, 400, room, 130)?.verdict).toBe('stagnant');
    expect(airDistribution(two, 'perforated', 300, 1920, room, 130)).toBeNull();
  });

  it('a long room: the diffusers laid down it, within the range', () => {
    serial = 0;
    const unit = place('vrf-fdum140kxe6f', { x: 0, y: 14800 });
    const room = { id: 'room', name: 'Long room', vertices: rectangle(-4000, 0, 4000, 16000) } as Room;
    const there = place('terminal-square-595-250', { x: 0, y: 8000 });
    const scene = [unit, { ...there, properties: { ...there.properties, airSystem: { unitId: unit.id } } }];
    let ids = 0;
    const proposal = proposeTerminals(scene, [room], unit.id, [there.id], 'supply', 1920, DEFAULT_DUCT_SETTINGS, () => `p-${ids++}`)!;
    expect(proposal.total).toBe(3);
    expect(proposal.air).toMatchObject({ verdict: 'even', inRange: 3, total: 3 });
    expect(proposal.oneRowAhead).toBeUndefined();
    // Down the middle of the room, ahead of the collar, a share of it each.
    const centres = [...proposal.updates, ...proposal.add].map((element) => element.position.x + element.width / 2);
    expect(centres.every((x) => Math.abs(x) < 100)).toBe(true);
    expect(airDistributionText(proposal.air!)).toMatch(/^Air: each diffuser throws about 2\.8 m and has 2\.4 m to its nearest wall or neighbour \(T\/L 1\.2\): within ASHRAE's 0\.5–1\.5 at about 109 W\/m², an ADPI of 80 or better\.$/);
  });

  it("the user's top hall: the FDU224 in the middle, its supply facing a wall 4 m off: one row only, draughts said", () => {
    serial = 0;
    const unit = place('vrf-fdu224kxze1', { x: 9213, y: 4737 }, { rotation: 180 });
    const room = { id: 'hall', name: 'Top hall', vertices: rectangle(90, 90, 17445, 8906) } as Room;
    const there = [place('terminal-square-595-250', { x: 2173, y: 1304 }), place('terminal-square-595-250', { x: 15384, y: 1478 })]
      .map((terminal) => ({ ...terminal, properties: { ...terminal.properties, airSystem: { unitId: unit.id } } }));
    let ids = 0;
    const proposal = proposeTerminals([unit, ...there], [room], unit.id, there.map((terminal) => terminal.id), 'supply', 4320, DEFAULT_DUCT_SETTINGS, () => `p-${ids++}`)!;
    expect(proposal.total).toBe(6);
    expect(proposal.oneRowAhead).toBe(true);
    expect(proposal.air).toMatchObject({ verdict: 'draughts', inRange: 0, total: 6 });
    // The row as far from the wall as the collar allows (the old row stood where the two diffusers were, 1.2 m off it).
    const ys = [...proposal.updates, ...proposal.add].map((element) => element.position.y + element.depth / 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(1);
    expect(ys[0]! - 90).toBeGreaterThan(1500);
    expect(airDistributionText(proposal.air!, proposal.oneRowAhead)).toMatch(/expect draughts where the jets meet or reach the walls\. The room ahead of the supply collar takes one row only: moving the unit back towards the wall behind it, or turning it to face the larger part of the room, gives them room\.$/);
  });
});
