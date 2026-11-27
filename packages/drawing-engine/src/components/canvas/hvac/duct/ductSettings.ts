/**
 * Duct design settings (persisted with the document). Engineering tables live
 * in the catalog; these are the project choices that select from them, plus
 * the commercial sheet stock, which is configuration rather than engineering.
 * Every value names its provenance so the panel can show whether a default is
 * verified.
 */
import { readDesignCriteria, type DesignCriteria } from './ductDesignCriteria';
import { ELBOW_RULES, FAN_CONNECTOR, TRANSITION_LIMITS, type DuctVaneType } from './ductFittingRules';
import type { DuctRoundSeam, DuctRoundVelocityBand } from './ductRoundRules';
import type { DuctSizeSeries } from './ductSizeCatalog';
import type { DuctRuleProvenance } from './ductSources';
import { SUPPORT_RULES, type MetricRod } from './ductSupportTables';
import { ROUND_MAIN_TAP_STYLES, type DuctRoundMainTapStyle } from './ductTypes';

export type DuctGaugeMode = 'smacna' | 'longest-side';
export type DuctJointSystem = 'auto' | 'tdc' | 'ductmate' | 'angle-flange';
export type DuctElbowStyle = 'auto' | 'radius' | 'square-vaned';
export type DuctLongitudinalSeam = 'pittsburgh' | 'snaplock';

