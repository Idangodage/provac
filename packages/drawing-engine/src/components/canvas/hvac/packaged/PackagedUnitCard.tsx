/**
 * A selected packaged or rooftop unit's maker data (data/packagedUnitSpecifications.ts), as the properties panel
 * shows it: capacity, airflow, the fan's external static at that airflow, casing, weight, curb, drain, clearances,
 * power and the source. A figure the maker does not publish is marked planning; one read from the maker's drawing,
 * from the drawing.
 */
import { availableStaticPa, packagedSpecificationFor, type FigureBasis } from '../../../../data/packagedUnitSpecifications';
import type { HvacElement } from '../../../../types';
import { useHvacUnits } from '../units/useHvacUnits';

const BASIS_NOTE: Record<FigureBasis, string> = { published: '', figure: ' (from the drawing)', planning: ' (planning)' };

export function PackagedUnitCard({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const spec = packagedSpecificationFor(element);
  if (!spec) {
    return <p className="py-1 text-xs text-slate-500" data-testid="packaged-unit-card">A packaged unit of its own size: no maker data, its openings planning.</p>;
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
      <p className="mt-1 text-[10px] leading-4 text-slate-500">{spec.sources.map((source) => `${source.document}: ${source.reference}`).join('; ')}</p>
    </div>
  );
}
