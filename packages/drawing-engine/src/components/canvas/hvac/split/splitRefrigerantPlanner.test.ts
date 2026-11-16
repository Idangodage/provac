// A split system's refrigerant lines (16 November 2026): from the condensing unit's valves on the roof, on stands over
// it, down through a portal beside the air handler to its connections; sized from the maker's table; two circuits as
// two pairs; each line on its own path, none through another or through either unit (the commit check's own clash
// search); the maker's limits; a rerun replacing them, hand edits kept; the VRF checks leaving them out.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { buildVrfDocumentFromHvacElements } from '../../../../vrf/domain/hvac-element-adapter';
import { findNewNetworkPipeClashes } from '../networkPipeClearance';
import { readPipeRouteNodes3d } from '../pipeRoute3d';

import { isSplitLine, planSplitLines, splitLineOf, SPLIT_ROOF_RUN_MM } from './splitRefrigerantPlanner';
import { airHandlerModel, condensingUnitModel } from './splitUnitModel';

const ROOF = 4000;
const square = (x0: number, y0: number, x1: number, y1: number): Point2D[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const ROOF_RING = square(0, 0, 20000, 12000);

function placed(id: string, entryId: string, centre: Point2D, overrides: Partial<HvacElement> & { properties?: Record<string, unknown> } = {}): HvacElement {
  const entry = DEFAULT_AC_EQUIPMENT_LIBRARY.find((definition) => definition.id === entryId)!;
  const { properties, ...rest } = overrides;
  return {
    id, type: entry.type, category: entry.equipmentCategory, position: { x: centre.x - entry.widthMm / 2, y: centre.y - entry.depthMm / 2 }, rotation: 0,
    width: entry.widthMm, depth: entry.depthMm, height: entry.heightMm, elevation: entry.elevationMm, mountType: entry.mountType, label: id,
    supplyZoneRatio: 0.5, properties: { ...entry.defaultProperties, ...(properties ?? {}) }, ...rest,
  } as HvacElement;
}

/** A condensing unit on the roof (on plinths and a frame: its base 610 mm over the roof) and its air handler below. */
function system(outdoor: string, indoor: string, at: { cu: Point2D; ahu: Point2D }, ahuOverrides: Partial<HvacElement> & { properties?: Record<string, unknown> } = {}) {
  const cu = placed('cu', `split-cu-${outdoor}`, at.cu, { elevation: ROOF + 610, properties: { packagedStand: 'roof', packagedBaseTopMm: ROOF, packagedSupport: 'plinths-frame', splitSystemTag: 'SS-1' } });
  const ahu = placed('ahu', `split-ahu-${indoor}`, at.ahu, { ...ahuOverrides, properties: { splitSystemTag: 'SS-1', ...(ahuOverrides.properties ?? {}) } });
  return { cu, ahu };
}

describe('a split system\'s lines from the roof', () => {
  it('out of the valves, on stands over the roof, down beside the air handler to its connections, sized by the maker', () => {
    const { cu, ahu } = system('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const plan = planSplitLines([cu, ahu], { roofOutlines: [ROOF_RING] });
    expect(plan.systems).toHaveLength(1);
    const result = plan.systems[0]!;
    expect(result).toMatchObject({ status: 'routed', tag: 'SS-1' });
    // 38AUMZ07: 7/8 in. suction, 3/8 in. liquid throughout its table.
    expect(result.circuits).toHaveLength(1);
    expect(result.circuits[0]).toMatchObject({ suction: { odIn: '7/8' }, liquid: { odIn: '3/8' } });
    expect(result.circuits[0]!.equivalentM).toBeGreaterThan(result.circuits[0]!.linearM);
    // The condensing unit about 4.5 m above the air handler: a suction riser, its oil trap; the liquid line's fittings.
    expect(result.circuits[0]!.riseM).toBeGreaterThan(4);
    expect(result.circuits[0]!.notes.join(' ')).toMatch(/oil trap/);
    expect(result.circuits[0]!.notes.join(' ')).toMatch(/filter drier and a sight glass/);
    // Two lines, marked as the system's, each from its valve to its connection.
    expect(plan.elementsToAdd).toHaveLength(2);
    expect(plan.elementsToAdd.every(isSplitLine)).toBe(true);
    expect(plan.elementsToAdd.map((element) => splitLineOf(element)!.line).sort()).toEqual(['liquid', 'suction']);
    const valve = condensingUnitModel(cu).valves[0]!;
    const connection = airHandlerModel(ahu).connections[0]!;
    for (const element of plan.elementsToAdd) {
      const nodes = readPipeRouteNodes3d(element);
      expect(nodes.length).toBeGreaterThan(3);
      const line = splitLineOf(element)!.line;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      expect(Math.abs(first.z - (cu.elevation + (line === 'suction' ? valve.suction.z : valve.liquid.z)))).toBeLessThan(5);
      expect(Math.abs(last.z - (ahu.elevation + (line === 'suction' ? connection.suction.z : connection.liquid.z)))).toBeLessThan(5);
      // Its run over the roof on its stands, every point of it on the roof.
      const run = nodes.filter((node) => Math.abs(node.z - (ROOF + SPLIT_ROOF_RUN_MM)) < 60);
      expect(run.length).toBeGreaterThan(1);
      for (const node of run) expect(node.x > 0 && node.x < 20000 && node.y > 0 && node.y < 12000).toBe(true);
    }
    // Nothing through anything: neither line through the other, nor through either unit past its own stub.
    expect(findNewNetworkPipeClashes([cu, ahu], plan.elementsToAdd)).toEqual([]);
  });

  it('each line off its own lane: the lower valve\'s comes down nearer the unit, the highest connection\'s nearest the air handler', () => {
    const { cu, ahu } = system('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const plan = planSplitLines([cu, ahu], { roofOutlines: [ROOF_RING] });
    const nodesOf = (line: 'suction' | 'liquid') => readPipeRouteNodes3d(plan.elementsToAdd.find((element) => splitLineOf(element)!.line === line)!);
    // A line's riser at either unit: the first and last of its legs that run straight down.
    const risers = (line: 'suction' | 'liquid') => {
      const nodes = nodesOf(line);
      const down = nodes.slice(1).flatMap((node, index) => (Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y) < 1 && nodes[index]!.z - node.z > 200 ? [node] : []));
      return { atCu: down[0]!, atAhu: down[down.length - 1]! };
    };
    const valveFaceX = cu.position.x + cu.width;
    const connectionFaceX = ahu.position.x + ahu.width;
    // The valves on the condensing unit's right side, the connections on the air handler's.
    expect(risers('liquid').atCu.x - valveFaceX).toBeLessThan(risers('suction').atCu.x - valveFaceX);
    expect(risers('suction').atAhu.x - connectionFaceX).toBeLessThan(risers('liquid').atAhu.x - connectionFaceX);
    // Side by side on the stands, a lane apart: never nearer than the insulated pair and its gap.
    const run = (line: 'suction' | 'liquid') => nodesOf(line).filter((node) => Math.abs(node.z - (ROOF + SPLIT_ROOF_RUN_MM)) < 1);
    for (const a of run('suction')) for (const b of run('liquid')) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(70);
  });

  it('a slab over rooms (a ring per room, a wall apart): the run crosses the gap over the wall to the room below', () => {
    const { cu, ahu } = system('38aumz07', '40rum07', { cu: { x: 12000, y: 4000 }, ahu: { x: 12000, y: 14000 } });
    // As the frame hall's slab: the top hall's ring, and the middle room's 180 mm on.
    const rings = [square(90, 90, 17445, 8906), square(8130, 9086, 17445, 18249)];
    const plan = planSplitLines([cu, ahu], { roofOutlines: rings });
    expect(plan.systems[0]).toMatchObject({ status: 'routed' });
    expect(plan.elementsToAdd).toHaveLength(2);
  });

  it('two circuits: two pairs, the second clear of the first', () => {
    const { cu, ahu } = system('38aumd12', '40rum12', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const plan = planSplitLines([cu, ahu], { roofOutlines: [ROOF_RING] });
    expect(plan.systems[0]).toMatchObject({ status: 'routed' });
    expect(plan.systems[0]!.circuits.map((circuit) => circuit.circuit)).toEqual([1, 2]);
    expect(plan.elementsToAdd).toHaveLength(4);
    // On the roof the two suction lines never share a point.
    const runOf = (circuit: number) => plan.elementsToAdd.filter((element) => splitLineOf(element)!.circuit === circuit && splitLineOf(element)!.line === 'suction')
      .flatMap((element) => readPipeRouteNodes3d(element)).filter((node) => Math.abs(node.z - (ROOF + SPLIT_ROOF_RUN_MM)) < 60);
    const first = runOf(1);
    const second = runOf(2);
    for (const a of first) for (const b of second) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(50);
    // The four lines into one face of the air handler, none through another.
    expect(findNewNetworkPipeClashes([cu, ahu], plan.elementsToAdd)).toEqual([]);
  });

  it('too far for the maker\'s table: why, in words', () => {
    const { cu, ahu } = system('38aumz07', '40rum07', { cu: { x: 1000, y: 1000 }, ahu: { x: 60000, y: 1500 } });
    const plan = planSplitLines([cu, ahu], { roofOutlines: [square(0, 0, 70000, 12000)] });
    expect(plan.systems[0]).toMatchObject({ status: 'failed' });
    expect(plan.systems[0]!.reason).toMatch(/beyond the maker's table/);
    expect(plan.elementsToAdd).toEqual([]);
  });

  for (const [outdoor, indoor, lines] of [['38aumz07', '40rum07', 2], ['38aumd12', '40rum12', 4]] as const) {
    it(`hung (${lines} lines): each comes down onto its connection on top, none through another or the unit`, () => {
      const { cu, ahu } = system(outdoor, indoor, { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } },
        { width: 1424, height: 1254, elevation: 2246, properties: { splitArrangement: 'horizontal' } });
      const plan = planSplitLines([cu, ahu], { roofOutlines: [ROOF_RING] });
      expect(plan.systems[0]).toMatchObject({ status: 'routed' });
      expect(plan.elementsToAdd).toHaveLength(lines);
      for (const element of plan.elementsToAdd) {
        const nodes = readPipeRouteNodes3d(element);
        const last = nodes[nodes.length - 1]!;
        const before = nodes[nodes.length - 2]!;
        // Its last leg straight down onto the connection.
        expect(Math.hypot(last.x - before.x, last.y - before.y)).toBeLessThan(5);
        expect(before.z).toBeGreaterThan(last.z);
      }
      expect(findNewNetworkPipeClashes([cu, ahu], plan.elementsToAdd)).toEqual([]);
    });
  }

  it('a rerun replaces them; a system whose lines were edited by hand keeps them', () => {
    const { cu, ahu } = system('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const first = planSplitLines([cu, ahu], { roofOutlines: [ROOF_RING] });
    const second = planSplitLines([cu, ahu, ...first.elementsToAdd], { roofOutlines: [ROOF_RING] });
    expect(second.removeElementIds.sort()).toEqual(first.elementsToAdd.map((element) => element.id).sort());
    const edited = { ...first.elementsToAdd[0]!, elevation: first.elementsToAdd[0]!.elevation + 100 };
    const third = planSplitLines([cu, ahu, edited, first.elementsToAdd[1]!], { roofOutlines: [ROOF_RING] });
    expect(third.systems[0]).toMatchObject({ status: 'kept' });
    expect(third.removeElementIds).toEqual([]);
  });

  it('the VRF checks leave the split lines out', () => {
    const { cu, ahu } = system('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const plan = planSplitLines([cu, ahu], { roofOutlines: [ROOF_RING] });
    const document = buildVrfDocumentFromHvacElements([cu, ahu, ...plan.elementsToAdd]);
    expect(Object.keys(document.pipeRuns)).toEqual([]);
  });

  it('a condensing unit without its air handler: said', () => {
    const { cu } = system('38aumz07', '40rum07', { cu: { x: 4000, y: 3000 }, ahu: { x: 12000, y: 8000 } });
    const plan = planSplitLines([cu], { roofOutlines: [ROOF_RING] });
    expect(plan.systems).toEqual([]);
    expect(plan.issues[0]).toMatch(/no air handler is paired with it/);
  });
});
