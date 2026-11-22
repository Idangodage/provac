'use client';

/**
 * The moment an Auto route is applied: a toast at the foot of the plan with what it did ("Auto route applied ·
 * 32 duct runs for 3 units · 7 units on refrigerant · 7 drains"), Undo (one step takes it all back) and Review checks
 * (the Design checks panel, now that the checks describe the routed drawing). It goes after ten seconds, or when the
 * next run starts; hovering keeps it.
 */
import { AlertTriangle, CheckCircle2, ListChecks, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useSmartDrawingStore } from '../../../store';

import { useDesignCheckUiStore } from './checks/designCheckUiStore';
import { useCondensatePreviewStore } from './condensate/condensatePreviewStore';
import { faultCount } from './routeFaults';

const SHOW_MS = 10_000;

export function AutoRouteAppliedToast() {
  const applied = useCondensatePreviewStore((state) => state.applied);
  const [shownAt, setShownAt] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const stopTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const startTimer = (at: number) => {
    stopTimer();
    timer.current = window.setTimeout(() => setShownAt((current) => (current === at ? null : current)), SHOW_MS);
  };
  useEffect(() => {
    if (!applied) {
      setShownAt(null);
      stopTimer();
      return undefined;
    }
    setShownAt(applied.at);
    startTimer(applied.at);
    return stopTimer;
  }, [applied]);
  if (!applied || shownAt !== applied.at) return null;
  const close = () => {
    stopTimer();
    setShownAt(null);
  };
  return (
    <div role="status" aria-live="polite" data-testid="auto-route-applied-toast"
      className="pointer-events-auto absolute bottom-[76px] left-1/2 z-[26] flex max-w-[min(680px,calc(100%-32px))] -translate-x-1/2 items-center gap-3 rounded-xl border border-slate-200 bg-white/95 py-2 pl-3 pr-2 text-[12px] text-slate-700 shadow-lg backdrop-blur"
      onPointerDown={(event) => event.stopPropagation()}
      onPointerEnter={stopTimer} onPointerLeave={() => startTimer(applied.at)}>
      {applied.faults ? <AlertTriangle size={18} className="shrink-0 text-amber-600" aria-hidden="true" />
        : <CheckCircle2 size={18} className="shrink-0 text-emerald-600" aria-hidden="true" />}
      <div className="min-w-0">
        <p className="whitespace-nowrap font-semibold text-slate-900">Auto route applied{applied.faults ? `, with ${faultCount(applied.faults)}` : ''}</p>
        <p className="truncate text-[11px] text-slate-500" title={applied.parts.join(' · ')}>
          {applied.parts.join(' · ')}{applied.leftOut ? ` · left out: ${applied.leftOut}` : ''}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button type="button" onClick={() => { useSmartDrawingStore.getState().undo(); close(); }} data-testid="auto-route-applied-undo"
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
          <Undo2 size={13} aria-hidden="true" /> Undo
        </button>
        <button type="button" onClick={() => { useDesignCheckUiStore.getState().setPanelOpen(true); close(); }} data-testid="auto-route-applied-checks"
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-[12px] font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
          <ListChecks size={13} aria-hidden="true" /> Review checks
        </button>
        <button type="button" onClick={close} aria-label="Close"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
