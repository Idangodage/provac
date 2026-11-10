'use client';

/**
 * A ceiling's level, typed (plans/ceiling-height-typed.md): "2450" a level, "+50" or "-100" a change, millimetres
 * unless a unit says otherwise (m, cm, ft and in too: building/levelInput.ts). While typing, the canvas previews it —
 * what rides along and their services — and a line here says what follows, or where and why it stops; Enter or leaving
 * the box stores it (one undo), Esc puts it back; ↑/↓ step it 10 mm (Shift: 50) and ▲▼ store a step at once. Through
 * the ceiling bus (ceilingDragBus.ts), exactly as a drag; without a canvas, the level alone. With `ownRoomId` it gives
 * that room its own ceiling at the level typed ("This room only").
 */
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { updatePartCommand } from '../../../building/buildingCommands';
import { formatLevelMm, parseLevelInput, resolveLevelInput } from '../../../building/levelInput';
import { useSmartDrawingStore } from '../../../store';
import type { CeilingPart } from '../../../types';

import { ceilingDrag, type CeilingDragOutcome } from './ceilingDragBus';

/** The levels a ceiling may be typed at (mm), as its drag allows. */
const LOWEST_MM = 1800;
const HIGHEST_MM = 20000;
const PREVIEW_PAUSE_MS = 250;

type Line = { text: string; tone: 'info' | 'warn' | 'error' };

const TONE = { info: 'text-slate-500', warn: 'text-amber-700', error: 'text-rose-700' } as const;

/** What a preview or a store came to, in one line. */
export function ceilingOutcomeLine(outcome: CeilingDragOutcome, askedMm: number): Line {
  if (outcome.limitedBy && Math.abs(outcome.levelMm - askedMm) >= 0.5) return { text: `Stops at ${formatLevelMm(outcome.levelMm)} mm: ${outcome.limitedBy}`, tone: 'warn' };
  return { text: outcome.readout.replace(/^Ceiling [\d,]+ · /, ''), tone: 'info' };
}

/** The level `text` asks from `fromMm`, or why it cannot be one. */
export function readCeilingLevel(text: string, fromMm: number): { levelMm: number } | { error: string } {
  const input = parseLevelInput(text);
  if (!input) return { error: 'Type a level (2450) or a change (+50, −100); m, cm, ft and in work too.' };
  const levelMm = Math.round(resolveLevelInput(input, fromMm));
  if (levelMm < LOWEST_MM || levelMm > HIGHEST_MM) return { error: `A ceiling goes between ${formatLevelMm(LOWEST_MM)} and ${formatLevelMm(HIGHEST_MM)} mm.` };
  return { levelMm };
}

