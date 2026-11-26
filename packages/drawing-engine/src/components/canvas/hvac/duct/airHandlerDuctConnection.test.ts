// A split air handler's ducts into the void (16 November 2026): up from its top collar, out of its front and up with
// a squarer section made in the riser, none from a collar already in the void, and Auto duct designing both services
// from an upright 40RUM07 in a plant-room-like hall without an error.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement } from '../../../../types';

import { airHandlerDuctConnection } from './airHandlerDuctConnection';
import { resolveUnitAirPorts, type DuctAirPort } from './ductAirPorts';
import { generateAutoDuct } from './ductAutoLayout';
import type { DuctWallInput } from './ductBuilding';
import { resolveDuctSettings } from './ductSettings';
import { defaultSizingBasis, linkSizingBasis } from './ductSystemSizing';
import { readDuctRunSpec } from './ductTypes';

const settings = resolveDuctSettings({ autoSizingMethod: 'constant-friction', soffitMm: 3800 });
const entry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.id === 'split-ahu-40rum07')!;

function airHandler(arrangement: 'vertical' | 'horizontal', overrides: Partial<HvacElement> = {}): HvacElement {
  return {
    id: 'ahu', type: 'air-handler', category: 'split-system', position: { x: 1000, y: 1000 }, rotation: 0,
    width: arrangement === 'vertical' ? 1254 : 1424, depth: 719, height: arrangement === 'vertical' ? 1424 : 1254,
    elevation: arrangement === 'vertical' ? 182 : 2246, mountType: 'floor', label: 'AHU-1', supplyZoneRatio: 0.5, roomId: 'room',
    properties: { ...entry.defaultProperties, splitArrangement: arrangement, airSystemTag: 'DU-1' },
    ...overrides,
  } as HvacElement;
}

const portsOf = (unit: HvacElement) => resolveUnitAirPorts(unit);
const connect = (unit: HvacElement, port: DuctAirPort, others: DuctAirPort[], extra: { floorZ?: number; soffitZ?: number; towards?: { x: number; y: number } | null } = {}) =>
  airHandlerDuctConnection({
    unit, port, others, insulationMm: 25, settings, walls: [], rooms: [], soffitZ: extra.soffitZ ?? 3800,
    towards: extra.towards === undefined ? { x: 7000, y: 4000 } : extra.towards, floorZ: extra.floorZ ?? 3050, overTerminalsZ: null,
  });

describe('an upright air handler\'s connections', () => {
  const unit = airHandler('vertical');
  const [supply, ret] = [portsOf(unit).find((port) => port.kind === 'supply')!, portsOf(unit).find((port) => port.kind === 'return')!];

  it('its supply rises straight off its top collar to the void, its elbow there turning toward the terminals', () => {
    const made = connect(unit, supply, [ret]);
    expect(made?.ok).toBe(true);
    if (!made?.ok) return;
    const { connection } = made;
    expect(connection.kind).toBe('rise');
    const lead = connection.entry.lead!;
    // A vertical leg from the collar (its lip 1641 above the floor) to the duct in the void, under the soffit.
    expect(lead.path.map((point) => [point.x, point.y])).toEqual([[supply.lip.x, supply.lip.y], [supply.lip.x, supply.lip.y]]);
    expect(lead.path[1]!.z).toBeGreaterThan(lead.path[0]!.z);
    // (Its sheet 50 mm under it: 25 of its insulation and 25 of air.)
    expect(connection.entry.lip.z + connection.section.heightMm / 2).toBeCloseTo(3800 - 50, 6);
    // Toward the terminals (+x), not over its return's riser in front (+y), though they lie that way too.
    expect(connection.entry.normal).toEqual({ x: 1, y: 0 });
    expect(connection.entry.vertical).toBeUndefined();
    // Without its return designed, straight toward them.
    const alone = connect(unit, supply, [], { towards: { x: supply.lip.x + 200, y: 8000 } });
    expect(alone?.ok && alone.connection.entry.normal).toEqual({ x: 0, y: 1 });
  });

  it('its return: out of its front, made squarer in its riser (concentric, at the collar taper), into the void', () => {
    const made = connect(unit, ret, [supply]);
    expect(made?.ok).toBe(true);
    if (!made?.ok) return;
    const { connection } = made;
    expect(connection.kind).toBe('riser');
    // 1086 × 438 (2.5 : 1) as 900 × 550: its area kept.
    expect(connection.section).toEqual({ widthMm: 900, heightMm: 550 });
    expect(connection.section.widthMm * connection.section.heightMm).toBeGreaterThanOrEqual(1086 * 438);
    const lead = connection.entry.lead!;
    expect(lead.legs.map((leg) => `${leg.widthMm}x${leg.heightMm}`)).toEqual(['1086x438', '1086x438', '900x550', '900x550']);
    expect(lead.nodeOverrides?.[2]?.taperDeg).toBeGreaterThanOrEqual(22);
    // Out in front, then straight up, then on in front (the way the collar faced).
    expect(lead.path.every((point) => Math.abs(point.x - ret.lip.x) < 0.5)).toBe(true);
    expect(lead.path[1]!.y).toBeGreaterThan(ret.lip.y);
    expect(lead.path[3]!.z).toBeGreaterThan(lead.path[1]!.z);
    expect(connection.entry.normal).toEqual({ x: 0, y: 1 });
  });

  it('under a soffit too low for its rise: why not, in words', () => {
    const made = connect(unit, supply, [ret], { soffitZ: 2350, floorZ: 1800 });
    expect(made?.ok).toBe(false);
    if (made && !made.ok) expect(made.message).toMatch(/rises \d+ mm from its collar to its elbow in the void/);
  });
});

