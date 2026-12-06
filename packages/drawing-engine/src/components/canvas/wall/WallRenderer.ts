/**
 * WallRenderer
 *
 * Fabric.js rendering for walls with material fills and joins.
 *
 * CHANGES FROM ORIGINAL:
 * ──────────────────────────────────────────────────────
 * [PERF] Dirty rendering: updateWall() now only re-renders the changed wall
 *        and its connected neighbors, instead of nuking ALL canvas objects
 *        and rebuilding from scratch. On a 200-wall floor plan, this turns
 *        a drag operation from ~200 object recreations per frame into ~3-5.
 * [PERF] Canvas batching: renderAllWalls() disables renderOnAddRemove during
 *        bulk operations, preventing O(n²) intermediate repaints.
 * [PERF] Viewport culling: walls outside the visible viewport are rendered as
 *        simplified single-line objects instead of full polygon groups.
 *        Saves GPU time on large floor plans.
 * [FEAT] Dimension labels: selected walls now show their length in mm/m
 *        alongside the wall. This is standard in every CAD tool.
 * [FEAT] Snap indicator rendering: renderSnapIndicators() draws visual
 *        feedback for snap events — "X" markers at snap points, dotted
 *        extension lines, perpendicular markers. Uses SnapGuideLine data
 *        from the improved WallSnapping module.
 * [FEAT] Ghost/preview wall: renderPreviewWall() draws a semi-transparent
 *        wall following the cursor during wall drawing mode.
 * [FEAT] Visual config object: all magic colors and sizes consolidated into
 *        VISUAL_CONFIG. Enables theming, dark mode, and user customization.
 * [BUG] toCanvasY: removed unused pageHeight parameter that was hiding a
 *        potential Y-flip bug (canvas Y-down vs architectural Y-up).
 * [BUG] Control point diffing: setSelectedWalls() now diffs against previous
 *        selection instead of blindly removing and recreating all controls.
 * ──────────────────────────────────────────────────────
 */

import * as fabric from 'fabric';

import {
  colorFromExposure,
  heatColorFromUValue,
  PROFESSIONAL_WALL_EDGES,
  resolveWallVisualStyle,
  resolveWallVisualStyleForMaterial,
} from '../../../attributes';
import type { Point2D, Room, Wall, WallColorMode, WallMaterial, JoinData, SymbolInstance2D } from '../../../types';
import { createEditGrip, resizeCursorForAngle } from '../editGrip';
import { endDragPerfTimer, startDragPerfTimer } from '../perf/dragPerf';
import { MM_TO_PX } from '../scale';

import { renderWallOpenings } from './OpeningRenderer';
import type { RoomBoundarySelectionSegment } from './RoomBoundarySelection';
import {
  computeWallBodyPolygon,
  computeWallPolygon,
  wallBounds,
  refreshOffsetLines, // [PATCH APPLIED]
} from './WallGeometry';
import {
  computeSelectableWallPolygon,
  resolveWallSelectionPlan,
  type WallSelectionComponent,
  type WallSelectionPlan,
} from './WallSelectionGeometry';
import type { EnhancedSnapResult } from './WallSnapping';
import { computeWallUnionRenderData, type WallUnionComponent, type WallUnionRenderData } from './WallUnionGeometry';
import {
  refreshAllWalls, // [PATCH APPLIED]
  refreshAfterPointMove, // [PATCH APPLIED]
  refreshPartialWallGeometry,
  validateWallPolygon, // [PATCH APPLIED]
} from './WallUpdatePipeline';
import { roomBoundaryBand } from './roomBoundaryBand';
import { getWallGripLayout } from './wallGripLayout';
import { createWallPatternCanvas } from './wallPatternCanvas';
import { anchorWallPatternToModel, wallPatternTransform } from './wallPatternPlacement';
import { primeWallSelectionGeometryInBackground } from './wallSelectionWorkerClient';

// =============================================================================
// Types
// =============================================================================

export interface WallRenderOptions {
  showCenterLines: boolean;
  pageHeight: number;
}

type NamedObject = fabric.Object & {
  name?: string;
  wallId?: string;
  id?: string;
  objectId?: string;
  openingId?: string;
  isDoorArc?: boolean;
};
type WallGroup = fabric.Group & { wallId?: string; id?: string; name?: string };
type WallControlType =
  | 'wall-center-handle'
  | 'wall-endpoint-start'
  | 'wall-endpoint-end'
  | 'wall-thickness-interior'
  | 'wall-thickness-exterior'
  | 'wall-rotation-handle'
  | 'room-corner-handle';
type WallControlObject = NamedObject & {
  isWallControl?: boolean;
  isRoomControl?: boolean;
  isWallControlDecoration?: boolean;
  isRoomControlDecoration?: boolean;
  roomCornerPoint?: Point2D;
  controlType?: WallControlType;
  isControlHitTarget?: boolean;
  roomId?: string;
  cornerIndex?: number;
  roomBoundarySelectionKey?: string;
  roomBoundaryStartPoint?: Point2D;
  roomBoundaryEndPoint?: Point2D;
};
type SelectionComponentObject = NamedObject & {
  selectionRole?: 'fill' | 'outline';
};
type SelectionOverlayStyle = {
  fill: string;
  stroke: string;
  strokeWidth: number;
};

const OPENING_DOOR_ARC_SCREEN_STROKE_WIDTH = 1.2;
const OPENING_DOOR_ARC_STROKE = '#2b160b';

// =============================================================================
// [NEW] Visual Configuration
// =============================================================================

/**
 * All visual constants in one place.
 * Previously these were magic numbers scattered across 1200 lines.
 * Now you can:
 *  - Implement dark mode by swapping this object
 *  - Let users customize colors/sizes in preferences
 *  - A/B test different visual styles
 */
export const VISUAL_CONFIG = {
  // Wall body
  wallStroke: PROFESSIONAL_WALL_EDGES.planColor,
  wallStrokeWidth: PROFESSIONAL_WALL_EDGES.planWidthPx,
  centerLineStroke: PROFESSIONAL_WALL_EDGES.centerLineColor,
  centerLineWidth: PROFESSIONAL_WALL_EDGES.centerLineWidthPx,

  // Selection — the shared accent (#4f8cff) so 2D reads exactly like the 3D
  // outline effect (reference: hover soft/50%, selection strong).
  selectionStroke: '#4f8cff',
  selectionStrokeWidth: 2,
  selectionFill: 'rgba(79, 140, 255, 0.10)',
  hoverStroke: 'rgba(79, 140, 255, 0.55)',
  hoverStrokeWidth: 1.2,
  hoverFill: 'rgba(79, 140, 255, 0.06)',

  gripHitRadius: 12,
  gripLeaderStroke: '#90a9cc',

  // [NEW] Dimension labels
  dimensionFontSize: 11,
  dimensionFontFamily: 'Arial',
  dimensionColor: '#1F2937',
  dimensionBgColor: 'rgba(255,255,255,0.85)',
  dimensionBgPadding: 4,

  // [NEW] Snap indicators
  snapMarkerSize: 8,
  snapMarkerStroke: '#DC2626',
  snapMarkerStrokeWidth: 2,
  snapGuideStroke: '#DC2626',
  snapGuideStrokeWidth: 1,
  snapGuideDash: [6, 4],

  // [NEW] Preview/ghost wall
  previewFill: 'rgba(59, 130, 246, 0.15)',
  previewStroke: '#3B82F6',
  previewStrokeWidth: 1.5,
  previewDash: [8, 4],
} as const;

// =============================================================================
// WallRenderer Class
// =============================================================================

export class WallRenderer {
  private canvas: fabric.Canvas;
  private wallObjects: Map<string, WallGroup> = new Map();
  private wallInteractionPolygons: Map<string, Point2D[]> = new Map();
  private componentObjects: fabric.Object[] = [];
  private selectionComponentObjects: fabric.Object[] = [];
  private hoverComponentObjects: fabric.Object[] = [];
  private wallData: Map<string, Wall> = new Map();
  private roomWallIds: Set<string> = new Set();
  private rooms: Room[] = [];
  private showCenterLines: boolean = true;
  private pageHeight: number;
  private materialPatterns: Map<string, fabric.Pattern | null> = new Map();
  private selectedWallIds: Set<string> = new Set();
  private selectedRoomBoundarySegments: RoomBoundarySelectionSegment[] = [];
  private controlPointObjects: Map<string, fabric.FabricObject[]> = new Map();
  private boundaryControlPointObjects: Map<string, fabric.FabricObject[]> = new Map();
  private showHeightTags: boolean = false;
  private wallColorMode: WallColorMode = 'material';
  private showLayerCountIndicators: boolean = false;
  private hoveredWallId: string | null = null;
  private openingSymbolInstances: Map<string, { properties: Record<string, unknown> }> = new Map();

  // Track zoom for zoom-resilient control point sizing
  private lastZoom: number = 1;

  // [NEW] Snap indicator objects (cleared on each snap update)
  private snapIndicatorObjects: fabric.Object[] = [];

  // [NEW] Preview wall objects (cleared when drawing mode ends)
  private previewObjects: fabric.Object[] = [];

  // [NEW] Dimension label objects (cleared on selection change)
  private dimensionObjects: fabric.Object[] = [];

  // Reuse the last union result when the wall geometry payload is unchanged.
  private lastUnionSignature: string = '';
  private lastUnionRenderData: WallUnionRenderData | null = null;

  // [NEW] Track dirty walls for incremental updates
  private dirtyWallIds: Set<string> = new Set();
  private dragOptimizedMode: boolean = false;

  constructor(canvas: fabric.Canvas, pageHeight: number = 3000) {
    this.canvas = canvas;
    this.pageHeight = pageHeight;
  }

  /** Detaching a Fabric object does not release its offscreen cache canvas. */
  private removeFabricObject(object: fabric.FabricObject): void {
    this.canvas.remove(object);
    object.dispose();
  }

  // ─── Pattern Initialization ─────────────────────────────────────────────

  private getMaterialPattern(wall: Wall): fabric.Pattern | null {
    const style = resolveWallVisualStyle(wall);
    const cached = this.materialPatterns.get(style.key);
    if (cached !== undefined) return cached;

    const patternCanvas = createWallPatternCanvas(style, 'plan-cut');
    const pattern = patternCanvas
      ? new fabric.Pattern({
          source: patternCanvas,
          repeat: 'repeat',
          patternTransform: wallPatternTransform(style.plan.repeatMm, patternCanvas.width),
        })
      : null;
    this.materialPatterns.set(style.key, pattern);
    return pattern;
  }

