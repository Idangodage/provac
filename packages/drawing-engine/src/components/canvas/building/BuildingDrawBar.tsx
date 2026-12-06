'use client';

/**
 * The bar shown while a slab, roof or ceiling zone is drawn by hand, in the plan and in every 3D view (it sits over
 * the canvas, not on the tilting plan sheet): how to draw it (Rectangle, Polygon, Rooms), what to do next, Done and
 * Cancel; and the drawing's keys: Esc takes the corners back (then cancels), Enter finishes, Backspace removes the
 * last corner.
 */
import { useEffect } from 'react';

import { finishBuildingDrawShape, BUILDING_KIND_LABEL } from './buildingDrawActions';
import { useBuildingDrawStore, type BuildingDrawShape } from './buildingDrawStore';

const SHAPE_HINT: Record<BuildingDrawShape, string> = {
  rect: 'Click two opposite corners.',
  polygon: 'Click each corner; click the first again, double-click or press Enter to close.',
  rooms: 'Click the rooms it covers, then Done.',
};

const typing = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function BuildingDrawBar({ threeD }: { threeD: boolean }) {
  const draw = useBuildingDrawStore();
  useEffect(() => {
    if (!draw.kind) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return;
      const state = useBuildingDrawStore.getState();
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (state.points.length) state.setPoints([]);
        else state.cancel();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        finishBuildingDrawShape();
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        state.setPoints(state.points.slice(0, -1));
      }
    };
    // (Capture: before the canvas's own keys, which would delete the selection.)
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draw.kind]);
  if (!draw.kind) return null;
  const canFinish = (draw.shape === 'polygon' && draw.points.length >= 3) || (draw.shape === 'rooms' && draw.roomIds.length > 0);
  return (
    // Top left, clear of the view buttons (top right) and the key (bottom left).
    <div className="pointer-events-auto absolute left-10 top-8 z-[33] flex max-w-[min(580px,calc(100%-280px))] flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-3 py-1.5 text-[11.5px] text-slate-700 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] backdrop-blur-md" data-testid="building-draw-bar">
      <span className="font-semibold text-slate-900">Draw a {BUILDING_KIND_LABEL[draw.kind]}</span>
      <span className="inline-flex rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label="How to draw">
        {(draw.kind === 'ceiling' ? ['rooms', 'rect', 'polygon'] as const : ['rect', 'polygon'] as const).map((shape) => (
          <button key={shape} type="button" role="radio" aria-checked={draw.shape === shape} onClick={() => draw.setShape(shape)}
            className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${draw.shape === shape ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'}`}>
            {shape === 'rect' ? 'Rectangle' : shape === 'polygon' ? 'Polygon' : 'Rooms'}
          </button>
        ))}
      </span>
      <span className="text-slate-500">
        {SHAPE_HINT[draw.shape]} {draw.shape !== 'rooms' ? 'Shift keeps it square.' : ''}
        {threeD && draw.shape !== 'rooms' ? ` Drawn at the level it sits at; right-drag to turn the view.` : ''}
      </span>
      {canFinish ? (
        <button type="button" onClick={() => finishBuildingDrawShape()} className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-teal-800">Done</button>
      ) : null}
      <button type="button" onClick={() => draw.cancel()} className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800">Cancel</button>
    </div>
  );
}
