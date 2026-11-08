'use client';

/**
 * The building's top on the plan (buildingPlanMarkup.ts): roofs and slabs as overhead lines, the reflected ceiling
 * plan, and the void map with a probe that reads the void under the pointer. Drawn under the services (z 5; the void
 * map z 3), in the plan sheet, so it tilts and pans with the drawing.
 *
 * Picking a part on the plan never takes a click meant for a wall or a room: a roof is picked by its ridges, hips,
 * valleys or pitch labels, a slab or a ceiling by its tag. The Building panel's list picks any part.
 *
 * Drawing (buildingDrawStore.ts): a slab, roof or ceiling zone by two corners or by its corners, snapped to the
 * building's corners (Shift keeps a side square), the roof's lines shown as it is drawn; a ceiling by the rooms
 * clicked. A drawn part, selected, has grips: drag a corner, drag an edge's middle to move the edge, double-click an
 * edge's middle to add a corner, right-click a corner to remove it. Each is one undo.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { newPart, partWallLevel, roomCeilingUpdates, wallsToLevel } from '../../../building/buildingCommands';
import { drainControlSide } from '../../../building/buildingHvac';
import { envelopeAt, resolveBuilding, voidGrid, type ResolvedBuilding } from '../../../building/buildingModel';
import { roomPolygon, roomRef } from '../../../building/buildingOutline';
import { buildingSnapPoints, rectangleCorners, snapCorner } from '../../../building/buildingSnap';
import { pointInPolygon } from '../../../building/polygon2d';
import { roofGeometry } from '../../../building/roofGeometry';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, HvacElement, Point2D, Room, Wall } from '../../../types';
import {
  affineMatrixToSvg,
  canvasTransformToSvgMatrix,
  fabricViewportToWorldSvgMatrix,
  getCanvasTransform,
  type FabricViewportMatrix,
} from '../coordinateTransform';
import { MM_TO_PX } from '../scale';

import { useBuildingDrawStore, type BuildingDrawShape } from './buildingDrawStore';
import { ceilingPlanMarkup, polygonsPath, roofPlanMarkup, slabPlanMarkup, tagPoint, voidColor, voidMapMarkup } from './buildingPlanMarkup';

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
  /** Picking parts and their grips (the select tool, in plan). */
  interactive: boolean;
  /** Drawing a part by hand is possible (in plan, not read-only). */
  canDraw: boolean;
  onSelect: (ids: string[]) => void;
}

interface Pick {
  id: string;
  /** Lines to pick it by (mm). */
  lines: Array<[Point2D, Point2D]>;
  /** A tag to pick it by. */
  tag: { at: Point2D; text: string } | null;
}

/**
 * Where each part's tag is drawn and picked by: inside it, clear of the units and terminals (the same point the
 * ceiling's level tag takes), so an invisible pick target never sits on a unit.
 */
function partTagPoints(building: ResolvedBuilding, elements: readonly HvacElement[], k: number): Map<string, Point2D> {
  const out = new Map<string, Point2D>();
  const half = (px: number) => px / Math.max(k, 1e-9);
  for (const roof of building.roofs) {
    const outline = roof.geometry.eaveOutlines[0];
    if (outline) out.set(roof.part.id, tagPoint(outline, elements, half(70)));
  }
  for (const slab of building.slabs) {
    const outline = slab.polygons[0];
    if (outline) out.set(slab.part.id, tagPoint(outline, elements, half(60)));
  }
  for (const ceiling of building.ceilings) {
    const zone = ceiling.zones[0];
    if (zone) out.set(ceiling.part.id, tagPoint(zone, elements, half(60)));
  }
  return out;
}