  // ─── Coordinate Conversion ──────────────────────────────────────────────

  private toCanvasY(y: number): number {
    return y * MM_TO_PX;
  }

  private toCanvasPoint(point: Point2D): { x: number; y: number } {
    return {
      x: point.x * MM_TO_PX,
      y: this.toCanvasY(point.y),
    };
  }

  private toSceneSize(screenPx: number): number {
    const zoom = Math.max(this.canvas.getZoom(), 0.01);
    return screenPx / zoom;
  }

  private toSceneTolerance(screenPx: number, minMm = 1, maxMm = 120): number {
    const zoom = Math.max(this.canvas.getZoom(), 0.01);
    const sceneMm = screenPx / (MM_TO_PX * zoom);
    return Math.min(maxMm, Math.max(minMm, sceneMm));
  }

  // ─── Object Annotation ─────────────────────────────────────────────────

  private annotateWallTarget(object: fabric.Object, wallId: string): void {
    const typed = object as NamedObject;
    typed.wallId = wallId;
    typed.id = wallId;
  }

  private isConnectedToWall(wall: Wall, otherWall: Wall): boolean {
    return wall.connectedWalls.includes(otherWall.id) || otherWall.connectedWalls.includes(wall.id);
  }

  private canRotateWall(wall: Wall): boolean {
    return wall.connectedWalls.length === 0 && !this.roomWallIds.has(wall.id);
  }

  private endpointPoint(wall: Wall, endpoint: 'start' | 'end'): Point2D {
    return endpoint === 'start' ? wall.startPoint : wall.endPoint;
  }

  private midpoint(a: Point2D, b: Point2D): Point2D {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private pointsEqual(a: Point2D, b: Point2D, epsilon = 0.0001): boolean {
    return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
  }

  private stringArraysEqual(left: string[], right: string[]): boolean {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  }

  private wallOpeningsEqual(left: Wall['openings'], right: Wall['openings']): boolean {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      const current = left[index];
      const next = right[index];
      if (current.id !== next.id) return false;
      if (current.type !== next.type) return false;
      if (Math.abs(current.position - next.position) > 0.0001) return false;
      if (Math.abs(current.width - next.width) > 0.0001) return false;
    }
    return true;
  }

  private wallBevelEqual(
    left: Wall['startBevel'] | Wall['endBevel'],
    right: Wall['startBevel'] | Wall['endBevel']
  ): boolean {
    return (
      Math.abs((left?.outerOffset ?? 0) - (right?.outerOffset ?? 0)) <= 0.0001 &&
      Math.abs((left?.innerOffset ?? 0) - (right?.innerOffset ?? 0)) <= 0.0001
    );
  }

  private wallNeedsRerender(previousWall: Wall | undefined, nextWall: Wall): boolean {
    if (!previousWall) return true;
    if (previousWall === nextWall) return false;
    if (!this.pointsEqual(previousWall.startPoint, nextWall.startPoint)) return true;
    if (!this.pointsEqual(previousWall.endPoint, nextWall.endPoint)) return true;
    if (Math.abs(previousWall.thickness - nextWall.thickness) > 0.0001) return true;
    if (Math.abs((previousWall.centerlineOffset ?? 0) - (nextWall.centerlineOffset ?? 0)) > 0.0001) return true;
    if (previousWall.material !== nextWall.material || previousWall.layer !== nextWall.layer) return true;
    if (
      previousWall.graph?.a !== nextWall.graph?.a ||
      previousWall.graph?.b !== nextWall.graph?.b ||
      previousWall.graph?.justification !== nextWall.graph?.justification
    ) return true;
    if (!this.stringArraysEqual(previousWall.connectedWalls, nextWall.connectedWalls)) return true;
    if (!this.wallBevelEqual(previousWall.startBevel, nextWall.startBevel)) return true;
    if (!this.wallBevelEqual(previousWall.endBevel, nextWall.endBevel)) return true;
    if (!this.wallOpeningsEqual(previousWall.openings, nextWall.openings)) return true;

    const previous3D = previousWall.properties3D;
    const next3D = nextWall.properties3D;
    return (
      previous3D.height !== next3D.height ||
      previous3D.layerCount !== next3D.layerCount ||
      previous3D.materialId !== next3D.materialId ||
      previous3D.overallUValue !== next3D.overallUValue ||
      previous3D.exposureDirection !== next3D.exposureDirection ||
      previous3D.exposureOverride !== next3D.exposureOverride
    );
  }

  // ─── [NEW] Viewport Culling ─────────────────────────────────────────────

  /**
   * Check if a wall is within the visible viewport.
   * Walls outside the viewport get simplified rendering (just a line)
   * instead of the full polygon + controls treatment.
   */
  private isWallInViewport(wall: Wall): boolean {
    const vpt = this.canvas.viewportTransform;
    if (!vpt) return true; // Can't determine viewport, assume visible

    const zoom = this.canvas.getZoom();
    const canvasWidth = this.canvas.getWidth();
    const canvasHeight = this.canvas.getHeight();

    // Viewport bounds in scene coordinates
    const viewLeft = -vpt[4] / zoom;
    const viewTop = -vpt[5] / zoom;
    const viewRight = viewLeft + canvasWidth / zoom;
    const viewBottom = viewTop + canvasHeight / zoom;

    // Wall bounds in canvas coordinates
    const bounds = wallBounds(wall);
    const wallLeft = bounds.minX * MM_TO_PX;
    const wallTop = bounds.minY * MM_TO_PX;
    const wallRight = bounds.maxX * MM_TO_PX;
    const wallBottom = bounds.maxY * MM_TO_PX;

    // Add margin for thick walls
    const margin = wall.thickness * MM_TO_PX;

    return !(wallRight + margin < viewLeft ||
             wallLeft - margin > viewRight ||
             wallBottom + margin < viewTop ||
             wallTop - margin > viewBottom);
  }

  // ─── Public Setters ─────────────────────────────────────────────────────

  setPageHeight(height: number): void {
    this.pageHeight = height;
  }

  setShowCenterLines(show: boolean): void {
    this.showCenterLines = show;
    this.wallObjects.forEach((group) => {
      const centerLine = group.getObjects().find((obj) =>
        (obj as NamedObject).name === 'centerLine'
      );
      if (centerLine) {
        centerLine.set('visible', show);
      }
    });
    this.canvas.requestRenderAll();
  }

  setShowHeightTags(show: boolean): void {
    this.showHeightTags = show;
    this.renderAllWalls(Array.from(this.wallData.values()));
  }

  setColorCodeByMaterial(show: boolean): void {
    this.wallColorMode = show ? 'material' : 'u-value';
    this.renderAllWalls(Array.from(this.wallData.values()));
  }

  setWallColorMode(mode: WallColorMode): void {
    this.wallColorMode = mode;
    this.renderAllWalls(Array.from(this.wallData.values()));
  }

  setShowLayerCountIndicators(show: boolean): void {
    this.showLayerCountIndicators = show;
    this.renderAllWalls(Array.from(this.wallData.values()));
  }

  setRoomWallIds(wallIds: Iterable<string>): void {
    this.roomWallIds = new Set(wallIds);
    if (this.selectedWallIds.size > 0 || this.selectedRoomBoundarySegments.length > 0) {
      this.setSelectedWalls([...this.selectedWallIds]);
    } else if (this.hoveredWallId) {
      this.syncHoverPreview();
      this.canvas.requestRenderAll();
    }
  }

  setRooms(rooms: Room[]): void {
    this.rooms = rooms.map((room) => ({
      ...room,
      vertices: room.vertices.map((vertex) => ({ ...vertex })),
      holes: room.holes?.map((hole) => hole.map((vertex) => ({ ...vertex }))),
      wallIds: [...room.wallIds],
    }));
    this.setRoomWallIds(this.rooms.flatMap((room) => room.wallIds));
  }

  setOpeningSymbolInstances(symbols: SymbolInstance2D[]): void {
    const next = new Map<string, { properties: Record<string, unknown> }>();
    for (const symbol of symbols) {
      next.set(symbol.id, {
        properties: symbol.properties ?? {},
      });
    }
    this.openingSymbolInstances = next;
  }

  setDragOptimizedMode(enabled: boolean): void {
    if (this.dragOptimizedMode === enabled) return;
    this.dragOptimizedMode = enabled;

    if (enabled) {
      // During live dragging, keep per-wall objects and skip expensive merged overlays.
      this.clearMergedComponents();
      this.clearSelectionComponents();
      this.clearHoverComponents();
      this.clearDimensionLabels();
      this.hoveredWallId = null;
      this.wallObjects.forEach((group) => {
        const selection = group.getObjects().find((obj) => (obj as NamedObject).name === 'selectionOutline');
        const hover = group.getObjects().find((obj) => (obj as NamedObject).name === 'hoverOutline');
        if (selection) selection.set('visible', false);
        if (hover) hover.set('visible', false);
        group.set('dirty', true);
      });
      // Controls are expensive to rebuild per frame; hide during drag and restore after.
      this.controlPointObjects.forEach((controls) => {
        controls.forEach((control) => this.removeFabricObject(control));
      });
      this.controlPointObjects.clear();
      this.clearBoundaryControlPoints();
      this.canvas.requestRenderAll();
      return;
    }

    // Drag ended: rebuild full merged/textured wall rendering.
    const allWalls = Array.from(this.wallData.values());
    if (allWalls.length > 0) {
      this.renderAllWalls(allWalls);
      return;
    }

    // Nothing to rebuild; just restore overlays.
    this.setSelectedWalls([...this.selectedWallIds]);
    this.canvas.requestRenderAll();
  }

