'use client';

/**
 * Plan painter for condensate drainage (SVG, model millimetres).
 *
 * Draws committed condensate pipes as scaled insulated uPVC tubes with flow
 * arrows, fall tags ("CD 32 · 1:100 →"), invert-level tags, riser/drop
 * symbols and fitting glyphs — and, while a generation preview is open, the
 * proposed network coloured by head margin with a status chip at every unit.
 *
 * Condensate pipes are picked geometrically by the plan renderer, so select
 * works like any other element. A selected drain run gets micro-editing
 * handles and the drain edit bar (CondensateEditLayer / CondensateEditBar);
 * resting on one of its pieces peeks that piece's segment card and a click
 * (a press released where it began) pins it, the piece outlined here;
 * while a handle is dragged the re-solved network is drawn live in place of
 * the committed one. It shares the same-frame viewport bond as the pipe
 * studio overlay.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import type { HvacElement, Point2D } from '../../../../types';
import {
  affineMatrixToSvg,
  canvasTransformToSvgMatrix,
  fabricViewportToWorldSvgMatrix,
  getCanvasTransform,
  type FabricViewportMatrix,
} from '../../coordinateTransform';
import { MM_TO_PX } from '../../scale';
import { UnitTurnGhosts } from '../UnitTurnGhosts';
import { useDuctGapStore } from '../duct/ductGapController';
import { openEndsMarkup, segmentFocusMarkup } from '../duct/ductOverlayMarkup';
import { FULL_TAG_MIN_K, polygonObstacle, type TagObstacle } from '../duct/ductTagLayout';
import type { ScreenRect } from '../duct/popoverPlacement';
import { useDuctBuilding } from '../duct/useDuctBuilding';
import { PLAN_LEGEND_CLEAR } from '../labels/PlanLegend';
import { layoutPlanLabels, type PlacedPlanLabel } from '../labels/planLabelLayout';
import { markerObstacle, usePlanLabelRegistry } from '../labels/planLabelRegistry';
import { serviceLineObstacles } from '../labels/serviceLineObstacles';
import { ProblemPlanMarks } from '../putRight/ProblemPlanMarks';
import { PutRightPlanMarks } from '../putRight/PutRightPlanMarks';
import { usePutRightStore } from '../putRight/putRightStore';
import { pickWithModifier } from '../segments/piecePicking';
import { domainOf, focusId, useSegmentUiStore, type SegmentFocus } from '../segments/segmentUiStore';

import { CondensateEditBar } from './CondensateEditBar';
import { CondensateEditHandles, useCondensateEditing } from './CondensateEditLayer';
import { DrainDrawLayer } from './DrainDrawLayer';
import { condensateOpenEnds } from './condensateCut';
import {
  condensatePieceAtPlanPoint,
  condensatePieceEnds,
  condensatePieceMidpoint,
  condensatePieceOf,
  condensatePieceOutline,
  condensatePieceRunDirection,
  condensateRunOf,
} from './condensatePieces';
import { FittingGlyph, PipeTube, Tag, pathData } from './condensatePlanGlyphs';
import { condensateLabelRequests, equipmentFootprints, turnTagText, type PreviewUnitTag } from './condensatePlanLabels';
import {
  buildCondensatePlanPresentation,
  headMarginColor,
  type CondensatePlanPresentation,
} from './condensatePlanPresentation';
import { useCondensatePreviewStore } from './condensatePreviewStore';
import type { CondensateDesignSettings } from './condensateSettings';
import { layoutCondensateSupports } from './condensateSupports';
import { isCondensateGully, isCondensatePipe, readCondensateGullySpec } from './condensateTypes';
import { startDrainDraw, useDrainDrawStore } from './drainDrawSession';

export interface CondensateOverlayHandle {
  syncViewTransform: (viewport: readonly number[]) => void;
  /** A drain piece's box on screen (client pixels), its middle the pin; null when it is not drawn. */
  segmentClientRect: (runId: string, key: string) => ScreenRect | null;
}

