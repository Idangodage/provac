/**
 * Systems → Pipes: the copper the drawn refrigerant pipework is bought as (refrigerantCopperBom.ts), folded: tube in
 * hard lengths and soft coils, fittings, joints, branch kits, insulation. The same rows are in the project's bill of
 * materials (Systems → Ducts) with the ducts and drains.
 */
import { useMemo } from 'react';
import { shallow } from 'zustand/shallow';

import { useSmartDrawingStore } from '../../../../store';
import { BomTable, CopyButton } from '../duct/DuctPanels';
import { ductBomToCsv } from '../duct/ductBom';
import { useHvacUnits } from '../units/useHvacUnits';

import { refrigerantCopperBomRows } from './refrigerantCopperBom';

export function RefrigerantCopperBomSection() {
  const { hvacElements, coilMm, lengthMm } = useSmartDrawingStore((state) => ({
    hvacElements: state.hvacElements,
    coilMm: state.pipeRoutingSettings.softCopperCoilLengthMm,
    lengthMm: state.pipeRoutingSettings.hardCopperStockLengthMm,
  }), shallow);
  const units = useHvacUnits();
  const rows = useMemo(() => refrigerantCopperBomRows(hvacElements, { softCoilLengthMm: coilMm, hardStockLengthMm: lengthMm }), [hvacElements, coilMm, lengthMm]);
  if (!rows.length) return null;
  return (
    <details className="pt-2" data-testid="copper-bom">
      <summary className="cursor-pointer text-xs font-medium text-slate-700">Copper bill of materials</summary>
      <BomTable rows={rows} />
      <div className="pt-1"><CopyButton text={ductBomToCsv(rows, units.system)} label="Copy CSV" /></div>
      <p className="pt-1 text-[11px] leading-4 text-slate-500">Coil and length sizes: Route defaults. With the ducts and drains in Systems → Ducts.</p>
    </details>
  );
}
