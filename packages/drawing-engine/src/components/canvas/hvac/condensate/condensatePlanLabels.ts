/**
 * The drain overlay's labels as requests for the plan's one label placer (planLabelLayout.ts): an Auto route
 * preview's pump and turn tags first (short: "FDU224KXZE1 · pump +420 mm"), then each drain's fall tag on the longest
 * straight it fits on, its words that straight's fall, then the gullies' tags, then invert levels. Pure.
 */
import type { HvacElement, Point2D } from '../../../../types';
import {
  compactUnitName,
  estimatePlanTagTextPx,
  placesAlong,
  placesAround,
  type PlanLabelPlace,
  type PlanLabelRequest,
} from '../labels/planLabelLayout';
import type { UnitTurn } from '../unitOrientation';

import type { CondensatePlanPresentation, CondensatePlanRun } from './condensatePlanPresentation';
import { formatFallRatio } from './condensateSettings';

/** A fall tag goes on a straight at least this long on screen (px). */
export const FALL_TAG_MIN_SCREEN_PX = 90;

export const LABEL_PRIORITY = { previewUnit: 50, turn: 45, fallSelected: 35, fall: 30, gully: 20, level: 10 } as const;

/** A straight's fall tag: "CD 32 · 1:81 →", the arrow downstream as the upright text reads. */
export function runFallText(nominalSize: string, run: CondensatePlanRun): string {
  const angle = (Math.atan2(run.b.y - run.a.y, run.b.x - run.a.x) * 180) / Math.PI;
  const flipped = angle > 90 || angle < -90;
  return `CD ${nominalSize} · ${formatFallRatio(Math.max(0, run.slopePercent))} ${flipped ? '←' : '→'}`;
}

/** A drain's fall-tag places: along its longest straights that are long enough on screen to carry the words. */
export function fallTagPlaces(view: CondensatePlanPresentation, k: number): PlanLabelPlace[] {
  return [...view.runs]
    .sort((left, right) => right.lengthMm - left.lengthMm)
    .filter((run) => run.lengthMm * k > FALL_TAG_MIN_SCREEN_PX)
    .slice(0, 4)
    .flatMap((run) => {
      const text = runFallText(view.spec.nominalSize, run);
      if ((estimatePlanTagTextPx(text) + 24) / Math.max(k, 1e-6) > run.lengthMm) return [];
      return placesAlong(run.a, run.b).map((place) => ({ ...place, text }));
    });
}

export interface PreviewUnitTag {
  unitId: string;
  label: string;
  status: 'gravity' | 'pumped' | 'infeasible' | 'skipped' | string;
  liftMm?: number;
  shortfallMm?: number | null;
  start: Point2D;
}

/** A preview unit's tag words, or null for the usual case (a gravity drain: the colours show it). */
export function previewUnitTagText(unit: PreviewUnitTag): string | null {
  const name = compactUnitName(unit.label);
  if (unit.status === 'gravity') return null;
  if (unit.status === 'pumped') return `${name} · pump +${Math.round(unit.liftMm ?? 0)} mm`;
  if (unit.status === 'infeasible') return `${name} · short ${unit.shortfallMm ?? '?'} mm`;
  return `${name} · skipped`;
}

/** "FDT28KXZE1 · turned 180°" (what it saves is in the review). */
export function turnTagText(turn: Pick<UnitTurn, 'label' | 'angleDeg'>): string {
  const how = turn.angleDeg === 90 ? '90° right' : turn.angleDeg === 270 ? '90° left' : `${turn.angleDeg}°`;
  return `${compactUnitName(turn.label)} · turned ${how}`;
}

export interface CondensateLabelInputs {
  k: number;
  showDetail: boolean;
  showFallTags: boolean;
  showLevelTags: boolean;
  /** Committed drains as drawn (not hidden by an edit or a preview), each with whether it is selected. */
  committed: ReadonlyArray<{ view: CondensatePlanPresentation; selected: boolean }>;
  editViews: readonly CondensatePlanPresentation[];
  previewViews: readonly CondensatePlanPresentation[];
  gullies: ReadonlyArray<{ id: string; text: string; point: Point2D; clearancePx: number }>;
  previewUnits: readonly PreviewUnitTag[];
  turns: ReadonlyArray<{ unitId: string; text: string; centre: Point2D; halfWidthMm: number; halfDepthMm: number }>;
}

