'use client';

/**
 * The Auto route review, as the side panel shows it (AutoRouteReviewPanel.tsx): one headline, the three services as
 * tiles, the totals, then what needs the user first (each with its one-click action), then folded sections. A unit's
 * row lights the unit up on the drawing while hovered, and a click takes the plan to it.
 */
import { AlertTriangle, ArrowUpToLine, Check, CheckCircle2, ChevronRight, Circle, Droplets, Focus, Info, LayoutGrid, Network, RotateCw, Shuffle, Wind, X } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { shallow } from 'zustand/shallow';

import { raiseSoffitCommand, soffitWithSeatedTerminals } from '../../../building/buildingCommands';
import { useSmartDrawingStore } from '../../../store';
import { generateId } from '../../../utils/geometry';

import { RouteFaultsCard } from './RouteFaultsCard';
import { autoRouteDuctFeedback, ductCoverage } from './autoRouteDuctFeedback';
import { buildAutoRouteReview, ductUnitReview } from './autoRouteReviewModel';
import { goToElement } from './checks/designCheckUiStore';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { connectionRatioMessage } from './connectionRatio';
import { DuctUnitAccessoriesList } from './duct/DuctUnitAccessoriesList';
import { farAssignments } from './duct/airSystemAssignment';
import { assignmentWallsOf, reassignToNearestUnits } from './duct/airSystemController';
import { ceilingReturnChange } from './duct/ceilingReturn';
import { airDistributionText } from './duct/ductAirDistribution';
import type { AutoRouteDuctAdvice, AutoRouteDuctUnit } from './duct/ductAutoRoute';
import { formatCost } from './duct/ductEconomics';
import { proposeTerminals } from './duct/ductUnitAdvice';
import { useTerminalProposalStore } from './duct/terminalProposalStore';
import { HVAC_SERVICE_COLORS } from './hvacServiceColors';
import { requestHvacRotate } from './move/hvacMoveBus';
import { PutRightChanges } from './putRight/PutRightPanel';
import { RouteAssistantCard } from './putRight/RouteAssistantCard';
import { plainProblems } from './putRight/plainReasons';
import { applyOptimalRoomLayout } from './putRight/putRightRoomLayout';
import { faultCount } from './routeFaults';
import type { UnifiedAutoRouteResult } from './unifiedAutoRoute';
import { unitTurnText } from './unitOrientation';
import { sizesText } from './units/hvacUnits';
import { useHvacUnits } from './units/useHvacUnits';

function inspect(ids: readonly string[]): void {
  const state = useSmartDrawingStore.getState();
  // Proposed IDs are not yet in the model. Select the existing participants
  // only, so reviewing a clash never creates a dangling model selection.
  const existing = new Set(state.hvacElements.map(element => element.id));
  const selected = ids.filter(id => existing.has(id));
  if (!selected.length) return;
  state.setSelectedIds(selected);
  window.dispatchEvent(new Event('smart-drawing:open-properties-panel'));
}

/** Lights a unit up on the drawing while its row is hovered (the drain overlay draws the halo). */
const highlight = (unitId: string | null) => useCondensatePreviewStore.getState().setHighlightUnit(unitId);
/** Takes the plan to an element of the drawing (a unit, a terminal). */
function showOnPlan(id: string): void {
  const element = useSmartDrawingStore.getState().hvacElements.find(candidate => candidate.id === id);
  if (element) goToElement(element, 4000);
}

function ServiceTile({ label, done, total, detail, blocked, icon: Icon, color }: {
  label: string; done: number; total: number; detail: string; blocked: boolean; icon: typeof Wind; color: string;
}) {
  const share = total > 0 ? Math.min(1, done / total) : 1;
  return <div className={`min-w-0 rounded-xl border p-2.5 ${blocked ? 'border-amber-200 bg-amber-50/70' : 'border-slate-200 bg-white'}`} data-testid="auto-route-service-tile">
    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500"><Icon size={13} style={{ color }} aria-hidden="true" />{label}</div>
    <div className={`mt-1 text-[18px] font-semibold leading-6 tabular-nums ${blocked ? 'text-amber-900' : 'text-slate-900'}`}>
      {done}<span className="text-[13px] font-medium text-slate-400">/{total}</span>
    </div>
    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
      <div className="h-full rounded-full" style={{ width: `${share * 100}%`, background: blocked ? '#f59e0b' : color }} />
    </div>
    <p className="mt-1 truncate text-[10.5px] text-slate-500">{detail}</p>
  </div>;
}

