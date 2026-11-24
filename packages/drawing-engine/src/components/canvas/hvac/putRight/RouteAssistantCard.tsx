'use client';

/**
 * The review's card when an Auto route cannot finish: what is wrong, one row each (a short title, the unit's tag, its
 * numbers as chips, a gauge where the ceiling space is short; hover lights it on the plan, a click goes there), and
 * the fix, tried on a copy of the drawing before it is offered (fixTester.ts):
 *  - while it is tried: a thin bar, how long is left, what it is doing;
 *  - tried: the changes it makes, what they cost where something is built (a slab raised, a ceiling hung again), and
 *    what the test showed ("Tested: everything routes, no faults", or how many faults it leaves), one button to accept it
 *    (the drawing changes and the routes laid on the copy appear at once; Apply keeps both as one undo step), and the
 *    other option with its own changes and test (a ceiling lowered instead of the slab raised, a unit moved instead
 *    of turned), or that there is none;
 *  - nothing found: what the user can do, problem by problem.
 * The engine's full text is in Details, closed.
 */
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleCheck,
  Droplets,
  LayoutGrid,
  Loader2,
  Network,
  RefreshCw,
  RotateCw,
  Ruler,
  Sparkles,
  Wind,
} from 'lucide-react';
import { useMemo, type ReactNode } from 'react';

import { useSmartDrawingStore } from '../../../../store';
import { applyAutoRoutePreview } from '../autoRouteController';
import { goToElement } from '../checks/designCheckUiStore';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { faultCount } from '../routeFaults';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { useHvacUnits } from '../units/useHvacUnits';

import { CHANGE_ICONS } from './PutRightPanel';
import { lowerOption } from './ceilingOptions';
import { leavesRoomLow, lowestCeilingMm, LOWEST_ROOM_MM } from './ceilingWays';
import { fixCost, fixCostDetail, fixCostText } from './fixCosts';
import { acceptFix, routesEverything, startFixTesting, testedVerdict, useFixTesterStore } from './fixTester';
import type { PlainProblem } from './plainReasons';
import type { TestedFixes } from './putRightController';
import { putRightProblems } from './putRightProblems';

const highlight = (id: string | null) => useCondensatePreviewStore.getState().setHighlightUnit(id);
function showOnPlan(id: string | null): void {
  if (!id) return;
  const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === id);
  if (element) goToElement(element, 4000);
}
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** A change as a proposal ("Raise the roof slab..."): its title says what was done on the copy. */
const PROPOSED: ReadonlyArray<[RegExp, string]> = [[/^Raised /, 'Raise '], [/^Lowered /, 'Lower '], [/^Seated /, 'Seat '], [/^Gave /, 'Give '],
  [/^Turned /, 'Turn '], [/^Added /, 'Add '], [/^Made /, 'Make '], [/^Moved /, 'Move '], [/^Laid /, 'Lay '], [/^Fitted /, 'Fit '],
  [/^Replaced /, 'Replace '], [/^Allowed /, 'Allow ']];
const asProposal = (title: string) => PROPOSED.reduce((text, [past, now]) => text.replace(past, now), title);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The icon a problem shows. */
function iconOf(problem: PlainProblem): typeof Wind {
  if (problem.ceiling || problem.gauge || problem.key === 'ceiling:fit') return Ruler;
  if (problem.what === 'refrigerant') return Network;
  if (problem.what === 'drain') return Droplets;
  if (problem.what === 'clash') return AlertTriangle;
  if (problem.what === 'terminals' || /too few diffusers/.test(problem.reason)) return LayoutGrid;
  if (/behind/.test(problem.reason)) return RotateCw;
  return Wind;
}

/** "about 2 min left", "about 40 s left" (null: not yet known). */
function timeLeft(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  const seconds = Math.max(5, Math.round(ms / 5000) * 5);
  return seconds >= 90 ? `about ${Math.round(seconds / 60)} min left` : `about ${seconds} s left`;
}

