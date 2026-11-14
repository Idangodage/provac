/**
 * Single source of truth for configurable VRF refrigerant pipe-routing
 * parameters (clearances, spacing, snap radius, bypass limits).
 *
 * Historically these values lived as scattered module constants across
 * {@link ./pipeRoutingRules}, {@link ./refrigerantPipeDimensions} and the
 * geometry model. This module collects them into one typed object so they can
 * be edited per-document (via the store) and threaded into the geometry/clash
 * engines without large signature churn.
 *
 * The geometry model (a ~5k line module) reads the *active* settings through a
 * small module-level singleton (`getActivePipeRoutingSettings`) rather than
 * passing settings through every function. The store keeps the singleton in
 * sync with the document via `setActivePipeRoutingSettings` so that a config
 * change recomputes the same way a property edit would.
 *
 * Defaults are seeded from the previous hard-coded constants, so an untouched
 * document renders identically to before this module existed.
 */

import type { ManufacturerRuleProfile } from "../../../vrf/rules";
import { isVerifiedManufacturerValue } from "../../../vrf/rules/rule-profile";
import { PX_TO_MM } from "../scale";

import {
  BYPASS_OFFSET_MARGIN_MM,
  CLASH_MERGE_WINDOW_MM,
  DEFAULT_BYPASS_FITTING_ANGLE_DEG,
  DEFAULT_CEILING_LIMIT_MM,
  DEFAULT_FLOOR_LIMIT_MM,
  MIN_INSULATED_CLEARANCE_MM,
} from "./pipeRoutingRules";
import { DEFAULT_REFRIGERANT_PIPE_GAP_MM } from "./refrigerantPipeDimensions";

/** Default centerline elevation (mm from floor) for a freshly routed pipe. */
export const DEFAULT_PIPE_ROUTING_ELEVATION_MM = 2600;

/**
 * Configurable parameters that drive refrigerant pipe routing, spacing and
 * clash avoidance. All distances are millimetres unless noted.
 *
 * Field names follow the project's engineering spec. Some fields
 * (`defaultWallClearanceMm`, `bendRadiusFactor`) are reserved for the upcoming
 * auto-routing workstream and are not yet consumed by the geometry engine —
 * they are persisted so the settings object is forward-compatible.
 *
 * `defaultUnitClearanceMm`, `defaultBranchKitClearanceMm` and
 * `minBranchKitSpacingMm` are consumed by the real-time branch-kit proposal
 * engine ({@link ./branchKitProposal}) to keep a proposed tee clear of unit
 * bodies, run ends and other kits.
 */
/** How Auto route lays a gas and liquid pair in the ceiling void (PipeRoutingSettings.pairArrangement). */
export type PairArrangement = 'two-levels' | 'one-level-low' | 'one-level-high' | 'stacked';

