// Phase 2 part 3 (15 November 2026): packaged and rooftop units' ducts. Their collars as ports (side collars from the
// maker's front elevation; openings in a down-flow unit's base, over its curb), the connection into the void (a drop
// through the curb and the roof; out over the roof and down; up beside the outside wall and through it) and the auto
// layout designing the rest from its end, as it does from a ducted unit's collar.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { assignmentCostMm } from './airSystemAssignment';
import { isAirSystemUnit } from './airSystemUnits';
import { listAirPorts, resolveUnitAirPorts } from './ductAirPorts';
import { generateAutoDuct, type AutoDuctRequest, type AutoDuctResult } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { ductWallsFromInputs, type DuctWallInput } from './ductBuilding';
import { buildDuctRunDraftElement, buildDuctRunSpecFromOrigin } from './ductDraft';
import { planDuctRunSpec } from './ductFabricationPlanner';
import { ductLegs } from './ductGeometry';
import { resolveDuctSettings } from './ductSettings';
import { getDuctSupportPlan } from './ductSupports';
import { initialSizingBasis, sizeDuctSystem } from './ductSystemSizing';
import { terminalEnvelope, terminalSpigotPort, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { unitTurnToFaceTerminals } from './ductUnitAdvice';
import { packagedConnectionSection, packagedDuctConnection } from './packagedDuctConnection';

const settings = resolveDuctSettings({ soffitMm: 3600 });

/**
 * A packaged unit from its library entry, centred at `centre`: on `stand` at `elevation` as Part 2 placed it (a
 * down-flow unit on its curb's top, any other on the roof's or the ground's top), then onto its support as it is
 * placed now (a side-discharge unit's frame, a pad), `properties` asking for another.
 */
function packaged(modelCode: string, centre: Point2D, elevation: number, stand: 'roof' | 'ground', rotation = 0, properties: Record<string, unknown> = {}): HvacElement {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === modelCode)!;
  return upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation, mountType: 'floor',
    label: 'RTU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: stand, ...properties },
  } as HvacElement);
}

/** A terminal centred at `centre` in a ceiling at 2700, its spigot facing `facing` (world). */
function terminal(id: string, centre: Point2D, facing: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  const rotation = (((Math.atan2(facing.x, -facing.y) * 180) / Math.PI) + 360) % 360;
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2700, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}

const room = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });
const wallsAround = (x0: number, y0: number, x1: number, y1: number, topZ = 3600): DuctWallInput[] => [
  { id: 'w-n', startPoint: { x: x0, y: y0 }, endPoint: { x: x1, y: y0 }, thickness: 200, baseZ: 0, topZ },
  { id: 'w-e', startPoint: { x: x1, y: y0 }, endPoint: { x: x1, y: y1 }, thickness: 200, baseZ: 0, topZ },
  { id: 'w-s', startPoint: { x: x1, y: y1 }, endPoint: { x: x0, y: y1 }, thickness: 200, baseZ: 0, topZ },
  { id: 'w-w', startPoint: { x: x0, y: y1 }, endPoint: { x: x0, y: y0 }, thickness: 200, baseZ: 0, topZ },
];

const request = (terminalIds: string[], overrides: Partial<AutoDuctRequest> = {}): AutoDuctRequest => ({
  unitId: 'pk', terminalIds, fanSpeed: 'hi', layout: 'auto', shape: 'optimal', services: { supply: true, return: true }, rebuildExisting: false, ...overrides,
});

const errorsOf = (result: AutoDuctResult) => [...result.issues, ...result.services.flatMap((service) => service.issues)].filter((issue) => issue.severity === 'error');
const rootOf = (result: AutoDuctResult, service: 'supply' | 'return') => result.services.find((entry) => entry.service === service)?.plans
  .find((plan) => plan.spec.start.kind === 'unit-port');