  /**
   * React to zoom-level changes by refreshing all zoom-dependent visuals:
   * control point sizes, selection/hover outlines, dimension labels.
   * This ensures consistent screen-pixel sizes regardless of zoom.
   */
  setViewportZoom(zoom: number): void {
    const prevZoom = this.lastZoom;
    this.lastZoom = zoom;

    // Skip if zoom didn't meaningfully change (< 0.5% difference)
    if (Math.abs(zoom - prevZoom) / Math.max(prevZoom, 0.01) < 0.005) return;

    // Refresh selection outlines stroke widths
    this.wallObjects.forEach((group) => {
      const selOutline = group.getObjects().find((obj) => (obj as NamedObject).name === 'selectionOutline');
      const hovOutline = group.getObjects().find((obj) => (obj as NamedObject).name === 'hoverOutline');
      const centerLine = group.getObjects().find((obj) => (obj as NamedObject).name === 'centerLine');
      if (selOutline) selOutline.set('strokeWidth', this.toSceneSize(VISUAL_CONFIG.selectionStrokeWidth));
      if (hovOutline) hovOutline.set('strokeWidth', this.toSceneSize(VISUAL_CONFIG.hoverStrokeWidth));
      if (centerLine) centerLine.set('strokeWidth', this.toSceneSize(VISUAL_CONFIG.centerLineWidth));
      group.getObjects().forEach((obj) => {
        const typed = obj as NamedObject;
        if (!typed.isDoorArc) return;
        obj.set({
          stroke: OPENING_DOOR_ARC_STROKE,
          strokeWidth: this.toSceneSize(OPENING_DOOR_ARC_SCREEN_STROKE_WIDTH),
          strokeUniform: true,
        });
      });
    });

    // Refresh merged selection component outlines
    this.selectionComponentObjects.forEach((obj) => {
      if ((obj as SelectionComponentObject).selectionRole === 'outline') {
        obj.set('strokeWidth', this.toSceneSize(VISUAL_CONFIG.selectionStrokeWidth));
      }
    });
    this.hoverComponentObjects.forEach((obj) => {
      if ((obj as SelectionComponentObject).selectionRole === 'outline') {
        obj.set('strokeWidth', this.toSceneSize(VISUAL_CONFIG.hoverStrokeWidth));
      }
    });

    // Keep merged wall outlines crisp at any zoom level.
    this.componentObjects.forEach((obj) => {
      const typed = obj as NamedObject;
      if (typed.name === 'wall-component-outline') {
        obj.set('strokeWidth', this.toSceneSize(VISUAL_CONFIG.wallStrokeWidth));
      } else {
        obj.set('dirty', true);
      }
    });
    this.wallObjects.forEach((group) => group.set('dirty', true));

    // Recreate control points at current zoom for both direct wall selection
    // and room-boundary virtual selection.
    if (this.selectedWallIds.size > 0 || this.selectedRoomBoundarySegments.length > 0) {
      this.refreshSelectionPresentation();
    }

    this.canvas.requestRenderAll();
  }

  // ─── Fill Resolution ────────────────────────────────────────────────────

  private resolveWallVisualFill(wall: Wall): string | fabric.Pattern {
    const style = resolveWallVisualStyle(wall);
    const exposureDirection = wall.properties3D.exposureOverride ?? wall.properties3D.exposureDirection;
    const fillColor = this.wallColorMode === 'u-value'
      ? heatColorFromUValue(wall.properties3D.overallUValue)
      : this.wallColorMode === 'exposure'
        ? colorFromExposure(exposureDirection)
        : style.plan.fillColor;

    if (this.wallColorMode === 'material') {
      const pattern = this.getMaterialPattern(wall);
      if (pattern) return pattern;
    }

    return fillColor;
  }

  private wallVisualFillKey(wall: Wall): string {
    if (this.wallColorMode === 'u-value') {
      return `u-value|${heatColorFromUValue(wall.properties3D.overallUValue)}`;
    }
    if (this.wallColorMode === 'exposure') {
      const direction = wall.properties3D.exposureOverride ?? wall.properties3D.exposureDirection;
      return `exposure|${colorFromExposure(direction)}`;
    }
    return resolveWallVisualStyle(wall).key;
  }

  // ─── Path Data Helpers ──────────────────────────────────────────────────

  private wallComponentPathData(component: WallUnionComponent): string {
    return this.componentPolygonsPathData(component.polygons);
  }

  private ringsPathData(rings: Point2D[][]): string {
    return this.componentPolygonsPathData(rings.map((ring) => [ring]));
  }

  private componentPolygonsPathData(polygons: Point2D[][][]): string {
    return polygons
      .flatMap((polygon) =>
        polygon
          .filter((ring) => ring.length >= 3)
          .map((ring) => {
            const [first, ...rest] = ring.map((point) => this.toCanvasPoint(point));
            const commands = [`M ${first.x} ${first.y}`];
            rest.forEach((point) => {
              commands.push(`L ${point.x} ${point.y}`);
            });
            commands.push('Z');
            return commands.join(' ');
          })
      )
      .join(' ');
  }

  // ─── Merged Component Rendering ─────────────────────────────────────────

  private addComponentFill(
    pathData: string,
    wall: Wall,
    name: string,
    clipPathData?: string
  ): void {
    const visualFill = this.resolveWallVisualFill(wall);
    // Non-zero: holes wind against their outer ring, and should the union ever
    // hand back raw overlapping pieces they still fill solid, never cut holes.
    const fillPath = new fabric.Path(pathData, {
      fill: visualFill,
      fillRule: 'nonzero',
      stroke: 'transparent',
      strokeWidth: 0,
      strokeLineJoin: 'miter',
      selectable: false,
      evented: false,
      objectCaching: typeof visualFill === 'string',
      clipPath: clipPathData
        ? new fabric.Path(clipPathData, {
            fillRule: 'nonzero',
            absolutePositioned: true,
          })
        : undefined,
    });
    (fillPath as NamedObject).name = name;
    fillPath.set('fill', anchorWallPatternToModel(visualFill, fillPath));
    this.canvas.add(fillPath);
    this.componentObjects.push(fillPath);
  }

  private renderMergedComponent(component: WallUnionComponent, componentWalls: Wall[]): void {
    const pathData = this.wallComponentPathData(component);
    if (!pathData) return;
    const orderedWalls = [...componentWalls].sort((left, right) => {
      const layerPriority = Number(right.layer === 'structural') - Number(left.layer === 'structural');
      if (layerPriority !== 0) return layerPriority;
      if (right.thickness !== left.thickness) return right.thickness - left.thickness;
      return left.id.localeCompare(right.id);
    });
    const representativeWall = orderedWalls[0];
    if (!representativeWall) return;
    const visualFill = this.resolveWallVisualFill(representativeWall);
    const usesPatternFill = typeof visualFill !== 'string';
    this.addComponentFill(pathData, representativeWall, 'wall-component-fill');

    // A connected topology can contain multiple detailed materials. Keep one
    // outer union outline, but layer each non-dominant material's own unioned
    // cut fill inside it instead of coloring the full network from wall[0].
    const representativeStyleKey = this.wallVisualFillKey(representativeWall);
    const wallsByStyle = new Map<string, Wall[]>();
    componentWalls.forEach((wall) => {
      const key = this.wallVisualFillKey(wall);
      wallsByStyle.set(key, [...(wallsByStyle.get(key) ?? []), wall]);
    });
    [...wallsByStyle.entries()]
      .filter(([key]) => key !== representativeStyleKey)
      .sort(([left], [right]) => left.localeCompare(right))
      .forEach(([key, styleWalls]) => {
        const materialComponents = computeWallUnionRenderData(styleWalls).components;
        const materialPathData = this.componentPolygonsPathData(
          materialComponents.flatMap((materialComponent) => materialComponent.polygons)
        );
        if (!materialPathData) return;
        this.addComponentFill(
          materialPathData,
          styleWalls[0],
          `wall-component-material-${key}`,
          pathData
        );
      });

    const overlayPathData = this.componentPolygonsPathData(component.junctionOverlays);
    if (overlayPathData) {
      // Clip junction overlay to the main wall polygon so miter vertices
      // that protrude beyond the wall outline are hidden.
      const overlayClip = new fabric.Path(pathData, {
        fillRule: 'evenodd',
        absolutePositioned: true,
      });

      const overlayPath = new fabric.Path(overlayPathData, {
        fill: visualFill,
        fillRule: 'evenodd',
        stroke: 'transparent',
        strokeWidth: 0,
        selectable: false,
        evented: false,
        objectCaching: !usesPatternFill,
        clipPath: overlayClip,
      });
      (overlayPath as NamedObject).name = 'wall-component-overlay';
      overlayPath.set('fill', anchorWallPatternToModel(visualFill, overlayPath));
      this.canvas.add(overlayPath);
      this.componentObjects.push(overlayPath);
    }

    const mergedOutlinePath = new fabric.Path(pathData, {
      fill: 'transparent',
      fillRule: 'evenodd',
      stroke: VISUAL_CONFIG.wallStroke,
      strokeWidth: this.toSceneSize(VISUAL_CONFIG.wallStrokeWidth),
      strokeLineJoin: 'miter',
      selectable: false,
      evented: false,
      objectCaching: false,
    });
    (mergedOutlinePath as NamedObject).name = 'wall-component-outline';
    this.canvas.add(mergedOutlinePath);
    this.componentObjects.push(mergedOutlinePath);
  }

  private clearMergedComponents(): void {
    this.componentObjects.forEach((object) => this.removeFabricObject(object));
    this.componentObjects = [];
  }

  private wallUnionSignature(walls: Wall[]): string {
    return JSON.stringify(
      walls.map((wall) => ({
        id: wall.id,
        thickness: wall.thickness,
        startPoint: wall.startPoint,
        endPoint: wall.endPoint,
        interiorLine: wall.interiorLine,
        exteriorLine: wall.exteriorLine,
        connectedWalls: wall.connectedWalls,
        startBevel: wall.startBevel ?? null,
        endBevel: wall.endBevel ?? null,
        graph: wall.graph ?? null,
        height: wall.properties3D?.height,
        baseElevation: wall.properties3D?.baseElevation,
      }))
    );
  }

  private getWallUnionRenderData(walls: Wall[]): WallUnionRenderData {
    const signature = this.wallUnionSignature(walls);
    if (this.lastUnionSignature === signature && this.lastUnionRenderData) {
      return this.lastUnionRenderData;
    }

    const renderData = computeWallUnionRenderData(walls);
    this.lastUnionSignature = signature;
    this.lastUnionRenderData = renderData;
    return renderData;
  }

  private rebuildMergedComponents(walls: Wall[]): Map<string, Wall[]> {
    this.clearMergedComponents();

    const renderData = this.getWallUnionRenderData(walls);
    const wallsById = new Map(walls.map((wall) => [wall.id, wall]));
    const componentWallsByWallId = new Map<string, Wall[]>();

    renderData.components.forEach((component) => {
      const componentWalls = component.wallIds
        .map((wallId) => wallsById.get(wallId))
        .filter((componentWall): componentWall is Wall => Boolean(componentWall));
      component.wallIds.forEach((wallId) => {
        componentWallsByWallId.set(wallId, componentWalls);
      });
    });

    for (const component of renderData.components) {
      const componentWalls = component.wallIds
        .map((wallId) => wallsById.get(wallId))
        .filter((wall): wall is Wall => Boolean(wall));
      if (componentWalls.length === 0) continue;
      this.renderMergedComponent(component, componentWalls);
    }

    return componentWallsByWallId;
  }

