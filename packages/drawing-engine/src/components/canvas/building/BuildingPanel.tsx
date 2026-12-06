'use client';

/**
 * "Roof, slab & ceiling" in the Building toolbox: give the building its top in one click (a scenario made from the
 * walls), draw slabs, roofs and ceiling zones by hand for the other scenarios (an L as two gables, a lean-to, part
 * slab part roof, a lower corridor ceiling), then set each part as it is built, with a live section picture of the
 * void the services will run in, and the list of parts. Every change is one undo; walls follow the slab's soffit or
 * the roof's wall plate, rooms their ceiling.
 */
import { Box, Layers3, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  BUILDING_DEFAULTS,
  BUILDING_SCENARIOS,
  ROOF_FORM_LABELS,
  buildingScenario,
  ceilingSystem,
  defaultRoof,
  type BuildingScenario,
} from '../../../building/buildingCatalog';
import { applyScenarioCommand, isGeneratedPart, topOfWalls } from '../../../building/buildingCommands';
import { resolveBuilding, voidGrid } from '../../../building/buildingModel';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, BuildingPartKind, CeilingPart, RoofPart, SlabPart } from '../../../types';
import { buildingCeiling } from '../hvac/buildingSection';

import { BuildingPartEditor, CeilingIcon, FormIcon, sourceLabel } from './BuildingPartEditor';
import { BuildingSectionDiagram, type SectionPicture } from './BuildingSectionDiagram';
import { CeilingLevelField } from './CeilingLevelField';
import { RoofLookChoice } from './RoofLookButton';
import { UnitFitList } from './UnitFitList';
import { useBuildingDrawStore } from './buildingDrawStore';
import { ceilingDrag } from './ceilingDragBus';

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
  if (part.kind === 'slab') return `soffit ${Math.round(part.topMm - part.thicknessMm)} · ${Math.round(part.thicknessMm)} thick${part.beams ? ' · beams' : ''}`;
  if (part.kind === 'roof') return `${ROOF_FORM_LABELS[part.form]}${part.form === 'flat' ? '' : ` ${part.pitchDeg}°`} · plate ${Math.round(part.wallPlateMm)}`;
  return `${ceilingSystem(part.system).short} at ${Math.round(part.levelMm)}`;
}

const DRAW_TOOLS: Array<{ kind: BuildingPartKind; label: string; hint: string }> = [
  { kind: 'slab', label: 'Slab', hint: 'Draw a concrete slab: two corners, or its corners' },
  { kind: 'roof', label: 'Roof', hint: 'Draw a roof part over the walls it sits on (its lines show as you draw)' },
  { kind: 'ceiling', label: 'Ceiling zone', hint: 'Give rooms or a zone their own ceiling (a lower corridor, a bulkhead)' },
];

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
  const drawing = useBuildingDrawStore((state) => state.kind);
  const startDrawing = useBuildingDrawStore((state) => state.start);
  const cancelDrawing = useBuildingDrawStore((state) => state.cancel);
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
    const depths = [...voids.depths].filter(Number.isFinite).sort((a, b) => a - b);
    if (!depths.length) return null;
    return { thin: depths.filter((depth) => depth < 150).length / depths.length, none: depths.filter((depth) => depth < 0).length / depths.length, median: depths[Math.floor(depths.length / 2)]! };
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
      ? 'Custom: draw slabs, roofs and ceiling zones with Draw by hand.'
      : `${scenario.title} made from the walls (Ctrl+Z undoes it).`, false);
  };

  const shown = hovered ? scenarioPicture(hovered, wallTop, ceilingMm) : picture;

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" data-testid="building-panel">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Roof, slab &amp; ceiling</p>
        {voids ? <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-teal-800 ring-1 ring-inset ring-teal-200/70" title="The usable void over the ceilings: from the ceiling's top to the slab, beams or roof">
          Void {Math.round(voids.min)}{Math.round(voids.max) !== Math.round(voids.min) ? `–${Math.round(voids.max)}` : ''} mm
        </span> : null}
      </div>
      <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-gradient-to-b from-slate-50 to-white">
        {shown ? <BuildingSectionDiagram picture={shown}
          onCeilingDrag={!readOnly && !hovered && ceiling && ceiling.system !== 'open'
            ? (phase, levelMm, client) => ceilingDrag({ phase, partId: ceiling.id, levelMm, ...(client ? { client } : {}), ...(phase === 'begin' ? { source: 'drag' as const } : {}) })
            : undefined}
          ceilingEditor={!readOnly && !hovered && ceiling && ceiling.system !== 'open'
            ? (close) => <CeilingLevelField part={ceiling} compact autoFocus label={null} onDone={close} />
            : undefined} /> : (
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
      {parts.length ? (
        <div className="mt-2 rounded-lg border border-slate-200 bg-white p-1.5">
          <UnitFitList readOnly={readOnly} />
        </div>
      ) : null}
      {cover ? (
        <div className="mt-2" data-testid="building-roof-look">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">Show the {cover.kind === 'roof' ? 'roof' : 'slab'}</p>
          <RoofLookChoice />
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
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg border px-1 pb-1 pt-0.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 disabled:opacity-50 ${active ? 'border-teal-600 bg-teal-50/80 shadow-[0_0_0_1px_rgba(13,148,136,0.25)]' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}>
              <BuildingSectionDiagram picture={scenarioPicture(scenario, 3000, 2700)} compact labels={false} />
              <span className="w-full truncate text-[10.5px] font-medium leading-tight text-slate-700">{scenario.short}</span>
            </button>
          );
        })}
      </div>

      <p className="mt-2.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">Draw by hand</p>
      <div className="mt-1 grid grid-cols-3 gap-1.5" data-testid="building-draw-tools">
        {DRAW_TOOLS.map((tool) => {
          const active = drawing === tool.kind;
          return (
            <button key={tool.kind} type="button" disabled={readOnly} title={tool.hint} aria-pressed={active} data-draw-tool={tool.kind}
              onClick={() => (active ? cancelDrawing() : startDrawing(tool.kind))}
              className={`flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-[10.5px] font-medium transition-colors disabled:opacity-50 ${active ? 'border-teal-700 bg-teal-700 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'}`}>
              {tool.kind === 'slab' ? <Box size={14} /> : tool.kind === 'roof' ? <FormIcon form="gable" /> : <CeilingIcon system="tile-600" />}
              {tool.label}
            </button>
          );
        })}
      </div>

      {cover ? (
        <div className="mt-2.5 rounded-lg border border-slate-200 bg-white p-2" data-testid="building-cover-settings">
          <BuildingPartEditor part={cover} readOnly={readOnly} />
        </div>
      ) : null}
      {ceiling ? (
        <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2" data-testid="building-ceiling-settings">
          <BuildingPartEditor part={ceiling} readOnly={readOnly} />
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
                  <div className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 transition-colors ${selected ? 'border-teal-600 bg-teal-50/80' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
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