function picks(building: ResolvedBuilding, options: { roof: boolean; ceiling: boolean; tags: boolean }, tagAt: ReadonlyMap<string, Point2D>): Pick[] {
  const out: Pick[] = [];
  const tag = (id: string, text: string) => {
    const at = tagAt.get(id);
    return at ? { at, text } : null;
  };
  if (options.roof) {
    for (const roof of building.roofs) {
      const lines = roof.geometry.lines.filter((line) => line.kind === 'ridge' || line.kind === 'hip' || line.kind === 'valley').map((line): [Point2D, Point2D] => [line.a, line.b]);
      // A roof with no ridge or hip (flat, lean-to) always shows its tag, so it is always pickable by it.
      out.push({ id: roof.part.id, lines, tag: roof.geometry.lines.some((line) => line.kind === 'ridge' || line.kind === 'hip') ? null : tag(roof.part.id, roof.part.name) });
    }
    // A slab's tag shows with the plan's tags; without them it is picked from the Building panel's list.
    if (options.tags) for (const slab of building.slabs) out.push({ id: slab.part.id, lines: [], tag: tag(slab.part.id, 'Slab') });
  }
  if (options.ceiling && options.tags) {
    for (const ceiling of building.ceilings) {
      if (ceiling.part.system !== 'open') out.push({ id: ceiling.part.id, lines: [], tag: tag(ceiling.part.id, 'Ceiling') });
    }
  }
  return out.filter((pick) => pick.lines.length > 0 || pick.tag !== null);
}

const KIND_LABEL = { slab: 'slab', roof: 'roof', ceiling: 'ceiling zone' } as const;
const SHAPE_HINT: Record<BuildingDrawShape, string> = {
  rect: 'Click two opposite corners.',
  polygon: 'Click each corner; click the first again, double-click or press Enter to close.',
  rooms: 'Click the rooms it covers, then Done.',
};

