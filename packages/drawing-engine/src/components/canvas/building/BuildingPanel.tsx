'use client';

/**
 * "Roof, slab & ceiling" in the Building toolbox: give the building its top in one click (a scenario made from the
 * walls), then set it as it is built — the slab or roof and the ceiling under it — with a live section picture of the
 * void the services will run in, and the list of parts. Every change is one undo; walls follow the slab's soffit or
 * the roof's wall plate, rooms their ceiling.
 */
import { Box, Layers3, RotateCw, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

import {
  BUILDING_DEFAULTS,
  BUILDING_SCENARIOS,
  CEILING_SYSTEMS,
  ROOF_COVERINGS,
  ROOF_FORM_LABELS,
  buildingScenario,
  ceilingSystem,
  defaultRoof,
  roofCovering,
  type BuildingScenario,
} from '../../../building/buildingCatalog';
import { applyScenarioCommand, isGeneratedPart, renamedPart, topOfWalls, updatePartCommand } from '../../../building/buildingCommands';
import { resolveBuilding, voidGrid } from '../../../building/buildingModel';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, CeilingPart, CeilingSystem, RoofCovering, RoofForm, RoofPart, SlabPart } from '../../../types';
import { buildingCeiling } from '../hvac/buildingSection';

import { BuildingSectionDiagram, type SectionPicture } from './BuildingSectionDiagram';