export interface CondensateOverlayProps {
  enabled: boolean;
  width: number;
  height: number;
  viewportZoom: number;
  panOffset: Point2D;
  hvacElements: HvacElement[];
  selectedIds: string[];
  settings: CondensateDesignSettings;
  /** Micro-editing of a selected drain run (select tool, plan view). */
  interactive?: boolean;
  /** Live re-solved network while a handle is dragged (for the 3D preview). */
  onEditPreviewChange?: (elements: HvacElement[] | null, removeIds: string[]) => void;
  /** The plan's Tags layer is off: no fall, level, gully or preview tags. */
  hideLabels?: boolean;
}

/** The plan's top-right corner (screen px) holds the view buttons and the Design checks pill: no label goes under it. */
const TOP_RIGHT_CLEAR = { width: 290, height: 104 };

export const CondensateOverlay = forwardRef<CondensateOverlayHandle, CondensateOverlayProps>(function CondensateOverlay(props, ref) {
  const { enabled, width, height, viewportZoom, panOffset, hvacElements, selectedIds, settings, interactive = false, onEditPreviewChange, hideLabels = false } = props;
  const gRef = useRef<SVGGElement | null>(null);
  // The drain tool's own layer (above the other overlays' hit targets), in the same frame.
  const toolGRef = useRef<SVGGElement | null>(null);
  // The tags' own layer, above the refrigerant lines (so no line crosses their words), in the same frame.
  const labelGRef = useRef<SVGGElement | null>(null);
  const liveViewportRef = useRef<FabricViewportMatrix | null>(null);
  const preview = useCondensatePreviewStore((state) => state.result);
  // An Auto route preview's turned cassettes (drawn here, in the drawing's frame, with the preview's drains).
  const turnPreview = useCondensatePreviewStore((state) => state.unified?.orientation ?? null);
  const highlightUnitId = useCondensatePreviewStore((state) => state.highlightUnitId);
  // What Put it right changed, marked while its preview is open.
  const unifiedPreview = useCondensatePreviewStore((state) => state.unified);
  const putRightMarked = usePutRightStore((state) => Boolean(state.outcome?.changes.length && state.outcome.result === unifiedPreview));

  const syncViewTransform = useCallback((vpt: readonly number[]) => {
    if (vpt.length < 6) return;
    const live = [0, 1, 2, 3, 4, 5].map((index) => Number(vpt[index])) as unknown as FabricViewportMatrix;
    if (!live.every(Number.isFinite)) return;
    liveViewportRef.current = live;
    const value = affineMatrixToSvg(fabricViewportToWorldSvgMatrix(live));
    for (const target of [gRef.current, toolGRef.current, labelGRef.current]) {
      if (target && target.getAttribute('transform') !== value) target.setAttribute('transform', value);
    }
  }, []);
  useLayoutEffect(() => {
    if (liveViewportRef.current) syncViewTransform(liveViewportRef.current);
  });
  const view = getCanvasTransform(viewportZoom, panOffset);
  const k = MM_TO_PX * view.zoom;
  const hpx = (n: number) => n / Math.max(k, 1e-6);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  // ---- Drain pieces: the one under the pointer on the selected run (its card peeks), a click pins it; both outlined
  // here, in the drawing's own frame, straight from the segment store (no React render). Pieces are read from the
  // drawing as committed, so a card stays on its piece while one of its options is previewed. ----
  const elementsRef = useRef(hvacElements);
  elementsRef.current = hvacElements;
  const kRef = useRef(k);
  kRef.current = k;
  const focusRef = useRef<SVGGElement | null>(null);
  const runOf = useCallback((runId: string) => {
    const element = elementsRef.current.find((candidate) => candidate.id === runId);
    return element ? condensateRunOf(element) : null;
  }, []);
  const segmentClientRect = useCallback((runId: string, key: string): ScreenRect | null => {
    const ctm = gRef.current?.getScreenCTM();
    const run = runOf(runId);
    const piece = run ? condensatePieceOf(run, key) : null;
    if (!ctm || !run || !piece) return null;
    const corners = condensatePieceOutline(run, piece).map((point) => new DOMPoint(point.x, point.y).matrixTransform(ctm));
    const middle = condensatePieceMidpoint(piece);
    const pin = new DOMPoint(middle.x, middle.y).matrixTransform(ctm);
    // Across the run on screen, so the card never lies along the drain (and over the next piece).
    const direction = condensatePieceRunDirection(run, piece);
    const ahead = direction ? new DOMPoint(middle.x + direction.x * 100, middle.y + direction.y * 100).matrixTransform(ctm) : null;
    const sides = ahead
      ? (Math.abs(ahead.x - pin.x) >= Math.abs(ahead.y - pin.y) ? ['top', 'bottom', 'right', 'left'] as const : ['right', 'left', 'top', 'bottom'] as const)
      : undefined;
    return {
      left: Math.min(...corners.map((point) => point.x)), top: Math.min(...corners.map((point) => point.y)),
      right: Math.max(...corners.map((point) => point.x)), bottom: Math.max(...corners.map((point) => point.y)),
      pinX: pin.x, pinY: pin.y, ...(sides ? { sides } : {}),
    };
  }, [runOf]);
  useImperativeHandle(ref, () => ({ syncViewTransform, segmentClientRect }), [syncViewTransform, segmentClientRect]);

  const paintPieceFocus = useCallback(() => {
    const target = focusRef.current;
    if (!target) return;
    const { hovered, pinned, picked } = useSegmentUiStore.getState();
    const shapes = (focus: SegmentFocus | null, tone: 'hovered' | 'pinned' | 'picked') => {
      if (!focus || domainOf(focus) !== 'condensate') return '';
      const run = runOf(focus.runId);
      const piece = run ? condensatePieceOf(run, focus.key) : null;
      if (!run || !piece) return '';
      return segmentFocusMarkup([condensatePieceOutline(run, piece)], tone, tone === 'pinned' ? condensatePieceEnds(run, piece) : [], kRef.current);
    };
    // The other pieces picked (Ctrl/⌘, Shift) in the pinned colour; the pinned one with its brackets.
    const others = picked.filter((pick) => focusId(pick) !== focusId(pinned)).map((pick) => shapes(pick, 'picked')).join('');
    const markup = others + shapes(pinned, 'pinned') + (hovered && focusId(hovered) !== focusId(pinned) ? shapes(hovered, 'hovered') : '');
    if (target.innerHTML !== markup) target.innerHTML = markup;
  }, [runOf]);
  useEffect(() => useSegmentUiStore.subscribe(paintPieceFocus), [paintPieceFocus]);
  useEffect(() => paintPieceFocus(), [paintPieceFocus, hvacElements, k]);

  /** The piece of a drain run at a plan point, within a few screen pixels of its outside. */
  const pieceFocusAt = useCallback((runId: string, world: Point2D): SegmentFocus | null => {
    const run = runOf(runId);
    const piece = run ? condensatePieceAtPlanPoint(run, world, 8 / Math.max(kRef.current, 1e-6)) : null;
    return piece ? { domain: 'condensate', runId, key: piece.key, anchorMark: null, view: '2d' } : null;
  }, [runOf]);
  // A click pins the piece; with Ctrl/⌘ it is picked in or out, with Shift the stretch to it (to delete them).
  const pinPieceAt = useCallback((runId: string, at: { plan: Point2D; additive?: boolean; range?: boolean }) => {
    const focus = pieceFocusAt(runId, at.plan);
    if (!focus) return;
    if (at.additive || at.range) pickWithModifier(focus, Boolean(at.range));
    else useSegmentUiStore.getState().pin(focus);
  }, [pieceFocusAt]);

  const { walls: buildingWalls } = useDuctBuilding();
  const committed = useMemo(() => hvacElements
    .filter(isCondensatePipe)
    .map((element) => {
      const presentation = buildCondensatePlanPresentation(element, buildingWalls);
      return presentation ? Object.assign(presentation, { element }) : null;
    })
    .filter((entry): entry is CondensatePlanPresentation & { element: HvacElement } => entry !== null), [hvacElements, buildingWalls]);
  const gullies = useMemo(() => hvacElements.filter(isCondensateGully), [hvacElements]);
  const previewViews = useMemo(() => (preview?.elementsToAdd ?? [])
    .map((element) => buildCondensatePlanPresentation(element))
    .filter((entry): entry is CondensatePlanPresentation => entry !== null), [preview]);
  const replaced = useMemo(() => new Set(preview?.removeElementIds ?? []), [preview]);
  // The selected drain run (one at a time) is editable while no Auto route preview is open.
  // (Not while the drain tool is out: the plan's clicks are the drawing's.)
  const drawing = useDrainDrawStore((state) => state.armed || Boolean(state.session));
  const editPipe = useMemo(() => {
    if (!enabled || !interactive || preview || drawing || selectedIds.length !== 1) return null;
    const element = hvacElements.find((candidate) => candidate.id === selectedIds[0]);
    return element && isCondensatePipe(element) ? element : null;
  }, [enabled, interactive, preview, drawing, selectedIds, hvacElements]);
  const edit = useCondensateEditing({
    enabled: editPipe !== null, pipe: editPipe, hvacElements, selectedIds, settings, gRef, hpx, onPreviewChange: onEditPreviewChange,
    onClick: pinPieceAt,
  });
  // A plan hover belongs to the run being edited: it goes with the run (deselected, another tool, the 3D view).
  useEffect(() => {
    const { hovered } = useSegmentUiStore.getState();
    if (hovered?.view === '2d' && domainOf(hovered) === 'condensate' && hovered.runId !== editPipe?.id) useSegmentUiStore.getState().setHovered(null);
  }, [editPipe]);
  const hoverPiece = useCallback((event: ReactPointerEvent<SVGGElement>) => {
    if (!editPipe || edit.dragging.current || event.buttons !== 0) return;
    const world = edit.toWorld(event.clientX, event.clientY);
    const focus = world ? pieceFocusAt(editPipe.id, world) : null;
    const store = useSegmentUiStore.getState();
    if (focusId(store.hovered) !== focusId(focus)) store.setHovered(focus);
  }, [editPipe, edit, pieceFocusAt]);
  const leavePiece = useCallback(() => {
    const { hovered } = useSegmentUiStore.getState();
    if (hovered?.view === '2d' && domainOf(hovered) === 'condensate') useSegmentUiStore.getState().setHovered(null);
  }, []);
  const dragResult = edit.preview?.result?.ok ? edit.preview.result : null;
  // A segment card's option shows the same way as a drag: the re-solved runs in place of the committed ones.
  const cardPreview = useSegmentUiStore((state) => (state.preview && domainOf(state.preview) === 'condensate' ? state.preview : null));
  const editResult = useMemo(() => dragResult ?? (cardPreview
    ? { elements: [...cardPreview.updates, ...(cardPreview.add ?? [])].filter(isCondensatePipe), removeIds: cardPreview.removeIds ?? [] }
    : null), [dragResult, cardPreview]);
  const editIds = useMemo(() => new Set(editResult ? [...editResult.elements.map((element) => element.id), ...editResult.removeIds] : []), [editResult]);
  const editViews = useMemo(() => (editResult?.elements ?? [])
    .map((element) => buildCondensatePlanPresentation(element))
    .filter((entry): entry is CondensatePlanPresentation => entry !== null), [editResult]);
  const slackLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const network of preview?.networks ?? []) {
      for (const node of network.nodes) map.set(`${Math.round(node.x)},${Math.round(node.y)}`, node.slackMm);
    }
    return map;
  }, [preview]);
  // Open ends left by deleted pieces (not while a way is previewed in their place): an amber bar and a "+" at each,
  // the stretch deleted traced.
  const openEndMarkup = useMemo(() => {
    const ends = condensateOpenEnds(hvacElements).filter((end) => !editIds.has(end.runId)).map((end) => ({
      runId: end.runId, end: end.end, point: end.point, outward: end.outward, halfWidthMm: end.radiusMm,
      gapId: end.gap.partner ? `${end.gap.id}:drain` : null, removed: end.gap.partner ? end.gap.removed : null,
    }));
    return ends.length ? openEndsMarkup(ends, k) : '';
  }, [hvacElements, editIds, k]);
  // The new stretch of a drain gap's reconnection while its chip shows it (painted from the gap store).
  const gapWayRef = useRef<SVGGElement | null>(null);
  const paintGapWay = useCallback(() => {
    const target = gapWayRef.current;
    if (!target) return;
    const { proposals, index } = useDuctGapStore.getState();
    const bridge = proposals?.domain === 'condensate' ? proposals.candidates[index]?.bridge ?? [] : [];
    const plan = bridge.filter((point, at) => at === 0 || Math.hypot(point.x - bridge[at - 1]!.x, point.y - bridge[at - 1]!.y) > 0.5);
    const d = plan.length >= 2 ? `M${plan.map((point) => `${point.x} ${point.y}`).join(' L')}` : '';
    const markup = d
      ? `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
        + `<path d="${d}" fill="none" stroke="#0d9488" stroke-width="2.5" stroke-dasharray="8 5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
      : '';
    if (target.innerHTML !== markup) target.innerHTML = markup;
  }, []);
  useEffect(() => useDuctGapStore.subscribe(paintGapWay), [paintGapWay]);

  // ---- Labels: every tag this overlay draws, placed together by the plan's label placer (planLabelLayout.ts), clear
  // of the duct size tags and the check signs (planLabelRegistry.ts), the units and terminals, the plan's edges and its
  // top-right buttons; a tag with no room waits until the user zooms in. ----
  const showDetail = k > 0.05;
  const ductTagBoxes = usePlanLabelRegistry((state) => state.ductTags);
  const markerSpots = usePlanLabelRegistry((state) => state.markers);
  const footprints = useMemo(() => equipmentFootprints(hvacElements), [hvacElements]);
  // The refrigerant lines, the preview's too: a tag keeps off them where it can.
  const previewRefrigerant = useCondensatePreviewStore((state) => state.unified?.refrigerant?.elementsToAdd ?? null);
  const refrigerantLines = useMemo(() => serviceLineObstacles([...hvacElements, ...(previewRefrigerant ?? [])], k, { drains: false }),
    [hvacElements, previewRefrigerant, k]);
  const previewUnitTags = useMemo<PreviewUnitTag[]>(() => {
    if (!preview) return [];
    return preview.perUnit.flatMap((unit) => {
      const start = preview.elementsToAdd
        .map((element) => element.properties.drainStart as { unitId?: string; point?: Point2D } | undefined)
        .find((connection) => connection?.unitId === unit.unitId)?.point
        ?? preview.unresolvedPaths.find((path) => path.unitId === unit.unitId)?.points[0];
      return start ? [{ unitId: unit.unitId, label: unit.label, status: unit.status, liftMm: unit.liftMm, shortfallMm: unit.shortfallMm, start }] : [];
    });
  }, [preview]);
  const turnTags = useMemo(() => (turnPreview?.turns ?? []).flatMap((turn) => {
    const unit = turnPreview?.units.find((candidate) => candidate.id === turn.unitId);
    if (!unit) return [];
    const half = Math.max(unit.width, unit.depth) / 2;
    return [{ unitId: turn.unitId, text: turnTagText(turn), centre: { x: unit.position.x + unit.width / 2, y: unit.position.y + unit.depth / 2 }, halfWidthMm: half, halfDepthMm: half }];
  }), [turnPreview]);
  const labels = useMemo(() => {
    const placed = new Map<string, PlacedPlanLabel>();
    if (!enabled || hideLabels || width <= 0 || height <= 0) return placed;
    // Screen pixels to model millimetres (screen = (model × MM_TO_PX − pan) × zoom).
    const toModel = (x: number, y: number) => ({ x: (x / viewportZoom + panOffset.x) / MM_TO_PX, y: (y / viewportZoom + panOffset.y) / MM_TO_PX });
    const topLeft = toModel(4, 4);
    const bottomRight = toModel(width - 4, height - 4);
    const corner = toModel(width - TOP_RIGHT_CLEAR.width, TOP_RIGHT_CLEAR.height);
    const cornerFar = toModel(width, 0);
    const legendNear = toModel(0, height - PLAN_LEGEND_CLEAR.height);
    const legendFar = toModel(PLAN_LEGEND_CLEAR.width, height);
    const obstacles: TagObstacle[] = [
      ...ductTagBoxes,
      ...markerSpots.map((spot) => markerObstacle(spot, k)),
      ...footprints.map((polygon) => polygonObstacle(polygon)),
      polygonObstacle([{ x: corner.x, y: cornerFar.y }, { x: cornerFar.x, y: cornerFar.y }, { x: cornerFar.x, y: corner.y }, { x: corner.x, y: corner.y }]),
      polygonObstacle([{ x: legendNear.x, y: legendNear.y }, { x: legendFar.x, y: legendNear.y }, { x: legendFar.x, y: legendFar.y }, { x: legendNear.x, y: legendFar.y }]),
    ];
    const gullyTags = showDetail ? gullies.map((gully) => {
      const spec = readCondensateGullySpec(gully);
      const text = spec.terminationKind === 'floor-gully' ? `${gully.label} · rim ${Math.round(spec.inletElevationMm)}`
        : spec.terminationKind === 'stack-connection' ? `${gully.label} · stack @ ${Math.round(spec.inletElevationMm)}`
          : spec.terminationKind === 'roof-drain' ? `${gully.label} · roof drain${gully.properties.proposedBy === 'auto-route' ? ' (proposed)' : ''}`
          : `${gully.label} · outlet @ ${Math.round(spec.inletElevationMm)}`;
      return { id: gully.id, text, point: spec.connectionPoint, clearancePx: Math.max((gully.depth / 2) * k, 10) };
    }) : [];
    const requests = condensateLabelRequests({
      k, showDetail, showFallTags: settings.showFallTags, showLevelTags: settings.showLevelTags,
      committed: committed.filter((entry) => !editIds.has(entry.id) && !(preview && replaced.has(entry.id)))
        .map((view) => ({ view, selected: selectedSet.has(view.id) })),
      editViews, previewViews: preview ? previewViews : [], gullies: gullyTags,
      previewUnits: preview ? previewUnitTags : [], turns: turnTags,
    });
    for (const label of layoutPlanLabels(requests, k, {
      obstacles, softObstacles: refrigerantLines, visible: { minX: topLeft.x, minY: topLeft.y, maxX: bottomRight.x, maxY: bottomRight.y },
    })) {
      placed.set(label.id, label);
    }
    return placed;
  }, [enabled, hideLabels, width, height, viewportZoom, panOffset.x, panOffset.y, k, showDetail, ductTagBoxes, markerSpots, footprints, gullies, settings.showFallTags,
    settings.showLevelTags, committed, editIds, preview, replaced, selectedSet, editViews, previewViews, previewUnitTags, turnTags, refrigerantLines]);
  const highlightUnit = useMemo(() => (highlightUnitId ? hvacElements.find((element) => element.id === highlightUnitId)
    ?? turnPreview?.units.find((element) => element.id === highlightUnitId) ?? null : null), [highlightUnitId, hvacElements, turnPreview]);
  const unitTones = useMemo(() => new Map(previewUnitTags.map((unit) => [unit.unitId, unit.status === 'pumped' ? 'pump' as const : 'bad' as const])), [previewUnitTags]);
  const toneOf = (id: string): 'info' | 'ok' | 'pump' | 'bad' => (id.startsWith('turn:') ? 'ok'
    : id.startsWith('unit:') ? unitTones.get(id.slice(5)) ?? 'bad' : 'info');

  if (!enabled || (!committed.length && !gullies.length && !preview && !drawing && !turnPreview?.turns.length && !putRightMarked && !unifiedPreview)) return null;
  const matrix = liveViewportRef.current
    ? affineMatrixToSvg(fabricViewportToWorldSvgMatrix(liveViewportRef.current))
    : canvasTransformToSvgMatrix(view);

  return (
    <>
      <div className="absolute left-0 top-0 z-[7]" style={{ width, height, pointerEvents: 'none' }} data-testid="condensate-overlay">
        <svg width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }}>
          <g ref={gRef} transform={matrix}>
            {committed.map((entry) => {
              if (editIds.has(entry.id)) return null;
              if (preview && replaced.has(entry.id)) {
                return <PipeTube key={entry.id} view={entry} hpx={hpx} k={k} selected={false} opacity={0.18} showArrows={false} />;
              }
              const selected = selectedSet.has(entry.id);
              return (
                <g key={entry.id}>
                  <PipeTube view={entry} hpx={hpx} k={k} selected={selected} showArrows={showDetail} />
                  {showDetail ? entry.fittings.map((fitting) => <FittingGlyph key={fitting.id} fitting={fitting} hpx={hpx} />) : null}
                  {settings.showHangers && k >= FULL_TAG_MIN_K
                    ? layoutCondensateSupports(entry.element, settings)
                      .filter((support) => support.orientation === 'horizontal')
                      .map((support, index) => (
                        <circle key={`h${index}`} cx={support.point.x} cy={support.point.y} r={hpx(2)} fill="#334155" />
                      ))
                    : null}
                </g>
              );
            })}

            {editViews.map((entry) => (
              <g key={`edit-${entry.id}`} data-testid={dragResult ? 'condensate-edit-ghost' : 'condensate-card-preview'}>
                <PipeTube view={entry} hpx={hpx} k={k} selected={entry.id === editPipe?.id} showArrows={showDetail} />
                {showDetail ? entry.fittings.map((fitting) => <FittingGlyph key={fitting.id} fitting={fitting} hpx={hpx} />) : null}
              </g>
            ))}

            {preview ? (
              <g data-testid="condensate-preview">
                {previewViews.map((entry) => (
                  <g key={entry.id}>
                    <PipeTube view={entry} hpx={hpx} k={k} selected={false} opacity={0.92} showArrows={showDetail}
                      colorFor={(run) => headMarginColor(slackLookup.get(`${Math.round(run.a.x)},${Math.round(run.a.y)}`) ?? 200)} />
                    {showDetail ? entry.fittings.map((fitting) => <FittingGlyph key={fitting.id} fitting={fitting} hpx={hpx} />) : null}
                  </g>
                ))}
                {preview.unresolvedPaths.map((path) => (
                  <path key={path.unitId} d={pathData(path.points)} fill="none" stroke="#dc2626" strokeWidth={hpx(2.2)} strokeDasharray={`${hpx(8)} ${hpx(6)}`} />
                ))}
                {preview.crossings.map((crossing, index) => (
                  <g key={`${crossing.key}#${index}`} transform={`translate(${crossing.point.x} ${crossing.point.y})`}>
                    <circle r={hpx(7)} fill={crossing.relation === 'hop' ? '#fdf4ff' : '#fff'} stroke={crossing.relation === 'hop' ? '#a21caf' : '#0369a1'} strokeWidth={hpx(1.4)} />
                    <text y={hpx(3.5)} textAnchor="middle" fontSize={hpx(9)} fontFamily="system-ui, sans-serif" fill={crossing.relation === 'hop' ? '#a21caf' : '#0369a1'}>
                      {crossing.relation === 'below' ? '↓' : crossing.relation === 'above' ? '↑' : crossing.relation === 'hop' ? 'H' : '!'}
                    </text>
                  </g>
                ))}
              </g>
            ) : null}
            {turnPreview ? <UnitTurnGhosts turns={turnPreview.turns} units={turnPreview.units} hpx={hpx} tagFor={() => null} /> : null}
            <g ref={focusRef} data-testid="condensate-segment-focus" style={{ pointerEvents: 'none' }} />
            {openEndMarkup ? <g data-testid="drain-open-ends" style={{ pointerEvents: 'none' }} dangerouslySetInnerHTML={{ __html: openEndMarkup }} /> : null}
            {interactive && !drawing
              ? condensateOpenEnds(hvacElements)
                  .filter((end) => selectedSet.has(end.runId) && !editIds.has(end.runId))
                  .map((end) => {
                    const offset = hpx(20);
                    const r = hpx(8.5);
                    const arm = hpx(3.5);
                    const cx = end.point.x + end.outward.x * offset;
                    const cy = end.point.y + end.outward.y * offset;
                    return (
                      <g
                        key={`drain-extend:${end.runId}:${end.end}`}
                        data-testid="drain-extend-grip"
                        data-gap-id={end.gap.id}
                        style={{ pointerEvents: 'all', cursor: 'crosshair' }}
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          event.preventDefault();
                          event.stopPropagation();
                          startDrainDraw(end.gap.id);
                        }}
                      >
                        <title>Continue drawing from this open drain end</title>
                        <line x1={end.point.x} y1={end.point.y} x2={cx} y2={cy} stroke="#0d9488" strokeWidth={hpx(1.4)} strokeDasharray={`${hpx(3)} ${hpx(2)}`} />
                        <circle cx={cx} cy={cy} r={r} fill="#0d9488" stroke="#ffffff" strokeWidth={hpx(1.6)} />
                        <path d={`M${cx - arm} ${cy} L${cx + arm} ${cy} M${cx} ${cy - arm} L${cx} ${cy + arm}`} stroke="#ffffff" strokeWidth={hpx(1.8)} strokeLinecap="round" />
                      </g>
                    );
                  })
              : null}
            <g ref={gapWayRef} data-testid="drain-gap-way" style={{ pointerEvents: 'none' }} />
            {editPipe && edit.model ? (
              <g onPointerMove={hoverPiece} onPointerLeave={leavePiece}>
                <CondensateEditHandles api={edit} pipe={editPipe} hpx={hpx} settings={settings} />
              </g>
            ) : null}
          </g>
        </svg>
        {editPipe && edit.model ? <CondensateEditBar pipe={editPipe} api={edit} /> : null}
      </div>
      {labels.size || highlightUnit || putRightMarked || unifiedPreview ? (
        // Every tag above the pipes (z 8) and under the check signs (z 12); each unit's preview tag (pump, short, skipped:
        // the usual gravity drain has none) dims with the rest when another unit is picked out.
        <div className="absolute left-0 top-0 z-[9]" style={{ width, height, pointerEvents: 'none' }} data-testid="plan-label-layer">
          <svg width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }}>
            <g ref={labelGRef} transform={matrix}>
              {unifiedPreview ? <ProblemPlanMarks unified={unifiedPreview} hvacElements={hvacElements} hpx={hpx} /> : null}
              {putRightMarked ? <PutRightPlanMarks unified={unifiedPreview} hvacElements={hvacElements} hpx={hpx} /> : null}
              {highlightUnit ? (() => {
                // A soft pulsing ring round the unit (with room round it), the review row's unit on the plan.
                const margin = hpx(10);
                const centre = { x: highlightUnit.position.x + highlightUnit.width / 2, y: highlightUnit.position.y + highlightUnit.depth / 2 };
                return (
                  <g transform={`translate(${centre.x} ${centre.y}) rotate(${highlightUnit.rotation ?? 0})`} data-testid="plan-unit-highlight">
                    <rect x={-highlightUnit.width / 2 - margin} y={-highlightUnit.depth / 2 - margin} width={highlightUnit.width + 2 * margin} height={highlightUnit.depth + 2 * margin}
                      rx={hpx(8)} fill="rgba(14,165,233,0.08)" stroke="#0ea5e9" strokeWidth={hpx(2.5)}>
                      <animate attributeName="stroke-opacity" values="1;0.35;1" dur="1.4s" repeatCount="indefinite" />
                    </rect>
                  </g>
                );
              })() : null}
              {[...labels.values()].map((label) => (
                <g key={label.id} opacity={label.id.startsWith('unit:') && highlightUnitId && label.id !== `unit:${highlightUnitId}` ? 0.45 : 1}>
                  <Tag x={label.point.x} y={label.point.y} angle={label.angleDeg} text={label.text} hpx={hpx} tone={toneOf(label.id)} />
                </g>
              ))}
            </g>
          </svg>
        </div>
      ) : null}
      {drawing ? (
        // The drain tool owns the pointer: above every plan overlay's hit targets (pipes, ducts, grips, design markers),
        // below the cards and chips.
        <div className="absolute left-0 top-0 z-[16]" style={{ width, height, pointerEvents: 'none' }} data-testid="drain-tool-overlay">
          <svg width={width} height={height} style={{ display: 'block', pointerEvents: 'none' }}>
            <g ref={toolGRef} transform={matrix}>
              <DrainDrawLayer gRef={toolGRef} hpx={hpx} hvacElements={hvacElements} settings={settings} />
            </g>
          </svg>
        </div>
      ) : null}
    </>
  );
});
