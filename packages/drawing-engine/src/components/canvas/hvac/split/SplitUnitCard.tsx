/**
 * A selected split system unit's card (data/splitSystemSpecifications.ts), as the properties panel shows it: the
 * pair it belongs to and the unit it is paired with in the drawing (re-paired here), the maker's data, and:
 *
 *  - an air handler: upright on its pad and isolators, or on its side hung from the structure (switched here); its
 *    airflow, external static, connections per circuit, drain and clearances;
 *  - a condensing unit: its circuits, fans, service valves, the longest runs and lift its line-size table allows, its
 *    clearances, and what it stands on (the packaged units' support section: concrete, steel or both, the isolators).
 */
import type { FigureBasis } from '../../../../data/packagedUnitSpecifications';
import { splitPairFor, type SplitArrangement } from '../../../../data/splitSystemSpecifications';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { buildingSoffitMm } from '../buildingSection';
import { drawingBuildingNow } from '../drawingBuilding';
import { readDuctRunSpec } from '../duct/ductTypes';
import { PackagedSupportSection } from '../packaged/PackagedUnitCard';
import { getActivePipeRoutingSettings } from '../pipeRoutingSettings';
import { useHvacUnits } from '../units/useHvacUnits';

import { airHandlerArrangementChange, HUNG_TOP_UNDER_SOFFIT_MM } from './splitArrangement';
import { splitCounterpart, splitPairCandidates, splitRepairUpdates, splitSystemTagOf } from './splitPairing';
import { airHandlerArrangement, airHandlerModel, splitAirHandlerSpecFor, splitCondensingUnitSpecFor, TRAPEZE_STRUT_MM } from './splitUnitModel';

const BASIS_NOTE: Record<FigureBasis, string> = { published: '', figure: ' (from the drawing)', planning: ' (planning)' };
/** The least clear height under anything over a walkway: 80 in. (IBC 1003.3.1, protruding objects). */
const HEADROOM_MM = 2032;

const ARRANGEMENTS: Array<{ arrangement: SplitArrangement; label: string; title: string }> = [
  { arrangement: 'vertical', label: 'Upright', title: 'Standing on its pad and isolators, its fan outlets on top' },
  { arrangement: 'horizontal', label: 'On its side, hung', title: 'Lying on its left side, hung from the structure on rods with spring hangers, its fan outlets at its end' },
];

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-slate-400">{label}</dt>
      <dd className="font-medium tabular-nums text-slate-700">{value}</dd>
    </>
  );
}

