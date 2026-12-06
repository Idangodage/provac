'use client';

/**
 * Auto route's progress and messages as a pill floating at the top of the plan, so the toolbar keeps to one row and the
 * drawing never moves (when an editor shows the review in its side panel: useAutoRouteReviewHostStore). While a run
 * goes on: the bar, the time left and the step's words, with Cancel. Otherwise a message (why Apply was refused,
 * services changed) for a few seconds; the applied message has the toast instead.
 */
import { Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useAutoRouteReviewHostStore } from './AutoRouteReviewPanel';
import { cancelAutoRoute } from './autoRouteController';
import { formatAutoRouteTimeLeft } from './autoRouteProgress';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';

const MESSAGE_MS = 7000;

export function AutoRouteStatusPill() {
  const hosted = useAutoRouteReviewHostStore((state) => state.hosted);
  const running = useCondensatePreviewStore((state) => state.running);
  const progress = useCondensatePreviewStore((state) => state.progress);
  const message = useCondensatePreviewStore((state) => state.message);
  const previewOpen = useCondensatePreviewStore((state) => Boolean(state.unified) && !state.running);
  const applied = useCondensatePreviewStore((state) => state.applied);
  const [dismissed, setDismissed] = useState<string | null>(null);
  // A message shows for a while, then goes (until a new one).
  useEffect(() => {
    if (!message) return undefined;
    setDismissed(null);
    const timer = window.setTimeout(() => setDismissed(message), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [message]);
  if (!hosted) return null;
  if (running) {
    const fraction = Math.max(0, Math.min(1, progress?.fraction ?? 0));
    const timeLeft = progress?.timeLeftMs ?? null;
    return (
      <div role="status" aria-live="polite" data-testid="auto-route-status-pill"
        className="pointer-events-auto absolute left-1/2 top-9 z-[26] flex max-w-[min(560px,calc(100%-32px))] -translate-x-1/2 items-center gap-2.5 rounded-full border border-slate-200/90 bg-white/96 py-1.5 pl-3.5 pr-1.5 text-[12px] text-slate-700 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] backdrop-blur-xl"
        onPointerDown={(event) => event.stopPropagation()}>
        <Loader2 size={14} className="shrink-0 animate-spin text-teal-700" aria-hidden="true" />
        <span className="min-w-0 truncate font-medium text-slate-800" title={progress?.stage ?? undefined}>{progress?.stage ?? 'Calculating…'}</span>
        <span role="progressbar" aria-label="Auto route progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(fraction * 100)}
          className="block h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-slate-200">
          <span className="block h-full rounded-full bg-teal-600 transition-[width] duration-300 ease-linear" style={{ width: `${(fraction * 100).toFixed(1)}%` }} />
        </span>
        {timeLeft !== null && fraction < 1 ? <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-slate-500">{formatAutoRouteTimeLeft(timeLeft)}</span> : null}
        <button type="button" onClick={cancelAutoRoute}
          className="shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
          Cancel
        </button>
      </div>
    );
  }
  // The side panel shows the preview's messages; the toast says what Apply did.
  if (!message || previewOpen || dismissed === message || (applied && message.startsWith('Auto route applied'))) return null;
  return (
    <div role="status" aria-live="polite" data-testid="auto-route-status-pill"
      className="pointer-events-auto absolute left-1/2 top-9 z-[26] flex max-w-[min(560px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-full border border-amber-200/90 bg-amber-50/96 py-1.5 pl-3.5 pr-1.5 text-[12px] font-medium text-amber-950 shadow-[0_12px_32px_-8px_rgba(120,53,15,0.16)] backdrop-blur-xl"
      onPointerDown={(event) => event.stopPropagation()}>
      <span className="min-w-0">{message}</span>
      <button type="button" aria-label="Close" onClick={() => setDismissed(message)}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-amber-800 hover:bg-amber-100"><X size={13} /></button>
    </div>
  );
}
