'use client';

/**
 * The units and terminals against the ceiling void (building/unitFit.ts): "Units fit 6/7", the ones that do not with
 * what would make them, and Seat (one unit, or all off their place: the move model takes their pipes, ducts and
 * drains along, one undo). Shared by the Building panel and Auto route's Building row.
 *
 * Terminals that miss the void by the same figures are one line ("52 diffusers need 460 mm..."). What they need is
 * for their boxes only: where Auto route has measured the ducts (a void too shallow for them), the level the ducts
 * need is said too, and the boxes' figure is said to be theirs alone (it misled the user into a void the ducts could
 * not take, 21 November 2026).
 */
import { AlertTriangle, CheckCircle2, MoveVertical, Wind } from 'lucide-react';
import { useMemo, useState } from 'react';
import { shallow } from 'zustand/shallow';

import { resolveBuilding } from '../../../building/buildingModel';
import { unitFits, unitFitSummary, type UnitFit } from '../../../building/unitFit';
import { useSmartDrawingStore } from '../../../store';
import { useCondensatePreviewStore } from '../hvac/condensate/condensatePreviewStore';
import { legLabel } from '../hvac/duct/optimizer/sizingModel';
import { requestSeatUnits } from '../hvac/move/hvacMoveBus';

const mm = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;

/** The fits shown, those missing the void by the same figures as one line: its words, its units, how it stands. */
interface FitLine {
  key: string;
  status: UnitFit['status'];
  message: string;
  unitIds: string[];
  seatable: boolean;
}

function fitLines(fits: readonly UnitFit[], labelOf: (id: string) => string | null): FitLine[] {
  const lines: FitLine[] = [];
  const groups = new Map<string, UnitFit[]>();
  for (const fit of fits) {
    if (fit.status !== 'cannot' || fit.neededMm === undefined) {
      lines.push({ key: fit.unitId, status: fit.status, message: fit.message, unitIds: [fit.unitId], seatable: fit.status === 'off' });
      continue;
    }
    const key = `${fit.kind}|${fit.neededMm}|${fit.availableMm}`;
    groups.set(key, [...(groups.get(key) ?? []), fit]);
  }
  for (const [key, group] of groups) {
    const first = group[0]!;
    if (group.length === 1) {
      lines.push({ key, status: 'cannot', message: first.message, unitIds: [first.unitId], seatable: false });
      continue;
    }
    // "52 diffusers need 460 mm above the ceiling face; ..." (the first one's words for all of them).
    const kinds = new Set(group.map((fit) => labelOf(fit.unitId)));
    const noun = kinds.size === 1 && [...kinds][0] ? [...kinds][0]! : first.kind === 'flush' ? 'terminals' : 'units';
    const rest = first.message.slice(first.message.indexOf(' needs ') + ' needs '.length);
    lines.push({ key, status: 'cannot', message: `${group.length} ${noun} need ${rest}`, unitIds: group.map((fit) => fit.unitId), seatable: false });
  }
  const order: Record<UnitFit['status'], number> = { cannot: 0, off: 1, fits: 2 };
  return lines.sort((a, b) => order[a.status] - order[b.status]);
}

/** The drawing's unit fits (none without building parts). */
export function useUnitFits(): UnitFit[] {
  const { parts, walls, rooms, hvac } = useSmartDrawingStore((state) => ({
    parts: state.buildingParts, walls: state.walls, rooms: state.rooms, hvac: state.hvacElements,
  }), shallow);
  return useMemo(() => (parts.length ? unitFits(hvac, resolveBuilding(parts, walls, rooms)) : []), [parts, walls, rooms, hvac]);
}