describe('a packaged unit\'s collars as ports', () => {
  it('a down-flow rooftop unit: openings in its base, its drop\'s elbow turning along the short side', () => {
    const unit = packaged('IntelliPak-20', { x: 12000, y: 8000 }, 4157, 'roof');
    expect(isAirSystemUnit(unit)).toBe(true);
    const ports = resolveUnitAirPorts(unit);
    const supply = ports.find((port) => port.kind === 'supply')!;
    const ret = ports.find((port) => port.kind === 'return')!;
    expect(supply).toMatchObject({ base: true, widthMm: 1765, heightMm: 694, source: 'measured' });
    expect(supply.lip.z).toBe(4157);
    // The supply near the condenser end (+y), the return near the back: each turns away from the casing's centre.
    expect(supply.normal).toEqual({ x: 0, y: 1 });
    expect(ret.normal).toEqual({ x: 0, y: -1 });
    expect(supply.provenance.reference).toMatch(/RT-PRC121H-EN/);
    expect(listAirPorts([unit])).toHaveLength(2);
  });

  it('a side-discharge unit: collars on its front face, a flange beyond the casing (on its 150 mm pad and neoprene pads)', () => {
    const unit = packaged('50TJM-24', { x: 0, y: 0 }, 0, 'ground');
    const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
    expect(supply).toMatchObject({ widthMm: 638, heightMm: 898, normal: { x: 0, y: 1 } });
    expect(supply.base).toBeUndefined();
    expect(supply.lip.y).toBeCloseTo(2338 / 2 + 25, 6);
    expect(supply.lip.z).toBeCloseTo(150 + 32 + 225 + 898 / 2, 6);
  });
});

