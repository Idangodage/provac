// Part B (12 November 2026): Auto route runs the line from each branch kit to its indoor unit in soft copper (formed
// bends, an offset where the level changes, no elbow at the unit); the mains stay hard.
import { beforeEach, describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../types';

import { planAutoRouteNetwork, supportedIncumbentGeometry } from './autoRouteNetwork';
import { buildBranchKitInsertion, proposeBranchKit } from './branchKitProposal';
import { hasNewNetworkPipeClash } from './networkPipeClearance';
import { normalizePipeRouteNodes3d } from './pipeRoute3d';
import { DEFAULT_PIPE_ROUTING_SETTINGS, resolvePipeRoutingSettings, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import { refrigerantLineOf } from './refrigerant/refrigerantPieces';
import { evaluateRefrigerantOption, refrigerantPieceOptions } from './refrigerant/refrigerantSegmentOptions';
import { getRefrigerantPipeBundleSnapTargets } from './refrigerantPipePairModel';
import { isKitToIndoorUnit, isSoftCopper } from './softCopper';

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

function cassette(id: string, x: number, y: number): HvacElement {
  return {
    id, type: 'ceiling-cassette-ac', category: 'indoor-unit', label: id, position: { x, y }, rotation: 0, width: 600, depth: 600, height: 250,
    elevation: 2400, mountType: 'ceiling', supplyZoneRatio: 0, properties: { capacityKw: 2.8, dischargeWays: 4 },
  };
}
function outdoor(): HvacElement {
  return {
    id: 'odu', type: 'outdoor-unit', category: 'outdoor-unit', label: 'ODU', position: { x: -3000, y: 4000 }, rotation: 0, width: 900, depth: 450, height: 1200,
    elevation: 0, mountType: 'floor', supplyZoneRatio: 0, properties: {},
  };
}
const pipesOf = (elements: HvacElement[]) => elements.filter((element) => element.type === 'refrigerant-pipe');
/** Plumb steps (two elbows): consecutive nodes at one plan point, different levels. */
const plumbSteps = (element: HvacElement) => {
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  return nodes.slice(1).filter((node, index) => Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y) < 0.5 && Math.abs(node.z - nodes[index]!.z) > 1).length;
};
/** Sloped legs: a formed offset's. */
const slopedLegs = (element: HvacElement) => {
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  return nodes.slice(1).filter((node, index) => Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y) > 1 && Math.abs(node.z - nodes[index]!.z) > 1).length;
};

