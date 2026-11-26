/**
 * Whether a unit's new ducts are insulated: the unit's own choice (`properties.ductInsulation`, so it is undone, copied
 * and saved with the unit), else the project's (`defaultConstruction`). The ducts already drawn carry their own.
 */
import type { HvacElement } from '../../../../types';

import type { DuctDesignSettings } from './ductSettings';
import { readDuctRunSpec } from './ductTypes';

export type UnitInsulation = 'nbr' | 'bare';

/** A unit's own choice; null: the project's. */
export function readUnitInsulation(unit: Pick<HvacElement, 'properties'> | null | undefined): UnitInsulation | null {
  const value = unit?.properties?.ductInsulation;
  return value === 'nbr' || value === 'bare' ? value : null;
}

const BY_CHOICE = new WeakMap<DuctDesignSettings, DuctDesignSettings>();

/**
 * The settings with new ducts insulated or bare; null: as the settings say. The same object comes back for the same
 * settings and choice, so caches keyed by the settings stay warm.
 */
export function settingsWithInsulation(settings: DuctDesignSettings, choice: UnitInsulation | null): DuctDesignSettings {
  if (choice === null || (choice === 'nbr') === (settings.defaultConstruction === 'gi-nbr')) return settings;
  let other = BY_CHOICE.get(settings);
  if (!other) BY_CHOICE.set(settings, (other = { ...settings, defaultConstruction: choice === 'nbr' ? 'gi-nbr' : 'gi-bare' }));
  return other;
}

/**
 * The settings to design ducts again by, as the ducts they replace are made: insulated if any of them is (at their
 * thickness, the thickest of each service), else bare. Ducts stay as they were drawn until their insulation is changed.
 */
export function settingsLikeRuns(settings: DuctDesignSettings, runs: readonly HvacElement[]): DuctDesignSettings {
  const specs = runs.flatMap((run) => {
    const spec = readDuctRunSpec(run);
    return spec && !spec.legacy && spec.construction !== 'pid' ? [spec] : [];
  });
  if (!specs.length) return settings;
  const insulated = specs.filter((spec) => spec.construction === 'gi-nbr');
  if (!insulated.length) return settingsWithInsulation(settings, 'bare');
  const thickest = (service: 'supply' | 'return') => Math.max(0, ...insulated.filter((spec) => spec.service === service).map((spec) => spec.insulationThicknessMm));
  const base = settingsWithInsulation(settings, 'nbr');
  const supply = thickest('supply') || base.nbrSupplyThicknessMm;
  const back = thickest('return') || base.nbrReturnThicknessMm;
  return supply === base.nbrSupplyThicknessMm && back === base.nbrReturnThicknessMm ? base : { ...base, nbrSupplyThicknessMm: supply, nbrReturnThicknessMm: back };
}
