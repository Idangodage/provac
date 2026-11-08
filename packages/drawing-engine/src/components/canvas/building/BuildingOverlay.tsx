'use client';

/**
 * The building's top on the plan (buildingPlanMarkup.ts): roofs and slabs as overhead lines, the reflected ceiling
 * plan, and the void map with a probe that reads the void under the pointer. Drawn under the services (z 5; the void
 * map z 3), in the plan sheet, so it tilts and pans with the drawing.
 *
 * Picking a part on the plan never takes a click meant for a wall or a room: a roof is picked by its ridges, hips,
 * valleys or pitch labels, a slab or a ceiling by its tag. The Building panel's list picks any part.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { drainControlSide } from '../../../building/buildingHvac';
import { envelopeAt, resolveBuilding, voidGrid, type ResolvedBuilding } from '../../../building/buildingModel';
import { labelPoint } from '../../../building/buildingOutline';
import { interiorPoint } from '../../../building/polygon2d';
import type { BuildingPart, HvacElement, Point2D, Room, Wall } from '../../../types';
import {
  affineMatrixToSvg,
  canvasTransformToSvgMatrix,
  fabricViewportToWorldSvgMatrix,
  getCanvasTransform,
  type FabricViewportMatrix,
} from '../coordinateTransform';
import { MM_TO_PX } from '../scale';

import { ceilingPlanMarkup, roofPlanMarkup, slabPlanMarkup, voidColor, voidMapMarkup } from './buildingPlanMarkup';

export interface BuildingOverlayHandle {
  syncViewTransform: (vpt: readonly number[]) => void;
}

export interface BuildingOverlayProps {
  width: number;
  height: number;
  viewportZoom: number;
  panOffset: Point2D;
  walls: Wall[];
  rooms: Room[];
  parts: BuildingPart[];
  hvacElements: HvacElement[];
  selectedIds: string[];
  showRoof: boolean;
  showCeiling: boolean;
  showVoidMap: boolean;
  showTags: boolean;
  /** Picking parts (the select tool, in plan). */
  interactive: boolean;
  onSelect: (ids: string[]) => void;
}

interface Pick {
  id: string;
  /** Lines to pick it by (mm). */
  lines: Array<[Point2D, Point2D]>;
  /** A tag to pick it by. */
  tag: { at: Point2D; text: string } | null;
}

function picks(building: ResolvedBuilding, options: { roof: boolean; ceiling: boolean }): Pick[] {
  const out: Pick[] = [];
  if (options.roof) {
    for (const roof of building.roofs) {
      out.push({
        id: roof.part.id,
        lines: roof.geometry.lines.filter((line) => line.kind === 'ridge' || line.kind === 'hip' || line.kind === 'valley').map((line) => [line.a, line.b]),
        tag: roof.geometry.lines.some((line) => line.kind === 'ridge' || line.kind === 'hip') ? null : (() => {
          const at = labelPoint(roof.geometry.eaveOutlines);
          return at ? { at, text: roof.part.name } : null;
        })(),
      });
    }
    for (const slab of building.slabs) {
      const at = labelPoint(slab.polygons);
      if (at) out.push({ id: slab.part.id, lines: [], tag: { at, text: 'Slab' } });
    }
  }
  if (options.ceiling) {
    for (const ceiling of building.ceilings) {
      if (ceiling.part.system === 'open') continue;
      const zone = ceiling.zones[0];
      if (zone) out.push({ id: ceiling.part.id, lines: [], tag: { at: interiorPoint(zone), text: 'CL' } });
    }
  }
  return out;
}

