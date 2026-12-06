'use client';

/**
 * The Ducts button in the view toolbar, beside Roof, in plan and 3D: what the ducts are ("Ducts: Insulated"), and one
 * click to the other (bare, or insulated again; one undo step). With ducts or a unit selected it acts on those, and says
 * so ("DU-1: Insulated"). Its menu: which ducts, the thickness, how much rubber they carry and what it costs, the ducts
 * with no room for it, and what new units start with. While an Auto route proposal is open, it changes the proposal.
 */
import { ChevronDown, Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useSmartDrawingStore } from '../../../../store';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { useHvacUnits } from '../units/useHvacUnits';

import { about, formatCost } from './ductEconomics';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { readDuctRunSpec } from './ductTypes';
import type { InsulationTarget } from './insulationChange';
import { insulationCarried, insulationScopes, nextInsulation, scopeState, shortRuns, shortText, showDucts, switchInsulation, type InsulationScope } from './insulationController';
import { insulationThicknessFor, NBR_STOCK_MM } from './insulationDesign';
import { proposalInsulation, switchProposalInsulation } from './insulationPreviewController';

type Shown = InsulationTarget | 'mixed';
const WORDS: Record<Shown, string> = { nbr: 'Insulated', bare: 'Bare', mixed: 'Mixed' };

/** A duct's section: its sheet, and the rubber round it (half of it where some are bare). */
export function InsulationSwatch({ value }: { value: Shown }) {
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
      {value === 'nbr' ? <rect x="1" y="0.5" width="18" height="13" rx="2" fill="#1f2226" /> : null}
      {value === 'mixed' ? <path d="M1 7 V2.5 a2 2 0 0 1 2 -2 H17 a2 2 0 0 1 2 2 V7 Z" fill="#1f2226" /> : null}
      <rect x="4" y="3.5" width="12" height="7" fill="#e2e8f0" stroke={value === 'bare' ? '#64748b' : '#94a3b8'} strokeWidth="1.2" />
    </svg>
  );
}