describe('a hung air handler\'s connections', () => {
  it('its end collar below the void: out and up into it; a collar already at the duct level: none', () => {
    const unit = airHandler('horizontal');
    const supply = portsOf(unit).find((port) => port.kind === 'supply')!;
    const made = connect(unit, supply, []);
    expect(made?.ok && made.connection.kind).toBe('riser');
    // Hung higher, its collar in the void: the layout designs from the collar itself.
    const high = airHandler('horizontal', { elevation: 2700 });
    const highSupply = portsOf(high).find((port) => port.kind === 'supply')!;
    expect(connect(high, highSupply, [], { floorZ: 2900 })).toBeNull();
  });
});

describe('Auto duct from an upright air handler', () => {
  const walls: DuctWallInput[] = [
    { id: 'w1', startPoint: { x: 0, y: 0 }, endPoint: { x: 12000, y: 0 }, thickness: 150 },
    { id: 'w2', startPoint: { x: 12000, y: 0 }, endPoint: { x: 12000, y: 9000 }, thickness: 150 },
    { id: 'w3', startPoint: { x: 12000, y: 9000 }, endPoint: { x: 0, y: 9000 }, thickness: 150 },
    { id: 'w4', startPoint: { x: 0, y: 9000 }, endPoint: { x: 0, y: 0 }, thickness: 150 },
  ];
  const room = { id: 'room', vertices: [{ x: 75, y: 75 }, { x: 11925, y: 75 }, { x: 11925, y: 8925 }, { x: 75, y: 8925 }] };
  const terminal = (id: string, type: 'diffuser' | 'return-grille', x: number, y: number): HvacElement => ({
    id, type, position: { x, y }, rotation: 0, width: 595, depth: 595, height: 335, elevation: 2700, mountType: 'ceiling', label: id,
    supplyZoneRatio: 0.5, roomId: 'room',
    properties: {
      terminal: {
        service: type === 'diffuser' ? 'supply' : 'return', mount: 'lay-in', kind: 'square-4way', neckDiameterMm: type === 'diffuser' ? 300 : 400,
        spigotSide: 'back', spigotLengthMm: 60, faceWidthMm: 595, faceDepthMm: 595, faceHeightMm: 35, plenumWidthMm: 530, plenumDepthMm: 530, plenumHeightMm: 300,
      },
      airSystem: { unitId: 'ahu' },
    },
  } as HvacElement);
  const supplies = [[4000, 3000], [7000, 3000], [10000, 3000], [4000, 5500], [7000, 5500], [10000, 5500]].map(([x, y], index) => terminal(`sad-${index + 1}`, 'diffuser', x!, y!));
  const returns = [4000, 6000, 8000, 10000].map((x, index) => terminal(`rag-${index + 1}`, 'return-grille', x, 8000));

  it('designs its supply (rising off its top) and its return (up from its front) without an error, within its fan', () => {
    const unit = airHandler('vertical');
    const basis = (service: 'supply' | 'return') => linkSizingBasis({ ...defaultSizingBasis(settings, service, null, 'hi'), airflowM3h: 4079 }, 4079);
    const result = generateAutoDuct([unit, ...supplies, ...returns], {
      unitId: unit.id, terminalIds: [...supplies, ...returns].map((element) => element.id), fanSpeed: 'hi', airflowM3h: 4079, layout: 'auto',
      services: { supply: true, return: true }, rebuildExisting: false, shape: 'rect', sizing: { supply: basis('supply'), return: basis('return') },
      walls, rooms: [room],
    }, settings);
    expect(result.staticServices.flatMap((service) => service.issues)).toEqual([]);
    const design = result.designs[result.selected]!;
    expect(design.errors).toBe(0);
    expect(design.requiredEspPa).toBeLessThan(400);
    // The supply's run starts with the rise: its first leg straight up off the collar.
    const runs = design.services.flatMap((service) => service.runs);
    const fromCollar = runs.map((run) => readDuctRunSpec(run)).filter((spec) => spec?.start.kind === 'unit-port');
    expect(fromCollar.map((spec) => spec!.start.kind === 'unit-port' && spec!.start.portId).sort()).toEqual(['return', 'supply']);
    const supplyRun = fromCollar.find((spec) => spec!.start.kind === 'unit-port' && spec!.start.portId === 'supply')!;
    expect(supplyRun.path[1]!.z).toBeGreaterThan(supplyRun.path[0]!.z + 1000);
    expect(Math.hypot(supplyRun.path[1]!.x - supplyRun.path[0]!.x, supplyRun.path[1]!.y - supplyRun.path[0]!.y)).toBeLessThan(0.5);
  }, 120000);
});
