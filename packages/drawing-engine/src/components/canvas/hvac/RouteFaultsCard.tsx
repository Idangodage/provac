'use client';

/**
 * A route that is laid but not fault-free, at the head of its review: how many faults, one row a rule (its count and
 * what puts it right, in a few words); a row hovered or opened points at its faults on the plan (RouteFaultMarks.tsx),
 * and each, opened, takes the plan to it. Beside the route assistant (some of the run not laid) it is folded to one
 * line: the faults of what is laid, which "Apply what is laid" would take with it.
 */
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';

import { goToPoint } from './checks/designCheckUiStore';
import { useRouteFaultFocusStore } from './routeFaultFocus';
import { faultCount, routeFaultGroups, type RouteFault, type RouteFaultGroup } from './routeFaults';
import { useHvacUnits } from './units/useHvacUnits';

/** Rows shown before "more". */
const RULES_SHOWN = 5;
/** Faults listed in an opened row. */
const LISTED = 6;

function FaultRow({ group, open, onToggle, onHover }: { group: RouteFaultGroup; open: boolean; onToggle: () => void; onHover: (code: string | null) => void }) {
  const units = useHvacUnits();
  const listed: RouteFault[] = group.faults.slice(0, LISTED);
  return (
    <li data-testid="route-fault" data-code={group.code} onPointerEnter={() => onHover(group.code)} onPointerLeave={() => onHover(null)}>
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="relative flex w-full items-start gap-2 px-3.5 py-2 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
        <span className={`absolute inset-y-2 left-0 w-[3px] rounded-r-full ${group.level === 'error' ? 'bg-rose-500' : 'bg-amber-400'}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-semibold leading-[17px] text-slate-900">{group.title}</span>
          {group.todo ? <span className="mt-0.5 block text-[11px] leading-4 text-slate-500" data-testid="route-fault-todo">{units.text(group.todo)}</span> : null}
        </span>
        <span className="rounded-full bg-amber-100 px-2 text-[11px] font-semibold leading-5 tabular-nums text-amber-900" data-testid="route-fault-count">{group.faults.length}</span>
        <ChevronDown size={13} className={`mt-1 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open ? (
        <ul className="space-y-0.5 px-2 pb-2">
          {listed.map((fault, index) => (
            <li key={`${fault.entityId ?? ''}:${index}`}>
              <button type="button" disabled={!fault.point} onClick={() => { if (fault.point) goToPoint(fault.point); }} data-testid="route-fault-place"
                title={fault.point ? 'Show it on the plan' : undefined}
                className="w-full break-words rounded-md px-1.5 py-1 text-left text-[11px] leading-4 text-slate-600 enabled:hover:bg-slate-50 enabled:hover:text-slate-900">
                {units.text(fault.message)}
              </button>
            </li>
          ))}
          {group.faults.length > LISTED ? <li className="px-1.5 text-[10.5px] text-slate-400">and {group.faults.length - LISTED} more, marked on the plan</li> : null}
        </ul>
      ) : null}
    </li>
  );
}

export function RouteFaultsCard({ faults, folded = false }: {
  faults: readonly RouteFault[];
  /** Beside what stops the run (the assistant, a clash): one line, opened on a click. */
  folded?: boolean;
}) {
  const [shown, setShown] = useState(!folded);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  useEffect(() => { setShown(!folded); }, [folded]);
  const groups = routeFaultGroups(faults);
  const rows = all ? groups : groups.slice(0, RULES_SHOWN);
  // The plan follows the row under the pointer, else the row left open (all there is on touch or by keyboard).
  const pointed = shown ? hovered ?? groups.find((group) => `${group.level}:${group.code}` === open)?.code ?? null : null;
  useEffect(() => {
    useRouteFaultFocusStore.getState().setCode(pointed);
  }, [pointed]);
  useEffect(() => () => useRouteFaultFocusStore.getState().setCode(null), []);
  const title = (
    <>
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-700"><AlertTriangle size={13} aria-hidden="true" /></span>
      <span className="min-w-0 flex-1" role="status">
        <span className="block text-[13.5px] font-semibold text-slate-900" data-testid="route-faults-headline">
          {folded ? `${faultCount(faults.length)} in what is laid` : `Routed, with ${faultCount(faults.length)}`}
        </span>
        {folded ? null : <span className="block text-[11px] leading-4 text-slate-500">Not ready as it is. You can still apply it: each fault is marked on the plan.</span>}
      </span>
    </>
  );
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" data-testid="route-faults" aria-label="Faults of the route">
      <header className="px-3.5 pb-2 pt-3">
        {folded ? (
          <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={shown} onClick={() => setShown(!shown)}>
            {title}
            <ChevronDown size={13} className={`shrink-0 text-slate-400 transition-transform ${shown ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        ) : <div className="flex w-full items-center gap-2">{title}</div>}
      </header>
      {shown ? (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {rows.map((group) => {
            const key = `${group.level}:${group.code}`;
            return <FaultRow key={key} group={group} open={open === key} onToggle={() => setOpen(open === key ? null : key)} onHover={setHovered} />;
          })}
        </ul>
      ) : null}
      {shown && groups.length > rows.length ? (
        <button type="button" onClick={() => setAll(true)} data-testid="route-faults-more"
          className="w-full border-t border-slate-100 px-3.5 py-2 text-left text-[11px] font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-800">
          {groups.length - rows.length} more kind{groups.length - rows.length === 1 ? '' : 's'} of fault
        </button>
      ) : null}
    </section>
  );
}