export interface DuctDesignSettings {
  gaugeMode: DuctGaugeMode;
  /** Static pressure class of supply ducts (Pa). Above 500 Pa is refused. */
  supplyPressureClassPa: number;
  /** Static pressure class of return ducts (Pa, negative mode). */
  returnPressureClassPa: number;
  /** Straight section (joint-to-joint) length (mm). */
  sectionLengthMm: number;
  /** Shortest straight piece before it is shared with its neighbour (mm). */
  minMakeUpPieceMm: number;
  /** Sheet thicknesses the fabricator stocks (mm). The engine picks the smallest ≥ the SMACNA minimum. */
  availableSheetThicknessesMm: number[];
  jointSystem: DuctJointSystem;
  /** Washers per bolt (one under the head, one under the nut). */
  washersPerBolt: number;
  longitudinalSeam: DuctLongitudinalSeam;
  /** Coil (sheet) width the fabricator cuts from (mm): decides two or four seams per section. */
  coilWidthMm: number;
  elbowStyle: DuctElbowStyle;
  /** Radius elbow centreline radius as a multiple of the in-plane width (R/W). */
  elbowCentrelineRatio: number;
  /** Straight neck on each end of an elbow, for the flange (mm). */
  elbowNeckMm: number;
  /** Turning vanes in square elbows (SMACNA Fig. 2-3); auto = lightest that spans the height. */
  vaneType: DuctVaneType | 'auto';
  /** Design taper of transitions, per side (degrees; 14° ≈ 1:4). */
  transitionTaperDeg: number;
  /** Concentric (plan width) limit, included angle, diverging in the flow direction (degrees). */
  transitionMaxDivergingIncludedDeg: number;
  /** Concentric (plan width) limit, included angle, converging in the flow direction (degrees). */
  transitionMaxConvergingIncludedDeg: number;
  /** Eccentric (flat bottom: the top slopes) limit (degrees). */
  transitionMaxEccentricDeg: number;
  /** Aspect ratio above which a section is flagged (advisory). */
  aspectRatioAdvisory: number;
  /** Take-off collar length out of the parent wall (mm). */
  tapCollarMm: number;
  /** Volume damper section length (mm). */
  vcdLengthMm: number;
  /** Clearance kept around a take-off opening for joints (mm). */
  tapWindowMarginMm: number;
  /** Round branches: seam (SMACNA Fig. 3-1; gauge per Table 3-2AM / 3-2BM). */
  roundSeam: DuctRoundSeam;
  /** Round elbows: velocity band for SMACNA Table 3-1 (R/D and gore count). */
  roundVelocityBand: DuctRoundVelocityBand;
  /** Round straight section length (spiral duct is cut to length) (mm). */
  roundSectionLengthMm: number;
  /** Conical take-off: how much wider the cone is at the parent wall than the branch (mm). */
  conicalFlareMm: number;
  flexibleConnectorAtUnit: boolean;
  /** Fabric width of the flexible connector (mm). */
  connectorFabricMm: number;
  /** Metal edge on each side of the fabric (mm). */
  connectorMetalMm: number;
  /** Maximum hanger spacing along level ducts (mm; SMACNA Table 4-1M columns, §4.2.8 up to 3.05 m). */
  hangerSpacingMm: number;
  /** Rod centre from the duct (or insulation) side (mm; Table 4-3M allows up to 152). */
  hangerRodOffsetMm: number;
  /** Trapeze bar beyond each rod (mm). */
  trapezeOverhangMm: number;
  /** Hangers are kept this far clear of transverse joints (mm). */
  hangerJointClearanceMm: number;
  /** First hanger this far past the unit's flexible connector (mm). */
  hangerFromUnitMm: number;
  /** Smallest threaded rod used. */
  minimumRod: MetricRod['label'];
  /** Riser support interval (mm; §4.2.10 one or two storeys, 3.66–7.32 m). */
  riserSupportIntervalMm: number;
  /** Structure the rods hang from (mm above floor); null = the pipe-routing ceiling limit. */
  soffitMm: number | null;
  /** Construction of new runs (a branch takes its parent's); a unit's own choice goes before it (unitInsulation.ts). */
  defaultConstruction: 'gi-bare' | 'gi-nbr';
  /** That construction is the project's own choice (else a saved drawing's bare default reads as insulated). */
  insulationChosen: boolean;
  /** NBR thickness by service when a run gives none (mm). */
  nbrSupplyThicknessMm: number;
  nbrReturnThicknessMm: number;
  /** Adhesive coverage, both faces glued (m² of sheet per litre). */
  nbrAdhesiveM2PerL: number;
  /** Cutting waste on the insulation sheet (%). */
  nbrWastePercent: number;
  /** The air the ducts' insulation keeps them dry in (°C, %): the ceiling space's, and the outside air's (insulationDesign.ts). */
  insulationVoidTempC: number;
  insulationVoidRhPercent: number;
  insulationOutdoorTempC: number;
  insulationOutdoorRhPercent: number;
  /** The air the ducts carry (°C). */
  insulationSupplyAirC: number;
  insulationReturnAirC: number;
  /** NBR on a duct outdoors, under its cladding, at the least (mm). */
  nbrOutdoorThicknessMm: number;
  /** Longest flexible runout before it is flagged (mm). */
  flexMaxLengthMm: number;
  /** Flexible duct form (SMACNA Fig. 3-7): non-metallic insulated, non-metallic bare, metallic bare. */
  flexType: 'nm-il' | 'nm-un' | 'm-un';
  /** Insulation on an insulated flexible duct (mm). */
  flexJacketMm: number;
  /** Hang each air terminal on two wires of its own, rather than from the ceiling grid (S3.40). */
  terminalHangerWires: boolean;
  /** Auto layout: friction-rate targets for sizing (Pa per metre; equal-friction method). */
  autoFrictionSupplyPaPerM: number;
  autoFrictionReturnPaPerM: number;
  /** Auto layout: velocity caps by part of the system (m/s). */
  autoMaxVelocityTrunkMs: number;
  autoMaxVelocityBranchMs: number;
  autoMaxVelocityRunoutMs: number;
  /** Auto layout: velocity caps in a terminal's neck (m/s). */
  autoMaxNeckVelocitySupplyMs: number;
  autoMaxNeckVelocityReturnMs: number;
  /** Auto layout: pressure drop across a terminal at its design airflow (Pa). */
  autoDiffuserDropPa: number;
  autoGrilleDropPa: number;
  /** Filter grilles: each class's clean drop at the rated face velocity, and the mid-life design factor. */
  filterG4RatedDropPa: number;
  filterM5RatedDropPa: number;
  filterRatedVelocityMs: number;
  filterDesignFactor: number;
  /** Air systems: the closest a return terminal's face may come to a supply face in the same room before air short-circuits (mm). */
  returnSupplyMinGapMm: number;
  /** Air systems, auto-assign: the price of a wall between a collar and a terminal, and of each terminal past a unit's fair share (mm of duct). */
  autoAssignWallPenaltyMm: number;
  autoAssignOverloadMm: number;
  /**
   * Air systems: a terminal is served by a far unit when another unit in its
   * room (with a collar of its service) is nearer by more than this (mm of
   * duct) and by more than this factor.
   */
  farAssignmentExtraMm: number;
  farAssignmentRatio: number;
  /** Show every air system on the plan (tethers, rings, unit tags), not only the selected one. */
  showAirSystems: boolean;
  /**
   * Wall penetrations: the gap round a duct in its sleeve (each side, mm),
   * where fire dampers go (none, masonry and concrete walls, every wall; a run
   * may set its own at each crossing), and how far a damper's sleeve stands
   * out of each wall face for its breakaway connection (mm).
   */
  penetrationClearanceMm: number;
  fireDamperPolicy: 'none' | 'structural' | 'all';
  fireDamperSleeveExtensionMm: number;
  /** Auto layout: round duct sizes to choose from (mm). */
  autoRoundSizesMm: number[];
  /** Auto layout: a trunk reduces only when its width drops by at least this much (mm). */
  autoReducerStepMm: number;
  /** Auto layout: a sideways step made as an angled offset (45°, else 60° or 30°) where there is room, not two square elbows. */
  autoAngledOffsets: boolean;
  /**
   * Auto layout: the chosen design tidied, a terminal reached badly (doubling back, from behind its inlet, winding) fed
   * again from the nearest duct where the design is then no worse (optimizer/designTidy.ts).
   */
  autoTidyDesigns: boolean;
  /**
   * Auto layout, rectangular throughout: how a rectangular branch ends at its terminal — a square-to-round and the
   * flexible runout, or the branch run on into an end cap with a round side collar (and damper) feeding the runout.
   */
  rectangularBranchEnd: 'square-to-round' | 'end-cap-collar';
  /** Room a trunk leaves under the soffit for what crosses it, where the void allows at a tenth more cost at most (mm). */
  autoCrossingRoomMm: number;
  /** A duct's top (its insulation's) keeps this far under the soffit: room for its hangers' nuts and fixings (mm). */
  voidHangerGapMm: number;
  /**
   * A rooftop unit's or an air handler's ducts in the void keep this far above their terminals' highest spigot: room for
   * the runouts to drop to them (mm).
   */
  voidSpigotGapMm: number;
  /** Rectangular ducts are sized in steps of this much on each side (mm): the fabricator's sizes. */
  rectStepMm: 25 | 50 | 100;
  /**
   * The size series designs are made of: metric (`rectStepMm`, `autoRoundSizesMm`) or inch (2 in rectangular
   * steps, the inch round series). See ductSizeCatalog.
   */
  sizeSeries: DuctSizeSeries;
  /** Optimiser: exact tree search up to this many terminals per service (above it, a heuristic). */
  autoExactTerminals: number;
  /** Optimiser: time for one unit's design, after which the best verified design so far is kept (ms). */
  autoTimeBudgetMs: number;
  /** Optimiser: it may turn the spigot of a terminal on a square or round plenum box (not a linear slot) to the side the duct reaches best. */
  autoChooseSpigotSide: boolean;
  /**
   * Optimiser: a duct may cross another (in the drawing, or the other service's) under it, or over it where only the
   * upper room fits, with a crossover where one fits (ductCrossing.ts); off, it only goes round, as before.
   */
  autoDuctCrossovers: boolean;
  /** Where a new air terminal's collar goes on its plenum box: a side (a shallow void), or its top (the runout drops into it). */
  defaultCollarEntry: 'side' | 'top';
  /** Optimiser: the round-main take-offs it may use, and whether a round main may end in a wye. */
  autoRoundMainStyles: DuctRoundMainTapStyle[];
  autoAllowWye: boolean;
  /** How Auto duct sizes the sections: the life-cycle optimum, or constant friction (equal friction) at the card's basis. */
  autoSizingMethod: 'life-cycle' | 'constant-friction';
  /**
   * Resizing applied ducts: a terminal whose airflow needs more than its neck's
   * velocity cap takes the next catalogue neck, its runout with it (grows only).
   */
  autoNecksFollowAirflow: boolean;
  /** How air-side figures are shown and typed: SI (m³/h, m/s, Pa/m, Pa, mm) or IP (CFM, fpm, in. wg/100 ft, in. wg, in). */
  unitSystem: 'si' | 'ip';
  /**
   * The design criteria the friction rates and velocity limits were set from
   * (room type and where the main runs, ASHRAE HVAC Applications ch. 49), or
   * null: the values are the designer's own. With criteria, a new system's
   * friction rate is lowered where the main would otherwise exceed its limit.
   */
  designCriteria: DesignCriteria | null;
  /**
   * Economics (auto duct optimiser), in `econCurrency`. First cost: galvanised
   * sheet by mass, fabrication and installation by sheet area (fittings at a
   * multiple), NBR by area, flexible duct per metre at Ø200 (scaled by the
   * diameter), dampers each at Ø200 (scaled by the girth), hangers each,
   * joints per metre of perimeter. Energy: the fan's power Q·Δp/η over the
   * operating hours, brought to present worth over the life. All placeholders
   * until the supplier's prices are entered.
   */
  econCurrency: string;
  econSheetPerKg: number;
  econFabricationRectPerM2: number;
  econFabricationSpiralPerM2: number;
  econFittingFactor: number;
  econInstallPerM2: number;
  econInsulationPerM2: number;
  econCladdingPerM2: number;
  econFlexPerM: number;
  econDamperEach: number;
  /** A wall sleeve with its packing and sealant, and a fire damper, each at Ø200 (scaled by the girth); an access door each. */
  econPenetrationEach: number;
  econFireDamperEach: number;
  econAccessDoorEach: number;
  /** A 900 mm sound attenuator at Ø200 (scaled by the girth and the length). */
  econAttenuatorEach: number;
  /** A filter panel in a filter return grille (the first set; spares are the maintenance contract's). */
  econFilterEach: number;
  econHangerEach: number;
  econJointPerM: number;
  /**
   * What the route assistant prices a void too shallow by (never a duct design): a slab or roof raised, per m² of the
   * floor under it and 100 mm up (walls, columns and cladding carried up; not the structure), and a ceiling hung
   * again lower, per m² of it.
   */
  econSlabRaisePerM2: number;
  econCeilingPerM2: number;
  econElectricityPerKWh: number;
  econHoursPerYear: number;
  econFanEfficiency: number;
  econLifeYears: number;
  econDiscountPercent: number;
  econEscalationPercent: number;
  showSizeTags: boolean;
  showJointTicks: boolean;
  showPieceMarks: boolean;
  showSupports: boolean;
}

/** Provisional commercial stock (Finland) — replace with the fabricator's list. */
export const DEFAULT_SHEET_STOCK_MM: readonly number[] = [0.5, 0.6, 0.7, 0.75, 1.0, 1.25, 1.5];

/** The optimiser's safety net per unit: far above what a design takes, even on a slow computer (ms). */
export const DEFAULT_TIME_BUDGET_MS = 300_000;
export const MAX_TIME_BUDGET_MS = 600_000;

