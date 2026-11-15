/**
 * A selected packaged or rooftop unit's maker data (data/packagedUnitSpecifications.ts), as the properties panel
 * shows it: capacity, airflow, the fan's external static at that airflow, casing, weight, curb, drain, clearances,
 * power and the source. A figure the maker does not publish is marked planning; one read from the maker's drawing,
 * from the drawing. Below it, what the unit stands on (packagedSupport.ts): switched here where there is a choice,
 * a frame's height typed (its base rides on it).
 */
import { useState } from 'react';

import { availableStaticPa, packagedSpecificationFor, type FigureBasis } from '../../../../data/packagedUnitSpecifications';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { useHvacUnits } from '../units/useHvacUnits';

import { packagedSupportChange } from './packagedPlacement';
import { PACKAGED_SUPPORT_LABELS, packagedSupportBill, packagedSupportKinds, type PackagedSupportKind } from './packagedSupport';
import { packagedStandOf, packagedUnitModel } from './packagedUnitModel';

const BASIS_NOTE: Record<FigureBasis, string> = { published: '', figure: ' (from the drawing)', planning: ' (planning)' };

/** What the unit stands on: the support (a choice where there is one), its height (a frame's typed), its source. */
function PackagedSupportSection({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const updateHvacElement = useSmartDrawingStore((state) => state.updateHvacElement);
  const model = packagedUnitModel(element);
  const { support } = model;
  const kinds = packagedSupportKinds(model.configuration, packagedStandOf(element));
  const [draft, setDraft] = useState<string | null>(null);
  const apply = (change: { kind?: PackagedSupportKind; heightMm?: number }) => updateHvacElement(element.id, packagedSupportChange(element, change));
  const commit = () => {
    if (draft === null) return;
    const shown = Number(draft);
    setDraft(null);
    if (Number.isFinite(shown) && shown > 0) apply({ heightMm: Math.max(support.minHeightMm, Math.round(units.fromDisplay('size', shown))) });
  };
  const bill = packagedSupportBill(support).filter((row) => row.unit === 'no.' || row.unit === 'm');
  return (
    <div className="mt-2 border-t border-blue-100 pt-1.5" data-testid="packaged-support">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-700">Stands on</span>
        {kinds.length > 1 ? (
          <select
            className="h-6 rounded border border-slate-200 bg-white px-1 text-[11px] text-slate-700"
            value={support.kind}
            data-testid="packaged-support-kind"
            onChange={(event) => apply({ kind: event.target.value as PackagedSupportKind })}
          >
            {kinds.map((kind) => <option key={kind} value={kind}>{PACKAGED_SUPPORT_LABELS[kind]}</option>)}
          </select>
        ) : <span className="text-[11px] text-slate-700">{PACKAGED_SUPPORT_LABELS[support.kind]}</span>}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-400">{support.kind === 'plinths-frame' ? 'Clear under the unit' : 'Height'}</span>
        {support.adjustable ? (
          <span className="flex items-center gap-1">
            <input
              type="number"
              className="h-6 w-20 rounded border border-slate-200 bg-white px-1 text-right text-[11px] text-slate-700"
              data-testid="packaged-support-height"
              min={units.toDisplay('size', support.minHeightMm)}
              step={units.step('size')}
              value={draft ?? String(Math.round(units.toDisplay('size', support.heightMm) * 10 ** units.digits('size')) / 10 ** units.digits('size'))}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => { if (event.key === 'Enter') commit(); if (event.key === 'Escape') setDraft(null); }}
            />
            <span className="text-slate-400">{units.unit('size')}</span>
            {Math.abs(support.heightMm - support.ruleHeightMm) > 0.5 ? (
              <button type="button" className="rounded px-1 text-[10px] text-blue-600 hover:bg-blue-50" onClick={() => apply({ heightMm: support.ruleHeightMm })}>
                {units.fmt('size', support.ruleHeightMm)}
              </button>
            ) : null}
          </span>
        ) : <span className="text-slate-700">{units.fmt('size', support.heightMm)}</span>}
      </div>
      {support.heightMm < support.ruleHeightMm - 0.5 ? (
        <p className="mt-0.5 text-[10px] leading-4 text-amber-700" data-testid="packaged-support-low">
          Lower than the {units.fmt('size', support.ruleHeightMm)} the rule asks for: the authority must accept it, and the roof under it stays reachable.
        </p>
      ) : null}
      {bill.length ? <p className="mt-0.5 text-[10px] leading-4 text-slate-500">{bill.map((row) => `${row.quantity}${row.unit === 'm' ? ' m' : ''} ${row.short}`).join(' · ')}</p> : null}
      <p className="mt-0.5 text-[10px] leading-4 text-slate-500">{support.heightSource}.</p>
    </div>
  );
}

