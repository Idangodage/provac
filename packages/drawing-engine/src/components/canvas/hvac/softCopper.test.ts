import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../types';

import { DEFAULT_PIPE_ROUTING_SETTINGS } from './pipeRoutingSettings';
import { isKitToIndoorUnit, isSoftCopper, isSoftCopperBranch, softCopperSize, withSoftCopper } from './softCopper';

const outdoor = new Set(['odu']);
const kit = (role = 'branch-outlet') => ({ connectionKind: 'field-pipe', terminalRole: role, sourceElementId: 'kit' });
const unit = (id = 'unit') => ({ connectionKind: 'unit-port', sourceElementId: id });
const line = (diameter: number, start: unknown, end: unknown, extra: Record<string, unknown> = {}): HvacElement => ({
  id: 'line', type: 'refrigerant-pipe', position: { x: 0, y: 0 }, rotation: 0, width: 1, depth: 1, height: 60, elevation: 2500,
  mountType: 'ceiling', label: 'line', supplyZoneRatio: 0,
  properties: { lineKind: 'liquid', pipeDiameterMm: diameter, routePoints: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 800 }],
    segmentMaterials: ['hard', 'hard'], startConnection: start, endConnection: end, ...extra },
});

describe('soft copper from the branch kit to the indoor unit', () => {
  it('is the line from a kit to an indoor unit, its tube within the limit; never a main or a line to the outdoor unit', () => {
    expect(isKitToIndoorUnit({ startConnection: kit(), endConnection: unit() }, outdoor)).toBe(true);
    expect(isKitToIndoorUnit({ startConnection: unit(), endConnection: kit('run-outlet') }, outdoor)).toBe(true);
    expect(isKitToIndoorUnit({ startConnection: unit('odu'), endConnection: kit('inlet') }, outdoor)).toBe(false);
    expect(isKitToIndoorUnit({ startConnection: kit('run-outlet'), endConnection: kit('inlet') }, outdoor)).toBe(false);
    expect(isKitToIndoorUnit({ startConnection: unit('odu'), endConnection: unit() }, outdoor)).toBe(false);
    expect(softCopperSize(15.875, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(true);
    expect(softCopperSize(19.05, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(false);
    expect(softCopperSize(9.52, { ...DEFAULT_PIPE_ROUTING_SETTINGS, softCopperBranches: false })).toBe(false);
    expect(isSoftCopperBranch(line(9.52, kit(), unit()), outdoor, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(true);
    expect(isSoftCopperBranch(line(19.05, kit(), unit()), outdoor, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(false);
  });

  it('makes the line soft copper all along with formed bends, and hard again when the rule no longer holds', () => {
    const soft = withSoftCopper(line(9.52, kit(), unit()), true);
    expect(soft.properties).toMatchObject({ softCopper: true, fieldBendConstruction: 'formed-tube', segmentMaterials: ['flexible', 'flexible'] });
    expect(isSoftCopper(soft)).toBe(true);
    expect(withSoftCopper(soft, true)).toBe(soft);
    const hard = withSoftCopper(soft, false);
    expect(hard.properties.softCopper).toBeUndefined();
    expect(hard.properties.fieldBendConstruction).toBeUndefined();
    expect(hard.properties.segmentMaterials).toEqual(['hard', 'hard']);
    // A line the rule never made soft is left alone; so is one whose bends were chosen by hand.
    const plain = line(9.52, kit(), unit());
    expect(withSoftCopper(plain, false)).toBe(plain);
    const chosen = line(9.52, kit(), unit(), { fieldBendConstructionChosen: true });
    expect(withSoftCopper(chosen, true)).toBe(chosen);
  });
});
