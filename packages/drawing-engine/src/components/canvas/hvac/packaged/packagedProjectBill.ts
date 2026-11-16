/**
 * The units' supports in the project's bill: every packaged unit's, condensing unit's and upright air handler's support
 * (its concrete, steel, plates, anchors, isolators and their fixings, curbs: packagedSupportBill), the same items over
 * all the units added up. PURE.
 */
import type { HvacElement } from '../../../../types';
import type { DuctBomRow } from '../duct/ductBom';
import { airHandlerModel, condensingUnitModel } from '../split/splitUnitModel';

import { packagedSupportBill, type PackagedSupport } from './packagedSupport';
import { packagedUnitModel } from './packagedUnitModel';

/** A unit's support, if it stands on one (a hung air handler hangs: none). */
export function unitSupportOf(element: HvacElement): PackagedSupport | null {
  if (element.type === 'packaged-ac') return packagedUnitModel(element).support;
  if (element.type === 'condensing-unit') return condensingUnitModel(element).support;
  if (element.type === 'air-handler') return airHandlerModel(element).support;
  return null;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Every unit's support, added up by item. */
export function packagedSupportProjectRows(scene: readonly HvacElement[]): DuctBomRow[] {
  const totals = new Map<string, DuctBomRow>();
  for (const unit of scene) {
    const support = unitSupportOf(unit);
    if (!support) continue;
    for (const row of packagedSupportBill(support)) {
      const measure: DuctBomRow['unit'] = row.unit === 'm3' ? 'm³' : row.unit === 'm2' ? 'm²' : row.unit;
      const key = `${row.item}|${measure}`;
      const existing = totals.get(key);
      if (existing) existing.quantity = round(existing.quantity + row.quantity);
      else totals.set(key, { category: 'Supports', description: row.item, size: '', quantity: round(row.quantity), unit: measure, basis: 'The units\' supports, as chosen on each unit\'s card' });
    }
  }
  return [...totals.values()];
}
