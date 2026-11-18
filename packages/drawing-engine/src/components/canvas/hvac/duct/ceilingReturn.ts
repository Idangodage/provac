/**
 * A unit's return air through the ceiling void (a plenum return): its return grilles open into the void, the void
 * carries the air back to the unit's return opening, and no return duct is laid. A choice per unit (`returnAir` on the
 * unit; absent = ducted), made in the unit panel or from Auto route's result where a ducted return has no layout (the
 * user's IntelliPak-50 hall, 17 November 2026: in a 920 mm void a return main could not cross the supply's).
 *
 * PURE.
 */
import type { HvacElement, Room } from '../../../../types';

import { analyseAirSystems } from './ductAirSystems';
import { readDuctTerminalSpec, terminalEnvelope, terminalPressureDropPa, type DuctTerminalSpec, type TerminalDropSettings } from './ductTerminals';
import { isDuctElement, readDuctRunSpec } from './ductTypes';

/** The void's own share of the return path (Pa, practice: a ceiling plenum's low velocities and its openings). */
export const CEILING_RETURN_VOID_PA = 10;

/** Whether a unit's return air comes back through the ceiling void (its choice; absent = ducted). */
export function returnsThroughCeiling(unit: Pick<HvacElement, 'properties'>): boolean {
  return unit.properties?.returnAir === 'ceiling';
}

/** A return grille open to the ceiling void (no box, no spigot), or ducted again (its box back); its face stays put. */
export function withOpenToVoid(element: HvacElement, open: boolean): HvacElement {
  const spec = readDuctTerminalSpec(element);
  if (!spec || spec.service !== 'return' || Boolean(spec.openToVoid) === open) return element;
  const { openToVoid: _was, ...raw } = (element.properties.terminal ?? {}) as Record<string, unknown>;
  const next: HvacElement = { ...element, properties: { ...element.properties, terminal: open ? { ...raw, openToVoid: true } : raw } };
  return { ...next, height: terminalEnvelope(readDuctTerminalSpec(next)!).heightMm };
}

/** Whether a unit's return collar has a duct on it. */
export function returnDucted(scene: readonly HvacElement[], unitId: string): boolean {
  return scene.some((element) => {
    if (!isDuctElement(element)) return false;
    const spec = readDuctRunSpec(element);
    return spec?.service === 'return' && spec.start.kind === 'unit-port' && spec.start.unitId === unitId;
  });
}

/**
 * The change that sends a unit's return air through the ceiling void (`on`), or back to ducts: the unit's choice, and
 * its air system's return grilles open to the void (or given their boxes back). Refused while its return collar has a
 * duct on it: nothing is removed unasked.
 */
export function ceilingReturnChange(
  scene: readonly HvacElement[], rooms: ReadonlyArray<Pick<Room, 'id' | 'vertices'>>, unitId: string, on: boolean,
): { updates: HvacElement[]; refused: string | null } {
  const unit = scene.find((element) => element.id === unitId);
  if (!unit) return { updates: [], refused: 'The unit is no longer in the drawing.' };
  if (returnsThroughCeiling(unit) === on) return { updates: [], refused: on ? 'Its return air goes through the ceiling already.' : 'Its return is ducted already.' };
  if (on && returnDucted(scene, unitId)) {
    return { updates: [], refused: 'Its return collar has a duct on it: delete the return ducts first, then its return goes through the ceiling void.' };
  }
  const system = analyseAirSystems(scene, rooms).systems.find((entry) => entry.unit.id === unitId);
  const grilles = (system?.return.members ?? []).map((member) => member.terminal);
  const changed = grilles.map((grille) => withOpenToVoid(grille, on)).filter((next, index) => next !== grilles[index]);
  // (Said both ways, never deleted: the store merges a unit's properties.)
  return { updates: [{ ...unit, properties: { ...unit.properties, returnAir: on ? 'ceiling' : 'ducted' } }, ...changed], refused: null };
}

/** The return path through the ceiling void: its grilles' largest drop at their airflow, and the void's share (Pa). */
export function ceilingReturnPa(
  grilles: ReadonlyArray<{ spec: Pick<DuctTerminalSpec, 'kind' | 'service' | 'faceWidthMm' | 'faceDepthMm' | 'filter'>; airflowM3h: number }>,
  settings: TerminalDropSettings,
): number {
  return Math.max(0, ...grilles.map((grille) => terminalPressureDropPa(grille.spec, grille.airflowM3h, settings))) + CEILING_RETURN_VOID_PA;
}

/** What a unit's result says of its return through the ceiling void. */
export function ceilingReturnNote(grilles: number, pressurePa: number): string {
  const what = grilles ? `${grilles} return grille${grilles === 1 ? '' : 's'} open to it` : 'no return grilles drawn yet';
  return `Return through the ceiling void: ${what}, no return ducts (about ${Math.round(pressurePa)} Pa on the fan). `
    + 'The void carries return air: its materials and fittings must suit a return-air plenum (check the local code).';
}
