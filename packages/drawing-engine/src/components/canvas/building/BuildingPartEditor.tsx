'use client';

/**
 * A slab's, roof's or ceiling's settings, edited as it is built: the same controls in the Building toolbox and in the
 * Properties panel. Each change is one undo; walls follow a slab's soffit or a roof's wall plate, rooms their ceiling.
 * A part made from the walls or rooms follows them; "Reshape by hand" turns it into a drawn outline with corner grips.
 */
import { PenLine, RotateCw, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import {
  BUILDING_DEFAULTS,
  CEILING_SYSTEMS,
  ROOF_COVERINGS,
  ROOF_FORM_LABELS,
  ceilingSystem,
  roofCovering,
} from '../../../building/buildingCatalog';
import { renamedPart, updatePartCommand } from '../../../building/buildingCommands';
import { resolveBuilding } from '../../../building/buildingModel';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, CeilingSystem, RoofCovering, RoofForm } from '../../../types';

import { ceilingDrag } from './ceilingDragBus';

export function NumberField({ label, value, onCommit, step = 10, min, max, suffix = 'mm', disabled = false }: {
  label: string; value: number; onCommit: (value: number) => void; step?: number; min?: number; max?: number; suffix?: string; disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const parsed = Number.parseFloat(draft);
    setDraft(null);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, parsed));
    if (Math.abs(clamped - value) > 1e-9) onCommit(clamped);
  };
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <input type="number" aria-label={label} step={step} min={min} max={max} disabled={disabled}
          value={draft ?? String(Math.round(value * 100) / 100)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => { if (event.key === 'Enter') { commit(); (event.target as HTMLInputElement).blur(); } if (event.key === 'Escape') setDraft(null); }}
          className="w-[72px] rounded-md border border-slate-200 bg-white px-1.5 py-1 text-right tabular-nums disabled:opacity-50" />
        <span className="w-6 text-[10px] text-slate-400">{suffix}</span>
      </span>
    </label>
  );
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: Array<{ value: T; label: string; title?: string; icon?: ReactNode }>; onChange: (value: T) => void;
}) {
  return (
    <div className="space-y-1">
      <span className="text-[11px] text-slate-600">{label}</span>
      <div className="grid gap-0.5 rounded-md border border-slate-200 bg-white p-0.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button key={String(option.value)} type="button" role="radio" aria-checked={value === option.value} title={option.title ?? option.label}
            onClick={() => onChange(option.value)}
            className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded px-0.5 py-1 text-[10px] leading-tight ${value === option.value ? 'bg-sky-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {option.icon}
            <span className="max-w-full truncate">{option.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function FormIcon({ form }: { form: RoofForm }) {
  const path = form === 'flat' ? 'M2 9 H22' : form === 'mono' ? 'M2 5 L22 11' : form === 'gable' ? 'M2 12 L12 3 L22 12' : 'M2 12 L7 4 H17 L22 12';
  return <svg width="24" height="14" viewBox="0 0 24 14" aria-hidden="true"><path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
}

export function CeilingIcon({ system }: { system: CeilingSystem }) {
  const lines = system === 'tile-600' ? 'M8 1 V13 M16 1 V13 M1 7 H23'
    : system === 'tile-600x1200' ? 'M12 1 V13 M1 7 H23'
      : system === 'strip' ? 'M1 3 H23 M1 5 H23 M1 7 H23 M1 9 H23 M1 11 H23'
        : system === 'board' ? 'M1 7 H23' : '';
  return (
    <svg width="24" height="14" viewBox="0 0 24 14" aria-hidden="true">
      {system === 'open' ? <path d="M2 12 L22 2" stroke="currentColor" strokeWidth="1.4" /> : <rect x="1" y="1" width="22" height="12" fill="none" stroke="currentColor" strokeWidth="1.2" />}
      {lines ? <path d={lines} stroke="currentColor" strokeWidth={system === 'board' ? 0.5 : 0.8} opacity={0.8} /> : null}
    </svg>
  );
}

/** The pitch, dragged then committed on release (one undo), with the covering's usual minimum marked. */
function PitchSlider({ value, minimum, onCommit }: { value: number; minimum: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const end = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <div className="relative">
      <input type="range" min={1} max={60} step={0.5} value={shown} aria-label="Roof pitch"
        onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={end} onKeyUp={end} onBlur={end}
        className="w-full accent-sky-700" />
      {minimum > 0 ? <span className="pointer-events-none absolute top-0 h-2 w-0.5 rounded bg-amber-500" style={{ left: `${((minimum - 1) / 59) * 100}%` }} title={`Usual minimum ${minimum}°`} /> : null}
    </div>
  );
}

const SYSTEM_LABEL: Record<CeilingSystem, string> = { 'tile-600': '2 ft', 'tile-600x1200': '2×4 ft', strip: 'Strips', board: 'Board', open: 'None' };

export function sourceLabel(part: BuildingPart): string {
  if (part.source.kind === 'building') return 'follows the walls';
  if (part.source.kind === 'drawn') return 'drawn';
  return part.source.rooms === 'all' ? 'every room' : `${part.source.rooms.length} room${part.source.rooms.length === 1 ? '' : 's'}`;
}

/** The controls for one part. */
export function BuildingPartEditor({ part, readOnly = false, showHeader = true }: { part: BuildingPart; readOnly?: boolean; showHeader?: boolean }) {
  const parts = useSmartDrawingStore((state) => state.buildingParts);
  const walls = useSmartDrawingStore((state) => state.walls);
  const rooms = useSmartDrawingStore((state) => state.rooms);
  const commit = useSmartDrawingStore((state) => state.commitBuildingCommand);

  const update = (updates: Partial<BuildingPart>, label: string) => {
    if (readOnly) return;
    const next = { ...part, ...updates } as BuildingPart;
    const named = 'covering' in updates || 'system' in updates ? { ...updates, name: renamedPart(next) } : updates;
    commit(label, updatePartCommand(part.id, named, parts, walls, rooms));
  };
  // A part that follows the walls or rooms, turned into a drawn outline its grips can reshape.
  const detach = () => {
    const resolved = resolveBuilding([part], walls, rooms);
    const outline = part.kind === 'slab' ? resolved.slabs[0]?.outline[0]?.[0]
      : part.kind === 'roof' ? resolved.roofs[0]?.geometry.outlines[0]
        : resolved.ceilings[0]?.zones[0]?.[0];
    if (!outline || outline.length < 3) return;
    commit('Reshape by hand', { updates: [{ id: part.id, updates: { source: { kind: 'drawn', points: outline.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })) } } }] });
  };

  const covering = part.kind === 'roof' ? roofCovering(part.covering) : null;
  const title = part.kind === 'slab' ? 'Concrete slab' : part.kind === 'roof' ? 'Roof' : 'Ceiling';
  return (
    <div className="space-y-2" data-testid={`building-part-editor-${part.kind}`}>
      {showHeader ? (
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold text-slate-700">{title}</p>
          <span className="truncate text-[10px] text-slate-400">{part.name} · {sourceLabel(part)}</span>
        </div>
      ) : null}
      {part.kind === 'slab' ? (
        <>
          <NumberField label="Soffit (underside)" value={part.topMm - part.thicknessMm} min={1800} max={20000}
            onCommit={(soffit) => update({ topMm: soffit + part.thicknessMm }, 'Slab soffit')} />
          <NumberField label="Thickness" value={part.thicknessMm} min={75} max={600} step={5}
            onCommit={(thicknessMm) => update({ thicknessMm, topMm: part.topMm - part.thicknessMm + thicknessMm }, 'Slab thickness')} />
          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>Beams along the walls</span>
            <input type="checkbox" checked={Boolean(part.beams)} aria-label="Beams along the walls" disabled={readOnly}
              onChange={(event) => update({ beams: event.target.checked ? { ...BUILDING_DEFAULTS.beam } : null }, event.target.checked ? 'Slab beams' : 'No slab beams')} />
          </label>
          {part.beams ? <NumberField label="Beam depth below the soffit" value={part.beams.downstandMm} min={50} max={1500}
            onCommit={(downstandMm) => update({ beams: { ...part.beams!, downstandMm } }, 'Beam depth')} /> : null}
          <NumberField label="Edge projection" value={part.edgeMm} min={0} max={3000} step={50}
            onCommit={(edgeMm) => update({ edgeMm }, 'Slab edge')} />
        </>
      ) : part.kind === 'roof' ? (
        <>
          <div className="space-y-1">
            <span className="text-[11px] text-slate-600">Covering</span>
            <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Roof covering">
              {ROOF_COVERINGS.map((option) => (
                <button key={option.id} type="button" role="radio" aria-checked={part.covering === option.id} title={option.label}
                  onClick={() => update({ covering: option.id as RoofCovering, pitchDeg: part.form === 'flat' ? 0 : option.defaultPitchDeg, depthMm: option.depthMm, structure: option.structure, overhangMm: option.overhangMm }, 'Roof covering')}
                  className={`flex flex-col items-center gap-0.5 rounded-md border p-1 text-[9.5px] leading-tight ${part.covering === option.id ? 'border-sky-600 ring-1 ring-sky-600' : 'border-slate-200 hover:border-slate-300'}`}>
                  <span className="h-3.5 w-full rounded-sm" style={{ background: `repeating-linear-gradient(90deg, ${option.color} 0 6px, ${option.edgeColor} 6px 7px)` }} />
                  <span className="w-full truncate text-center text-slate-600">{option.short.replace(' sheet', '')}</span>
                </button>
              ))}
            </div>
          </div>
          <Segmented label="Form" value={part.form}
            options={(['hip', 'gable', 'mono', 'flat'] as RoofForm[]).map((form) => ({ value: form, label: form === 'mono' ? 'Lean-to' : ROOF_FORM_LABELS[form], icon: <FormIcon form={form} /> }))}
            onChange={(form) => update({ form, pitchDeg: form === 'flat' ? 0 : part.pitchDeg || roofCovering(part.covering).defaultPitchDeg }, 'Roof form')} />
          {part.form !== 'flat' ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span>Pitch</span>
                <span className={`tabular-nums ${covering && part.pitchDeg < covering.minPitchDeg ? 'font-semibold text-amber-700' : 'text-slate-700'}`}>{part.pitchDeg}°</span>
              </div>
              <PitchSlider value={part.pitchDeg} minimum={covering?.minPitchDeg ?? 0} onCommit={(pitchDeg) => update({ pitchDeg }, 'Roof pitch')} />
              {covering && part.pitchDeg < covering.minPitchDeg ? (
                <p className="text-[10.5px] leading-snug text-amber-800">{covering.short} is usually laid at {covering.minPitchDeg}° or more: check the maker allows {part.pitchDeg}°.</p>
              ) : null}
            </div>
          ) : null}
          {part.form === 'gable' || part.form === 'mono' ? (
            <button type="button" disabled={readOnly} onClick={() => update({ directionDeg: (part.directionDeg + 90) % 360 }, part.form === 'gable' ? 'Turn the ridge' : 'Turn the slope')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white py-1 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <RotateCw size={12} /> {part.form === 'gable' ? 'Turn the ridge 90°' : 'Turn the slope 90°'}
            </button>
          ) : null}
          <NumberField label="Wall plate" value={part.wallPlateMm} min={1800} max={20000}
            onCommit={(wallPlateMm) => update({ wallPlateMm }, 'Wall plate')} />
          <NumberField label="Overhang" value={part.overhangMm} min={0} max={3000} step={50}
            onCommit={(overhangMm) => update({ overhangMm }, 'Roof overhang')} />
        </>
      ) : (
        <>
          <Segmented label="System" value={part.system}
            options={CEILING_SYSTEMS.map((system) => ({ value: system.id, label: SYSTEM_LABEL[system.id], title: system.label, icon: <CeilingIcon system={system.id} /> }))}
            onChange={(system) => update({ system }, 'Ceiling system')} />
          <NumberField label="Ceiling level" value={part.levelMm} min={1800} max={20000}
            onCommit={(levelMm) => {
              if (readOnly) return;
              // What sits on the ceiling goes with it (the canvas moves it with its services, one undo); no canvas: the level alone.
              if (!ceilingDrag({ phase: 'set', partId: part.id, levelMm })) update({ levelMm }, 'Ceiling level');
            }} />
          {ceilingSystem(part.system).moduleMm && part.system !== 'open' ? (
            <Segmented label="Grid" value={part.grid.layout}
              options={[{ value: 'balanced' as const, label: 'Balanced', title: 'Equal cut tiles at opposite walls, at least half a tile' }, { value: 'corner' as const, label: 'From a corner', title: 'Whole tiles from the corner of the zone' }]}
              onChange={(layout) => update({ grid: { ...part.grid, layout } }, 'Ceiling grid')} />
          ) : null}
          {ceilingSystem(part.system).needsAccessPanels ? (
            <>
              <Segmented label="Access panel under each ducted unit" value={part.access.unitPanel}
                options={[{ value: 450 as const, label: '450', title: '450 × 450 (makers\' minimum at the control box)' }, { value: 600 as const, label: '600', title: '600 × 600 at the control box' }, { value: 'unit' as const, label: 'Unit size', title: 'An opening the size of the unit' }]}
                onChange={(unitPanel) => update({ access: { ...part.access, unitPanel } }, 'Access panels')} />
              <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span>Access panels under branch kits</span>
                <input type="checkbox" checked={part.access.branchKits} aria-label="Access panels under branch kits" disabled={readOnly}
                  onChange={(event) => update({ access: { ...part.access, branchKits: event.target.checked } }, 'Branch kit access')} />
              </label>
            </>
          ) : null}
        </>
      )}
      {!readOnly ? (
        <div className="flex items-center gap-1.5 pt-0.5">
          {part.source.kind !== 'drawn' ? (
            <button type="button" onClick={detach} title="Turn its outline into corners you can drag on the plan (it then stops following the walls)"
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white py-1 text-[10.5px] text-slate-600 hover:bg-slate-50">
              <PenLine size={12} /> Reshape by hand
            </button>
          ) : <span className="flex-1 text-[10px] leading-snug text-slate-400">Drag its corners or edges on the plan to reshape it.</span>}
          <button type="button" onClick={() => commit(`Delete ${part.name}`, { removeIds: [part.id] })} title="Delete (Ctrl+Z brings it back)"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-rose-700 hover:bg-rose-50">
            <Trash2 size={12} /> Delete
          </button>
        </div>
      ) : null}
    </div>
  );
}
