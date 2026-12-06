import { Check, ChevronDown, FlipHorizontal2, GitBranchPlus, Lock, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import type { BranchKitProposalValidity } from './branchKitProposal';
import type { NetworkLevelSummary } from './networkPipeLevels';

export interface PipeBranchKitProposalCardProps {
  /** Screen position (px, relative to the canvas host) to anchor the card. */
  screenX: number;
  screenY: number;
  viewportWidth?: number;
  viewportHeight?: number;
  /** Human-readable connection classification (e.g. "Indoor unit → branch"). */
  connectionLabel: string;
  validity: BranchKitProposalValidity;
  /** Why the proposal is nudged/invalid (first item shown). */
  violations: string[];
  orientationLocked?: boolean;
  notes?: string[];
  levelSummary?: NetworkLevelSummary;
  onAccept: () => void;
  onFlip: () => void;
  /** Return to drawing without committing an unconnected pipe crossing. */
  onDismiss: () => void;
}

const BASE_BUTTON_CLASS =
  'flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-[11.5px] font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-1';

function draftAdjustmentHint(violations: string[]): string {
  const reason = violations[0] ?? '';
  if (/outdoor modules/i.test(reason)) return 'Review the outdoor module arrangement.';
  if (/opposite outdoor sides/i.test(reason)) return 'Check which ends connect to the outdoor unit.';
  if (/legacy composite|combined or unclassified/i.test(reason)) return 'This fitting needs separate gas and liquid runs.';
  if (/locked|available levels|service separation/i.test(reason)) return 'Review the available pipe levels.';
  if (/existing branch kit/i.test(reason)) return 'Move farther from the existing branch.';
  if (/unit clearance/i.test(reason)) return 'Move the branch clear of the indoor unit.';
  if (/clash/i.test(reason)) return 'Move the branch or adjust the last waypoint.';
  if (/straight|approach|run too short/i.test(reason)) return 'Move along the run to leave a longer straight.';
  return reason.length > 0 && reason.length <= 100 ? reason : 'Adjust the branch position or the last waypoint.';
}

export function PipeBranchKitProposalCard({
  screenX,
  screenY,
  viewportWidth,
  viewportHeight,
  connectionLabel,
  validity,
  violations,
  orientationLocked = false,
  notes,
  levelSummary,
  onAccept,
  onFlip,
  onDismiss,
}: PipeBranchKitProposalCardProps): JSX.Element {
  const canAccept = validity !== 'invalid';
  const cardRef = useRef<HTMLDivElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const width = viewportWidth ?? card.parentElement?.clientWidth ?? 0;
    const height = viewportHeight ?? card.parentElement?.clientHeight ?? 0;
    if (width <= 0 || height <= 0) return;
    const left = Math.max(8, Math.min(screenX - card.offsetWidth / 2, width - card.offsetWidth - 8));
    const above = screenY - card.offsetHeight - 12;
    const preferredTop = above >= 8 ? above : screenY + 12;
    const top = Math.max(8, Math.min(preferredTop, height - card.offsetHeight - 8));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }, [screenX, screenY, viewportWidth, viewportHeight, validity, orientationLocked, violations, notes, levelSummary, detailsOpen]);

  return (
    <div
      ref={cardRef}
      role="group"
      aria-label="Gas and liquid branch proposal"
      className="pointer-events-auto absolute z-[32] max-h-[calc(100%-16px)] w-[292px] max-w-[calc(100%-16px)] overflow-y-auto rounded-2xl border border-slate-200/90 bg-white/96 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.26),0_4px_12px_-2px_rgba(15,23,42,0.08)] backdrop-blur-xl"
      style={{ left: screenX, top: screenY + 12 }}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // Enter on a disclosure/button belongs to that control, not the global
        // pipe command. The native button click still accepts the visible plan.
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      <div className="flex items-start justify-between gap-2.5 px-3.5 pt-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${canAccept ? 'bg-teal-50 text-teal-700 ring-teal-200/80' : 'bg-amber-50 text-amber-700 ring-amber-200/80'}`} aria-hidden="true">
            <GitBranchPlus size={13} />
          </span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold leading-tight text-slate-900">
              {canAccept ? 'Gas + liquid branch' : 'Adjust branch position'}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
              {canAccept
                ? (!orientationLocked ? 'Check the inlet direction in Details.'
                  : validity === 'needs-nudge' ? 'Position adjusted for clearance.' : 'Ready to connect.')
                : draftAdjustmentHint(violations)}
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Dismiss branch kit proposal"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
          onClick={onDismiss}
        >
          <X size={14} />
        </button>
      </div>

      {canAccept && levelSummary && (
        <div className="mx-3 mt-2.5 rounded-xl border border-slate-100 bg-slate-50/90 px-2.5 py-2">
          <p className="flex flex-wrap gap-1.5 text-[10.5px] font-medium tabular-nums">
            <span className="rounded-md bg-sky-50 px-1.5 py-0.5 text-sky-800 ring-1 ring-inset ring-sky-200/70">Gas {(levelSummary.gasElevationMm / 1000).toFixed(3)} m</span>
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-amber-800 ring-1 ring-inset ring-amber-200/70">Liquid {(levelSummary.liquidElevationMm / 1000).toFixed(3)} m</span>
          </p>
          {levelSummary.requiresCoordination && (
            <p className="mt-1.5 text-[10.5px] leading-snug text-slate-500">
              Also updates {levelSummary.coordinatedRunCount} existing runs. One undo restores all.
            </p>
          )}
        </div>
      )}

      <div className="flex gap-2 px-3.5 py-2.5">
        {canAccept && (
          <button
            type="button"
            className={`${BASE_BUTTON_CLASS} flex-1 border-teal-700 bg-teal-700 text-white shadow-sm hover:bg-teal-800`}
            onClick={onAccept}
          >
            <Check size={14} />
            <span>{levelSummary?.requiresCoordination ? 'Connect & coordinate' : 'Connect pair'}</span>
          </button>
        )}
        <button
          type="button"
          className={`${BASE_BUTTON_CLASS} ${canAccept
            ? 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
            : 'flex-1 border-slate-900 bg-slate-900 text-white hover:bg-slate-800'}`}
          onClick={onDismiss}
        >
          <span>Keep drawing</span>
        </button>
      </div>

      <details
        className="group border-t border-slate-100 px-3.5 py-2 text-[10.5px] text-slate-600"
        open={detailsOpen}
        onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
      >
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded font-medium text-slate-500 transition-colors hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
          <ChevronDown size={12} className="transition-transform group-open:rotate-180" />
          Details
        </summary>
        <div className="mt-2 space-y-1.5 pt-1">
          <p className="font-medium text-slate-700">{connectionLabel}</p>
          {violations.map((violation, index) => <p key={`violation:${index}`} className="leading-snug text-amber-800">{violation}</p>)}
          {levelSummary && (
            <>
              {!canAccept && <p className="text-slate-500">Draft levels — connection needs adjustment</p>}
              <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 rounded-lg bg-slate-50/90 p-2 tabular-nums">
                <dt className="text-slate-500">Gas centreline</dt><dd className="font-medium text-slate-800">{(levelSummary.gasElevationMm / 1000).toFixed(3)} m</dd>
                <dt className="text-slate-500">Liquid centreline</dt><dd className="font-medium text-slate-800">{(levelSummary.liquidElevationMm / 1000).toFixed(3)} m</dd>
                <dt className="text-slate-500">Gap outside insulation</dt><dd className="font-medium text-slate-800">{levelSummary.clearGapMm.toFixed(0)} mm</dd>
                <dt className="text-slate-500">Connected indoor / outdoor</dt><dd className="font-medium text-slate-800">{levelSummary.connectedIndoorCount} / {levelSummary.connectedOutdoorCount}</dd>
                <dt className="text-slate-500">Estimated terminal transitions</dt><dd className="font-medium text-slate-800">{levelSummary.transitionCount}</dd>
                <dt className="text-slate-500">Estimated vertical travel</dt><dd className="font-medium text-slate-800">{(levelSummary.verticalTravelMm / 1000).toFixed(2)} m</dd>
              </dl>
              {levelSummary.notes.map((note, index) => <p key={`level:${index}`} className="leading-snug">{note}</p>)}
            </>
          )}
          <div className="flex items-center gap-1.5 pt-0.5">
            {orientationLocked ? (
              <><Lock size={11} className="text-slate-400" /><span>Inlet follows outdoor connection</span></>
            ) : (
              <button
                type="button"
                className="flex items-center gap-1 rounded-md bg-teal-50 px-2 py-1 font-medium text-teal-800 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                title="Outdoor side is unresolved. Reverse the proposed inlet orientation."
                onClick={onFlip}
              >
                <FlipHorizontal2 size={12} /><span>Reverse inlet direction</span>
              </button>
            )}
          </div>
          {(notes?.length ? notes : ['Kit sizing and system compatibility need manufacturer verification.'])
            .map((note, index) => <p key={`note:${index}`} className="leading-snug text-slate-400">{note}</p>)}
        </div>
      </details>
    </div>
  );
}
