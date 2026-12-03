/**
 * Plain words for every design check: a short title and the service it belongs to, so the drawing's markers and the
 * Design checks panel never show a raw code ("DU_SUPPORT_RULE", "diameter-mismatch"). A code missing here is still
 * shown as words (checkTitle's fallback), never as a code.
 *
 * `scope: 'project'` marks a fact about the project rather than about the element it is raised on (the branch-kit
 * catalogue not being loaded is the same on every kit): such a check is one entry in the list and no marker.
 */
export type CheckService = 'refrigerant' | 'ducts' | 'drains' | 'equipment' | 'building' | 'general';

export interface CheckCatalogEntry {
  title: string;
  service: CheckService;
  scope?: 'project';
}

const R = (title: string, scope?: 'project'): CheckCatalogEntry => ({ title, service: 'refrigerant', ...(scope ? { scope } : {}) });
const D = (title: string): CheckCatalogEntry => ({ title, service: 'ducts' });
const C = (title: string): CheckCatalogEntry => ({ title, service: 'drains' });
const E = (title: string): CheckCatalogEntry => ({ title, service: 'equipment' });

export const DESIGN_CHECK_CATALOG: Readonly<Record<string, CheckCatalogEntry>> = {
  // Refrigerant (VRF rules).
  'bend-radius': R('Bend tighter than allowed'),
  BRANCH_PROFILE: R('Branch-kit catalogue not loaded', 'project'),
  BRANCH_TILT: R('Branch kit not level'),
  'branch-model-invalid': R('Wrong branch-kit model'),
  'branch-model-recommendation': R('Another branch-kit model suits better'),
  'calculated-length': R('Pipe length'),
  'degenerate-run': R('Pipe run with no length'),
  'degenerate-segment': R('Pipe segment with no length'),
  'diameter-mismatch': R('Reducer needed at a connection'),
  'disconnected-subgraph': R('Pipes not joined to the system'),
  'duplicate-port-connection': R('Two pipes on one port'),
  ELBOW_CLEARANCE: R('Elbow too close to a fitting'),
  ELEVATION_LOW_POCKET: R('Low pocket in the pipe'),
  ELEVATION_REVERSAL: R('Pipe goes up and down'),
  DRAIN_CROSSING: R('Pipe raised over a drain'),
  OWN_LEVEL_BRANCH: R('Branch on a level of its own'),
  EQ_LENGTH: R('Total pipe length over the limit'),
  FLOW_DIR: R('Flow direction reversed'),
  HEADER_LEVEL: R('Header outlets not level'),
  INDOOR_BRANCH_LENGTH: R('Indoor unit too far from its branch'),
  INSULATION: R('Pipe insulation missing'),
  'invalid-network-cycle': R('Pipes form a loop'),
  JOINT_SPACING: R('Branch too close to a fitting'),
  LEGACY_ELEVATION_BYPASS: R('Old-style level bypass'),
  NETWORK_ELEVATION_LOW_POCKET: R('Low pocket across several runs'),
  NETWORK_ELEVATION_REVERSAL: R('Path goes up and down'),
  NO_SAG_TRAP: R('Sag or U-trap in the pipe'),
  NO_TEE: R('Plain tee in the refrigerant network'),
  'open-equipment-port': R('Unit port not connected'),
  PIPE_SIZE: R('Pipe size wrong for its load'),
  'pipe-clash': R('Pipes too close together'),
  'pipe-kind-incompatible': R('Pipe type does not fit the port'),
  'pipe-pair-direction': R('Gas and liquid run different ways'),
  'pipe-pair-separation': R('Gas–liquid spacing differs from the setting'),
  PORT_STUB: R('Straight at the unit port too short'),
  'port-system-mismatch': R('Port belongs to another system'),
  REFRIGERANT_BELOW_CEILING: R('Refrigerant below the ceiling'),
  SLOPE: R('Gas line slope too shallow'),
  STRAIGHT_AFTER: R('Too little straight after a branch'),
  STRAIGHT_BEFORE: R('Too little straight before a branch'),
  VALIDATION_ENGINE: R('Refrigerant checks could not run'),
  VERT_SEP: R('Height difference over the limit'),
  'zero-length-segment': R('Zero-length pipe segment'),
  ACCESSORY_FIT: R('Accessory does not fit'),
  CIRCUIT: R('Refrigerant circuit'),
  refrigerant: R('Refrigerant route'),
  'connection-orientation': R('Connection faces the wrong way'),
  'connection-position': R('Connection in the wrong place'),

  // Outdoor and indoor equipment.
  CONNECTION_RATIO: E('Outdoor unit capacity out of range'),
  INDOOR_UNIT_COUNT: E('Too many indoor units on the system'),

  // Condensate drains.
  CD_ADVERSE_FALL: C('Drain rises against the flow'),
  CD_AIR_BREAK: C('No air break at the gully'),
  CD_AIR_VENT: C('Pumped main needs an air vent'),
  CD_CLASH: C('Drain clashes with a refrigerant pipe'),
  CD_ENGINE: C('Drain checks could not run'),
  CD_ENVELOPE: C('Drain below the ceiling'),
  CD_FALL_MIN: C('Drain fall too shallow'),
  CD_JOIN_FROM_TOP: C('Branch joins below the main’s crown'),
  CD_FITTING_GAP: C('Drain fittings too close for a pipe'),
  CD_OPEN_END: C('Drain ends open'),
  CD_PUMP_LIFT: C('Lift beyond the pump’s head'),
  CD_RUN_LENGTH: C('Long horizontal drain'),
  CD_SIZE_CAPACITY: C('Drain too small for its load'),
  CD_SIZE_DECREASE: C('Drain gets smaller downstream'),
  CD_STALE: C('Drain lost a unit or an outlet'),
  CD_TRAP: C('Trap missing'),
  CD_UNCONNECTED_UNIT: C('Unit has no drain'),
  drainage: C('Drain route'),

  // Ducts.
  DU_ASPECT_RATIO: D('Very flat duct (aspect ratio)'),
  DU_AUTO_AIRFLOW: D('Terminal airflows differ from the unit’s'),
  DU_AUTO_BARE: D('Laid bare: no insulated layout'),
  DU_AUTO_BEHIND_COLLAR: D('Terminal behind the collar'),
  DU_AUTO_CONNECTED: D('Terminal already ducted'),
  DU_AUTO_DOUBLE_BACK: D('Duct doubles back'),
  DU_AUTO_ESP: D('Ducts need more pressure than the unit gives'),
  DU_AUTO_FAN_OUTLET: D('Short straight off the fan'),
  DU_AUTO_LAYOUT: D('Whole layout searched at once'),
  DU_AUTO_LAYOUT_FEWER: D('Whole layout with fewer faults'),
  DU_AUTO_NO_DATA: D('Unit has no airflow data'),
  DU_AUTO_NO_LAYOUT: D('No duct layout fits'),
  DU_AUTO_NO_PORT: D('Unit not in the drawing'),
  DU_AUTO_OCCUPIED: D('Collar already has a duct'),
  DU_AUTO_PLAIN_TRUNK: D('Plain trunk: a take-off for each terminal'),
  DU_AUTO_RUNOUT: D('Runout kept at the neck size'),
  DU_AUTO_SHAPE: D('Duct shape'),
  DU_AUTO_SPIGOT: D('Spigot turned'),
  DU_AUTO_TRUNK_VELOCITY: D('Main faster than its limit'),
  DU_AUTO_VOID: D('Little room under the soffit'),
  DU_AUTO_WALL: D('Wall in the way'),
  DU_AUTO_WHY: D('Why a terminal was not reached'),
  DU_AUTO_WINDING: D('Long winding duct'),
  DU_BRANCH_DIRECTION: D('Branch leaves at an angle'),
  DU_CLASH: D('Duct clash (through a duct, a pipe, a terminal or equipment)'),
  DU_CROSS_BREAK: D('Cross-break the wide sides'),
  DU_DOUBLE_BACK: D('Duct doubles back'),
  DU_ELBOW_RADIUS: D('Elbow tighter than SMACNA allows'),
  DU_ENGINE: D('Duct checks could not run'),
  DU_FLEX_BEND: D('Flexible runout bent too tight'),
  DU_FLEX_DROP: D('Flexible runout drop needs support'),
  DU_FLEX_LENGTH: D('Flexible runout too long'),
  DU_INSULATION_ROOM: D('No room for its insulation'),
  DU_INSULATION_THIN: D('Insulation too thin to stay dry'),
  DU_FLEX_SIZE: D('Runout size differs from the spigot'),
  DU_FLEX_TURN: D('Runout loops round its terminal'),
  DU_HARD_WAY_ELBOW: D('Elbow bends the hard way'),
  DU_INLINE_CLASH: D('Inline item lost its leg'),
  DU_INTERMEDIATE_REINF: D('Intermediate reinforcement'),
  DU_LEG_TOO_SHORT: D('Leg too short for the turn'),
  DU_MOUTH_APPROX: D('Unit collars approximate'),
  DU_OPEN_END: D('Branch starts open'),
  DU_PENETRATION_ANGLE: D('Wall crossing not square'),
  DU_PENETRATION_EXTERIOR: D('Duct through an exterior wall'),
  DU_PENETRATION_FITTING: D('Fitting inside a wall'),
  DU_PENETRATION_FLEX: D('Flexible duct through a wall'),
  DU_PENETRATION_JOINT: D('Joint inside a wall'),
  DU_PLENUM_SIZE: D('Plenum smaller than its duct'),
  DU_ROOF_PENETRATION: D('Duct through the roof'),
  DU_ROOM_RETURN_PATH: D('Room has no return'),
  DU_SERVICE_MISMATCH: D('Terminal on the wrong service'),
  DU_SHORT_CIRCUIT: D('Return too close to a supply'),
  DU_SIZE_ANCHOR: D('Take-off no longer fits'),
  DU_SIZE_CAPPED: D('Duct size capped'),
  DU_SIZE_LOCKED: D('Take-off does not fit a locked main'),
  DU_SIZE_NECK: D('No straight for the neck step'),
  DU_SIZE_NECK_GROWN: D('Terminal neck enlarged'),
  DU_SIZE_NECK_KEPT: D('Terminal neck too small'),
  DU_SIZE_OFF_RULE: D('Duct narrower than the sizing rule'),
  DU_SIZE_SYSTEM: D('System sizing failed'),
  DU_SIZE_TAKEOFF: D('Take-off becomes a spin-in'),
  DU_SIZE_VELOCITY: D('Velocity limit sizes the main'),
  DU_SIZE_VOID: D('Duct too deep for the ceiling void'),
  DU_SLOPED_LEG: D('Riser turns back on itself'),
  DU_SOFFIT: D('No room to hang the duct'),
  DU_SPIGOT_CLASH: D('Plenum spigots too close'),
  DU_SPLIT_INCOMPLETE: D('Split not finished'),
  DU_SPLIT_SIZE: D('Split right after a riser'),
  DU_STALE: D('Duct lost its unit'),
  DU_SUPPORT_LOAD: D('Hanger load beyond the table'),
  DU_SUPPORT_RULE: D('No hanger position near a fitting'),
  DU_SYSTEM_AIRFLOW: D('Air system airflow differs from the unit’s'),
  DU_SYSTEM_FAR: D('Terminal served by a far unit'),
  DU_SYSTEM_MISMATCH: D('Terminal ducted from another unit'),
  DU_SYSTEM_NO_COLLAR: D('Unit has no collar for this service'),
  DU_TAP_CLASH: D('Wrong tap on a round main'),
  DU_TAP_TOO_BIG: D('Branch too big for its main'),
  DU_TEE_LONG: D('Tee longer than a stock section'),
  DU_TERMINAL_ALIGN: D('Duct does not meet the terminal square'),
  DU_TERMINAL_APPROACH: D('Terminal fed from behind'),
  DU_TERMINAL_NOT_DUCTED: D('Terminal not ducted yet'),
  DU_TERMINAL_SIZE: D('Run size differs from the terminal'),
  DU_TERMINAL_UNASSIGNED: D('Terminal not in an air system'),
  DU_TERMINAL_VELOCITY: D('Terminal neck velocity high'),
  DU_TOP_COLLAR_VOID: D('No room above a top collar'),
  DU_TRANSITION_ANGLE: D('Transition too steep'),
  DU_TURN_BACK: D('Duct turns back on itself'),
  DU_VANE_SPAN: D('Turning vanes too long'),

  // The building.
  BUILDING_WALL_LOW: { title: 'Walls stop below the soffit', service: 'building', scope: 'project' },
  BUILDING_UNIT_FIT: { title: 'Unit does not fit the ceiling void', service: 'building' },
  BUILDING_UNIT_OFF: { title: 'Unit not seated in the ceiling', service: 'building' },
  BUILDING_IN_STRUCTURE: { title: 'Service inside the slab or roof', service: 'building' },
  BUILDING_LIFT_SPACE: { title: 'Service in the space over the ceiling', service: 'building' },
  BUILDING_PITCH_LOW: { title: 'Roof pitched under its covering\'s minimum', service: 'building', scope: 'project' },
  BUILDING_CEILING_HIGH: { title: 'Ceiling at or above the slab or roof', service: 'building', scope: 'project' },
  'solid-clash': { title: 'Services clash', service: 'general' },
  ROUTE_UNCHECKED: { title: 'Route could not be checked', service: 'general' },

  // Packaged, rooftop and split units (packaged/packagedChecks.ts).
  PK_ISOLATOR_LOAD: E('Isolators over their rating'),
  PK_ISOLATOR_WEIGHT: E('Isolators not chosen by load (no weight)'),
  PK_CLEARANCE: E('Run through a unit\'s clearance'),
  PK_TRAP_DEPTH: C('Trap shallower than the fan needs'),
  PK_DRAIN_OUTLET: C('Drain to a proposed outlet'),
  SPLIT_UNPAIRED: E('Split unit without its partner'),
  SPLIT_NO_LINES: R('Split system without its refrigerant lines'),
  SPLIT_LINE_ENDS: R('Split line without its units'),
  SPLIT_LINE_LENGTH: R('Split lines beyond the maker\'s table'),
  SPLIT_LINE_RISE: R('Condensing unit too high above its air handler'),
  SPLIT_LINE_LIFT: R('Air handler too high above its condensing unit'),
  SPLIT_LINE_SIZE: R('Split line not the maker\'s size'),
};