/** The system the unit belongs to, its partner in the drawing, and the placed matches it may pair with. */
function SplitPairingSection({ element }: { element: HvacElement }) {
  const hvacElements = useSmartDrawingStore((state) => state.hvacElements);
  const commit = useSmartDrawingStore((state) => state.commitHvacElementCommand);
  const tag = splitSystemTagOf(element);
  const partner = splitCounterpart(element, hvacElements);
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const candidates = splitPairCandidates({ ...element, centre }, hvacElements);
  const pair = splitPairFor(typeof element.properties.modelCode === 'string' ? element.properties.modelCode : null);
  const wanted = element.type === 'air-handler' ? pair?.outdoor : pair?.indoor;
  const kind = element.type === 'air-handler' ? 'condensing unit' : 'air handler';
  const name = (unit: HvacElement) => `${typeof unit.properties.modelCode === 'string' ? unit.properties.modelCode : unit.modelLabel}${splitSystemTagOf(unit) ? ` (${splitSystemTagOf(unit)})` : ''}`;
  return (
    <div className="mt-2 rounded-lg border border-slate-200/80 bg-white p-2 text-[11px]" data-testid="split-pairing">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-800">System {tag ?? '—'}</span>
        <span className={`font-medium ${partner ? 'text-emerald-700' : 'text-amber-700'}`} data-testid="split-partner">
          {partner ? `with ${name(partner)}` : `its ${wanted ?? kind} not placed yet`}
        </span>
      </div>
      {candidates.length ? (
        <label className="mt-1.5 flex items-center justify-between gap-2">
          <span className="text-slate-400">Paired with</span>
          <select
            className="h-6 min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50/70 px-1.5 text-[11px] text-slate-700 focus:border-teal-600 focus:outline-none"
            value={partner?.id ?? ''}
            data-testid="split-partner-select"
            onChange={(event) => {
              const updates = splitRepairUpdates(hvacElements, element.id, event.target.value);
              if (updates.length) commit('Pair split system units', { updates: updates.map((update) => ({ id: update.id, updates: { properties: update.properties } })), selectedIds: [element.id] });
            }}
          >
            {partner ? null : <option value="">Not paired</option>}
            {candidates.map(({ unit, partnered, distanceMm }) => (
              <option key={unit.id} value={unit.id}>
                {name(unit)} · {(distanceMm / 1000).toFixed(1)} m{partnered && unit.id !== partner?.id ? ' · paired with another' : ''}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}

function AirHandlerCard({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const hvacElements = useSmartDrawingStore((state) => state.hvacElements);
  const ductSoffit = useSmartDrawingStore((state) => state.ductSettings.soffitMm);
  const updateHvacElement = useSmartDrawingStore((state) => state.updateHvacElement);
  const spec = splitAirHandlerSpecFor(element);
  const model = airHandlerModel(element);
  const arrangement = airHandlerArrangement(element);
  const ducted = hvacElements.some((other) => {
    const run = readDuctRunSpec(other);
    return run !== null && run.start.kind === 'unit-port' && run.start.unitId === element.id;
  });
  const setArrangement = (next: SplitArrangement) => {
    const soffit = drawingBuildingNow()?.soffitMm ?? buildingSoffitMm(getActivePipeRoutingSettings(), ductSoffit);
    const change = airHandlerArrangementChange(element, next, soffit);
    if (change) updateHvacElement(element.id, change);
  };
  const pair = model.pair;
  return (
    <>
      <p className="border-b border-slate-200/70 pb-1.5 text-[11.5px] font-semibold text-slate-900">{spec?.range ?? 'Air handler of its own size'}{pair ? ` · ${pair.label}` : ''}</p>
      <SplitPairingSection element={element} />
      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Arrangement" data-testid="split-arrangement">
        {ARRANGEMENTS.map((option) => {
          const active = option.arrangement === arrangement;
          return (
            <button
              key={option.arrangement}
              type="button"
              data-arrangement={option.arrangement}
              aria-pressed={active}
              title={option.title}
              className={`h-6 rounded-md border px-2 text-[11px] font-medium transition-colors ${active ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
              onClick={() => { if (!active) setArrangement(option.arrangement); }}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {ducted ? <p className="mt-1 text-[10px] leading-4 text-amber-700">Its ducts stay where they are when it is turned: design them again (Auto route) after.</p> : null}
      {spec ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          <Row label="Cooling" value={`${units.fmt('capacity', pair?.coolingKw ?? spec.coolingKw)} (${spec.nominalTons} TR)${pair ? `${BASIS_NOTE[pair.coolingBasis]}, ${pair.ratingConditions}` : ''}`} />
          <Row label="Airflow" value={`${units.fmt('airflow', spec.airflow.nominalLs * 3.6)} (${units.num('airflow', spec.airflow.minLs * 3.6)}–${units.num('airflow', spec.airflow.maxLs * 3.6)})`} />
          <Row label="External static" value={`up to ${units.fmt('pressure', spec.maxEspPa.value)} at its airflow${BASIS_NOTE[spec.maxEspPa.basis]}`} />
          <Row label="Casing" value={`${[spec.casingMm.width, spec.casingMm.depth, spec.casingMm.height].map((mm) => units.num('size', mm)).join(' × ')} ${units.unit('size')} upright`} />
          <Row label="Weight" value={`${spec.weightKg.value} kg${BASIS_NOTE[spec.weightKg.basis]}`} />
          <Row label="Circuits" value={`${spec.circuits === 2 ? 'two (face-split coil)' : 'one'}: suction ${units.fmt('size', spec.connections.suctionOdMm, 1)}, liquid ${units.fmt('size', spec.connections.liquidOdMm, 1)} OD each, on its right side`} />
          <Row label="Drain" value={`${spec.drain.connection}, on its ${spec.drain.face} side; trapped for the fan's suction`} />
          <Row label="Clearances" value={spec.clearancesMm.note} />
        </dl>
      ) : <p className="py-1 text-xs text-slate-500">No maker data: its openings and connections planning.</p>}
      {arrangement === 'vertical' ? <PackagedSupportSection element={element} /> : (
        <div className="mt-2.5 border-t border-slate-100 pt-2" data-testid="split-hung">
          <p className="text-[10px] leading-4 text-slate-600">
            Hung on a trapeze: {model.trapeze.length} galvanised strut channels under it, {model.hangers.length} M12 rods beside it with spring hangers, its top {units.fmt('size', HUNG_TOP_UNDER_SOFFIT_MM)} under the structure.
          </p>
          {element.elevation - TRAPEZE_STRUT_MM < HEADROOM_MM - 0.5 ? (
            <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[10px] leading-4 text-amber-800" data-testid="split-hung-low">
              Its trapeze is {units.fmt('size', element.elevation - TRAPEZE_STRUT_MM)} above the floor, under the {units.fmt('size', HEADROOM_MM)} headroom (IBC 1003.3.1): keep the space under it out of the way, or stand it upright.
            </p>
          ) : null}
        </div>
      )}
      {spec ? <p className="mt-2 border-t border-slate-200/60 pt-1.5 text-[10px] leading-4 text-slate-400">{spec.sources.map((source) => `${source.document}: ${source.reference}`).join('; ')}</p> : null}
    </>
  );
}

function CondensingUnitCard({ element }: { element: HvacElement }) {
  const units = useHvacUnits();
  const spec = splitCondensingUnitSpecFor(element);
  const pair = spec ? splitPairFor(spec.modelCode) : null;
  const stand = element.properties.packagedStand === 'roof' ? 'on the roof' : element.properties.packagedStand === 'ground' ? 'on the ground' : null;
  const lift = spec ? Math.max(...spec.piping.bands.map((band) => Math.max(band.liquid.maxLiftM, band.liquidLarger?.maxLiftM ?? 0))) : null;
  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-1.5">
        <p className="text-[11.5px] font-semibold text-slate-900">{spec?.range ?? 'Condensing unit of its own size'}</p>
        {stand ? <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-inset ring-slate-200">{stand}</span> : null}
      </div>
      <SplitPairingSection element={element} />
      {spec ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          <Row label="Cooling" value={`${units.fmt('capacity', pair?.coolingKw ?? spec.coolingKw)} (${spec.nominalTons} TR)`} />
          <Row label="Circuits" value={spec.circuits === 2 ? 'two: two line sets to its air handler' : 'one line set'} />
          <Row label="Casing" value={`${[spec.casingMm.width, spec.casingMm.depth, spec.casingMm.height].map((mm) => units.num('size', mm)).join(' × ')} ${units.unit('size')}`} />
          <Row label="Weight" value={`${spec.weightKg.value} kg${BASIS_NOTE[spec.weightKg.basis]}`} />
          <Row label="Fans" value={`${spec.fans.count} × ${units.fmt('size', spec.fans.diameterMm)}, blowing up${BASIS_NOTE[spec.fans.basis]}`} />
          <Row label="Service valves" value={`suction ${units.fmt('size', spec.serviceValves.suctionOdMm, 1)}, liquid ${units.fmt('size', spec.serviceValves.liquidOdMm, 1)} per circuit, on its ${spec.serviceValves.face} side`} />
          <Row label="Line runs" value={`up to ${units.fmt('length', spec.piping.maxLinearM)} (${units.fmt('length', spec.piping.maxEquivalentM)} equivalent); up to ${units.fmt('length', spec.piping.maxAboveM)} above its air handler, a lift of ${units.fmt('length', lift ?? 0)} below it${spec.piping.solenoidOverM !== null ? `; a liquid solenoid valve past ${units.fmt('length', spec.piping.solenoidOverM)}` : ''}`} />
          <Row label="Clearances" value={spec.clearancesMm.note} />
        </dl>
      ) : <p className="py-1 text-xs text-slate-500">No maker data: its valves and limits planning.</p>}
      <PackagedSupportSection element={element} />
      {spec ? <p className="mt-2 border-t border-slate-200/60 pt-1.5 text-[10px] leading-4 text-slate-400">{spec.sources.map((source) => `${source.document}: ${source.reference}`).join('; ')}</p> : null}
    </>
  );
}

export function SplitUnitCard({ element }: { element: HvacElement }) {
  return (
    <div className="rounded-xl border border-slate-200/90 bg-slate-50/60 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" data-testid="split-unit-card">
      {element.type === 'air-handler' ? <AirHandlerCard element={element} /> : <CondensingUnitCard element={element} />}
    </div>
  );
}
