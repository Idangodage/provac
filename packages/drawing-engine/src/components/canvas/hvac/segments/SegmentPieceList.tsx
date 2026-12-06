'use client';

/**
 * A run's pieces in its inspector: a row per piece (its tag, its name, its
 * length or angle). A click pins the piece's segment card; the pinned piece's
 * row is marked and kept in view, so the inspector and the drawing point at the
 * same piece.
 */
import { useEffect, useRef } from 'react';

import { domainOf, useSegmentUiStore, type SegmentDomain } from './segmentUiStore';

export interface SegmentPieceRow {
  key: string;
  tag: string;
  title: string;
  detail: string;
}

export function SegmentPieceList({ domain, runId, rows, testId }: {
  domain: SegmentDomain;
  runId: string;
  rows: readonly SegmentPieceRow[];
  testId: string;
}) {
  const pinnedKey = useSegmentUiStore((state) => (state.pinned && domainOf(state.pinned) === domain && state.pinned.runId === runId ? state.pinned.key : null));
  const pin = useSegmentUiStore((state) => state.pin);
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!pinnedKey) return;
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-piece-key]') ?? [])].find((node) => node.dataset.pieceKey === pinnedKey);
    row?.scrollIntoView({ block: 'nearest' });
  }, [pinnedKey]);
  if (!rows.length) return null;
  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" data-testid={testId}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-400">
        Pieces
        <span className="text-[10.5px] font-normal normal-case tracking-normal text-slate-400">click one for its card</span>
      </div>
      <div ref={listRef} className="max-h-56 space-y-0.5 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-300" role="list">
        {rows.map((row) => {
          const pinned = pinnedKey === row.key;
          return (
            <button key={row.key} type="button" role="listitem" data-piece-key={row.key} aria-current={pinned || undefined}
              onClick={() => pin({ domain, runId, key: row.key, anchorMark: null, view: '2d' })}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors ${pinned
                ? 'bg-teal-50 font-medium text-teal-900 ring-1 ring-inset ring-teal-200' : 'text-slate-700 hover:bg-slate-50'}`}>
              <span className="w-12 shrink-0 font-mono text-[10.5px] text-slate-400">{row.tag}</span>
              <span className="min-w-0 flex-1 truncate">{row.title}</span>
              <span className="shrink-0 tabular-nums text-slate-500">{row.detail}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