export interface PipeRoutingSettings {
  /** Inspection presentation only; fitting insulation is still part of the installation. */
  fittingDisplay: 'copper' | 'insulated';
  /**
   * The Fitting view was chosen by hand. A drawing saved while Copper detail was
   * the default says 'copper' without anyone having asked for it.
   */
  fittingDisplayChosen: boolean;
  /** Verified profile constraint; a smaller unqualified socket elbow is not substituted. */
  minimumFieldBendRadiusMm: number;
  /** Clear gap between the *insulated* gas and liquid pipes of one bundle. */
  defaultPipeGapMm: number;
  /** Straight copper reserved along an equipment port normal before the first bend. */
  minimumPortStubMm: number;
  /** Reserved (auto-route): min clear distance a route keeps from walls. */
  defaultWallClearanceMm: number;
  /** Min clear distance a proposed branch tee keeps from indoor-unit bodies. */
  defaultUnitClearanceMm: number;
  /** Straight run kept before/after a branch kit body on the tapped run. */
  defaultBranchKitClearanceMm: number;
  /** Minimum centre-to-centre spacing between two branch kits. */
  minBranchKitSpacingMm: number;
  /** Clear gap kept between insulated surfaces of two crossing pipe runs. */
  zOffsetClearanceMm: number;
  /** Straight run kept before the rise fitting begins, ahead of the obstacle. */
  zOffsetStartDistanceMm: number;
  /** Reserved (auto-route): bend radius as a multiple of pipe outer diameter. */
  bendRadiusFactor: number;
  /** Scene scale: millimetres represented by one canvas pixel. */
  scaleMmPerPx: number;
  /** Endpoint snap capture radius in *screen* pixels (zoom-adjusted at use). */
  snapRadiusPx: number;
  /** Fallback centerline elevation (mm from floor) for new routes. */
  defaultPipeElevationMm: number;
  /** Highest level (mm from floor) an "above" bypass may reach. */
  ceilingLimitMm: number;
  /** Lowest level (mm from floor) a "below" bypass may drop to. */
  floorLimitMm: number;
  /** Copper fitting angle used for a bypass rise/return. */
  bypassFittingAngleDeg: 45 | 90;
  /** Clashes nearer than this along the route merge into one bypass. */
  clashMergeWindowMm: number;
  /**
   * When true, a freshly drawn route auto-bakes Z-offset bypass hops at every
   * crossing on commit. When false (default), routes commit exactly as drawn and
   * the user applies a bypass deliberately from the clash overlay card.
   */
  autoBypassOnCommit: boolean;
  /**
   * When true (default), accepting a branch kit splits the tapped run into two
   * flow-connected edges at a real tee node (W3b). When false, the kit is
   * overlaid on the intact run as a legacy presentation-only fitting.
   */
  enableRealTeeTopology: boolean;
  /**
   * The range of a VRF system's connection ratio (indoor kW over outdoor kW, %)
   * outside which Auto route and the checks warn. 50–130 % is the usual VRF
   * range; some makers allow more under conditions: confirm with the maker.
   */
  connectionRatioMinPercent: number;
  connectionRatioMaxPercent: number;
  /** Auto route may turn 4-way cassettes (quarter turns on their centre) for shorter pipe and drain runs. */
  autoTurnCassettes: boolean;
  /**
   * How Auto route lays a gas and liquid pair in the ceiling void:
   * - 'two-levels': gas and liquid on two levels, low in the void, as close to the units' connection levels as the
   *   pipes' crossing allows (pairLevelGapMinMm to pairLevelGapMaxMm): a branch of either line passes over or under
   *   the other, nothing steps or dips, and a line at its units' connection level needs no riser at them;
   * - 'one-level-low': side by side on one level, low in the void, just above the ceiling: at each branch the kit of
   *   the line further from the unit faces its own outer side and its branch rises right after the kit's straight,
   *   over both mains, to the unit's connection level, and runs level to the unit; the nearer line runs level and rises
   *   into the unit. No line comes down again, nothing dips (Route defaults "Option 1");
   * - 'one-level-high': side by side on one level high in the void, over what stands below; the liquid dips under
   *   the gas where a branch crosses it. What Auto route falls back to where a low pair cannot reach every unit;
   * - 'stacked': two levels chosen from the units' alone (they may lie below the ceiling): the last resort.
   */
  pairArrangement: PairArrangement;
  /**
   * Two levels: the least gap between the gas and liquid levels, centre to centre (mm). 0: just clear of each other
   * (both insulated radii and the pair's gap). Never taken as less than touching.
   */
  pairLevelGapMinMm: number;
  /** Two levels: the most gap between the gas and liquid levels (mm). */
  pairLevelGapMaxMm: number;
  /**
   * Soft (annealed) copper from the last branch kit to the indoor unit (softCopper.ts): formed bends and offsets, no
   * socket elbow near the unit. The lines that end at an indoor unit, of tube up to softCopperMaxDiameterMm.
   */
  softCopperBranches: boolean;
  /** The largest tube (outside diameter, mm) run in soft copper; larger lines stay hard, in lengths. */
  softCopperMaxDiameterMm: number;
  /** Bill of materials: soft copper comes in coils this long (mm); each soft line, one piece, is cut from a coil. */
  softCopperCoilLengthMm: number;
  /** Bill of materials: hard copper comes in straight lengths this long (mm). */
  hardCopperStockLengthMm: number;
  /** Clear space kept in front of a cassette's connection side when Auto route turns it (practice). */
  cassetteConnectionClearanceMm: number;
  /** Auto route turns a cassette only when that saves at least this much approach … */
  autoTurnMinGainMm: number;
  /** … and at least this share of it (%). */
  autoTurnMinGainPercent: number;
}