/** A section that folds: its title, a count, and its rows. */
function Fold({ title, count, badge, open, children, testId }: { title: string; count?: number; badge?: string; open?: boolean; children: ReactNode; testId?: string }) {
  return <details open={open} className="group rounded-xl border border-slate-200 bg-white [&_summary::-webkit-details-marker]:hidden" data-testid={testId}>
    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12px] font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
      <ChevronRight size={13} className="shrink-0 text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {badge ? <span className="rounded-full bg-amber-100 px-2 text-[10.5px] font-semibold leading-[18px] text-amber-900">{badge}</span> : null}
      {count !== undefined ? <span className="rounded-full bg-slate-100 px-2 text-[10.5px] font-semibold leading-[18px] tabular-nums text-slate-600">{count}</span> : null}
    </summary>
    <div className="space-y-2 border-t border-slate-100 px-3 py-2.5">{children}</div>
  </details>;
}

/** Something that needs the user, with its action. */
function Attention({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-[11.5px] leading-[17px] text-amber-950" role="note" data-testid={testId}>
    <p className="flex items-start gap-1.5 font-semibold"><AlertTriangle size={13} className="mt-[2px] shrink-0 text-amber-600" aria-hidden="true" />{title}</p>
    <div className="mt-1 pl-[19px]">{children}</div>
  </div>;
}

const metres = (mm: number) => (mm / 1000).toFixed(1);
/** A unit's model from its library label ("MHI Outdoor VRF — FDC280KXZE1 (3D)" -> "FDC280KXZE1"). */
const shortModel = (label: string) => (label.split('—').pop() ?? label).replace(/\s*\(3D\)\s*$/, '').trim() || label;

/**
 * The terminals this proposal routes that are served by a far unit (another
 * unit in their room is much nearer) and no duct reaches yet: their long ducts
 * cross the room and box in the other units', so they are worth reassigning
 * before anything else.
 */
function FarTerminalsBanner({ result, onRouteAgain }: { result: UnifiedAutoRouteResult; onRouteAgain?: () => void }) {
  const { hvacElements, rooms, walls, ductSettings } = useSmartDrawingStore(state => ({
    hvacElements: state.hvacElements, rooms: state.rooms, walls: state.walls, ductSettings: state.ductSettings,
  }), shallow);
  const far = useMemo(() => {
    const routed = new Set(result.ducts?.units.flatMap(unit => unit.terminalIds ?? []) ?? []);
    return farAssignments(hvacElements, rooms, assignmentWallsOf(walls), ductSettings).filter(entry => !entry.ducted && routed.has(entry.terminalId));
  }, [result, hvacElements, rooms, walls, ductSettings]);
  if (!far.length) return null;
  return <Attention title={`${far.length} terminal${far.length === 1 ? ' is' : 's are'} served by far units`} testId="auto-route-far-terminals">
    <p>{far.map(entry => `${entry.tag}: ${entry.unitTag} ${metres(entry.distanceMm)} m, ${entry.nearestTag} ${metres(entry.nearestDistanceMm)} m`).join(' · ')}.
      {' '}Their ducts cross the room and box in the other units' ducts.</p>
    <button type="button" onClick={() => { reassignToNearestUnits(far.map(entry => entry.terminalId)); onRouteAgain?.(); }}
      title="Give them to the nearest units in their room, balanced by airflow (one undo), then run Auto route again with the same options"
      className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-amber-700">
      <Shuffle size={12} aria-hidden="true" /> Reassign and route again</button>
  </Attention>;
}

const adviceButton = 'mt-1.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium';

/** Gives a unit short of fall a drain pump (one undo; the unit's "Drain pump" setting), then routes again. */
function fitPump(unitId: string, onRouteAgain?: () => void): void {
  const state = useSmartDrawingStore.getState();
  const unit = state.hvacElements.find(element => element.id === unitId);
  if (!unit) return;
  state.commitHvacElementCommand('Fit condensate pump', { updates: [{ id: unitId, updates: { properties: { ...unit.properties, hasDrainPump: true, drainPumpSetBy: 'user' } } }] });
  onRouteAgain?.();
}

/** Turns the unit as advised (ducts, pipes and drains follow; one undo), then routes again. */
/** The unit's return air through the ceiling void (its grilles open to it, no return ducts; one undo), then route again. */
function returnThroughCeiling(unitId: string, onRouteAgain?: () => void): void {
  const state = useSmartDrawingStore.getState();
  const change = ceilingReturnChange(state.hvacElements, state.rooms, unitId, true);
  if (change.refused) {
    useCondensatePreviewStore.getState().setMessage(change.refused);
    return;
  }
  state.commitHvacElementCommand('Return through the ceiling', {
    updates: change.updates.map((element) => ({ id: element.id, updates: { properties: element.properties, height: element.height } })),
  });
  onRouteAgain?.();
}

/** Where the unit stands on a slab or roof (its placement recorded it), that part's id. */
function standsOnPartId(unitId: string): string | undefined {
  const unit = useSmartDrawingStore.getState().hvacElements.find((element) => element.id === unitId);
  const id = unit?.properties?.packagedRoofPartId;
  return typeof id === 'string' ? id : undefined;
}

/**
 * The slab or roof over the unit's ducts raised until its underside reaches the level they need (its walls follow,
 * the units and roof drains on it ride with it; one undo step), then route again.
 */
function raiseSoffit(unitId: string, fromMm: number, toMm: number, onRouteAgain?: () => void): void {
  const state = useSmartDrawingStore.getState();
  const made = raiseSoffitCommand(fromMm, toMm, state.buildingParts, state.walls, state.rooms, state.hvacElements, standsOnPartId(unitId));
  if (!made) {
    useCondensatePreviewStore.getState().setMessage(`No slab or roof has its underside at ${fromMm} mm: raise the soffit in the Building panel, then route again.`);
    return;
  }
  state.commitBuildingCommand(made.part.kind === 'slab' ? 'Raise the slab' : 'Raise the roof', made.command);
  onRouteAgain?.();
}

/**
 * The soffit a "raise the soffit" advice's button goes to: the level the ducts need, and as much again as the unit's
 * terminals will rise where Auto route seats them flush in the ceiling once the void takes them (the drawing seats
 * units first).
 */
function raiseTarget(unit: AutoRouteDuctUnit, fromMm: number, toMm: number): { soffitMm: number; riseMm: number } {
  const state = useSmartDrawingStore.getState();
  if (!state.buildingSettings.routeInsideVoid || !state.buildingSettings.seatUnitsFirst) return { soffitMm: toMm, riseMm: 0 };
  const ids = new Set(unit.terminalIds ?? []);
  const terminals = state.hvacElements.filter((element) => ids.has(element.id));
  return soffitWithSeatedTerminals(fromMm, toMm, state.buildingParts, state.walls, state.rooms, terminals, standsOnPartId(unit.unitId));
}

/** The part a "raise the soffit" advice moves, as the button names it, and the level it goes to (null: no part gives it). */
function soffitTarget(unitId: string, fromMm: number, toMm: number): { name: string; topMm: number } | null {
  const state = useSmartDrawingStore.getState();
  const made = raiseSoffitCommand(fromMm, toMm, state.buildingParts, state.walls, state.rooms, [], standsOnPartId(unitId));
  if (!made) return null;
  const name = made.part.kind === 'roof' ? 'roof' : made.part.role === 'roof' ? 'roof slab' : 'slab';
  return { name, topMm: made.topMm };
}

function turnUnit(unitId: string, angleDeg: number, onRouteAgain?: () => void): void {
  useSmartDrawingStore.getState().setSelectedIds([unitId]);
  if (requestHvacRotate({ angleDeg, pivot: 'group' })) onRouteAgain?.();
  else useCondensatePreviewStore.getState().setMessage('The unit cannot be turned there: a placement rule stops it. Turn it in its properties, or move it first.');
}

/**
 * What puts a unit right, each with its one-click change: a quarter turn so
 * its collars face its terminals; the terminals a service needs, proposed on
 * the drawing first and added (one undo) only when asked.
 */
function UnitAdvice({ unit, onRouteAgain }: { unit: AutoRouteDuctUnit; onRouteAgain?: () => void }) {
  const proposal = useTerminalProposalStore(state => state.proposal);
  const units = useHvacUnits();
  if (!unit.advice?.length) return null;
  const neck = (mm: number) => sizesText(`Ø${mm}`, units.system);
  const propose = (advice: Extract<AutoRouteDuctAdvice, { kind: 'add-terminals' }>) => {
    const state = useSmartDrawingStore.getState();
    const next = proposeTerminals(state.hvacElements, state.rooms, unit.unitId, unit.terminalIds ?? [], advice.service, advice.airflowM3h, state.ductSettings, generateId);
    useTerminalProposalStore.getState().setProposal(next);
    if (!next) useCondensatePreviewStore.getState().setMessage('No free ceiling in the room to place them: add the terminals by hand.');
  };
  const add = () => {
    if (!proposal) return;
    useSmartDrawingStore.getState().commitHvacElementCommand('Add air terminals', {
      add: proposal.add,
      updates: proposal.updates.map(element => ({ id: element.id, updates: {
        modelLabel: element.modelLabel, subtype: element.subtype, position: element.position,
        width: element.width, depth: element.depth, height: element.height, properties: element.properties,
      } })),
      selectedIds: [],
    });
    useTerminalProposalStore.getState().setProposal(null);
    onRouteAgain?.();
  };
  return <div className="space-y-1.5" data-testid="auto-route-unit-advice">
    {unit.advice.map(advice => {
      if (advice.kind === 'raise-soffit') {
        const raise = raiseTarget(unit, advice.soffitMm, advice.neededSoffitMm);
        const target = soffitTarget(unit.unitId, advice.soffitMm, raise.soffitMm);
        return <div key="soffit" className="rounded-lg border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-950">
          <p className="break-words">{units.text(advice.message)}</p>
          {target ? <button type="button" onClick={() => raiseSoffit(unit.unitId, advice.soffitMm, raise.soffitMm, onRouteAgain)} data-testid="auto-route-raise-soffit"
            title={`The ${target.name} goes up until its underside is at the level the ducts need: the walls under it follow, the units on it ride with it (one undo step), then Auto route runs again`}
            className={`${adviceButton} bg-amber-600 text-white hover:bg-amber-700`}><ArrowUpToLine size={12} aria-hidden="true" /> {units.text(`Raise the ${target.name} to ${target.topMm} mm and route again`)}</button>
            : <p className="mt-1 text-amber-800">Raise the soffit in the Building panel, then route again.</p>}
          {target && raise.riseMm > 0
            ? <p className="mt-1 text-amber-800" data-testid="auto-route-raise-seated">{units.text(`${raise.riseMm} mm of it for the terminals: once it is up they are seated flush in the ceiling, ${raise.riseMm} mm higher, and the ducts rise with them.`)}</p>
            : null}
        </div>;
      }
      if (advice.kind === 'ceiling-return') {
        return <div key="ceiling" className="rounded-lg border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-950">
          <p className="break-words">{units.text(advice.message)}</p>
          <button type="button" onClick={() => returnThroughCeiling(unit.unitId, onRouteAgain)} data-testid="auto-route-ceiling-return"
            title="The unit's return grilles open into the ceiling void, which carries the air back to it: no return ducts (one undo step), then Auto route runs again"
            className={`${adviceButton} bg-amber-600 text-white hover:bg-amber-700`}><ArrowUpToLine size={12} aria-hidden="true" /> Return through the ceiling and route again</button>
        </div>;
      }
      const open = advice.kind === 'add-terminals' && proposal?.unitId === unit.unitId && proposal.service === advice.service ? proposal : null;
      return <div key={advice.kind === 'turn-unit' ? 'turn' : advice.service} className="rounded-lg border border-amber-200 bg-amber-50/70 p-2 text-[11px] text-amber-950">
        <p className="break-words">{units.text(advice.message)}</p>
        {advice.kind === 'turn-unit'
          ? <button type="button" onClick={() => turnUnit(unit.unitId, advice.angleDeg, onRouteAgain)} data-testid="auto-route-turn-unit"
            title="Turn the unit about its centre (its ducts, pipes and drains follow; one undo), then run Auto route again"
            className={`${adviceButton} bg-amber-600 text-white hover:bg-amber-700`}><RotateCw size={12} aria-hidden="true" /> Turn {advice.angleDeg}° and route again</button>
          : open
            ? <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={add} data-testid="auto-route-add-terminals"
                title="Add the terminals shown dashed on the drawing (and re-neck the ones there) as one undo step, then run Auto route again"
                className={`${adviceButton} bg-amber-600 text-white hover:bg-amber-700`}><Check size={12} aria-hidden="true" />
                {open.add.length ? `Add ${open.add.length} terminal${open.add.length === 1 ? '' : 's'}` : `Make them ${neck(open.neckMm)}`} and route again</button>
              <button type="button" onClick={() => useTerminalProposalStore.getState().setProposal(null)}
                className={`${adviceButton} border border-amber-300 bg-white text-amber-900 hover:bg-amber-100`}><X size={12} aria-hidden="true" /> Cancel</button>
              <p className="w-full text-[10px] text-amber-800">{open.total} × {neck(open.neckMm)} in all: {open.add.length} new (dashed on the drawing){open.updates.length ? `, ${open.updates.length} there ${open.updates.length === 1 ? 'joins' : 'join'} the unit's air system at ${neck(open.neckMm)}` : ''}.</p>
              {open.air
                ? <p className={`w-full text-[10px] ${open.air.verdict === 'even' ? 'text-amber-800' : 'font-medium text-amber-950'}`} data-testid="auto-route-proposal-air">
                  {units.text(airDistributionText(open.air, open.oneRowAhead))}</p>
                : null}
            </div>
            : <button type="button" onClick={() => propose(advice)} data-testid="auto-route-propose-terminals"
              title="Show where the terminals would go: in rows ahead of the unit's collar, clear of walls, units and the other service; supply diffusers laid out for the air they throw (ASHRAE's ADPI)"
              className={`${adviceButton} bg-amber-600 text-white hover:bg-amber-700`}><LayoutGrid size={12} aria-hidden="true" /> Propose terminals</button>}
      </div>;
    })}
  </div>;
}

export function AutoRouteResultPanel({ result, approved, toggleHop, onRouteAgain }: {
  result: UnifiedAutoRouteResult; approved: readonly string[]; toggleHop: (key: string) => void;
  /** Runs Auto route again with the same options (after a reassignment). */
  onRouteAgain?: () => void;
}) {
  const existingElements = useSmartDrawingStore(state => state.hvacElements);
  const existingIds = new Set(existingElements.map(element => element.id));
  // What is not laid, in plain words: one card says it all (the rest of the panel does not say it again).
  const problems = useMemo(() => plainProblems(result, existingElements), [result, existingElements]);
  const review = buildAutoRouteReview(result, approved, id => existingElements.find(element => element.id === id)?.label || id);
  const { ducts, refrigerant, condensate } = result;
  const equipmentToReview = refrigerant?.connectedIndoorIds.find(id => existingIds.has(id));
  const feedback = autoRouteDuctFeedback(ducts);
  // Engine sentences in the display system (their SI figures with the IP ones beside them in IP).
  const units = useHvacUnits();
  const StatusIcon = review.state === 'blocked' ? AlertTriangle : review.state === 'ready' ? CheckCircle2 : Circle;
  // (What the faults' card says is not said again under "Needs attention".)
  const ratios = review.faults.some(fault => fault.code === 'CONNECTION_RATIO') ? [] : refrigerant?.connectionRatios ?? [];
  const attentionCount = ratios.length + (problems.length ? 0 : review.issues.length + (feedback?.additionalIssues.length ? 1 : 0));
  const unitFaults = new Map<string, number>();
  for (const fault of review.faults) if (fault.unitId) unitFaults.set(fault.unitId, (unitFaults.get(fault.unitId) ?? 0) + 1);
  const turns = result.orientation?.turns ?? [];
  const kept = result.orientation?.kept ?? [];
  const coverage = ducts ? ductCoverage(ducts) : null;
  const headline = review.state === 'blocked' ? 'Resolve before applying'
    : review.state === 'ready' ? (attentionCount ? `Ready · ${attentionCount} thing${attentionCount === 1 ? '' : 's'} to look at` : 'Ready to apply')
      : 'No changes proposed';
  const subline = review.state === 'blocked' ? 'The drawing has not changed. Fix what is listed under Needs attention.'
    : review.state === 'ready' ? 'No faults found by the design checks. Apply keeps it as one undo step.'
      : 'The existing layout is already the best found for the units chosen.';
  return <div className="space-y-3 text-[12px] leading-[18px] text-slate-600" data-testid="auto-route-review">
    {problems.length ? <RouteAssistantCard result={result} problems={problems} partialApply={review.partialApply} onRouteAgain={onRouteAgain} />
      : review.state === 'faults' ? <RouteFaultsCard faults={review.faults} /> : <div className={`rounded-xl border p-3 ${review.state === 'blocked'
      ? 'border-amber-200 bg-amber-50 text-amber-950' : review.state === 'ready'
        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
      <div className="flex items-start gap-2" role="status">
        <StatusIcon size={18} className={`mt-[1px] shrink-0 ${review.state === 'blocked' ? 'text-amber-600' : review.state === 'ready' ? 'text-emerald-600' : 'text-slate-400'}`} aria-hidden="true" />
        <div><p className="text-[13px] font-semibold">{headline}</p>
          <p className="mt-0.5 text-[11.5px] opacity-80">{subline}</p></div>
      </div>
    </div>}
    {review.faults.length && (problems.length || review.state === 'blocked') ? <RouteFaultsCard faults={review.faults} folded /> : null}
    <PutRightChanges result={result} />

    <div className="grid grid-cols-3 gap-2" aria-label="Proposed service coverage">
      {ducts && coverage ? <ServiceTile label="Ducts" icon={Wind} done={coverage.done} total={coverage.total} color={HVAC_SERVICE_COLORS.supply.stroke}
        detail={ducts.unservedTerminalIds?.length ? `${ducts.unservedTerminalIds.length} terminals unserved` : 'units laid out'}
        blocked={review.failedDuctUnits.length > 0 || Boolean(ducts.unservedTerminalIds?.length) || Boolean(ducts.busyCollars?.length)} /> : null}
      {refrigerant ? <ServiceTile label="Refrigerant" icon={Network} done={refrigerant.connectedIndoorIds.length}
        total={refrigerant.connectedIndoorIds.length + refrigerant.unconnectedIndoorIds.length} color={HVAC_SERVICE_COLORS.gas.core}
        detail="units connected" blocked={refrigerant.unconnectedIndoorIds.length > 0} /> : null}
      {condensate ? <ServiceTile label="Drains" icon={Droplets} done={condensate.metrics.unitsConnected} total={condensate.metrics.unitsTotal}
        color={HVAC_SERVICE_COLORS.drain.dot} detail="units drained" blocked={condensate.metrics.unitsConnected < condensate.metrics.unitsTotal} /> : null}
    </div>

    {!problems.length && (refrigerant?.metrics || condensate || turns.length) ? <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-3 py-2 text-[11.5px]" data-testid="auto-route-totals">
      {refrigerant?.metrics ? <><dt className="text-slate-500">Refrigerant pipe</dt><dd className="text-right font-medium tabular-nums text-slate-800">{units.fmt('length', refrigerant.metrics.pipeLengthMm / 1000, 1)}</dd>
        <dt className="text-slate-500">Branch pairs</dt><dd className="text-right font-medium tabular-nums text-slate-800">{refrigerant.metrics.branchPairCount}</dd></> : null}
      {condensate ? <><dt className="text-slate-500">Drain pipe</dt><dd className="text-right font-medium tabular-nums text-slate-800">{units.fmt('length', condensate.metrics.pipeLengthMm / 1000, 1)}</dd>
        <dt className="text-slate-500">Drains pumped</dt><dd className="text-right font-medium tabular-nums text-slate-800">{condensate.metrics.pumpedUnits} of {condensate.metrics.unitsConnected}</dd></> : null}
      {turns.length ? <><dt className="text-slate-500">Units turned</dt><dd className="text-right font-medium tabular-nums text-slate-800">{turns.length}</dd></> : null}
    </dl> : null}

    {attentionCount || ducts ? <section aria-label="Needs attention" className="space-y-2">
      {attentionCount ? <h3 className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">Needs attention
        <span className="rounded-full bg-amber-100 px-2 text-[10.5px] leading-[18px] text-amber-900">{attentionCount}</span></h3> : null}
      {ratios.map(ratio => <Attention key={ratio.outdoorId} title={ratio.percent > ratio.maxPercent ? 'Outdoor unit too small' : 'Outdoor unit too large'} testId="auto-route-capacity">
        {/* (One line: its model and the share; the whole sentence, with what to do, on hover.) */}
        <p className="break-words" title={connectionRatioMessage(ratio)}>{shortModel(ratio.outdoorLabel)}: {Math.round(ratio.percent)} % of its capacity (allowed {ratio.minPercent}–{ratio.maxPercent} %).</p>
      </Attention>)}
      {ducts && !problems.length ? <FarTerminalsBanner result={result} onRouteAgain={onRouteAgain} /> : null}
      {(problems.length ? [] : review.issues).map(issue => <Attention key={issue.key} title={issue.title}>
        <p className="break-words">{units.text(issue.message)}</p>
        <div className="flex flex-wrap gap-1.5">
          {issue.action?.kind === 'fit-pump' ? <button type="button" onClick={() => fitPump(issue.action!.unitId, onRouteAgain)} data-testid="auto-route-fit-pump"
            title="Give the unit a condensate pump (its Drain pump setting; one undo), then run Auto route again"
            className={`${adviceButton} bg-amber-600 text-white hover:bg-amber-700`}><Droplets size={12} aria-hidden="true" /> Fit a condensate pump and route again</button> : null}
          {issue.elementIds.some(id => existingIds.has(id)) ? <button type="button" onClick={() => inspect(issue.elementIds)}
            className={`${adviceButton} border border-amber-300 bg-white text-amber-900 hover:bg-amber-100`}>
            <Focus size={12} aria-hidden="true" /> Inspect</button>
            : issue.elementIds.length > 0 ? <p className="mt-1.5 text-[11px] text-amber-800">Shown on the drawing's preview.</p> : null}
        </div>
      </Attention>)}
      {!problems.length && feedback?.additionalIssues.length ? <Attention title="Ducts">{feedback.additionalIssues.map(message => <p key={message}>{units.text(message)}</p>)}</Attention> : null}
    </section> : null}

    {turns.length || kept.length ? <Fold title="Units turned" count={turns.length} testId="auto-route-turns">
      {turns.map(turn => <button key={turn.unitId} type="button" className="block w-full rounded-md px-1.5 py-1 text-left text-[11.5px] hover:bg-slate-50"
        data-testid="auto-route-turn" onPointerEnter={() => highlight(turn.unitId)} onPointerLeave={() => highlight(null)} onClick={() => showOnPlan(turn.unitId)}>
        {units.text(unitTurnText(turn))}</button>)}
      {kept.length ? <p className="text-[11px] text-slate-500" data-testid={turns.length ? undefined : 'auto-route-kept'}>Kept as placed: {kept.map(entry => `${entry.label} (${entry.reason})`).join('; ')}.</p> : null}
      <p className="text-[10.5px] text-slate-400">Turned with the routes (one undo). A 4-way cassette throws the same air at every quarter turn; a ducted unit's collars then face its terminals.</p>
    </Fold> : null}

    {ducts?.units.length ? <Fold title="Ducts by unit" count={ducts.units.length} testId="auto-route-ducts">
      {ducts.units.map(unit => {
        const isDesigned = unit.status === 'designed';
        const faulty = isDesigned ? unitFaults.get(unit.unitId) ?? 0 : 0;
        const details = ductUnitReview(unit);
        return <div key={unit.unitId} className={`rounded-lg border p-2 ${isDesigned ? 'border-slate-200' : 'border-amber-200 bg-amber-50/40'}`}
          onPointerEnter={() => highlight(unit.unitId)} onPointerLeave={() => highlight(null)}>
          <button type="button" onClick={() => showOnPlan(unit.unitId)} className="flex w-full items-center gap-1.5 text-left" title="Show it on the plan">
            <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{unit.tag ?? unit.unitLabel}</span>
            {unit.supplyTerminals !== undefined ? <span className="shrink-0 text-[11px] text-slate-500" data-testid="auto-route-unit-terminals">supply {unit.supplyTerminals} · return {unit.returnTerminals}</span> : null}
            <span className={`shrink-0 rounded px-1.5 text-[10px] font-medium ${isDesigned && !faulty ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{!isDesigned ? 'Needs layout' : faulty ? faultCount(faulty) : 'Proposed'}</span>
          </button>
          <div className="mt-1.5 space-y-1.5">
            <UnitAdvice unit={unit} onRouteAgain={onRouteAgain} />
            {isDesigned && unit.services.map(service => <div key={service.service} className="flex items-start gap-2 text-[11px]">
              <span className="mt-1 h-2 w-3 shrink-0 rounded-sm border" style={{ borderColor: HVAC_SERVICE_COLORS[service.service === 'supply' ? 'supply' : 'return'].stroke,
                background: HVAC_SERVICE_COLORS[service.service === 'supply' ? 'supply' : 'return'].fill }} aria-hidden="true" />
              <span><span className="font-medium capitalize">{service.service}</span> · {sizesText(service.trunk, units.system)} · {service.terminals} terminals<br /><span className="text-slate-500">{service.layout}</span></span>
            </div>)}
            {!isDesigned && <p className="break-words text-[11px] text-amber-900" data-testid="auto-route-unit-reason">
              {details.reason ? units.text(details.reason) : `No valid layout found for ${unit.terminalIds?.length ?? 'the selected'} terminals.`} Existing ducts are retained.</p>}
            {details.details.map(issue => <details key={issue.key} className="rounded-md bg-amber-50 p-2">
              <summary className="cursor-pointer font-medium text-amber-900">{issue.title}</summary><p className="mt-1.5 break-words">{units.text(issue.message)}</p>
            </details>)}
            {details.notes.length > 0 && <details className="text-[11px]"><summary className="cursor-pointer text-slate-600">{isDesigned ? 'Design notes' : 'Layout guidance'} ({details.notes.length})</summary>
              {details.notes.map(note => <p key={note} className="mt-1.5 break-words">{units.text(note)}</p>)}</details>}
            {isDesigned && (unit.requiredEspPa !== null || unit.firstCost !== null) && <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] tabular-nums text-slate-500">
              {unit.requiredEspPa !== null && <span>Pressure {units.num('pressure', unit.requiredEspPa)}{unit.maxEspPa !== null ? ` / ${units.num('pressure', unit.maxEspPa)}` : ''} {units.unit('pressure')}</span>}
              {unit.firstCost !== null && <span>Installed {formatCost(unit.firstCost, unit.currency)}</span>}
              {unit.lifeCycleCost !== null && <span>Life cycle {formatCost(unit.lifeCycleCost, unit.currency)}</span>}
            </div>}
            {isDesigned ? <DuctUnitAccessoriesList unit={unit} /> : null}
            <div className="flex flex-wrap items-center gap-1.5">
              {(!isDesigned || faulty > 0) ? (
                <button
                  type="button"
                  onClick={() => {
                    const outcome = applyOptimalRoomLayout(unit.unitId, { includeRoomMates: true });
                    if (!outcome.ok) {
                      useCondensatePreviewStore.getState().setMessage(outcome.reason);
                      return;
                    }
                    onRouteAgain?.();
                  }}
                  data-testid="auto-route-optimize-room-layout"
                  title="Relocate the unit and arrange its supply diffusers and return grilles into balanced, non-short-circuiting ceiling zones (one undo step), then route again"
                  className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm transition-colors hover:bg-teal-800"
                >
                  <LayoutGrid size={12} aria-hidden="true" /> Propose room layout &amp; route
                </button>
              ) : null}
              <button type="button" onClick={() => inspect([unit.unitId])} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50">
                <Focus size={12} aria-hidden="true" /> Unit settings</button>
            </div>
          </div>
        </div>;
      })}
    </Fold> : null}

    {condensate?.hopProposals.length ? <Fold title="Pipe hops" count={condensate.hopProposals.length} open={review.pendingHops.length > 0}
      badge={review.pendingHops.length ? `${review.pendingHops.length} to approve` : undefined}>
      {condensate.hopProposals.map(hop => <label key={hop.key} className="flex items-start gap-2 text-[11.5px]">
        <input type="checkbox" className="mt-0.5" checked={approved.includes(hop.key)} disabled={!hop.withinSoffit} onChange={() => toggleHop(hop.key)} />
        <span>Raise pipe {hop.refrigerantElementId.slice(-6)} to ≥ {Math.round(hop.requiredCentrelineZ)} mm{hop.withinSoffit ? '' : ' — insufficient soffit clearance'}</span>
      </label>)}
    </Fold> : null}

    {review.manufacturerNotes.length > 0 ? <Fold title="Maker data to confirm" count={review.manufacturerNotes.length}>
      <p className="flex items-start gap-1.5 text-[11px] font-medium text-sky-900"><Info size={13} className="mt-[2px] shrink-0" aria-hidden="true" />Preliminary sizing: the model data is still needed.</p>
      {review.manufacturerNotes.map(note => <p key={note} className="break-words text-[11px]">{units.text(note)}</p>)}
      {equipmentToReview ? <button type="button" onClick={() => inspect([equipmentToReview])} className="inline-flex items-center gap-1 rounded border border-sky-200 bg-white px-2 py-1 text-[11px] text-teal-800">
        <Focus size={12} aria-hidden="true" /> Equipment data</button> : null}
    </Fold> : null}
    {review.installationNotes.length > 0 ? <Fold title="Installation checks" count={review.installationNotes.length}>
      {review.installationNotes.map(note => <p key={note} className="break-words text-[11px]">{note}</p>)}
    </Fold> : null}
  </div>;
}
