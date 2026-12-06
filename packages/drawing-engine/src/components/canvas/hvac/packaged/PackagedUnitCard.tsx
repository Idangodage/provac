/**
 * A selected packaged or rooftop unit's maker data (data/packagedUnitSpecifications.ts), as the properties panel
 * shows it: capacity, airflow, the fan's external static at that airflow, casing, weight, curb, drain, clearances,
 * power and the source. A figure the maker does not publish is marked planning; one read from the maker's drawing,
 * from the drawing. Below it, what the unit stands on (packagedSupport.ts): its construction switched here where there
 * is a choice (all concrete, all steel, or both), its height typed where it can be (its base rides on it), and the
 * isolators between it and the unit.
 */
import { useState } from 'react';

import { availableStaticPa, packagedSpecificationFor, type FigureBasis } from '../../../../data/packagedUnitSpecifications';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { useHvacUnits } from '../units/useHvacUnits';

import { packagedSupportChange, placedUnitSupport, type PackagedSupportChange } from './packagedPlacement';
import {
  PACKAGED_CONSTRUCTION_LABELS,
  PACKAGED_ISOLATION_LABELS,
  PACKAGED_SUPPORT_LABELS,
  packagedIsolationKinds,
  packagedSupportBill,
  packagedSupportConstruction,
  packagedSupportKinds,
  type PackagedIsolationKind,
} from './packagedSupport';

const BASIS_NOTE: Record<FigureBasis, string> = { published: '', figure: ' (from the drawing)', planning: ' (planning)' };

/**
 * What the unit stands on: its construction (all concrete, all steel, or both: a choice where there is one), its
 * height (typed where it can be built to another), its isolation and deflection, each isolator's load and rating. A
 * packaged unit's, a split system's condensing unit's or upright air handler's (placedUnitSupport).
 */