/**
 * Defaults seeded from the historical constants so existing drawings are
 * pixel-identical until a value is explicitly changed.
 */
export const DEFAULT_PIPE_ROUTING_SETTINGS: PipeRoutingSettings = {
  fittingDisplay: 'insulated',
  fittingDisplayChosen: false,
  minimumFieldBendRadiusMm: 0,
  defaultPipeGapMm: DEFAULT_REFRIGERANT_PIPE_GAP_MM, // 1" = 25.4 mm
  minimumPortStubMm: 200,
  defaultWallClearanceMm: 50,
  defaultUnitClearanceMm: 100,
  defaultBranchKitClearanceMm: 300,
  minBranchKitSpacingMm: 500,
  zOffsetClearanceMm: MIN_INSULATED_CLEARANCE_MM, // 75 mm
  zOffsetStartDistanceMm: BYPASS_OFFSET_MARGIN_MM, // 60 mm
  bendRadiusFactor: 1,
  scaleMmPerPx: PX_TO_MM,
  snapRadiusPx: 15,
  defaultPipeElevationMm: DEFAULT_PIPE_ROUTING_ELEVATION_MM,
  ceilingLimitMm: DEFAULT_CEILING_LIMIT_MM, // 2900 mm
  floorLimitMm: DEFAULT_FLOOR_LIMIT_MM, // 150 mm
  bypassFittingAngleDeg: DEFAULT_BYPASS_FITTING_ANGLE_DEG, // 45°
  clashMergeWindowMm: CLASH_MERGE_WINDOW_MM, // 320 mm
  autoBypassOnCommit: false, // clean commits by default; bypass is opt-in via the card
  enableRealTeeTopology: true, // split the run into a real flow-connected tee on accept (W3b)
  connectionRatioMinPercent: 50,
  connectionRatioMaxPercent: 130,
  autoTurnCassettes: true,
  pairArrangement: 'two-levels',
  pairLevelGapMinMm: 0, // just clear
  pairLevelGapMaxMm: 300, // practice
  softCopperBranches: true,
  softCopperMaxDiameterMm: 15.88, // 5/8 in.: the largest tube usually coiled
  softCopperCoilLengthMm: 15000, // 15 m coils: a common supply (set to the supplier's)
  hardCopperStockLengthMm: 5800, // 5.8 m straight lengths: a common supply (set to the supplier's)
  cassetteConnectionClearanceMm: 300, // practice
  autoTurnMinGainMm: 300, // practice
  autoTurnMinGainPercent: 5, // practice
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Merges a partial override onto the defaults, ignoring non-finite numbers so a
 * malformed persisted value can never corrupt the engine.
 */
export function resolvePipeRoutingSettings(
  partial?: Partial<PipeRoutingSettings> | null,
): PipeRoutingSettings {
  if (!partial) {
    return { ...DEFAULT_PIPE_ROUTING_SETTINGS };
  }
  const merged: PipeRoutingSettings = { ...DEFAULT_PIPE_ROUTING_SETTINGS };
  (Object.keys(DEFAULT_PIPE_ROUTING_SETTINGS) as Array<keyof PipeRoutingSettings>).forEach(
    (key) => {
      const value = partial[key];
      if (key === "fittingDisplay") {
        if (value === 'insulated' || (value === 'copper' && partial.fittingDisplayChosen === true)) merged.fittingDisplay = value;
        return;
      }
      if (key === "fittingDisplayChosen") {
        if (typeof value === "boolean") merged.fittingDisplayChosen = value;
        return;
      }
      if (key === "bypassFittingAngleDeg") {
        if (value === 45 || value === 90) {
          merged.bypassFittingAngleDeg = value;
        }
        return;
      }
      if (key === "autoBypassOnCommit") {
        if (typeof value === "boolean") {
          merged.autoBypassOnCommit = value;
        }
        return;
      }
      if (key === "enableRealTeeTopology") {
        if (typeof value === "boolean") {
          merged.enableRealTeeTopology = value;
        }
        return;
      }
      if (key === "pairArrangement") {
        // (Drawings saved before 11 November 2026 say 'side-by-side', the default then, or 'liquid-under': two levels now.)
        if (value === 'two-levels' || value === 'one-level-low' || value === 'one-level-high' || value === 'stacked') merged.pairArrangement = value;
        else if ((value as unknown) === 'side-by-side' || (value as unknown) === 'liquid-under') merged.pairArrangement = 'two-levels';
        return;
      }
      if (key === "autoTurnCassettes") {
        if (typeof value === "boolean") merged.autoTurnCassettes = value;
        return;
      }
      if (key === "softCopperBranches") {
        if (typeof value === "boolean") merged.softCopperBranches = value;
        return;
      }
      if (isFiniteNumber(value)) {
        // All remaining fields are numeric.
        (merged[key] as number) = value;
      }
    },
  );
  return merged;
}

/**
 * Converts the installation values of a selected engineering profile into the
 * geometry settings consumed by the live routing engine. Fields not governed
 * by the profile remain document preferences.
 */
export function routingSettingsFromRuleProfile(
  profile: ManufacturerRuleProfile,
): Partial<PipeRoutingSettings> {
  const installation = profile.installation;
  const straightBefore = installation?.minimumBranchStraightBeforeMm?.value;
  const straightAfter = installation?.minimumBranchStraightAfterMm?.value;
  const straightZone = [straightBefore, straightAfter]
    .filter((value): value is number => Number.isFinite(value))
    .reduce((maximum, value) => Math.max(maximum, value), 0);
  return {
    minimumFieldBendRadiusMm: isVerifiedManufacturerValue(profile.portDefaults.minimumBendRadiusMm)
      ? profile.portDefaults.minimumBendRadiusMm.value : 0,
    minimumPortStubMm: profile.portDefaults.minimumStraightStubMm.value,
    defaultUnitClearanceMm: profile.portDefaults.serviceClearanceMm.value,
    ...(straightZone > 0 ? { defaultBranchKitClearanceMm: straightZone } : {}),
    ...(installation?.minimumJointSpacingMm
      ? { minBranchKitSpacingMm: installation.minimumJointSpacingMm.value }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Active-settings singleton
//
// The geometry model reads these without threading settings through every
// call. The store mirrors the document's settings here on change so geometry
// recompute and clash planning use a consistent, up-to-date value.
// ---------------------------------------------------------------------------

let activeSettings: PipeRoutingSettings = { ...DEFAULT_PIPE_ROUTING_SETTINGS };

/** Returns the currently active routing settings (defaults until set). */
export function getActivePipeRoutingSettings(): PipeRoutingSettings {
  return activeSettings;
}

/**
 * Replaces the active settings (merged onto defaults). Called by the store when
 * the document's `pipeRoutingSettings` change so the geometry engine stays in
 * sync. Returns the resolved settings.
 */
export function setActivePipeRoutingSettings(
  partial?: Partial<PipeRoutingSettings> | null,
): PipeRoutingSettings {
  activeSettings = resolvePipeRoutingSettings(partial);
  return activeSettings;
}