describe('the connection into the void', () => {
  const ductSettings = settings;

  it('its section: no taller than the void takes, a side collar widened to keep its area, a base opening as wide as it is', () => {
    expect(packagedConnectionSection({ widthMm: 638, heightMm: 898 }, 560, 50)).toEqual({ widthMm: 1050, heightMm: 550 });
    expect(packagedConnectionSection({ widthMm: 638, heightMm: 898 }, 560, 50, 909)).toEqual({ widthMm: 900, heightMm: 550 });
    expect(packagedConnectionSection({ widthMm: 1765, heightMm: 694, base: true }, 560, 50)).toEqual({ widthMm: 1765, heightMm: 550 });
    expect(packagedConnectionSection({ widthMm: 1765, heightMm: 694, base: true }, 900, 50)).toEqual({ widthMm: 1765, heightMm: 694 });
    // A base opening's no flatter than 4 : 1 in a short void.
    expect(packagedConnectionSection({ widthMm: 1765, heightMm: 694, base: true }, 360, 50)).toEqual({ widthMm: 1400, heightMm: 350 });
    expect(packagedConnectionSection({ widthMm: 600, heightMm: 400 }, 120, 50)).toBeNull();
  });

  it('a collar kept whole would come down among the terminals\' plenums: flattened in the drop to run over them, its area kept', () => {
    // (Before Part 4, D: the hall's 638 x 898 supply came into the void whole, its insulation into the plenums' tops,
    // and the router steered the main round every terminal.) Soffit 3600, bare: the duct's top at 3550 (hanger gap).
    const unit = packaged('50TJM-24', { x: 6000, y: 3000 }, 3800, 'roof');
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const input = { unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 2600, insulationMm: 0, settings: ductSettings, walls: [], rooms: [room('r', 0, 0, 12000, 8000)] };
    const bottomOf = (made: ReturnType<typeof packagedDuctConnection>) => (made.ok ? made.connection.entry.lip.z - made.connection.section.heightMm / 2 : NaN);
    // No plenums known: the collar's own section, down to 2652 (as before).
    const whole = packagedDuctConnection(input);
    expect(whole.ok && whole.connection.section).toEqual({ widthMm: 638, heightMm: 898 });
    expect(bottomOf(whole)).toBeCloseTo(2652, 0);
    // The plenums' tops (with the margin) at 2900: 900 x 650 over them (the return's collar beside it holds the width
    // to 900), the same area within the size step; the transition in the drop, both ways.
    const over = packagedDuctConnection({ ...input, overTerminalsZ: 2900 });
    expect(over.ok && over.connection.section).toEqual({ widthMm: 900, heightMm: 650 });
    expect(bottomOf(over)).toBeCloseTo(2900, 0);
    expect(900 * 650).toBeGreaterThanOrEqual(0.98 * 638 * 898);
    const legs = over.ok ? over.connection.entry.lead!.legs : [];
    expect(legs[0]).toEqual({ widthMm: 638, heightMm: 898 });
    expect(legs[legs.length - 1]).toEqual({ widthMm: 900, heightMm: 650 });
    // Already over them: no change.
    expect(packagedDuctConnection({ ...input, overTerminalsZ: 2500 })).toEqual(whole);
    // Insulated, its sheet hangs as high: 25 mm of rubber and 25 of air under the soffit. A thicker sheet takes the rest.
    expect(bottomOf(packagedDuctConnection({ ...input, insulationMm: 25 }))).toBeCloseTo(2652, 0);
    expect(bottomOf(packagedDuctConnection({ ...input, insulationMm: 40 }))).toBeCloseTo(2637, 0);
  });

  it('a section that would lose area flattened over the plenums keeps the level the spigots give (room for a crossing)', () => {
    // A base opening cannot widen inside its curb: over plenums at 3150 it would be 1765 x 350, half its area.
    const unit = packaged('IntelliPak-20', { x: 12000, y: 8000 }, 4157, 'roof');
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const input = {
      unit, port, others: ports.filter((candidate) => candidate !== port), towards: { x: 12000, y: 2000 }, soffitZ: 3600, floorZ: 3000,
      insulationMm: 0, settings: ductSettings, walls: [], rooms: [room('r', 0, 0, 24000, 16000)],
    };
    expect(packagedDuctConnection({ ...input, overTerminalsZ: 3150 })).toEqual(packagedDuctConnection(input));
  });

  it('a down-flow unit: the drop from its base opening through the curb and the roof, turning toward the terminals', () => {
    const unit = packaged('IntelliPak-20', { x: 12000, y: 8000 }, 4157, 'roof');
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const made = packagedDuctConnection({
      unit, port, others: ports.filter((candidate) => candidate !== port), towards: { x: 12000, y: 2000 }, soffitZ: 3600, floorZ: 3000,
      insulationMm: 0, settings: ductSettings, walls: [], rooms: [room('r', 0, 0, 24000, 16000)],
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const { connection } = made;
    expect(connection.kind).toBe('drop');
    // 550 high (3550 - 3000), as wide as the opening; turned toward the terminals (-y here, the opening's default +y).
    expect(connection.section).toEqual({ widthMm: 1765, heightMm: 550 });
    expect(connection.entry.normal).toEqual({ x: 0, y: -1 });
    expect(connection.entry.lead!.path.map((point) => [Math.round(point.x), Math.round(point.y), Math.round(point.z)]))
      .toEqual([[12000, Math.round(port.lip.y), 4157 - 275], [12000, Math.round(port.lip.y), 3000]]);
    expect(connection.entry.lip.z).toBe(3275);
  });

  it('a ground unit: out of its collar, up beside the outside wall, through it into the room', () => {
    const unit = packaged('50TJM-24', { x: 6000, y: -4000 }, 0, 'ground');
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const walls = ductWallsFromInputs(wallsAround(0, 0, 12000, 8000));
    const made = packagedDuctConnection({
      unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000,
      insulationMm: 0, settings: ductSettings, walls, rooms: [room('r', 0, 0, 12000, 8000)],
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const path = made.connection.entry.lead!.path;
    expect(made.connection.kind).toBe('wall-entry');
    expect(made.connection.through).toMatchObject({ kind: 'wall', wallId: 'w-n' });
    // Its collars 1009 mm apart: each connection no wider than 909 (900), 550 high.
    expect(made.connection.section).toEqual({ widthMm: 900, heightMm: 550 });
    // Level out of the collar, the riser outside the wall (its top elbow, R = 1.5 H, and its neck ended 50 mm before the wall), level through it.
    expect(path).toHaveLength(4);
    expect(path[0]!.z).toBeCloseTo(port.lip.z - port.heightMm / 2, 6);
    expect(path[1]!.y).toBeCloseTo(-100 - (1.5 * 550 + 50 + 50), 6);
    expect(path[2]).toMatchObject({ x: path[1]!.x, y: path[1]!.y, z: 3000 });
    expect(path[3]!.y).toBeCloseTo(100 + 300, 6);
  });

  it('side by side, a connection turns inside away from the other collar, toward its own terminals', () => {
    const unit = packaged('50TJM-24', { x: 6000, y: -4000 }, 0, 'ground');
    const ports = resolveUnitAirPorts(unit);
    const walls = ductWallsFromInputs(wallsAround(0, 0, 12000, 8000));
    const connect = (kind: 'supply' | 'return', towards: Point2D | null) => {
      const port = ports.find((candidate) => candidate.kind === kind)!;
      return packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards, soffitZ: 3600, floorZ: 3000, insulationMm: 0, settings: ductSettings, walls, rooms: [room('r', 0, 0, 12000, 8000)] });
    };
    // The supply (left of the return) with its terminals off to the left: it turns left, a duct's width in from the wall.
    const left = connect('supply', { x: 2000, y: 4000 });
    expect(left.ok).toBe(true);
    if (!left.ok) return;
    expect(left.connection.entry.normal).toEqual({ x: -1, y: 0 });
    expect(left.connection.entry.lip.y).toBeCloseTo(100 + 900 + 150, 6);
    expect(left.connection.entry.lead!.nodeOverrides).toEqual({ 3: { elbowStyle: 'square-vaned' } });
    // Its terminals on the return's side, or straight ahead: straight on.
    for (const towards of [{ x: 10000, y: 4000 }, { x: 5500, y: 6000 }]) {
      const straight = connect('supply', towards);
      expect(straight.ok && straight.connection.entry.normal).toEqual({ x: 0, y: 1 });
    }
    // The return (right of the supply) with its terminals off to the right: it turns right.
    const right = connect('return', { x: 10500, y: 4000 });
    expect(right.ok && right.connection.entry.normal).toEqual({ x: 1, y: 0 });
  });

  it('a horizontal unit on its frame: out of its collar at its own size, the transition in the drop, down through a duct curb', () => {
    // The roof's top 3800 (its soffit 3600); the unit's base 1219 above it on its frame.
    const rooms = [room('r', 0, 0, 12000, 8000)];
    const connect = (centre: Point2D, properties: Record<string, unknown> = {}) => {
      const unit = packaged('50TJM-24', centre, 3800, 'roof', 0, properties);
      const ports = resolveUnitAirPorts(unit);
      const port = ports.find((candidate) => candidate.kind === 'supply')!;
      return { unit, port, made: packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000, insulationMm: 0, settings: ductSettings, walls: [], rooms }) };
    };
    const { unit, port, made } = connect({ x: 6000, y: 3000 });
    expect(unit.elevation).toBe(3800 + 1219);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.connection.kind).toBe('roof-drop');
    const lead = made.connection.entry.lead!;
    // Level out of the collar at the collar's size; down, the drop's upper part still at it; the void's section from
    // the transition (just below the first elbow, 900 x 550: 550 the void, 900 the room beside the return) down.
    expect(lead.path).toHaveLength(4);
    expect(lead.legs).toEqual([{ widthMm: 638, heightMm: 898 }, { widthMm: 638, heightMm: 898 }, { widthMm: 900, heightMm: 550 }]);
    expect(lead.path[1]!.z).toBeCloseTo(lead.path[0]!.z, 6);
    expect(lead.path[1]!.y).toBeGreaterThan(port.lip.y + 500);
    const collarCentre = port.lip.z;
    expect(lead.path[2]).toMatchObject({ x: lead.path[1]!.x, y: lead.path[1]!.y });
    expect(lead.path[2]!.z + 898 / 2).toBeCloseTo(collarCentre - 898 / 2 - 50, 6);
    expect(lead.path[3]).toMatchObject({ x: lead.path[1]!.x, y: lead.path[1]!.y, z: 3000 });
    expect(lead.nodeOverrides).toEqual({ 2: { taperDeg: 22 } });
    expect(made.connection.entry.normal).toEqual({ x: 0, y: 1 });

    // As planned: the transition in the drop above the duct curb, the drop through the roof inside its own curb.
    const spec = buildDuctRunSpecFromOrigin({ port: made.connection.entry, points: [{ x: lead.path[3]!.x, y: lead.path[3]!.y + 3000, z: 3000 }], legSizes: [{ widthMm: 900, heightMm: 550 }], end: 'end-cap' });
    expect(spec.leadLegs).toBe(3);
    const plan = planDuctRunSpec('run', spec, { settings: ductSettings, scene: [unit] });
    expect(plan.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    const transition = plan.pieces.find((piece) => piece.kind === 'transition')!;
    expect(transition.legIndex).toBe(2);
    expect(Math.min(transition.centreZ, transition.endCentreZ)).toBeGreaterThanOrEqual(3800 + 300);
    expect(plan.pieces.filter((piece) => piece.legIndex === 0).every((piece) => piece.kind !== 'transition')).toBe(true);
    expect(plan.roofPenetrations?.[0]).toMatchObject({ mark: 'RP-01', within: 'own-curb', legIndex: 2, roofTopZ: 3800, curb: { heightMm: 300, railMm: 50 } });
    // On the roof it is carried by the unit's collar and its curb: nothing hung from the soffit below it.
    const supports = getDuctSupportPlan(plan, [unit], ductSettings);
    expect(supports.hangers.filter((hanger) => hanger.supportZ >= 3600)).toEqual([]);
    expect(supports.issues.filter((issue) => issue.severity === 'error')).toEqual([]);

    // Near the roof's edge with its collars facing out: no drop into the building there.
    const off = connect({ x: 6000, y: 7000 }).made;
    expect(off.ok ? null : off.message).toMatch(/faces off the roof/);
    // On a frame too low for the transition above the curb: right after the connector, on the roof's level leg.
    const low = connect({ x: 6000, y: 3000 }, { packagedSupportHeightMm: 375 }).made;
    expect(low.ok && low.connection.entry.lead!.legs).toEqual([{ widthMm: 900, heightMm: 550 }, { widthMm: 900, heightMm: 550 }]);
  });

  it('a horizontal unit on its frame whose terminals lie beyond it: the drop\'s elbow in the void turns back under the unit', () => {
    // (The user's room of 18 November: a UATQ180's openings faced away from all 20 of its diffusers; out in front, the
    // supply came back round the unit to every one of them, across the return's ducts, and nothing was laid.)
    const rooms = [room('r', 0, 0, 12000, 8000)];
    const unit = packaged('50TJM-24', { x: 6000, y: 3000 }, 3800, 'roof');
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const connect = (towards: Point2D | null) => packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards, soffitZ: 3600, floorZ: 3000, insulationMm: 0, settings: ductSettings, walls: [], rooms });
    // Its collar faces +y. Terminals well behind its face (beyond the unit): the entry faces back, under the unit, from
    // the same drop through the roof.
    const ahead = connect(null);
    const behind = connect({ x: 6000, y: port.lip.y - 3000 });
    expect(ahead.ok && behind.ok).toBe(true);
    if (!ahead.ok || !behind.ok) return;
    expect(behind.connection.kind).toBe('roof-drop');
    expect(behind.connection.entry.normal).toEqual({ x: 0, y: -1 });
    expect(behind.connection.entry.lip).toEqual(ahead.connection.entry.lip);
    expect(behind.connection.through).toEqual(ahead.connection.through);
    // Ahead of it, or barely behind its face: on as before.
    const front = connect({ x: 6000, y: port.lip.y + 3000 });
    expect(front.ok && front.connection.entry.normal).toEqual({ x: 0, y: 1 });
    const barely = connect({ x: 6000, y: port.lip.y - 500 });
    expect(barely.ok && barely.connection.entry.normal).toEqual({ x: 0, y: 1 });
  });

  it('sized at constant friction (twice over): the connection keeps its nodes and its own sections, the sizes start past it', () => {
    // (The resize drops straight-through vertices; the drop's transition node is one, and losing it re-sized the
    // collar's duct on the roof down to the main, its transition crammed at 59 degrees: 15 November.)
    const unit = packaged('50TJM-24', { x: 6000, y: 3000 }, 3800, 'roof');
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    const made = packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000, insulationMm: 0, settings: ductSettings, walls: [], rooms: [room('r', 0, 0, 12000, 8000)] });
    if (!made.ok) throw new Error(made.message);
    const entry = made.connection.entry;
    const diffuser = terminal('sd1', { x: entry.lip.x + 1200, y: entry.lip.y + 4500 }, { x: 0, y: -1 }, 'square-4way', 300);
    const spigot = terminalSpigotPort(diffuser)!;
    const ahead = { x: entry.lip.x, y: entry.lip.y + 3500, z: 3000 };
    const root = buildDuctRunDraftElement({
      port: entry, points: [ahead, { x: spigot.lip.x, y: spigot.lip.y, z: spigot.lip.z - spigot.heightMm / 2 }],
      legSizes: [made.connection.section, { widthMm: 300, heightMm: 300, diameterMm: 300 }],
      end: { kind: 'terminal', terminalId: diffuser.id, portId: spigot.portId, flex: true },
    }, 'root');
    const before = readDuctRunSpec(root)!;
    let scene: HvacElement[] = [unit, diffuser, root];
    const basis = initialSizingBasis(ductSettings, 'supply', 1500);
    for (let pass = 0; pass < 2; pass += 1) {
      const sized = sizeDuctSystem(scene, 'root', { basis }, ductSettings);
      scene = scene.map((element) => sized.runs.find((run) => run.id === element.id) ?? element);
      const spec = readDuctRunSpec(scene.find((element) => element.id === 'root')!)!;
      expect(spec.leadLegs, `pass ${pass}`).toBe(before.leadLegs);
      expect(spec.legs.slice(0, before.leadLegs), `pass ${pass}`).toEqual(before.legs.slice(0, before.leadLegs));
      expect(spec.path.slice(0, before.leadLegs! + 1), `pass ${pass}`).toEqual(before.path.slice(0, before.leadLegs! + 1));
    }
  });

  it('a horizontal unit on a curb with its adapter: its ducts drop from the plenums, through the roof inside the curb', () => {
    const rooms = [room('r', 0, 0, 12000, 8000)];
    const unit = packaged('50TJM-24', { x: 6000, y: 3000 }, 3800, 'roof', 0, { packagedSupport: 'curb-adapter' });
    expect(unit.elevation).toBe(3800 + 356);
    const ports = resolveUnitAirPorts(unit);
    const port = ports.find((candidate) => candidate.kind === 'supply')!;
    expect(port).toMatchObject({ base: true, normal: { x: 0, y: 1 }, widthMm: 638, heightMm: 898 });
    const made = packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ: 3600, floorZ: 3000, insulationMm: 0, settings: ductSettings, walls: [], rooms });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.connection.kind).toBe('drop');
    expect(made.connection.section).toEqual({ widthMm: 638, heightMm: 550 });
    const spec = buildDuctRunSpecFromOrigin({ port: made.connection.entry, points: [{ x: port.lip.x, y: port.lip.y + 3000, z: 3000 }], legSizes: [{ widthMm: 638, heightMm: 550 }], end: 'end-cap' });
    const plan = planDuctRunSpec('run', spec, { settings: ductSettings, scene: [unit] });
    expect(plan.roofPenetrations?.[0]).toMatchObject({ within: 'unit-curb', roofTopZ: 3800 });
    expect(plan.roofPenetrations?.[0]?.curb).toBeUndefined();
  });

  it('no connection where there is none to make: too close to the wall, facing away from the building, no void', () => {
    const walls = ductWallsFromInputs(wallsAround(0, 0, 12000, 8000));
    const rooms = [room('r', 0, 0, 12000, 8000)];
    const connect = (unit: HvacElement, soffitZ = 3600, floorZ: number | null = 3000) => {
      const ports = resolveUnitAirPorts(unit);
      const port = ports.find((candidate) => candidate.kind === 'supply')!;
      return packagedDuctConnection({ unit, port, others: ports.filter((candidate) => candidate !== port), towards: null, soffitZ, floorZ, insulationMm: 0, settings: ductSettings, walls, rooms });
    };
    const close = connect(packaged('50TJM-24', { x: 6000, y: -1600 }, 0, 'ground'));
    expect(close.ok ? null : close.message).toMatch(/too close to the wall/);
    const away = connect(packaged('50TJM-24', { x: 6000, y: -4000 }, 0, 'ground', 180));
    expect(away.ok ? null : away.message).toMatch(/does not face the building/);
    const shallow = connect(packaged('IntelliPak-20', { x: 6000, y: 4000 }, 4157, 'roof'), 3600, 3500);
    expect(shallow.ok ? null : shallow.message).toMatch(/void under the soffit takes no supply duct/);
  });
});

