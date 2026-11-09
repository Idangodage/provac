// Seating units in the ceiling: a cassette (which otherwise keeps its level) moves up to the ceiling's face, a ducted
// unit into the void, as one command; units that fit are left alone.
import { describe, expect, it } from 'vitest';

import type { UnitFit } from '../../../../building/unitFit';
import type { HvacElement } from '../../../../types';
import { DEFAULT_DUCT_SETTINGS } from '../duct/ductSettings';

import { planHvacMove } from './hvacMoveModel';
import { seatUnitsCommand } from './seatUnits';

const unit = (id: string, type: HvacElement['type'], elevation: number): HvacElement => ({
  id, type, label: id, position: { x: 1000, y: 1000 }, rotation: 0, elevation, width: 840, depth: 840, height: 250, properties: {},
} as unknown as HvacElement);
const fit = (unitId: string, status: UnitFit['status'], seat: number | null, elevation: number): UnitFit => ({
  unitId, label: unitId, kind: 'flush', status, seatElevationMm: seat, elevationMm: elevation, ceilingFaceMm: 2400, voidBottomMm: 2515, structureMm: 2700, message: '',
});
const context = { ductSettings: DEFAULT_DUCT_SETTINGS };

describe('seating units', () => {
  it('a cassette keeps its level in an ordinary move, but is seated flush with the ceiling', () => {
    const cassette = unit('c', 'ceiling-cassette-ac', 2250);
    expect(planHvacMove([cassette], { ids: ['c'], delta: { x: 0, y: 0, z: 150 } }, context).updated).toEqual([]);
    const result = seatUnitsCommand([cassette], [fit('c', 'off', 2400, 2250)], context);
    expect(result.seatedIds).toEqual(['c']);
    expect(result.command!.updates.find((entry) => entry.id === 'c')!.updates.elevation).toBe(2400);
  });

  it('a ducted unit hanging into the room goes up into the void; a unit that fits, and one that cannot, stay', () => {
    const scene = [unit('d', 'ducted-ac', 2300), unit('ok', 'ducted-ac', 2520), unit('no', 'ducted-ac', 2400)];
    const result = seatUnitsCommand(scene, [
      { ...fit('d', 'off', 2515, 2300), kind: 'in-void' },
      { ...fit('ok', 'fits', 2520, 2520), kind: 'in-void' },
      { ...fit('no', 'cannot', null, 2400), kind: 'in-void' },
    ], context);
    expect(result.seatedIds).toEqual(['d']);
    expect(result.command!.updates.map((entry) => entry.id)).toEqual(['d']);
    expect(result.command!.updates[0]!.updates.elevation).toBe(2515);
  });

  it('nothing to seat: no command', () => {
    expect(seatUnitsCommand([unit('ok', 'ducted-ac', 2520)], [{ ...fit('ok', 'fits', 2520, 2520), kind: 'in-void' }], context).command).toBeNull();
  });
});