describe('soft copper branches', () => {
  it('the line from each kit to its unit is soft copper, its level change a formed offset; the mains are hard', async () => {
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000), cassette('c3', 2000, 7000)];
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const pipes = pipesOf(result.elementsToAdd);
    const branches = pipes.filter((pipe) => isKitToIndoorUnit(pipe.properties, new Set(['odu'])) && Number(pipe.properties.pipeDiameterMm) <= 15.9);
    const mains = pipes.filter((pipe) => !isKitToIndoorUnit(pipe.properties, new Set(['odu'])));
    expect(branches.length).toBeGreaterThanOrEqual(4);
    expect(mains.length).toBeGreaterThan(0);
    for (const branch of branches) {
      expect(branch.properties).toMatchObject({ softCopper: true, fieldBendConstruction: 'formed-tube' });
      expect((branch.properties.segmentMaterials as string[]).every((material) => material === 'flexible')).toBe(true);
      expect(plumbSteps(branch)).toBe(0);
    }
    // Some branch changes level at its unit: there, two formed bends and a sloped leg.
    expect(branches.some((branch) => slopedLegs(branch) > 0)).toBe(true);
    for (const main of mains) expect(main.properties.softCopper).toBeUndefined();
    expect(hasNewNetworkPipeClash(scene, result.elementsToAdd)).toBe(false);
  }, 180_000);

  it('a line keeps its copper: a unit joined by hand changes no other line; drawn in hard copper, its connection is hard', async () => {
    // A network made with soft copper off (an older drawing), then soft copper on and one more unit joined by hand.
    const hardSettings = resolvePipeRoutingSettings({ softCopperBranches: false });
    setActivePipeRoutingSettings(hardSettings);
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000)];
    const hard = await planAutoRouteNetwork(scene, { settings: hardSettings, objective: 'balanced' });
    expect(hard.complete, hard.issues.join(' | ')).toBe(true);
    setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS);
    const c3 = cassette('c3', 4500, 6500);
    const drawn = [...scene, ...hard.elementsToAdd, c3];
    const port = getRefrigerantPipeBundleSnapTargets([c3])[0]!;
    const outdoorIds = new Set(['odu']);
    const mains = pipesOf(drawn).filter((pipe) => !isKitToIndoorUnit(pipe.properties, outdoorIds));
    const checked = new Set<string>();
    for (const point of mains.flatMap((main) => (main.properties.routePoints as Array<{ x: number; y: number }>).slice(1, -1))) {
      for (const copper of [undefined, 'hard' as const]) {
        if (checked.has(copper ?? 'rule')) continue;
        const proposal = proposeBranchKit(drawn, port, point, copper ? { connectionCopper: copper } : {});
        if (!proposal || proposal.validity === 'invalid') continue;
        const insertion = buildBranchKitInsertion(proposal, port, drawn);
        if (!insertion) continue;
        // (The network's other lines, laid again at its levels, keep their copper: hard.)
        const existing = new Set(drawn.map((element) => element.id));
        for (const update of insertion.updates ?? []) if (existing.has(update.id)) expect(isSoftCopper(update), update.id).toBe(false);
        const connections = pipesOf(insertion.elementsToAdd).filter((pipe) => pipe.properties.routeClass === 'indoor-connection');
        expect(connections).toHaveLength(2);
        for (const connection of connections) {
          expect(isSoftCopper(connection)).toBe(copper !== 'hard');
          if (copper === 'hard') expect(connection.properties.fieldBendConstruction).not.toBe('formed-tube');
        }
        checked.add(copper ?? 'rule');
      }
      if (checked.size === 2) break;
    }
    expect([...checked].sort()).toEqual(['hard', 'rule']);
  }, 300_000);

  it('a network laid with other soft-copper settings is laid again; with the same, kept', async () => {
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000)];
    const soft = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    const softDrawn = [...scene, ...soft.elementsToAdd];
    expect(pipesOf(softDrawn).some(isSoftCopper)).toBe(true);
    const kept = await planAutoRouteNetwork(softDrawn, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    expect(kept.elementsToAdd).toHaveLength(0);
    expect(kept.issues.some((issue) => issue.includes('existing layout retained'))).toBe(true);
    const hardSettings = resolvePipeRoutingSettings({ softCopperBranches: false });
    setActivePipeRoutingSettings(hardSettings);
    const again = await planAutoRouteNetwork(softDrawn, { settings: hardSettings, objective: 'balanced' });
    expect(again.elementsToAdd.length, again.issues.join(' | ')).toBeGreaterThan(0);
    expect(pipesOf(again.elementsToAdd).some(isSoftCopper)).toBe(false);
    expect(again.removeElementIds).toEqual(expect.arrayContaining(soft.elementsToAdd.map((element) => element.id)));
  }, 400_000);

  it('a soft branch formed aside in plan (an S to its kit\'s outlet) is a network Auto route can keep; a hard line so is not', async () => {
    // The user's building, 14 November: a cassette's soft gas stepped 11 mm aside to its kit's outlet (arc, a 40 mm
    // straight, arc), and the applied network was laid again on every Auto route.
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000)];
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    const drawn = [...scene, ...result.elementsToAdd];
    const members = result.elementsToAdd;
    expect(supportedIncumbentGeometry(members, drawn, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(true);
    /** The line with a 10 mm step aside in the middle of its longest plan leg, and back (its ends where they were). */
    const stepped = (line: HvacElement): HvacElement => {
      const points = line.properties.routePoints as Array<{ x: number; y: number }>;
      const legLength = (index: number) => Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y);
      let longest = 1;
      for (let index = 2; index < points.length; index += 1) if (legLength(index) > legLength(longest)) longest = index;
      const a = points[longest - 1]!; const b = points[longest]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      const at = (station: number, aside: number) => ({ x: a.x + u.x * station - u.y * aside, y: a.y + u.y * station + u.x * aside });
      const jog = [at(length * 0.3, 0), at(length * 0.3 + 40, 10), at(length * 0.6, 10), at(length * 0.6 + 40, 0)];
      return { ...line, properties: { ...line.properties, routePoints: [...points.slice(0, longest), ...jog, ...points.slice(longest)] } };
    };
    const soft = pipesOf(members).find((pipe) => isSoftCopper(pipe) && (pipe.properties.routePoints as unknown[]).length >= 2)!;
    const hard = pipesOf(members).find((pipe) => !isSoftCopper(pipe))!;
    expect(soft && hard).toBeTruthy();
    expect(supportedIncumbentGeometry(members.map((element) => (element === soft ? stepped(soft) : element)), drawn, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(true);
    expect(supportedIncumbentGeometry(members.map((element) => (element === hard ? stepped(hard) : element)), drawn, DEFAULT_PIPE_ROUTING_SETTINGS)).toBe(false);
  }, 180_000);

  it('the card\'s socket elbows on a soft branch: hard copper, its level change plumb with elbows, chosen by hand', async () => {
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000)];
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    const drawn = [...scene, ...result.elementsToAdd];
    const branch = pipesOf(drawn).find((pipe) => isSoftCopper(pipe) && slopedLegs(pipe) > 0)!;
    expect(branch).toBeTruthy();
    const line = refrigerantLineOf(branch, drawn)!;
    const bend = line.pieces.find((piece) => piece.kind === 'bend')!;
    const option = refrigerantPieceOptions(drawn, branch, line, bend, null).find((candidate) => candidate.id === 'construction:socket')!;
    const evaluation = evaluateRefrigerantOption(drawn, option);
    expect(evaluation.refused).toBeFalsy();
    const made = evaluation.updates.find((element) => element.id === branch.id)!;
    expect(isSoftCopper(made)).toBe(false);
    expect(made.properties.softCopper).toBeUndefined();
    expect(made.properties.fieldBendConstructionChosen).toBe(true);
    expect((made.properties.segmentMaterials as string[]).every((material) => material === 'hard')).toBe(true);
    expect(slopedLegs(made)).toBe(0);
    expect(plumbSteps(made)).toBeGreaterThan(0);
  }, 300_000);

  it('switched off: every line hard, level changes plumb steps, as before', async () => {
    const settings = resolvePipeRoutingSettings({ softCopperBranches: false });
    setActivePipeRoutingSettings(settings);
    const scene = [outdoor(), cassette('c1', 2000, 2000), cassette('c2', 7000, 2000)];
    const result = await planAutoRouteNetwork(scene, { settings, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const pipes = pipesOf(result.elementsToAdd);
    expect(pipes.every((pipe) => pipe.properties.softCopper === undefined && pipe.properties.fieldBendConstruction !== 'formed-tube')).toBe(true);
    expect(pipes.every((pipe) => slopedLegs(pipe) === 0)).toBe(true);
  }, 180_000);
});