export const BuildingOverlay = forwardRef<BuildingOverlayHandle, BuildingOverlayProps>(function BuildingOverlay(props, ref) {
  const { width, height, viewportZoom, panOffset, walls, rooms, parts, hvacElements, selectedIds, showRoof, showCeiling, showVoidMap, showTags, interactive, onSelect } = props;
  const groupRef = useRef<SVGGElement | null>(null);
  const mapGroupRef = useRef<SVGGElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const liveViewportRef = useRef<FabricViewportMatrix | null>(null);
  const [probe, setProbe] = useState<{ x: number; y: number; text: string; color: string } | null>(null);

  const view = getCanvasTransform(viewportZoom, panOffset);
  const k = MM_TO_PX * view.zoom;
  const building = useMemo(() => resolveBuilding(parts, walls, rooms), [parts, walls, rooms]);
  const grid = useMemo(() => (showVoidMap ? voidGrid(building, 250, 30_000) : null), [building, showVoidMap]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);

  useImperativeHandle(ref, () => ({
    syncViewTransform: (vpt) => {
      if (vpt.length < 6) return;
      const live = [0, 1, 2, 3, 4, 5].map((index) => Number(vpt[index])) as unknown as FabricViewportMatrix;
      if (!live.every(Number.isFinite)) return;
      liveViewportRef.current = live;
      const value = affineMatrixToSvg(fabricViewportToWorldSvgMatrix(live));
      for (const target of [groupRef.current, mapGroupRef.current]) {
        if (target && target.getAttribute('transform') !== value) target.setAttribute('transform', value);
      }
    },
  }), []);

  // Markup per zoom band (text and arrows keep their screen size; recomputed as the zoom settles).
  const kBand = Math.round(Math.log(Math.max(k, 1e-6)) * 8) / 8;
  const markup = useMemo(() => {
    if (building.empty) return '';
    const kk = Math.exp(kBand);
    let out = '';
    if (showCeiling) {
      for (const ceiling of building.ceilings) out += ceilingPlanMarkup(ceiling, { k: kk, selected: selected.has(ceiling.part.id) }, { hvacElements, controlSide: drainControlSide, tags: showTags && kk >= 0.03 });
    }
    if (showRoof) {
      for (const slab of building.slabs) out += slabPlanMarkup(slab, { k: kk, selected: selected.has(slab.part.id) });
      for (const roof of building.roofs) out += roofPlanMarkup(roof, { k: kk, selected: selected.has(roof.part.id) });
    }
    return out;
  }, [building, hvacElements, selected, showCeiling, showRoof, showTags, kBand]);
  const mapMarkup = useMemo(() => (grid ? voidMapMarkup(grid) : ''), [grid]);
  const pickList = useMemo(() => (interactive ? picks(building, { roof: showRoof, ceiling: showCeiling }) : []), [building, interactive, showRoof, showCeiling]);

  // The void probe: what is above and below the pointer, while the void map is shown.
  const toWorld = useCallback((clientX: number, clientY: number): Point2D | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const live = liveViewportRef.current;
    const matrix = live ? fabricViewportToWorldSvgMatrix(live) : [k, 0, 0, k, view.panPx.x, view.panPx.y] as const;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const det = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    if (Math.abs(det) < 1e-12) return null;
    const x = sx - matrix[4];
    const y = sy - matrix[5];
    return { x: (matrix[3] * x - matrix[2] * y) / det, y: (-matrix[1] * x + matrix[0] * y) / det };
  }, [k, view.panPx.x, view.panPx.y]);
  useEffect(() => {
    if (!showVoidMap || building.empty) {
      setProbe(null);
      return undefined;
    }
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const svg = svgRef.current;
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
          setProbe(null);
          return;
        }
        const world = toWorld(event.clientX, event.clientY);
        if (!world) return;
        const at = envelopeAt(building, world);
        if (at.ceilingTopMm === null && at.structureMm === null) {
          setProbe(null);
          return;
        }
        const depth = at.ceilingTopMm !== null && at.structureMm !== null ? at.structureMm - at.ceilingTopMm : null;
        const parts = [
          depth !== null ? `Void ${Math.round(depth)} mm` : at.ceilingTopMm === null ? 'No ceiling here' : 'Nothing above',
          at.ceilingFaceMm !== null ? `ceiling ${Math.round(at.ceilingFaceMm)}` : null,
          at.structureMm !== null ? `${at.structureKind === 'slab' ? 'soffit' : 'roof'} ${Math.round(at.structureMm)}` : null,
        ].filter(Boolean);
        setProbe({ x: event.clientX - rect.left + 14, y: event.clientY - rect.top + 14, text: parts.join(' · '), color: depth !== null ? voidColor(depth) : '#64748b' });
      });
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
    };
  }, [building, showVoidMap, toWorld]);

  const onPick = (event: ReactPointerEvent<SVGElement>, id: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
    onSelect(toggle ? (selected.has(id) ? selectedIds.filter((entry) => entry !== id) : [...selectedIds, id]) : [id]);
  };

  if (building.empty) return null;
  const matrix = liveViewportRef.current ? affineMatrixToSvg(fabricViewportToWorldSvgMatrix(liveViewportRef.current)) : canvasTransformToSvgMatrix(view);
  const hitWidth = 10;

  return (
    <>
      {mapMarkup ? (
        <div className="absolute left-0 top-0 z-[3]" style={{ width, height, pointerEvents: 'none' }} data-testid="building-void-map">
          <svg width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }}>
            <g ref={mapGroupRef} transform={matrix} opacity={0.32} dangerouslySetInnerHTML={{ __html: mapMarkup }} />
          </svg>
        </div>
      ) : null}
      <div className="absolute left-0 top-0 z-[5]" style={{ width, height, pointerEvents: 'none' }} data-testid="building-overlay">
        <svg ref={svgRef} width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }}>
          <g ref={groupRef} transform={matrix}>
            <g dangerouslySetInnerHTML={{ __html: markup }} />
            {pickList.map((pick) => (
              <g key={pick.id} data-building-pick={pick.id}>
                {pick.lines.length ? (
                  <path d={pick.lines.map(([a, b]) => `M${a.x} ${a.y} L${b.x} ${b.y}`).join(' ')} fill="none" stroke="transparent" strokeWidth={hitWidth}
                    vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'stroke', cursor: 'pointer' }} onPointerDown={(event) => onPick(event, pick.id)} />
                ) : null}
                {pick.tag ? (
                  <circle cx={pick.tag.at.x} cy={pick.tag.at.y} r={14 / Math.max(k, 1e-9)} fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
                    onPointerDown={(event) => onPick(event, pick.id)}>
                    <title>{pick.tag.text}</title>
                  </circle>
                ) : null}
              </g>
            ))}
          </g>
        </svg>
      </div>
      {probe ? (
        // Above the services' lines (z 31: under the menus).
        <div className="pointer-events-none absolute left-0 top-0 z-[31]" style={{ width, height }}>
          <div className="absolute whitespace-nowrap rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-[11px] font-medium text-slate-700 shadow"
            style={{ left: probe.x, top: probe.y }} data-testid="building-void-probe">
            <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: probe.color }} aria-hidden="true" />
            {probe.text}
          </div>
        </div>
      ) : null}
    </>
  );
});