function Gauge({ hasMm, needsMm }: { hasMm: number; needsMm: number }) {
  const share = needsMm > 0 ? Math.max(0.04, Math.min(1, hasMm / needsMm)) : 0;
  return (
    <div className="mt-1.5 flex items-center gap-2" data-testid="auto-route-problem-gauge" aria-hidden="true">
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
        <div className="absolute inset-y-0 left-0 rounded-full bg-amber-500" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

function Chip({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'amber' }) {
  return (
    <span className={`rounded-md border px-1.5 py-px text-[11px] font-medium tabular-nums ${tone === 'amber' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}
      data-testid="auto-route-problem-chip">{children}</span>
  );
}

function ProblemRow({ problem }: { problem: PlainProblem }) {
  const units = useHvacUnits();
  const Icon = iconOf(problem);
  const chips = (problem.facts ?? '').split(' · ').filter(Boolean);
  return (
    <li data-testid="auto-route-problem" onPointerEnter={() => highlight(problem.unitId)} onPointerLeave={() => highlight(null)}>
      <button type="button" onClick={() => showOnPlan(problem.unitId ?? problem.markIds[0] ?? null)}
        className="relative flex w-full gap-2.5 px-3.5 py-2.5 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
        <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-amber-400" aria-hidden="true" />
        <Icon size={15} className="mt-[1px] shrink-0 text-amber-600" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12.5px] font-semibold leading-[17px] text-slate-900">{units.text(capitalised(problem.reason))}</span>
            <span className="rounded bg-slate-100 px-1.5 text-[10.5px] font-semibold leading-[16px] text-slate-600">{problem.label}</span>
          </span>
          {chips.length ? (
            <span className="mt-1 flex flex-wrap gap-1" data-testid="auto-route-problem-facts">
              {chips.map((chip, index) => <Chip key={chip} tone={index === chips.length - 1 && /short$/.test(chip) ? 'amber' : 'slate'}>{units.text(chip)}</Chip>)}
            </span>
          ) : null}
          {problem.gauge ? <Gauge hasMm={problem.gauge.hasMm} needsMm={problem.gauge.needsMm} /> : null}
          {problem.affected ? <span className="mt-1 block text-[11px] leading-4 text-slate-500" data-testid="auto-route-problem-affected">{units.text(problem.affected)}</span> : null}
        </span>
      </button>
    </li>
  );
}

const primaryButton = 'inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-[12.5px] font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-1 disabled:opacity-50';
const quietButton = 'inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50';
const label = 'text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-500';

/** The changes a tested fix makes, as proposals. */
function FixChanges({ tested, testId }: { tested: TestedFixes; testId: string }) {
  const units = useHvacUnits();
  return (
    <ul className="mt-1.5 space-y-1">
      {tested.kept.map((change) => {
        const Icon = CHANGE_ICONS[change.kind];
        return (
          <li key={change.key} className="flex items-start gap-2 text-[12.5px] leading-[17px] text-slate-900" data-testid={testId}
            onPointerEnter={() => highlight(change.elementIds[0] ?? null)} onPointerLeave={() => highlight(null)}>
            <Icon size={14} className="mt-[2px] shrink-0 text-teal-700" aria-hidden="true" />
            <span className="min-w-0" title={units.text(change.why)}>{units.text(asProposal(change.title))}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** What a tested fix costs to build, and a room it leaves low (nothing where it builds nothing). */
function FixCostLine({ tested, testId }: { tested: TestedFixes; testId: string }) {
  const units = useHvacUnits();
  const ductSettings = useSmartDrawingStore((state) => state.ductSettings);
  const cost = useMemo(() => fixCost(tested, ductSettings), [tested, ductSettings]);
  if (!cost) return null;
  const text = fixCostText(cost);
  const figure = /^About \w+ [\d,]+/.exec(text)?.[0] ?? '';
  return (
    <div className="mt-1 space-y-0.5 pl-[22px] text-[11px] leading-4 text-slate-600">
      <p data-testid={testId} title={units.text(fixCostDetail(cost))}>
        <span className="font-semibold text-slate-800">{figure}</span>{text.slice(figure.length)}{cost.placeholder ? <span className="text-slate-500"> · placeholder rates</span> : null}
      </p>
      {leavesRoomLow(tested.kept) ? (
        <p className="text-amber-900" data-testid={`${testId}-low`}>
          {units.text(`The room would be ${Math.round(lowestCeilingMm(tested.kept)!).toLocaleString('en-GB')} mm high, under ${LOWEST_ROOM_MM.toLocaleString('en-GB')} mm.`)}
        </p>
      ) : null}
    </div>
  );
}

/** What the test of a fix showed. */
function TestedBadge({ tested, before, testId }: { tested: TestedFixes; before: number; testId: string }) {
  const verdict = testedVerdict(tested);
  const clean = verdict === 'clean';
  return (
    <p className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${clean ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-amber-50 text-amber-900 ring-1 ring-amber-200'}`}
      data-testid={testId} data-verdict={verdict}>
      {clean ? <CircleCheck size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
      {clean ? 'Tested: everything routes, no faults'
        : verdict === 'faults' ? `Tested: everything routes, but ${faultCount(tested.best.routeFaults?.length ?? 0)} left`
          : `Tested: ${Math.max(0, before - putRightProblems(tested.best).length)} of ${before} fixed`}
    </p>
  );
}

/** The fix: tried, offered, accepted (see above). */
function FixPanel({ result, problems, onRouteAgain }: { result: UnifiedAutoRouteResult; problems: readonly PlainProblem[]; onRouteAgain?: () => void }) {
  const units = useHvacUnits();
  const tester = useFixTesterStore();
  const ceiling = problems.find((problem) => problem.ceiling)?.ceiling ?? null;
  const lowerWhyNot = useMemo(() => (ceiling ? lowerOption(useSmartDrawingStore.getState(), ceiling).whyNot : null), [ceiling]);
  const mine = tester.forResult === result;
  if (!mine || tester.status === 'idle') {
    return (
      <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-3.5 py-3">
        <button type="button" className={primaryButton} data-testid="route-assistant-find"
          onClick={() => { const { signatures } = useCondensatePreviewStore.getState(); if (signatures) void startFixTesting(result, signatures); }}>
          <Sparkles size={14} aria-hidden="true" /> Find a fix
        </button>
      </div>
    );
  }
  if (tester.status === 'testing') {
    const progress = tester.progress;
    const left = timeLeft(progress?.timeLeftMs ?? null);
    return (
      <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-3" data-testid="route-assistant-testing">
        <p className={label}>Finding a fix</p>
        <p className="mt-1.5 flex items-center gap-2 text-[12px] text-slate-700">
          <Loader2 size={14} className="shrink-0 animate-spin text-teal-600" aria-hidden="true" />
          Testing on a copy of your drawing{left ? <span className="text-slate-500"> · {left}</span> : null}
        </p>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress?.fraction ?? 0) * 100)}>
          <div className="h-full rounded-full bg-teal-500 transition-[width] duration-300" style={{ width: `${Math.max(3, (progress?.fraction ?? 0) * 100)}%` }} />
        </div>
        {progress?.stage ? <p className="mt-1 truncate text-[11px] text-slate-500" title={progress.stage}>{units.text(progress.stage)}</p> : null}
      </div>
    );
  }
  if (tester.status === 'stale') {
    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-3.5 py-3" data-testid="route-assistant-stale">
        <p className="text-[12px] text-slate-700">The drawing changed after the fix was tested.</p>
        {onRouteAgain ? <button type="button" className={quietButton} onClick={onRouteAgain}><RefreshCw size={12} aria-hidden="true" /> Route again</button> : null}
      </div>
    );
  }
  const recommended = tester.recommended;
  if (!recommended || !recommended.kept.length) {
    // Nothing a change of ours can do: what the user can, problem by problem.
    return (
      <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-3" data-testid="route-assistant-none">
        <p className={label}>No automatic fix</p>
        <ul className="mt-1.5 space-y-1">
          {problems.map((problem) => (
            <li key={problem.key} className="flex gap-2 text-[12px] leading-[17px] text-slate-800" data-testid="auto-route-problem-todo">
              <ChevronRight size={13} className="mt-[2px] shrink-0 text-slate-400" aria-hidden="true" />
              <span><span className="font-semibold">{problem.label}:</span> {units.text(problem.todo)}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const all = routesEverything(recommended);
  const left = putRightProblems(recommended.best);
  const before = putRightProblems(result).length;
  const alternative = tester.alternative;
  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-3" data-testid="route-assistant-fix">
      <p className={label}>Recommended fix</p>
      <FixChanges tested={recommended} testId="route-assistant-change" />
      <FixCostLine tested={recommended} testId="route-assistant-cost" />
      <TestedBadge tested={recommended} before={before} testId="route-assistant-tested" />
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={tester.accepting} data-testid="route-assistant-accept"
          onClick={() => { void acceptFix('recommended'); }}
          title="The drawing changes as tested, and the routes laid on the copy appear at once. Apply keeps both as one undo step">
          {tester.accepting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} Accept and route
        </button>
        {tester.testingAlternative ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Loader2 size={11} className="animate-spin" aria-hidden="true" /> Testing the other option…</span>
        ) : null}
      </div>
      {!alternative && !tester.testingAlternative && ceiling && lowerWhyNot ? (
        <p className="mt-2 text-[11px] leading-4 text-slate-500" data-testid="route-assistant-alternative-why">{units.text(`Lowering the ceiling instead is not possible: ${lowerWhyNot}.`)}</p>
      ) : null}
      {!all && left.length ? (
        <p className="mt-2 text-[11px] leading-4 text-amber-900" data-testid="route-assistant-left">
          {units.text(recommended.stoppedBecause ? `Still open after it: ${plural(left.length, 'problem')} (${recommended.stoppedBecause}).` : `Still open after it: ${plural(left.length, 'problem')}.`)}
        </p>
      ) : null}
      {alternative ? (
        <div className="mt-3 border-t border-slate-200 pt-2.5" data-testid="route-assistant-other">
          <p className={label}>Other option</p>
          <FixChanges tested={alternative} testId="route-assistant-other-change" />
          <FixCostLine tested={alternative} testId="route-assistant-other-cost" />
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <TestedBadge tested={alternative} before={before} testId="route-assistant-other-tested" />
            <button type="button" className={`${quietButton} mt-2`} disabled={tester.accepting} data-testid="route-assistant-accept-alternative"
              onClick={() => { void acceptFix('alternative'); }} title="The drawing changes as this option was tested, and its routes appear at once">
              Use this instead
            </button>
          </div>
        </div>
      ) : tester.noAlternative && !lowerWhyNot ? (
        <p className="mt-2 text-[11px] leading-4 text-slate-500" data-testid="route-assistant-alternative-none">No other option found that routes as much.</p>
      ) : null}
    </div>
  );
}

export function RouteAssistantCard({ result, problems, partialApply, onRouteAgain }: {
  result: UnifiedAutoRouteResult; problems: readonly PlainProblem[];
  /** The parts that are laid, applied on their own ("Apply complete parts"): null when that is not open. */
  partialApply: { leftOut: readonly string[]; reason: string | null } | null;
  onRouteAgain?: () => void;
}) {
  const units = useHvacUnits();
  const details = problems.filter((problem) => problem.detail);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" data-testid="auto-route-problems" aria-label="What stops Auto route">
      <header className="flex items-center gap-2 px-3.5 pb-2 pt-3" role="status">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700"><AlertTriangle size={13} aria-hidden="true" /></span>
        <p className="text-[13.5px] font-semibold text-slate-900">Auto route can&apos;t finish yet</p>
        <span className="ml-auto rounded-full bg-slate-100 px-2 text-[11px] font-medium leading-5 text-slate-600">{plural(problems.length, 'problem')}</span>
      </header>
      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {problems.map((problem) => <ProblemRow key={problem.key} problem={problem} />)}
      </ul>
      <FixPanel result={result} problems={problems} onRouteAgain={onRouteAgain} />
      {(partialApply && !partialApply.reason) || details.length ? (
        <footer className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-3.5 py-2">
          {partialApply && !partialApply.reason ? (
            <button type="button" className={quietButton} data-testid="auto-route-apply-complete" onClick={() => applyAutoRoutePreview({ completeOnly: true })}
              title={`Apply what is laid as one undo step; left out: ${partialApply.leftOut.join(', ')}`}>
              <Check size={12} aria-hidden="true" /> Apply what is laid
            </button>
          ) : null}
          {details.length ? (
            <details className="group w-full [&_summary::-webkit-details-marker]:hidden" data-testid="auto-route-problem-details">
              <summary className="inline-flex cursor-pointer list-none items-center gap-0.5 text-[11px] font-medium text-slate-500 hover:text-slate-700">
                <ChevronRight size={12} className="transition-transform group-open:rotate-90" aria-hidden="true" /> Details
              </summary>
              <div className="mt-1 space-y-1 text-[11px] leading-4 text-slate-600">
                {details.map((problem) => <p key={problem.key} className="break-words"><span className="font-semibold text-slate-800">{problem.label}:</span> {units.text(problem.detail!)}</p>)}
              </div>
            </details>
          ) : null}
        </footer>
      ) : null}
    </section>
  );
}
