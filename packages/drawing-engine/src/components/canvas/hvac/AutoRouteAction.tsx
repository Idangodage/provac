'use client';

/**
 * One Auto route for supply and return ducts, gas, liquid and condensate. The
 * ticks choose the services (and double as the colour legend: duct swatches,
 * pipe dots); one run routes them in coordinated order (ducts, refrigerant,
 * condensate), previews the result with a cross-service clash list, and Apply
 * commits everything as a single undo step.
 */
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Loader2, SlidersHorizontal, Wand2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { resolveBuilding } from '../../../building/buildingModel';
import { unitFits } from '../../../building/unitFit';
import { useSmartDrawingStore } from '../../../store';
import type { ManufacturerRuleProfile } from '../../../vrf/rules';

import { AutoRouteBuildingRow } from './AutoRouteBuildingRow';
import { AUTO_ROUTE_AGAIN_EVENT, openAutoRouteReview, useAutoRouteReviewHostStore } from './AutoRouteReviewPanel';
import { applyAutoRoutePreview, cancelAutoRoute, discardAutoRoutePreview, runAutoRoute } from './autoRouteController';
import { autoRouteDuctFeedback, ductCoverage } from './autoRouteDuctFeedback';
import type { AutoRouteCostRates } from './autoRouteEvaluation';
import { formatAutoRouteTimeLeft } from './autoRouteProgress';
import { buildAutoRouteReview } from './autoRouteReviewModel';
import {
  readStoredAutoRouteServices,
  storeAutoRouteServices,
  useCondensatePreviewStore,
  type CondensateProgress,
} from './condensate/condensatePreviewStore';
import { formatFallRatio } from './condensate/condensateSettings';
import { AUTO_DUCT_SHAPE_OPTIONS } from './duct/DuctAutoCard';
import { DEFAULT_AUTO_DUCT_SHAPE, type AutoDuctShape } from './duct/ductAutoLayout';
import { FAN_SPEED_LABELS, FAN_SPEEDS, type FanSpeed } from './duct/ductSizing';
import { HVAC_SERVICE_COLORS, type HvacService } from './hvacServiceColors';
import { requestSeatUnits } from './move/hvacMoveBus';
import { canPutRight, putItRight } from './putRight/putRightController';
import { faultCount } from './routeFaults';
import { wantsDucts, type AutoRouteServices } from './unifiedAutoRoute';
import { fromDisplay, toDisplay } from './units/hvacUnits';
import { useHvacUnits } from './units/useHvacUnits';