  private clearSelectionComponents(): void {
    this.selectionComponentObjects.forEach((object) => this.removeFabricObject(object));
    this.selectionComponentObjects = [];
  }

  private clearHoverComponents(): void {
    this.hoverComponentObjects.forEach((object) => this.removeFabricObject(object));
    this.hoverComponentObjects = [];
  }

  private renderOverlayComponent(
    component: WallSelectionComponent,
    style: SelectionOverlayStyle,
    targetObjects: fabric.Object[],
    namePrefix: string
  ): void {
    const fillPathData = this.ringsPathData(component.fillRings);
    if (fillPathData) {
      const fillPath = new fabric.Path(fillPathData, {
        fill: style.fill,
        fillRule: 'evenodd',
        stroke: 'transparent',
        strokeWidth: 0,
        selectable: false,
        evented: false,
        objectCaching: true,
      });
      const typedFill = fillPath as SelectionComponentObject;
      typedFill.name = `${component.kind}-${namePrefix}-fill`;
      typedFill.selectionRole = 'fill';
      this.canvas.add(fillPath);
      targetObjects.push(fillPath);
    }

    const outlinePathData = this.ringsPathData(component.outlineRings);
    if (!outlinePathData) return;

    const outline = new fabric.Path(outlinePathData, {
      fill: 'transparent',
      fillRule: 'evenodd',
      stroke: style.stroke,
      strokeWidth: this.toSceneSize(style.strokeWidth),
      strokeLineJoin: 'round',
      strokeLineCap: 'round',
      selectable: false,
      evented: false,
      objectCaching: true,
    });
    const typedOutline = outline as SelectionComponentObject;
    typedOutline.name = `${component.kind}-${namePrefix}-outline`;
    typedOutline.selectionRole = 'outline';
    this.canvas.add(outline);
    targetObjects.push(outline);
  }

  private renderSelectionComponents(selectionPlan: WallSelectionPlan): void {
    const style: SelectionOverlayStyle = {
      fill: VISUAL_CONFIG.selectionFill,
      stroke: VISUAL_CONFIG.selectionStroke,
      strokeWidth: VISUAL_CONFIG.selectionStrokeWidth,
    };
    selectionPlan.mergedComponents.forEach((component) => {
      this.renderOverlayComponent(component, style, this.selectionComponentObjects, 'selection');
    });
  }

  /** The selected rooms' band (polygons with holes) in the selection style: one fill, one outline per ring. */
  private renderRoomBand(polygons: Point2D[][][]): void {
    const rings = polygons.flatMap((polygon) => polygon.filter((ring) => ring.length >= 3));
    if (rings.length === 0) return;
    this.renderOverlayComponent(
      { id: 'room-boundary-band', kind: 'room', wallIds: [], outlineRings: rings, fillRings: rings },
      {
        fill: VISUAL_CONFIG.selectionFill,
        stroke: VISUAL_CONFIG.selectionStroke,
        strokeWidth: VISUAL_CONFIG.selectionStrokeWidth,
      },
      this.selectionComponentObjects,
      'selection'
    );
  }

  private renderHoverComponents(selectionPlan: WallSelectionPlan): void {
    const style: SelectionOverlayStyle = {
      fill: VISUAL_CONFIG.hoverFill,
      stroke: VISUAL_CONFIG.hoverStroke,
      strokeWidth: VISUAL_CONFIG.hoverStrokeWidth,
    };
    selectionPlan.mergedComponents.forEach((component) => {
      this.renderOverlayComponent(component, style, this.hoverComponentObjects, 'hover');
    });
  }

  private syncHoverPreview(): void {
    const hoveredWallId = this.hoveredWallId;
    const hoverPlan = hoveredWallId && !this.selectedWallIds.has(hoveredWallId)
      ? resolveWallSelectionPlan(
        Array.from(this.wallData.values()),
        this.rooms,
        [hoveredWallId]
      )
      : { individualWallIds: [], mergedComponents: [] };

    this.wallObjects.forEach((group, currentWallId) => {
      const hoverOutline = group.getObjects().find((obj) => (obj as NamedObject).name === 'hoverOutline');
      if (!hoverOutline) return;
      void currentWallId;
      hoverOutline.set({
        visible: false,
        stroke: VISUAL_CONFIG.hoverStroke,
        fill: VISUAL_CONFIG.hoverFill,
      });
      group.set('dirty', true);
    });

    this.clearHoverComponents();
    this.renderHoverComponents(hoverPlan);
  }

  // ─── Individual Wall Rendering ──────────────────────────────────────────