const ACRONYMS = new Set(['VRF', 'ESP', 'BOD', 'IL']);

/** A code as words: "DU_TERMINAL_UNASSIGNED" → "Terminal unassigned", "diameter-mismatch" → "Diameter mismatch". */
export function codeAsWords(code: string): string {
  const words = code.replace(/^(DU|CD)_/, '').split(/[_\-\s]+/).filter(Boolean)
    .map((word) => (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : word.toLowerCase()));
  const sentence = words.join(' ');
  return sentence ? sentence.charAt(0).toUpperCase() + sentence.slice(1) : code;
}

/** The service a code belongs to, from the catalogue, else from its prefix. */
export function checkService(code: string): CheckService {
  const entry = DESIGN_CHECK_CATALOG[code];
  if (entry) return entry.service;
  if (code.startsWith('DU_')) return 'ducts';
  if (code.startsWith('CD_')) return 'drains';
  if (code.startsWith('BUILDING_')) return 'building';
  if (/pipe|port|branch|refrigerant|elevation|header|straight|insulation/i.test(code)) return 'refrigerant';
  return 'general';
}

export function checkTitle(code: string): string {
  return DESIGN_CHECK_CATALOG[code]?.title ?? codeAsWords(code);
}

/** Whether the check states a fact about the project (one list entry, no markers), not about its element. */
export function isProjectWideCheck(code: string): boolean {
  return DESIGN_CHECK_CATALOG[code]?.scope === 'project';
}

export const CHECK_SERVICE_TITLES: Readonly<Record<CheckService, string>> = {
  refrigerant: 'Refrigerant',
  ducts: 'Ducts',
  drains: 'Drains',
  equipment: 'Equipment',
  building: 'Building',
  general: 'General',
};
