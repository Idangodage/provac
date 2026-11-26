/**
 * A split air handler's ducts from its own collars into the ceiling void (split/splitUnitModel.ts), made as a packaged
 * unit's are (packagedDuctConnection.ts): a lead from the collar to an entry in the void, which the auto layout designs
 * from; its volumes keep the other service's design clear, its legs are fabricated as any run's.
 *
 *  - Upright, its supply: straight up from the fan outlet on its top (the flexible connector at the collar, the
 *    transition to the void's section made in the rise, concentric), the elbow under the soffit turning toward the
 *    terminals. Never back over its return: where they lie that way, along the unit's side toward them (the return's
 *    riser stands in front of the unit).
 *  - A side collar below the duct's level in the void (upright, its return low in its front; hung, its supply at its
 *    end and its return in its front, where the unit hangs below the ceiling): out of the collar as far as its
 *    connector, the transition to the void's section and the elbow need, then up beside the unit into the void, on
 *    the way the collar faced.
 *  - A side collar at the duct's level (a unit hung in the void): no connection; the layout designs from the collar.
 *
 * PURE.
 */
import type { Point2D } from '../../../../types';

import { PACKAGED_COLLAR_TAPER_DEG } from './airSystemUnits';
import type { DuctAirPort } from './ductAirPorts';
import { roundUp } from './ductAutoContext';
import { soffitGapMm } from './ductClearance';
import { transitionMinLengthMm } from './ductFabricationPlanner';
import { ductVoidGaps, type DuctDesignSettings } from './ductSettings';
import { ductRectStepMm } from './ductSizeCatalog';
import type { DuctLeg, DuctPoint3 } from './ductTypes';
import {
  dropTransitionMm,
  entryPort,
  packagedConnectionSection,
  type PackagedConnectionInput,
  type PackagedConnectionResult,
} from './packagedDuctConnection';

/** Out of a side collar, past its connector, transition and elbow: a margin before the riser's elbow (mm). */
const RISER_MARGIN_MM = 100;
/** A riser's section flattened to fit its elbows keeps at least this share of the collar's area (velocity +11 % at most). */
const MIN_AREA_KEPT = 0.9;

/** The unit's local x and y in world plan terms, from a top collar's normal (its local +y, airHandlerAirPorts). */
function localAxes(port: Pick<DuctAirPort, 'normal'>): { x: Point2D; y: Point2D } {
  return { x: { x: port.normal.y + 0, y: -port.normal.x + 0 }, y: { x: port.normal.x + 0, y: port.normal.y + 0 } };
}

/** The axis-aligned way (world plan) from `from` that heads most toward `towards`; along `fallback` without terminals. */
function headingTowards(from: Point2D, towards: Point2D | null, axes: { x: Point2D; y: Point2D }, fallback: Point2D, avoid: readonly Point2D[]): Point2D {
  const candidates = [axes.x, axes.y, { x: -axes.x.x + 0, y: -axes.x.y + 0 }, { x: -axes.y.x + 0, y: -axes.y.y + 0 }]
    .filter((candidate) => !avoid.some((away) => candidate.x * away.x + candidate.y * away.y > 0.5));
  if (!candidates.length) return fallback;
  if (!towards) return candidates.find((candidate) => candidate.x * fallback.x + candidate.y * fallback.y > 0.5) ?? candidates[0]!;
  const d = { x: towards.x - from.x, y: towards.y - from.y };
  return candidates.reduce((best, candidate) => (candidate.x * d.x + candidate.y * d.y > best.x * d.x + best.y * d.y ? candidate : best));
}

/** A collar wider than this (width : height) is made squarer in its riser. */
const WIDE_COLLAR_ASPECT = 2;
/** The squarer section's aspect (width : height) aimed at. */
const SQUARER_ASPECT = 1.5;

/** A squarer section of a wide, low side collar's area, as tall as the void allows; null for a collar not so wide. */
function squarerSection(port: Pick<DuctAirPort, 'widthMm' | 'heightMm'>, roomMm: number, stepMm: number): DuctLeg | null {
  if (port.widthMm < WIDE_COLLAR_ASPECT * port.heightMm) return null;
  const area = port.widthMm * port.heightMm;
  const roomStepped = Number.isFinite(roomMm) ? Math.floor(roomMm / stepMm) * stepMm : Infinity;
  const height = Math.min(roomStepped, Math.floor(Math.sqrt(area / SQUARER_ASPECT) / stepMm) * stepMm);
  if (height <= port.heightMm) return null;
  return { widthMm: roundUp(area / height, stepMm), heightMm: height };
}