export function UnitFitList({ readOnly = false, compact = false }: { readOnly?: boolean; compact?: boolean }) {
  const fits = useUnitFits();
  const setSelectedIds = useSmartDrawingStore((state) => state.setSelectedIds);
  const hvac = useSmartDrawingStore((state) => state.hvacElements);
  const [note, setNote] = useState<string | null>(null);
  // What the last Auto route measured for the ducts: the void too shallow for a unit's ducts, the highest level needed.
  const unified = useCondensatePreviewStore((state) => state.unified);
  const ductNeed = useMemo(() => {
    let need: { tag: string; soffitMm: number; neededSoffitMm: number; main: string | null } | null = null;
    for (const unit of unified?.ducts?.units ?? []) {
      const shortfall = unit.ceiling;
      if (!shortfall || shortfall.neededSoffitMm === null || unit.status === 'designed') continue;
      if (!need || shortfall.neededSoffitMm > need.neededSoffitMm) {
        need = { tag: unit.tag || unit.unitLabel, soffitMm: shortfall.soffitMm, neededSoffitMm: shortfall.neededSoffitMm, main: shortfall.main ? legLabel(shortfall.main) : null };
      }
    }
    return need;
  }, [unified]);
  const lines = useMemo(() => {
    const byId = new Map(hvac.map((element) => [element.id, element]));
    const noun = (id: string) => {
      const type = byId.get(id)?.type;
      return type === 'diffuser' ? 'diffusers' : type === 'return-grille' ? 'grilles' : type === 'ceiling-cassette-ac' ? 'cassettes' : null;
    };
    return fitLines(fits.filter((fit) => fit.status !== 'fits'), noun);
  }, [fits, hvac]);
  if (!fits.length) return null;
  const summary = unitFitSummary(fits);
  // Terminals the void cannot take, in a drawing with ducted systems: their figure is for the boxes alone.
  const boxesOnly = lines.some((line) => line.status === 'cannot') && hvac.some((element) => element.type === 'ducted-ac' || element.type === 'packaged-ac' || element.type === 'air-handler');
  const seat = (unitIds?: readonly string[]) => {
    const outcome = requestSeatUnits(unitIds);
    setNote(outcome.seated
      ? `Seated ${outcome.seated} unit${outcome.seated === 1 ? '' : 's'} in the ceiling (Ctrl+Z undoes it).${outcome.messages.length ? ` ${outcome.messages.join(' ')}` : ''}`
      : outcome.messages.join(' ') || 'Nothing to seat.');
  };
  const allFit = summary.fitting === summary.total;
  return (
    <div className="space-y-1" data-testid="unit-fit-list">
      <div className="flex items-center gap-1.5">
        {allFit ? <CheckCircle2 size={13} className="shrink-0 text-emerald-600" aria-hidden="true" /> : <AlertTriangle size={13} className="shrink-0 text-amber-600" aria-hidden="true" />}
        <span className={`min-w-0 flex-1 text-[11px] font-medium ${allFit ? 'text-emerald-800' : 'text-slate-800'}`} data-testid="unit-fit-summary">
          Units fit {summary.fitting}/{summary.total}{allFit ? ' · all in the ceiling void' : ''}
        </span>
        {summary.toSeat && !readOnly ? (
          <button type="button" onClick={() => seat()} data-testid="unit-fit-seat-all"
            title="Move each unit off its place up or down to it (cassettes and terminals flush with the ceiling, ducted units into the void); pipes, ducts and drains follow; one undo"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-sky-700 px-2 text-[11px] font-medium text-white hover:bg-sky-800">
            <MoveVertical size={12} aria-hidden="true" /> Seat {summary.toSeat}
          </button>
        ) : null}
      </div>
      {lines.length ? (
        <ul className={`space-y-1 ${compact ? 'max-h-32 overflow-auto' : ''}`}>
          {lines.map((line) => (
            <li key={line.key} className={`flex items-start gap-1.5 rounded-md border px-1.5 py-1 text-[10.5px] leading-snug ${line.status === 'cannot' ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
              data-unit-fit={line.status}>
              <button type="button" className="min-w-0 flex-1 text-left hover:underline" onClick={() => setSelectedIds(line.unitIds)} title={line.unitIds.length > 1 ? 'Select them' : 'Select it'}>
                {line.message}
              </button>
              {line.seatable && !readOnly ? (
                <button type="button" onClick={() => seat(line.unitIds)} className="shrink-0 rounded px-1.5 py-0.5 font-medium text-sky-800 hover:bg-sky-100">Seat</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {ductNeed ? (
        <p className="flex items-start gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-1 text-[10.5px] leading-snug text-sky-900" data-testid="unit-fit-duct-need">
          <Wind size={12} className="mt-[1px] shrink-0" aria-hidden="true" />
          <span>{`The ducts need more: ${ductNeed.tag}'s ${ductNeed.main ? `${ductNeed.main} ` : ''}main needs the slab or roof's underside at ${mm(ductNeed.neededSoffitMm)} (now ${mm(ductNeed.soffitMm)}).`}</span>
        </p>
      ) : boxesOnly ? (
        <p className="text-[10.5px] leading-snug text-slate-500" data-testid="unit-fit-boxes-only">
          These figures are for the terminals&apos; boxes only: their ducts need more room above them. Auto route says how much.
        </p>
      ) : null}
      {note ? <p className="text-[10.5px] leading-snug text-slate-600" role="status">{note}</p> : null}
    </div>
  );
}
