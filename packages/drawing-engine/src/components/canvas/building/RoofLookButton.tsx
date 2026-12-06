'use client';

/**
 * The Roof button in the view toolbar, always there and saying what it shows ("Roof: Solid"): Solid, See-through or
 * Hidden, the same choice as the Layers menu's and the Building panel's (RoofLookChoice). Without a slab or roof yet,
 * its menu says where to make one. The X-ray and Wire view styles take the roof along (see-through, lines only),
 * which the menu says while one of them is on. The menu floats over the page (the toolbar scrolls sideways and
 * would clip it).
 */
import { ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useSmartDrawingStore } from '../../../store';
import { roofShowOf, usePlanLayersStore, type RoofShow } from '../hvac/labels/planLayersStore';

const CHOICES: Array<{ value: RoofShow; label: string; hint: string }> = [
  { value: 'solid', label: 'Solid', hint: 'As built (it turns see-through while you move or draw services under it)' },
  { value: 'see-through', label: 'See-through', hint: 'See the services in the void through it' },
  { value: 'hidden', label: 'Hidden', hint: 'Roofs and slabs off (plan and 3D)' },
];

function Swatch({ value }: { value: RoofShow }) {
  if (value === 'hidden') {
    return <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true"><path d="M2 9 L10 3 L18 9" fill="none" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="2 2" /><path d="M3 13 L17 1" stroke="#94a3b8" strokeWidth="1.2" /></svg>;
  }
  return (
    <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
      <path d="M2 9 L10 2 L18 9 Z" fill="#b5532e" fillOpacity={value === 'solid' ? 1 : 0.28} stroke="#7c3218" strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="4" y="9" width="12" height="4" fill="#d6d3cd" />
      {value === 'see-through' ? <rect x="7" y="6" width="6" height="2.5" rx="0.5" fill="#5b8db8" /> : null}
    </svg>
  );
}

/** The same choice as three buttons, for the Building panel (where roofs are made). */
export function RoofLookChoice() {
  const show = usePlanLayersStore(roofShowOf);
  const setShow = usePlanLayersStore((state) => state.setRoofShow);
  return (
    <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Show the roof and slab" data-testid="roof-look-choice">
      {CHOICES.map((choice) => {
        const active = show === choice.value;
        return (
          <button key={choice.value} type="button" role="radio" aria-checked={active} title={choice.hint} data-roof-look={choice.value}
            onClick={() => setShow(choice.value)}
            className={`flex flex-col items-center gap-0.5 whitespace-nowrap rounded-lg border px-1 py-1 text-[10.5px] font-medium transition-colors ${active ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}>
            <Swatch value={choice.value} />
            {choice.label}
          </button>
        );
      })}
    </div>
  );
}

export function RoofLookButton({ viewStyle }: { viewStyle: 'solid' | 'xray' | 'wire' }) {
  const hasCover = useSmartDrawingStore((state) => state.buildingParts.some((part) => part.kind !== 'ceiling'));
  const show = usePlanLayersStore(roofShowOf);
  const setShow = usePlanLayersStore((state) => state.setRoofShow);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    setAnchor({ right: Math.max(8, window.innerWidth - rect.right), top: rect.bottom + 4 });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    // (Capture: the 3D view takes Esc for itself.)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const current = CHOICES.find((choice) => choice.value === show) ?? CHOICES[0]!;
  return (
    <>
      <button ref={buttonRef} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        title={`Roof and slab: ${current.label} (Solid, See-through or Hidden)`} data-roof-look-button
        className={`inline-flex shrink-0 items-center gap-1 rounded-lg border-l border-slate-200/80 px-2.5 py-1 transition-colors ${open ? 'bg-teal-50 text-teal-800' : 'hover:bg-slate-100 hover:text-slate-900'}`}>
        <Swatch value={show} />
        Roof: <span className="font-medium text-slate-800">{current.label}</span>
        <ChevronDown size={11} aria-hidden="true" />
      </button>
      {open && anchor && typeof document !== 'undefined' ? createPortal(
        <div ref={menuRef} role="menu" aria-label="Roof and slab" data-testid="roof-look-menu"
          className="fixed z-[1000] w-60 rounded-2xl border border-slate-200/90 bg-white/96 p-1.5 text-left text-[11px] font-normal normal-case text-slate-700 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.22)] backdrop-blur-xl"
          style={{ right: anchor.right, top: anchor.top }}>
          {!hasCover ? (
            <p className="mb-1 rounded-lg bg-amber-50 px-2 py-1.5 text-[10.5px] leading-snug text-amber-900" data-testid="roof-look-no-cover">
              No roof or slab in this drawing yet. Make one in the toolbox: <b>Building → Roof, slab &amp; ceiling</b> (a scenario, or Draw by hand). This choice then applies to it.
            </p>
          ) : null}
          {CHOICES.map((choice) => (
            <button key={choice.value} type="button" role="menuitemradio" aria-checked={show === choice.value}
              onClick={() => { setShow(choice.value); setOpen(false); }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${show === choice.value ? 'bg-teal-50' : 'hover:bg-slate-50'}`}>
              <Swatch value={choice.value} />
              <span className="min-w-0 flex-1">
                <span className={`block text-[12px] ${show === choice.value ? 'font-semibold text-teal-800' : 'font-medium text-slate-800'}`}>{choice.label}</span>
                <span className="block text-[10.5px] leading-snug text-slate-500">{choice.hint}</span>
              </span>
            </button>
          ))}
          {viewStyle !== 'solid' && show !== 'hidden' ? (
            <p className="mt-1 border-t border-slate-100 px-2 pt-1.5 text-[10.5px] leading-snug text-amber-800">
              The {viewStyle === 'xray' ? 'X-ray' : 'Wire'} view style shows it {viewStyle === 'xray' ? 'see-through' : 'as lines'}; switch the style back to Solid for this choice.
            </p>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
