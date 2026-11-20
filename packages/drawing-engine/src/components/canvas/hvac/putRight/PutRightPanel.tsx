'use client';

/**
 * Put it right in the Auto route review: the button on a run that left something undone, and, on the preview it left,
 * what it changed (each row lights its elements up on the plan, a click takes the plan there) and what it could not
 * put right.
 */
import { ArrowDownToLine, ArrowUpToLine, Droplets, LayoutGrid, Loader2, Move, RotateCw, Shuffle, Wand2, Wind } from 'lucide-react';

import { useSmartDrawingStore } from '../../../../store';
import { goToElement } from '../checks/designCheckUiStore';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { useHvacUnits } from '../units/useHvacUnits';

import { canPutRight, putItRight } from './putRightController';
import type { PutRightChangeKind } from './putRightFixes';
import { problemText } from './putRightProblems';
import { usePutRightStore } from './putRightStore';

const ICONS: Record<PutRightChangeKind, typeof Wand2> = {
  raise: ArrowUpToLine, seat: ArrowDownToLine, reassign: Shuffle, turn: RotateCw, 'add-terminals': LayoutGrid, 'ceiling-return': Wind, pump: Droplets,
  'move-terminal': Move, 'relay-terminals': LayoutGrid, 'move-unit': Move,
};

const highlight = (id: string | null) => useCondensatePreviewStore.getState().setHighlightUnit(id);
function showOnPlan(id: string): void {
  const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === id);
  if (element) goToElement(element, 4000);
}
const labelOf = (id: string) => {
  const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === id);
  return element?.label || element?.modelLabel || id;
};

/** The button, on a run that left something undone (and a run to repeat). */
export function PutRightButton({ result }: { result: UnifiedAutoRouteResult }) {
  const running = usePutRightStore((state) => state.running);
  const outcome = usePutRightStore((state) => state.outcome);
  // (Not again on the preview it left with nothing changed: it has said why.)
  if (!canPutRight(result) || (outcome?.result === result && !outcome.changes.length)) return null;
  return <div className="mt-2 border-t border-amber-200 pt-2" data-testid="auto-route-put-right-offer">
    <button type="button" data-testid="auto-route-put-right" disabled={running} onClick={() => { void putItRight(); }}
      title="Change the drawing as Auto route advises (raise the slab, seat and turn units, add diffusers, fit pumps) and move the diffusers no duct reaches, then lay everything again. Shown before it is kept: Apply keeps it all as one undo step, Discard puts the drawing back"
      className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-1 disabled:opacity-50">
      {running ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Wand2 size={12} aria-hidden="true" />} Put it right</button>
    <p className="mt-1 text-[11px] opacity-80">Changes what stops it and lays everything again. You see it first: Apply keeps it as one undo step.</p>
  </div>;
}

/** What Put it right changed for this preview, and what it could not put right. */
export function PutRightChanges({ result }: { result: UnifiedAutoRouteResult }) {
  const outcome = usePutRightStore((state) => state.outcome);
  const units = useHvacUnits();
  if (!outcome || outcome.result !== result) return null;
  const { changes, stillOpen } = outcome;
  if (!changes.length) {
    return <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-[11.5px] text-amber-950" data-testid="auto-route-put-right-none" aria-label="Put it right">
      <p className="font-semibold">Put it right found nothing it could change{outcome.stoppedBecause ? `: ${outcome.stoppedBecause}` : ''}.</p>
      {stillOpen.length ? <p className="mt-1 break-words">{stillOpen.slice(0, 4).map((problem) => units.text(problemText(problem, labelOf))).join(' · ')}</p> : null}
    </section>;
  }
  return <section className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-[11.5px] text-slate-700" data-testid="auto-route-put-right-changes" aria-label="What Put it right changed">
    <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-teal-950">
      <Wand2 size={13} className="text-teal-700" aria-hidden="true" />
      Put it right: {changes.length} change{changes.length === 1 ? '' : 's'}
      <span className="ml-auto text-[10.5px] font-medium tabular-nums text-teal-800/70">{outcome.rounds} round{outcome.rounds === 1 ? '' : 's'} · {outcome.seconds} s</span>
    </h3>
    <ol className="space-y-1">
      {changes.map((change) => {
        const Icon = ICONS[change.kind];
        const first = change.elementIds[0] ?? null;
        return <li key={change.key}>
          <button type="button" data-testid="auto-route-put-right-change" data-kind={change.kind}
            onPointerEnter={() => highlight(first)} onPointerLeave={() => highlight(null)} onClick={() => { if (first) showOnPlan(first); }}
            className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            <Icon size={13} className="mt-[2px] shrink-0 text-teal-700" aria-hidden="true" />
            <span className="min-w-0"><span className="block font-medium text-slate-900">{units.text(change.title)}</span>
              <span className="block break-words text-[10.5px] text-slate-500">{units.text(change.why)}</span></span>
          </button>
        </li>;
      })}
    </ol>
    {stillOpen.length
      ? <p className="rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-950" data-testid="auto-route-put-right-open">
        Still not laid{outcome.stoppedBecause ? ` (${outcome.stoppedBecause})` : ''}: {stillOpen.slice(0, 4).map((problem) => units.text(problemText(problem, labelOf))).join(' · ')}
        {stillOpen.length > 4 ? ` and ${stillOpen.length - 4} more` : ''}.</p>
      : <p className="text-[11px] text-teal-900">Everything is laid. Apply keeps these changes and the services as one undo step; Discard puts the drawing back as it was.</p>}
  </section>;
}