describe('the duct code takes a packaged unit as an air unit', () => {
  it('a base opening has nothing behind it: its drop turns any way', () => {
    const collar = { lip: { x: 0, y: 0 }, normal: { x: 0, y: 1 } };
    const behind = { lip: { x: 0, y: -4000 } };
    expect(assignmentCostMm(collar, behind, [], 0)).toBe(4000 + 2 * 4000);
    expect(assignmentCostMm({ ...collar, base: true }, behind, [], 0)).toBe(4000);
  });

  it('no quarter turn is advised for a packaged unit (its connection turns, or its collars must face the building)', () => {
    const unit = packaged('50TJM-24', { x: 0, y: 0 }, 0, 'ground');
    const behind = terminal('sd1', { x: 0, y: -5000 }, { x: 0, y: 1 }, 'square-4way', 400);
    expect(unitTurnToFaceTerminals(unit, [behind])).toBeNull();
  });

  it('a run off a base opening drops from it; a level first leg there is refused', () => {
    const unit = packaged('IntelliPak-20', { x: 12000, y: 8000 }, 4357, 'roof');
    const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
    const plan = (points: Array<{ x: number; y: number; z: number }>) => planDuctRunSpec('run', buildDuctRunSpecFromOrigin({
      port, points, legSizes: [{ widthMm: 1765, heightMm: 694 }], end: 'end-cap',
    }), { settings, scene: [unit] });
    const level = plan([{ x: port.lip.x, y: port.lip.y + 3000, z: port.lip.z - 347 }]);
    expect(level.issues.map((issue) => issue.message)).toContain('The duct leaves an opening in the unit\'s base: its first leg drops straight from it, through the curb.');
    const drop = plan([{ x: port.lip.x, y: port.lip.y, z: 3000 }, { x: port.lip.x, y: port.lip.y + 3000, z: 3000 }]);
    expect(drop.issues.filter((issue) => issue.code === 'DU_SLOPED_LEG')).toEqual([]);
    expect(drop.pieces[0]!.kind).toBe('connector');
  });
});

