'use client';

/**
 * The Auto route review as a side panel: the editor shows it in the right panel's place while a preview is open, so
 * the drawing keeps its size and stays in view beside it (it used to open above the plan and push it down). The review
 * scrolls (AutoRouteResultPanel.tsx); Apply, Discard and Route again stay pinned at the bottom.
 *
 * Route again runs with the toolbar's options: the panel asks the toolbar to (AUTO_ROUTE_AGAIN_EVENT).
 */
import { Check, RefreshCw, X } from 'lucide-react';
import { create } from 'zustand';

import { useSmartDrawingStore } from '../../../store';

import { AutoRouteResultPanel } from './AutoRouteResultPanel';
import { applyAutoRoutePreview, discardAutoRoutePreview } from './autoRouteController';
import { buildAutoRouteReview } from './autoRouteReviewModel';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { faultCount } from './routeFaults';

/** Asks the Auto route toolbar to run again with its options. */
export const AUTO_ROUTE_AGAIN_EVENT = 'smart-drawing:auto-route-again';
/** Asks the editor to show the review in its right panel. */
export const OPEN_AUTO_ROUTE_REVIEW_EVENT = 'smart-drawing:open-auto-route-review';

export function requestAutoRouteAgain(): void {
  window.dispatchEvent(new Event(AUTO_ROUTE_AGAIN_EVENT));
}

export function openAutoRouteReview(): void {
  window.dispatchEvent(new Event(OPEN_AUTO_ROUTE_REVIEW_EVENT));
}

/**
 * Whether an editor shows the review in its side panel (SmartDrawingEditor sets it while mounted). Then the Auto route
 * toolbar keeps to one row (Apply, Discard and the result live in the panel; the run's progress and messages float on
 * the plan: AutoRouteStatusPill.tsx), so the drawing never moves; without one it shows them itself.
 */
export const useAutoRouteReviewHostStore = create<{ hosted: boolean; setHosted: (hosted: boolean) => void }>((set) => ({
  hosted: false,
  setHosted: (hosted) => set({ hosted }),
}));

/** Whether a finished Auto route preview is open (the review has something to show). */
export function useAutoRouteReviewOpen(): boolean {
  return useCondensatePreviewStore((state) => Boolean(state.unified) && !state.running);
}

export function AutoRouteReview() {
  const unified = useCondensatePreviewStore((state) => (state.running ? null : state.unified));
  const approved = useCondensatePreviewStore((state) => state.approvedHopKeys);
  const toggleHop = useCondensatePreviewStore((state) => state.toggleHop);
  const message = useCondensatePreviewStore((state) => state.message);
  const reworking = useCondensatePreviewStore((state) => state.reworking);
  const elements = useSmartDrawingStore((state) => state.hvacElements);
  if (!unified) return null;
  const review = buildAutoRouteReview(unified, approved, (id) => elements.find((element) => element.id === id)?.label || id);
  const applyReason = review.applyReason;
  return (
    <section className="flex min-h-0 flex-1 flex-col bg-slate-50" aria-label="Auto route review" data-testid="auto-route-review-panel">
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        <AutoRouteResultPanel result={unified} approved={approved} toggleHop={toggleHop} onRouteAgain={requestAutoRouteAgain} />
      </div>
      <footer className="border-t border-slate-200 bg-white px-3.5 py-3">
        {message ? <p className="mb-2 text-[11px] leading-4 text-amber-800" role="status">{message}</p> : null}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => applyAutoRoutePreview()} disabled={!review.hasChanges || Boolean(applyReason) || reworking !== null} data-testid="auto-route-review-apply"
            title={reworking ?? applyReason ?? (review.hasChanges ? 'Commit every ticked service (and the approved hops) as one undo step' : 'Nothing to apply')}
            className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[13px] font-semibold text-white shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:opacity-40 ${review.state === 'faults'
              ? 'bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-600' : 'bg-teal-700 hover:bg-teal-800 focus-visible:ring-teal-600'}`}>
            <Check size={15} aria-hidden="true" /> {review.state === 'faults' ? `Apply with ${faultCount(review.faults.length)}` : 'Apply'}
          </button>
          <button type="button" onClick={discardAutoRoutePreview}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            <X size={14} aria-hidden="true" /> Discard
          </button>
          <button type="button" onClick={requestAutoRouteAgain} aria-label="Route again with the same options" title="Route again with the same options"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </section>
  );
}
