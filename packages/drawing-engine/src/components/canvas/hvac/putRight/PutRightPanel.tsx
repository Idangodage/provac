'use client';

/**
 * Put it right in the Auto route review: the button on a run that left something undone, and, on the preview it left,
 * what it changed (each row lights its elements up on the plan, a click takes the plan there) and what it could not
 * put right.
 */
import { ArrowDownToLine, ArrowUpToLine, Box, Droplets, LayoutGrid, Move, PlusCircle, RefreshCw, RotateCw, Shuffle, Timer, Wand2, Wind } from 'lucide-react';

import { useSmartDrawingStore } from '../../../../store';
import { goToElement } from '../checks/designCheckUiStore';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { useHvacUnits } from '../units/useHvacUnits';

import { fixCost, fixCostText } from './fixCosts';
import type { PutRightChangeKind } from './putRightFixes';
import { usePutRightStore } from './putRightStore';

/** The icon each kind of change shows (the review's fix and the changes made). */
export const CHANGE_ICONS: Record<PutRightChangeKind, typeof Wand2> = {
  raise: ArrowUpToLine, 'lower-ceiling': ArrowDownToLine, seat: ArrowDownToLine, reassign: Shuffle, turn: RotateCw, 'add-terminals': LayoutGrid, 'ceiling-return': Wind, pump: Droplets,
  'move-terminal': Move, 'relay-terminals': LayoutGrid, 'move-unit': Move, 'add-outdoor': Box, 'add-drain': PlusCircle,
  rebuild: RefreshCw, 'more-time': Timer,
};

const highlight = (id: string | null) => useCondensatePreviewStore.getState().setHighlightUnit(id);
function showOnPlan(id: string): void {
  const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === id);
  if (element) goToElement(element, 4000);
}

/** What Put it right changed for this preview: one short line each, the reason folded under it. */
export function PutRightChanges({ result }: { result: UnifiedAutoRouteResult }) {
  const outcome = usePutRightStore((state) => state.outcome);
  const units = useHvacUnits();
  const ductSettings = useSmartDrawingStore((state) => state.ductSettings);
  if (!outcome || outcome.result !== result || !outcome.changes.length) return null;
  const { changes } = outcome;
  const cost = fixCost({ kept: changes, best: result }, ductSettings);
  return <section className="rounded-xl border border-teal-200 bg-teal-50/60 px-3 py-2.5 text-[11.5px] text-slate-700" data-testid="auto-route-put-right-changes" aria-label="What Put it right changed">
    <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-teal-950">
      <Wand2 size={13} className="text-teal-700" aria-hidden="true" />
      Fix applied: {changes.length} change{changes.length === 1 ? '' : 's'}
      <span className="ml-auto text-[10.5px] font-medium tabular-nums text-teal-800/70">{outcome.seconds} s</span>
    </h3>
    <ol className="mt-1 space-y-0.5">
      {changes.map((change) => {
        const Icon = CHANGE_ICONS[change.kind];
        const first = change.elementIds[0] ?? null;
        return <li key={change.key} onPointerEnter={() => highlight(first)} onPointerLeave={() => highlight(null)}>
          <details className="group [&_summary::-webkit-details-marker]:hidden">
            <summary data-testid="auto-route-put-right-change" data-kind={change.kind} onClick={() => { if (first) showOnPlan(first); }}
              className="flex cursor-pointer list-none items-start gap-2 rounded-md px-1.5 py-1 hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
              <Icon size={13} className="mt-[2px] shrink-0 text-teal-700" aria-hidden="true" />
              <span className="min-w-0 font-medium text-slate-900">{units.text(change.title)}</span>
            </summary>
            <p className="mb-1 ml-[27px] break-words text-[10.5px] text-slate-500">{units.text(change.why)}</p>
          </details>
        </li>;
      })}
    </ol>
    {cost ? <p className="mt-1 px-1.5 text-[11px] leading-4 text-slate-600" data-testid="auto-route-put-right-cost">{fixCostText(cost)}{cost.placeholder ? ' · placeholder rates' : ''}</p> : null}
  </section>;
}