export const DEFAULT_DUCT_SETTINGS: DuctDesignSettings = {
  gaugeMode: 'smacna',
  supplyPressureClassPa: 500,
  returnPressureClassPa: 250,
  sectionLengthMm: 1200,
  minMakeUpPieceMm: 300,
  availableSheetThicknessesMm: [...DEFAULT_SHEET_STOCK_MM],
  jointSystem: 'auto',
  washersPerBolt: 2,
  longitudinalSeam: 'pittsburgh',
  coilWidthMm: 1250,
  elbowStyle: 'auto',
  elbowCentrelineRatio: ELBOW_RULES.defaultCentrelineRatio,
  elbowNeckMm: 50,
  vaneType: 'auto',
  transitionTaperDeg: 22,
  transitionMaxDivergingIncludedDeg: TRANSITION_LIMITS.concentricDivergingIncludedDeg,
  transitionMaxConvergingIncludedDeg: TRANSITION_LIMITS.concentricConvergingIncludedDeg,
  transitionMaxEccentricDeg: TRANSITION_LIMITS.eccentricMaxDeg,
  aspectRatioAdvisory: 4,
  tapCollarMm: 100,
  vcdLengthMm: 150,
  tapWindowMarginMm: 50,
  roundSeam: 'spiral',
  roundVelocityBand: 'medium',
  roundSectionLengthMm: 3000,
  conicalFlareMm: 50,
  flexibleConnectorAtUnit: true,
  connectorFabricMm: 102,
  connectorMetalMm: FAN_CONNECTOR.metalEdgeMm,
  hangerSpacingMm: 2400,
  hangerRodOffsetMm: 50,
  trapezeOverhangMm: 50,
  hangerJointClearanceMm: 150,
  hangerFromUnitMm: 300,
  minimumRod: 'M8',
  riserSupportIntervalMm: SUPPORT_RULES.riserIntervalMm[0],
  soffitMm: null,
  defaultConstruction: 'gi-bare',
  insulationChosen: false,
  nbrSupplyThicknessMm: 25,
  nbrReturnThicknessMm: 19,
  nbrAdhesiveM2PerL: 8,
  nbrWastePercent: 10,
  insulationVoidTempC: 28,
  insulationVoidRhPercent: 80,
  insulationOutdoorTempC: 32,
  insulationOutdoorRhPercent: 80,
  insulationSupplyAirC: 13,
  insulationReturnAirC: 24,
  nbrOutdoorThicknessMm: 40,
  flexMaxLengthMm: 1500,
  flexType: 'nm-il',
  flexJacketMm: 25,
  terminalHangerWires: false,
  autoFrictionSupplyPaPerM: 0.8,
  autoFrictionReturnPaPerM: 0.6,
  autoMaxVelocityTrunkMs: 5,
  autoMaxVelocityBranchMs: 4,
  autoMaxVelocityRunoutMs: 3,
  autoMaxNeckVelocitySupplyMs: 3,
  autoMaxNeckVelocityReturnMs: 3.5,
  autoDiffuserDropPa: 15,
  autoGrilleDropPa: 10,
  filterG4RatedDropPa: 40,
  filterM5RatedDropPa: 60,
  filterRatedVelocityMs: 2.5,
  filterDesignFactor: 1.5,
  returnSupplyMinGapMm: 1500,
  autoAssignWallPenaltyMm: 4000,
  autoAssignOverloadMm: 2500,
  farAssignmentExtraMm: 6000,
  farAssignmentRatio: 2,
  showAirSystems: false,
  penetrationClearanceMm: 25,
  fireDamperPolicy: 'none',
  fireDamperSleeveExtensionMm: 100,
  autoRoundSizesMm: [100, 125, 150, 160, 200, 250, 300, 315, 355, 400, 450, 500, 560, 630, 710, 800, 900, 1000],
  autoReducerStepMm: 100,
  autoAngledOffsets: true,
  autoTidyDesigns: true,
  rectangularBranchEnd: 'square-to-round',
  autoCrossingRoomMm: 100,
  voidHangerGapMm: 50,
  voidSpigotGapMm: 50,
  rectStepMm: 50,
  sizeSeries: 'metric',
  autoExactTerminals: 8,
  autoTimeBudgetMs: DEFAULT_TIME_BUDGET_MS,
  autoChooseSpigotSide: true,
  autoDuctCrossovers: true,
  defaultCollarEntry: 'side',
  autoRoundMainStyles: ['round-conical', 'round-tee', 'round-lateral'],
  autoAllowWye: true,
  autoSizingMethod: 'constant-friction',
  autoNecksFollowAirflow: true,
  unitSystem: 'si',
  designCriteria: null,
  econCurrency: 'USD',
  econSheetPerKg: 1.6,
  econFabricationRectPerM2: 14,
  econFabricationSpiralPerM2: 6,
  econFittingFactor: 2.5,
  econInstallPerM2: 9,
  econInsulationPerM2: 18,
  econCladdingPerM2: 22,
  econFlexPerM: 7,
  econDamperEach: 25,
  econPenetrationEach: 40,
  econFireDamperEach: 160,
  econAccessDoorEach: 45,
  econAttenuatorEach: 180,
  econFilterEach: 18,
  econHangerEach: 14,
  econJointPerM: 5,
  econSlabRaisePerM2: 8,
  econCeilingPerM2: 20,
  econElectricityPerKWh: 0.15,
  econHoursPerYear: 3000,
  econFanEfficiency: 0.45,
  econLifeYears: 15,
  econDiscountPercent: 6,
  econEscalationPercent: 2,
  showSizeTags: true,
  showJointTicks: true,
  showPieceMarks: false,
  showSupports: true,
};

const practice = (note?: string): DuctRuleProvenance => ({ sourceId: 'project-practice', verified: false, ...(note ? { note } : {}) });

