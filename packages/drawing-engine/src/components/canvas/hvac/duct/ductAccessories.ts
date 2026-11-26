/**
 * What the ducts of a unit carry and may want besides sheet metal, each with its reason and its cost, for the review's
 * card (the figures are the design's own prices; the rates are placeholders until the supplier's are entered):
 *  - the insulation its ducts carry, by service, or, where they are bare (the default construction of new runs), what
 *    insulating them would take: a cool supply duct sweats in a ceiling void;
 *  - the access doors beside its fire dampers, drawn (fireDamperDoorPlacement.ts) or left to set by hand;
 *  - a silencer where one may be needed, advised with its cost and its pressure and never placed: no unit carries sound
 *    data, so none can be sized. Where the rooms it serves are quiet (QUIET_RC), or an open-plan office or a corridor
 *    served by a large unit (a packaged unit or an air handler: their fans are the louder; practice), in the main
 *    before its first branch, where one fits.
 * Pure: reads the design, changes nothing.
 */
import type { HvacElement, Point2D } from '../../../../types';

import { isPackagedUnit } from './airSystemUnits';
import { designRoomType, type DesignCriteria } from './ductDesignCriteria';
import { attenuatorCost } from './ductEconomics';
import { planDuctRunSpec, type DuctFabricationPlan } from './ductFabricationPlanner';
import { ductLegs } from './ductGeometry';
import { insulationTakeoff } from './ductInsulation';
import { ductBranchesOf } from './ductNetwork';
import { FITTING_LOSS_COEFFICIENTS } from './ductPressure';
import type { DuctDesignSettings } from './ductSettings';
import { velocityMs, velocityPressurePa } from './ductSizing';
import { isRoundLeg, nextInlineId, readDuctRunSpec, type DuctLeg, type DuctService } from './ductTypes';
import { doorsBesideDampers } from './fireDamperDoors';
import { insulationThicknessFor } from './insulationDesign';

export interface InsulationLine {
  service: DuctService;
  /** Its ducts carry it; else they are bare, and this is what insulating them would take (not in the unit's cost). */
  carried: boolean;
  thicknessMm: number;
  /** With its waste. */
  areaM2: number;
  cost: number;
}

export interface AccessDoorLine {
  /** Doors drawn beside their dampers, and dampers whose door is to be set by hand. */
  drawn: number;
  byHand: number;
  cost: number;
}

export interface SilencerAdvice {
  service: DuctService;
  /** The quietest of the rooms it serves, and that room's target (ASHRAE HVAC Applications ch. 49, Table 1). */
  room: string;
  rc: number;
  /** The one that fits the main before its first branch (null: none does). */
  fits: {
    runId: string;
    lengthMm: number;
    section: DuctLeg;
    /** Its start, along the main from the unit's collar (mm), and its middle on the plan. */
    fromCollarMm: number;
    point: Point2D;
    pressurePa: number;
    cost: number;
  } | null;
}

export interface DuctUnitAccessories {
  insulation: InsulationLine[];
  doors: AccessDoorLine | null;
  silencers: SilencerAdvice[];
}

/** A room this quiet wants its unit's noise looked at, whatever the unit (RC: private offices, meeting and class rooms, hotel and patient rooms, wards). */
export const QUIET_RC = 35;
/** The same for a large unit (an open-plan office, a corridor). */
export const QUIET_RC_LARGE_UNIT = 40;
/** The lengths tried, the usual one first (mm). */
export const SILENCER_LENGTHS_MM = [900, 600] as const;
/** Clear of the pieces either side of it (mm). */
const CLEAR_MM = 20;
/** Straights looked at before giving up. */
const STRETCHES_TRIED = 4;

/** A service as designed: its runs (as they are proposed) and their plans. */
export interface DesignedService {
  service: DuctService;
  runs: readonly HvacElement[];
  plans: readonly DuctFabricationPlan[];
}

/** The quiet room a unit's noise matters in, where there is one. */
export function quietRoom(criteria: DesignCriteria | null, unit: Pick<HvacElement, 'type'>): { room: string; rc: number } | null {
  if (!criteria) return null;
  const { label, rc } = designRoomType(criteria.room);
  const large = isPackagedUnit(unit) || unit.type === 'air-handler';
  return rc <= (large ? QUIET_RC_LARGE_UNIT : QUIET_RC) ? { room: label, rc } : null;
}

/** Where each of a run's legs starts along it (mm), and its end. */
const legStarts = (plan: DuctFabricationPlan) => ductLegs(plan.spec).reduce<number[]>((list, leg) => [...list, list[list.length - 1]! + leg.lengthMm], [0]);

/** The plain straights of a main before its first branch, along the run (mm): level, and clear of the walls. */
function straightsBeforeBranches(plan: DuctFabricationPlan, scene: readonly HvacElement[]): Array<{ legIndex: number; from: number; to: number }> {
  const starts = legStarts(plan);
  const taps = ductBranchesOf(plan.elementId, scene).flatMap((branch) => (branch.start.kind === 'tap' ? [starts[branch.start.legIndex]! + branch.start.stationMm] : []));
  const split = plan.pieces.find((piece) => piece.kind === 'split' || piece.kind === 'plenum' || piece.kind === 'flex');
  const end = Math.min(...taps, split ? split.stationStartMm : Infinity);
  const out: Array<{ legIndex: number; from: number; to: number }> = [];
  for (const piece of plan.pieces) {
    if (piece.kind !== 'straight' || piece.vertical || piece.stationStartMm >= end) continue;
    const to = Math.min(piece.stationEndMm, end);
    const last = out[out.length - 1];
    if (last && last.legIndex === piece.legIndex && Math.abs(piece.stationStartMm - last.to) < 0.5) last.to = to;
    else out.push({ legIndex: piece.legIndex, from: piece.stationStartMm, to });
  }
  // (Cut at the walls it passes through: the planner refuses an accessory there.)
  return out.flatMap((stretch) => plan.penetrations.reduce<typeof out>((parts, wall) => parts.flatMap((part) => (wall.toStationMm <= part.from || wall.fromStationMm >= part.to
    ? [part] : [{ ...part, to: wall.fromStationMm }, { ...part, from: wall.toStationMm }].filter((side) => side.to > side.from))), [stretch]));
}

