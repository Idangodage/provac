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

import { newPart, updatePartCommand } from '../../../building/buildingCommands';
import { applyHandleDrag, buildingHandles, changesPart, type BuildingHandle, type DragResult } from '../../../building/buildingDrag';
import { drainControlSide } from '../../../building/buildingHvac';
import { envelopeAt, resolveBuilding, voidGrid, type ResolvedBuilding } from '../../../building/buildingModel';
import { normalizeBuildingPart } from '../../../building/buildingNormalize';
import { roomPolygon } from '../../../building/buildingOutline';
import { buildingSnapPoints, rectangleCorners, snapCorner } from '../../../building/buildingSnap';
import { pointInPolygon } from '../../../building/polygon2d';
import { roofGeometry } from '../../../building/roofGeometry';
import { useSmartDrawingStore } from '../../../store';
import type { BuildingPart, CeilingPart, HvacElement, Point2D, Room, Wall } from '../../../types';
import {
  affineMatrixToSvg,
  canvasTransformToSvgMatrix,
  fabricViewportToWorldSvgMatrix,
  getCanvasTransform,
  type FabricViewportMatrix,
} from '../coordinateTransform';
import { MM_TO_PX } from '../scale';

import { CeilingLevelField } from './CeilingLevelField';
import { finishBuildingDraw, finishBuildingDrawShape } from './buildingDrawActions';
import { useBuildingDrawStore } from './buildingDrawStore';
import { ceilingPlanMarkup, polygonsPath, roofPlanMarkup, slabPlanMarkup, tagPoint, voidColor, voidMapMarkup } from './buildingPlanMarkup';
import { ceilingDrag, subscribeCeilingDrag } from './ceilingDragBus';

/** How far a ceiling moves per screen pixel its level tag is dragged (mm). */
const TAG_DRAG_MM_PER_PX = 2;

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
  /** Tags to pick it by (a ceiling: its level tag in each zone, each also a grip that raises or lowers it). */
  tags: Array<{ at: Point2D; text: string }>;
}

/**
 * Where each part's tag is drawn and picked by: inside it, clear of the units and terminals (the same point the
 * ceiling's level tag takes), so an invisible pick target never sits on a unit.
 */
function partTagPoints(building: ResolvedBuilding, elements: readonly HvacElement[], k: number): Map<string, Point2D[]> {
  const out = new Map<string, Point2D[]>();
  const half = (px: number) => px / Math.max(k, 1e-9);
  for (const roof of building.roofs) {
    const outline = roof.geometry.eaveOutlines[0];
    if (outline) out.set(roof.part.id, [tagPoint(outline, elements, half(70))]);
  }
  for (const slab of building.slabs) {
    const outline = slab.polygons[0];
    if (outline) out.set(slab.part.id, [tagPoint(outline, elements, half(60))]);
  }
  // (Where ceilingPlanMarkup draws each zone's level tag.)
  for (const ceiling of building.ceilings) out.set(ceiling.part.id, ceiling.zones.filter((zone) => zone[0]).map((zone) => tagPoint(zone, elements, half(60))));
  return out;
}

