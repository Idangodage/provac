/**
 * The plan's own colour for each part of the 3D model, so the 2D -> 3D handover shows one picture: while the plan
 * sheet fades the 3D model wears these (planToneMorph.ts), and it eases into its own materials as it rises. Read
 * from the tables the plan paints with (hvacServiceColors.ts, hvacPlanPalette.ts, the ducted unit's figure), never
 * restated here.
 *
 * - A duct (and every part on it) is tinted as the plan fills it: its service's light fill over the paper.
 * - A refrigerant line's insulation takes the plan's insulation colour, its copper the plan's core colour.
 * - A drain takes the plan's drain colour.
 * - A unit or an air terminal takes its plan symbol's fill: the ducted unit's dark body, the others' light tint.
 *   A cassette is built in its plan colours already, and needs none.
 * - Room floors, the page, slabs, roofs and ceilings are not drawn on the plan: unseen until the model rises.
 * - Walls carry their plan colours on their caps already and are left alone.
 */
import type * as THREE from 'three';

import type { HvacElement } from '../../../types';
import { isCondensatePipe } from '../hvac/condensate/condensateTypes';
import { readDuctTerminalSpec } from '../hvac/duct/ductTerminals';
import { isDuctElement, readDuctRunSpec } from '../hvac/duct/ductTypes';
import { DUCTED_INDOOR_UNIT_COLOR_PALETTE } from '../hvac/ductedIndoorUnitModel';
import { hvacPlanPalette } from '../hvac/hvacPlanPalette';
import { HVAC_SERVICE_COLORS } from '../hvac/hvacServiceColors';
import { isRefrigerantBranchKitElement } from '../hvac/refrigerantBranchKitModel';
import { isRefrigerantPipeElementType } from '../hvac/refrigerantPipePairModel';

/** How a part of the 3D model looks while the board turns from the plan to the model and back. */
export type PlanTone =
  /** The plan paints the part this colour: it shows it until the model rises. */
  | { kind: 'paint'; color: string }
  /** The plan tints the part lightly over the paper (a translucent fill): it comes up out of the paper's white to that tint as the sheet fades. */
  | { kind: 'tint'; color: string }
  /** Not drawn on the plan: unseen until the model rises. */
  | { kind: 'absent' };

/** What a part resolves to: a tone, none (it keeps its own colour, only drawn flat), or left out of the handover entirely. */
export type PlanToneResolution = PlanTone | null | 'leave';

/** The error tint the plan fills a duct that cannot be made with (ductOverlayMarkup.ts). */
const DUCT_ERROR = { stroke: '#dc2626', fill: 'rgba(220,38,38,0.10)' };

interface Rgba { r: number; g: number; b: number; a: number }

function parseCssColor(css: string): Rgba | null {
  const value = css.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
  if (hex) {
    const digits = hex[1]!.length === 3 ? hex[1]!.split('').map((digit) => digit + digit).join('') : hex[1]!;
    return { r: parseInt(digits.slice(0, 2), 16), g: parseInt(digits.slice(2, 4), 16), b: parseInt(digits.slice(4, 6), 16), a: 1 };
  }
  const functional = /^rgba?\(([^)]+)\)$/.exec(value);
  if (!functional) return null;
  const parts = functional[1]!.split(',').map((part) => Number.parseFloat(part));
  if (parts.length < 3 || parts.slice(0, 3).some((part) => !Number.isFinite(part))) return null;
  return { r: parts[0]!, g: parts[1]!, b: parts[2]!, a: Number.isFinite(parts[3]) ? parts[3]! : 1 };
}