export const DUCT_RULE_SOURCES: Partial<Record<keyof DuctDesignSettings, DuctRuleProvenance>> = {
  gaugeMode: { sourceId: 'smacna-1995', reference: '§1.8.1, Tables 1-3M/1-4M/1-5M', verified: true },
  supplyPressureClassPa: { sourceId: 'smacna-1995', reference: 'Table 1-1; only 125/250/500 Pa are encoded', verified: true },
  returnPressureClassPa: { sourceId: 'smacna-1995', reference: 'Table 1-1; negative pressure mode', verified: true },
  sectionLengthMm: { sourceId: 'fabricator-practice', verified: true, note: 'Coil-line section length; SMACNA columns go to 3.0 m.' },
  minMakeUpPieceMm: practice('Shortest straight piece a fabricator will make.'),
  availableSheetThicknessesMm: {
    sourceId: 'project-configuration', verified: false,
    note: 'Provisional Finland stock list; replace with the fabricator/supplier stock.',
  },
  jointSystem: {
    sourceId: 'smacna-1995', reference: 'Table 1-12M', verified: true,
    note: 'auto = TDC when its thickness rating reaches the required class, otherwise a T-22 companion angle.',
  },
  washersPerBolt: practice(),
  coilWidthMm: practice('Coil width the fabricator stocks; two L-shaped halves while half the girth fits, else four panels.'),
  longitudinalSeam: { sourceId: 'smacna-1995', reference: 'Fig. 1-5 notes', verified: true },
  elbowStyle: { sourceId: 'smacna-1995', reference: 'Fig. 2-2, p.2.3', verified: true, note: 'RE1 radius elbow; RE2 square throat with vanes. auto = radius, vanes when the radius does not fit.' },
  elbowCentrelineRatio: { sourceId: 'smacna-1995', reference: 'Fig. 2-2 RE1, p.2.3', verified: true, note: 'Centreline R = 3W/2 unless otherwise specified; R/W 0.5 only up to 5 m/s.' },
  elbowNeckMm: practice('Straight neck on each elbow end for its flange.'),
  vaneType: { sourceId: 'smacna-1995', reference: 'Fig. 2-3 (p.2.5), Fig. 2-4 (p.2.6)', verified: true, note: 'Schedule and spans are SMACNA; auto picks the lightest vane that spans the height (practice).' },
  transitionTaperDeg: practice('Design taper just inside the SMACNA limit (22.5° a side, 45° included).'),
  transitionMaxDivergingIncludedDeg: { sourceId: 'smacna-1995', reference: 'Fig. 2-7, p.2.9', verified: true, note: 'Concentric: 45° included diverging.' },
  transitionMaxConvergingIncludedDeg: { sourceId: 'smacna-1995', reference: 'Fig. 2-7, p.2.9', verified: true, note: 'Concentric: 60° included converging.' },
  transitionMaxEccentricDeg: { sourceId: 'smacna-1995', reference: 'Fig. 2-7, p.2.9', verified: true, note: 'Eccentric: 30° max.' },
  aspectRatioAdvisory: practice('SMACNA sets no aspect-ratio limit; 4:1 is a common design advisory.'),
  tapCollarMm: practice('Collar length out of the parent wall; the 45° lead-in (W/4, 102 mm min) is SMACNA Fig. 2-6.'),
  vcdLengthMm: practice('In-line damper section; blade layout is SMACNA Fig. 2-12/2-13.'),
  tapWindowMarginMm: practice('Clearance between a take-off opening and a transverse joint.'),
  roundSeam: { sourceId: 'smacna-1995', reference: 'Fig. 3-1 (p.3.8), Tables 3-2AM / 3-2BM', verified: true, note: 'All seam types are permitted at ±500 Pa.' },
  roundVelocityBand: { sourceId: 'smacna-1995', reference: 'Table 3-1, p.3.1', verified: true, note: 'R/D and gore count per band are SMACNA; choosing the band (the branch velocity) is the designer\'s.' },
  roundSectionLengthMm: practice('Spiral duct is cut to length; 3 m is a common stock length.'),
  conicalFlareMm: practice('Conical take-off (SMACNA Fig. 2-6): the flare at the wall is not dimensioned.'),
  flexibleConnectorAtUnit: { sourceId: 'institutional-specs', verified: true, note: 'Flexible connection wherever duct meets vibration-isolated equipment.' },
  connectorFabricMm: { sourceId: 'smacna-1995', reference: 'Fig. 2-17, p.2.21', verified: true, note: 'Fabric 76 or 102 mm between metal edges, 254 mm maximum.' },
  connectorMetalMm: { sourceId: 'smacna-1995', reference: 'Fig. 2-17, p.2.21', verified: true, note: '76 mm (3″) metal each side of the fabric.' },
  hangerSpacingMm: { sourceId: 'smacna-1995', reference: '§4.2.8, Table 4-1M (p.4.6)', verified: true, note: 'Table columns 3.0 / 2.4 / 1.5 / 1.2 m; the hanger is sized for the column that covers the spacing. Round: 3.7 m max (Table 4-2).' },
  hangerRodOffsetMm: practice('Rod centre from the duct side; SMACNA Table 4-3M assumes ≤ 152 mm for bars ≤ 2440 mm.'),
  trapezeOverhangMm: practice('Trapeze bar beyond each rod.'),
  hangerJointClearanceMm: practice('Hangers between flanges where possible, kept this far from a joint.'),
  hangerFromUnitMm: practice('The duct is carried independently of the unit: first hanger just past the flexible connector.'),
  minimumRod: practice('Smallest rod used; the rod itself is sized by load at SMACNA\'s 6.2 kg/mm² (derived for metric rods).'),
  riserSupportIntervalMm: { sourceId: 'smacna-1995', reference: '§4.2.10', verified: true, note: 'Angles or channels at one- or two-storey intervals, 3.66–7.32 m.' },
  soffitMm: { sourceId: 'project-configuration', verified: false, note: 'Structure the rods hang from; empty = the pipe-routing ceiling limit.' },
  defaultConstruction: { sourceId: 'project-configuration', verified: false, note: 'Construction of new runs; a branch takes its parent\'s, a unit\'s own choice goes first.' },
  insulationChosen: { sourceId: 'project-configuration', verified: false, note: 'The project chose the construction of its new runs.' },
  nbrSupplyThicknessMm: practice('Typical specifications: 25 mm on supply in a conditioned ceiling void.'),
  nbrReturnThicknessMm: practice('Typical specifications: 19 mm on return in a conditioned ceiling void.'),
  nbrAdhesiveM2PerL: { sourceId: 'armacell-520', verified: true, note: '7–9 m² per litre with both faces glued (sheet); 8 is used.' },
  nbrWastePercent: practice('Cutting waste on the insulation sheet.'),
  insulationVoidTempC: practice('A ceiling space under a roof in a warm, humid climate: set the project\'s.'),
  insulationVoidRhPercent: practice('An unconditioned ceiling space; where it is vented to outdoors, take the outdoor air (ASHRAE ch. 23 works such spaces at 90 %).'),
  insulationOutdoorTempC: practice('Summer design dry bulb: set the project\'s (ASHRAE climatic design data).'),
  insulationOutdoorRhPercent: practice('With the design dry bulb, the design dew point: set the project\'s.'),
  insulationSupplyAirC: practice('Supply air off an air conditioner\'s coil.'),
  insulationReturnAirC: practice('Room air returning.'),
  nbrOutdoorThicknessMm: { sourceId: 'ashrae-ch23', reference: 'Table 1 (from Standard 90.1-2010)', verified: true, note: 'Cooling ducts outside the building, climate zone 1: supply R-6 (1.06 m²·K/W: 38 mm of NBR at 0.036 W/m·K, 40 mm stocked), return R-3.5.' },
  flexMaxLengthMm: { sourceId: 'institutional-specs', verified: true, note: 'SMACNA sets no maximum (S3.23: use the minimum length); institutional specifications cap runouts at 1.5–2.1 m.' },
  flexType: { sourceId: 'smacna-1995', reference: 'Fig. 3-7, S3.32–S3.34', verified: true, note: 'Your decision: insulated non-metallic (NM-IL) with draw bands.' },
  flexJacketMm: practice('Insulation on the flexible duct; 25 mm is the common NM-IL grade.'),
  terminalHangerWires: { sourceId: 'smacna-1995', reference: 'S3.40, Fig. 2-15', verified: true, note: 'Terminals on flex are supported independently: by the ceiling grid (default) or by their own wires.' },
  autoFrictionSupplyPaPerM: practice('Equal-friction sizing (method: ASHRAE Fundamentals ch. 21); 0.8 Pa/m (about 0.1 in. wg per 100 ft) is the commonly used low-pressure supply rate.'),
  autoFrictionReturnPaPerM: practice('Return sized a little lower than supply to keep the fan pressure down.'),
  autoMaxVelocityTrunkMs: { sourceId: 'ashrae-2023-ch49', reference: 'Table 8, rectangular, by RC and where the main runs', verified: true, note: 'Set from the design criteria; the default 5 m/s (a quiet main above an occupied space) applies when none are chosen.' },
  autoMaxVelocityBranchMs: { sourceId: 'ashrae-2023-ch49', reference: 'Table 8 note: branches at about 80 % of the main', verified: true, note: 'Set from the design criteria; default 4 m/s without them.' },
  autoMaxVelocityRunoutMs: { sourceId: 'ashrae-2023-ch49', reference: 'Table 8 note: final runouts at 50 % of the main or less', verified: true, note: 'Set from the design criteria; default 3 m/s without them.' },
  autoMaxNeckVelocitySupplyMs: { sourceId: 'ashrae-2023-ch49', reference: 'Table 9, supply outlet, by RC', verified: true, note: 'For use when the diffuser\'s own sound data is not known; the supplier\'s data replaces it.' },
  autoMaxNeckVelocityReturnMs: { sourceId: 'ashrae-2023-ch49', reference: 'Table 9, return opening, by RC', verified: true, note: 'For use when the grille\'s own sound data is not known; the supplier\'s data replaces it.' },
  designCriteria: { sourceId: 'ashrae-2023-ch49', reference: 'Tables 1, 8 and 9', verified: true, note: 'Room type → RC (Table 1) → main, branch and runout limits (Table 8) and neck limits (Table 9); RC 30 and 40 between Table 8\'s rows.' },
  autoDiffuserDropPa: practice('Placeholder terminal pressure drop until the supplier\'s data is entered.'),
  autoGrilleDropPa: practice('Placeholder terminal pressure drop until the supplier\'s data is entered.'),
  filterG4RatedDropPa: practice('Clean drop of a 25 mm G4 panel at the rated face velocity; the supplier\'s curve replaces it.'),
  filterM5RatedDropPa: practice('Clean drop of a 25 mm M5 panel (≈ MERV 8, the ASHRAE 62.1 §5.8 minimum upstream of a wet coil) at the rated face velocity.'),
  filterRatedVelocityMs: practice('Face velocity the clean drops are quoted at; the drop scales linearly with the grille\'s own face velocity.'),
  filterDesignFactor: practice('Mid-life allowance between the clean drop and the change-out drop.'),
  returnSupplyMinGapMm: practice('Keep a return inlet out of a supply outlet\'s primary jet so conditioned air does not go straight back to the unit (ASHRAE Fundamentals ch. 20 principle; the distance is practice).'),
  autoAssignWallPenaltyMm: practice('Auto-assign: a wall between a collar and a terminal costs this much duct (a sleeve and coordination).'),
  autoAssignOverloadMm: practice('Auto-assign: each terminal past a unit\'s fair share (by airflow) costs this much duct, so units share the room.'),
  farAssignmentExtraMm: practice('A far-served terminal: another unit in its room is nearer by more than this much duct. Keep it above the fair-share cost, so a balanced assignment is never flagged.'),
  farAssignmentRatio: practice('A far-served terminal: its own unit is more than this many times as far as the nearest one in its room.'),
  showAirSystems: { sourceId: 'project-configuration', verified: false, note: 'Display only.' },
  penetrationClearanceMm: practice('Gap round the duct (its insulation included) in a wall sleeve, packed with mineral wool and sealed.'),
  fireDamperPolicy: {
    sourceId: 'project-configuration', verified: false,
    note: 'The drawing\'s walls carry no fire rating: fire dampers go where the project\'s fire strategy puts them (none, masonry and concrete walls, or every wall), and each crossing can be set on its run.',
  },
  fireDamperSleeveExtensionMm: practice('Fire damper sleeve beyond each wall face for its breakaway connection; UL 555 installation instructions commonly allow up to 152 mm (6 in).'),
  autoRoundSizesMm: { sourceId: 'project-configuration', verified: false, note: 'Round sizes the fabricator stocks (spiral and flex); Ø560–Ø1000 follow the EN 1506 series for the mains of large units.' },
  autoReducerStepMm: practice('A trunk is reduced only for a worthwhile width change, not at every take-off.'),
  rectangularBranchEnd: practice('A rectangular branch ends in a square-to-round at its runout, or runs on into an end cap with a round side collar (spin-in and damper) for the runout: the fitter\'s choice, set per project.'),
  autoAngledOffsets: practice('A sideways step of a duct is made with two 45° elbows (else 60° or 30°: a mitred offset, SMACNA Fig. 2-7) where the legs either side leave room: shorter and much less pressure lost than two 90° elbows (ASHRAE fittings CR3-1, CD3-1).'),
  autoTidyDesigns: practice('A fitter feeds each diffuser from the nearest duct, its inlet facing the branch: a duct that goes past a diffuser and comes back to it, or round its box to an inlet facing away, is laid again from the duct beside it.'),
  autoCrossingRoomMm: practice('A pipe pair or drain needs about this much over a duct to cross it.'),
  voidHangerGapMm: practice('Threaded rod nuts, washers and the drop-in anchor take about 50 mm between the duct and the soffit (an insulated duct\'s rubber and 25 mm of air take the same).'),
  voidSpigotGapMm: practice('A runout leaving a main needs about 50 mm over the spigot it drops to, besides its bend.'),
  rectStepMm: practice('Rectangular duct is fabricated to round sizes: 50 mm steps are usual (25 for a fine fit, 100 for a short list of sizes).'),
  sizeSeries: practice('Metric: the fabricator\'s step and the EN 1506 round series. Inch: rectangular sides in even inches and the usual stocked round sizes (4–10 in by the inch, then by 2 in).'),
  autoExactTerminals: practice('The exact tree search grows as 3^k in time and 2^k in memory; above this many terminals only the layout candidates are sized (labelled, not exact).'),
  autoTimeBudgetMs: practice('A safety net far above what a design takes: past this time the optimiser stops searching and keeps the best verified design, and the result says so. Below it the same drawing gets the same design on any computer, however slow; set it lower only to have a quick answer that may differ.'),
  autoChooseSpigotSide: practice('A symmetric face throws the same pattern whichever side its plenum box is fed from; the optimiser picks the side the duct reaches best. Linear slots keep theirs.'),
  autoDuctCrossovers: practice('Mains are laid first and keep their level; a smaller duct crosses under one (over where only the upper room fits) with vertical offsets, 25 mm clear, flattened to the same area within 4 : 1 (never under 150 mm) where the void is short. Never through.'),
  defaultCollarEntry: practice('A side collar suits a shallow void; a top collar takes its runout from above (the flexible duct bending at a diameter or more, SMACNA S3.24) and needs room over the box.'),
  autoRoundMainStyles: { sourceId: 'smacna-1995', reference: 'Fig. 3-4 (p.3.11), Fig. 3-5 (p.3.12)', verified: true, note: 'Which of the SMACNA round-main fittings the optimiser may choose; it picks per branch by cost and loss.' },
  autoAllowWye: { sourceId: 'smacna-1995', reference: 'Fig. 3-5 (p.3.12)', verified: true, note: 'A round main may end in a wye.' },
  autoSizingMethod: practice('Constant friction (equal friction, ASHRAE Fundamentals ch. 21) is the usual design method and the default; the life-cycle optimum trades first cost against fan energy.'),
  autoNecksFollowAirflow: practice('A neck over its velocity cap is noisy; the next catalogue neck (and its flexible runout) keeps it within. Necks never shrink on their own: a smaller one is the designer\'s choice.'),
  econCurrency: { sourceId: 'project-configuration', verified: false, note: 'Currency of the rates below.' },
  econSheetPerKg: practice('Placeholder: galvanised coil price per kg; enter the supplier\'s.'),
  econFabricationRectPerM2: practice('Placeholder: rectangular duct fabrication (brake, seams, flanges) per m² of sheet.'),
  econFabricationSpiralPerM2: practice('Placeholder: spiral round duct is machine-made, cheaper per m² than rectangular.'),
  econFittingFactor: practice('Placeholder: a fitting\'s fabrication costs this multiple of a straight\'s per m².'),
  econInstallPerM2: practice('Placeholder: installation labour per m² of duct surface.'),
  econInsulationPerM2: practice('Placeholder: NBR sheet, adhesive and labour per m².'),
  econCladdingPerM2: practice('Placeholder: aluminium cladding over outdoor insulation, supplied and fixed, per m² (laps included).'),
  econFlexPerM: practice('Placeholder: insulated flexible duct per metre at Ø200, scaled by the diameter.'),
  econDamperEach: practice('Placeholder: volume damper at Ø200, scaled by the girth.'),
  econPenetrationEach: practice('Placeholder: a wall sleeve with its packing and sealant (builder\'s work and labour) at Ø200, scaled by the girth.'),
  econFireDamperEach: practice('Placeholder: a curtain fire damper in its sleeve at Ø200, scaled by the girth.'),
  econAccessDoorEach: practice('Placeholder: an access door (beside a fire damper, or in a duct\'s straight).'),
  econAttenuatorEach: practice('Placeholder: a 900 mm sound attenuator at Ø200, scaled by the girth and the length.'),
  econFilterEach: practice('Placeholder: a 25 mm filter panel in a filter return grille, supplied and fitted (the first set).'),
  econHangerEach: practice('Placeholder: a hanger (rods, bar or band, anchors, labour).'),
  econJointPerM: practice('Placeholder: a transverse joint per metre of its perimeter (flanges or sleeve, fasteners, sealant, labour).'),
  econSlabRaisePerM2: practice('Placeholder: a slab or roof raised, per m² of the floor under it and 100 mm up (walls, columns and cladding carried up; what it does to the structure is not priced).'),
  econCeilingPerM2: practice('Placeholder: a ceiling taken down and hung again lower (grid, hangers and labour), per m².'),
  econElectricityPerKWh: practice('Placeholder: electricity tariff.'),
  econHoursPerYear: practice('Placeholder: fan running hours a year.'),
  econFanEfficiency: practice('Placeholder: fan and motor efficiency of a small ducted unit.'),
  econLifeYears: practice('Placeholder: economic life of the ductwork.'),
  econDiscountPercent: practice('Placeholder: discount rate for the present worth of the energy.'),
  econEscalationPercent: practice('Placeholder: yearly rise of the energy price.'),
};

