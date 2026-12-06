'use client';

/**
 * The plan's colour key, at its bottom-left: a swatch per service the drawing (or an open Auto route preview) has, in
 * the colours the plan paints them (hvacServiceColors.ts). While a preview is open it also says what the preview's
 * look means: dashed = proposed, and the drains' colours = the fall they have left. It folds to a single chip; the
 * choice is kept in the browser as a convenience.
 */
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { HvacElement } from '../../../../types';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import { isCondensatePipe } from '../condensate/condensateTypes';
import { isDuctElement } from '../duct/ductTypes';
import { HVAC_SERVICE_COLORS, type HvacService } from '../hvacServiceColors';

const KEY = 'provacx.planLegend.open';
const TITLES: Record<HvacService, string> = { supply: 'Supply', return: 'Return', gas: 'Gas', liquid: 'Liquid', drain: 'Drain' };
/** The preview's drain colours by the fall they have left (condensatePlanPresentation.ts headMarginColor). */
const FALL_LEFT = [
  { colour: '#16a34a', words: '100 mm +' },
  { colour: '#ca8a04', words: '40–100' },
  { colour: '#dc2626', words: 'under 40' },
] as const;

/** The legend's area on the plan (px from the bottom-left corner), for labels to keep clear of. */
export const PLAN_LEGEND_CLEAR = { width: 360, height: 70 };

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

/** The services the drawing has: ducts by their service, refrigerant lines by theirs (a pair is both), drains. */
export function servicesIn(elements: readonly HvacElement[]): Set<HvacService> {
  const found = new Set<HvacService>();
  for (const element of elements) {
    if (isDuctElement(element)) found.add(element.properties.ductKind === 'return' ? 'return' : 'supply');
    else if (element.type === 'refrigerant-pipe-pair') { found.add('gas'); found.add('liquid'); }
    else if (element.type === 'refrigerant-pipe') found.add(element.properties.lineKind === 'liquid' ? 'liquid' : 'gas');
    else if (isCondensatePipe(element)) found.add('drain');
  }
  return found;
}

function Swatch({ service }: { service: HvacService }) {
  const colors = HVAC_SERVICE_COLORS[service];
  if (service === 'supply' || service === 'return') {
    const duct = HVAC_SERVICE_COLORS[service];
    return <span className="inline-block h-2.5 w-4 rounded-[2px] border-[1.5px]" style={{ borderColor: duct.stroke, background: duct.fill }} aria-hidden="true" />;
  }
  return <span className="inline-block h-[3px] w-4 rounded-full" style={{ background: colors.dot }} aria-hidden="true" />;
}

export function PlanLegend({ hvacElements }: { hvacElements: readonly HvacElement[] }) {
  const unified = useCondensatePreviewStore((state) => state.unified);
  const running = useCondensatePreviewStore((state) => state.running);
  const [open, setOpen] = useState(readOpen);
  const services = useMemo(() => {
    const found = servicesIn(hvacElements);
    if (unified?.ducts?.elementsToAdd.length) for (const service of servicesIn(unified.ducts.elementsToAdd)) found.add(service);
    if (unified?.refrigerant?.elementsToAdd.length) for (const service of servicesIn(unified.refrigerant.elementsToAdd)) found.add(service);
    if (unified?.condensate?.elementsToAdd.length) found.add('drain');
    return (['supply', 'return', 'gas', 'liquid', 'drain'] as const).filter((service) => found.has(service));
  }, [hvacElements, unified]);
  const previewing = Boolean(unified) && !running;
  if (!services.length) return null;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(KEY, next ? '1' : '0');
    } catch {
      // A convenience only.
    }
  };
  return (
    <div className="pointer-events-auto absolute bottom-3 left-3 z-[13] max-w-[calc(100%-24px)] rounded-xl border border-slate-200/90 bg-white/94 text-[11px] text-slate-600 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.12)] backdrop-blur-md"
      data-testid="plan-legend" onPointerDown={(event) => event.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5">
        <button type="button" onClick={toggle} aria-expanded={open} aria-label={open ? 'Fold the colour key' : 'Show the colour key'}
          className="-ml-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
          Key {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />}
        </button>
        {open ? services.map((service) => (
          <span key={service} className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-slate-700"><Swatch service={service} />{TITLES[service]}</span>
        )) : null}
      </div>
      {open && previewing ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 px-2.5 py-1.5 text-slate-500">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="inline-block h-0 w-4 border-t-2 border-dashed border-slate-500" aria-hidden="true" /> Proposed
          </span>
          {services.includes('drain') ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              Drain fall left:
              {FALL_LEFT.map((entry) => (
                <span key={entry.words} className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="inline-block h-[3px] w-3 rounded-full" style={{ background: entry.colour }} aria-hidden="true" />{entry.words}
                </span>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