/** A fall typed in % (SI) or in/ft (IP), kept as typed while it has focus; the settings take %. */
function FallInput({ percent, ip, label, onCommit }: { percent: number; ip: boolean; label: string; onCommit: (percent: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = ip ? String(Number(toDisplay('slope', percent, 'ip').toFixed(3))) : String(percent);
  return (
    <input type="number" step={ip ? 0.01 : 0.1} min={ip ? 0.03 : 0.25} aria-label={label} value={draft ?? shown}
      onChange={(event) => {
        setDraft(event.target.value);
        const value = Number.parseFloat(event.target.value);
        if (Number.isFinite(value)) onCommit(ip ? Math.round(fromDisplay('slope', value, 'ip') * 1e4) / 1e4 : value);
      }}
      onBlur={() => setDraft(null)}
      className="w-full rounded-md border border-slate-200 p-1.5" />
  );
}

const RATE_FIELDS = [
  ['gasPipePerMetre', 'Gas pipe + insulation / m'],
  ['liquidPipePerMetre', 'Liquid pipe + insulation / m'],
  ['elbowEach', 'Installed bends / 90° equivalent'],
  ['branchPairEach', 'Installed branch kit pair'],
  ['riserEach', 'Extra installation / riser'],
] as const;
type Objective = 'balanced' | 'cost' | 'fewest-fittings';
type RateDraft = Record<(typeof RATE_FIELDS)[number][0] | 'currency', string>;
const EMPTY_RATES: RateDraft = { currency: '', gasPipePerMetre: '', liquidPipePerMetre: '', elbowEach: '', branchPairEach: '', riserEach: '' };

type ServiceKey = keyof AutoRouteServices;
interface ServiceTick { key: ServiceKey; label: string; aria: string; hint: string; service: HvacService }
/** Ducts: a duct-section swatch in the plan colour of the service. */
const DUCT_TICKS: ServiceTick[] = [
  { key: 'supplyDuct', label: 'Supply', aria: 'Route supply ducts', hint: 'Supply ducts from each ducted unit to its supply terminals — the optimiser\'s best life-cycle design', service: 'supply' },
  { key: 'returnDuct', label: 'Return', aria: 'Route return ducts', hint: 'Return ducts from each ducted unit\'s return terminals (grilles and return diffusers) back to its return collar', service: 'return' },
];
/** Pipes: a dot in the plan colour of the line (hvacServiceColors.ts, as the plan draws it). */
const PIPE_TICKS: ServiceTick[] = [
  { key: 'gas', label: 'Gas', aria: 'Route gas pipes', hint: 'Refrigerant gas line', service: 'gas' },
  { key: 'liquid', label: 'Liquid', aria: 'Route liquid pipes', hint: 'Refrigerant liquid line', service: 'liquid' },
  { key: 'condensate', label: 'Condensate', aria: 'Route condensate pipes', hint: 'Condensate drains to the gullies, by gravity', service: 'drain' },
];
const ALL_SERVICES: AutoRouteServices = { gas: true, liquid: true, condensate: true, supplyDuct: true, returnDuct: true };

function ServiceChip({ tick, checked, disabled, onToggle, duct }: { tick: ServiceTick; checked: boolean; disabled: boolean; onToggle: () => void; duct: boolean }) {
  const colors = HVAC_SERVICE_COLORS[tick.service];
  return (
    <label title={tick.hint}
      className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-xs transition-colors focus-within:ring-2 focus-within:ring-teal-600 ${checked ? 'border-slate-300 bg-white text-slate-800 shadow-sm' : 'border-transparent text-slate-500 hover:bg-white hover:text-slate-700'}`}>
      <input type="checkbox" className="h-3.5 w-3.5 accent-teal-700" checked={checked} disabled={disabled} onChange={onToggle} aria-label={tick.aria} />
      {duct && 'fill' in colors
        ? <span className={`inline-block h-2.5 w-3.5 rounded-[2px] border-[1.5px] ${checked ? '' : 'opacity-50'}`} style={{ borderColor: colors.stroke, background: colors.fill }} aria-hidden="true" />
        : <span className={`inline-block h-2 w-2 rounded-full ${checked ? '' : 'opacity-50'}`} style={{ background: colors.dot }} data-service-dot={tick.service} aria-hidden="true" />}
      {tick.label}
    </label>
  );
}

/**
 * How much of the run's time has gone and, once it can tell, about how long is left (autoRouteProgress.ts): redrawn
 * about four times a second by the controller, each step eased over the next, so it moves steadily.
 */
function AutoRouteProgressBar({ progress }: { progress: CondensateProgress }) {
  const fraction = Math.max(0, Math.min(1, progress.fraction ?? 0));
  const timeLeft = progress.timeLeftMs ?? null;
  return (
    <span className="flex shrink-0 items-center gap-1.5" data-testid="auto-route-progress">
      {/* (100 only when the answer is there: the bar stops short of full until then.) */}
      <span role="progressbar" aria-label="Auto route progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(fraction * 100)}
        className="block h-1.5 w-20 overflow-hidden rounded-full bg-slate-200">
        <span className="block h-full rounded-full bg-teal-600 transition-[width] duration-300 ease-linear" style={{ width: `${(fraction * 100).toFixed(1)}%` }} />
      </span>
      {timeLeft !== null && fraction < 1 ? <span className="whitespace-nowrap text-[11px] tabular-nums text-slate-500">{formatAutoRouteTimeLeft(timeLeft)}</span> : null}
    </span>
  );
}

export function AutoRouteAction({ profile, disabled = false, docked = false }: { profile?: ManufacturerRuleProfile; disabled?: boolean; docked?: boolean }) {
  const shown = useCondensatePreviewStore((state) => state.unified);
  const running = useCondensatePreviewStore((state) => state.running);
  // While it runs the overlays show what has finished; the review, the details and Apply wait for the whole answer.
  const unified = running ? null : shown;
  const progress = useCondensatePreviewStore((state) => state.progress);
  const message = useCondensatePreviewStore((state) => state.message);
  const setMessage = useCondensatePreviewStore((state) => state.setMessage);
  const approved = useCondensatePreviewStore((state) => state.approvedHopKeys);
  const reworking = useCondensatePreviewStore((state) => state.reworking);
  // An editor shows the review in its side panel: the docked toolbar keeps to one row (the panel has Apply, Discard and
  // the result; the run's progress and messages float on the plan), so the drawing never moves.
  const sidePanel = useAutoRouteReviewHostStore((state) => state.hosted) && docked;
  const condensateSettings = useSmartDrawingStore((state) => state.condensateSettings);
  const ductSettings = useSmartDrawingStore((state) => state.ductSettings);
  const setDuctSettings = useSmartDrawingStore((state) => state.setDuctSettings);
  const setCondensateSettings = useSmartDrawingStore((state) => state.setCondensateSettings);
  const [services, setServices] = useState<AutoRouteServices>(ALL_SERVICES);
  const [ductShape, setDuctShape] = useState<AutoDuctShape>(DEFAULT_AUTO_DUCT_SHAPE);
  const [ductFanSpeed, setDuctFanSpeed] = useState<FanSpeed>('hi');
  const [ductRebuild, setDuctRebuild] = useState(false);
  const [objective, setObjective] = useState<Objective>('balanced');
  const [scope, setScope] = useState<'drawing' | 'selection'>('drawing');
  const [rebuildExisting, setRebuildExisting] = useState(true);
  const [useRates, setUseRates] = useState(false);
  const [rateDraft, setRateDraft] = useState<RateDraft>(EMPTY_RATES);
  const [showOptions, setShowOptions] = useState(false);
  const units = useHvacUnits();
  const ip = units.system === 'ip';
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [panelLeft, setPanelLeft] = useState(0);

  useEffect(() => { setServices(readStoredAutoRouteServices()); }, []);
  useLayoutEffect(() => {
    if (docked) return;
    const place = () => {
      if (!anchorRef.current || !panelRef.current) return;
      const anchor = anchorRef.current.getBoundingClientRect();
      const width = panelRef.current.getBoundingClientRect().width;
      setPanelLeft(Math.max(12 - anchor.left, Math.min(0, window.innerWidth - 12 - width - anchor.left)));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [docked, showOptions, unified]);

  const toggleService = (key: ServiceKey) => {
    const next = { ...services, [key]: !services[key] };
    setServices(next);
    storeAutoRouteServices(next);
    if (unified) {
      discardAutoRoutePreview();
      setMessage('Services changed. Run Auto route to update the preview.');
    }
  };
  const ductsTicked = wantsDucts(services);
  const nothingTicked = !services.gas && !services.liquid && !services.condensate && !ductsTicked;

  const route = () => {
    let rates: AutoRouteCostRates | undefined;
    if (useRates && (services.gas || services.liquid)) {
      const values = RATE_FIELDS.map(([key]) => (rateDraft[key].trim() ? Number(rateDraft[key]) : Number.NaN));
      if (!/^[A-Za-z]{3}$/.test(rateDraft.currency.trim()) || values.some((value) => !Number.isFinite(value) || value < 0 || value > 1e9)) {
        setMessage('Enter a three-letter currency and all five rates, or turn off project rates.');
        setShowOptions(true);
        return;
      }
      // (In IP the pipe rates are typed per foot; the routing compares them per metre.)
      rates = {
        currency: rateDraft.currency.trim().toUpperCase(),
        gasPipePerMetre: units.fromDisplay('perLength', values[0]!), liquidPipePerMetre: units.fromDisplay('perLength', values[1]!),
        elbowEach: values[2]!, branchPairEach: values[3]!, riserEach: values[4]!,
      };
    }
    setShowOptions(false);
    // The building first: units off their place seated in the ceiling (their own undo step), when the drawing asks.
    const state = useSmartDrawingStore.getState();
    if (state.buildingParts.length && state.buildingSettings.routeInsideVoid && state.buildingSettings.seatUnitsFirst
      && unitFits(state.hvacElements, resolveBuilding(state.buildingParts, state.walls, state.rooms)).some((fit) => fit.status === 'off')) {
      requestSeatUnits();
    }
    runAutoRoute({ services, scope, profile, objective, rates, rebuildExisting, duct: { shape: ductShape, fanSpeed: ductFanSpeed, rebuildExisting: ductRebuild } });
  };
  // The review panel's Route again runs with these options.
  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => {
    const again = () => routeRef.current();
    window.addEventListener(AUTO_ROUTE_AGAIN_EVENT, again);
    return () => window.removeEventListener(AUTO_ROUTE_AGAIN_EVENT, again);
  }, []);

  const ducts = unified?.ducts ?? null;
  const refrigerant = unified?.refrigerant ?? null;
  const condensate = unified?.condensate ?? null;
  const refrigerantChanges = refrigerant ? refrigerant.elementsToAdd.length + refrigerant.removeElementIds.length + refrigerant.updates.length : 0;
  const condensateChanges = condensate ? condensate.elementsToAdd.length + condensate.removeElementIds.length : 0;
  const ductChanges = ducts ? ducts.elementsToAdd.length + ducts.removeElementIds.length + ducts.terminalUpdates.length : 0;
  const ductFeedback = autoRouteDuctFeedback(ducts);
  const ductsNeedAttention = ductFeedback?.needsAttention ?? false;
  const hasChanges = ductChanges + refrigerantChanges + condensateChanges > 0;
  const pendingHops = condensate?.hopProposals.filter((proposal) => !approved.includes(proposal.key)).length ?? 0;
  const review = unified ? buildAutoRouteReview(unified, approved) : null;
  const applyReason = review?.applyReason ?? null;
  const summary = unified ? [
    review?.state === 'blocked' ? 'Needs review' : review?.state === 'ready' ? 'Preview ready'
      : review?.state === 'faults' ? `Routed with ${faultCount(review.faults.length)}` : 'No new routes',
    ductFeedback?.summary,
    refrigerant && !refrigerantChanges ? 'refrigerant unchanged' : null,
    refrigerant && refrigerantChanges ? `refrigerant ${refrigerant.connectedIndoorIds.length}/${refrigerant.connectedIndoorIds.length + refrigerant.unconnectedIndoorIds.length}` : null,
    condensate ? `drains ${condensate.metrics.unitsConnected}/${condensate.metrics.unitsTotal}${condensate.networks.length ? ` · ${formatFallRatio(Math.min(...condensate.networks.map((network) => network.mainSlopePercent)))}` : ''}` : null,
    pendingHops ? `${pendingHops} hop${pendingHops === 1 ? '' : 's'} to approve` : null,
  ].filter(Boolean).join(' · ') : null;
  // A message (e.g. why Apply was refused) outranks the preview summary until the next run.
  const status = running ? progress?.stage ?? 'Calculating…' : message ?? summary;

  // The review shows in the editor's side panel (AutoRouteReviewPanel.tsx), opened as the preview is ready.
  const refrigerantShown = refrigerant ? (refrigerantChanges ? `${refrigerant.connectedIndoorIds.length}/${refrigerant.connectedIndoorIds.length + refrigerant.unconnectedIndoorIds.length}` : 'unchanged') : null;
  const chips = unified && !running && !message ? [
    ducts ? { key: 'ducts', label: 'Ducts', value: `${ductCoverage(ducts).done}/${ductCoverage(ducts).total}`, warn: ductsNeedAttention } : null,
    refrigerantShown ? { key: 'refrigerant', label: 'Refrigerant', value: refrigerantShown, warn: Boolean(refrigerant?.unconnectedIndoorIds.length) } : null,
    condensate ? { key: 'drains', label: 'Drains', value: `${condensate.metrics.unitsConnected}/${condensate.metrics.unitsTotal}`, warn: condensate.metrics.unitsConnected < condensate.metrics.unitsTotal } : null,
    pendingHops ? { key: 'hops', label: 'Hops to approve', value: String(pendingHops), warn: true } : null,
  ].filter((chip): chip is { key: string; label: string; value: string; warn: boolean } => chip !== null) : null;

  return (
    // Docked controls share the routing row; expanded panels take its full width.
    <div ref={anchorRef} className={docked ? 'contents' : 'relative flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1'} data-testid="auto-route-action"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (running) cancelAutoRoute();
        else setShowOptions(false);
      }}>
      <span className="flex min-w-0 max-w-full flex-wrap items-center gap-1" role="group" aria-label="Services to route">
        <span className="flex min-w-0 max-w-full flex-wrap items-center gap-0.5 rounded-md bg-slate-50" role="group" aria-label="Ducts">
          <span className="px-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400" aria-hidden="true">Duct</span>
          {DUCT_TICKS.map((tick) => (
            <ServiceChip key={tick.key} tick={tick} duct checked={Boolean(services[tick.key])} disabled={running} onToggle={() => toggleService(tick.key)} />
          ))}
        </span>
        <span className="flex min-w-0 max-w-full flex-wrap items-center gap-0.5 rounded-md bg-slate-50" role="group" aria-label="Pipes">
          <span className="px-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400" aria-hidden="true">Pipe</span>
          {PIPE_TICKS.map((tick) => (
            <ServiceChip key={tick.key} tick={tick} duct={false} checked={Boolean(services[tick.key])} disabled={running} onToggle={() => toggleService(tick.key)} />
          ))}
        </span>
      </span>
      <button type="button" onClick={running ? cancelAutoRoute : route} disabled={(disabled || nothingTicked) && !running}
        title={nothingTicked ? 'Tick at least one service' : 'Route the ticked services together (ducts, then refrigerant, then condensate), clash-checked against each other; preview before applying'}
        className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-teal-700 px-2.5 text-xs font-medium text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-1 disabled:opacity-40">
        {running ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
        {running ? 'Cancel' : unified ? 'Route again' : 'Auto route'}
      </button>
      {unified && !running && !sidePanel ? (
        <>
          <button type="button" onClick={() => applyAutoRoutePreview()} disabled={!hasChanges || Boolean(applyReason) || reworking !== null}
            title={reworking ?? applyReason ?? (hasChanges ? 'Commit every ticked service (and the approved hops) as one undo step' : 'Nothing to apply — open the status for the reason')}
            className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:opacity-40 ${review?.state === 'faults'
              ? 'bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-600' : 'bg-teal-700 hover:bg-teal-800 focus-visible:ring-teal-600'}`}>
            <Check size={13} /> {review?.state === 'faults' ? `Apply with ${faultCount(review.faults.length)}` : 'Apply'}
          </button>
          <button type="button" onClick={discardAutoRoutePreview}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            <X size={13} /> Discard
          </button>
        </>
      ) : null}
      <button type="button" aria-label="Auto route options" aria-expanded={showOptions} disabled={running}
        onClick={() => setShowOptions(!showOptions)} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-40">
        <SlidersHorizontal size={14} />
      </button>
      {running && progress && !sidePanel ? <AutoRouteProgressBar progress={progress} /> : null}
      {sidePanel ? null : chips ? (
        // The preview at a glance; Review opens the side panel (AutoRouteReviewPanel.tsx).
        <span role="status" aria-live="polite" aria-label={status ?? undefined} data-testid="auto-route-status-chips"
          className={`flex min-w-0 flex-wrap items-center gap-1 ${docked ? 'flex-1 basis-8' : 'max-w-[32rem]'}`}>
          <span className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${applyReason || review?.state === 'faults'
            ? 'bg-amber-100 text-amber-900' : review?.state === 'ready' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
            {applyReason || review?.state === 'faults' ? <AlertTriangle size={12} aria-hidden="true" /> : <CheckCircle2 size={12} aria-hidden="true" />}
            {applyReason ? 'Needs review' : review?.state === 'ready' ? 'Ready' : review?.state === 'faults' ? faultCount(review.faults.length) : 'No new routes'}
          </span>
          {chips.map((chip) => (
            <span key={chip.key} className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] ${chip.warn
              ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-600'}`}>
              {chip.label} <span className="font-semibold tabular-nums text-slate-800">{chip.value}</span>
            </span>
          ))}
          {canPutRight(unified) ? <button type="button" onClick={() => { setShowOptions(false); void putItRight(); }} data-testid="auto-route-put-right-chip"
            title="Change what stops it (raise the slab, seat and turn units, add diffusers, fit pumps) and lay everything again; shown before it is kept"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-teal-700 px-2 text-[11px] font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            <Wand2 size={11} aria-hidden="true" /> Put it right</button> : null}
          <button type="button" onClick={() => { setShowOptions(false); openAutoRouteReview(); }} data-testid="auto-route-open-review"
            className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full px-2 text-[11px] font-medium text-teal-800 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            Review <ChevronRight size={12} aria-hidden="true" />
          </button>
        </span>
      ) : status ? (
        <span role="status" aria-live="polite" className={docked ? 'min-w-0 flex-1 basis-8' : 'min-w-0 max-w-[24rem]'}>
          {unified && !running ? <button type="button" onClick={() => { setShowOptions(false); openAutoRouteReview(); }}
            className={`flex min-h-7 w-full min-w-0 items-center gap-1 rounded px-1 text-left text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${applyReason || ductsNeedAttention ? 'text-amber-800' : 'text-slate-600'}`} title={status}>
            {applyReason || ductsNeedAttention ? <AlertTriangle size={13} className="shrink-0" aria-hidden="true" /> : null}
            <span className="truncate">{status}</span>
            <ChevronRight size={13} className="shrink-0" aria-hidden="true" />
          </button> : <span className="block truncate px-1 text-xs leading-7 text-slate-600" title={status}>{status}</span>}
        </span>
      ) : null}

      {showOptions ? (
        <div ref={panelRef} style={docked ? undefined : { left: panelLeft }}
          className={docked
            ? 'relative mt-1 w-full max-w-4xl basis-full rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs'
            : 'absolute top-full z-30 mt-2 max-h-[min(78vh,720px)] w-[400px] max-w-[calc(100vw-24px)] space-y-3 overflow-auto rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-lg'}>
          <div className="sticky -top-3 z-10 -mx-3 -mt-3 flex items-center justify-between border-b border-slate-100 bg-white px-3 py-2 font-semibold text-slate-800">
            Auto route options
            <button type="button" aria-label="Close" onClick={() => setShowOptions(false)} className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"><X size={14} /></button>
          </div>
          {showOptions ? (
            <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] items-start gap-x-4 gap-y-3 [&_fieldset]:min-w-0 [&_select]:max-w-full [&_select]:min-w-0">
              <AutoRouteBuildingRow disabled={running} />
              <label className="col-span-full block space-y-1 text-slate-600">
                <span>Units</span>
                <select value={scope} onChange={(event) => setScope(event.target.value as 'drawing' | 'selection')} className="w-full rounded-md border border-slate-200 p-2">
                  <option value="drawing">All units in the drawing</option>
                  <option value="selection">Selected units (and their selected gullies, diffusers, grilles)</option>
                </select>
              </label>
              <details className="col-span-full rounded-md bg-slate-100/70 px-2 text-slate-600">
              <summary className="min-h-7 cursor-pointer py-1 leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">Routing order &amp; clash checks</summary>
              <ol className="space-y-0.5 pb-2 leading-4 text-slate-500">
                <li><span className="font-medium text-slate-600">1 · Ducts</span> — each ducted unit to its terminals, the optimiser's best life-cycle design.</li>
                <li><span className="font-medium text-slate-600">2 · Refrigerant</span> — around the ducts; gas and liquid as a pair (one ticked keeps room for the other).</li>
                <li><span className="font-medium text-slate-600">3 · Condensate</span> — falls to its gullies around both (below, else above, else a hop you approve).</li>
                <li>Everything new is clash-checked in 3D against the rest before you apply.</li>
              </ol>
              </details>
              <fieldset className="space-y-2" disabled={!ductsTicked}>
                <legend className="font-medium text-slate-700">Ducts</legend>
                <div className="space-y-1 text-slate-600">
                  <span>Shape</span>
                  <div className="grid grid-cols-2 gap-0.5 rounded-md border border-slate-200 bg-white p-0.5" role="radiogroup" aria-label="Auto route duct shape">
                    {AUTO_DUCT_SHAPE_OPTIONS.map((option) => (
                      <button key={option.key} type="button" role="radio" aria-checked={ductShape === option.key} title={option.hint} onClick={() => setDuctShape(option.key)}
                        className={`flex items-center justify-center gap-1 rounded px-1 py-1 text-[11px] ${ductShape === option.key ? 'bg-sky-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                        {option.icon}{option.label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center justify-between gap-3 text-slate-600">
                  <span>Sizing</span>
                  <select value={ductSettings.autoSizingMethod} aria-label="Auto route duct sizing"
                    onChange={(event) => setDuctSettings({ autoSizingMethod: event.target.value as typeof ductSettings.autoSizingMethod })}
                    className="rounded-md border border-slate-200 p-1.5"
                    title="Constant friction sizes at the project's friction rates and velocity limits (Duct Systems settings); the Auto duct card sets them per unit">
                    <option value="life-cycle">Life-cycle optimum</option>
                    <option value="constant-friction">Constant friction · {units.fmt('friction', ductSettings.autoFrictionSupplyPaPerM)}</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-3 text-slate-600">
                  <span>Fan speed (airflow)</span>
                  <select value={ductFanSpeed} onChange={(event) => setDuctFanSpeed(event.target.value as FanSpeed)} aria-label="Auto route duct fan speed"
                    className="rounded-md border border-slate-200 p-1.5">
                    {FAN_SPEEDS.map((speed) => <option key={speed} value={speed}>{FAN_SPEED_LABELS[speed]}</option>)}
                  </select>
                </label>
                <label className="flex items-start gap-2 text-slate-600">
                  <input type="checkbox" checked={ductRebuild} onChange={(event) => setDuctRebuild(event.target.checked)} className="mt-0.5" aria-label="Auto route rebuild existing ducts" />
                  <span>Rebuild existing ducts (replace the run on a collar and its branches)</span>
                </label>
                <p className="leading-4 text-slate-500">Costs, sizes and the frontier of each unit: select it and use the Auto duct card.</p>
              </fieldset>
              <fieldset className="space-y-2" disabled={!services.gas && !services.liquid}>
                <legend className="font-medium text-slate-700">Refrigerant</legend>
                <label className="block space-y-1 text-slate-600">
                  <span>Optimize for</span>
                  <select value={objective} onChange={(event) => setObjective(event.target.value as Objective)} className="w-full rounded-md border border-slate-200 p-2">
                    <option value="balanced">Balanced cost and routing</option>
                    <option value="cost">Lowest estimated installation cost</option>
                    <option value="fewest-fittings">Fewest fittings, then shortest runs</option>
                  </select>
                </label>
                <label className="flex items-start gap-2 text-slate-600">
                  <input type="checkbox" checked={rebuildExisting} onChange={(event) => setRebuildExisting(event.target.checked)} className="mt-0.5" />
                  <span>Optimize eligible complete layouts (manual edits and locks are kept)</span>
                </label>
                <label className="flex items-center gap-2 text-slate-600">
                  <input type="checkbox" checked={useRates} onChange={(event) => setUseRates(event.target.checked)} /> Use project installation rates
                </label>
                {useRates ? (
                  <div className="space-y-2 rounded-lg bg-slate-50 p-2">
                    <label className="flex items-center justify-between gap-3 text-slate-600">Currency
                      <input aria-label="Cost currency" value={rateDraft.currency} maxLength={3} placeholder="e.g. EUR"
                        onChange={(event) => setRateDraft({ ...rateDraft, currency: event.target.value.toUpperCase() })}
                        className="w-24 rounded border border-slate-200 px-2 py-1" />
                    </label>
                    {RATE_FIELDS.map(([key, label]) => (
                      <label key={key} className="flex items-center justify-between gap-3 text-slate-600">{ip ? label.replace(' / m', ` ${units.unit('perLength')}`) : label}
                        <input aria-label={label} type="number" min={0} step="any" value={rateDraft[key]}
                          onChange={(event) => setRateDraft({ ...rateDraft, [key]: event.target.value })}
                          className="w-24 rounded border border-slate-200 px-2 py-1 text-right" />
                      </label>
                    ))}
                  </div>
                ) : null}
                <p className="leading-4 text-slate-500">Rules: {profile?.family ?? 'Current project defaults'}.</p>
              </fieldset>
              <fieldset className="space-y-2" disabled={!services.condensate}>
                <legend className="font-medium text-slate-700">Condensate</legend>
                <label className="block space-y-1 text-slate-600">
                  <span>Drain pumps</span>
                  <select value={condensateSettings.pumpPolicy} onChange={(event) => setCondensateSettings({ pumpPolicy: event.target.value as typeof condensateSettings.pumpPolicy })} className="w-full rounded-md border border-slate-200 p-2">
                    <option value="always">Rise to the high point at the unit</option>
                    <option value="when-needed">Lift only as high as the fall needs</option>
                    <option value="never">Gravity only (ignore pumps)</option>
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {/* In IP a fall is typed in in/ft (1/8 in/ft is 0.125); the settings keep %. */}
                  {(['minSlopePercent', 'preferredSlopePercent'] as const).map((key) => (
                    <label key={key} className="space-y-1 text-slate-600">
                      <span>{key === 'minSlopePercent' ? 'Minimum' : 'Preferred'} fall {units.unit('slope')}</span>
                      <FallInput percent={condensateSettings[key]} ip={ip} label={`${key === 'minSlopePercent' ? 'Minimum' : 'Preferred'} fall`}
                        onCommit={(value) => setCondensateSettings({ [key]: value })} />
                    </label>
                  ))}
                </div>
                <label className="block space-y-1 text-slate-600">
                  <span>Pipe system</span>
                  <select value={condensateSettings.pipeSystem} onChange={(event) => setCondensateSettings({ pipeSystem: event.target.value as typeof condensateSettings.pipeSystem })} className="w-full rounded-md border border-slate-200 p-2">
                    <option value="bs-en-1329">Metric uPVC waste (BS EN 1329)</option>
                    <option value="jis-vp">JIS PVC VP</option>
                    <option value="astm-sch40">PVC Schedule 40 (ASTM)</option>
                  </select>
                </label>
              </fieldset>
              <button type="button" onClick={route} disabled={nothingTicked} className="col-span-full h-7 w-full rounded-md bg-teal-700 font-medium text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-1 disabled:opacity-40">Auto route</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