function picks(building: ResolvedBuilding, options: { roof: boolean; ceiling: boolean; tags: boolean }, tagAt: ReadonlyMap<string, readonly Point2D[]>): Pick[] {
  const out: Pick[] = [];
  const tag = (id: string, text: string) => (tagAt.get(id) ?? []).map((at) => ({ at, text }));
  if (options.roof) {
    for (const roof of building.roofs) {
      const lines = roof.geometry.lines.filter((line) => line.kind === 'ridge' || line.kind === 'hip' || line.kind === 'valley').map((line): [Point2D, Point2D] => [line.a, line.b]);
      // A roof with no ridge or hip (flat, lean-to) always shows its tag, so it is always pickable by it.
      out.push({ id: roof.part.id, lines, tags: roof.geometry.lines.some((line) => line.kind === 'ridge' || line.kind === 'hip') ? [] : tag(roof.part.id, roof.part.name) });
    }
    // A slab's tag shows with the plan's tags; without them it is picked from the Building panel's list.
    if (options.tags) for (const slab of building.slabs) out.push({ id: slab.part.id, lines: [], tags: tag(slab.part.id, 'Slab') });
  }
  if (options.ceiling && options.tags) {
    for (const ceiling of building.ceilings) {
      if (ceiling.part.system !== 'open') out.push({ id: ceiling.part.id, lines: [], tags: tag(ceiling.part.id, 'Ceiling') });
    }
  }
  return out.filter((pick) => pick.lines.length > 0 || pick.tags.length > 0);
}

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
  /** A grip being dragged: the part as it is now, the readout and where it shows. */
  const [gripDraft, setGripDraft] = useState<{ part: BuildingPart; readout: string; at: Point2D } | null>(null);
  const gripDrag = useRef<{ part: BuildingPart; handle: BuildingHandle; start: Point2D; pointerId: number; result: DragResult | null } | null>(null);

  const view = getCanvasTransform(viewportZoom, panOffset);
  const k = MM_TO_PX * view.zoom;
  /** A ceiling's level tag being dragged: the level it has come to (drawn live; ceilingDragBus.ts moves what it carries). */
  const [tagLevel, setTagLevel] = useState<{ id: string; levelMm: number } | null>(null);
  // The parts as drawn now: a grip's drag (or a ceiling tag's) shows live, on the plan, before it is let go.
  const shownParts = useMemo(() => {
    let out = gripDraft ? parts.map((part) => (part.id === gripDraft.part.id ? gripDraft.part : part)) : parts;
    if (tagLevel) out = out.map((part) => (part.id === tagLevel.id && part.kind === 'ceiling' ? { ...part, levelMm: tagLevel.levelMm } : part));
    return out;
  }, [parts, gripDraft, tagLevel]);
  const building = useMemo(() => resolveBuilding(shownParts, walls, rooms), [shownParts, walls, rooms]);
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
      for (const slab of building.slabs) out += slabPlanMarkup(slab, { k: kk, selected: selected.has(slab.part.id) }, tagAt.get(slab.part.id)?.[0] ?? null, tagsShown);
      for (const roof of building.roofs) out += roofPlanMarkup(roof, { k: kk, selected: selected.has(roof.part.id) }, tagAt.get(roof.part.id)?.[0] ?? null);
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

  // The same finish from the plan and from 3D (buildingDrawActions.ts); the keys and the bar are BuildingDrawBar's.
  const finish = useCallback((source: BuildingPart['source']) => {
    finishBuildingDraw(source);
    setCursor(null);
  }, []);
  const finishPolygon = useCallback(() => {
    if (finishBuildingDrawShape()) setCursor(null);
  }, []);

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

  // ---- Grips on a selected part: corners, edges and move (drawn parts), a roof's overhang (any roof) ----
  // The same drags as the 3D handles (building/buildingDrag.ts); the levels and the pitch are dragged in 3D.
  const gripPart = useMemo(() => {
    if (!interactive || draw.kind || selectedIds.length !== 1) return null;
    return parts.find((candidate) => candidate.id === selectedIds[0]) ?? null;
  }, [interactive, draw.kind, selectedIds, parts]);
  const shownGripPart = gripPart && gripDraft && gripDraft.part.id === gripPart.id ? gripDraft.part : gripPart;
  const gripHandles = useMemo(() => (shownGripPart ? buildingHandles(shownGripPart, building).filter((handle) => handle.motion === 'plane') : []), [shownGripPart, building]);
  const gripPoints = shownGripPart?.source.kind === 'drawn' ? shownGripPart.source.points : [];

  const commitPoints = (part: BuildingPart, points: Point2D[], label: string) => {
    commit(label, { updates: [{ id: part.id, updates: { source: { kind: 'drawn', points } } }] });
  };
  const onGripDown = (event: ReactPointerEvent<SVGElement>, handle: BuildingHandle) => {
    if (!gripPart) return;
    if (event.button === 2 && handle.kind === 'corner' && gripPart.source.kind === 'drawn') {
      event.preventDefault();
      event.stopPropagation();
      if (gripPart.source.points.length > 3) commitPoints(gripPart, gripPart.source.points.filter((_, i) => i !== handle.index), 'Remove a corner');
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = toWorld(event.clientX, event.clientY);
    if (!start) return;
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    gripDrag.current = { part: gripPart, handle, start, pointerId: event.pointerId, result: null };
  };
  const onGripMove = (event: ReactPointerEvent<SVGElement>) => {
    const drag = gripDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const world = toWorld(event.clientX, event.clientY);
    const svg = svgRef.current;
    if (!world || !svg) return;
    const z = drag.handle.point.z;
    const result = applyHandleDrag(drag.part, drag.handle, {
      start: { x: drag.start.x, y: drag.start.y, z }, now: { x: world.x, y: world.y, z }, shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey,
    }, { snapPoints, snapMm: pxToMm(12), levels: [] });
    if (!result) return;
    drag.result = result;
    const rect = svg.getBoundingClientRect();
    const next = normalizeBuildingPart({ ...drag.part, ...result.updates, id: drag.part.id, kind: drag.part.kind }) ?? drag.part;
    setGripDraft({ part: next, readout: result.readout, at: { x: event.clientX - rect.left + 16, y: event.clientY - rect.top + 16 } });
  };
  const onGripUp = (event: ReactPointerEvent<SVGElement>) => {
    const drag = gripDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    gripDrag.current = null;
    setGripDraft(null);
    if (drag.result && changesPart(drag.part, drag.result.updates)) commit(drag.result.label, updatePartCommand(drag.part.id, drag.result.updates, parts, walls, rooms, hvacElements));
  };
  /** The drag dropped, the part as it was (Esc, or the browser took the pointer). */
  const cancelGrip = () => {
    if (!gripDrag.current) return;
    gripDrag.current = null;
    setGripDraft(null);
  };
  const gripDragging = gripDraft !== null;
  useEffect(() => {
    if (!gripDragging) return undefined;
    // (Capture: the canvas below takes Esc for itself.)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gripDrag.current) return;
      event.preventDefault();
      event.stopPropagation();
      gripDrag.current = null;
      setGripDraft(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [gripDragging]);
  const onEdgeDoubleClick = (event: { stopPropagation: () => void }, index: number) => {
    if (!gripPart || gripPart.source.kind !== 'drawn') return;
    event.stopPropagation();
    const points = gripPart.source.points;
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const next = [...points.slice(0, index + 1), { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) }, ...points.slice(index + 1)];
    commitPoints(gripPart, next, 'Add a corner');
  };

  const onPick = (event: { button: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; stopPropagation: () => void }, id: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const toggle = event.shiftKey || event.ctrlKey || event.metaKey;
    onSelect(toggle ? (selected.has(id) ? selectedIds.filter((entry) => entry !== id) : [...selectedIds, id]) : [id]);
  };

  // A ceiling's level tag dragged up or down raises or lowers the ceiling (ceilingDragBus.ts: the units it carries and
  // their services follow, live; a number typed while dragging sets it, Enter; one undo); a click still picks it, and
  // a double click opens a box on it to type the level.
  const tagDrag = useRef<{ id: string; pointerId: number; startY: number; fromMm: number; levelMm: number; moved: boolean } | null>(null);
  const tagDragging = tagLevel !== null;
  const lastTagClick = useRef<{ id: string; at: number } | null>(null);
  const [tagEditor, setTagEditor] = useState<{ id: string; at: Point2D } | null>(null);
  const endTagDrag = () => {
    tagDrag.current = null;
    setTagLevel(null);
  };
  const onTagDown = (event: ReactPointerEvent<SVGElement>, id: string) => {
    if (event.button !== 0) return;
    const part = parts.find((candidate) => candidate.id === id);
    if (part?.kind !== 'ceiling') {
      onPick(event, id);
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    tagDrag.current = { id, pointerId: event.pointerId, startY: event.clientY, fromMm: part.levelMm, levelMm: part.levelMm, moved: false };
  };
  const onTagMove = (event: ReactPointerEvent<SVGElement>) => {
    const drag = tagDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = drag.startY - event.clientY;
    if (!drag.moved && Math.abs(dy) < 4) return;
    const client = { x: event.clientX, y: event.clientY };
    if (!drag.moved) ceilingDrag({ phase: 'begin', partId: drag.id, levelMm: drag.fromMm, client, source: 'drag' });
    drag.moved = true;
    const raw = drag.fromMm + dy * TAG_DRAG_MM_PER_PX;
    const asked = event.altKey ? Math.round(raw) : Math.round(raw / 10) * 10;
    const outcome = ceilingDrag({ phase: 'move', partId: drag.id, levelMm: asked, client });
    // (Enter stored a typed level: the drag is over but for its release.)
    if (outcome?.finished || tagDrag.current !== drag) return;
    drag.levelMm = outcome?.levelMm ?? asked;
    setTagLevel({ id: drag.id, levelMm: drag.levelMm });
  };
  const onTagUp = (event: ReactPointerEvent<SVGElement>) => {
    const drag = tagDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    endTagDrag();
    if (!drag.moved) {
      onPick(event, drag.id);
      // A second click on it soon after: a box to type the level in.
      const now = event.timeStamp;
      if (lastTagClick.current && lastTagClick.current.id === drag.id && now - lastTagClick.current.at < 400) {
        const pick = pickList.find((candidate) => candidate.id === drag.id);
        const target = (event.currentTarget as SVGCircleElement);
        const at = { x: Number(target.getAttribute('cx')), y: Number(target.getAttribute('cy')) };
        if (pick) setTagEditor({ id: drag.id, at });
        lastTagClick.current = null;
      } else {
        lastTagClick.current = { id: drag.id, at: now };
      }
      return;
    }
    ceilingDrag({ phase: 'end', partId: drag.id, levelMm: drag.levelMm });
  };
  const cancelTagDrag = () => {
    const drag = tagDrag.current;
    if (!drag) return;
    endTagDrag();
    if (drag.moved) ceilingDrag({ phase: 'cancel', partId: drag.id, levelMm: drag.fromMm });
  };
  // While dragging, the level the canvas has (a number typed) is drawn here; Enter storing it ends the drag.
  useEffect(() => {
    if (!tagDragging) return undefined;
    return subscribeCeilingDrag((state) => {
      const drag = tagDrag.current;
      if (!drag || !state || state.partId !== drag.id) return;
      if (state.finished) {
        endTagDrag();
        return;
      }
      if (Math.abs(state.levelMm - drag.levelMm) >= 0.5) {
        drag.levelMm = state.levelMm;
        setTagLevel({ id: drag.id, levelMm: state.levelMm });
      }
    });
  }, [tagDragging]);
  useEffect(() => {
    if (!tagDragging) return undefined;
    // (Capture: the canvas below takes Esc for itself.)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !tagDrag.current) return;
      event.preventDefault();
      event.stopPropagation();
      const drag = tagDrag.current;
      endTagDrag();
      ceilingDrag({ phase: 'cancel', partId: drag.id, levelMm: drag.fromMm });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [tagDragging]);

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
                {pick.tags.map((tag, index) => (
                  <circle key={index} cx={tag.at.x} cy={tag.at.y} r={14 * unit} fill="transparent"
                    style={{ pointerEvents: 'all', cursor: tag.text === 'Ceiling' ? 'ns-resize' : 'pointer' }} data-ceiling-tag={tag.text === 'Ceiling' ? pick.id : undefined}
                    onPointerDown={(event) => onTagDown(event, pick.id)} onPointerMove={onTagMove} onPointerUp={onTagUp} onPointerCancel={cancelTagDrag}>
                    <title>{tag.text === 'Ceiling' ? 'Ceiling: click to select it, double-click to type its level; drag up or down to raise or lower it (what sits on it follows; type a level while dragging, Enter; Alt: free)' : tag.text}</title>
                  </circle>
                ))}
              </g>
            ))}
          </g>
        </svg>
      </div>
      {tagEditor ? (() => {
        // The box typed into, beside the tag double-clicked (what sits on the ceiling follows; Enter, Esc).
        const part = parts.find((candidate): candidate is CeilingPart => candidate.id === tagEditor.id && candidate.kind === 'ceiling');
        if (!part) return null;
        const m = matrixNow();
        const x = m[0] * tagEditor.at.x + m[2] * tagEditor.at.y + m[4];
        const y = m[1] * tagEditor.at.x + m[3] * tagEditor.at.y + m[5];
        return (
          <div className="absolute z-[14] rounded-lg bg-white/95 p-1.5 shadow-lg ring-1 ring-slate-200" style={{ left: x + 14, top: y - 16, pointerEvents: 'auto' }}
            data-testid="ceiling-tag-editor" onPointerDown={(event) => event.stopPropagation()}>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{part.name || 'Ceiling'} level</p>
            <CeilingLevelField part={part} compact autoFocus label={null} onDone={() => setTagEditor(null)} />
          </div>
        );
      })() : null}
      {shownGripPart && gripHandles.length ? (
        // Above the services' lines, so a grip is always reachable.
        <div className="absolute left-0 top-0 z-[27]" style={{ width, height, pointerEvents: 'none' }} data-testid="building-grips">
          <svg width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }} onContextMenu={(event) => event.preventDefault()}>
            <g ref={gripGroupRef} transform={matrix}>
              {gripPoints.length >= 3 ? <path d={polygonsPath([[gripPoints]])} fill="#0284c7" fillOpacity={0.06} stroke="#0284c7" strokeWidth={1.5} vectorEffect="non-scaling-stroke" /> : null}
              {gripHandles.map((handle) => {
                const { x, y } = handle.point;
                const r = 5.5 * unit;
                const common = {
                  vectorEffect: 'non-scaling-stroke' as const,
                  onPointerDown: (event: ReactPointerEvent<SVGElement>) => onGripDown(event, handle),
                  onPointerMove: onGripMove,
                  onPointerUp: onGripUp,
                  onPointerCancel: cancelGrip,
                };
                if (handle.kind === 'corner') {
                  return (
                    <rect key={handle.id} x={x - r} y={y - r} width={2 * r} height={2 * r} fill="#0284c7" stroke="#ffffff" strokeWidth={1.4}
                      data-building-corner-grip={handle.index} style={{ pointerEvents: 'all', cursor: 'grab' }} {...common}>
                      <title>Drag to move this corner (Shift: square, Ctrl: no snap) · right-click to remove it</title>
                    </rect>
                  );
                }
                if (handle.kind === 'edge') {
                  return (
                    <path key={handle.id} d={`M${x} ${y - r} L${x + r} ${y} L${x} ${y + r} L${x - r} ${y} Z`} fill="#ffffff" stroke="#0284c7" strokeWidth={1.4}
                      data-building-edge-grip={handle.index} style={{ pointerEvents: 'all', cursor: 'move' }} {...common}
                      onDoubleClick={(event) => onEdgeDoubleClick(event, handle.index ?? 0)}>
                      <title>Drag to move this edge · double-click to add a corner</title>
                    </path>
                  );
                }
                if (handle.kind === 'move') {
                  const a = r * 1.6;
                  return (
                    <g key={handle.id} data-building-move-grip="" style={{ pointerEvents: 'all', cursor: 'move' }} {...common}>
                      <circle cx={x} cy={y} r={a} fill="#0284c7" stroke="#ffffff" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
                      <path d={`M${x - a * 0.6} ${y} H${x + a * 0.6} M${x} ${y - a * 0.6} V${y + a * 0.6}`} stroke="#ffffff" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
                      <title>Drag to move the whole part (Shift: along one axis)</title>
                    </g>
                  );
                }
                // The overhang: an orange triangle pointing out of the eave.
                const out = handle.outward ?? { x: 0, y: -1 };
                const side = { x: -out.y, y: out.x };
                const tip = { x: x + out.x * r * 1.4, y: y + out.y * r * 1.4 };
                const left = { x: x - out.x * r * 0.6 + side.x * r, y: y - out.y * r * 0.6 + side.y * r };
                const right = { x: x - out.x * r * 0.6 - side.x * r, y: y - out.y * r * 0.6 - side.y * r };
                return (
                  <path key={handle.id} d={`M${tip.x} ${tip.y} L${left.x} ${left.y} L${right.x} ${right.y} Z`} fill="#f59e0b" stroke="#ffffff" strokeWidth={1.4}
                    data-building-overhang-grip="" style={{ pointerEvents: 'all', cursor: 'ew-resize' }} {...common}>
                    <title>Drag out or in to change the overhang</title>
                  </path>
                );
              })}
            </g>
          </svg>
        </div>
      ) : null}
      {gripDraft ? (
        <div className="pointer-events-none absolute left-0 top-0 z-[31]" style={{ width, height }}>
          <div className="absolute whitespace-nowrap rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-[11.5px] font-semibold text-slate-800 shadow"
            style={{ left: gripDraft.at.x, top: gripDraft.at.y }} data-testid="building-grip-readout">{gripDraft.readout}</div>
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