function NumberField({ label, value, onCommit, step = 10, min, max, suffix = 'mm', disabled = false }: {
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

function Segmented<T extends string | number>({ label, value, options, onChange }: {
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
            <span className="truncate">{option.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function FormIcon({ form }: { form: RoofForm }) {
  const path = form === 'flat' ? 'M2 9 H22' : form === 'mono' ? 'M2 5 L22 11' : form === 'gable' ? 'M2 12 L12 3 L22 12' : 'M2 12 L7 4 H17 L22 12';
  return <svg width="24" height="14" viewBox="0 0 24 14" aria-hidden="true"><path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
}

function CeilingIcon({ system }: { system: CeilingSystem }) {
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

function scenarioPicture(scenario: BuildingScenario, wallTop: number, ceilingMm: number): SectionPicture {
  const roof = scenario.roof ? defaultRoof(scenario.roof.covering, scenario.roof.form) : null;
  const slabTop = wallTop + BUILDING_DEFAULTS.slabThicknessMm;
  return {
    wallTopMm: wallTop,
    slab: scenario.cover === 'slab' || scenario.cover === 'slab-and-roof' ? { soffitMm: wallTop, topMm: slabTop, beamMm: 0 } : null,
    roof: roof ? { form: roof.form, pitchDeg: roof.pitchDeg, wallPlateMm: scenario.cover === 'slab-and-roof' ? slabTop : wallTop, covering: roof.covering, overhangMm: roof.overhangMm, depthMm: roof.depthMm } : null,
    ceiling: scenario.cover === 'none' ? null : { system: scenario.ceiling, levelMm: ceilingMm },
  };
}

const kindIcon = (part: BuildingPart) => (part.kind === 'roof' ? <FormIcon form={part.form} /> : part.kind === 'ceiling' ? <CeilingIcon system={part.system} /> : <Box size={14} />);

function partSummary(part: BuildingPart): string {
  if (part.kind === 'slab') return `top ${Math.round(part.topMm)} · ${Math.round(part.thicknessMm)} thick${part.beams ? ' · beams' : ''}`;
  if (part.kind === 'roof') return `${ROOF_FORM_LABELS[part.form]}${part.form === 'flat' ? '' : ` ${part.pitchDeg}°`} · plate ${Math.round(part.wallPlateMm)}`;
  return `${ceilingSystem(part.system).short} at ${Math.round(part.levelMm)}`;
}

const sourceLabel = (part: BuildingPart) => (part.source.kind === 'building' ? 'from the walls' : part.source.kind === 'drawn' ? 'drawn' : part.source.rooms === 'all' ? 'every room' : `${part.source.rooms.length} room${part.source.rooms.length === 1 ? '' : 's'}`);

export function BuildingPanel({ readOnly = false }: { readOnly?: boolean }) {
  const parts = useSmartDrawingStore((state) => state.buildingParts);
  const settings = useSmartDrawingStore((state) => state.buildingSettings);
  const walls = useSmartDrawingStore((state) => state.walls);
  const rooms = useSmartDrawingStore((state) => state.rooms);
  const hvacElements = useSmartDrawingStore((state) => state.hvacElements);
  const selectedIds = useSmartDrawingStore((state) => state.selectedElementIds);
  const commit = useSmartDrawingStore((state) => state.commitBuildingCommand);
  const setSettings = useSmartDrawingStore((state) => state.setBuildingSettings);
  const setSelectedIds = useSmartDrawingStore((state) => state.setSelectedIds);
  const setStatus = useSmartDrawingStore((state) => state.setProcessingStatus);
  const [hovered, setHovered] = useState<BuildingScenario | null>(null);

  // The levels a scenario starts from: the walls' own top (they reach it already), and the ceiling the units imply.
  const wallTop = useMemo(() => {
    const top = topOfWalls(walls);
    return top !== null && top >= 2400 && top <= 8000 ? top : BUILDING_DEFAULTS.wallTopMm;
  }, [walls]);
  const ceilingMm = useMemo(() => {
    const found = buildingCeiling(hvacElements, []);
    return found.derivation.startsWith('default') ? Math.min(BUILDING_DEFAULTS.ceilingMm, wallTop - 300) : Math.min(found.ceilingMm, wallTop - 150);
  }, [hvacElements, wallTop]);

  const selectedPart = parts.find((part) => selectedIds.includes(part.id)) ?? null;
  const cover = (selectedPart && selectedPart.kind !== 'ceiling' ? selectedPart : null)
    ?? parts.find((part): part is RoofPart => part.kind === 'roof' && isGeneratedPart(part))
    ?? parts.find((part): part is SlabPart => part.kind === 'slab' && isGeneratedPart(part))
    ?? parts.find((part): part is SlabPart | RoofPart => part.kind !== 'ceiling') ?? null;
  const slabUnder = parts.find((part): part is SlabPart => part.kind === 'slab' && part.id !== cover?.id) ?? null;
  const ceiling = (selectedPart && selectedPart.kind === 'ceiling' ? selectedPart : null)
    ?? parts.find((part): part is CeilingPart => part.kind === 'ceiling' && isGeneratedPart(part))
    ?? parts.find((part): part is CeilingPart => part.kind === 'ceiling') ?? null;

  const resolved = useMemo(() => resolveBuilding(parts, walls, rooms), [parts, walls, rooms]);
  const voids = useMemo(() => voidGrid(resolved, 400, 6000), [resolved]);
  // How much of the ceilings' area has a void too thin to use (a pitched roof always thins out at the eaves, so it is
  // the share that matters, not the least).
  const voidShares = useMemo(() => {
    if (!voids) return null;
    let cells = 0;
    let thin = 0;
    let none = 0;
    for (const depth of voids.depths) {
      if (!Number.isFinite(depth)) continue;
      cells += 1;
      if (depth < 150) thin += 1;
      if (depth < 0) none += 1;
    }
    return cells ? { thin: thin / cells, none: none / cells, median: [...voids.depths].filter(Number.isFinite).sort((a, b) => a - b)[Math.floor(cells / 2)]! } : null;
  }, [voids]);

  const picture: SectionPicture | null = useMemo(() => {
    if (!parts.length) return null;
    const slab = cover?.kind === 'slab' ? cover : slabUnder;
    const roof = cover?.kind === 'roof' ? cover : null;
    return {
      wallTopMm: slab ? slab.topMm - slab.thicknessMm : roof ? roof.wallPlateMm : wallTop,
      slab: slab ? { soffitMm: slab.topMm - slab.thicknessMm, topMm: slab.topMm, beamMm: slab.beams?.downstandMm ?? 0 } : null,
      roof: roof ? { form: roof.form, pitchDeg: roof.pitchDeg, wallPlateMm: roof.wallPlateMm, covering: roof.covering, overhangMm: roof.overhangMm, depthMm: roof.depthMm } : null,
      ceiling: ceiling ? { system: ceiling.system, levelMm: ceiling.levelMm } : null,
    };
  }, [parts.length, cover, slabUnder, ceiling, wallTop]);

  const apply = (scenario: BuildingScenario) => {
    if (readOnly) return;
    if (!walls.length && scenario.cover !== 'none') {
      setStatus('Draw the walls first: the slab, roof and ceilings are made from them.', false);
      return;
    }
    const command = applyScenarioCommand(scenario.id, parts, walls, rooms, { wallTopMm: wallTop, ceilingMm });
    commit(`Building: ${scenario.title}`, command);
    setSettings({ scenarioId: scenario.id });
    setStatus(scenario.cover === 'none'
      ? 'Custom: draw slabs, roofs and ceiling zones with the tools below.'
      : `${scenario.title} made from the walls (Ctrl+Z undoes it).`, false);
  };

  const update = (part: BuildingPart, updates: Partial<BuildingPart>, label: string) => {
    if (readOnly) return;
    const next = { ...part, ...updates } as BuildingPart;
    const named = 'covering' in updates || 'system' in updates ? { ...updates, name: renamedPart(next) } : updates;
    commit(label, updatePartCommand(part.id, named, parts, walls, rooms));
  };

  const shown = hovered ? scenarioPicture(hovered, wallTop, ceilingMm) : picture;
  const covering = cover?.kind === 'roof' ? roofCovering(cover.covering) : null;

  return (
    <div className="rounded-xl border border-amber-200/80 bg-white/80 p-2.5" data-testid="building-panel">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Roof, slab &amp; ceiling</p>
        {voids ? <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-sky-800" title="The usable void over the ceilings: from the ceiling's top to the slab, beams or roof">
          Void {Math.round(voids.min)}{Math.round(voids.max) !== Math.round(voids.min) ? `–${Math.round(voids.max)}` : ''} mm
        </span> : null}
      </div>
      <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-gradient-to-b from-sky-50/60 to-white">
        {shown ? <BuildingSectionDiagram picture={shown} /> : (
          <div className="flex h-[150px] flex-col items-center justify-center gap-1 px-4 text-center text-[11px] text-slate-500">
            <Layers3 size={18} className="text-slate-400" />
            Pick how the building is covered: its slab or roof and the ceiling under it. Services then run in the void between them.
          </div>
        )}
      </div>

      {voids && voidShares && (voidShares.none > 0.1 || voidShares.thin > 0.25) ? (
        <div className={`mt-2 rounded-lg border px-2 py-1.5 text-[10.5px] leading-snug ${voidShares.none > 0.1 ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`} data-testid="building-void-warning">
          {voidShares.none > 0.1
            ? <>The ceiling sits above the {cover?.kind === 'slab' && cover.beams ? 'beams' : 'structure'} over {Math.round(voidShares.none * 100)}% of its area: nothing fits there. Lower the ceiling{cover?.kind === 'slab' && cover.beams ? ', make the beams shallower' : ''} or raise the {cover?.kind === 'roof' ? 'wall plate' : 'slab'}.</>
            : <>Under 150 mm of void over {Math.round(voidShares.thin * 100)}% of the ceilings (typical {Math.round(voidShares.median)} mm): ducted units and ducts need about 300–450 mm. Lower the ceiling or raise the {cover?.kind === 'roof' ? 'wall plate' : 'slab'}.</>}
        </div>
      ) : null}

      <p className="mt-2.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">Scenarios</p>
      <div className="mt-1 grid grid-cols-2 gap-1.5" onPointerLeave={() => setHovered(null)}>
        {BUILDING_SCENARIOS.map((scenario) => {
          const active = settings.scenarioId === scenario.id;
          return (
            <button key={scenario.id} type="button" disabled={readOnly} data-scenario={scenario.id}
              onClick={() => apply(scenario)} onPointerEnter={() => setHovered(scenario)} onFocus={() => setHovered(scenario)} onBlur={() => setHovered(null)}
              title={scenario.hint}
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg border px-1 pb-1 pt-0.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:opacity-50 ${active ? 'border-sky-500 bg-sky-50' : 'border-slate-200 bg-white hover:border-amber-300 hover:bg-amber-50/60'}`}>
              <BuildingSectionDiagram picture={scenarioPicture(scenario, 3000, 2700)} compact labels={false} />
              <span className="w-full truncate text-[10.5px] font-medium leading-tight text-slate-700">{scenario.short}</span>
            </button>
          );
        })}
      </div>

      {cover ? (
        <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-white p-2" data-testid="building-cover-settings">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-slate-700">{cover.kind === 'slab' ? 'Concrete slab' : 'Roof'}</p>
            <span className="text-[10px] text-slate-400">{cover.name} · {sourceLabel(cover)}</span>
          </div>
          {cover.kind === 'slab' ? (
            <>
              <NumberField label="Soffit (underside)" value={cover.topMm - cover.thicknessMm} min={1800} max={20000}
                onCommit={(soffit) => update(cover, { topMm: soffit + cover.thicknessMm }, 'Slab soffit')} />
              <NumberField label="Thickness" value={cover.thicknessMm} min={75} max={600} step={5}
                onCommit={(thicknessMm) => update(cover, { thicknessMm, topMm: cover.topMm - cover.thicknessMm + thicknessMm }, 'Slab thickness')} />
              <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span>Beams along the walls</span>
                <input type="checkbox" checked={Boolean(cover.beams)} aria-label="Beams along the walls"
                  onChange={(event) => update(cover, { beams: event.target.checked ? { ...BUILDING_DEFAULTS.beam } : null }, event.target.checked ? 'Slab beams' : 'No slab beams')} />
              </label>
              {cover.beams ? <NumberField label="Beam depth below the soffit" value={cover.beams.downstandMm} min={50} max={1500}
                onCommit={(downstandMm) => update(cover, { beams: { ...cover.beams!, downstandMm } }, 'Beam depth')} /> : null}
              <NumberField label="Edge projection" value={cover.edgeMm} min={0} max={3000} step={50}
                onCommit={(edgeMm) => update(cover, { edgeMm }, 'Slab edge')} />
            </>
          ) : (
            <>
              <div className="space-y-1">
                <span className="text-[11px] text-slate-600">Covering</span>
                <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Roof covering">
                  {ROOF_COVERINGS.map((option) => (
                    <button key={option.id} type="button" role="radio" aria-checked={cover.covering === option.id} title={option.label}
                      onClick={() => update(cover, { covering: option.id as RoofCovering, pitchDeg: cover.form === 'flat' ? 0 : option.defaultPitchDeg, depthMm: option.depthMm, structure: option.structure, overhangMm: option.overhangMm }, 'Roof covering')}
                      className={`flex flex-col items-center gap-0.5 rounded-md border p-1 text-[9.5px] leading-tight ${cover.covering === option.id ? 'border-sky-600 ring-1 ring-sky-600' : 'border-slate-200 hover:border-slate-300'}`}>
                      <span className="h-3.5 w-full rounded-sm" style={{ background: `repeating-linear-gradient(90deg, ${option.color} 0 6px, ${option.edgeColor} 6px 7px)` }} />
                      <span className="w-full truncate text-center text-slate-600">{option.short.replace(' sheet', '')}</span>
                    </button>
                  ))}
                </div>
              </div>
              <Segmented label="Form" value={cover.form}
                options={(['hip', 'gable', 'mono', 'flat'] as RoofForm[]).map((form) => ({ value: form, label: form === 'mono' ? 'Lean-to' : ROOF_FORM_LABELS[form], icon: <FormIcon form={form} /> }))}
                onChange={(form) => update(cover, { form, pitchDeg: form === 'flat' ? 0 : cover.pitchDeg || roofCovering(cover.covering).defaultPitchDeg }, 'Roof form')} />
              {cover.form !== 'flat' ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-600">
                    <span>Pitch</span>
                    <span className={`tabular-nums ${covering && cover.pitchDeg < covering.minPitchDeg ? 'font-semibold text-amber-700' : 'text-slate-700'}`}>{cover.pitchDeg}°</span>
                  </div>
                  <PitchSlider value={cover.pitchDeg} minimum={covering?.minPitchDeg ?? 0} onCommit={(pitchDeg) => update(cover, { pitchDeg }, 'Roof pitch')} />
                  {covering && cover.pitchDeg < covering.minPitchDeg ? (
                    <p className="text-[10.5px] leading-snug text-amber-800">{covering.short} is usually laid at {covering.minPitchDeg}° or more: check the maker allows {cover.pitchDeg}°.</p>
                  ) : null}
                </div>
              ) : null}
              {cover.form === 'gable' || cover.form === 'mono' ? (
                <button type="button" onClick={() => update(cover, { directionDeg: (cover.directionDeg + 90) % 360 }, cover.form === 'gable' ? 'Turn the ridge' : 'Turn the slope')}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white py-1 text-[11px] text-slate-700 hover:bg-slate-50">
                  <RotateCw size={12} /> {cover.form === 'gable' ? 'Turn the ridge 90°' : 'Turn the slope 90°'}
                </button>
              ) : null}
              <NumberField label="Wall plate" value={cover.wallPlateMm} min={1800} max={20000}
                onCommit={(wallPlateMm) => update(cover, { wallPlateMm }, 'Wall plate')} />
              <NumberField label="Overhang" value={cover.overhangMm} min={0} max={3000} step={50}
                onCommit={(overhangMm) => update(cover, { overhangMm }, 'Roof overhang')} />
            </>
          )}
        </div>
      ) : null}

      {ceiling ? (
        <div className="mt-2 space-y-2 rounded-lg border border-slate-200 bg-white p-2" data-testid="building-ceiling-settings">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-slate-700">Ceiling</p>
            <span className="text-[10px] text-slate-400">{sourceLabel(ceiling)}</span>
          </div>
          <Segmented label="System" value={ceiling.system}
            options={CEILING_SYSTEMS.map((system) => ({ value: system.id, label: system.id === 'tile-600' ? '2 ft' : system.id === 'tile-600x1200' ? '2×4 ft' : system.id === 'strip' ? 'Strips' : system.id === 'board' ? 'Board' : 'None', title: system.label, icon: <CeilingIcon system={system.id} /> }))}
            onChange={(system) => update(ceiling, { system }, 'Ceiling system')} />
          <NumberField label="Ceiling level" value={ceiling.levelMm} min={1800} max={20000}
            onCommit={(levelMm) => update(ceiling, { levelMm }, 'Ceiling level')} />
          {ceilingSystem(ceiling.system).needsAccessPanels ? (
            <>
              <Segmented label="Access panel under each ducted unit" value={ceiling.access.unitPanel}
                options={[{ value: 450 as const, label: '450', title: '450 × 450 (makers\' minimum at the control box)' }, { value: 600 as const, label: '600', title: '600 × 600 at the control box' }, { value: 'unit' as const, label: 'Unit size', title: 'An opening the size of the unit' }]}
                onChange={(unitPanel) => update(ceiling, { access: { ...ceiling.access, unitPanel } }, 'Access panels')} />
              <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span>Access panels under branch kits</span>
                <input type="checkbox" checked={ceiling.access.branchKits} aria-label="Access panels under branch kits"
                  onChange={(event) => update(ceiling, { access: { ...ceiling.access, branchKits: event.target.checked } }, 'Branch kit access')} />
              </label>
            </>
          ) : null}
        </div>
      ) : null}

      {parts.length ? (
        <div className="mt-2.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">Parts</p>
          <ul className="mt-1 space-y-1" data-testid="building-parts">
            {parts.map((part) => {
              const selected = selectedIds.includes(part.id);
              const area = part.kind === 'slab' ? resolved.slabs.find((slab) => slab.part.id === part.id)?.areaM2
                : part.kind === 'roof' ? resolved.roofs.find((roof) => roof.part.id === part.id)?.geometry.slopeAreaM2
                  : resolved.ceilings.find((entry) => entry.part.id === part.id)?.areaM2;
              return (
                <li key={part.id}>
                  <div className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${selected ? 'border-sky-500 bg-sky-50' : 'border-slate-200 bg-white'}`}>
                    <button type="button" onClick={() => setSelectedIds(selected ? [] : [part.id])} className="flex min-w-0 flex-1 items-center gap-2 text-left" data-building-part={part.id}>
                      <span className="shrink-0 text-slate-500">{kindIcon(part)}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-[11px] font-medium text-slate-800">{part.name}</span>
                        <span className="block truncate text-[10px] text-slate-500">{partSummary(part)} · {sourceLabel(part)}{area ? ` · ${area.toFixed(1)} m²` : ''}</span>
                      </span>
                    </button>
                    {!readOnly ? (
                      <button type="button" aria-label={`Delete ${part.name}`} title="Delete (Ctrl+Z brings it back)"
                        onClick={() => commit(`Delete ${part.name}`, { removeIds: [part.id] })}
                        className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={13} /></button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {resolved.roofs.some((roof) => roof.geometry.notes.length) ? (
            <p className="mt-1 text-[10.5px] leading-snug text-amber-800">{resolved.roofs.flatMap((roof) => roof.geometry.notes)[0]}</p>
          ) : null}
        </div>
      ) : null}
      {settings.scenarioId ? <p className="mt-2 text-[10px] text-slate-400">Last applied: {buildingScenario(settings.scenarioId).title}.</p> : null}
    </div>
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
      {minimum > 0 ? <span className="pointer-events-none absolute top-0 h-2 w-0.5 rounded bg-amber-500" style={{ left: `calc(${((minimum - 1) / 59) * 100}% )` }} title={`Usual minimum ${minimum}°`} /> : null}
    </div>
  );
}