export const DUCT_SUPPORTED_PRESSURE_CLASSES_PA = [125, 250, 500] as const;

/** Settings a duct design does not depend on: display, and the air-system assignment and placement checks. */
export const DUCT_NON_DESIGN_SETTINGS: ReadonlySet<keyof DuctDesignSettings> = new Set<keyof DuctDesignSettings>([
  'showSizeTags', 'showJointTicks', 'showPieceMarks', 'showSupports', 'showAirSystems',
  'returnSupplyMinGapMm', 'autoAssignWallPenaltyMm', 'autoAssignOverloadMm', 'penetrationClearanceMm',
  'farAssignmentExtraMm', 'farAssignmentRatio',
  // Read when applied ducts are resized, never by a design or its preview.
  'autoNecksFollowAirflow',
  // How figures are shown: SI or IP.
  'unitSystem',
  // Who chose the construction, not which.
  'insulationChosen',
  // What the route assistant prices a raised slab and a re-hung ceiling by.
  'econSlabRaisePerM2', 'econCeilingPerM2',
]);

/** The round stock before Ø560–Ø1000 were added (October 2026): a project still on exactly it reads the current list. */
const PREVIOUS_ROUND_STOCK_MM: readonly number[] = [100, 125, 150, 160, 200, 250, 300, 315, 355, 400, 450, 500];

