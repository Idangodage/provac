'use client';

/**
 * Auto route's Building row (top of its options): the building's section in one line ("Concrete slab · soffit 2700 ·
 * tiles 600 × 600 at 2400 · void 260 mm") with Change (Building → Roof, slab & ceiling); "Keep every service inside the
 * ceiling void"; "Seat units in the ceiling first"; and the units that do not fit, with what would make them. Without
 * a roof, slab or ceiling: a line saying so, and where to make one. The choices are the drawing's (saved with it).
 */
import { Building2 } from 'lucide-react';

import { useSmartDrawingStore } from '../../../store';
import { UnitFitList, useUnitFits } from '../building/UnitFitList';

import { useBuildingLevels } from './drawingBuilding';

/** Opens the toolbox's Building tab at Roof, slab & ceiling. */
export function openBuildingPanel(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('smart-drawing:open-building-panel'));
}

export function AutoRouteBuildingRow({ disabled = false }: { disabled?: boolean }) {
  const hasParts = useSmartDrawingStore((state) => state.buildingParts.length > 0);
  const settings = useSmartDrawingStore((state) => state.buildingSettings);
  const setSettings = useSmartDrawingStore((state) => state.setBuildingSettings);
  // (The section as Auto route reads it while it keeps to it; the summary either way.)
  const levels = useBuildingLevels();
  const fits = useUnitFits();
  const toSeat = fits.filter((fit) => fit.status === 'off').length;

  if (!hasParts) {
    return (
      <div className="col-span-full flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-2 py-1.5 text-slate-600" data-testid="auto-route-building-row">
        <Building2 size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
        <span className="min-w-0 flex-1 leading-4"><span className="font-medium text-slate-700">Building</span> · no roof, slab or ceiling yet: services keep to the routing ceiling.</span>
        <button type="button" onClick={openBuildingPanel} className="shrink-0 rounded-md px-2 py-1 font-medium text-sky-800 hover:bg-sky-50">Add one</button>
      </div>
    );
  }
  return (
    <fieldset className="col-span-full min-w-0 space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/60 p-2" disabled={disabled} data-testid="auto-route-building-row">
      <div className="flex min-w-0 items-center gap-2">
        <Building2 size={14} className="shrink-0 text-sky-700" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-slate-800" title={levels?.summary} data-testid="auto-route-building-summary">
          {levels?.summary ?? 'Building (not used: services keep to the routing ceiling)'}
        </span>
        <button type="button" onClick={openBuildingPanel} className="shrink-0 rounded-md px-2 py-0.5 font-medium text-sky-800 hover:bg-sky-100">Change</button>
      </div>
      <label className="flex items-start gap-2 text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={settings.routeInsideVoid} data-testid="auto-route-inside-void"
          onChange={(event) => setSettings({ routeInsideVoid: event.target.checked })} />
        <span>Keep every service inside the ceiling void <span className="text-slate-500">(above the ceiling and the space kept over it, under the slab or roof)</span></span>
      </label>
      <label className="flex items-start gap-2 text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={settings.seatUnitsFirst} disabled={!settings.routeInsideVoid} data-testid="auto-route-seat-first"
          onChange={(event) => setSettings({ seatUnitsFirst: event.target.checked })} />
        <span>Seat units in the ceiling first{toSeat ? <span className="text-amber-800"> ({toSeat} off it)</span> : null}</span>
      </label>
      <UnitFitList compact readOnly={disabled} />
    </fieldset>
  );
}
