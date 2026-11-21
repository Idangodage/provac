'use client';

/**
 * The review's one card when an Auto route left something undone: how many things, one row each (the unit, why in a
 * few plain words; hover lights it up on the plan, a click takes the plan there), and the one thing to press: Put it
 * right. Where Put it right could not, the card says so and each row says what the user can do. The technical text is
 * in Details, closed.
 *
 * A ceiling void too shallow says its numbers under its row (what it has, needs and is short; what that is for) and
 * offers its two ways out as buttons: the slab or roof raised, or the ceiling lowered (or why it cannot be). Each runs
 * Put it right with that change only: shown first, Apply keeps it as one undo step.
 */
import { AlertTriangle, ArrowDownToLine, ArrowUpToLine, Check, ChevronRight, Loader2, Wand2 } from 'lucide-react';
import { useMemo } from 'react';

import { useSmartDrawingStore } from '../../../../store';
import { applyAutoRoutePreview } from '../autoRouteController';
import { goToElement } from '../checks/designCheckUiStore';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import { useHvacUnits } from '../units/useHvacUnits';

import { ceilingOptions, type CeilingShortage } from './ceilingOptions';
import type { PlainProblem } from './plainReasons';
import { canPutRight, CEILING_KINDS, putItRight } from './putRightController';
import { usePutRightStore } from './putRightStore';

const highlight = (id: string | null) => useCondensatePreviewStore.getState().setHighlightUnit(id);
function showOnPlan(id: string | null): void {
  if (!id) return;
  const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === id);
  if (element) goToElement(element, 4000);
}

const choiceButton = 'inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 text-[11.5px] font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-50';

/** A void too shallow: its two ways out (ceilingOptions.ts), each run by Put it right on its own. */
function CeilingChoices({ shortage, running }: { shortage: CeilingShortage; running: boolean }) {
  const units = useHvacUnits();
  const buildingParts = useSmartDrawingStore((state) => state.buildingParts);
  const walls = useSmartDrawingStore((state) => state.walls);
  const rooms = useSmartDrawingStore((state) => state.rooms);
  const hvacElements = useSmartDrawingStore((state) => state.hvacElements);
  const buildingSettings = useSmartDrawingStore((state) => state.buildingSettings);
  const options = useMemo(() => ceilingOptions({ buildingParts, walls, rooms, hvacElements, buildingSettings }, shortage),
    [shortage, buildingParts, walls, rooms, hvacElements, buildingSettings]);
  if (!options.raise && !options.lower && !options.lowerWhyNot) return null;
  const mm = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;
  return (
    <div className="mt-1 space-y-1 px-1.5 pb-1" data-testid="auto-route-ceiling-choices">
      <div className="flex flex-wrap gap-1.5">
        {options.raise ? (
          <button type="button" className={choiceButton} disabled={running} data-testid="auto-route-ceiling-raise"
            onClick={() => { void putItRight({ ceiling: 'raise', kinds: CEILING_KINDS }); }}
            title={units.text(`Its underside goes from ${mm(shortage.soffitMm)} to ${mm(options.raise.soffitMm)}: the walls under it follow, what stands on it rides with it, and everything is laid again. You see it first: Apply keeps it as one undo step`)}>
            <ArrowUpToLine size={12} aria-hidden="true" /> {units.text(`Raise the ${options.raise.name} to ${mm(options.raise.topMm)}`)}
          </button>
        ) : null}
        {options.lower ? (
          <button type="button" className={choiceButton} disabled={running} data-testid="auto-route-ceiling-lower"
            onClick={() => { void putItRight({ ceiling: 'lower', kinds: CEILING_KINDS }); }}
            title={units.text(`${options.lower.plan.readout}. Everything is laid again; you see it first: Apply keeps it as one undo step`)}>
            <ArrowDownToLine size={12} aria-hidden="true" /> {units.text(`Lower the ceiling to ${mm(options.lower.toMm)}`)}
          </button>
        ) : null}
      </div>
      {!options.lower && options.lowerWhyNot ? (
        <p className="text-[11px] leading-4 text-amber-800" data-testid="auto-route-ceiling-lower-why">{units.text(`The ceiling cannot come down instead: ${options.lowerWhyNot}.`)}</p>
      ) : null}
    </div>
  );
}

