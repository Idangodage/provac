// A flexible runout bends once, at most a right angle, into its spigot: one swinging round 180° (the user's 11 Nov
// re-route, the ends of a 350×200 branch) loops round its terminal.
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import type { TerminalCtx } from './ductAutoContext';
import { flexOk } from './ductAutoContext';
import { buildDuctRunDraftElement } from './ductDraft';
import { planDuctRunSpec } from './ductFabricationPlanner';
import { flexCurve, RUNOUT_MAX_TURN_DEG, runoutPlanTurnDeg } from './ductFlex';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { terminalEnvelope, terminalSpigotPort, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec, roundLeg } from './ductTypes';

const at = (x: number, y: number, z = 2600) => ({ x, y, z });
const east = { x: 1, y: 0, z: 0 };

describe('how far a runout turns in plan', () => {
  it('straight on: none; into a spigot beside it: a right angle', () => {
    expect(runoutPlanTurnDeg(flexCurve(at(0, 0), east, at(900, 0), east).points)).toBeLessThan(5);
    // Into a spigot facing north (the runout arrives heading south), 600 mm on and 600 mm south.
    const side = runoutPlanTurnDeg(flexCurve(at(0, 0), east, at(700, 600), { x: 0, y: 1, z: 0 }).points);
    expect(side).toBeGreaterThan(80);
    expect(side).toBeLessThanOrEqual(RUNOUT_MAX_TURN_DEG);
  });

  it('an S-bend to a spigot offset sideways but facing the duct stays small', () => {
    expect(runoutPlanTurnDeg(flexCurve(at(0, 0), east, at(1200, 300), east).points)).toBeLessThan(60);
  });

  it('a spigot behind the duct\'s end, facing the way the duct runs: the runout swings round 180°', () => {
    // The duct ends heading east; the spigot is back west and a little south, facing east (the runout must arrive
    // heading west): the shape at the ends of the user's branch.
    const turn = runoutPlanTurnDeg(flexCurve(at(0, 0), east, at(-250, 500), { x: -1, y: 0, z: 0 }).points);
    expect(turn).toBeGreaterThan(150);
  });

  it('a drop into a top collar ahead of the duct does not count; one behind it does', () => {
    const down = { x: 0, y: 0, z: -1 };
    expect(runoutPlanTurnDeg(flexCurve(at(0, 0, 2700), east, at(500, 0, 2350), down).points)).toBeLessThan(10);
    expect(runoutPlanTurnDeg(flexCurve(at(0, 0, 2700), east, at(-400, 150, 2350), down).points)).toBeGreaterThan(RUNOUT_MAX_TURN_DEG);
  });

  it('a runout that loops is not accepted, however gentle its bends', () => {
    // A Ø150 runout swinging round 180° over 800 mm: its bends over one diameter, its length within the limit.
    const terminal = { neck: 150 } as TerminalCtx;
    const loop = flexCurve(at(0, 0), east, at(0, 800), { x: -1, y: 0, z: 0 });
    expect(loop.minBendRadiusMm).toBeGreaterThan(152);
    expect(loop.lengthMm).toBeLessThan(DEFAULT_DUCT_SETTINGS.flexMaxLengthMm);
    expect(flexOk({ radiusMm: loop.minBendRadiusMm, lengthMm: loop.lengthMm, points: loop.points }, terminal, DEFAULT_DUCT_SETTINGS)).toBe(false);
    const side = flexCurve(at(0, 0), east, at(700, 600), { x: 0, y: 1, z: 0 });
    expect(flexOk({ radiusMm: side.minBendRadiusMm, lengthMm: side.lengthMm, points: side.points }, terminal, DEFAULT_DUCT_SETTINGS)).toBe(true);
  });
});

describe('the planner on a drawn run', () => {
  const unit: HvacElement = {
    id: 'u', type: 'ducted-ac', position: { x: -542, y: -348.5 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400,
    mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
  } as HvacElement;
  const port = resolveUnitAirPorts(unit).find((candidate) => candidate.kind === 'supply')!;
  const lip = port.lip;
  // A diffuser 3 m ahead on the collar's axis, its spigot on the far (north) face as dropped.
  const spec = typicalTerminalSpec('square-4way', 200);
  const box = terminalEnvelope(spec);
  const diffuser = {
    id: 'sd', type: 'diffuser', position: { x: lip.x - box.widthMm / 2, y: lip.y - 3000 - box.depthMm / 2 }, rotation: 0,
    width: box.widthMm, depth: box.depthMm, height: box.heightMm, elevation: 2400, mountType: 'ceiling', label: 'SD-1',
    supplyZoneRatio: 0.5, properties: { terminal: spec },
  } as HvacElement;
  const spigot = terminalSpigotPort(diffuser)!;
  const plan = (points: Array<{ x: number; y: number }>) => {
    const run = buildDuctRunDraftElement({
      port, points: points.map((point) => ({ ...point, z: 2470 })), legSizes: points.map(() => roundLeg(200)),
      end: { kind: 'terminal', terminalId: 'sd', portId: spigot.portId, flex: true },
    }, 'run');
    return planDuctRunSpec('run', readDuctRunSpec(run)!, { settings: DEFAULT_DUCT_SETTINGS, scene: [unit, diffuser, run] });
  };

  it('a runout swung round from beside the box into its far face: "Runout loops round its terminal"', () => {
    // Out, aside, on past the box's far face, then the runout back round into it.
    const looped = plan([{ x: lip.x, y: lip.y - 600 }, { x: lip.x + 700, y: lip.y - 600 }, { x: lip.x + 700, y: spigot.lip.y - 200 }, { x: spigot.lip.x, y: spigot.lip.y }]);
    const issue = looped.issues.find((entry) => entry.code === 'DU_FLEX_TURN');
    expect(issue?.severity).toBe('warning');
    expect(issue?.message).toMatch(/^The flexible runout turns \d+° to reach its terminal: it loops round it/);
  });

  it('a runout bending once into the far face from beside it: no such check', () => {
    // On past the far face, across in front of it, the runout bending down into it.
    const straight = plan([{ x: lip.x, y: lip.y - 600 }, { x: lip.x + 700, y: lip.y - 600 }, { x: lip.x + 700, y: spigot.lip.y - 900 }, { x: lip.x + 500, y: spigot.lip.y - 900 }, { x: spigot.lip.x, y: spigot.lip.y }]);
    expect(straight.issues.filter((entry) => entry.code === 'DU_FLEX_TURN')).toEqual([]);
  });
});