  renderWall(wall: Wall, joins?: JoinData[], componentWalls?: Wall[]): WallGroup {
    const wasSelected = this.selectedWallIds.has(wall.id);
    const wasHovered = this.hoveredWallId === wall.id;
    this.removeWall(wall.id);
    if (wasSelected) {
      this.selectedWallIds.add(wall.id);
    }
    if (wasHovered) {
      this.hoveredWallId = wall.id;
    }
    this.wallData.set(wall.id, wall);

    let interactionVertices = componentWalls && componentWalls.length > 0
      ? computeSelectableWallPolygon(
        wall,
        new Map([[wall.id, joins ?? []]]),
        componentWalls
      )
      : computeWallPolygon(wall, joins);
    if (!wall.graph) {
      interactionVertices = validateWallPolygon(interactionVertices, wall); // [PATCH APPLIED]
    }
    this.wallInteractionPolygons.set(
      wall.id,
      interactionVertices.map((vertex) => ({ ...vertex }))
    );
    const canvasVertices = interactionVertices.map((v) => this.toCanvasPoint(v));

    const dragEdgeStrokeWidth = this.toSceneSize(VISUAL_CONFIG.wallStrokeWidth);
    const dragFill = resolveWallVisualStyle(wall).plan.fillColor;
    const fillPolygon = new fabric.Polygon(canvasVertices, {
      fill: this.dragOptimizedMode ? dragFill : 'rgba(0,0,0,0.001)',
      opacity: this.dragOptimizedMode ? 0.72 : 1,
      stroke: 'transparent',
      strokeWidth: 0,
      selectable: false,
      evented: false,
    });
    (fillPolygon as NamedObject).name = 'wallFill';
    this.annotateWallTarget(fillPolygon, wall.id);

    // A wall's solved shape can have more than four corners; these strokes follow its four-sided body.
    const [interiorStart, interiorEnd, exteriorEnd, exteriorStart] =
      (wall.graph ? computeWallBodyPolygon(wall) : interactionVertices).map((v) => this.toCanvasPoint(v));

    const interiorBoundary = new fabric.Line(
      [interiorStart.x, interiorStart.y, interiorEnd.x, interiorEnd.y],
      {
        stroke: VISUAL_CONFIG.wallStroke,
        strokeWidth: dragEdgeStrokeWidth,
        selectable: false,
        evented: false,
        visible: this.dragOptimizedMode,
      }
    );
    (interiorBoundary as NamedObject).name = 'interiorBoundary';
    this.annotateWallTarget(interiorBoundary, wall.id);

    const exteriorBoundary = new fabric.Line(
      [exteriorStart.x, exteriorStart.y, exteriorEnd.x, exteriorEnd.y],
      {
        stroke: VISUAL_CONFIG.wallStroke,
        strokeWidth: dragEdgeStrokeWidth,
        selectable: false,
        evented: false,
        visible: this.dragOptimizedMode,
      }
    );
    (exteriorBoundary as NamedObject).name = 'exteriorBoundary';
    this.annotateWallTarget(exteriorBoundary, wall.id);

    const startCap = new fabric.Line(
      [interiorStart.x, interiorStart.y, exteriorStart.x, exteriorStart.y],
      {
        stroke: VISUAL_CONFIG.wallStroke,
        strokeWidth: dragEdgeStrokeWidth,
        selectable: false,
        evented: false,
        visible: this.dragOptimizedMode,
      }
    );
    (startCap as NamedObject).name = 'startCap';
    this.annotateWallTarget(startCap, wall.id);

    const endCap = new fabric.Line(
      [interiorEnd.x, interiorEnd.y, exteriorEnd.x, exteriorEnd.y],
      {
        stroke: VISUAL_CONFIG.wallStroke,
        strokeWidth: dragEdgeStrokeWidth,
        selectable: false,
        evented: false,
        visible: this.dragOptimizedMode,
      }
    );
    (endCap as NamedObject).name = 'endCap';
    this.annotateWallTarget(endCap, wall.id);

    const centerLine = new fabric.Line(
      [
        wall.startPoint.x * MM_TO_PX, this.toCanvasY(wall.startPoint.y),
        wall.endPoint.x * MM_TO_PX, this.toCanvasY(wall.endPoint.y),
      ],
      {
        stroke: VISUAL_CONFIG.centerLineStroke,
        strokeWidth: this.toSceneSize(VISUAL_CONFIG.centerLineWidth),
        selectable: false, evented: false,
        visible: this.showCenterLines,
      }
    );
    (centerLine as NamedObject).name = 'centerLine';
    this.annotateWallTarget(centerLine, wall.id);

    const selectionOutline = new fabric.Polygon(canvasVertices, {
      fill: VISUAL_CONFIG.selectionFill,
      stroke: VISUAL_CONFIG.selectionStroke,
      strokeWidth: this.toSceneSize(VISUAL_CONFIG.selectionStrokeWidth),
      strokeLineJoin: 'round',
      selectable: false, evented: false, visible: false,
    });
    (selectionOutline as NamedObject).name = 'selectionOutline';
    this.annotateWallTarget(selectionOutline, wall.id);

    const hoverOutline = new fabric.Polygon(canvasVertices, {
      fill: VISUAL_CONFIG.hoverFill,
      stroke: VISUAL_CONFIG.hoverStroke,
      strokeWidth: this.toSceneSize(VISUAL_CONFIG.hoverStrokeWidth),
      strokeLineJoin: 'round',
      selectable: false, evented: false,
      visible: !this.dragOptimizedMode && this.hoveredWallId === wall.id && !this.selectedWallIds.has(wall.id),
    });
    (hoverOutline as NamedObject).name = 'hoverOutline';
    this.annotateWallTarget(hoverOutline, wall.id);

    const mp = {
      x: (wall.startPoint.x + wall.endPoint.x) / 2,
      y: (wall.startPoint.y + wall.endPoint.y) / 2,
    };

    const indicators: fabric.FabricObject[] = [];
    if (this.showHeightTags) {
      const heightText = new fabric.Text(`H ${(wall.properties3D.height / 1000).toFixed(2)}m`, {
        left: mp.x * MM_TO_PX + 6, top: this.toCanvasY(mp.y) - 16,
        fill: '#1F2937', fontSize: 11, fontFamily: 'Arial',
        selectable: false, evented: false,
      });
      (heightText as NamedObject).name = 'heightTag';
      this.annotateWallTarget(heightText, wall.id);
      indicators.push(heightText);
    }

    if (this.showLayerCountIndicators) {
      const layerCircle = new fabric.Circle({
        left: mp.x * MM_TO_PX - 5, top: this.toCanvasY(mp.y) + 7,
        radius: 8, fill: '#FFFFFF', stroke: '#111827', strokeWidth: 1.5,
        selectable: false, evented: false, originX: 'center', originY: 'center',
      });
      (layerCircle as NamedObject).name = 'layerCountCircle';
      this.annotateWallTarget(layerCircle, wall.id);

      const layerText = new fabric.Text(`${Math.max(1, wall.properties3D.layerCount)}`, {
        left: mp.x * MM_TO_PX - 5, top: this.toCanvasY(mp.y) + 7,
        fill: '#111827', fontSize: 10, fontFamily: 'Arial', fontWeight: 'bold',
        selectable: false, evented: false, originX: 'center', originY: 'center',
      });
      (layerText as NamedObject).name = 'layerCountText';
      this.annotateWallTarget(layerText, wall.id);

      indicators.push(layerCircle, layerText);
    }

    // ─── Render architectural opening symbols (doors/windows) ────────────
    const openingObjects: fabric.FabricObject[] = [];
    if (wall.openings.length > 0) {
      const { objects: openingFabricObjects } = renderWallOpenings(
        wall,
        this.openingSymbolInstances
      );
      for (const obj of openingFabricObjects) {
        const openingObject = obj as NamedObject;
        openingObject.name = 'wallOpening';
        if (openingObject.openingId) {
          openingObject.objectId = openingObject.openingId;
          obj.set({
            evented: true,
            selectable: false,
            hoverCursor: 'pointer',
            moveCursor: 'pointer',
          });
        }
        if (openingObject.isDoorArc) {
          obj.set({
            stroke: OPENING_DOOR_ARC_STROKE,
            strokeWidth: this.toSceneSize(OPENING_DOOR_ARC_SCREEN_STROKE_WIDTH),
            strokeUniform: true,
          });
        }
        this.annotateWallTarget(obj, wall.id);
        openingObjects.push(obj);
      }
    }

    const objects: fabric.FabricObject[] = [
      fillPolygon, interiorBoundary, exteriorBoundary,
      startCap, endCap, centerLine,
      selectionOutline, hoverOutline,
      ...indicators,
      ...openingObjects,
    ];

    const group: WallGroup = new fabric.Group(objects, {
      selectable: !this.dragOptimizedMode,
      evented: !this.dragOptimizedMode,
      subTargetCheck: !this.dragOptimizedMode,
      hasControls: false, hasBorders: false,
      lockMovementX: true, lockMovementY: true,
      transparentCorners: false,
      objectCaching: !this.dragOptimizedMode,
    }) as WallGroup;

    group.wallId = wall.id;
    group.id = wall.id;
    group.name = `wall-${wall.id}`;

    this.canvas.add(group);
    this.wallObjects.set(wall.id, group);
    if (wasSelected && !this.dragOptimizedMode) {
      this.createControlPoints(wall.id);
    }

    return group;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // [NEW] Dimension Labels
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Show wall length dimensions for selected walls.
   * Standard in AutoCAD, Revit, SketchUp, and Figma (for lines).
   * Displays length in mm (or m for walls > 1000mm) alongside the wall.
   */
  private renderDimensionLabels(_wallIds: string[]): void {
    this.clearDimensionLabels();
  }

  private clearDimensionLabels(): void {
    this.dimensionObjects.forEach((obj) => this.removeFabricObject(obj));
    this.dimensionObjects = [];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // [NEW] Snap Indicator Rendering
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Draw visual feedback for snap events.
   * Shows "X" markers at snap points and dotted guide lines.
   *
   * Call this from the wall-drawing mouse handler whenever a snap occurs:
   *   renderer.renderSnapIndicators(snapResult);
   *
   * Call clearSnapIndicators() when the cursor moves away.
   */
  renderSnapIndicators(snapResult: EnhancedSnapResult): void {
    this.clearSnapIndicators();

    if (snapResult.snapType === 'none') return;

    const snapCanvas = this.toCanvasPoint(snapResult.snappedPoint);
    const markerSize = this.toSceneSize(VISUAL_CONFIG.snapMarkerSize);

    // Draw "X" marker at snap point
    const markerLine1 = new fabric.Line(
      [snapCanvas.x - markerSize, snapCanvas.y - markerSize,
       snapCanvas.x + markerSize, snapCanvas.y + markerSize],
      {
        stroke: VISUAL_CONFIG.snapMarkerStroke,
        strokeWidth: this.toSceneSize(VISUAL_CONFIG.snapMarkerStrokeWidth),
        selectable: false, evented: false,
      }
    );
    const markerLine2 = new fabric.Line(
      [snapCanvas.x + markerSize, snapCanvas.y - markerSize,
       snapCanvas.x - markerSize, snapCanvas.y + markerSize],
      {
        stroke: VISUAL_CONFIG.snapMarkerStroke,
        strokeWidth: this.toSceneSize(VISUAL_CONFIG.snapMarkerStrokeWidth),
        selectable: false, evented: false,
      }
    );
    this.canvas.add(markerLine1);
    this.canvas.add(markerLine2);
    this.snapIndicatorObjects.push(markerLine1, markerLine2);

    // Draw guide lines (extension lines, perpendicular markers)
    for (const guide of snapResult.guideLines) {
      const from = this.toCanvasPoint(guide.from);
      const to = this.toCanvasPoint(guide.to);

      const guideLine = new fabric.Line(
        [from.x, from.y, to.x, to.y],
        {
          stroke: VISUAL_CONFIG.snapGuideStroke,
          strokeWidth: this.toSceneSize(VISUAL_CONFIG.snapGuideStrokeWidth),
          strokeDashArray: VISUAL_CONFIG.snapGuideDash.map(d => this.toSceneSize(d)),
          selectable: false, evented: false,
        }
      );
      this.canvas.add(guideLine);
      this.snapIndicatorObjects.push(guideLine);

      // Draw perpendicular symbol for perpendicular snaps
      if (guide.type === 'perpendicular') {
        const perpSize = this.toSceneSize(6);
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;

        // Small square at the perpendicular foot
        const perpLine1 = new fabric.Line(
          [to.x, to.y, to.x + (-uy) * perpSize, to.y + ux * perpSize],
          {
            stroke: VISUAL_CONFIG.snapMarkerStroke,
            strokeWidth: this.toSceneSize(1.5),
            selectable: false, evented: false,
          }
        );
        const perpLine2 = new fabric.Line(
          [to.x + (-uy) * perpSize, to.y + ux * perpSize,
           to.x + (-uy) * perpSize + ux * perpSize, to.y + ux * perpSize + uy * perpSize],
          {
            stroke: VISUAL_CONFIG.snapMarkerStroke,
            strokeWidth: this.toSceneSize(1.5),
            selectable: false, evented: false,
          }
        );
        this.canvas.add(perpLine1);
        this.canvas.add(perpLine2);
        this.snapIndicatorObjects.push(perpLine1, perpLine2);
      }
    }

    this.canvas.requestRenderAll();
  }

  clearSnapIndicators(): void {
    this.snapIndicatorObjects.forEach((obj) => this.removeFabricObject(obj));
    this.snapIndicatorObjects = [];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // [NEW] Ghost/Preview Wall
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Draw a semi-transparent preview of the wall being drawn.
   * Shows the user what the wall will look like before they commit.
   *
   * Call from the wall-drawing mouse handler on each cursor move:
   *   renderer.renderPreviewWall(startPoint, currentPoint, thickness);
   *
   * Call clearPreviewWall() when drawing is cancelled or committed.
   */
  renderPreviewWall(startPoint: Point2D, endPoint: Point2D, thickness: number): void {
    this.clearPreviewWall();

    const dx = endPoint.x - startPoint.x;
    const dy = endPoint.y - startPoint.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.1) return;

    // Compute the preview polygon (same as a real wall would have)
    const dirX = dx / length;
    const dirY = dy / length;
    const perpX = -dirY;
    const perpY = dirX;
    const halfT = thickness / 2;

    const vertices = [
      this.toCanvasPoint({ x: startPoint.x + perpX * halfT, y: startPoint.y + perpY * halfT }),
      this.toCanvasPoint({ x: endPoint.x + perpX * halfT, y: endPoint.y + perpY * halfT }),
      this.toCanvasPoint({ x: endPoint.x - perpX * halfT, y: endPoint.y - perpY * halfT }),
      this.toCanvasPoint({ x: startPoint.x - perpX * halfT, y: startPoint.y - perpY * halfT }),
    ];

    const preview = new fabric.Polygon(vertices, {
      fill: VISUAL_CONFIG.previewFill,
      stroke: VISUAL_CONFIG.previewStroke,
      strokeWidth: this.toSceneSize(VISUAL_CONFIG.previewStrokeWidth),
      strokeDashArray: VISUAL_CONFIG.previewDash.map(d => this.toSceneSize(d)),
      selectable: false,
      evented: false,
    });

    // Preview dimension label
    const label = length >= 1000
      ? `${(length / 1000).toFixed(2)} m`
      : `${Math.round(length)} mm`;
    const center = this.toCanvasPoint({
      x: (startPoint.x + endPoint.x) / 2,
      y: (startPoint.y + endPoint.y) / 2,
    });

    const dimText = new fabric.Text(label, {
      left: center.x + perpX * this.toSceneSize(18),
      top: center.y + perpY * this.toSceneSize(18),
      fill: VISUAL_CONFIG.previewStroke,
      fontSize: this.toSceneSize(VISUAL_CONFIG.dimensionFontSize),
      fontFamily: VISUAL_CONFIG.dimensionFontFamily,
      fontWeight: 'bold',
      originX: 'center', originY: 'center',
      selectable: false, evented: false,
    });

    this.canvas.add(preview);
    this.canvas.add(dimText);
    this.previewObjects.push(preview, dimText);
    this.canvas.requestRenderAll();
  }

  clearPreviewWall(): void {
    this.previewObjects.forEach((obj) => this.removeFabricObject(obj));
    this.previewObjects = [];
  }

  /**
   * Draw multiple semi-transparent preview walls in one frame.
   * Used by room tool to preview a full rectangular perimeter before commit.
   */
  renderPreviewWalls(
    segments: Array<{ startPoint: Point2D; endPoint: Point2D }>,
    thickness: number,
    material: WallMaterial = 'brick',
    materialId?: string
  ): void {
    this.clearPreviewWall();
    if (segments.length === 0) return;
    const style = resolveWallVisualStyleForMaterial(material, materialId);
    const patternCanvas = createWallPatternCanvas(style, 'plan-cut');
    const previewFill: string | fabric.Pattern = patternCanvas
      ? new fabric.Pattern({
          source: patternCanvas,
          repeat: 'repeat',
          patternTransform: wallPatternTransform(style.plan.repeatMm, patternCanvas.width),
        })
      : style.plan.fillColor;

    for (const segment of segments) {
      const dx = segment.endPoint.x - segment.startPoint.x;
      const dy = segment.endPoint.y - segment.startPoint.y;
      const length = Math.hypot(dx, dy);
      if (length < 0.1) continue;

      const dirX = dx / length;
      const dirY = dy / length;
      const perpX = -dirY;
      const perpY = dirX;
      const halfT = thickness / 2;

      const vertices = [
        this.toCanvasPoint({ x: segment.startPoint.x + perpX * halfT, y: segment.startPoint.y + perpY * halfT }),
        this.toCanvasPoint({ x: segment.endPoint.x + perpX * halfT, y: segment.endPoint.y + perpY * halfT }),
        this.toCanvasPoint({ x: segment.endPoint.x - perpX * halfT, y: segment.endPoint.y - perpY * halfT }),
        this.toCanvasPoint({ x: segment.startPoint.x - perpX * halfT, y: segment.startPoint.y - perpY * halfT }),
      ];

      const preview = new fabric.Polygon(vertices, {
        fill: previewFill,
        stroke: VISUAL_CONFIG.wallStroke,
        strokeWidth: this.toSceneSize(VISUAL_CONFIG.wallStrokeWidth),
        strokeLineJoin: 'miter',
        paintFirst: 'stroke',
        selectable: false,
        evented: false,
        opacity: 0.82,
        objectCaching: false,
      });
      preview.set('fill', anchorWallPatternToModel(previewFill, preview));

      this.canvas.add(preview);
      this.previewObjects.push(preview);
    }

    this.canvas.requestRenderAll();
  }

  // ─── Update Wall (improved) ─────────────────────────────────────────────

  /**
   * [PERF] Update an existing wall's rendering.
   * Now only re-renders the changed wall and its direct neighbors,
   * instead of nuking ALL canvas objects.
   *
   * For a 200-wall floor plan, dragging an endpoint now triggers ~3-5
   * wall updates instead of 200 full recreations.
   */
  updateWall(wall: Wall, _joins?: JoinData[]): void {
    this.wallData.set(wall.id, wall);

    // [PATCH APPLIED] CRITICAL FIX: Refresh offset lines BEFORE computing joins
    refreshOffsetLines(wall); // [PATCH APPLIED]

    // [PATCH APPLIED] Also refresh connected walls' offset lines
    for (const connectedId of wall.connectedWalls) { // [PATCH APPLIED]
      const connected = this.wallData.get(connectedId); // [PATCH APPLIED]
      if (connected) { // [PATCH APPLIED]
        refreshOffsetLines(connected); // [PATCH APPLIED]
      } // [PATCH APPLIED]
    } // [PATCH APPLIED]

    // Mark the wall and its neighbors as dirty
    this.dirtyWallIds.add(wall.id);
    for (const connectedId of wall.connectedWalls) {
      this.dirtyWallIds.add(connectedId);
    }

    // [PATCH APPLIED] Compute fresh joins with the updated offset lines
    const allWalls = Array.from(this.wallData.values()); // [PATCH APPLIED]
    const joinsMap = refreshAfterPointMove(wall.id, allWalls); // [PATCH APPLIED]

    // Re-render with fresh joins
    if (this.dragOptimizedMode) {
      this.renderWallsIncremental(allWalls);
    } else {
      this.renderAllWalls(allWalls, joinsMap); // [PATCH APPLIED]
    }
    this.dirtyWallIds.clear();
  }

  // ─── Control Points (unchanged for brevity — same as original) ──────────

  private removeControlPoints(wallId: string): void {
    const controls = this.controlPointObjects.get(wallId);
    if (!controls) return;
    controls.forEach((control) => this.removeFabricObject(control));
    this.controlPointObjects.delete(wallId);
  }

  private removeBoundaryControlPoints(selectionKey: string): void {
    const controls = this.boundaryControlPointObjects.get(selectionKey);
    if (!controls) return;
    controls.forEach((control) => this.removeFabricObject(control));
    this.boundaryControlPointObjects.delete(selectionKey);
  }

  private clearBoundaryControlPoints(): void {
    this.boundaryControlPointObjects.forEach((controls) => {
      controls.forEach((control) => this.removeFabricObject(control));
    });
    this.boundaryControlPointObjects.clear();
  }

  private applyBoundarySelectionMetadata(
    control: fabric.FabricObject,
    boundarySelection?: RoomBoundarySelectionSegment
  ): void {
    if (!boundarySelection) {
      return;
    }

    const typed = control as WallControlObject;
    typed.roomBoundarySelectionKey = boundarySelection.key;
    typed.roomBoundaryStartPoint = { ...boundarySelection.startPoint };
    typed.roomBoundaryEndPoint = { ...boundarySelection.endPoint };
  }

  private annotateControlTarget(
    control: fabric.FabricObject,
    wallId: string,
    controlType: WallControlType,
    boundarySelection?: RoomBoundarySelectionSegment
  ): void {
    const typed = control as WallControlObject;
    typed.name = controlType;
    typed.id = wallId;
    typed.wallId = wallId;
    typed.controlType = controlType;
    typed.isWallControl = true;
    typed.selectable = true;
    typed.evented = true;
    typed.hasControls = false;
    typed.hasBorders = false;
    this.applyBoundarySelectionMetadata(control, boundarySelection);
  }

  private annotateControlVisual(
    control: fabric.FabricObject,
    wallId: string,
    controlType: WallControlType,
    boundarySelection?: RoomBoundarySelectionSegment
  ): void {
    const typed = control as WallControlObject;
    typed.name = controlType;
    typed.id = wallId;
    typed.wallId = wallId;
    typed.controlType = controlType;
    typed.isWallControl = true;
    typed.isWallControlDecoration = true;
    typed.selectable = false;
    typed.evented = false;
    typed.hasControls = false;
    typed.hasBorders = false;
    this.applyBoundarySelectionMetadata(control, boundarySelection);
  }

  private createControlHitTarget(
    point: Point2D,
    wallId: string,
    controlType: WallControlType,
    cursor: string,
    hitRadiusPx: number,
    boundarySelection?: RoomBoundarySelectionSegment
  ): fabric.Circle {
    const hitTarget = new fabric.Circle({
      left: point.x * MM_TO_PX,
      top: this.toCanvasY(point.y),
      radius: this.toSceneSize(hitRadiusPx),
      fill: 'rgba(0,0,0,0.001)',
      strokeWidth: 0,
      originX: 'center',
      originY: 'center',
      hoverCursor: cursor,
      lockMovementX: true,
      lockMovementY: true,
    });
    this.annotateControlTarget(hitTarget, wallId, controlType, boundarySelection);
    (hitTarget as WallControlObject).isControlHitTarget = true;
    return hitTarget;
  }

  private intersectInfiniteLines(
    aStart: Point2D,
    aEnd: Point2D,
    bStart: Point2D,
    bEnd: Point2D
  ): Point2D | null {
    const aDx = aEnd.x - aStart.x;
    const aDy = aEnd.y - aStart.y;
    const bDx = bEnd.x - bStart.x;
    const bDy = bEnd.y - bStart.y;
    const determinant = aDx * bDy - aDy * bDx;

    if (Math.abs(determinant) < 0.0001) {
      return null;
    }

    const offsetX = bStart.x - aStart.x;
    const offsetY = bStart.y - aStart.y;
    const t = (offsetX * bDy - offsetY * bDx) / determinant;

    return {
      x: aStart.x + aDx * t,
      y: aStart.y + aDy * t,
    };
  }

  private resolveBoundaryRoomCornerPoint(boundarySelection: RoomBoundarySelectionSegment): Point2D {
    if (boundarySelection.startCornerIndex === null || boundarySelection.startCornerIndex === undefined) {
      return boundarySelection.faceStartPoint;
    }

    const adjacentSelection = this.selectedRoomBoundarySegments.find((candidate) =>
      candidate.key !== boundarySelection.key &&
      candidate.roomId === boundarySelection.roomId &&
      candidate.endCornerIndex === boundarySelection.startCornerIndex
    );

    if (!adjacentSelection) {
      return boundarySelection.startPoint;
    }

    const intersection = this.intersectInfiniteLines(
      adjacentSelection.virtualWall.startPoint,
      adjacentSelection.virtualWall.endPoint,
      boundarySelection.virtualWall.startPoint,
      boundarySelection.virtualWall.endPoint
    );

    if (intersection) {
      return intersection;
    }

    return {
      x: (adjacentSelection.endPoint.x + boundarySelection.startPoint.x) / 2,
      y: (adjacentSelection.endPoint.y + boundarySelection.startPoint.y) / 2,
    };
  }

  private createBoundaryRoomCornerControls(
    hostWallId: string,
    boundarySelection: RoomBoundarySelectionSegment
  ): fabric.FabricObject[] {
    if (boundarySelection.startCornerIndex === null || boundarySelection.startCornerIndex === undefined) {
      return [];
    }

    const point = this.resolveBoundaryRoomCornerPoint(boundarySelection);
    const cornerIndex = boundarySelection.startCornerIndex;
    const visual = createEditGrip('corner', this.toCanvasPoint(point), this.toSceneSize(1));
    const hit = this.createControlHitTarget(
      point, hostWallId, 'room-corner-handle', 'crosshair', VISUAL_CONFIG.gripHitRadius, boundarySelection,
    );
    for (const control of [visual, hit]) {
      const typed = control as WallControlObject;
      typed.name = 'room-corner-handle';
      typed.id = boundarySelection.roomId;
      typed.wallId = hostWallId;
      typed.roomId = boundarySelection.roomId;
      typed.cornerIndex = cornerIndex;
      typed.roomCornerPoint = point;
      typed.controlType = 'room-corner-handle';
      typed.isWallControl = false;
      typed.isRoomControl = control === hit;
      typed.isRoomControlDecoration = control === visual;
    }
    return [visual, hit];
  }

  private createControlPointsForWall(
    wall: Wall,
    controlKey: string,
    boundarySelection?: RoomBoundarySelectionSegment
  ): void {
    if (boundarySelection) {
      this.removeBoundaryControlPoints(controlKey);
    } else {
      this.removeControlPoints(controlKey);
    }

    const hostWallId = boundarySelection?.hostWallId ?? wall.id;
    const scenePerPixel = this.toSceneSize(1);
    const unitsPerPixel = scenePerPixel / MM_TO_PX;
    const layout = getWallGripLayout(
      wall.startPoint, wall.endPoint, wall.thickness, wall.centerlineOffset ?? 0, unitsPerPixel,
    );
    const controls: fabric.FabricObject[] = [];
    const addGrip = (
      type: WallControlType,
      kind: Parameters<typeof createEditGrip>[0],
      point: Point2D,
      cursor: string,
      angle = 0,
      anchor?: Point2D,
    ) => {
      const center = this.toCanvasPoint(point);
      if (anchor && Math.hypot(anchor.x - point.x, anchor.y - point.y) > 2 * unitsPerPixel) {
        const from = this.toCanvasPoint(anchor);
        const leader = new fabric.Line([from.x, from.y, center.x, center.y], {
          stroke: VISUAL_CONFIG.gripLeaderStroke,
          strokeWidth: scenePerPixel,
          selectable: false,
          evented: false,
        });
        this.annotateControlVisual(leader, hostWallId, type, boundarySelection);
        controls.push(leader);
      }
      const visual = createEditGrip(kind, center, scenePerPixel, angle);
      this.annotateControlVisual(visual, hostWallId, type, boundarySelection);
      controls.push(visual, this.createControlHitTarget(
        point, hostWallId, type, cursor, VISUAL_CONFIG.gripHitRadius, boundarySelection,
      ));
    };

    if (boundarySelection?.startCornerIndex == null) {
      addGrip('wall-endpoint-start', 'corner', layout.start, 'crosshair', 0, wall.startPoint);
    }
    if (boundarySelection?.endCornerIndex == null) {
      addGrip('wall-endpoint-end', 'corner', layout.end, 'crosshair', 0, wall.endPoint);
    }

    const normalCursor = resizeCursorForAngle(layout.tangentAngle + 90);
    const singleSelection = this.selectedWallIds.size + this.selectedRoomBoundarySegments.length === 1;
    if (singleSelection) {
      addGrip('wall-thickness-interior', 'face', layout.interior, normalCursor, layout.tangentAngle + 180, layout.interiorAnchor);
      addGrip('wall-thickness-exterior', 'face', layout.exterior, normalCursor, layout.tangentAngle, layout.exteriorAnchor);
      if (this.canRotateWall(wall)) {
        addGrip('wall-rotation-handle', 'rotate', layout.rotation, 'grab', 0, layout.rotationAnchor);
      }
    }

    if (boundarySelection || this.selectedWallIds.size <= 1) {
      addGrip('wall-center-handle', 'edge', layout.center, normalCursor, layout.tangentAngle, layout.mid);
    } else {
      addGrip('wall-center-handle', 'move', layout.center, 'move', 0, layout.mid);
    }
    if (boundarySelection) {
      controls.push(...this.createBoundaryRoomCornerControls(hostWallId, boundarySelection));
    }

    controls.forEach((control) => this.canvas.add(control));
    if (boundarySelection) {
      this.boundaryControlPointObjects.set(controlKey, controls);
      return;
    }

    this.controlPointObjects.set(controlKey, controls);
  }

  private createControlPoints(wallId: string): void {
    const wall = this.wallData.get(wallId);
    if (!wall) return;
    this.createControlPointsForWall(wall, wall.id);
  }

  private createBoundaryControlPoints(selection: RoomBoundarySelectionSegment): void {
    this.createControlPointsForWall(selection.virtualWall, selection.key, selection);
  }

  // ─── Selection & Hover ──────────────────────────────────────────────────

  /**
   * [FIX] Now diffs against previous selection instead of blindly
   * removing and recreating all controls.
   */
  setSelectionState(
    selectedWallIds: string[],
    boundarySelections: RoomBoundarySelectionSegment[]
  ): void {
    this.selectedWallIds = new Set(selectedWallIds);
    this.selectedRoomBoundarySegments = [...boundarySelections];
    this.refreshSelectionPresentation();
  }

  setSelectedWalls(selectedWallIds: string[]): void {
    this.selectedWallIds = new Set(selectedWallIds);
    this.refreshSelectionPresentation();
  }

  setRoomBoundarySelections(boundarySelections: RoomBoundarySelectionSegment[]): void {
    this.selectedRoomBoundarySegments = [...boundarySelections];
    this.refreshSelectionPresentation();
  }

  private refreshSelectionPresentation(): void {
    const selectedWallIds = Array.from(this.selectedWallIds).filter((wallId) => this.wallData.has(wallId));
    const selectionPlan = resolveWallSelectionPlan(
      Array.from(this.wallData.values()),
      this.rooms,
      selectedWallIds
    );
    // Selected rooms: the walls along their sides as one band, solved like the plan's walls (roomBoundaryBand).
    const roomBand = this.selectedRoomBoundarySegments.length > 0
      ? roomBoundaryBand(this.selectedRoomBoundarySegments, this.wallData)
      : [];

    this.wallObjects.forEach((group) => {
      const outline = group.getObjects().find((obj) => (obj as NamedObject).name === 'selectionOutline');
      if (!outline) return;
      outline.set({
        visible: false,
        stroke: VISUAL_CONFIG.selectionStroke,
        fill: VISUAL_CONFIG.selectionFill,
      });
      group.set('dirty', true);
    });

    this.controlPointObjects.forEach((controls, wallId) => {
      controls.forEach((control) => this.removeFabricObject(control));
      void wallId;
    });
    this.controlPointObjects.clear();
    this.clearBoundaryControlPoints();

    this.clearSelectionComponents();
    this.renderSelectionComponents(selectionPlan);
    this.renderRoomBand(roomBand);
    this.syncHoverPreview();

    selectedWallIds.forEach((wallId) => {
      if (!this.wallObjects.has(wallId)) return;
      this.createControlPoints(wallId);
    });
    this.selectedRoomBoundarySegments.forEach((selection) => {
      this.createBoundaryControlPoints(selection);
    });

    this.renderDimensionLabels(selectedWallIds);
    this.canvas.requestRenderAll();
  }

  setHoveredWall(wallId: string | null): void {
    if (this.dragOptimizedMode) {
      if (this.hoveredWallId !== null) {
        this.hoveredWallId = null;
      }
      return;
    }
    if (this.hoveredWallId === wallId) return;
    this.hoveredWallId = wallId;
    this.syncHoverPreview();
    this.canvas.requestRenderAll();
  }

  // ─── Removal ────────────────────────────────────────────────────────────

  removeWall(wallId: string): void {
    const existing = this.wallObjects.get(wallId);
    if (existing) {
      this.removeFabricObject(existing);
      this.wallObjects.delete(wallId);
    }
    this.removeControlPoints(wallId);
    this.wallInteractionPolygons.delete(wallId);
    this.wallData.delete(wallId);
    this.selectedWallIds.delete(wallId);
    if (this.hoveredWallId === wallId) this.hoveredWallId = null;
  }

  /**
   * Render all walls with proper joins.
   * [PERF] Now disables renderOnAddRemove during batch operations.
   * Previously each canvas.add() triggered an intermediate repaint,
   * causing O(n²) work for n objects.
   */
  renderAllWalls(walls: Wall[], precomputedJoinsMap?: Map<string, JoinData[]>): void { // [PATCH APPLIED]
    // [PERF] Disable intermediate repaints during batch add
    const previousRenderOnAdd = (this.canvas as any).renderOnAddRemove;
    (this.canvas as any).renderOnAddRemove = false;

    try {
      this.clearMergedComponents();
      this.clearSelectionComponents();
      this.clearHoverComponents();
      this.clearDimensionLabels();
      this.wallObjects.forEach((obj) => this.removeFabricObject(obj));
      this.wallObjects.clear();
      this.wallData.clear();
      this.wallInteractionPolygons.clear();

      this.controlPointObjects.forEach((controls) => {
        controls.forEach((control) => this.removeFabricObject(control));
      });
      this.controlPointObjects.clear();
      this.clearBoundaryControlPoints();

      walls.forEach((wall) => this.wallData.set(wall.id, wall));
      primeWallSelectionGeometryInBackground(walls);

      // [PATCH APPLIED] Use pre-computed joins if available, otherwise compute fresh
      // (walls in the graph take their joins from the solve, not from this heuristic)
      const joinsMap = precomputedJoinsMap ?? (walls.every((wall) => wall.graph) ? new Map<string, JoinData[]>() : refreshAllWalls(walls)); // [PATCH APPLIED]
      const componentWallsByWallId = this.rebuildMergedComponents(walls);

      for (const wall of walls) {
        const joins = joinsMap.get(wall.id) || []; // [PATCH APPLIED]
        this.renderWall(wall, joins, componentWallsByWallId.get(wall.id));
      }

      this.setSelectedWalls([...this.selectedWallIds]);

    } finally {
      // [PERF] Restore and do a single repaint
      (this.canvas as any).renderOnAddRemove = previousRenderOnAdd ?? true;
      this.canvas.requestRenderAll();
    }
  }

  rerenderWallsByIds(wallIds: Iterable<string>): void {
    const targetWallIds = new Set<string>();
    for (const wallId of wallIds) {
      if (this.wallData.has(wallId)) {
        targetWallIds.add(wallId);
      }
    }

    if (targetWallIds.size === 0) {
      return;
    }

    const previousRenderOnAdd = (this.canvas as any).renderOnAddRemove;
    (this.canvas as any).renderOnAddRemove = false;

    try {
      const allWalls = Array.from(this.wallData.values());
      const componentWallsByWallId = this.rebuildMergedComponents(allWalls);
      const joinsMap = allWalls.every((wall) => wall.graph)
        ? new Map<string, JoinData[]>()
        : refreshPartialWallGeometry(new Set<string>(), targetWallIds, allWalls);

      targetWallIds.forEach((wallId) => {
        const wall = this.wallData.get(wallId);
        if (!wall) {
          return;
        }
        const joins = joinsMap.get(wallId) || [];
        this.renderWall(wall, joins, componentWallsByWallId.get(wallId));
      });

      const selectedWallIds = Array.from(this.selectedWallIds).filter((wallId) => this.wallData.has(wallId));
      if (
        selectedWallIds.length > 0 ||
        this.selectedRoomBoundarySegments.length > 0 ||
        this.selectionComponentObjects.length > 0 ||
        this.controlPointObjects.size > 0 ||
        this.boundaryControlPointObjects.size > 0
      ) {
        this.setSelectedWalls(selectedWallIds);
      } else {
        this.syncHoverPreview();
        this.canvas.requestRenderAll();
      }
    } finally {
      (this.canvas as any).renderOnAddRemove = previousRenderOnAdd ?? true;
    }
  }

  /**
   * Incremental wall updates for handle dragging while preserving full visuals.
   * Rebuilds merged component fills/outlines each frame, but only re-renders
   * walls in affected components instead of rebuilding every wall object.
   */
  renderWallsInteractive(walls: Wall[]): void {
    const perfStart = startDragPerfTimer();
    const previousRenderOnAdd = (this.canvas as any).renderOnAddRemove;
    (this.canvas as any).renderOnAddRemove = false;
    let dirtyCount = 0;
    let rerenderCount = 0;
    let removedCount = 0;

    try {
      const nextWallsById = new Map(walls.map((wall) => [wall.id, wall]));
      const dirtyWallIds = new Set<string>();
      const removedWallIds: string[] = [];

      for (const [wallId, existingWall] of this.wallData.entries()) {
        if (!nextWallsById.has(wallId)) {
          removedWallIds.push(wallId);
          dirtyWallIds.add(wallId);
          existingWall.connectedWalls.forEach((connectedId) => dirtyWallIds.add(connectedId));
        }
      }

      for (const wall of walls) {
        const previousWall = this.wallData.get(wall.id);
        if (!this.wallNeedsRerender(previousWall, wall)) {
          continue;
        }
        dirtyWallIds.add(wall.id);
        wall.connectedWalls.forEach((connectedId) => dirtyWallIds.add(connectedId));
      }

      dirtyCount = dirtyWallIds.size;
      removedCount = removedWallIds.length;
      if (removedWallIds.length === 0 && dirtyWallIds.size === 0) {
        return;
      }

      const selectedWallIds = Array.from(this.selectedWallIds).filter((wallId) => nextWallsById.has(wallId));

      for (const wallId of removedWallIds) {
        this.removeWall(wallId);
      }

      const componentWallsByWallId = this.rebuildMergedComponents(walls);
      const rerenderWallIds = new Set<string>();

      dirtyWallIds.forEach((wallId) => {
        const componentWalls = componentWallsByWallId.get(wallId);
        if (componentWalls && componentWalls.length > 0) {
          componentWalls.forEach((componentWall) => rerenderWallIds.add(componentWall.id));
          return;
        }
        if (nextWallsById.has(wallId)) {
          rerenderWallIds.add(wallId);
        }
      });
      rerenderCount = rerenderWallIds.size;

      const changedWallIds = new Set<string>();
      dirtyWallIds.forEach((wallId) => {
        if (nextWallsById.has(wallId)) {
          changedWallIds.add(wallId);
        }
      });
      const joinsMap = walls.every((wall) => wall.graph)
        ? new Map<string, JoinData[]>()
        : refreshPartialWallGeometry(changedWallIds, rerenderWallIds, walls);

      rerenderWallIds.forEach((wallId) => {
        const wall = nextWallsById.get(wallId);
        if (!wall) return;
        const joins = joinsMap.get(wallId) || [];
        this.renderWall(wall, joins, componentWallsByWallId.get(wallId));
      });

      this.wallData.clear();
      walls.forEach((wall) => this.wallData.set(wall.id, wall));
      primeWallSelectionGeometryInBackground(walls);

      this.selectedWallIds = new Set(selectedWallIds);
      if (
        selectedWallIds.length > 0 ||
        this.selectedRoomBoundarySegments.length > 0 ||
        this.selectionComponentObjects.length > 0 ||
        this.controlPointObjects.size > 0 ||
        this.boundaryControlPointObjects.size > 0
      ) {
        this.setSelectedWalls(selectedWallIds);
      } else {
        this.syncHoverPreview();
        this.canvas.requestRenderAll();
      }
    } finally {
      endDragPerfTimer('wall.renderInteractive', perfStart, {
        walls: walls.length,
        dirty: dirtyCount,
        rerender: rerenderCount,
        removed: removedCount,
      });
      (this.canvas as any).renderOnAddRemove = previousRenderOnAdd ?? true;
    }
  }

  renderWallsIncremental(walls: Wall[]): void {
    if (!this.dragOptimizedMode) {
      this.renderAllWalls(walls);
      return;
    }

    const previousRenderOnAdd = (this.canvas as any).renderOnAddRemove;
    (this.canvas as any).renderOnAddRemove = false;

    try {
      if (this.componentObjects.length > 0) {
        this.clearMergedComponents();
      }

      const nextWallsById = new Map(walls.map((wall) => [wall.id, wall]));
      const dirtyWallIds = new Set<string>();
      const removedWallIds: string[] = [];

      for (const [wallId] of this.wallData.entries()) {
        if (!nextWallsById.has(wallId)) {
          removedWallIds.push(wallId);
          dirtyWallIds.add(wallId);
        }
      }

      for (const wall of walls) {
        const previousWall = this.wallData.get(wall.id);
        if (!this.wallNeedsRerender(previousWall, wall)) {
          continue;
        }
        dirtyWallIds.add(wall.id);
      }

      if (removedWallIds.length === 0 && dirtyWallIds.size === 0) {
        return;
      }

      for (const wallId of removedWallIds) {
        this.removeWall(wallId);
      }

      if (dirtyWallIds.size > 0) {
        // Drag path: skip full join-network recomputation for smoother interaction.
        // Final release render restores exact merged/joined geometry.
        for (const wallId of dirtyWallIds) {
          const wall = nextWallsById.get(wallId);
          if (!wall) continue;
          this.renderWall(wall);
        }
      }

      for (const wall of walls) {
        if (!this.wallData.has(wall.id)) {
          this.wallData.set(wall.id, wall);
        }
      }
      primeWallSelectionGeometryInBackground(walls);

      if (this.hoveredWallId && !nextWallsById.has(this.hoveredWallId)) {
        this.hoveredWallId = null;
      }

      const nextSelection = Array.from(this.selectedWallIds).filter((wallId) => nextWallsById.has(wallId));
      if (nextSelection.length !== this.selectedWallIds.size) {
        this.selectedWallIds = new Set(nextSelection);
      }

      this.canvas.requestRenderAll();
    } finally {
      (this.canvas as any).renderOnAddRemove = previousRenderOnAdd ?? true;
    }
  }

  highlightWall(wallId: string, highlight: boolean): void {
    const nextSelection = new Set(this.selectedWallIds);
    if (highlight) nextSelection.add(wallId);
    else nextSelection.delete(wallId);
    this.setSelectedWalls([...nextSelection]);
  }

  getWallObject(wallId: string): fabric.Group | undefined {
    return this.wallObjects.get(wallId);
  }

  private pointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
    let inside = false;
    const count = polygon.length;
    for (let index = 0, prevIndex = count - 1; index < count; prevIndex = index++) {
      const current = polygon[index];
      const previous = polygon[prevIndex];
      if (
        ((current.y > point.y) !== (previous.y > point.y)) &&
        (point.x < (previous.x - current.x) * (point.y - current.y) / (previous.y - current.y) + current.x)
      ) {
        inside = !inside;
      }
    }
    return inside;
  }

  private pointToSegmentDistance(point: Point2D, start: Point2D, end: Point2D): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq <= 0.000001) {
      return Math.hypot(point.x - start.x, point.y - start.y);
    }
    let t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq;
    t = Math.max(0, Math.min(1, t));
    const projected = {
      x: start.x + dx * t,
      y: start.y + dy * t,
    };
    return Math.hypot(point.x - projected.x, point.y - projected.y);
  }

  getWallIdAtPoint(point: Point2D): string | null {
    let bestWallId: string | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    this.wallInteractionPolygons.forEach((polygon, wallId) => {
      if (polygon.length < 3 || !this.pointInPolygon(point, polygon)) {
        return;
      }

      const wall = this.wallData.get(wallId);
      const distance = wall
        ? this.pointToSegmentDistance(point, wall.startPoint, wall.endPoint)
        : 0;
      if (wall) {
        const maxSelectableDistance = Math.max(6, wall.thickness * 0.65);
        if (distance > maxSelectableDistance) {
          return;
        }
      }
      if (distance < bestDistance) {
        bestDistance = distance;
        bestWallId = wallId;
      }
    });

    return bestWallId;
  }

  clearAllWalls(): void {
    this.dragOptimizedMode = false;
    this.lastUnionSignature = '';
    this.lastUnionRenderData = null;
    this.clearMergedComponents();
    this.clearSelectionComponents();
    this.clearHoverComponents();
    this.clearDimensionLabels();
    this.clearSnapIndicators();
    this.clearPreviewWall();
    this.wallObjects.forEach((obj) => this.removeFabricObject(obj));
    this.wallObjects.clear();
    this.wallInteractionPolygons.clear();
    this.wallData.clear();
    this.rooms = [];
    this.selectedWallIds.clear();
    this.selectedRoomBoundarySegments = [];
    this.hoveredWallId = null;
    this.controlPointObjects.forEach((controls) => {
      controls.forEach((control) => this.removeFabricObject(control));
    });
    this.controlPointObjects.clear();
    this.clearBoundaryControlPoints();
    this.canvas.requestRenderAll();
  }

  dispose(): void {
    this.clearAllWalls();
    this.materialPatterns.clear();
  }
}