/** The silencer that fits a main before its first branch, the usual length first (null: none does). */
function silencerFit(plan: DuctFabricationPlan, scene: readonly HvacElement[], airflowM3h: number, settings: DuctDesignSettings): SilencerAdvice['fits'] {
  const { spec } = plan;
  const starts = legStarts(plan);
  const clashes = (issues: DuctFabricationPlan['issues']) => issues.filter((issue) => issue.code === 'DU_INLINE_CLASH').length;
  const stretches = straightsBeforeBranches(plan, scene);
  for (const lengthMm of SILENCER_LENGTHS_MM) {
    for (const stretch of stretches.filter((part) => part.to - part.from >= lengthMm + 2 * CLEAR_MM).slice(0, STRETCHES_TRIED)) {
      const { legIndex } = stretch;
      const middle = Math.round(stretch.from + CLEAR_MM + lengthMm / 2);
      const stationMm = middle - starts[legIndex]!;
      const inline = [...(spec.inline ?? []), { id: nextInlineId(spec.inline), kind: 'attenuator' as const, legIndex, stationMm, lengthMm }];
      if (clashes(planDuctRunSpec(plan.elementId, { ...spec, inline }, { settings, scene }).issues) > clashes(plan.issues)) continue;
      const section = spec.legs[legIndex]!;
      const a = spec.path[legIndex]!;
      const b = spec.path[legIndex + 1]!;
      const share = stationMm / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
      const coefficient = isRoundLeg(section) ? FITTING_LOSS_COEFFICIENTS.attenuatorPodded : FITTING_LOSS_COEFFICIENTS.attenuatorSplitter;
      return {
        runId: plan.elementId, lengthMm, section, fromCollarMm: middle - lengthMm / 2, point: { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share },
        pressurePa: coefficient * velocityPressurePa(velocityMs(section, airflowM3h)), cost: attenuatorCost(section, lengthMm, settings),
      };
    }
  }
  return null;
}

/** The insulation of a service's ducts: what they carry, and what the bare ones would take. */
export function insulationLines(service: DuctService, plans: readonly DuctFabricationPlan[], settings: DuctDesignSettings): InsulationLine[] {
  const lines: InsulationLine[] = [];
  const line = (carried: boolean, thicknessMm: number, areaM2: number) => {
    if (areaM2 > 0) lines.push({ service, carried, thicknessMm, areaM2, cost: areaM2 * settings.econInsulationPerM2 + (carried ? cladding : 0) });
  };
  // (Outdoors, its cladding on the cost.)
  const cladding = plans.reduce((sum, plan) => sum + (plan.insulation?.outdoor?.claddingM2 ?? 0), 0) * settings.econCladdingPerM2;
  line(true, Math.max(0, ...plans.map((plan) => plan.insulationMm)), plans.reduce((sum, plan) => sum + (plan.insulation?.areaWithWasteM2 ?? 0), 0));
  const wouldBe = insulationThicknessFor(service, settings);
  line(false, wouldBe, plans.reduce((sum, plan) => sum + (plan.insulation ? 0 : insulationTakeoff(plan, wouldBe, settings).areaWithWasteM2), 0));
  return lines;
}

/** What a designed unit's ducts carry and may want (see above); `scene`: the drawing with its runs in it. */
export function ductUnitAccessories(unit: HvacElement, services: readonly DesignedService[], options: {
  criteria: DesignCriteria | null; airflowM3h: number; scene: readonly HvacElement[]; settings: DuctDesignSettings;
}): DuctUnitAccessories {
  const { settings, scene } = options;
  const insulation: InsulationLine[] = [];
  let drawn = 0;
  let byHand = 0;
  for (const { service, plans } of services) {
    insulation.push(...insulationLines(service, plans, settings));
    for (const plan of plans) {
      const dampers = plan.penetrations.filter((penetration) => penetration.fireDamper && penetration.damperMark).length;
      const doors = doorsBesideDampers(plan).size;
      drawn += doors;
      byHand += dampers - doors;
    }
  }
  const quiet = quietRoom(options.criteria, unit);
  const silencers = quiet ? services.flatMap(({ service, runs, plans }) => {
    const main = runs.find((run) => readDuctRunSpec(run)?.start.kind === 'unit-port');
    const plan = main ? plans.find((candidate) => candidate.elementId === main.id) : undefined;
    return plan ? [{ service, ...quiet, fits: silencerFit(plan, scene, options.airflowM3h, settings) }] : [];
  }) : [];
  return { insulation, silencers, doors: drawn + byHand ? { drawn, byHand, cost: (drawn + byHand) * settings.econAccessDoorEach } : null };
}