const typing = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export const BuildingOverlay = forwardRef<BuildingOverlayHandle, BuildingOverlayProps>(function BuildingOverlay(props, ref) {
  const { width, height, viewportZoom, panOffset, walls, rooms, parts, hvacElements, selectedIds, showRoof, showCeiling, showVoidMap, showTags, interactive, canDraw, onSelect } = props;
  const groupRef = useRef<SVGGElement | null>(null);
  const mapGroupRef = useRef<SVGGElement | null>(null);
  const drawGroupRef = useRef<SVGGElement | null>(null);
  const gripGroupRef = useRef<SVGGElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const liveViewportRef = useRef<FabricViewportMatrix | null>(null);
  const [probe, setProbe] = useState<{ x: number; y: number; text: string; color: string } | null>(null);
  const commit = useSmartDrawingStore((state) => state.commitBuildingCommand);
  const draw = useBuildingDrawStore();
  const [cursor, setCursor] = useState<{ point: Point2D; snapped: boolean } | null>(null);
  const [gripDraft, setGripDraft] = useState<{ partId: string; points: Point2D[] } | null>(null);
  const gripDrag = useRef<{ partId: string; index: number; edge: boolean; start: Point2D; original: Point2D[]; pointerId: number } | null>(null);

  const view = getCanvasTransform(viewportZoom, panOffset);
  const k = MM_TO_PX * view.zoom;
  const building = useMemo(() => resolveBuilding(parts, walls, rooms), [parts, walls, rooms]);
  const grid = useMemo(() => (showVoidMap ? voidGrid(building, 250, 30_000) : null), [building, showVoidMap]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const snapPoints = useMemo(() => buildingSnapPoints(walls, rooms), [walls, rooms]);

  useImperativeHandle(ref, () => ({
    syncViewTransform: (vpt) => {
      if (vpt.length < 6) return;
      const live = [0, 1, 2, 3, 4, 5].map((index) => Number(vpt[index])) as unknown as FabricViewportMatrix;
      if (!live.every(Number.isFinite)) return;
      liveViewportRef.current = live;
      const value = affineMatrixToSvg(fabricViewportToWorldSvgMatrix(live));
      for (const target of [groupRef.current, mapGroupRef.current, drawGroupRef.current, gripGroupRef.current]) {
        if (target && target.getAttribute('transform') !== value) target.setAttribute('transform', value);
      }
    },
  }), []);

  // Markup per zoom band (text and arrows keep their screen size; recomputed as the zoom settles).
  const kBand = Math.round(Math.log(Math.max(k, 1e-6)) * 8) / 8;
  const tagsShown = showTags && Math.exp(kBand) >= 0.03;
  const tagAt = useMemo(() => partTagPoints(building, hvacElements, Math.exp(kBand)), [building, hvacElements, kBand]);
  const markup = useMemo(() => {
    if (building.empty) return '';
    const kk = Math.exp(kBand);
    let out = '';
    if (showCeiling) {
      for (const ceiling of building.ceilings) out += ceilingPlanMarkup(ceiling, { k: kk, selected: selected.has(ceiling.part.id) }, { hvacElements, controlSide: drainControlSide, tags: tagsShown });
    }
    if (showRoof) {
      for (const slab of building.slabs) out += slabPlanMarkup(slab, { k: kk, selected: selected.has(slab.part.id) }, tagAt.get(slab.part.id) ?? null, tagsShown);
      for (const roof of building.roofs) out += roofPlanMarkup(roof, { k: kk, selected: selected.has(roof.part.id) }, tagAt.get(roof.part.id) ?? null);
    }
    return out;
  }, [building, hvacElements, selected, showCeiling, showRoof, tagsShown, tagAt, kBand]);
  const mapMarkup = useMemo(() => (grid ? voidMapMarkup(grid) : ''), [grid]);
  const pickList = useMemo(() => (interactive && !draw.kind ? picks(building, { roof: showRoof, ceiling: showCeiling, tags: tagsShown }, tagAt) : []),
    [building, interactive, showRoof, showCeiling, tagsShown, tagAt, draw.kind]);

  const matrixNow = useCallback(() => {
    const live = liveViewportRef.current;
    return live ? fabricViewportToWorldSvgMatrix(live) : ([k, 0, 0, k, view.panPx.x, view.panPx.y] as const);
  }, [k, view.panPx.x, view.panPx.y]);
  const toWorld = useCallback((clientX: number, clientY: number): Point2D | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const matrix = matrixNow();
    const det = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    if (Math.abs(det) < 1e-12) return null;
    const x = clientX - rect.left - matrix[4];
    const y = clientY - rect.top - matrix[5];
    return { x: (matrix[3] * x - matrix[2] * y) / det, y: (-matrix[1] * x + matrix[0] * y) / det };
  }, [matrixNow]);
  const pxToMm = useCallback((px: number) => px / Math.max(Math.hypot(matrixNow()[0], matrixNow()[1]), 1e-9), [matrixNow]);

  // The void probe: what is above and below the pointer, while the void map is shown.
  useEffect(() => {
    if (!showVoidMap || building.empty || draw.kind) {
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
        const words = [
          depth !== null ? `Void ${Math.round(depth)} mm` : at.ceilingTopMm === null ? 'No ceiling here' : 'Nothing above',
          at.ceilingFaceMm !== null ? `ceiling ${Math.round(at.ceilingFaceMm)}` : null,
          at.structureMm !== null ? `${at.structureKind === 'slab' ? 'soffit' : 'roof'} ${Math.round(at.structureMm)}` : null,
        ].filter(Boolean);
        setProbe({ x: event.clientX - rect.left + 14, y: event.clientY - rect.top + 14, text: words.join(' · '), color: depth !== null ? voidColor(depth) : '#64748b' });
      });
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
    };
  }, [building, showVoidMap, toWorld, draw.kind]);

  // ---- Drawing a part by hand ----
  const snapped = useCallback((clientX: number, clientY: number, shift: boolean): { point: Point2D; snapped: boolean } | null => {
    const world = toWorld(clientX, clientY);
    if (!world) return null;
    const previous = draw.points[draw.points.length - 1] ?? null;
    const result = snapCorner(world, snapPoints, pxToMm(12), previous, shift);
    return { point: result.point, snapped: result.kind === 'corner' };
  }, [toWorld, draw.points, snapPoints, pxToMm]);

  const finish = useCallback((source: BuildingPart['source']) => {
    const kind = draw.kind;
    if (!kind) return;
    const part = newPart(kind, source, parts, walls, rooms);
    const next = [...parts, part];
    const resolved = resolveBuilding(next, walls, rooms);
    const polygons = part.kind === 'slab' ? resolved.slabs.find((slab) => slab.part.id === part.id)?.outline ?? []
      : part.kind === 'roof' ? (resolved.roofs.find((roof) => roof.part.id === part.id)?.geometry.outlines ?? []).map((ring) => [ring]) : [];
    commit(`Draw ${KIND_LABEL[kind]}`, {
      add: [part],
      wallUpdates: part.kind !== 'ceiling' && polygons.length ? wallsToLevel(walls, polygons, partWallLevel(part)) : [],
      roomUpdates: part.kind === 'ceiling' ? roomCeilingUpdates(next, walls, rooms) : [],
      selectedIds: [part.id],
    });
    draw.cancel();
    setCursor(null);
  }, [draw, parts, walls, rooms, commit]);

  const finishPolygon = useCallback(() => {
    if (draw.shape === 'polygon' && draw.points.length >= 3) finish({ kind: 'drawn', points: draw.points });
    if (draw.shape === 'rooms' && draw.roomIds.length) {
      const refs = rooms.filter((room) => draw.roomIds.includes(room.id)).map(roomRef);
      finish({ kind: 'rooms', rooms: refs });
    }
  }, [draw.shape, draw.points, draw.roomIds, rooms, finish]);

  useEffect(() => {
    if (!draw.kind) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (draw.points.length) draw.setPoints([]);
        else draw.cancel();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        finishPolygon();
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        draw.setPoints(draw.points.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draw, finishPolygon]);

  // Leaving the plan while drawing ends the drawing (one started in 3D waits for the view to turn to the plan).
  const couldDraw = useRef(canDraw);
  useEffect(() => {
    if (couldDraw.current && !canDraw && draw.kind) draw.cancel();
    couldDraw.current = canDraw;
  }, [canDraw, draw]);

  const onDrawDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || !draw.kind) return;
    event.preventDefault();
    event.stopPropagation();
    if (draw.shape === 'rooms') {
      const world = toWorld(event.clientX, event.clientY);
      const room = world ? rooms.find((candidate) => candidate.vertices.length >= 3 && pointInPolygon(world, roomPolygon(candidate))) : null;
      if (room) draw.toggleRoom(room.id);
      return;
    }
    const at = snapped(event.clientX, event.clientY, event.shiftKey);
    if (!at) return;
    if (draw.shape === 'rect') {
      if (!draw.points.length) draw.setPoints([at.point]);
      else {
        const a = draw.points[0]!;
        if (Math.abs(at.point.x - a.x) < 50 || Math.abs(at.point.y - a.y) < 50) return;
        finish({ kind: 'drawn', points: rectangleCorners(a, at.point) });
      }
      return;
    }
    const first = draw.points[0];
    if (first && draw.points.length >= 3 && Math.hypot(at.point.x - first.x, at.point.y - first.y) <= pxToMm(12)) {
      finish({ kind: 'drawn', points: draw.points });
      return;
    }
    const last = draw.points[draw.points.length - 1];
    if (last && Math.hypot(at.point.x - last.x, at.point.y - last.y) < 20) return;
    draw.setPoints([...draw.points, at.point]);
  };
  const onDrawMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!draw.kind || draw.shape === 'rooms') return;
    setCursor(snapped(event.clientX, event.clientY, event.shiftKey));
  };

  /** The outline being drawn, with the pointer as its next corner. */
  const draftRing = useMemo((): Point2D[] => {
    if (!draw.kind || draw.shape === 'rooms') return [];
    if (draw.shape === 'rect') return draw.points.length && cursor ? rectangleCorners(draw.points[0]!, cursor.point) : [];
    return cursor ? [...draw.points, cursor.point] : draw.points;
  }, [draw.kind, draw.shape, draw.points, cursor]);
  const draftRoof = useMemo(() => {
    if (draw.kind !== 'roof' || draftRing.length < 3) return null;
    const part = newPart('roof', { kind: 'drawn', points: draftRing }, parts, walls, rooms);
    return part.kind === 'roof' ? roofGeometry(part, [draftRing]) : null;
  }, [draw.kind, draftRing, parts, walls, rooms]);

  // ---- Grips on a selected drawn part ----
  const gripPart = useMemo(() => {
    if (!interactive || draw.kind || selectedIds.length !== 1) return null;
    const part = parts.find((candidate) => candidate.id === selectedIds[0]);
    return part && part.source.kind === 'drawn' ? part : null;
  }, [interactive, draw.kind, selectedIds, parts]);
  const gripPoints = gripDraft && gripPart && gripDraft.partId === gripPart.id ? gripDraft.points : gripPart?.source.kind === 'drawn' ? gripPart.source.points : [];

  const commitPoints = (part: BuildingPart, points: Point2D[], label: string) => {
    commit(label, { updates: [{ id: part.id, updates: { source: { kind: 'drawn', points } } }] });
  };
  const onGripDown = (event: ReactPointerEvent<SVGElement>, index: number, edge: boolean) => {
    if (!gripPart || gripPart.source.kind !== 'drawn') return;
    if (event.button === 2 && !edge) {
      event.preventDefault();
      event.stopPropagation();
      if (gripPart.source.points.length > 3) commitPoints(gripPart, gripPart.source.points.filter((_, i) => i !== index), 'Remove a corner');
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = toWorld(event.clientX, event.clientY);
    if (!start) return;
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    gripDrag.current = { partId: gripPart.id, index, edge, start, original: gripPart.source.points.map((point) => ({ ...point })), pointerId: event.pointerId };
  };
  const onGripMove = (event: ReactPointerEvent<SVGElement>) => {
    const drag = gripDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const world = toWorld(event.clientX, event.clientY);
    if (!world) return;
    const points = drag.original.map((point) => ({ ...point }));
    if (!drag.edge) {
      const neighbours = snapPoints.filter((point) => !drag.original.some((own, i) => i === drag.index && own.x === point.x && own.y === point.y));
      const previous = drag.original[(drag.index - 1 + drag.original.length) % drag.original.length] ?? null;
      points[drag.index] = snapCorner(world, neighbours, pxToMm(12), previous, event.shiftKey).point;
    } else {
      // Move the edge from corner `index` to the next one along its normal.
      const a = drag.original[drag.index]!;
      const b = drag.original[(drag.index + 1) % drag.original.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const n = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
      const offset = Math.round(((world.x - drag.start.x) * n.x + (world.y - drag.start.y) * n.y) / 10) * 10;
      points[drag.index] = { x: a.x + n.x * offset, y: a.y + n.y * offset };
      points[(drag.index + 1) % points.length] = { x: b.x + n.x * offset, y: b.y + n.y * offset };
    }
    setGripDraft({ partId: drag.partId, points });
  };
  const onGripUp = (event: ReactPointerEvent<SVGElement>) => {
    const drag = gripDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    gripDrag.current = null;
    const part = parts.find((candidate) => candidate.id === drag.partId);
    const draft = gripDraft;
    setGripDraft(null);
    if (!part || !draft) return;
    const moved = draft.points.some((point, i) => Math.hypot(point.x - drag.original[i]!.x, point.y - drag.original[i]!.y) > 1);
    if (moved) commitPoints(part, draft.points, drag.edge ? 'Move an edge' : 'Move a corner');
  };
  const onEdgeDoubleClick = (event: { stopPropagation: () => void }, index: number) => {
    if (!gripPart || gripPart.source.kind !== 'drawn') return;
    event.stopPropagation();
    const points = gripPart.source.points;
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const next = [...points.slice(0, index + 1), { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) }, ...points.slice(index + 1)];
    commitPoints(gripPart, next, 'Add a corner');
  };

  const onPick = (event: ReactPointerEvent<SVGElement>, id: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
    onSelect(toggle ? (selected.has(id) ? selectedIds.filter((entry) => entry !== id) : [...selectedIds, id]) : [id]);
  };

  if (building.empty && !draw.kind) return null;
  const matrix = liveViewportRef.current ? affineMatrixToSvg(fabricViewportToWorldSvgMatrix(liveViewportRef.current)) : canvasTransformToSvgMatrix(view);
  const hitWidth = 10;
  const unit = 1 / Math.max(k, 1e-9);
  const draftColor = draw.kind === 'roof' ? '#b5532e' : draw.kind === 'slab' ? '#6b6a64' : '#0284c7';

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
                  <circle cx={pick.tag.at.x} cy={pick.tag.at.y} r={14 * unit} fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
                    onPointerDown={(event) => onPick(event, pick.id)}>
                    <title>{pick.tag.text}</title>
                  </circle>
                ) : null}
              </g>
            ))}
          </g>
        </svg>
      </div>
      {gripPart && gripPoints.length >= 3 ? (
        // Above the services' lines, so a grip is always reachable.
        <div className="absolute left-0 top-0 z-[27]" style={{ width, height, pointerEvents: 'none' }} data-testid="building-grips">
          <svg width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }} onContextMenu={(event) => event.preventDefault()}>
            <g ref={gripGroupRef} transform={matrix}>
              <path d={polygonsPath([[gripPoints]])} fill="#0284c7" fillOpacity={0.06} stroke="#0284c7" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              {gripPoints.map((point, index) => {
                const next = gripPoints[(index + 1) % gripPoints.length]!;
                const mid = { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 };
                const r = 5.5 * unit;
                return (
                  <g key={index}>
                    <path d={`M${mid.x} ${mid.y - r} L${mid.x + r} ${mid.y} L${mid.x} ${mid.y + r} L${mid.x - r} ${mid.y} Z`} fill="#ffffff" stroke="#0284c7" strokeWidth={1.4}
                      vectorEffect="non-scaling-stroke" data-building-edge-grip={index} style={{ pointerEvents: 'all', cursor: 'move' }}
                      onPointerDown={(event) => onGripDown(event, index, true)} onPointerMove={onGripMove} onPointerUp={onGripUp} onDoubleClick={(event) => onEdgeDoubleClick(event, index)}>
                      <title>Drag to move this edge · double-click to add a corner</title>
                    </path>
                    <rect x={point.x - r} y={point.y - r} width={2 * r} height={2 * r} fill="#0284c7" stroke="#ffffff" strokeWidth={1.4}
                      vectorEffect="non-scaling-stroke" data-building-corner-grip={index} style={{ pointerEvents: 'all', cursor: 'grab' }}
                      onPointerDown={(event) => onGripDown(event, index, false)} onPointerMove={onGripMove} onPointerUp={onGripUp}>
                      <title>Drag to move this corner (Shift: square) · right-click to remove it</title>
                    </rect>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>
      ) : null}
      {draw.kind && canDraw ? (
        <div className="absolute left-0 top-0 z-[28]" style={{ width, height }} data-testid="building-draw-layer">
          <svg width={width} height={height} style={{ display: 'block', cursor: draw.shape === 'rooms' ? 'pointer' : 'crosshair' }}
            onPointerDown={onDrawDown} onPointerMove={onDrawMove} onPointerLeave={() => setCursor(null)}
            onDoubleClick={(event) => { event.stopPropagation(); finishPolygon(); }}>
            <rect x={0} y={0} width={width} height={height} fill="transparent" />
            <g ref={drawGroupRef} transform={matrix} style={{ pointerEvents: 'none' }}>
              {draw.shape === 'rooms' ? rooms.filter((room) => draw.roomIds.includes(room.id)).map((room) => (
                <path key={room.id} d={polygonsPath([roomPolygon(room)])} fill="#0284c7" fillOpacity={0.16} stroke="#0284c7" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
              )) : null}
              {draftRing.length >= 2 ? (
                <path d={`M${draftRing.map((point) => `${point.x} ${point.y}`).join(' L')}${draftRing.length >= 3 ? ' Z' : ''}`}
                  fill={draftColor} fillOpacity={draftRing.length >= 3 ? 0.1 : 0} stroke={draftColor} strokeWidth={1.8} strokeDasharray="7 4" vectorEffect="non-scaling-stroke" />
              ) : null}
              {draftRoof ? draftRoof.lines.filter((line) => line.kind !== 'eave' && line.kind !== 'verge').map((line, index) => (
                <line key={index} x1={line.a.x} y1={line.a.y} x2={line.b.x} y2={line.b.y} stroke={draftColor} strokeWidth={1.2} strokeDasharray="10 3 2 3" opacity={0.85} vectorEffect="non-scaling-stroke" />
              )) : null}
              {draw.points.map((point, index) => (
                <rect key={index} x={point.x - 4 * unit} y={point.y - 4 * unit} width={8 * unit} height={8 * unit} fill="#ffffff" stroke={draftColor} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
              ))}
              {cursor ? (
                <circle cx={cursor.point.x} cy={cursor.point.y} r={(cursor.snapped ? 7 : 4) * unit} fill={cursor.snapped ? '#ffffff' : draftColor}
                  stroke={draftColor} strokeWidth={cursor.snapped ? 2 : 1} vectorEffect="non-scaling-stroke" />
              ) : null}
              {cursor && draftRing.length >= 2 ? (() => {
                const a = draftRing[draftRing.length - (draw.shape === 'rect' ? 3 : 2)] ?? draftRing[0]!;
                const b = cursor.point;
                const lengthM = Math.hypot(b.x - a.x, b.y - a.y) / 1000;
                const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                return lengthM > 0.05 ? (
                  <text x={mid.x} y={mid.y - 10 * unit} fontSize={11 * unit} textAnchor="middle" fill={draftColor} fontWeight={600}
                    stroke="#ffffff" strokeWidth={3 * unit} paintOrder="stroke">{lengthM.toFixed(2)} m</text>
                ) : null;
              })() : null}
            </g>
          </svg>
          {/* Top left, clear of the view buttons (top right) and the key (bottom left). */}
          <div className="pointer-events-auto absolute left-10 top-8 flex max-w-[min(560px,calc(100%-260px))] flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-slate-200 bg-white/95 px-3 py-1.5 text-[11.5px] text-slate-700 shadow-lg" data-testid="building-draw-bar">
            <span className="font-semibold">Draw a {KIND_LABEL[draw.kind]}</span>
            <span className="inline-flex rounded-md border border-slate-200 p-0.5" role="radiogroup" aria-label="How to draw">
              {(draw.kind === 'ceiling' ? ['rooms', 'rect', 'polygon'] as const : ['rect', 'polygon'] as const).map((shape) => (
                <button key={shape} type="button" role="radio" aria-checked={draw.shape === shape} onClick={() => draw.setShape(shape)}
                  className={`rounded px-1.5 py-0.5 text-[11px] ${draw.shape === shape ? 'bg-sky-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {shape === 'rect' ? 'Rectangle' : shape === 'polygon' ? 'Polygon' : 'Rooms'}
                </button>
              ))}
            </span>
            <span className="text-slate-500">{SHAPE_HINT[draw.shape]} {draw.shape !== 'rooms' ? 'Shift keeps it square.' : ''}</span>
            {(draw.shape === 'polygon' && draw.points.length >= 3) || (draw.shape === 'rooms' && draw.roomIds.length) ? (
              <button type="button" onClick={finishPolygon} className="rounded-md bg-sky-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-800">Done</button>
            ) : null}
            <button type="button" onClick={() => draw.cancel()} className="rounded-md px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100">Cancel</button>
          </div>
        </div>
      ) : null}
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