/** The settings a duct design depends on, as a stable key (a proposal is current while it is unchanged). */
export function ductDesignSettingsKey(settings: DuctDesignSettings): string {
  return JSON.stringify(Object.entries(settings).filter(([name]) => !DUCT_NON_DESIGN_SETTINGS.has(name as keyof DuctDesignSettings))
    .sort(([a], [b]) => a.localeCompare(b)));
}

// The document's duct settings, mirrored for engines that are not handed them
// (the pipe clash check plans ducts as obstacles). Defaults until set.
let activeDuctSettings: DuctDesignSettings | null = null;

export function getActiveDuctSettings(): DuctDesignSettings {
  if (!activeDuctSettings) activeDuctSettings = resolveDuctSettings({});
  return activeDuctSettings;
}

export function setActiveDuctSettings(settings: DuctDesignSettings): void {
  activeDuctSettings = settings;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  return finite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback;
}

/** The stocked round sizes, ascending; the list a project saved before the large sizes existed reads as today's. */
function resolveRoundStock(value: unknown, fallback: readonly number[]): number[] {
  if (!Array.isArray(value) || !value.every((size) => finite(size) && size >= 50 && size <= 2000)) return [...fallback];
  const sizes = [...new Set(value as number[])].sort((a, b) => a - b);
  const previous = sizes.length === PREVIOUS_ROUND_STOCK_MM.length && sizes.every((size, index) => size === PREVIOUS_ROUND_STOCK_MM[index]);
  return previous ? [...fallback] : sizes;
}

function resolveSheetStock(value: unknown): number[] {
  if (!Array.isArray(value)) return [...DEFAULT_SHEET_STOCK_MM];
  const sheets = [...new Set(value.filter((entry): entry is number => finite(entry) && entry > 0 && entry < 10))]
    .sort((a, b) => a - b);
  return sheets.length > 0 ? sheets : [...DEFAULT_SHEET_STOCK_MM];
}

/**
 * Drops invalid values field by field; a corrupt document never breaks the
 * planner. Pressure classes are kept as entered (the planner refuses the
 * unsupported ones explicitly rather than silently clamping them).
 */
/**
 * A saved document's duct settings. Three former defaults a document saved with
 * them did not choose, and take today's: 20 s, the time per unit until it decided
 * designs on a slow computer (a laptop on battery reached it); a 14° design
 * taper, until it made every collar's transition 1.7 to 1.9 m long, and left
 * units with no layout their collar had the room for; a 200 mm shortest make-up
 * piece, until the audit counted the joints stacked at each step. And bare new ducts,
 * the default until an air conditioner's came insulated: kept where the project chose
 * them (insulationChosen). The ducts already drawn stay as they are.
 */
export function savedDuctSettings(saved: Partial<DuctDesignSettings>): DuctDesignSettings {
  const { autoTimeBudgetMs, transitionTaperDeg, minMakeUpPieceMm, ...rest } = saved;
  return resolveDuctSettings({
    ...rest,
    ...(saved.insulationChosen === true ? {} : { defaultConstruction: 'gi-nbr' as const }),
    ...(autoTimeBudgetMs !== undefined && autoTimeBudgetMs !== 20000 ? { autoTimeBudgetMs } : {}),
    ...(transitionTaperDeg !== undefined && transitionTaperDeg !== 14 ? { transitionTaperDeg } : {}),
    ...(minMakeUpPieceMm !== undefined && minMakeUpPieceMm !== 200 ? { minMakeUpPieceMm } : {}),
  });
}

/**
 * The void's two gaps (mm): the hangers' under the soffit, and the runouts' over the terminals' spigots. Their defaults
 * where a settings object predates them (a scene's settings taken as saved, without resolveDuctSettings).
 */
export function ductVoidGaps(settings: Partial<Pick<DuctDesignSettings, 'voidHangerGapMm' | 'voidSpigotGapMm'>>): { hangerMm: number; spigotMm: number } {
  const finiteOr = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
  return {
    hangerMm: finiteOr(settings.voidHangerGapMm, DEFAULT_DUCT_SETTINGS.voidHangerGapMm),
    spigotMm: finiteOr(settings.voidSpigotGapMm, DEFAULT_DUCT_SETTINGS.voidSpigotGapMm),
  };
}