/** "1 unit not laid out", "3 things to put right". */
function titleOf(problems: readonly PlainProblem[]): string {
  const n = problems.length;
  if (problems.every((problem) => problem.what === 'ducts')) return `${n} unit${n === 1 ? '' : 's'} not laid out`;
  return `${n} thing${n === 1 ? '' : 's'} to put right`;
}

export function ProblemsCard({ result, problems, partialApply }: {
  result: UnifiedAutoRouteResult; problems: readonly PlainProblem[];
  /** The parts that are laid, applied on their own ("Apply complete parts"): null when that is not open. */
  partialApply: { leftOut: readonly string[]; reason: string | null } | null;
}) {
  const running = usePutRightStore((state) => state.running);
  const outcome = usePutRightStore((state) => state.outcome);
  const units = useHvacUnits();
  const tried = outcome?.result === result;
  const offer = canPutRight(result) && !tried;
  const details = problems.filter((problem) => problem.detail);
  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950" data-testid="auto-route-problems" aria-label="What is not laid">
      <p className="flex items-center gap-2 text-[13px] font-semibold" role="status">
        <AlertTriangle size={16} className="shrink-0 text-amber-600" aria-hidden="true" />
        {!tried ? titleOf(problems) : outcome!.changes.length ? `Still not laid: ${titleOf(problems).replace(/ not laid out$| to put right$/, '')}` : "Couldn't fix it automatically"}
      </p>
      <ul className="mt-2 space-y-1">
        {problems.map((problem) => (
          <li key={problem.key} data-testid="auto-route-problem" onPointerEnter={() => highlight(problem.unitId)} onPointerLeave={() => highlight(null)}>
            <button type="button" onClick={() => showOnPlan(problem.unitId ?? problem.markIds[0] ?? null)}
              className="w-full rounded-md px-1.5 py-1 text-left text-[12px] leading-[17px] hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
              <span className="font-semibold">{problem.label}</span>
              <span className="text-amber-900"> · {units.text(problem.reason)}</span>
              {problem.facts ? <span className="mt-0.5 block text-[11px] tabular-nums text-amber-900" data-testid="auto-route-problem-facts">{units.text(problem.facts)}</span> : null}
              {problem.affected ? <span className="block text-[11px] text-amber-800" data-testid="auto-route-problem-affected">{units.text(problem.affected)}</span> : null}
              {tried ? <span className="mt-0.5 block text-[11px] text-amber-800" data-testid="auto-route-problem-todo">{units.text(problem.todo)}</span> : null}
            </button>
            {problem.ceiling ? <CeilingChoices shortage={problem.ceiling} running={running} /> : null}
          </li>
        ))}
      </ul>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {offer ? (
          <button type="button" data-testid="auto-route-put-right" disabled={running} onClick={() => { void putItRight(); }}
            title="Change what stops it (raise the slab, turn or move units and diffusers, add diffusers, fit pumps) and lay everything again. You see it first: Apply keeps it as one undo step"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-[12.5px] font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-1 disabled:opacity-50">
            {running ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />} Put it right
          </button>
        ) : null}
        {partialApply && !partialApply.reason ? (
          <button type="button" data-testid="auto-route-apply-complete" onClick={() => applyAutoRoutePreview({ completeOnly: true })}
            title={`Apply what is laid as one undo step; left out: ${partialApply.leftOut.join(', ')}`}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 text-[12px] font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
            <Check size={13} aria-hidden="true" /> Apply what is laid
          </button>
        ) : null}
        {details.length ? (
          <details className="group w-full [&_summary::-webkit-details-marker]:hidden" data-testid="auto-route-problem-details">
            <summary className="inline-flex cursor-pointer list-none items-center gap-0.5 text-[11px] font-medium text-amber-800 hover:underline">
              <ChevronRight size={12} className="transition-transform group-open:rotate-90" aria-hidden="true" /> Details
            </summary>
            <div className="mt-1 space-y-1 text-[11px] leading-4 text-amber-900">
              {details.map((problem) => <p key={problem.key} className="break-words"><span className="font-semibold">{problem.label}:</span> {units.text(problem.detail!)}</p>)}
            </div>
          </details>
        ) : null}
      </div>
    </section>
  );
}
