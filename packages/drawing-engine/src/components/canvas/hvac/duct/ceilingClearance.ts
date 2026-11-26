/**
 * Whether a unit's ducts and terminals fit the ceiling void, in the void's own numbers: what it gives, what they need
 * and the level the soffit needs (ductAutoLayout says so before it searches; the review's card and Put it right read
 * them):
 *  - The ducts: the shallowest main within the trunk velocity limit (rectangular: the flattest the 4 : 1 aspect limit
 *    allows, the shallow profile a design takes in a tight void; round: the smallest round size), the room under it
 *    for the runouts to bend down to their spigots, and the gap under the soffit (the hangers', Route defaults; or the
 *    insulation and its air: ductClearance.ts), all over the ducts' floor (a rooftop unit's or air handler's
 *    terminals' spigots and the gap over them; a ducted unit's collar's bottom).
 *  - The terminals: each plenum box's top and the room over it for its hangers (building/unitFit.ts's rule, as the
 *    Building panel's "Units fit" says it).
 * The level the soffit needs is the higher of the two, to the next 50 mm. Pure.
 */
import { UNIT_TOP_CLEARANCE_MM } from '../../../../building/unitFit';
import type { HvacElement } from '../../../../types';

import { soffitGapMm } from './ductClearance';
import { ductVoidGaps, type DuctDesignSettings } from './ductSettings';
import { ductRectStepMm } from './ductSizeCatalog';
import { readDuctTerminalSpec } from './ductTerminals';
import type { DuctLeg, DuctService } from './ductTypes';
import { terminalBoxOf } from './ductVolumes';
import { shallowestRectTrunk, smallestRoundTrunk } from './optimizer/sizingModel';

/**
 * The room a void keeps over the main's depth for the runouts to bend down to their spigots, as a share of the largest
 * terminal neck (practice, from the user's open space of 19 November: a 300 mm main and 150 mm more laid every Ø250
 * runout within one diameter's bend; the main's 300 mm alone left them bent too tight).
 */
export const RUNOUT_ROOM_SHARE = 0.6;
/** The levels a void needs are said to the next this many mm (the steps a slab or a ceiling is set in). */
export const VOID_LEVEL_STEP_MM = 50;
/** How far over the soffit a box may reach and still count as fitting (building/unitFit.ts's tolerance, mm). */
const BOX_TOLERANCE_MM = 5;

export interface VoidNeedInput {
  service: DuctService;
  settings: DuctDesignSettings;
  /** Round mains are round sizes; every other system's main is rectangular. */
  round: boolean;
  airflowM3h: number;
  /** The structure's underside the ducts hang from (mm above the floor). */
  soffitMm: number;
  /** The ducts' floor in the void (mm above the floor). */
  floorMm: number;
  /** On each face of the duct (mm; none on bare galvanised). */
  insulationMm: number;
  /** The service's terminals: their necks set the runouts' bend room, their boxes must fit under the soffit. */
  terminals: readonly HvacElement[];
}

export interface VoidNeed {
  /** The duct height the void gives between the floor and the soffit, less the gap under it (mm; ≤ 0: none). */
  heightMm: number;
  /** The main the void must hold (null: none carries the air within the trunk velocity, whatever the void). */
  main: DuctLeg | null;
  /** The level the main and its runouts need (null: no main would do). */
  ductSoffitMm: number | null;
  /** The level the terminals' boxes need (null: none has a box). */
  boxSoffitMm: number | null;
  /** The higher of the two (null: no main would do). */
  neededSoffitMm: number | null;
  /** What sets that level. */
  binding: 'main' | 'terminals';
  /** The terminals whose boxes do not fit under the soffit now (element ids). */
  terminalIds: string[];
}

/** To the next level step up. */
export const upToLevelStep = (valueMm: number) => Math.ceil(valueMm / VOID_LEVEL_STEP_MM - 1e-9) * VOID_LEVEL_STEP_MM;

/** What the void gives the service's ducts and terminals, and the level its soffit needs (see above). */
export function voidNeed(input: VoidNeedInput): VoidNeed {
  const { settings, insulationMm } = input;
  const gap = soffitGapMm(ductVoidGaps(settings).hangerMm, insulationMm);
  const heightMm = Math.round(input.soffitMm - input.floorMm - gap);
  const main = input.round ? smallestRoundTrunk(settings, input.service, input.airflowM3h) : shallowestRectTrunk(settings, input.service, input.airflowM3h);
  const step = ductRectStepMm(settings);
  const neck = Math.max(0, ...input.terminals.map((terminal) => readDuctTerminalSpec(terminal)?.neckDiameterMm ?? 0));
  const room = main ? main.heightMm + Math.ceil((RUNOUT_ROOM_SHARE * neck) / step - 1e-9) * step : null;
  const ductSoffitMm = room === null ? null : upToLevelStep(input.floorMm + room + gap);
  const boxes = input.terminals.flatMap((terminal) => {
    const box = terminalBoxOf(terminal);
    return box ? [{ id: terminal.id, topMm: box.bounds.maxZ }] : [];
  });
  const boxSoffitMm = boxes.length ? upToLevelStep(Math.max(...boxes.map((box) => box.topMm)) + UNIT_TOP_CLEARANCE_MM) : null;
  const terminalIds = boxes.filter((box) => box.topMm + UNIT_TOP_CLEARANCE_MM > input.soffitMm + BOX_TOLERANCE_MM).map((box) => box.id);
  const neededSoffitMm = ductSoffitMm === null ? null : Math.max(ductSoffitMm, boxSoffitMm ?? Number.NEGATIVE_INFINITY);
  const binding = ductSoffitMm !== null && boxSoffitMm !== null && boxSoffitMm > ductSoffitMm ? 'terminals' : 'main';
  return { heightMm, main, ductSoffitMm, boxSoffitMm, neededSoffitMm, binding, terminalIds };
}