/**
 * Out of a side collar at its own section, up beside the unit with the transition to `section` in the riser
 * (concentric, at the collar taper, above the bottom elbow), the top elbow into the void, on the way it faced. Null
 * where the riser cannot hold its elbows and the transition.
 */
function riserWithTransition(input: PackagedConnectionInput, section: DuctLeg, top: number, connector: number): PackagedConnectionResult | null {
  const { port, settings } = input;
  const step = ductRectStepMm(settings);
  const collar: DuctLeg = { widthMm: port.widthMm, heightMm: port.heightMm };
  const bottomZ = top - section.heightMm;
  const collarBottom = port.lip.z - port.heightMm / 2;
  // (Centreline levels: above the bottom elbow, the transition; then the top elbow under the duct in the void.)
  const transitionFromZ = port.lip.z + collar.heightMm / 2 + settings.elbowNeckMm;
  const transitionToZ = transitionFromZ + dropTransitionMm(collar, section, settings);
  if (transitionToZ > bottomZ - settings.elbowNeckMm + 0.5) return null;
  const n = port.normal;
  const at = (distance: number, z: number): DuctPoint3 => ({ x: port.lip.x + n.x * distance, y: port.lip.y + n.y * distance, z });
  const out = roundUp(connector + collar.heightMm / 2 + settings.elbowNeckMm + RISER_MARGIN_MM, step);
  const entryAt = at(out + section.heightMm / 2 + settings.elbowNeckMm, bottomZ);
  const lead = {
    path: [at(0, collarBottom), at(out, collarBottom), at(out, transitionFromZ - collar.heightMm / 2), at(out, bottomZ), entryAt],
    legs: [{ ...collar }, { ...collar }, { ...section }, { ...section }],
    nodeOverrides: { 2: { taperDeg: Math.max(settings.transitionTaperDeg, PACKAGED_COLLAR_TAPER_DEG) } },
  };
  return {
    ok: true,
    connection: { kind: 'riser', section, entry: entryPort(port, { ...entryAt, z: bottomZ + section.heightMm / 2 }, { ...n }, section, lead), through: null },
  };
}

/**
 * The connection from an air handler's port into the void; null where the collar is already at the duct's level (the
 * layout designs from it), else why it cannot be made.
 */
