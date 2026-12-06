import { AlertTriangle, ArrowDownToLine, ArrowUpToLine, Wand2, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

import type { BypassDirection, BypassRoutingMode } from './pipeBypass';

export interface PipeClashSuggestionCardProps {
  /** Screen position (px, relative to the canvas host) to anchor the card. */
  screenX: number;
  screenY: number;
  /** Direction currently applied to the bundle's offsets. */
  direction: BypassDirection;
  /** Direction the engine recommends (for the "Best" badge on Auto). */
  recommended: BypassDirection | null;
  clearanceMm: number;
  clashCount: number;
  /** Whether the user has forced a direction (so Auto is not the active mode). */
  isAuto: boolean;
  reason: string;
  onSelect: (mode: BypassRoutingMode) => void;
  onClose: () => void;
}

const BASE_BUTTON_CLASS =
  'flex flex-1 flex-col items-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500';

export function PipeClashSuggestionCard({
  screenX,
  screenY,
  direction,
  recommended,
  clearanceMm,
  clashCount,
  isAuto,
  reason,
  onSelect,
  onClose,
}: PipeClashSuggestionCardProps): JSX.Element {
  const cardRef = useRef<HTMLDivElement>(null);
  const activeAbove = !isAuto && direction === 'above';
  const activeBelow = !isAuto && direction === 'below';

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const parent = card.parentElement;
    if (!parent || parent.clientWidth <= 0 || parent.clientHeight <= 0) return;
    const left = Math.max(8, Math.min(screenX - card.offsetWidth / 2, parent.clientWidth - card.offsetWidth - 8));
    const above = screenY - card.offsetHeight - 14;
    const top = above >= 8 ? above : Math.min(screenY + 14, parent.clientHeight - card.offsetHeight - 8);
    card.style.left = `${left}px`;
    card.style.top = `${Math.max(8, top)}px`;
  }, [screenX, screenY, clashCount, clearanceMm, reason]);

  const buttonClass = (active: boolean): string =>
    `${BASE_BUTTON_CLASS} ${
      active
        ? 'border-teal-500 bg-teal-50/90 text-teal-900 shadow-sm font-semibold'
        : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
    }`;

  return (
    <div
      ref={cardRef}
      className="pointer-events-auto absolute z-[32] w-[252px] rounded-2xl border border-slate-200/90 bg-white/96 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.26),0_4px_12px_-2px_rgba(15,23,42,0.08)] backdrop-blur-xl"
      style={{ left: screenX, top: screenY - 12 }}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-start gap-2.5 border-b border-slate-100 px-3 pt-2.5 pb-2">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700" aria-hidden="true">
          <AlertTriangle size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-semibold leading-tight text-slate-900">
            Pipe clash detected
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
            {clashCount} crossing{clashCount > 1 ? 's' : ''} · {clearanceMm} mm clearance
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss clash suggestion"
          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex gap-1.5 px-3 py-2.5">
        <button
          type="button"
          className={buttonClass(activeAbove)}
          onClick={() => onSelect('above')}
        >
          <ArrowUpToLine size={15} />
          <span>Above</span>
        </button>
        <button
          type="button"
          className={buttonClass(activeBelow)}
          onClick={() => onSelect('below')}
        >
          <ArrowDownToLine size={15} />
          <span>Below</span>
        </button>
        <button
          type="button"
          className={`${buttonClass(isAuto)} relative`}
          onClick={() => onSelect('auto')}
        >
          {recommended && (
            <span className="absolute -right-1 -top-1.5 rounded-full bg-emerald-600 px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wide text-white shadow-sm ring-2 ring-white">
              best
            </span>
          )}
          <Wand2 size={15} />
          <span>Auto</span>
        </button>
      </div>

      {reason && (
        <p className="border-t border-slate-100 bg-slate-50/80 px-3 py-2 text-[10.5px] leading-snug text-slate-500 rounded-b-2xl">
          {reason}
        </p>
      )}
    </div>
  );
}
