'use client';

/**
 * The Layers menu (under the view buttons): a switch per service to read one at a time in a dense building — ducts and
 * their terminals, refrigerant lines and drains (on the plan and in 3D), the tags and the design-check signs (the plan;
 * the signs' switch is the Design checks panel's); with slabs, roofs or ceilings drawn, the roof and slab (see-through
 * or solid in 3D) and the ceilings. Show all puts every layer back. Esc or a click outside closes it.
 */
import { Type } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import { useSmartDrawingStore } from '../../../../store';
import { CheckGlyph } from '../checks/CheckGlyph';
import { useDesignCheckUiStore } from '../checks/designCheckUiStore';
import { HVAC_SERVICE_COLORS } from '../hvacServiceColors';

import { allLayersOn, usePlanLayersStore, type PlanLayer } from './planLayersStore';

function Row({ label, hint, checked, onChange, icon }: { label: string; hint: string; checked: boolean; onChange: () => void; icon: ReactNode }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={checked} onClick={onChange}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
      <span className="flex h-5 w-6 shrink-0 items-center justify-center" aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[12px] font-medium ${checked ? 'text-slate-900' : 'text-slate-400'}`}>{label}</span>
        <span className="block text-[10.5px] text-slate-400">{hint}</span>
      </span>
      <span className={`relative inline-block h-4 w-7 shrink-0 rounded-full transition-colors ${checked ? 'bg-teal-600' : 'bg-slate-300'}`} aria-hidden="true">
        <span className={`absolute left-0 top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );
}

const line = (color: string) => <span className="inline-block h-[3px] w-5 rounded-full" style={{ background: color }} />;

export function PlanLayersMenu({ onClose }: { onClose: () => void }) {
  const layers = usePlanLayersStore((state) => state.layers);
  const toggle = usePlanLayersStore((state) => state.toggle);
  const showAll = usePlanLayersStore((state) => state.showAll);
  const roofLook = usePlanLayersStore((state) => state.roofLook);
  const setRoofLook = usePlanLayersStore((state) => state.setRoofLook);
  const voidMap = usePlanLayersStore((state) => state.voidMap);
  const setVoidMap = usePlanLayersStore((state) => state.setVoidMap);
  const hasBuilding = useSmartDrawingStore((state) => state.buildingParts.length > 0);
  const showSigns = useDesignCheckUiStore((state) => state.showOnDrawing);
  const setShowSigns = useDesignCheckUiStore((state) => state.setShowOnDrawing);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node) && !(event.target as HTMLElement)?.closest?.('[data-plan-layers-button]')) onClose();
    };
    // (In the capture phase: the 3D view takes Esc for itself.)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [onClose]);
  const rows: Array<{ layer: PlanLayer; label: string; hint: string; icon: ReactNode }> = [
    { layer: 'ducts', label: 'Ducts', hint: 'Supply and return, with their terminals', icon: (
      <span className="flex gap-0.5">
        <span className="inline-block h-2.5 w-2.5 rounded-[2px] border-[1.5px]" style={{ borderColor: HVAC_SERVICE_COLORS.supply.stroke, background: HVAC_SERVICE_COLORS.supply.fill }} />
        <span className="inline-block h-2.5 w-2.5 rounded-[2px] border-[1.5px]" style={{ borderColor: HVAC_SERVICE_COLORS.return.stroke, background: HVAC_SERVICE_COLORS.return.fill }} />
      </span>) },
    { layer: 'refrigerant', label: 'Refrigerant', hint: 'Gas and liquid lines, branch kits', icon: (
      <span className="flex flex-col gap-0.5">{line(HVAC_SERVICE_COLORS.gas.core)}{line(HVAC_SERVICE_COLORS.liquid.core)}</span>) },
    { layer: 'drains', label: 'Drains', hint: 'Condensate pipes and gullies', icon: line(HVAC_SERVICE_COLORS.drain.dot) },
    { layer: 'tags', label: 'Tags', hint: 'Duct sizes, drain falls, levels (plan)', icon: <Type size={14} className="text-slate-500" /> },
  ];
  const buildingRows: Array<{ layer: PlanLayer; label: string; hint: string; icon: ReactNode }> = hasBuilding ? [
    { layer: 'roof', label: 'Roof & slab', hint: 'Roofs, slabs and beams', icon: (
      <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true"><path d="M2 8 L10 2 L18 8" fill="none" stroke="#b5532e" strokeWidth="2" strokeLinejoin="round" /><rect x="4" y="8" width="12" height="5" fill="#c9c8c3" /></svg>) },
    { layer: 'ceiling', label: 'Ceiling', hint: 'Grid, strips, access panels', icon: (
      <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true"><rect x="1" y="1" width="16" height="12" fill="#f4f4f1" stroke="#9aa3ad" /><path d="M7 1 V13 M12 1 V13 M1 7 H17" stroke="#9aa3ad" /></svg>) },
  ] : [];
  return (
    <div ref={ref} role="menu" aria-label="Plan layers" data-testid="plan-layers-menu"
      className="pointer-events-auto absolute right-3 top-[68px] z-[32] w-64 rounded-2xl border border-slate-200/90 bg-white/96 p-1.5 text-slate-700 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.22)] backdrop-blur-xl"
      onPointerDown={(event) => event.stopPropagation()}>
      <p className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Show</p>
      {rows.map((row) => <Row key={row.layer} label={row.label} hint={row.hint} icon={row.icon} checked={layers[row.layer]} onChange={() => toggle(row.layer)} />)}
      {buildingRows.length ? <p className="mt-1 border-t border-slate-100 px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Building</p> : null}
      {buildingRows.map((row) => <Row key={row.layer} label={row.label} hint={row.hint} icon={row.icon} checked={layers[row.layer]} onChange={() => toggle(row.layer)} />)}
      {buildingRows.length && layers.roof ? (
        <div className="flex items-center gap-1 px-2.5 pb-1 pl-[42px]" role="radiogroup" aria-label="Roof and slab in 3D">
          {(['solid', 'see-through'] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={roofLook === value} onClick={() => setRoofLook(value)}
              className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors ${roofLook === value ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100'}`}>
              {value === 'see-through' ? 'See-through' : 'Solid'}
            </button>
          ))}
          <span className="text-[10px] text-slate-400">in 3D</span>
        </div>
      ) : null}
      {buildingRows.length ? (
        <Row label="Void depth map" hint="Usable depth over the ceilings (plan)" checked={voidMap} onChange={() => setVoidMap(!voidMap)}
          icon={<span className="flex gap-px" aria-hidden="true"><span className="h-3 w-1.5 rounded-sm bg-red-500" /><span className="h-3 w-1.5 rounded-sm bg-amber-500" /><span className="h-3 w-1.5 rounded-sm bg-green-500" /></span>} />
      ) : null}
      <Row label="Check signs" hint="Design-check signs (plan)" icon={<CheckGlyph level="warning" size={15} />} checked={showSigns} onChange={() => setShowSigns(!showSigns)} />
      <div className="mt-1 flex items-center justify-between border-t border-slate-100 px-2.5 pt-1.5 pb-0.5">
        <span className="text-[10.5px] text-slate-400">Plan and 3D</span>
        <button type="button" onClick={() => { showAll(); setShowSigns(true); }} disabled={allLayersOn(layers) && showSigns}
          className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-teal-700 transition-colors hover:bg-teal-50 disabled:text-slate-300 disabled:hover:bg-transparent">Show all</button>
      </div>
    </div>
  );
}