describe('the auto layout from a packaged unit', () => {
  it('a rooftop down-flow unit: its drops through the curb and the roof, then trunks in the void to every terminal', { timeout: 120_000 }, () => {
    // A 20-ton unit's building: roof slab top 4000 (soffit 3800), ceiling at 2700: a 1.1 m void.
    const deepVoid = resolveDuctSettings({ soffitMm: 3800 });
    const unit = packaged('IntelliPak-20', { x: 12000, y: 8000 }, 4357, 'roof');
    const diffusers = [[6000, 11000], [6000, 14000], [18000, 11000], [18000, 14000], [10000, 15000], [14000, 15000]]
      .map(([x, y], index) => terminal(`sd${index + 1}`, { x: x!, y: y! }, { x: 0, y: -1 }, 'square-4way', 400));
    const returns = [[4000, 2000], [8000, 1500], [16000, 1500], [20000, 2000], [2500, 4500], [21500, 4500]]
      .map(([x, y], index) => terminal(`rg${index + 1}`, { x: x!, y: y! }, { x: 0, y: 1 }, 'return-egg-crate', 400));
    const scene = [unit, ...diffusers, ...returns];
    const result = generateAutoDuct(scene, request([...diffusers, ...returns].map((element) => element.id), { rooms: [room('r', 0, 0, 24000, 16000)] }), deepVoid);
    expect(errorsOf(result).map((issue) => issue.message)).toEqual([]);
    for (const service of ['supply', 'return'] as const) {
      const root = rootOf(result, service)!;
      expect(root, service).toBeDefined();
      expect(root.spec.start).toMatchObject({ kind: 'unit-port', unitId: 'pk', portId: service });
      // The run off the opening drops straight from it, the flexible connector first.
      expect(ductLegs(root.spec)[0]!.vertical, service).toBe(-1);
      expect(root.pieces[0]!.kind).toBe('connector');
      // Through the roof inside the unit's curb: from the curb's foot (4357 - 357) to the soffit.
      expect(root.roofPenetrations?.[0], service).toMatchObject({ mark: 'RP-01', within: 'unit-curb', roofTopZ: 4000, soffitZ: 3800 });
    }
    const served = new Set(result.services.flatMap((service) => service.plans).flatMap((plan) => (plan.spec.end.kind === 'terminal' ? [plan.spec.end.terminalId] : [])));
    expect([...served].sort()).toEqual([...diffusers, ...returns].map((element) => element.id).sort());
  });

  it('Auto route as the toolbar runs it (rectangular, sized by constant friction): the drop keeps the opening\'s section', { timeout: 180_000 }, () => {
    // (Sized after it is laid out: the connection is the run's head, its void level taken under the soffit, not at the
    // opening above the roof; before, the drop was re-sized to the main and its transition crammed into the curb.)
    // The user's top hall (17.4 x 8.8 m) under a roof slab (soffit 3800): the unit turned along it, its supply drop
    // heading west to six diffusers, its return east to four grilles; 900 L/s typed for the ten Ø300 terminals.
    const deepVoid = resolveDuctSettings({ soffitMm: 3800 });
    const placed = packaged('IntelliPak-20', { x: 8800, y: 4498 }, 4357, 'roof', 90);
    const unit = { ...placed, properties: { ...placed.properties, airflowLps: 900 } } as HvacElement;
    const rows = [2390, 6606];
    const diffusers = [1590, 3290, 4990].flatMap((x) => rows.map((y) => ({ x, y })))
      .map((at, index) => terminal(`sd${index + 1}`, at, { x: 0, y: -1 }, 'square-4way', 300));
    const returns = [14800, 16600].flatMap((x) => rows.map((y) => ({ x, y })))
      .map((at, index) => terminal(`rg${index + 1}`, at, { x: 0, y: -1 }, 'return-egg-crate', 300));
    const result = planAutoRouteDucts([unit, ...diffusers, ...returns], { supply: true, return: true }, {
      settings: deepVoid, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [],
      rooms: [{ ...room('hall', 90, 90, 17445, 8906), designCriteria: null }],
    } as Parameters<typeof planAutoRouteDucts>[2]);
    expect(result.units.map((entry) => entry.status)).toEqual(['designed']);
    for (const service of ['supply', 'return'] as const) {
      const root = result.elementsToAdd.map((element) => readDuctRunSpec(element)).find((spec) => spec?.service === service && spec.start.kind === 'unit-port')!;
      const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === service)!;
      expect(ductLegs(root).at(0)!.vertical, service).toBe(-1);
      expect(root.legs[0], service).toMatchObject({ widthMm: port.widthMm });
    }
    expect(new Set(result.elementsToAdd.map((element) => readDuctRunSpec(element)?.end).flatMap((end) => (end?.kind === 'terminal' ? [end.terminalId] : []))).size).toBe(10);
  });

  it('a ground unit beside the building: its ducts rise outside the wall, come through it (planned) and turn apart', { timeout: 120_000 }, () => {
    // A 1.1 m void (soffit 3800, walls up to it). The supply and return enter side by side: the supply serves the half
    // of the room on its side, the return the other (each main would otherwise have to cross the other, which one
    // level in the void does not allow), so each turns its own way once inside. Designed for 5,400 m³/h as typed.
    const deepVoid = resolveDuctSettings({ soffitMm: 3800 });
    const unit = packaged('50TJM-24', { x: 8000, y: -4000 }, 0, 'ground');
    const diffusers = [[2500, 3500], [5500, 3500], [2500, 7000], [5500, 7000]]
      .map(([x, y], index) => terminal(`sd${index + 1}`, { x: x!, y: y! }, { x: 0, y: -1 }, 'square-4way', 400));
    const returns = [[10500, 3500], [13500, 3500], [10500, 7000], [13500, 7000]]
      .map(([x, y], index) => terminal(`rg${index + 1}`, { x: x!, y: y! }, { x: 0, y: -1 }, 'return-egg-crate', 400));
    const scene = [unit, ...diffusers, ...returns];
    const result = generateAutoDuct(scene, request([...diffusers, ...returns].map((element) => element.id), {
      rooms: [room('r', 0, 0, 16000, 10000)], walls: wallsAround(0, 0, 16000, 10000, 3800), airflowM3h: 5400,
    }), deepVoid);
    expect(errorsOf(result).map((issue) => issue.message)).toEqual([]);
    for (const service of ['supply', 'return'] as const) {
      const root = rootOf(result, service)!;
      const legs = ductLegs(root.spec);
      // Out of the collar, up beside the wall, through it; then the turn (supply to its side, return to the other).
      expect(legs.slice(0, 3).map((leg) => leg.vertical), service).toEqual([0, 1, 0]);
      expect(legs[3]!.direction.x, service).toBeCloseTo(service === 'supply' ? -1 : 1, 6);
      const entry = root.penetrations.find((penetration) => penetration.unitEntry);
      expect(entry, service).toMatchObject({ wallId: 'w-n', exterior: true });
      expect(root.issues.find((issue) => issue.code === 'DU_PENETRATION_EXTERIOR')?.severity).toBe('info');
    }
    const served = new Set(result.services.flatMap((service) => service.plans).flatMap((plan) => (plan.spec.end.kind === 'terminal' ? [plan.spec.end.terminalId] : [])));
    expect(served.size).toBe(diffusers.length + returns.length);
    // The run as stored starts at the unit's own collar, not at the connection's end.
    const stored = readDuctRunSpec(result.runs.find((run) => readDuctRunSpec(run)?.start.kind === 'unit-port')!)!;
    expect(stored.path[0]!.y).toBeLessThan(-2000);
  });
});