function toHex(color: { r: number; g: number; b: number }): string {
  const hex = (value: number) => Math.min(255, Math.max(0, Math.round(value))).toString(16).padStart(2, '0');
  return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`;
}

/** A CSS colour as the plan shows it on its white paper: a translucent fill blended over white, as `#rrggbb`. */
export function overPaper(css: string): string {
  const color = parseCssColor(css);
  if (!color) return '#ffffff';
  const channel = (value: number) => value * color.a + 255 * (1 - color.a);
  return toHex({ r: channel(color.r), g: channel(color.g), b: channel(color.b) });
}

/**
 * How a plan symbol reads as a whole once its line work has faded: its body colour with a share of its edge or core
 * line mixed in (both over the paper). A duct's outline is about a fifth of its drawn width, a refrigerant line's
 * copper a third of its insulated band, so the 3D part keeps the plan's colour rather than its palest fill.
 */
export function planMean(bodyCss: string, lineCss: string, lineShare: number): string {
  const body = parseCssColor(overPaper(bodyCss))!;
  const line = parseCssColor(overPaper(lineCss))!;
  const t = Math.min(Math.max(lineShare, 0), 1);
  return toHex({ r: body.r + (line.r - body.r) * t, g: body.g + (line.g - body.g) * t, b: body.b + (line.b - body.b) * t });
}

/** The share of a symbol's drawn width its outline takes (ducts, terminals, unit outlines). */
const OUTLINE_SHARE = 0.2;
/** The share of a refrigerant line's drawn band its copper core takes. */
const CORE_SHARE = 0.35;

function lineKindOf(part: THREE.Object3D): 'gas' | 'liquid' | null {
  const tagged = part.userData.pipeLineKind;
  if (tagged === 'gas' || tagged === 'liquid') return tagged;
  const named = /refrigerant-(gas|liquid)/.exec(part.name);
  return named ? (named[1] as 'gas' | 'liquid') : null;
}

/** Copper shows on the plan in its line's core colour; everything round it (insulation, covers) in its insulation colour. */
function isCopperPart(part: THREE.Object3D): boolean {
  const role = part.userData.pipeSurfaceRole;
  if (role === 'core' || role === 'fitting') return true;
  if (role === 'insulation' || role === 'fitting-insulation') return false;
  return /exposed-core|copper|fitting/.test(part.name) && !/insulation|cover/.test(part.name);
}

/** The part of an element's 3D group: its plan colour (or none). `group` is the element's own group. */
export function planToneForElementPart(element: HvacElement, part: THREE.Object3D, group: THREE.Object3D): PlanTone | null {
  if (isDuctElement(element)) {
    // Open ends are marked amber in both views.
    if (part.name === 'duct-open-ends') return null;
    const service = readDuctRunSpec(element)?.service === 'return' ? 'return' : 'supply';
    const colors = group.userData.ductPlanStatus === 'error' ? DUCT_ERROR : HVAC_SERVICE_COLORS[service];
    return { kind: 'tint', color: planMean(colors.fill, colors.stroke, OUTLINE_SHARE) };
  }
  if (isRefrigerantPipeElementType(element.type) || isRefrigerantBranchKitElement(element)) {
    const kind = lineKindOf(part);
    if (!kind) return null;
    const colors = HVAC_SERVICE_COLORS[kind];
    return { kind: 'paint', color: isCopperPart(part) ? colors.core : planMean(colors.insulation, colors.core, CORE_SHARE) };
  }
  if (isCondensatePipe(element)) {
    const colors = HVAC_SERVICE_COLORS.drain;
    return { kind: 'paint', color: planMean(colors.insulation, colors.edge, OUTLINE_SHARE) };
  }
  switch (element.type) {
    case 'ceiling-cassette-ac':
      return null;
    case 'ducted-ac':
      // The plan draws its body in sections, return (darkest) to discharge (lightest): the fan section between reads as the whole.
      return { kind: 'paint', color: DUCTED_INDOOR_UNIT_COLOR_PALETTE.fanSection };
    case 'diffuser':
    case 'return-grille': {
      const service = readDuctTerminalSpec(element)?.service ?? (element.type === 'return-grille' ? 'return' : 'supply');
      const colors = HVAC_SERVICE_COLORS[service === 'return' ? 'return' : 'supply'];
      return { kind: 'tint', color: planMean(colors.fill, colors.stroke, OUTLINE_SHARE) };
    }
    default: {
      const palette = hvacPlanPalette(element, true);
      return { kind: 'tint', color: planMean(palette.fill, palette.stroke, OUTLINE_SHARE) };
    }
  }
}

/** The names of the scene's own groups the tone of a part depends on (HybridProjectionLayer). */
const ABSENT_GROUPS = new Set(['hybrid-building-cover', 'hybrid-building-ceilings', 'hybrid-ground-surfaces']);
const LEFT_GROUPS = new Set(['hybrid-architecture']);
const OWN_COLOUR_GROUPS = new Set(['hybrid-pipe-stands']);

/**
 * A resolver for the parts of the 3D scene: walks from a part up to the group that decides its tone. `elementById`
 * looks an element up by id at the time of the call (the drawing as the 3D view has it).
 */
export function createPlanToneResolver(elementById: (id: string) => HvacElement | undefined): (part: THREE.Object3D) => PlanToneResolution {
  // An element's parts share a handful of tones: worked out once per element and kind of part (a run's spec is read once).
  const memo = new WeakMap<HvacElement, Map<string, PlanTone | null>>();
  const toneOf = (element: HvacElement, part: THREE.Object3D, group: THREE.Object3D): PlanTone | null => {
    const key = `${part.name === 'duct-open-ends'}|${String(group.userData.ductPlanStatus)}|${lineKindOf(part)}|${isCopperPart(part)}`;
    let byPart = memo.get(element);
    if (!byPart) {
      byPart = new Map();
      memo.set(element, byPart);
    }
    if (!byPart.has(key)) byPart.set(key, planToneForElementPart(element, part, group));
    return byPart.get(key)!;
  };
  return (part) => {
    for (let node: THREE.Object3D | null = part; node; node = node.parent) {
      const elementId = node.userData.hvacElementId;
      if (typeof elementId === 'string') {
        const element = elementById(elementId);
        return element ? toneOf(element, part, node) : null;
      }
      if (LEFT_GROUPS.has(node.name)) return 'leave';
      if (ABSENT_GROUPS.has(node.name)) return { kind: 'absent' };
      if (OWN_COLOUR_GROUPS.has(node.name)) return null;
    }
    return null;
  };
}
