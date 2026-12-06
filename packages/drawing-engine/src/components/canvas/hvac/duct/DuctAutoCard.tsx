'use client';

/**
 * Auto duct card: shown when the selection holds one ducted unit (with the
 * diffusers and grilles it serves). Generate routes the candidate trees, sizes
 * each exactly (first cost against fan pressure) and verifies the best in the
 * planner, off the main thread; the card then shows the cost–pressure frontier
 * of the verified designs with three picks — least first cost, least
 * life-cycle cost (shown on the canvas), least pressure — their costs, and the
 * design summary. Apply adds the design shown as one undo step.
 *
 * Sizing: the life-cycle optimum, or constant friction at a main velocity ⇄
 * friction rate the designer sets (with the velocity limits and each
 * terminal's airflow). Changed after Generate, the preview re-sizes live; on
 * ducts already applied, each change re-sizes them on the drawing (one undo).
 */
import { Circle, Coins, Gauge, LayoutGrid, Loader2, ShieldCheck, Sparkles, Square, Star, Wand2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { shallow } from 'zustand/shallow';

import { useSmartDrawingStore } from '../../../../store';
import { Caption } from '../unit/unitPanelKit';
import { useHvacUnits } from '../units/useHvacUnits';

import { DesignCriteriaPicker } from './DuctDesignCriteriaPicker';
import { DuctFrontierChart } from './DuctFrontierChart';
import { FanSpeedAirflow, FrictionSlider, MethodStrip, TerminalGroupList, VelocityLimits, type TerminalRow } from './DuctSizingBasis';
import {
  AppliedSizingSummary,
  ServiceTabs,
  SizingMethodSwitch,
  SizingTable,
  type SizingMethod,
  type TerminalAirflows,
} from './DuctSizingSection';
import { assignTerminalsToUnit } from './airSystemController';
import { airSystemTags } from './ductAirSystems';
import {
  applyAutoDuctPreview,
  autoDuctSelection,
  cancelAutoDuctPreview,
  discardAutoDuctPreview,
  generateAutoDuctPreview,
  resizeAutoDuctPreview,
} from './ductAutoController';
import { AUTO_DUCT_LAYOUT_LABELS, DEFAULT_AUTO_DUCT_SHAPE, type AutoDuctLayoutChoice, type AutoDuctRequest, type AutoDuctResult, type AutoDuctShape, type AutoDuctSizingBases } from './ductAutoLayout';
import { isAutoDuctPreviewCurrent, useDuctAutoPreviewStore } from './ductAutoPreviewStore';
import { sameAutoDuctInputs } from './ductAutoWorkflow';
import { formatCost, type DuctCostBreakdown } from './ductEconomics';
import { parseDuctNumber } from './ductNumericValue';
import { sectionsOffRule } from './ductRuleBreaks';
import { neckVelocityMs, readUnitAirData, shareAirflow, type FanSpeed } from './ductSizing';
import { useDuctSizingDraft, useDuctSizingDraftStore, type DuctSizingDraft } from './ductSizingDraft';
import { basisAirflowM3h, initialSizingBasis, linkSizingBasis, sizingOutcomeLine } from './ductSystemSizing';
import { readDuctTerminalSpec } from './ductTerminals';
import { isDuctElement, readDuctRunSpec, type DuctService, type DuctSystemSizing } from './ductTypes';
import { designSettingsForUnit } from './unitCriteria';

const select = 'rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs';

function Line({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5 text-xs">
      <span className="flex items-center gap-1 text-slate-500">{icon}{label}</span>
      <span className="flex items-center gap-1 text-right text-slate-800">{children}</span>
    </div>
  );
}

const SOURCE_LABEL: Record<NonNullable<AutoDuctResult['airflowSource']>, string> = {
  entered: 'entered',
  unit: "unit's Airflow field",
  manufacturer: 'manufacturer data',
};

export const AUTO_DUCT_SHAPE_OPTIONS: Array<{ key: AutoDuctShape; label: string; icon: ReactNode; hint: string }> = [
  { key: 'rectangular', label: 'Rectangular', icon: <Square size={12} />, hint: 'Rectangular throughout: branches off 45° shoe take-offs (SMACNA Fig. 2-6) or Y splits; at each terminal a square-to-round to its neck, then its flexible runout. A terminal too close beside a duct for a rectangular branch takes a round collar and damper off it, then its runout' },
  { key: 'rect', label: 'Rect + round', icon: <Square size={12} />, hint: 'Rectangular trunks; round branches off spin-in or conical collars (SMACNA Fig. 2-6)' },
  { key: 'round', label: 'Round', icon: <Circle size={12} />, hint: 'Spiral round trunks after a square-to-round at the collar; conical taps, 90° taps, 45° laterals, wyes (Fig. 3-4 / 3-5)' },
  { key: 'optimal', label: 'Optimal', icon: <Sparkles size={12} />, hint: 'The optimiser chooses the shape of each stretch, with standard transitions where it changes' },
];

const COST_ROWS: Array<[keyof DuctCostBreakdown, string]> = [
  ['sheet', 'Galvanised sheet'], ['fabrication', 'Fabrication, straights'], ['fittings', 'Fabrication, fittings'],
  ['install', 'Installation'], ['insulation', 'Insulation'], ['flex', 'Flexible runouts'], ['dampers', 'Dampers'],
  ['joints', 'Joints'], ['hangers', 'Hangers and straps'],
];

function Designs({ result }: { result: AutoDuctResult }) {
  const units = useHvacUnits();
  const selectDesign = useDuctAutoPreviewStore((state) => state.selectDesign);
  const design = result.designs[result.selected];
  if (!design || !result.picks) return null;
  const { picks, currency } = result;
  const reference = result.designs.find((candidate) => candidate.label.includes('(equal friction)'));
  const certificate = result.certificate;
  const pickButtons: Array<{ index: number; label: string; icon: ReactNode }> = [
    { index: picks.cheapest, label: 'Least first cost', icon: <Coins size={12} /> },
    { index: picks.lifeCycle, label: 'Best life-cycle', icon: <Star size={12} /> },
    { index: picks.quietest, label: 'Least pressure', icon: <Gauge size={12} /> },
  ];
  const saving = reference && reference !== design ? reference.lifeCycleCost - design.lifeCycleCost : 0;
  return (
    <div className="space-y-1.5 border-t border-sky-100 pt-1.5" data-testid="duct-auto-designs">
      {certificate ? (
        <div className="flex items-center gap-1 text-[10px] text-slate-600" title="Exact: every tree came from the exact tree router within its terminal limit, and every size set is the catalogue optimum for its tree.">
          <ShieldCheck size={12} className={certificate.exact ? 'text-emerald-600' : 'text-slate-400'} />
          <span className="font-medium">{result.sizing ? 'Optimised routes · sized by constant friction'
            : certificate.exact ? 'Optimal on the model'
              : certificate.grouped ? 'Grouped search (exact within groups)'
                : certificate.timeLimited ? 'Best found in the time allowed' : 'Best of the candidates'}</span>
          <span>· {result.designs.length} verified · {certificate.trees} trees sized · {(certificate.solveMs / 1000).toFixed(1)} s</span>
        </div>
      ) : null}
      <DuctFrontierChart designs={result.designs} picks={picks} selected={result.selected} maxEspPa={result.maxEspPa}
        pricePerPa={result.pricePerPa} currency={currency} onSelect={selectDesign} units={units} />
      <div className="grid grid-cols-3 gap-1" role="group" aria-label="Design picks">
        {pickButtons.map((pick) => {
          const candidate = result.designs[pick.index]!;
          const active = result.selected === pick.index;
          return (
            <button key={pick.label} type="button" onClick={() => selectDesign(pick.index)} aria-pressed={active}
              className={`rounded-md border px-1 py-1 text-left transition-colors ${active ? 'border-teal-600 bg-teal-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
              <span className={`flex items-center gap-1 text-[10px] font-medium ${active ? 'text-teal-800' : 'text-slate-600'}`}>{pick.icon}{pick.label}</span>
              <span className="block text-[11px] font-semibold text-slate-800">{formatCost(candidate.firstCost, currency)}</span>
              <span className="block text-[10px] text-slate-500">{units.fmt('pressure', candidate.requiredEspPa, units.system === 'ip' ? 2 : 1)}</span>
            </button>
          );
        })}
      </div>
      <div className="rounded-md bg-white/80 p-1.5">
        <Line label="First cost">{formatCost(design.firstCost, currency)}</Line>
        <Line label="Fan energy (present worth)">
          {formatCost(design.energyCost, currency)}
          <span className="text-[10px] text-slate-400" title="Each unit of external static pressure, over the operating hours and life, at the tariff (Economics settings)">
            ({(result.pricePerPa / units.toDisplay('pressure', 1)).toFixed(units.system === 'ip' ? 0 : 2)} / {units.unit('pressure')})
          </span>
        </Line>
        <Line label="Life-cycle cost"><span className="font-semibold">{formatCost(design.lifeCycleCost, currency)}</span></Line>
        {saving > 0.5 ? (
          <p className="text-[10px] text-emerald-700">
            {formatCost(saving, currency)} ({Math.round((saving / reference!.lifeCycleCost) * 100)} %) less over the life than equal-friction sizing of the usual layout.
          </p>
        ) : null}
        <details className="pt-0.5 text-[10px] text-slate-600">
          <summary className="cursor-pointer text-slate-500">First cost by item</summary>
          <table className="mt-0.5 w-full">
            <tbody>
              {COST_ROWS.filter(([key]) => design.cost[key] > 0.5).map(([key, label]) => (
                <tr key={key}><td>{label}</td><td className="text-right">{formatCost(design.cost[key], currency)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="pt-0.5 text-slate-400">Rates are placeholders (practice) until the supplier&apos;s prices are entered in Duct Systems → Economics.</p>
        </details>
      </div>
    </div>
  );
}

/** Designed in another shape than the one asked for: why, where the result begins. */
function ShapeNote({ result }: { result: AutoDuctResult }) {
  const units = useHvacUnits();
  const note = result.issues.find((issue) => issue.code === 'DU_AUTO_SHAPE');
  return note ? <p className="rounded bg-amber-50 px-1.5 py-1 text-[10px] leading-4 text-amber-800" role="note" data-testid="duct-auto-shape-note">{units.text(note.message)}</p> : null;
}

function Summary({ result }: { result: AutoDuctResult }) {
  const units = useHvacUnits();
  const issues = [...result.issues, ...result.services.flatMap((service) => service.issues)];
  const offRule = result.services.flatMap((service) => sectionsOffRule(service.sizingReport, service.runs));
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const turned = issues.filter((issue) => issue.code === 'DU_AUTO_SPIGOT');
  // (Designed in another shape than asked: said where the result begins, not among the notes.)
  const notes = issues.filter((issue) => issue.severity === 'info' && issue.code !== 'DU_AUTO_SPIGOT' && issue.code !== 'DU_AUTO_SHAPE');
  const esp = result.requiredEspPa;
  return (
    <div className="mt-1 space-y-1 border-t border-sky-100 pt-1" data-testid="duct-auto-summary">
      {result.airflowM3h !== null ? (
        <Line label="Airflow">{units.fmt('airflow', result.airflowM3h)} <span className="text-[10px] text-slate-500">({result.airflowSource ? SOURCE_LABEL[result.airflowSource] : ''})</span></Line>
      ) : null}
      {result.services.map((service) => (
        <div key={service.service} className="rounded-md bg-white/70 p-1">
          <div className="text-[11px] font-semibold text-slate-700">
            {service.service === 'supply' ? 'Supply' : 'Return'}: {service.label || (service.layout ? AUTO_DUCT_LAYOUT_LABELS[service.layout] : 'no layout')}
          </div>
          {service.sizingReport ? (
            <div className="text-[11px] text-slate-700" data-testid="duct-auto-sizing-line">{units.text(sizingOutcomeLine(service.sizingReport))}</div>
          ) : null}
          {service.trunkSections.length ? (
            <div className="text-[11px] text-slate-600">
              {service.layout === 'plenum' ? 'Plenum ' : 'Trunk '}
              {service.trunkSections.map((section) => units.section(section)).join(' → ')}{units.system === 'ip' ? ' in' : ''}
            </div>
          ) : null}
          {service.sizingReport ? <div className="mt-0.5"><SizingTable report={service.sizingReport} /></div> : null}
          <table className="mt-0.5 w-full text-[10px] text-slate-600">
            <tbody>
              {service.terminals.map((terminal) => (
                <tr key={terminal.terminalId}>
                  <td className="pr-1">{terminal.label}</td>
                  <td className="pr-1 text-right">{units.fmt('airflow', terminal.airflowM3h)}</td>
                  <td className="pr-1 text-right">{units.section({ widthMm: terminal.branchDiameterMm, heightMm: terminal.branchDiameterMm, diameterMm: terminal.branchDiameterMm })}</td>
                  <td className="pr-1 text-right">{units.fmt('velocity', terminal.neckVelocityMs)}</td>
                  <td className="text-right" title="Pressure its damper throttles to balance">
                    {service.pressure ? `−${units.fmt('pressure', service.pressure.throttlePa[terminal.terminalId] ?? 0)}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {esp !== null ? (
        <Line label="External static pressure">
          <span className={result.maxEspPa !== null && esp > result.maxEspPa ? 'font-semibold text-red-600' : 'text-emerald-700'}>
            {units.fmt('pressure', esp)}
          </span>
          {result.maxEspPa !== null ? <span className="text-[10px] text-slate-500"> of {units.fmt('pressure', result.maxEspPa)} max</span> : null}
        </Line>
      ) : null}
      {turned.length ? (
        <ul className="space-y-0.5 text-[10px] text-sky-700" data-testid="duct-auto-spigots">
          {turned.map((issue, index) => <li key={index}>{units.text(issue.message)}</li>)}
        </ul>
      ) : null}
      {errors.length || warnings.length || offRule.length ? (
        <ul className="space-y-0.5 text-[10px]" data-testid="duct-auto-issues">
          {[...errors, ...warnings].map((issue, index) => (
            <li key={index} className={issue.severity === 'error' ? 'text-red-600' : 'text-amber-700'}>
              {issue.code}: {units.text(issue.message)}
            </li>
          ))}
          {offRule.map((broken, index) => (
            <li key={`rule:${index}`} className="text-amber-700" data-testid="duct-auto-off-rule">
              Duct narrower than the sizing rule: {units.text(broken.message)}
            </li>
          ))}
        </ul>
      ) : <p className="text-[10px] text-emerald-700">No errors or warnings.</p>}
      {notes.length ? (
        <details className="text-[10px] text-slate-500">
          <summary className="cursor-pointer">{notes.length} note{notes.length === 1 ? '' : 's'}</summary>
          <ul>{notes.map((issue, index) => <li key={index}>{units.text(issue.message)}</li>)}</ul>
        </details>
      ) : null}
    </div>
  );
}

export function DuctAutoCard() {
  const { hvacElements, selectedElementIds, walls } = useSmartDrawingStore((state) => ({
    hvacElements: state.hvacElements, selectedElementIds: state.selectedElementIds, walls: state.walls,
  }), shallow);
  const preview = useDuctAutoPreviewStore((state) => ({
    result: state.result, scene: state.scene, message: state.message, running: state.running,
    request: state.request, inputs: state.inputs, resizing: state.resizing,
  }), shallow);
  const { result, message, running, request, resizing } = preview;
  const cardRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<AutoDuctLayoutChoice>('auto');
  const [shape, setShape] = useState<AutoDuctShape>(DEFAULT_AUTO_DUCT_SHAPE);
  /** The terminals' collars for this design: as each is set, or all on their sides, or all on top. */
  const [collarEntry, setCollarEntry] = useState<'as-set' | 'side' | 'top'>('as-set');
  const [rebuild, setRebuild] = useState(false);
  const { ductSettings, setDuctSettings } = useSmartDrawingStore((state) => ({ ductSettings: state.ductSettings, setDuctSettings: state.setDuctSettings }), shallow);
  const [sizingTab, setSizingTab] = useState<DuctService>('supply');
  const [limitsOpen, setLimitsOpen] = useState(false);
  const units = useHvacUnits();
  const rooms = useSmartDrawingStore((state) => state.rooms);
  const selection = useMemo(() => autoDuctSelection(selectedElementIds, hvacElements, { includeConnected: rebuild, rooms }), [selectedElementIds, hvacElements, rebuild, rooms]);
  const systemTag = selection ? airSystemTags(hvacElements).get(selection.unit.id) ?? (selection.unit.label || 'Unit') : '';
  const unitId = selection?.unit.id ?? null;
  // Fan speed, typed airflow, services, constant-friction bases and terminal airflows: the unit's draft, shared with
  // the unit panel (left), kept per unit for the session.
  const draft = useDuctSizingDraft(unitId);
  const updateDraft = useDuctSizingDraftStore((state) => state.update);
  const { fanSpeed, airflowDraft, services, bases, terminalAirflows } = draft;
  const patchDraft = (patch: Partial<DuctSizingDraft>) => { if (unitId) updateDraft(unitId, patch); };
  const setFanSpeed = (value: FanSpeed) => patchDraft({ fanSpeed: value });
  const setAirflowDraft = (value: string) => patchDraft({ airflowDraft: value });
  const setServices = (value: { supply: boolean; return: boolean }) => patchDraft({ services: value });
  const setBases = (value: Partial<Record<DuctService, DuctSystemSizing>>) => patchDraft({ bases: value });
  const setTerminalAirflows = (value: TerminalAirflows) => patchDraft({ terminalAirflows: value });
  useEffect(() => {
    setRebuild(false);
  }, [unitId]);
  if (!selection) return null;
  const { unit, terminals } = selection;
  // The unit's own design criteria, else its rooms' (the preview's freshness stays keyed to the project's settings
  // and the rooms' criteria).
  const designSettings = designSettingsForUnit(ductSettings, unit, { scene: hvacElements, rooms, terminalIds: terminals.map((terminal) => terminal.id) });
  const air = readUnitAirData(unit);
  const counts = { supply: 0, return: 0 };
  for (const terminal of terminals) {
    const service = readDuctTerminalSpec(terminal)?.service;
    if (service) counts[service] += 1;
  }
  const occupiedServices = new Set(hvacElements.flatMap((element) => {
    const spec = isDuctElement(element) ? readDuctRunSpec(element) : null;
    return spec?.start.kind === 'unit-port' && spec.start.unitId === unit.id ? [spec.service] : [];
  }));
  const occupied = occupiedServices.size > 0;
  const airflowEntry = parseDuctNumber(airflowDraft, 0.01, 50000, true);
  const airflowError = airflowEntry.valid ? null : airflowEntry.message;
  const airflowOverride = airflowEntry.valid ? airflowEntry.value : null;
  const current = result?.unitId === unit.id && isAutoDuctPreviewCurrent(preview, hvacElements, ductSettings, walls, rooms) ? result : null;
  // (The design shown: its errors keep it from being applied.)
  const flawed = current?.designs[current.selected]?.errors ?? 0;
  // ---- Sizing ----
  const method: SizingMethod = ductSettings.autoSizingMethod;
  const defaultAirflow = basisAirflowM3h(unit, { airflowM3h: null, fanSpeed }).airflowM3h;
  const systemAirflow = airflowError ? null : basisAirflowM3h(unit, { airflowM3h: airflowOverride, fanSpeed }).airflowM3h;
  const sizingServices = (['supply', 'return'] as const).filter((service) => services[service] && counts[service] > 0);
  const tab: DuctService = sizingServices.includes(sizingTab) ? sizingTab : sizingServices[0] ?? 'supply';
  const basisFor = (service: DuctService, from = bases): DuctSystemSizing => linkSizingBasis({
    ...(from[service] ?? initialSizingBasis(designSettings, service, systemAirflow, fanSpeed)), fanSpeed, airflowM3h: airflowOverride,
  }, systemAirflow);
  const allBases = (from = bases): AutoDuctSizingBases => Object.fromEntries(sizingServices.map((service) => [service, basisFor(service, from)]));
  const airflowEntries = Object.keys(terminalAirflows).length ? terminalAirflows : undefined;
  const updateBasis = (service: DuctService, next: DuctSystemSizing) => {
    const nextBases = { ...bases, [service]: next };
    setBases(nextBases);
    if (current && method === 'constant-friction') resizeAutoDuctPreview(allBases(nextBases), airflowEntries);
  };
  const updateAirflows = (ids: readonly string[], value: number | null) => {
    const next = { ...terminalAirflows, ...Object.fromEntries(ids.map((id) => [id, value])) };
    setTerminalAirflows(next);
    if (current && method === 'constant-friction') resizeAutoDuctPreview(allBases(), next);
  };
  const changeMethod = (next: SizingMethod) => {
    if (next !== method) setDuctSettings({ autoSizingMethod: next });
  };
  const tabTerminals = terminals.filter((terminal) => readDuctTerminalSpec(terminal)?.service === tab);
  const tabShares = shareAirflow(systemAirflow ?? 0, tabTerminals.map((terminal) => {
    const spec = readDuctTerminalSpec(terminal)!;
    const set = Object.prototype.hasOwnProperty.call(terminalAirflows, terminal.id) ? terminalAirflows[terminal.id] : spec.designAirflowM3h;
    return { id: terminal.id, spec: { designAirflowM3h: set ?? null, neckDiameterMm: spec.neckDiameterMm } };
  }));
  const airflowRows: TerminalRow[] = tabTerminals.map((terminal, index) => {
    const spec = readDuctTerminalSpec(terminal)!;
    const share = tabShares[index]!;
    return {
      id: terminal.id, label: terminal.label || spec.kind, spec, airflowM3h: share.airflowM3h, fixed: share.fixed,
      neckMm: spec.neckDiameterMm, neckVelocityMs: neckVelocityMs(spec, share.airflowM3h),
    };
  });
  const neckCap = tab === 'return' ? designSettings.autoMaxNeckVelocityReturnMs : designSettings.autoMaxNeckVelocitySupplyMs;
  const intendedRequest: AutoDuctRequest = {
    unitId: unit.id, terminalIds: terminals.map((terminal) => terminal.id), fanSpeed,
    airflowM3h: airflowOverride, layout, services, rebuildExisting: rebuild, shape,
    sizing: method === 'constant-friction' ? allBases() : null,
    ...(airflowEntries ? { terminalAirflows: airflowEntries } : {}),
    ...(collarEntry !== 'as-set' ? { collarEntry } : {}),
  };
  const inputsChanged = Boolean(current && (!request || !sameAutoDuctInputs(request, intendedRequest)));
  const stale = result?.unitId === unit.id && !current;
  const busy = running === unit.id;
  const occupiedSelection = sizingServices.filter((service) => occupiedServices.has(service));
  const generateProblem = airflowError ? `Airflow: ${airflowError}`
    : !systemAirflow ? `Enter this unit’s airflow in ${units.unit('airflow')} before generating ducts.`
      : !services.supply && !services.return ? 'Choose Supply, Return, or both.'
        : !sizingServices.length ? `Add supply or return terminals to ${systemTag}'s air system (the card above), or select them with the unit.`
          : !rebuild && occupiedSelection.length ? `The ${occupiedSelection.join(' and ')} duct is already connected. Enable Rebuild existing or turn off that service.` : null;
  const canGenerate = !busy && !generateProblem;
  const validFields = () => {
    const invalid = cardRef.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    if (invalid) {
      let parent = invalid.parentElement;
      while (parent && parent !== cardRef.current) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
        parent = parent.parentElement;
      }
      invalid.focus();
      return false;
    }
    return true;
  };
  const generate = () => {
    if (canGenerate && validFields()) void generateAutoDuctPreview(intendedRequest);
  };
  return (
    <div ref={cardRef} className="mb-2.5 space-y-2 rounded-xl border border-slate-200/90 bg-slate-50/70 p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" data-testid="duct-auto-card" aria-busy={busy || resizing}>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-800"><Wand2 size={12} />Auto duct</span>
        <span className="text-[11px] font-medium tabular-nums text-slate-600" title={`${counts.supply} supply and ${counts.return} return terminal(s)`} data-testid="duct-auto-counts">
          {systemTag} · {counts.supply} supply · {counts.return} return
        </span>
      </div>
      <p className="text-[10px] leading-relaxed text-slate-500" data-testid="duct-auto-source">
        {selection.source === 'selection' ? `Using the ${terminals.length} terminal${terminals.length === 1 ? '' : 's'} selected with the unit.`
          : selection.source === 'system' && !terminals.length ? `Every terminal of ${systemTag}'s air system is ducted. Tick Rebuild existing to design them again.`
          : selection.source === 'system' ? `Designing ${systemTag}'s own terminals (its air system)${rebuild ? ', those its ducts serve included' : ''}${selection.roomExtras ? ` and the ${selection.roomExtras} unassigned in its room` : ''}.`
            : `Nothing is dedicated to ${systemTag} yet: using the ${terminals.length} unassigned terminal${terminals.length === 1 ? '' : 's'} in its room.`}
        {selection.source !== 'selection' ? ' Shift-click terminals with the unit to design for those only.' : ''}
      </p>
      {selection.source === 'room' && selection.unassignedIds.length ? (
        <button type="button" onClick={() => assignTerminalsToUnit(unit.id, selection.unassignedIds)}
          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50">
          Dedicate them to {systemTag}
        </button>
      ) : null}
      {selection.otherSystems.length ? (
        <p className="text-[10px] text-amber-700" data-testid="duct-auto-other-systems">
          Left out (another unit&apos;s): {selection.otherSystems.map(({ terminal, unitId }) => `${terminal.label} (${airSystemTags(hvacElements).get(unitId) ?? 'another unit'})`).join(', ')}.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-slate-200/70 p-0.5" role="radiogroup" aria-label="Auto duct shape">
        {AUTO_DUCT_SHAPE_OPTIONS.map((option) => (
          <button key={option.key} type="button" role="radio" aria-checked={shape === option.key} title={option.hint} onClick={() => setShape(option.key)}
            className={`flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors ${shape === option.key ? 'bg-white text-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.08)]' : 'text-slate-600 hover:text-slate-900'}`}>
            {option.icon}{option.label}
          </button>
        ))}
      </div>
      <Line label="Diffuser collars">
        <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-slate-200/70 p-0.5" role="radiogroup" aria-label="Auto duct diffuser collars">
          {([['as-set', 'As set', 'Each terminal\'s collar as it is set'], ['side', 'Side', 'Every collar on a side of its box: the runouts come in level (a shallow void)'],
            ['top', 'Top', 'Every collar on its box\'s top: the runouts come down into them (room above the boxes needed)']] as const).map(([key, label, hint]) => (
            <button key={key} type="button" role="radio" aria-checked={collarEntry === key} title={hint} onClick={() => setCollarEntry(key)}
              className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${collarEntry === key ? 'bg-white text-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.08)]' : 'text-slate-600 hover:text-slate-900'}`}>
              {label}
            </button>
          ))}
        </div>
      </Line>
      <Line label="Layout" icon={<LayoutGrid size={12} />}>
        <select value={layout} onChange={(event) => setLayout(event.target.value as AutoDuctLayoutChoice)} className={select} aria-label="Auto duct layout">
          <option value="auto">Any (optimiser)</option>
          <option value="plenum">Plenum + runouts</option>
          <option value="trunk">Trunk + branches</option>
        </select>
      </Line>
      <Line label="Ducts">
        <label className="flex items-center gap-1"><input type="checkbox" checked={services.supply} onChange={(event) => setServices({ ...services, supply: event.target.checked })} aria-label="Auto duct supply" className="accent-teal-700" /><span className="inline-block h-2 w-3 rounded-[2px] border-[1.5px] border-blue-700 bg-blue-500/15" aria-hidden="true" />Supply</label>
        <label className="ml-1 flex items-center gap-1"><input type="checkbox" checked={services.return} onChange={(event) => setServices({ ...services, return: event.target.checked })} aria-label="Auto duct return" className="accent-teal-700" /><span className="inline-block h-2 w-3 rounded-[2px] border-[1.5px] border-teal-700 bg-teal-500/15" aria-hidden="true" />Return</label>
      </Line>
      {!occupied || rebuild || current ? (
        <div className="overflow-hidden rounded-[10px] border border-slate-200/90 bg-white" data-testid="duct-sizing">
          <div className="space-y-1.5 px-2.5 pb-2 pt-2">
            <Caption aside={<span className="text-slate-400">
              {method === 'constant-friction' ? (current ? 'changes resize the preview live' : 'Generate sizes at this basis') : 'least first cost + fan energy'}
            </span>}>Sizing</Caption>
            <SizingMethodSwitch method={method} onChange={changeMethod} />
          </div>
          <div className="space-y-1 border-t border-slate-100 px-2.5 py-2">
            {!air.airflowM3h ? <p className={`text-[10.5px] ${defaultAirflow ? 'text-slate-500' : 'text-amber-700'}`}>{defaultAirflow ? 'Using the unit’s Airflow field.' : 'No airflow data: enter the system airflow.'}</p> : null}
            <FanSpeedAirflow speedLabel="Auto duct fan speed" airflowLabel="Auto duct airflow" fanSpeed={fanSpeed} airflowM3h={air.airflowM3h} expanded live
              typedM3h={airflowOverride} defaultM3h={defaultAirflow} sourceNote={defaultAirflow ? (air.airflowM3h ? 'fan speed' : 'Airflow field') : null}
              onFanSpeed={setFanSpeed} onTypedAirflow={(value) => setAirflowDraft(value === null ? '' : String(value))} />
            {airflowError ? <p id="duct-auto-airflow-help" className="text-right text-[10.5px] text-red-600">{airflowError}</p> : null}
          </div>
          {sizingServices.length > 1 || (method === 'constant-friction' && sizingServices.length) ? (
            <div className="space-y-1.5 border-t border-slate-100 px-2.5 py-2">
              <ServiceTabs services={sizingServices} active={tab} onChange={setSizingTab} />
              {method === 'constant-friction' && sizingServices.length ? (
                <div className="space-y-1" key={`${unit.id}:${tab}`}>
                  <DesignCriteriaPicker unit={unit} unitTag={systemTag} hasDucts={occupied} />
                  <MethodStrip basis={basisFor(tab)} report={current?.services.find((entry) => entry.service === tab)?.sizingReport ?? null} live compact
                    onChange={(next) => updateBasis(tab, next)} />
                  <FrictionSlider frictionPaPerM={basisFor(tab).frictionPaPerM} label="Auto duct friction rate slider" testId="duct-auto-slider"
                    onPreview={(rate) => { if (rate !== null) updateBasis(tab, { ...basisFor(tab), drive: 'friction', frictionPaPerM: rate }); }}
                    onCommit={(rate) => updateBasis(tab, { ...basisFor(tab), drive: 'friction', frictionPaPerM: rate })} />
                  <VelocityLimits basis={basisFor(tab)} live onChange={(next) => updateBasis(tab, next)} open={limitsOpen} onOpenChange={setLimitsOpen} />
                </div>
              ) : null}
            </div>
          ) : null}
          {airflowRows.length ? (
            <div className="border-t border-slate-100 px-2.5 py-2">
              <TerminalGroupList rows={airflowRows} neckCapMs={neckCap} systemAirflowM3h={systemAirflow} live onChange={(ids, value) => updateAirflows(ids, value)} />
            </div>
          ) : null}
        </div>
      ) : null}
      {occupied ? (
        <div>
          <Line label="Rebuild existing">
            <input type="checkbox" checked={rebuild} onChange={(event) => setRebuild(event.target.checked)} aria-label="Auto duct rebuild existing" className="accent-teal-700" />
          </Line>
          {rebuild ? <p className="text-[10px] text-slate-500">Apply replaces the selected services’ ducts and keeps the change in one undo step.</p> : null}
        </div>
      ) : null}
      <div className="flex gap-1.5 pt-0.5">
        {busy ? (
          <button type="button" onClick={cancelAutoDuctPreview} aria-label="Cancel duct generation"
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-900">
            <Loader2 size={12} className="animate-spin" />Routing and sizing… Cancel <X size={12} />
          </button>
        ) : (
          <button type="button" disabled={!canGenerate} onClick={generate}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:opacity-40">
            <Wand2 size={12} />{current || stale ? 'Regenerate ducts' : 'Generate ducts'}
          </button>
        )}
        {current && current.runs.length ? (
          <button type="button" disabled={Boolean(running) || resizing || inputsChanged || Boolean(airflowError) || flawed > 0}
            title={flawed > 0 ? 'This design has problems: for study only' : undefined}
            onClick={() => { if (validFields()) applyAutoDuctPreview(); }}
            className="rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-800 disabled:opacity-40">
            Apply ducts
          </button>
        ) : null}
        {current ? (
          <button type="button" onClick={() => discardAutoDuctPreview()} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50">
            Discard
          </button>
        ) : null}
      </div>
      {generateProblem && !busy ? <p className="text-[10px] text-amber-700" role="status">{generateProblem}</p> : null}
      {resizing && current ? <p className="text-[10px] text-teal-700" role="status">Updating duct sizes and design costs…</p> : null}
      {inputsChanged && !resizing ? <p className="text-[10px] text-amber-700" role="status">Inputs changed. Regenerate ducts to review and apply a matching design.</p> : null}
      {stale ? <p className="text-[10px] text-amber-700" role="status">The drawing or duct settings changed since the preview. Regenerate ducts.</p> : null}
      {current && flawed > 0 && !stale ? (
        <p className="text-[10px] text-amber-700" role="status" data-testid="duct-auto-flawed">
          This design has {flawed} problem{flawed === 1 ? '' : 's'} (listed below): it is for study only and cannot be applied. Choose a design without them, or change the drawing and generate again.
        </p>
      ) : null}
      {message && !current ? <p className="text-[10px] text-slate-600" role="status">{message}</p> : null}
      {occupied && !current && !busy && !rebuild ? <AppliedSizingSummary unit={unit} /> : null}
      {current ? <ShapeNote result={current} /> : null}
      {current ? <Designs result={current} /> : null}
      {current ? <Summary result={current} /> : null}
    </div>
  );
}