/** Insulated or Bare, as two buttons side by side. */
export function InsulationChoice({ value, onChoose, disabled = false, testId }: { value: Shown; onChoose: (to: InsulationTarget) => void; disabled?: boolean; testId: string }) {
  return (
    <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Duct insulation" data-testid={testId}>
      {(['nbr', 'bare'] as const).map((choice) => {
        const active = value === choice;
        return (
          <button key={choice} type="button" role="radio" aria-checked={active} disabled={disabled} data-insulation={choice}
            title={choice === 'nbr' ? 'Nitrile rubber on the outside of the ducts' : 'Sheet metal only'}
            onClick={() => onChoose(choice)}
            className={`flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:cursor-wait disabled:opacity-60 ${active ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}>
            <InsulationSwatch value={choice} />
            {WORDS[choice]}
          </button>
        );
      })}
    </div>
  );
}

function Menu({ scopes, onClose, anchor, menuRef }: { scopes: InsulationScope[]; onClose: () => void; anchor: { right: number; top: number }; menuRef: React.RefObject<HTMLDivElement> }) {
  const units = useHvacUnits();
  const scene = useSmartDrawingStore((state) => state.hvacElements);
  const ductSettings = useSmartDrawingStore((state) => state.ductSettings);
  const setDuctSettings = useSmartDrawingStore((state) => state.setDuctSettings);
  const [picked, setPicked] = useState(0);
  const scope = scopes[Math.min(picked, scopes.length - 1)]!;
  const now = scopeState(scene, scope, ductSettings);
  const carried = useMemo(() => insulationCarried(scope), [scope, scene, ductSettings]);
  const runs = useMemo(() => {
    const ids = new Set(scope.runIds);
    return scene.filter((element) => ids.has(element.id)).map((element) => ({ id: element.id, spec: readDuctRunSpec(element)! }));
  }, [scope, scene]);
  const short = useMemo(() => shortRuns(scene, scope.runIds), [scope, scene]);
  const sizes = new Set(runs.filter(({ spec }) => spec.construction === 'gi-nbr').map(({ spec }) => spec.insulationThicknessMm));
  const own = { supply: insulationThicknessFor('supply', ductSettings), return: insulationThicknessFor('return', ductSettings) };
  const byService = runs.length > 0 && now.state === 'nbr' && runs.every(({ spec }) => spec.construction !== 'gi-nbr' || spec.insulationThicknessMm === own[spec.service === 'return' ? 'return' : 'supply']);
  const choose = (to: InsulationTarget, thicknessMm: number | null = null) => {
    switchInsulation(scope, to, { thicknessMm });
    onClose();
  };
  const money = carried.cost > 0 ? `, about ${formatCost(about(carried.cost), ductSettings.econCurrency)}` : '';
  return (
    <div ref={menuRef} role="menu" aria-label="Duct insulation" data-testid="duct-insulation-menu"
      className="fixed z-[1000] w-[276px] space-y-2.5 rounded-2xl border border-slate-200/90 bg-white/96 p-3 text-left text-[11px] font-normal normal-case text-slate-700 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.22)] backdrop-blur-xl"
      style={{ right: anchor.right, top: anchor.top }}>
      {scopes.length > 1 ? (
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Which ducts" data-testid="duct-insulation-scopes">
          {scopes.map((entry, index) => (
            <button key={`${entry.kind}:${entry.label}`} type="button" role="radio" aria-checked={entry === scope} onClick={() => setPicked(index)}
              className={`rounded-full px-2 py-[2px] text-[11px] ${entry === scope ? 'bg-slate-900 font-semibold text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
              {entry.kind === 'drawing' ? 'All ducts' : entry.label}
            </button>
          ))}
        </div>
      ) : null}
      <InsulationChoice value={now.state} onChoose={(to) => choose(to)} testId="duct-insulation-choice" />
      <div>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Thickness</div>
        <div className="flex flex-wrap gap-1" data-testid="duct-insulation-thickness">
          <button type="button" onClick={() => choose('nbr')} disabled={!runs.length} title="The project's thickness for supply and for return, never less than keeps them dry" aria-pressed={byService}
            className={`rounded-full px-2 py-[2px] text-[11px] tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${byService ? 'bg-teal-700 font-semibold text-white' : 'bg-slate-100 text-slate-700 hover:bg-teal-50 hover:text-teal-900'}`}>
            {units.num('size', own.supply)} / {units.num('size', own.return)}
          </button>
          {NBR_STOCK_MM.map((mm) => {
            const active = !byService && now.state === 'nbr' && sizes.size === 1 && sizes.has(mm);
            return (
              <button key={mm} type="button" onClick={() => choose('nbr', mm)} disabled={!runs.length} aria-pressed={active}
                className={`rounded-full px-2 py-[2px] text-[11px] tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${active ? 'bg-teal-700 font-semibold text-white' : 'bg-slate-100 text-slate-700 hover:bg-teal-50 hover:text-teal-900'}`}>
                {units.num('size', mm)}
              </button>
            );
          })}
          <span className="self-center text-[10.5px] text-slate-400">{units.unit('size')}</span>
        </div>
        <p className="mt-1 text-[10.5px] text-slate-400">The first is supply / return.</p>
      </div>
      {scope.runIds.length ? (
        <p className="text-[11px] text-slate-600" data-testid="duct-insulation-figures">
          {carried.areaM2 > 0.05 ? units.text(`${carried.areaM2 < 10 ? carried.areaM2.toFixed(1) : Math.round(carried.areaM2).toLocaleString('en-GB')} m² of rubber${money}`) : 'No rubber on them now'}
          {carried.cost > 0 && ductSettings.econInsulationPerM2 === DEFAULT_DUCT_SETTINGS.econInsulationPerM2 ? <span className="text-slate-400"> · placeholder rate</span> : null}
        </p>
      ) : <p className="text-[11px] text-slate-500">No ducts yet: this is what they will be.</p>}
      {short.length ? (
        <div className="rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] leading-snug text-amber-900" data-testid="duct-insulation-short">
          <p>{shortText(short)}</p>
          <button type="button" onClick={() => { showDucts(short.map((entry) => entry.runId)); onClose(); }} className="mt-1 font-semibold underline">Show {short.length === 1 ? 'it' : 'them'}</button>
        </div>
      ) : null}
      <label className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
        New units start
        <select value={ductSettings.defaultConstruction} aria-label="New units' ducts" data-testid="duct-insulation-new"
          onChange={(event) => setDuctSettings({ defaultConstruction: event.target.value as 'gi-bare' | 'gi-nbr', insulationChosen: true })}
          className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
          <option value="gi-nbr">insulated</option>
          <option value="gi-bare">bare</option>
        </select>
      </label>
    </div>
  );
}

export function DuctInsulationButton() {
  const scene = useSmartDrawingStore((state) => state.hvacElements);
  const selectedIds = useSmartDrawingStore((state) => state.selectedIds);
  const ductSettings = useSmartDrawingStore((state) => state.ductSettings);
  const proposal = useCondensatePreviewStore((state) => state.unified);
  const routing = useCondensatePreviewStore((state) => state.running);
  const reworking = useCondensatePreviewStore((state) => state.reworking);
  const scopes = useMemo(() => insulationScopes(scene, selectedIds), [scene, selectedIds]);
  const proposed = useMemo(() => (proposal ? proposalInsulation(proposal) : null), [proposal]);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!open || !groupRef.current) return;
    const rect = groupRef.current.getBoundingClientRect();
    setAnchor({ right: Math.max(8, window.innerWidth - rect.right), top: rect.bottom + 4 });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || groupRef.current?.contains(target)) return;
      setOpen(false);
    };
    // (Capture: the 3D view takes Esc for itself.)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const scope = scopes[0]!;
  const now = proposed ?? scopeState(scene, scope, ductSettings);
  const to = nextInsulation(now);
  const label = proposed ? 'Proposed ducts' : scope.label;
  const busy = routing || reworking !== null;
  const click = () => {
    if (busy) return;
    setOpen(false);
    if (proposed) void switchProposalInsulation(to);
    else switchInsulation(scope, to);
  };
  const title = routing ? 'Auto route is running' : reworking !== null ? reworking
    : `${proposed ? 'The proposed ducts' : `${scope.words[0]!.toUpperCase()}${scope.words.slice(1)}`}: ${WORDS[now.state].toLowerCase()}. Click to ${to === 'bare' ? 'remove the insulation (bare ducts)' : 'insulate them with nitrile rubber'}.`;
  return (
    <>
      <div ref={groupRef} className="flex shrink-0 border-l border-slate-200/80">
        <button type="button" onClick={click} disabled={busy} title={title} aria-pressed={now.state === 'nbr'} data-duct-insulation-button data-state={now.state}
          className="inline-flex items-center gap-1 rounded-l-lg py-1 pl-2.5 pr-1.5 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:text-slate-400">
          {reworking !== null ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <InsulationSwatch value={now.state} />}
          {label}: <span className="font-medium text-slate-800">{WORDS[now.state]}</span>
          {now.short ? <span title={`${now.short} without room for what was asked`} className="text-amber-600"><TriangleAlert size={11} aria-hidden="true" /><span className="sr-only">{now.short} without room</span></span> : null}
        </button>
        <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label="Duct insulation options" disabled={busy || Boolean(proposed)}
          title={proposed ? 'Apply or discard the proposal for more options' : 'Which ducts, the thickness, how much rubber'} onClick={() => setOpen(!open)} data-duct-insulation-menu
          className={`inline-flex items-center rounded-r-lg py-1 pl-0.5 pr-2 transition-colors disabled:cursor-not-allowed disabled:text-slate-300 ${open ? 'bg-teal-50 text-teal-800' : 'hover:bg-slate-100'}`}>
          <ChevronDown size={11} aria-hidden="true" />
        </button>
      </div>
      {open && anchor && typeof document !== 'undefined'
        ? createPortal(<Menu scopes={scopes} onClose={() => setOpen(false)} anchor={anchor} menuRef={menuRef} />, document.body) : null}
    </>
  );
}
