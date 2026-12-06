'use client';

/**
 * The drawing's design checks as a reviewer reads them: a pill with the counts at each level (the same numbers the
 * panel gives), and a panel grouped by service, then by rule in plain words (designCheckGroups.ts). A rule opens on
 * its checks, each naming its element; a click takes the plan there, selects it and pulses it. Filter chips choose
 * the levels; two switches choose what the drawing shows (the signs at all, and notes among them). Arrow keys move
 * through the rows, Esc closes.
 */
import { CheckCircle2, ChevronRight, Wrench, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';

import type { HvacElement } from '../../../../types';
import type { VrfValidationIssue } from '../../../../vrf/rules/validation-engine';
import { DESIGN_CHECK_COLORS } from '../hvacServiceColors';

import { CheckGlyph } from './CheckGlyph';
import { CHECK_SERVICE_TITLES } from './designCheckCatalog';
import { buildCheckGroups, checkCounts, countsText, messageWithoutLabel, type CheckCounts, type CheckRuleGroup } from './designCheckGroups';
import type { MarkerLevel } from './designCheckMarkers';
import { goToElement, useDesignCheckUiStore } from './designCheckUiStore';

const LEVELS: readonly MarkerLevel[] = ['error', 'warning', 'advisory'];
const LEVEL_PLURAL: Record<MarkerLevel, string> = { error: 'Errors', warning: 'Warnings', advisory: 'Notes' };
/** The plan the panel covers at the right (px): its width and margins. */
const PANEL_INSET_PX = 404;

/** The pill: "Design checks" and a chip per level with any (or "All clear"). */
export function DesignChecksPill({ counts, onOpen, buttonRef }: {
  counts: CheckCounts; onOpen: () => void; buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const total = counts.error + counts.warning + counts.advisory;
  return (
    <button ref={buttonRef} type="button" data-testid="design-checks-pill"
      className="pointer-events-auto absolute right-3 top-[72px] flex items-center gap-2 rounded-full border border-slate-200/90 bg-white/94 py-1 pl-3 pr-1.5 text-[11.5px] font-semibold text-slate-800 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.14)] backdrop-blur-md transition-all hover:border-slate-300 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
      onClick={(event) => { event.stopPropagation(); onOpen(); }}
      aria-expanded={false} aria-controls="design-checks-panel"
      aria-label={`Design checks: ${countsText(counts)}. Show them.`}>
      Design checks
      {total === 0 ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200/80">All clear</span> : null}
      {LEVELS.filter((level) => counts[level] > 0).map((level) => (
        <span key={level} className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums"
          style={{ background: DESIGN_CHECK_COLORS[level].soft, color: DESIGN_CHECK_COLORS[level].text }}>
          <CheckGlyph level={level} size={12} /> {counts[level]}
        </span>
      ))}
    </button>
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-1.5 rounded text-[11px] font-medium text-slate-600 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
      <span className={`relative inline-block h-4 w-7 rounded-full transition-colors ${checked ? 'bg-teal-600' : 'bg-slate-300'}`} aria-hidden="true">
        <span className={`absolute left-0 top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
      </span>
      {label}
    </button>
  );
}

function RuleRows({ rule, open, onToggle, text, onPick, onFix }: {
  rule: CheckRuleGroup; open: boolean; onToggle: () => void; text: (message: string) => string;
  onPick: (element: HvacElement) => void; onFix?: (issue: VrfValidationIssue) => void;
}) {
  const count = rule.items.length;
  return (
    <div>
      <button type="button" data-check-row aria-expanded={open} onClick={onToggle}
        className="flex w-full items-center gap-2 px-3.5 py-1.5 text-left transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
        <CheckGlyph level={rule.level} size={14} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-800">{rule.title}</span>
        <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[10.5px] font-semibold tabular-nums leading-[18px] text-slate-600">
          {rule.projectWide ? `on ${count}` : count}
        </span>
        <ChevronRight size={13} className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
      </button>
      {open ? (
        rule.projectWide ? (
          <p className="pb-2 pl-9 pr-3.5 text-[11px] leading-4 text-slate-500">{text(rule.items[0]!.issue.message)} Raised on {count} item{count === 1 ? '' : 's'}; it is one fact about the project.</p>
        ) : (
          <ul className="pb-1">
            {rule.items.map(({ issue, element }) => (
              <li key={issue.id} className="flex items-start gap-1 pr-2">
                <button type="button" data-check-row disabled={!element} onClick={() => element && onPick(element)}
                  title={text(issue.suggestedFix ?? issue.message)}
                  className="flex min-w-0 flex-1 flex-col rounded-lg py-1 pl-9 pr-1.5 text-left transition-colors hover:bg-teal-50/60 focus-visible:bg-teal-50/60 focus-visible:outline-none disabled:cursor-default">
                  <span className="truncate text-[11.5px] font-medium text-slate-800">{element?.label || 'Drawing'}</span>
                  <span className="text-[11px] leading-4 text-slate-500" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {text(messageWithoutLabel(issue.message, element?.label))}
                  </span>
                </button>
                {issue.fix && onFix ? (
                  <button type="button" onClick={() => onFix(issue)} aria-label={`Fix: ${rule.title}${element ? ` on ${element.label}` : ''}`}
                    className="mt-1.5 inline-flex shrink-0 items-center gap-1 rounded-md bg-teal-50 px-2 py-0.5 text-[10.5px] font-semibold text-teal-800 ring-1 ring-inset ring-teal-200/80 transition-colors hover:bg-teal-100">
                    <Wrench size={11} aria-hidden="true" /> Fix
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

export function DesignChecksPanel({ issues, resolve, height, text, onClose, onSelectElement, onApplyFix, closeButtonRef }: {
  issues: readonly VrfValidationIssue[];
  resolve: (issue: VrfValidationIssue) => HvacElement | null;
  /** The overlay's height (px): the panel keeps inside it. */
  height: number;
  text: (message: string) => string;
  onClose: () => void;
  onSelectElement?: (elementId: string) => void;
  onApplyFix?: (issue: VrfValidationIssue) => void;
  closeButtonRef?: React.Ref<HTMLButtonElement>;
}) {
  const levels = useDesignCheckUiStore((state) => state.levels);
  const toggleLevel = useDesignCheckUiStore((state) => state.toggleLevel);
  const showOnDrawing = useDesignCheckUiStore((state) => state.showOnDrawing);
  const setShowOnDrawing = useDesignCheckUiStore((state) => state.setShowOnDrawing);
  const showNotes = useDesignCheckUiStore((state) => state.showNotes);
  const setShowNotes = useDesignCheckUiStore((state) => state.setShowNotes);
  const counts = useMemo(() => checkCounts(issues), [issues]);
  const groups = useMemo(() => buildCheckGroups(issues, resolve, levels), [issues, resolve, levels]);
  const ruleCount = groups.reduce((sum, group) => sum + group.rules.length, 0);
  // Rules with errors open at first, and every rule when there are only a few.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const isOpen = (rule: CheckRuleGroup) => opened[`${rule.code}:${rule.level}`] ?? (rule.level === 'error' || ruleCount <= 3);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const pick = (element: HvacElement) => {
    // Framed in the plan left of the panel (its width and margins).
    goToElement(element, 2500, PANEL_INSET_PX);
    onSelectElement?.(element.id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(bodyRef.current?.querySelectorAll<HTMLButtonElement>('[data-check-row]:not(:disabled)') ?? [])];
    if (!rows.length) return;
    event.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at <= 0 ? 0 : at - 1);
    rows[next]?.focus();
  };

  return (
    <section id="design-checks-panel" role="dialog" aria-label="Design checks" data-testid="design-checks-panel"
      className="pointer-events-auto absolute right-3 top-[72px] flex w-[384px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/96 text-slate-700 shadow-[0_22px_52px_-14px_rgba(15,23,42,0.26),0_4px_14px_-2px_rgba(15,23,42,0.08)] backdrop-blur-xl"
      style={{ maxHeight: Math.max(240, Math.min(height * 0.62, height - 88)) }}
      onPointerDown={(event) => event.stopPropagation()} onKeyDown={onKeyDown}>
      <header className="flex items-start justify-between gap-2 border-b border-slate-100 px-3.5 py-2.5">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold tracking-tight text-slate-900">Design checks</h2>
          <p className="text-[11px] text-slate-500">{countsText(counts)}</p>
        </div>
        <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="Close design checks"
          className="-mr-1 inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
          <X size={15} />
        </button>
      </header>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50/50 px-3.5 py-2" role="group" aria-label="Levels shown">
        {LEVELS.map((level) => {
          const on = levels[level];
          return (
            <button key={level} type="button" aria-pressed={on} disabled={counts[level] === 0} onClick={() => toggleLevel(level)}
              className={`inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium tabular-nums transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-40 ${on
                ? 'border-slate-300 bg-white text-slate-800 shadow-sm' : 'border-transparent bg-slate-100 text-slate-400'}`}>
              <CheckGlyph level={level} size={12} className={on ? '' : 'opacity-50'} />
              {LEVEL_PLURAL[level]} {counts[level]}
            </button>
          );
        })}
      </div>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto pb-1 scrollbar-thin scrollbar-thumb-slate-300">
        {groups.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 px-6 py-8 text-center text-[12px] text-slate-500">
            <CheckCircle2 size={22} className="text-emerald-600" aria-hidden="true" />
            {counts.error + counts.warning + counts.advisory === 0 ? 'No design checks: all clear.' : 'No checks at the levels chosen.'}
          </div>
        ) : groups.map((group) => (
          <section key={group.service} aria-label={CHECK_SERVICE_TITLES[group.service]}>
            <h3 className="sticky top-0 z-[1] flex items-center justify-between bg-white/95 px-3.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500 backdrop-blur">
              {CHECK_SERVICE_TITLES[group.service]}
              <span className="tabular-nums">{group.count}</span>
            </h3>
            {group.rules.map((rule) => (
              <RuleRows key={`${rule.code}:${rule.level}`} rule={rule} open={isOpen(rule)} text={text} onPick={pick} onFix={onApplyFix}
                onToggle={() => setOpened({ ...opened, [`${rule.code}:${rule.level}`]: !isOpen(rule) })} />
            ))}
          </section>
        ))}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3.5 py-2">
        <Switch checked={showOnDrawing} onChange={setShowOnDrawing} label="Signs on the drawing" />
        <Switch checked={showNotes} onChange={setShowNotes} label="Notes too" />
      </footer>
    </section>
  );
}