export function condensateLabelRequests(input: CondensateLabelInputs): PlanLabelRequest[] {
  const { k } = input;
  const s = 1 / Math.max(k, 1e-6);
  const requests: PlanLabelRequest[] = [];
  for (const unit of input.previewUnits) {
    const text = previewUnitTagText(unit);
    if (text) requests.push({ id: `unit:${unit.unitId}`, text, priority: LABEL_PRIORITY.previewUnit, places: placesAround(unit.start, k, 22, 70) });
  }
  for (const turn of input.turns) {
    const above = { x: turn.centre.x, y: turn.centre.y - turn.halfDepthMm - 14 * s };
    const below = { x: turn.centre.x, y: turn.centre.y + turn.halfDepthMm + 14 * s };
    const right = { x: turn.centre.x + turn.halfWidthMm + (estimatePlanTagTextPx(turn.text) / 2 + 14) * s, y: turn.centre.y };
    const left = { x: turn.centre.x - turn.halfWidthMm - (estimatePlanTagTextPx(turn.text) / 2 + 14) * s, y: turn.centre.y };
    requests.push({ id: `turn:${turn.unitId}`, text: turn.text, priority: LABEL_PRIORITY.turn,
      places: [above, below, right, left].map((point) => ({ point, angleDeg: 0 })) });
  }
  if (input.showFallTags) {
    const fall = (prefix: string, view: CondensatePlanPresentation, priority: number) => {
      const places = fallTagPlaces(view, k);
      if (places.length) requests.push({ id: `${prefix}:${view.id}`, text: places[0]!.text!, priority, places });
    };
    for (const view of input.previewViews) fall('pfall', view, LABEL_PRIORITY.fall);
    for (const view of input.editViews) fall('efall', view, LABEL_PRIORITY.fallSelected);
    for (const { view, selected } of input.committed) fall('fall', view, selected ? LABEL_PRIORITY.fallSelected : LABEL_PRIORITY.fall);
  }
  if (input.showDetail) {
    for (const gully of input.gullies) {
      const reach = gully.clearancePx + 14;
      requests.push({ id: `gully:${gully.id}`, text: gully.text, priority: LABEL_PRIORITY.gully,
        places: [
          { point: { x: gully.point.x, y: gully.point.y + reach * s }, angleDeg: 0 },
          { point: { x: gully.point.x, y: gully.point.y - reach * s }, angleDeg: 0 },
          ...placesAround(gully.point, k, reach, reach + estimatePlanTagTextPx(gully.text) / 2).slice(2),
        ] });
    }
  }
  if (input.showLevelTags) {
    for (const { view, selected } of input.committed) {
      if (!selected && k <= 0.22) continue;
      view.levelTags.forEach((tag, index) => {
        requests.push({ id: `level:${view.id}:${index}`, text: tag.text, priority: LABEL_PRIORITY.level,
          places: placesAround(tag.point, k, 16, 12 + estimatePlanTagTextPx(tag.text) / 2) });
      });
    }
  }
  return requests;
}

/** Units and terminals as outlines a drain label keeps off (not the runs: a tag may sit on its own drain). */
export function equipmentFootprints(elements: readonly HvacElement[]): Point2D[][] {
  const out: Point2D[][] = [];
  for (const element of elements) {
    if (!(element.width > 0 && element.depth > 0)) continue;
    if (/pipe|duct|kit/.test(element.type)) continue;
    const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
    const angle = ((element.rotation ?? 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    out.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const x = (sx! * element.width) / 2;
      const y = (sy! * element.depth) / 2;
      return { x: centre.x + x * cos - y * sin, y: centre.y + x * sin + y * cos };
    }));
  }
  return out;
}
