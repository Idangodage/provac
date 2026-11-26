'use client';

/**
 * A designed unit's accessories in the Auto route review: the insulation its ducts carry, with its switch (the proposal
 * changes, nothing is routed again: insulationPreviewController.ts), the access doors beside its fire dampers, and a
 * silencer where one may be needed (advice: nothing of it is placed), each with its reason and its cost
 * (ductAccessories.ts).
 */
import { DoorOpen, Layers, Loader2, VolumeX } from 'lucide-react';
import { useMemo } from 'react';

import { useSmartDrawingStore } from '../../../../store';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { useHvacUnits } from '../units/useHvacUnits';

import { InsulationChoice } from './DuctInsulationButton';
import { accessoryLines, placeholderRates, type AccessoryLine } from './ductAccessoryText';
import type { AutoRouteDuctUnit } from './ductAutoRoute';
import { about, formatCost } from './ductEconomics';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { shortText } from './insulationController';
import { proposalInsulation, switchProposalInsulation } from './insulationPreviewController';

const ICONS: Record<AccessoryLine['kind'], typeof Layers> = { insulation: Layers, 'access-door': DoorOpen, silencer: VolumeX };

export function DuctUnitAccessoriesList({ unit }: { unit: AutoRouteDuctUnit }) {
  const units = useHvacUnits();
  const ductSettings = useSmartDrawingStore((state) => state.ductSettings);
  const { accessories, maxEspPa, requiredEspPa } = unit;
  const lines = useMemo(() => (accessories ? accessoryLines(accessories, { maxEspPa, requiredEspPa }) : []), [accessories, maxEspPa, requiredEspPa]);
  const proposal = useCondensatePreviewStore((state) => state.unified);
  const reworking = useCondensatePreviewStore((state) => state.reworking);
  const insulation = proposal ? proposalInsulation(proposal, unit.unitId) : null;
  const short = unit.insulation ? shortText(unit.insulation.short) : null;
  if (!lines.length) return null;
  return (
    <section className="rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1.5" aria-label="Accessories" data-testid="auto-route-accessories">
      <h4 className="flex items-baseline justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">
        Accessories
        {placeholderRates(lines, ductSettings, DEFAULT_DUCT_SETTINGS) ? <span className="font-normal normal-case tracking-normal text-slate-400">placeholder rates</span> : null}
      </h4>
      {insulation ? (
        <div className="mt-1.5 space-y-1">
          <InsulationChoice value={insulation.state} disabled={reworking !== null} testId="auto-route-insulation"
            onChoose={(to) => { if (to !== insulation.state) void switchProposalInsulation(to, [unit.unitId]); }} />
          {reworking !== null ? <p className="flex items-center gap-1 text-[11px] text-slate-500" role="status"><Loader2 size={11} className="animate-spin" aria-hidden="true" />{reworking}…</p> : null}
          {short ? <p className="text-[11px] leading-4 text-amber-800" data-testid="auto-route-insulation-short">{units.text(short)}</p> : null}
        </div>
      ) : null}
      <ul className="mt-1 space-y-1.5">
        {lines.map((line) => {
          const Icon = ICONS[line.kind];
          return (
            <li key={line.key} className="flex items-start gap-1.5 text-[11px] leading-4" data-testid="auto-route-accessory" data-kind={line.kind}>
              <Icon size={12} className={`mt-[2px] shrink-0 ${line.advice ? 'text-amber-600' : 'text-slate-400'}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`min-w-0 font-medium ${line.advice ? 'text-amber-900' : 'text-slate-800'}`}>{line.title}</span>
                  {line.cost !== null ? <span className="shrink-0 tabular-nums text-slate-700">about {formatCost(about(line.cost), unit.currency)}</span> : null}
                </div>
                <p className="break-words text-slate-500">{units.text(line.detail)}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