export function CeilingLevelField({ part, readOnly = false, label = 'Ceiling level', ownRoomId = null, note = null, compact = false, autoFocus = false, onDone }: {
  part: CeilingPart;
  readOnly?: boolean;
  /** Its label (null: none, the row it sits in has one). */
  label?: string | null;
  ownRoomId?: string | null;
  note?: ReactNode;
  /** The small form on the plan and the section picture. */
  compact?: boolean;
  autoFocus?: boolean;
  /** Stored, cancelled or left: the box's owner may close it. */
  onDone?: () => void;
}) {
  const [draft, setDraftState] = useState<string | null>(null);
  // (The draft as it is now: Enter and Esc blur the box, and the blur must see it already gone.)
  const draftRef = useRef<string | null>(null);
  const setDraft = (value: string | null) => {
    draftRef.current = value;
    setDraftState(value);
  };
  const [line, setLine] = useState<Line | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<number | null>(null);
  const previewing = useRef(false);
  const latest = useRef({ partId: part.id, ownRoomId });
  latest.current = { partId: part.id, ownRoomId };

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const stopPreview = () => {
    clearTimer();
    if (previewing.current) ceilingDrag({ phase: 'cancel', partId: latest.current.partId, levelMm: part.levelMm });
    previewing.current = false;
  };
  // A box closed (or its ceiling gone) mid-preview drops the preview.
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (previewing.current) ceilingDrag({ phase: 'cancel', partId: latest.current.partId, levelMm: 0 });
  }, []);
  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [autoFocus]);

  const ownRoom = ownRoomId ? { ownRoomId } : {};
  const preview = (levelMm: number) => {
    clearTimer();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (!previewing.current) {
        ceilingDrag({ phase: 'begin', partId: part.id, levelMm: part.levelMm, source: 'field', ...ownRoom });
        previewing.current = true;
      }
      const outcome = ceilingDrag({ phase: 'move', partId: part.id, levelMm, ...ownRoom });
      setLine(outcome ? ceilingOutcomeLine(outcome, levelMm) : null);
    }, PREVIEW_PAUSE_MS);
  };
  const onText = (text: string) => {
    setDraft(text);
    const read = readCeilingLevel(text, part.levelMm);
    if ('error' in read) {
      clearTimer();
      setLine(text.trim() ? { text: read.error, tone: 'error' } : null);
      return;
    }
    preview(read.levelMm);
  };
  /** Store `levelMm` (one undo); the line says where it stopped if short. */
  const store = (levelMm: number) => {
    clearTimer();
    const changed = Math.abs(levelMm - part.levelMm) >= 0.5 || Boolean(ownRoomId);
    let outcome: CeilingDragOutcome | null = null;
    if (changed) {
      outcome = ceilingDrag({ phase: 'set', partId: part.id, levelMm, ...ownRoom });
      if (!outcome && !ownRoomId) {
        // No canvas: the level alone.
        const state = useSmartDrawingStore.getState();
        state.commitBuildingCommand('Ceiling level', updatePartCommand(part.id, { levelMm }, state.buildingParts, state.walls, state.rooms));
      }
    } else if (previewing.current) {
      ceilingDrag({ phase: 'cancel', partId: part.id, levelMm });
    }
    previewing.current = false;
    setDraft(null);
    setLine(outcome && outcome.limitedBy && Math.abs(outcome.levelMm - levelMm) >= 0.5 ? ceilingOutcomeLine(outcome, levelMm) : null);
  };
  const commit = () => {
    const typed = draftRef.current;
    if (typed === null) return;
    const read = readCeilingLevel(typed, part.levelMm);
    if ('error' in read) {
      stopPreview();
      setDraft(null);
      setLine(null);
      return;
    }
    store(read.levelMm);
  };
  const cancel = () => {
    stopPreview();
    setDraft(null);
    setLine(null);
  };
  /** ▲▼: a step stored at once, from the level as it is now. */
  const step = (direction: 1 | -1, big: boolean) => {
    const now = useSmartDrawingStore.getState().buildingParts.find((candidate): candidate is CeilingPart => candidate.id === part.id && candidate.kind === 'ceiling');
    store((now?.levelMm ?? part.levelMm) + direction * (big ? 50 : 10));
  };

  const shown = draft ?? formatLevelMm(part.levelMm);
  const input = (
    <span className="flex items-center gap-1">
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        aria-label={label ?? 'Ceiling level'}
        data-testid="ceiling-level-input"
        disabled={readOnly}
        value={shown}
        title="Type a level (2450) or a change (+50, −100): mm, or m, cm, ft and in. Enter sets it (what is on the ceiling follows), Esc puts it back; ↑/↓ step 10 mm (Shift: 50)."
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onText(event.target.value)}
        onBlur={() => {
          commit();
          onDone?.();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            cancel();
            onDone?.();
            event.currentTarget.blur();
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const read = readCeilingLevel(draftRef.current ?? String(part.levelMm), part.levelMm);
            const from = 'levelMm' in read ? read.levelMm : part.levelMm;
            const next = from + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 50 : 10);
            onText(String(next));
          }
        }}
        className={`${compact ? 'w-[70px]' : 'w-[78px]'} rounded-md border bg-white px-1.5 py-1 text-right text-[11px] tabular-nums outline-none focus:ring-2 disabled:opacity-50 ${line?.tone === 'error' ? 'border-rose-300 focus:ring-rose-200' : 'border-slate-200 focus:ring-sky-200'}`}
      />
      {!ownRoomId && !compact ? (
        <span className="flex flex-col">
          {([1, -1] as const).map((direction) => (
            <button key={direction} type="button" disabled={readOnly} tabIndex={-1}
              aria-label={direction > 0 ? 'Raise the ceiling 10 mm (Shift: 50)' : 'Lower the ceiling 10 mm (Shift: 50)'}
              data-ceiling-step={direction > 0 ? 'up' : 'down'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => step(direction, event.shiftKey)}
              className="flex h-[11px] w-4 items-center justify-center rounded-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40">
              {direction > 0 ? <ChevronUp size={11} strokeWidth={2.4} aria-hidden="true" /> : <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />}
            </button>
          ))}
        </span>
      ) : null}
      <span className="text-[10px] text-slate-400">mm</span>
    </span>
  );
  const lines = (
    <>
      {note ? <p className="w-full text-[10.5px] leading-snug text-slate-500">{note}</p> : null}
      {line ? <p className={`w-full text-[10.5px] leading-snug ${TONE[line.tone]}`} data-testid="ceiling-level-line" role="status">{line.text}</p> : null}
    </>
  );
  if (compact) {
    return (
      <div className="flex max-w-[230px] flex-col items-start gap-1" data-testid="ceiling-level-field">
        {input}
        {line ? <p className={`rounded bg-white/95 px-1.5 py-0.5 text-[10.5px] leading-snug shadow-sm ${TONE[line.tone]}`} data-testid="ceiling-level-line" role="status">{line.text}</p> : null}
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-1" data-testid="ceiling-level-field">
      {label !== null ? (
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>{label}</span>
          {input}
        </div>
      ) : <div className="flex justify-end">{input}</div>}
      {lines}
    </div>
  );
}