export function resolveDuctSettings(input?: Partial<DuctDesignSettings> | null): DuctDesignSettings {
  const raw = (input ?? {}) as Partial<Record<keyof DuctDesignSettings, unknown>>;
  const d = DEFAULT_DUCT_SETTINGS;
  const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
  return {
    gaugeMode: oneOf(raw.gaugeMode, ['smacna', 'longest-side'] as const, d.gaugeMode),
    supplyPressureClassPa: clampNumber(raw.supplyPressureClassPa, d.supplyPressureClassPa, 1, 10000),
    returnPressureClassPa: clampNumber(raw.returnPressureClassPa, d.returnPressureClassPa, 1, 10000),
    sectionLengthMm: clampNumber(raw.sectionLengthMm, d.sectionLengthMm, 300, 3000),
    minMakeUpPieceMm: clampNumber(raw.minMakeUpPieceMm, d.minMakeUpPieceMm, 50, 1000),
    availableSheetThicknessesMm: resolveSheetStock(raw.availableSheetThicknessesMm),
    jointSystem: oneOf(raw.jointSystem, ['auto', 'tdc', 'ductmate', 'angle-flange'] as const, d.jointSystem),
    washersPerBolt: Math.round(clampNumber(raw.washersPerBolt, d.washersPerBolt, 0, 4)),
    longitudinalSeam: oneOf(raw.longitudinalSeam, ['pittsburgh', 'snaplock'] as const, d.longitudinalSeam),
    coilWidthMm: clampNumber(raw.coilWidthMm, d.coilWidthMm, 600, 2000),
    elbowStyle: oneOf(raw.elbowStyle, ['auto', 'radius', 'square-vaned'] as const, d.elbowStyle),
    elbowCentrelineRatio: clampNumber(raw.elbowCentrelineRatio, d.elbowCentrelineRatio, 0.25, 3),
    elbowNeckMm: clampNumber(raw.elbowNeckMm, d.elbowNeckMm, 0, 300),
    vaneType: oneOf(raw.vaneType, ['auto', 'single-small', 'single-large', 'double-small', 'double-large'] as const, d.vaneType),
    transitionTaperDeg: clampNumber(raw.transitionTaperDeg, d.transitionTaperDeg, 5, 30),
    // Stricter than SMACNA is allowed; looser is not.
    transitionMaxDivergingIncludedDeg: clampNumber(raw.transitionMaxDivergingIncludedDeg, d.transitionMaxDivergingIncludedDeg, 10, TRANSITION_LIMITS.concentricDivergingIncludedDeg),
    transitionMaxConvergingIncludedDeg: clampNumber(raw.transitionMaxConvergingIncludedDeg, d.transitionMaxConvergingIncludedDeg, 10, TRANSITION_LIMITS.concentricConvergingIncludedDeg),
    transitionMaxEccentricDeg: clampNumber(raw.transitionMaxEccentricDeg, d.transitionMaxEccentricDeg, 5, TRANSITION_LIMITS.eccentricMaxDeg),
    aspectRatioAdvisory: clampNumber(raw.aspectRatioAdvisory, d.aspectRatioAdvisory, 2, 10),
    tapCollarMm: clampNumber(raw.tapCollarMm, d.tapCollarMm, 50, 400),
    vcdLengthMm: clampNumber(raw.vcdLengthMm, d.vcdLengthMm, 50, 600),
    tapWindowMarginMm: clampNumber(raw.tapWindowMarginMm, d.tapWindowMarginMm, 0, 300),
    roundSeam: oneOf(raw.roundSeam, ['spiral', 'longitudinal'] as const, d.roundSeam),
    roundVelocityBand: oneOf(raw.roundVelocityBand, ['low', 'medium', 'high'] as const, d.roundVelocityBand),
    roundSectionLengthMm: clampNumber(raw.roundSectionLengthMm, d.roundSectionLengthMm, 600, 6000),
    conicalFlareMm: clampNumber(raw.conicalFlareMm, d.conicalFlareMm, 0, 300),
    flexibleConnectorAtUnit: bool(raw.flexibleConnectorAtUnit, d.flexibleConnectorAtUnit),
    connectorFabricMm: clampNumber(raw.connectorFabricMm, d.connectorFabricMm, FAN_CONNECTOR.fabricOptionsMm[0], FAN_CONNECTOR.maxFabricMm),
    connectorMetalMm: clampNumber(raw.connectorMetalMm, d.connectorMetalMm, FAN_CONNECTOR.metalEdgeMm, 200),
    // Never looser than SMACNA: 3.05 m spacing (§4.2.8), rods within 152 mm of the side (Table 4-3M).
    hangerSpacingMm: clampNumber(raw.hangerSpacingMm, d.hangerSpacingMm, 600, SUPPORT_RULES.maxSpacingsMm[1]),
    hangerRodOffsetMm: clampNumber(raw.hangerRodOffsetMm, d.hangerRodOffsetMm, 15, SUPPORT_RULES.maxRodOffsetMm),
    trapezeOverhangMm: clampNumber(raw.trapezeOverhangMm, d.trapezeOverhangMm, 15, 200),
    hangerJointClearanceMm: clampNumber(raw.hangerJointClearanceMm, d.hangerJointClearanceMm, 0, 400),
    hangerFromUnitMm: clampNumber(raw.hangerFromUnitMm, d.hangerFromUnitMm, 50, SUPPORT_RULES.elbowMaxMm),
    minimumRod: oneOf(raw.minimumRod, ['M8', 'M10', 'M12', 'M16'] as const, d.minimumRod),
    riserSupportIntervalMm: clampNumber(raw.riserSupportIntervalMm, d.riserSupportIntervalMm, SUPPORT_RULES.riserIntervalMm[0], SUPPORT_RULES.riserIntervalMm[1]),
    soffitMm: raw.soffitMm === null || raw.soffitMm === undefined ? null : clampNumber(raw.soffitMm, 2900, 500, 30000),
    defaultConstruction: oneOf(raw.defaultConstruction, ['gi-bare', 'gi-nbr'] as const, d.defaultConstruction),
    insulationChosen: bool(raw.insulationChosen, d.insulationChosen),
    nbrSupplyThicknessMm: clampNumber(raw.nbrSupplyThicknessMm, d.nbrSupplyThicknessMm, 6, 50),
    nbrReturnThicknessMm: clampNumber(raw.nbrReturnThicknessMm, d.nbrReturnThicknessMm, 6, 50),
    nbrAdhesiveM2PerL: clampNumber(raw.nbrAdhesiveM2PerL, d.nbrAdhesiveM2PerL, 7, 9),
    nbrWastePercent: clampNumber(raw.nbrWastePercent, d.nbrWastePercent, 0, 50),
    insulationVoidTempC: clampNumber(raw.insulationVoidTempC, d.insulationVoidTempC, 5, 50),
    insulationVoidRhPercent: clampNumber(raw.insulationVoidRhPercent, d.insulationVoidRhPercent, 10, 98),
    insulationOutdoorTempC: clampNumber(raw.insulationOutdoorTempC, d.insulationOutdoorTempC, -30, 55),
    insulationOutdoorRhPercent: clampNumber(raw.insulationOutdoorRhPercent, d.insulationOutdoorRhPercent, 10, 98),
    insulationSupplyAirC: clampNumber(raw.insulationSupplyAirC, d.insulationSupplyAirC, 2, 30),
    insulationReturnAirC: clampNumber(raw.insulationReturnAirC, d.insulationReturnAirC, 5, 35),
    nbrOutdoorThicknessMm: clampNumber(raw.nbrOutdoorThicknessMm, d.nbrOutdoorThicknessMm, 6, 50),
    flexMaxLengthMm: clampNumber(raw.flexMaxLengthMm, d.flexMaxLengthMm, 300, 3000),
    flexType: oneOf(raw.flexType, ['nm-il', 'nm-un', 'm-un'] as const, d.flexType),
    flexJacketMm: clampNumber(raw.flexJacketMm, d.flexJacketMm, 0, 75),
    terminalHangerWires: bool(raw.terminalHangerWires, d.terminalHangerWires),
    autoFrictionSupplyPaPerM: clampNumber(raw.autoFrictionSupplyPaPerM, d.autoFrictionSupplyPaPerM, 0.2, 3),
    autoFrictionReturnPaPerM: clampNumber(raw.autoFrictionReturnPaPerM, d.autoFrictionReturnPaPerM, 0.2, 3),
    autoMaxVelocityTrunkMs: clampNumber(raw.autoMaxVelocityTrunkMs, d.autoMaxVelocityTrunkMs, 1, 12),
    autoMaxVelocityBranchMs: clampNumber(raw.autoMaxVelocityBranchMs, d.autoMaxVelocityBranchMs, 1, 10),
    autoMaxVelocityRunoutMs: clampNumber(raw.autoMaxVelocityRunoutMs, d.autoMaxVelocityRunoutMs, 1, 8),
    autoMaxNeckVelocitySupplyMs: clampNumber(raw.autoMaxNeckVelocitySupplyMs, d.autoMaxNeckVelocitySupplyMs, 1, 8),
    autoMaxNeckVelocityReturnMs: clampNumber(raw.autoMaxNeckVelocityReturnMs, d.autoMaxNeckVelocityReturnMs, 1, 8),
    autoDiffuserDropPa: clampNumber(raw.autoDiffuserDropPa, d.autoDiffuserDropPa, 0, 150),
    autoGrilleDropPa: clampNumber(raw.autoGrilleDropPa, d.autoGrilleDropPa, 0, 150),
    filterG4RatedDropPa: clampNumber(raw.filterG4RatedDropPa, d.filterG4RatedDropPa, 0, 500),
    filterM5RatedDropPa: clampNumber(raw.filterM5RatedDropPa, d.filterM5RatedDropPa, 0, 500),
    filterRatedVelocityMs: clampNumber(raw.filterRatedVelocityMs, d.filterRatedVelocityMs, 0.5, 5),
    filterDesignFactor: clampNumber(raw.filterDesignFactor, d.filterDesignFactor, 1, 3),
    returnSupplyMinGapMm: clampNumber(raw.returnSupplyMinGapMm, d.returnSupplyMinGapMm, 0, 10000),
    autoAssignWallPenaltyMm: clampNumber(raw.autoAssignWallPenaltyMm, d.autoAssignWallPenaltyMm, 0, 100000),
    autoAssignOverloadMm: clampNumber(raw.autoAssignOverloadMm, d.autoAssignOverloadMm, 0, 100000),
    farAssignmentExtraMm: clampNumber(raw.farAssignmentExtraMm, d.farAssignmentExtraMm, 0, 100000),
    farAssignmentRatio: clampNumber(raw.farAssignmentRatio, d.farAssignmentRatio, 1, 10),
    showAirSystems: bool(raw.showAirSystems, d.showAirSystems),
    penetrationClearanceMm: clampNumber(raw.penetrationClearanceMm, d.penetrationClearanceMm, 0, 150),
    fireDamperPolicy: oneOf(raw.fireDamperPolicy, ['none', 'structural', 'all'] as const, d.fireDamperPolicy),
    // At least the joint margin either side, at most what UL 555 installations allow (6 in).
    fireDamperSleeveExtensionMm: clampNumber(raw.fireDamperSleeveExtensionMm, d.fireDamperSleeveExtensionMm, 50, 152),
    autoRoundSizesMm: resolveRoundStock(raw.autoRoundSizesMm, d.autoRoundSizesMm),
    autoReducerStepMm: clampNumber(raw.autoReducerStepMm, d.autoReducerStepMm, 0, 500),
    autoAngledOffsets: bool(raw.autoAngledOffsets, d.autoAngledOffsets),
    autoTidyDesigns: bool(raw.autoTidyDesigns, d.autoTidyDesigns),
    rectangularBranchEnd: oneOf(raw.rectangularBranchEnd, ['square-to-round', 'end-cap-collar'] as const, d.rectangularBranchEnd),
    autoCrossingRoomMm: clampNumber(raw.autoCrossingRoomMm, d.autoCrossingRoomMm, 0, 500),
    voidHangerGapMm: clampNumber(raw.voidHangerGapMm, d.voidHangerGapMm, 0, 300),
    voidSpigotGapMm: clampNumber(raw.voidSpigotGapMm, d.voidSpigotGapMm, 0, 300),
    rectStepMm: raw.rectStepMm === 25 || raw.rectStepMm === 50 || raw.rectStepMm === 100 ? raw.rectStepMm : d.rectStepMm,
    sizeSeries: oneOf(raw.sizeSeries, ['metric', 'imperial'] as const, d.sizeSeries),
    autoExactTerminals: Math.round(clampNumber(raw.autoExactTerminals, d.autoExactTerminals, 1, 10)),
    autoTimeBudgetMs: Math.round(clampNumber(raw.autoTimeBudgetMs, d.autoTimeBudgetMs, 1000, MAX_TIME_BUDGET_MS)),
    autoChooseSpigotSide: bool(raw.autoChooseSpigotSide, d.autoChooseSpigotSide),
    autoDuctCrossovers: bool(raw.autoDuctCrossovers, d.autoDuctCrossovers),
    defaultCollarEntry: oneOf(raw.defaultCollarEntry, ['side', 'top'] as const, d.defaultCollarEntry),
    autoRoundMainStyles: Array.isArray(raw.autoRoundMainStyles)
      ? [...new Set((raw.autoRoundMainStyles as unknown[]).filter((style): style is DuctRoundMainTapStyle => (ROUND_MAIN_TAP_STYLES as readonly unknown[]).includes(style)))]
      : [...d.autoRoundMainStyles],
    autoAllowWye: bool(raw.autoAllowWye, d.autoAllowWye),
    autoSizingMethod: oneOf(raw.autoSizingMethod, ['life-cycle', 'constant-friction'] as const, d.autoSizingMethod),
    autoNecksFollowAirflow: bool(raw.autoNecksFollowAirflow, d.autoNecksFollowAirflow),
    unitSystem: oneOf(raw.unitSystem, ['si', 'ip'] as const, d.unitSystem),
    designCriteria: raw.designCriteria === undefined ? d.designCriteria : readDesignCriteria(raw.designCriteria),
    econCurrency: typeof raw.econCurrency === 'string' && /^[A-Za-z]{3}$/.test(raw.econCurrency) ? raw.econCurrency.toUpperCase() : d.econCurrency,
    econSheetPerKg: clampNumber(raw.econSheetPerKg, d.econSheetPerKg, 0, 1e4),
    econFabricationRectPerM2: clampNumber(raw.econFabricationRectPerM2, d.econFabricationRectPerM2, 0, 1e5),
    econFabricationSpiralPerM2: clampNumber(raw.econFabricationSpiralPerM2, d.econFabricationSpiralPerM2, 0, 1e5),
    econFittingFactor: clampNumber(raw.econFittingFactor, d.econFittingFactor, 1, 10),
    econInstallPerM2: clampNumber(raw.econInstallPerM2, d.econInstallPerM2, 0, 1e5),
    econInsulationPerM2: clampNumber(raw.econInsulationPerM2, d.econInsulationPerM2, 0, 1e5),
    econCladdingPerM2: clampNumber(raw.econCladdingPerM2, d.econCladdingPerM2, 0, 1e5),
    econFlexPerM: clampNumber(raw.econFlexPerM, d.econFlexPerM, 0, 1e5),
    econDamperEach: clampNumber(raw.econDamperEach, d.econDamperEach, 0, 1e6),
    econPenetrationEach: clampNumber(raw.econPenetrationEach, d.econPenetrationEach, 0, 1e6),
    econFireDamperEach: clampNumber(raw.econFireDamperEach, d.econFireDamperEach, 0, 1e6),
    econAccessDoorEach: clampNumber(raw.econAccessDoorEach, d.econAccessDoorEach, 0, 1e6),
    econAttenuatorEach: clampNumber(raw.econAttenuatorEach, d.econAttenuatorEach, 0, 1e6),
    econFilterEach: clampNumber(raw.econFilterEach, d.econFilterEach, 0, 1e6),
    econHangerEach: clampNumber(raw.econHangerEach, d.econHangerEach, 0, 1e6),
    econJointPerM: clampNumber(raw.econJointPerM, d.econJointPerM, 0, 1e5),
    econSlabRaisePerM2: clampNumber(raw.econSlabRaisePerM2, d.econSlabRaisePerM2, 0, 1e5),
    econCeilingPerM2: clampNumber(raw.econCeilingPerM2, d.econCeilingPerM2, 0, 1e5),
    econElectricityPerKWh: clampNumber(raw.econElectricityPerKWh, d.econElectricityPerKWh, 0, 1e3),
    econHoursPerYear: clampNumber(raw.econHoursPerYear, d.econHoursPerYear, 0, 8760),
    econFanEfficiency: clampNumber(raw.econFanEfficiency, d.econFanEfficiency, 0.05, 0.95),
    econLifeYears: Math.round(clampNumber(raw.econLifeYears, d.econLifeYears, 1, 60)),
    econDiscountPercent: clampNumber(raw.econDiscountPercent, d.econDiscountPercent, 0, 50),
    econEscalationPercent: clampNumber(raw.econEscalationPercent, d.econEscalationPercent, -10, 50),
    showSizeTags: bool(raw.showSizeTags, d.showSizeTags),
    showJointTicks: bool(raw.showJointTicks, d.showJointTicks),
    showPieceMarks: bool(raw.showPieceMarks, d.showPieceMarks),
    showSupports: bool(raw.showSupports, d.showSupports),
  };
}