export function PackagedSupportSection({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const updateHvacElement = useSmartDrawingStore((state) => state.updateHvacElement);
  const [draft, setDraft] = useState<string | null>(null);
  const placed = placedUnitSupport(element);
  if (!placed) return null;
  const { support, stand } = placed;
  const kinds = packagedSupportKinds(placed.configuration, stand);
  const isolations = packagedIsolationKinds(support.kind, stand);
  const apply = (change: PackagedSupportChange) => updateHvacElement(element.id, packagedSupportChange(element, change));
  const commit = () => {
    if (draft === null) return;
    const shown = Number(draft);
    setDraft(null);
    if (Number.isFinite(shown) && shown > 0) apply({ heightMm: Math.max(support.minHeightMm, Math.round(units.fromDisplay('size', shown))) });
  };
  const bill = packagedSupportBill(support).filter((row) => row.unit === 'no.' || row.unit === 'm');
  const isolator = support.isolators[0] ?? null;
  const framed = support.kind === 'plinths-frame' || support.kind === 'steel-frame';
  return (
    <div className="mt-2.5 border-t border-slate-100 pt-2" data-testid="packaged-support">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-400">Stands on</span>
        <span className="text-[11px] font-medium text-slate-800" data-testid="packaged-support-label">{PACKAGED_SUPPORT_LABELS[support.kind]}</span>
      </div>
      {kinds.length > 1 ? (
        <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label="Construction" data-testid="packaged-support-kind">
          {kinds.map((kind) => {
            const active = kind === support.kind;
            return (
              <button
                key={kind}
                type="button"
                data-kind={kind}
                aria-pressed={active}
                title={PACKAGED_SUPPORT_LABELS[kind]}
                className={`h-6 rounded-md border px-2 text-[11px] font-medium transition-colors ${active ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                onClick={() => { if (!active) apply({ kind }); }}
              >
                {PACKAGED_CONSTRUCTION_LABELS[packagedSupportConstruction(kind)]}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-500">{framed ? 'Clear under the unit' : 'Height'}</span>
        {support.adjustable ? (
          <span className="flex items-center gap-1">
            <input
              type="number"
              className="h-6 w-20 rounded-md border border-slate-200 bg-white px-1.5 text-right text-[11px] font-medium tabular-nums text-slate-800 focus:border-teal-600 focus:outline-none"
              data-testid="packaged-support-height"
              min={units.toDisplay('size', support.minHeightMm)}
              step={units.step('size')}
              value={draft ?? String(Math.round(units.toDisplay('size', support.heightMm) * 10 ** units.digits('size')) / 10 ** units.digits('size'))}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => { if (event.key === 'Enter') commit(); if (event.key === 'Escape') setDraft(null); }}
            />
            <span className="text-slate-400">{units.unit('size')}</span>
            {framed && Math.abs(support.heightMm - support.ruleHeightMm) > 0.5 ? (
              <button type="button" className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-teal-700 hover:bg-teal-50" onClick={() => apply({ heightMm: support.ruleHeightMm })}>
                {units.fmt('size', support.ruleHeightMm)}
              </button>
            ) : null}
          </span>
        ) : <span className="font-medium tabular-nums text-slate-700">{units.fmt('size', support.heightMm)}</span>}
      </div>
      <div className="mt-1.5 text-[11px]">
        <span className="text-slate-500">Isolation (static deflection)</span>
        <span className="mt-1 flex items-center gap-1">
          <select
            className="h-6 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700 focus:border-teal-600 focus:outline-none"
            value={support.isolation.kind}
            data-testid="packaged-support-isolation"
            onChange={(event) => apply({ isolation: event.target.value as PackagedIsolationKind })}
          >
            {isolations.map((kind) => <option key={kind} value={kind}>{PACKAGED_ISOLATION_LABELS[kind]}</option>)}
          </select>
          {support.isolation.deflections.length > 1 ? (
            <select
              className="h-6 w-20 shrink-0 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] tabular-nums text-slate-700 focus:border-teal-600 focus:outline-none"
              value={support.isolation.deflectionMm}
              data-testid="packaged-support-deflection"
              title="Static deflection"
              onChange={(event) => apply({ deflectionMm: Number(event.target.value) })}
            >
              {support.isolation.deflections.map((value) => <option key={value} value={value}>{units.fmt('size', value)}</option>)}
            </select>
          ) : <span className="tabular-nums text-slate-500" title="Static deflection">{units.fmt('size', support.isolation.deflectionMm)}</span>}
        </span>
      </div>
      {isolator ? (
        <p className="mt-1 text-[10px] leading-4 text-slate-600" data-testid="packaged-support-load">
          {support.isolators.length} isolators
          {isolator.loadKg !== null ? `, ${isolator.loadKg} kg each${isolator.ratedKg !== null ? `, rated ${isolator.ratedKg} kg` : ''}` : ''}
          {support.weight ? ` (the unit ${support.weight.kg} kg${support.weight.basis === 'planning' ? ', planning' : ''})` : ''}
        </p>
      ) : null}
      {support.note ? (
        <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[10px] leading-4 text-amber-800" data-testid="packaged-support-low">{support.note}</p>
      ) : framed && support.heightMm < support.ruleHeightMm - 0.5 ? (
        <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[10px] leading-4 text-amber-800" data-testid="packaged-support-low">
          Lower than the {units.fmt('size', support.ruleHeightMm)} the rule asks for: the authority must accept it, and the roof under it stays reachable.
        </p>
      ) : null}
      {bill.length ? <p className="mt-1 text-[10px] leading-4 text-slate-500">{bill.map((row) => `${row.quantity}${row.unit === 'm' ? ' m' : ''} ${row.short}`).join(' · ')}</p> : null}
      <p className="mt-0.5 text-[10px] leading-4 text-slate-500">{support.heightSource}.</p>
      <p className="mt-0.5 text-[10px] leading-4 text-slate-400">{support.isolation.source}.</p>
    </div>
  );
}

export function PackagedUnitCard({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const spec = packagedSpecificationFor(element);
  if (!spec) {
    return (
      <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" data-testid="packaged-unit-card">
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
      <dd className="font-medium tabular-nums text-slate-700">{value}</dd>
    </>
  );
  const clearances = spec.clearancesMm;
  const sides = [['front', clearances.front], ['back', clearances.back], ['left', clearances.left], ['right', clearances.right], ['top', clearances.top]] as const;
  return (
    <div className="rounded-xl border border-slate-200/90 bg-slate-50/60 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" data-testid="packaged-unit-card">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-1.5">
        <p className="text-[11.5px] font-semibold text-slate-900">{spec.range}</p>
        {stand ? <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-inset ring-slate-200">{stand}</span> : null}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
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
      <p className="mt-2 border-t border-slate-200/60 pt-1.5 text-[10px] leading-4 text-slate-400">{spec.sources.map((source) => `${source.document}: ${source.reference}`).join('; ')}</p>
    </div>
  );
}
