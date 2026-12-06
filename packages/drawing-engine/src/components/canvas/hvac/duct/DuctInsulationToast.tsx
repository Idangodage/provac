'use client';

/**
 * What the Ducts button did, at the foot of the drawing (plan and 3D): "Insulation removed from 24 ducts · 246 m² of
 * rubber, about USD 4,430 less", the ducts with no room for it, and Undo. It goes after ten seconds, or once the drawing
 * is undone past it; hovering keeps it.
 */
import { CheckCircle2, TriangleAlert, Undo2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { useSmartDrawingStore } from '../../../../store';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { useHvacUnits } from '../units/useHvacUnits';

import { showDucts, useInsulationNoticeStore } from './insulationController';

const SHOW_MS = 10_000;

export function DuctInsulationToast() {
  const units = useHvacUnits();
  const notice = useInsulationNoticeStore((state) => state.notice);
  const setNotice = useInsulationNoticeStore((state) => state.setNotice);
  // (Undo is offered only while its step is the newest: it takes that step back, no other.)
  const newest = useSmartDrawingStore((state) => (state.historyIndex === state.history.length - 1 ? state.history[state.historyIndex]?.action ?? null : null));
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const start = () => {
    stop();
    timer.current = window.setTimeout(() => setNotice(null), SHOW_MS);
  };
  useEffect(() => {
    if (!notice) return undefined;
    // (Auto route's own toast goes: its Undo would now take this step back, not its own.)
    useCondensatePreviewStore.getState().setApplied(null);
    start();
    return stop;
  }, [notice]);
  const own = notice !== null && newest === notice.action;
  useEffect(() => {
    if (notice && !own) setNotice(null);
  }, [notice, own, setNotice]);
  if (!notice || !own) return null;
  return (
    <div role="status" aria-live="polite" data-testid="duct-insulation-toast"
      className="pointer-events-auto absolute bottom-[76px] left-1/2 z-[31] flex max-w-[min(680px,calc(100%-32px))] -translate-x-1/2 items-center gap-3 rounded-2xl border border-slate-200/90 bg-white/96 py-2.5 pl-3.5 pr-2.5 text-[12px] text-slate-700 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.24)] backdrop-blur-xl"
      onPointerDown={(event) => event.stopPropagation()} onPointerEnter={stop} onPointerLeave={start}>
      {notice.short ? <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700" aria-hidden="true"><TriangleAlert size={15} /></span>
        : <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700" aria-hidden="true"><CheckCircle2 size={15} /></span>}
      <div className="min-w-0">
        <p className="whitespace-nowrap font-semibold text-slate-900">{notice.title}</p>
        {notice.detail ? <p className="text-[11px] text-slate-500">{units.text(notice.detail)}</p> : null}
        {notice.short ? <p className="text-[11px] text-amber-800" data-testid="duct-insulation-toast-short">{units.text(notice.short.text)}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {notice.short ? (
          <button type="button" onClick={() => showDucts(notice.short!.runIds)}
            className="inline-flex h-8 items-center rounded-xl border border-amber-300 bg-white px-2.5 text-[12px] font-medium text-amber-900 transition-colors hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">Show</button>
        ) : null}
        <button type="button" onClick={() => { useSmartDrawingStore.getState().undo(); setNotice(null); }} data-testid="duct-insulation-undo"
          className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
          <Undo2 size={13} aria-hidden="true" /> Undo
        </button>
        <button type="button" onClick={() => setNotice(null)} aria-label="Close"
          className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
