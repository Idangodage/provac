/**
 * A unit's accessories in the review's words (ductAccessories.ts), a line each: what it is, why, and what it costs.
 * Pure; the figures are SI (the review shows them in the drawing's units).
 */
import { QUIET_RC, SILENCER_LENGTHS_MM, type DuctUnitAccessories } from './ductAccessories';
import type { DuctDesignSettings } from './ductSettings';
import { isRoundLeg } from './ductTypes';

export interface AccessoryLine {
  key: string;
  kind: 'insulation' | 'access-door' | 'silencer';
  title: string;
  detail: string;
  /** What it costs (null: nothing to price). */
  cost: number | null;
  /** Only advice: nothing of it is in the drawing. */
  advice: boolean;
}

type UnitFigures = { maxEspPa: number | null; requiredEspPa: number | null };

const metres = (mm: number) => `${(mm / 1000).toFixed(1)} m`;

function silencerDetail(silencer: DuctUnitAccessories['silencers'][number], unit: UnitFigures): string {
  const why = silencer.rc <= QUIET_RC
    ? `${silencer.room} (RC ${silencer.rc}) is a quiet room, and the unit has no sound data.`
    : `${silencer.room} (RC ${silencer.rc}) under a large unit, which has no sound data.`;
  const { fits } = silencer;
  if (!fits) return `${why} None fits: no straight of ${SILENCER_LENGTHS_MM[SILENCER_LENGTHS_MM.length - 1]} mm is free in its main before the first branch.`;
  const { section } = fits;
  const size = isRoundLeg(section) ? `Ø${Math.round(section.diameterMm!)}` : `${Math.round(section.widthMm)}×${Math.round(section.heightMm)}`;
  const left = unit.maxEspPa !== null && unit.requiredEspPa !== null ? Math.round(unit.maxEspPa - unit.requiredEspPa) : null;
  const fan = left === null ? '' : fits.pressurePa > left ? `, more than the ${Math.max(0, left)} Pa its fan has left` : ` of the ${left} Pa its fan has left`;
  return `${why} A ${fits.lengthMm} mm one fits its ${size} main, ${metres(fits.fromCollarMm)} from the collar: about ${Math.round(fits.pressurePa)} Pa${fan}. Not placed: ask the maker for the sound data first.`;
}

/** A unit's accessories, a line each: the insulation, the doors, then what is only advised. */
export function accessoryLines(accessories: DuctUnitAccessories, unit: UnitFigures): AccessoryLine[] {
  const lines: AccessoryLine[] = accessories.insulation.map((entry) => {
    const area = `${Math.round(entry.areaM2).toLocaleString('en-GB')} m²`;
    const why = entry.service === 'return' ? 'in a void that is not cooled they pick up heat' : 'cool ducts sweat in a ceiling void, and their air warms on the way';
    return {
      key: `insulation:${entry.service}:${entry.carried}`, kind: 'insulation', title: `Insulation, ${entry.service}${entry.carried ? '' : ': none'}`,
      detail: entry.carried ? `${entry.thicknessMm} mm on its ducts, ${area} with waste.`
        : `Bare: ${why}. ${entry.thicknessMm} mm NBR would take ${area}, not in the cost above. Set it in Properties, Systems, Ducts, "New runs", and route again.`,
      cost: entry.cost, advice: !entry.carried,
    };
  });
  if (accessories.doors) {
    const { drawn, byHand, cost } = accessories.doors;
    const count = drawn + byHand;
    const hand = byHand ? ` ${byHand === count ? (count === 1 ? 'To set by hand' : 'All to set by hand') : `${byHand} to set by hand`}: no clear straight beside ${byHand === 1 ? 'the damper' : 'the dampers'}.` : '';
    lines.push({
      key: 'access-doors', kind: 'access-door', title: count === 1 ? 'Access door' : `${count} access doors`,
      detail: `Beside ${count === 1 ? 'the fire damper' : 'each fire damper'}, to inspect and reset it.${hand}`, cost, advice: false,
    });
  }
  for (const silencer of accessories.silencers) {
    lines.push({
      key: `silencer:${silencer.service}`, kind: 'silencer', title: `Silencer, ${silencer.service}: may be needed`,
      detail: silencerDetail(silencer, unit), cost: silencer.fits?.cost ?? null, advice: true,
    });
  }
  return lines;
}

const RATES = { insulation: 'econInsulationPerM2', 'access-door': 'econAccessDoorEach', silencer: 'econAttenuatorEach' } as const;

/** Whether some rate in the lines' costs is still the one the app came with. */
export function placeholderRates(lines: readonly AccessoryLine[], settings: Partial<DuctDesignSettings>, defaults: DuctDesignSettings): boolean {
  return lines.some((line) => line.cost !== null && (settings[RATES[line.kind]] === undefined || settings[RATES[line.kind]] === defaults[RATES[line.kind]]));
}