export function PackagedUnitCard({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const spec = packagedSpecificationFor(element);
  if (!spec) {
    return (
      <div className="rounded-md border border-blue-100 bg-blue-50/40 p-2" data-testid="packaged-unit-card">
        <p className="py-1 text-xs text-slate-500">A packaged unit of its own size: no maker data, its openings planning.</p>
        <PackagedSupportSection element={element} />
      </div>
    );
  }
  const fan = availableStaticPa(spec, spec.airflow.nominalLs);
  const stand = element.properties.packagedStand === 'roof' ? 'on the roof' : element.properties.packagedStand === 'ground' ? 'on the ground' : null;
  const row = (label: string, value: string) => (
    <>
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-slate-700">{value}</dd>
    </>
  );
  const clearances = spec.clearancesMm;
  const sides = [['front', clearances.front], ['back', clearances.back], ['left', clearances.left], ['right', clearances.right], ['top', clearances.top]] as const;
  return (
    <div className="rounded-md border border-blue-100 bg-blue-50/40 p-2" data-testid="packaged-unit-card">
      <p className="text-[11px] font-semibold text-slate-700">{spec.range}{stand ? ` · ${stand}` : ''}</p>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
        {row('Cooling', `${units.fmt('capacity', spec.coolingKw)} (${spec.nominalTons} TR)${spec.highAmbient ? ` · ${units.fmt('capacity', spec.highAmbient.coolingKw)} at ${spec.highAmbient.outdoorC} °C` : ''}`)}
        {row('Airflow', `${units.fmt('airflow', spec.airflow.nominalLs * 3.6)}${BASIS_NOTE[spec.airflow.nominalBasis ?? 'published']}${spec.airflow.minLs && spec.airflow.maxLs ? ` (${units.num('airflow', spec.airflow.minLs * 3.6)}–${units.num('airflow', spec.airflow.maxLs * 3.6)})` : ''}`)}
        {fan ? row('External static', `${units.num('pressure', fan.minPa)}–${units.fmt('pressure', fan.maxPa)}${fan.basis === 'standard-drive' ? ' with the standard drive at this airflow' : ''}`) : null}
        {row('Casing', `${[spec.casingMm.width, spec.casingMm.depth, spec.casingMm.height].map((mm) => units.num('size', mm)).join(' × ')} ${units.unit('size')}`)}
        {spec.weightKg ? row('Weight', `${Math.round(spec.weightKg.value)} kg${BASIS_NOTE[spec.weightKg.basis]}`) : null}
        {spec.curb ? row('Curb', `${units.num('size', spec.curb.lengthMm)} × ${units.num('size', spec.curb.widthMm)}, ${units.fmt('size', spec.curb.heightMm)} high`) : null}
        {row('Drain', `${spec.drain.connection}${BASIS_NOTE[spec.drain.basis]}`)}
        {row('Clearances', `${sides.filter(([, mm]) => mm !== null).map(([side, mm]) => `${side} ${units.num('size', mm!)}`).join(', ')}${BASIS_NOTE[clearances.basis]}`)}
        {row('Power', spec.power)}
        {row('Fan', spec.supplyFan)}
      </dl>
      <PackagedSupportSection element={element} />
      <p className="mt-1 text-[10px] leading-4 text-slate-500">{spec.sources.map((source) => `${source.document}: ${source.reference}`).join('; ')}</p>
    </div>
  );
}