export function airHandlerDuctConnection(input: PackagedConnectionInput): PackagedConnectionResult | null {
  const { port, settings, insulationMm } = input;
  const name = input.unit.label || 'The air handler';
  const step = ductRectStepMm(settings);
  const top = input.soffitZ - soffitGapMm(ductVoidGaps(settings).hangerMm, insulationMm);
  const room = top - (input.floorZ ?? -Infinity);
  const connector = settings.flexibleConnectorAtUnit ? settings.connectorFabricMm + 2 * settings.connectorMetalMm : 0;

  if (port.vertical) {
    // The rise from the top collar. Its elbow turns toward the terminals, never back over another connection's side
    // (the return's riser in front of the unit).
    const axes = localAxes(port);
    const avoid = input.others.filter((other) => !other.vertical && !other.base).map((other) => other.normal);
    const heading = headingTowards(port.lip, input.towards, axes, axes.y, avoid);
    const alongX = Math.abs(heading.x * axes.x.x + heading.y * axes.x.y) > 0.5;
    // (The collar's size along the turn becomes the duct's height after the elbow; across it, its width.)
    const collar: DuctLeg = alongX ? { widthMm: port.heightMm, heightMm: port.widthMm } : { widthMm: port.widthMm, heightMm: port.heightMm };
    const section = packagedConnectionSection({ ...collar, base: false }, Number.isFinite(room) ? room : collar.heightMm, step);
    if (!section) {
      return { ok: false, voidTooShallow: true, message: `The void under the soffit takes no ${port.kind} duct (${Math.max(0, Math.round(room))} mm between the soffit and the terminals): ${name}'s ducts cannot be run.` };
    }
    const bottomZ = top - section.heightMm;
    const elbowCentreZ = bottomZ + section.heightMm / 2;
    const need = connector + dropTransitionMm(collar, section, settings) + section.heightMm / 2 + settings.elbowNeckMm;
    if (elbowCentreZ - port.lip.z < need - 0.5) {
      return { ok: false, message: `${name}'s ${port.kind} rises ${Math.max(0, Math.round(elbowCentreZ - port.lip.z))} mm from its collar to its elbow in the void: its flexible connector, the transition to ${section.widthMm} × ${section.heightMm} and the elbow need ${Math.round(need)} mm. Hang it on its side, or give it a higher soffit.` };
    }
    const lead = {
      path: [{ x: port.lip.x, y: port.lip.y, z: port.lip.z - section.heightMm / 2 }, { x: port.lip.x, y: port.lip.y, z: bottomZ }],
      legs: [{ ...section }],
    };
    return {
      ok: true,
      connection: { kind: 'rise', section, entry: entryPort(port, { x: port.lip.x, y: port.lip.y, z: elbowCentreZ }, heading, section, lead), through: null },
    };
  }

  // A side collar: at the duct's level already (hung in the void), or below it (out, then up into the void).
  const collarBottom = port.lip.z - port.heightMm / 2;
  const floor = input.floorZ ?? -Infinity;
  if (collarBottom >= floor - 0.5 && port.lip.z + port.heightMm / 2 <= top + 0.5) return null;
  // A wide, low collar (an upright 40RUM's return, 1086 × 438): made squarer in its riser, so its duct reaches the void
  // at a section a main grows from, not a metre wide (a main's take-offs need its transition's length clear of them).
  const squarer = squarerSection(port, room, step);
  const squared = squarer ? riserWithTransition(input, squarer, top, connector) : null;
  if (squared) return squared;
  let section = packagedConnectionSection(port, Number.isFinite(room) ? room : port.heightMm, step);
  if (!section) {
    return { ok: false, voidTooShallow: true, message: `The void under the soffit takes no ${port.kind} duct (${Math.max(0, Math.round(room))} mm between the soffit and the terminals): ${name}'s ducts cannot be run.` };
  }
  // The riser's two elbows (each its setback and neck) between the collar's bottom and the duct's in the void: where
  // they do not fit, a flatter section (the collar's area kept, up to 4 : 1) stands higher in the void and turns in
  // less height, while it keeps most of the collar's area.
  const elbowsMm = (leg: DuctLeg) => 2 * (leg.heightMm / 2 + settings.elbowNeckMm);
  const collarArea = port.widthMm * port.heightMm;
  while ((top - section.heightMm) - collarBottom < elbowsMm(section) - 0.5) {
    const flatter = packagedConnectionSection(port, section.heightMm - step, step);
    if (!flatter || flatter.widthMm * flatter.heightMm < MIN_AREA_KEPT * collarArea) break;
    section = flatter;
  }
  const bottomZ = top - section.heightMm;
  if (bottomZ < collarBottom - 0.5) {
    return { ok: false, message: `${name}'s ${port.kind} collar is above the void's duct level: lower the unit, or raise the soffit.` };
  }
  const n = port.normal;
  const start: DuctPoint3 = { x: port.lip.x, y: port.lip.y, z: collarBottom };
  const at = (distance: number, z: number): DuctPoint3 => ({ x: start.x + n.x * distance, y: start.y + n.y * distance, z });
  // Out of the collar: its connector, the transition to the void's section on the level (the shortest SMACNA allows)
  // and the riser's bottom elbow (a square vaned elbow's setback, its neck), with a margin.
  const transition = transitionMinLengthMm({ widthMm: port.widthMm, heightMm: port.heightMm }, section, settings as DuctDesignSettings, port.kind === 'supply');
  const out = roundUp(connector + transition + section.heightMm / 2 + settings.elbowNeckMm + RISER_MARGIN_MM, step);
  const rise = bottomZ - start.z;
  const elbows = elbowsMm(section);
  if (rise < elbows - 0.5) {
    return { ok: false, message: `${name}'s ${port.kind} collar is ${Math.round(rise)} mm under the void's duct level: two elbows need ${Math.round(elbows)} mm. Hang it higher or lower, so its collar is in the void or clear below it.` };
  }
  // On beyond the riser the way the collar faced: the entry a straight past the top elbow.
  const riserTop = at(out, bottomZ);
  const entryAt = at(out + section.heightMm / 2 + settings.elbowNeckMm, bottomZ);
  const lead = { path: [start, at(out, start.z), riserTop, entryAt], legs: [{ ...section }, { ...section }, { ...section }] };
  return {
    ok: true,
    connection: { kind: 'riser', section, entry: entryPort(port, { ...entryAt, z: bottomZ + section.heightMm / 2 }, { ...n }, section, lead), through: null },
  };
}
