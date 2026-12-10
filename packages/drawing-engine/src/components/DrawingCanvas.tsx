/**
 * Drawing Canvas Component
 *
 * Main Fabric.js canvas wrapper for smart drawing.
 * Uses mode-specific hooks following industry best practices.
 */

"use client";

// Bundler-replaced NODE_ENV literal (this package compiles without node types).
declare const process: { env: { NODE_ENV?: string } };

import * as fabric from "fabric";
import { useEffect, useRef, useCallback, useMemo, useState } from "react";
import { Box3 } from "three";
import { shallow } from "zustand/shallow";

import { updatePartCommand } from "../building/buildingCommands";
import { buildingHandles } from "../building/buildingDrag";
import { resolveBuilding } from "../building/buildingModel";
import { unitFits } from "../building/unitFit";
import type { ArchitecturalObjectDefinition } from "../data";
import { useSmartDrawingStore } from "../store";
import { useDrawingInteractionStore } from "../store/interactionStore";
import type { BuildingPart, HvacElement, Point2D, SymbolInstance2D, Wall } from "../types";
import { generateId } from "../utils/geometry";
import type { InteractionViewMode } from "../vrf/interaction/view-manipulation-policy";
import type { VrfValidationIssue } from "../vrf/rules";

import {
  hideActiveSelectionChrome,
  type DrawingCanvasProps,
  type CanvasState,
  type MarqueeSelectionState,
  type OpeningPointerInteraction,
} from "./DrawingCanvas.types";
import { WallDimensionChip } from "./WallDimensionChip";
import {
  snapWallPoint,
  snapPointToGrid,
  MM_TO_PX,
  PX_TO_MM,
  toMillimeters,
  formatDistance,
  BoardCursorHud,
  // Hooks
  useCanvasKeyboard,
  useSelectMode,
  useMiddlePan,
  useWallTool,
  useRoomTool,
  useDimensionTool,
  useOffsetTool,
  useTrimTool,
  useExtendTool,
  useTargetResolvers,
  useContextMenuHandlers,
  type UseContextMenuHandlersOptions,
  useGeometryHelpers,
  useHvacPlacement,
  useDuctTool,
  useRefrigerantPipeTool,
  useOpeningPlacement,
  useOpeningInteraction,
  useRendererSync,
  useCanvasMouseHandlers,
  useCanvasEventBinding,
  RoomRenderer,
  DimensionRenderer,
  ObjectRenderer,
  SectionLineRenderer,
  HvacPlanRenderer,
} from "./canvas";
import {
  BoardGrid,
  BoardRulers,
  cycleBoardUnit,
  type BoardUnit,
} from "./canvas/board";
import { BuildingDrawBar } from "./canvas/building/BuildingDrawBar";
import { BuildingOverlay, type BuildingOverlayHandle } from "./canvas/building/BuildingOverlay";
import { RoofLookButton } from "./canvas/building/RoofLookButton";
import { publishCeilingDrag, setCeilingDragHandler } from "./canvas/building/ceilingDragBus";
import { CeilingDragController } from "./canvas/building/ceilingDragController";
import { clientPointToWorldFromFabricViewport, worldToScreenFromFabricViewport, type FabricViewportMatrix } from "./canvas/coordinateTransform";
import { useCondensateLiveValidation } from "./canvas/hooks/useCondensateLiveValidation";
import { useDuctLiveValidation } from "./canvas/hooks/useDuctLiveValidation";
import { useVrfLiveValidation } from "./canvas/hooks/useVrfLiveValidation";
import { AutoRouteAppliedToast } from "./canvas/hvac/AutoRouteAppliedToast";
import { AutoRouteStatusPill } from "./canvas/hvac/AutoRouteStatusPill";
import { PipeBranchKitProposalCard } from "./canvas/hvac/PipeBranchKitProposalCard";
import { PipeClashOverlay } from "./canvas/hvac/PipeClashOverlay";
import { PipeEditingTools } from "./canvas/hvac/PipeEditingTools";
import { PipeKonvaInteractionLayer } from "./canvas/hvac/PipeKonvaInteractionLayer";
import {
  PipeStudioOverlay,
  type PipeStudioOverlayHandle,
} from "./canvas/hvac/PipeStudioOverlay";
import { SmartPortOverlay } from "./canvas/hvac/SmartPortOverlay";
import { selectionAfterMarkerClick, VrfValidationOverlay } from "./canvas/hvac/VrfValidationOverlay";
import { applyAutoRoutePreview, discardAutoRoutePreview, runAutoRoute } from "./canvas/hvac/autoRouteController";
import { buildingCheckReport } from "./canvas/hvac/buildingChecks";
import { ductSettingsInBuilding } from "./canvas/hvac/buildingRoutingState";
import { raisedWallUpdates } from "./canvas/hvac/buildingSection";
import { syncActiveBuildingUnderside } from "./canvas/hvac/buildingUnderside";
import { useDesignCheckUiStore } from "./canvas/hvac/checks/designCheckUiStore";
import { CondensateEditGizmo3D } from "./canvas/hvac/condensate/CondensateEditGizmo3D";
import { CondensateOverlay, type CondensateOverlayHandle } from "./canvas/hvac/condensate/CondensateOverlay";
import { createCondensateSegmentProvider } from "./canvas/hvac/condensate/CondensateSegmentCard";
import { condensateOpenEnds } from "./canvas/hvac/condensate/condensateCut";
import { drainDrawStarts } from "./canvas/hvac/condensate/condensateDrawRoute";
import { condensateEditContext } from "./canvas/hvac/condensate/condensateEditController";
import { generateCondensateNetwork } from "./canvas/hvac/condensate/condensateGenerator";
import { condensatePieceMidpoint, condensateRunOf } from "./canvas/hvac/condensate/condensatePieces";
import { getIndoorUnitDrainPorts } from "./canvas/hvac/condensate/condensatePorts";
import { useCondensatePreviewStore } from "./canvas/hvac/condensate/condensatePreviewStore";
import { isCondensatePipe, readCondensatePipeSpec } from "./canvas/hvac/condensate/condensateTypes";
import { mergeValidationReports } from "./canvas/hvac/condensate/condensateValidation";
import {
  appendDrainDrawLength,
  armDrainTool,
  cancelDrainDraw,
  startDrainDraw,
  startDrainDrawFrom,
  stopDrainDraw,
  undoDrainDrawPoint,
  useDrainDrawStore,
} from "./canvas/hvac/condensate/drainDrawSession";
import { migrateUnitConnectionsAfterOpen } from "./canvas/hvac/connectionMigrationController";
import { drawingBuildingRouting, useBuildingLevels } from "./canvas/hvac/drawingBuilding";
import { AirSystemPickChip } from "./canvas/hvac/duct/AirSystemLayer";
import { DuctGapChip } from "./canvas/hvac/duct/DuctGapChip";
import { DuctInsulationButton } from "./canvas/hvac/duct/DuctInsulationButton";
import { DuctInsulationToast } from "./canvas/hvac/duct/DuctInsulationToast";
import { DuctLegDimension } from "./canvas/hvac/duct/DuctLegDimension";
import { DuctOverlay, type DuctOverlayHandle } from "./canvas/hvac/duct/DuctOverlay";
import { createDuctSegmentProvider } from "./canvas/hvac/duct/DuctSegmentCard";
import { assignTerminalsToUnit, autoAssignTerminals, reassignToNearestUnits, unassignTerminals } from "./canvas/hvac/duct/airSystemController";
import { useAirSystemUiStore } from "./canvas/hvac/duct/airSystemUiStore";
import { listAirPorts } from "./canvas/hvac/duct/ductAirPorts";
import { airTerminalSchedule, analyseAirSystems, type AirSystemMember } from "./canvas/hvac/duct/ductAirSystems";
import { generateAutoDuctPreview, applyAutoDuctPreview } from "./canvas/hvac/duct/ductAutoController";
import { isAutoDuctPreviewCurrent, useDuctAutoPreviewStore } from "./canvas/hvac/duct/ductAutoPreviewStore";
import { buildDuctBom, buildDuctFabricationSchedule } from "./canvas/hvac/duct/ductBom";
import { splitOrigin, tapOrigin } from "./canvas/hvac/duct/ductBranchTargets";
import { ductOpenEnds } from "./canvas/hvac/duct/ductCut";
import { buildDuctRunDraft, buildDuctRunDraftElement, ductRunDraftCommand } from "./canvas/hvac/duct/ductDraft";
import { commitDuctRunEdit } from "./canvas/hvac/duct/ductEditController";
import { getDuctRunPlan } from "./canvas/hvac/duct/ductFabricationPlanner";
import { dismissGap, proposeGap, useDuctGapStore, type GapDomain } from "./canvas/hvac/duct/ductGapController";
import { ductSegmentFigures } from "./canvas/hvac/duct/ductSegmentFigures";
import { ductSegments, segmentHotspot, segmentHotspot3D } from "./canvas/hvac/duct/ductSegments";
import { setActiveDuctSettings } from "./canvas/hvac/duct/ductSettings";
import { getDuctSupportPlan, resolveSoffitZ } from "./canvas/hvac/duct/ductSupports";
import { unitDuctShape } from "./canvas/hvac/duct/ductSystemRedesign";
import { isDuctTerminalElement, listTerminalPorts, readDuctTerminalSpec } from "./canvas/hvac/duct/ductTerminals";
import { isDuctElement, readDuctRunSpec, roundLeg, type DuctPoint3 } from "./canvas/hvac/duct/ductTypes";
import { redesignSystemAs } from "./canvas/hvac/duct/systemRedesignController";
import { useTerminalProposalStore } from "./canvas/hvac/duct/terminalProposalStore";
import { useDuctBuilding } from "./canvas/hvac/duct/useDuctBuilding";
import { useHvacDrawSessionStore, type HvacDrawBridgeHandlers } from "./canvas/hvac/hvacDrawSessionBridge";
import { PlanLayersMenu } from "./canvas/hvac/labels/PlanLayersMenu";
import { PlanLegend } from "./canvas/hvac/labels/PlanLegend";
import { allLayersOn, usePlanLayersStore } from "./canvas/hvac/labels/planLayersStore";
import { DuctResizeGrips } from "./canvas/hvac/move/DuctResizeGrips";
import { DuctResizeGrips3D } from "./canvas/hvac/move/DuctResizeGrips3D";
import { HvacHeightGrip } from "./canvas/hvac/move/HvacHeightGrip";
import { HvacMoveGizmo3D } from "./canvas/hvac/move/HvacMoveGizmo3D";
import { formatMoveMm, formatTurnDeg, formatTurnStop, HvacMoveHud, type HvacMoveHudHandle } from "./canvas/hvac/move/HvacMoveHud";
import { HvacRotateGrip } from "./canvas/hvac/move/HvacRotateGrip";
import { TurnRedesignBadge } from "./canvas/hvac/move/TurnRedesignBadge";
import { ceilingMoveCondensate, ceilingMoveStructureMm } from "./canvas/hvac/move/ceilingMoveCommand";
import { DuctResizeSolver, ductResizeGrips, type DuctResizeGrip } from "./canvas/hvac/move/ductResize";
import { useDuctResizePreviewStore } from "./canvas/hvac/move/ductResizePreviewStore";
import { heightRulerView } from "./canvas/hvac/move/heightRuler";
import { setHeightDragHandler, setHvacMoveHandler, setHvacRotateHandler, setSeatUnitsHandler } from "./canvas/hvac/move/hvacMoveBus";
import { hvacMoveChanges, hvacMoveCommand, isTurnableElement, planHvacMove, resolveHvacCeilingVoid, type HvacMovePlan, type HvacRotation } from "./canvas/hvac/move/hvacMoveModel";
import { HvacMoveSession, latestHost, type HvacMoveBegin, type HvacMoveSessionHost, type HvacResizeBegin, type HvacRotateBegin } from "./canvas/hvac/move/hvacMoveSession";
import { seatUnitsCommand } from "./canvas/hvac/move/seatUnits";
import { cancelTurnRedesign, redesignAfterTurn, turnedBy, turnRedesignNote, useTurnRedesignStore } from "./canvas/hvac/move/turnRedesignController";
import { packagedCheckReport } from "./canvas/hvac/packaged/packagedChecks";
import { resolvePipeEditFrame } from "./canvas/hvac/pipeEditGeometry";
import { buildPipeModelEdit, editablePipeNodes, isEditablePipe, pipeDesignSkeleton } from "./canvas/hvac/pipeEditModel";
import { autoRoutedSystemUnitIds } from "./canvas/hvac/pipeEditRetention";
import { analysePipeEnvironment, describePipeEnvironment } from "./canvas/hvac/pipeEnvironment";
import type { PipeDrawingPlane } from "./canvas/hvac/pipePointerProjection";
import {
  type PipeRouteNode3D,
  type PipePlacementPoint,
} from "./canvas/hvac/pipeRoute3d";
import { routingSettingsFromRuleProfile } from "./canvas/hvac/pipeRoutingSettings";
import { resolvePipeRuleContext } from "./canvas/hvac/pipeRuleModel";
import { usePutRightStore } from "./canvas/hvac/putRight/putRightStore";
import { createRefrigerantSegmentProvider } from "./canvas/hvac/refrigerant/RefrigerantSegmentCard";
import { refrigerantOpenEnds } from "./canvas/hvac/refrigerant/refrigerantCut";
import { refrigerantKitOf } from "./canvas/hvac/refrigerant/refrigerantKits";
import { pieceMidpoint, refrigerantLineOf } from "./canvas/hvac/refrigerant/refrigerantPieces";
import {
  buildRefrigerantPipeVisual,
  findNearestRefrigerantPipeExtensionTarget,
  getRefrigerantPipeBundleSnapTargets,
  isRefrigerantPipeElementType,
  type RefrigerantPipeBundleConnection,
  type RefrigerantPipeLineMode,
} from "./canvas/hvac/refrigerantPipePairModel";
import { SegmentCardLayer } from "./canvas/hvac/segments/SegmentCardLayer";
import { deletablePicks, deletePickedPieces } from "./canvas/hvac/segments/pieceDeleteController";
import { pickWithModifier } from "./canvas/hvac/segments/piecePicking";
import type { SegmentProvider } from "./canvas/hvac/segments/segmentProvider";
import { domainOf, useSegmentUiStore, type SegmentFocus } from "./canvas/hvac/segments/segmentUiStore";
import { applyRefrigerantProposal } from "./canvas/hvac/unifiedAutoRoute";
import { unitConnectionReport } from "./canvas/hvac/unitConnectionReport";
import { formatNumberIn, formatQuantity, sizesText } from "./canvas/hvac/units/hvacUnits";
import { FRAME_MODEL_EVENT, frameView, type FrameModelRequest } from "./canvas/hvac/viewFrameRequest";
import {
  buildVrfValidationFixCommand,
  resolveVrfValidationIssueElement,
} from "./canvas/hvac/vrfValidationFixes";
import {
  HybridProjectionLayer,
  type HybridPipeInteractionHandle,
  type Hybrid3DViewState,
  type HybridViewStyle,
} from "./canvas/hybrid/HybridProjectionLayer";
import { lastNetworkOutlined, segmentClientRect3D } from "./canvas/hybrid/hybridDuctSegments";
import { pipeSegmentClientRect3D } from "./canvas/hybrid/hybridPipeSegments";
import type {
  DerivedBoardView,
  HybridCameraView,
  HybridViewportController,
} from "./canvas/hybrid/hybridViewportController";
import { clampOrthoZoom } from "./canvas/hybrid/hybridViewportMath";
import { modelRevealScaleForPolar } from "./canvas/hybrid/planSheetTransform";
import { modelPointToWorld } from "./canvas/modelSpace";
import {
  installCanvasRenderScheduler,
  restoreCanvasRenderScheduler,
} from "./canvas/renderScheduler";
import { buildViewportTransform } from "./canvas/viewTransform";
import { wallDebugReport } from "./canvas/wall/wallDebugReport";

export type { DrawingCanvasProps } from "./DrawingCanvas.types";

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const DEFAULT_HYBRID_VIEW: Hybrid3DViewState = {
  blend: 0,
  yawDeg: -42,
  // Repurposed: mirrors the live camera-controls polar (deg) to drive the DOM
  // plane's rotateX so the flat plan tilts in sync with the 3D through the handoff.
  pitchDeg: 0,
  targetMm: { x: 0, y: 0 },
  distanceMm: 8000,
  perspectiveStrength: 0.72,
  isInteracting: false,
};

const CAMERA_TO_INTERACTION_VIEW: Record<HybridCameraView, InteractionViewMode> = {
  plan: "plan-2d",
  front: "front-elevation-2d",
  side: "side-elevation-2d",
  iso: "isometric",
};

type HybridAnchorScreen = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type BoardCameraSnapshot = { zoom: number; pan: Point2D };

function matchesBoardCameraSnapshot(
  snapshot: BoardCameraSnapshot | null,
  zoom: number,
  pan: Point2D,
): boolean {
  return snapshot !== null &&
    Math.abs(snapshot.zoom - zoom) / Math.max(zoom, 1e-9) < 1e-4 &&
    Math.abs(snapshot.pan.x - pan.x) * zoom < 0.5 &&
    Math.abs(snapshot.pan.y - pan.y) * zoom < 0.5;
}

type Vector3Like = {
  x: number;
  y: number;
  z: number;
};

function dot3(first: Vector3Like, second: Vector3Like): number {
  return first.x * second.x + first.y * second.y + first.z * second.z;
}

function normalize3(vector: Vector3Like): Vector3Like {
  const length = Math.hypot(vector.x, vector.y, vector.z) || 1;
  return {
    x: vector.x / length,
    y: vector.y / length,
    z: vector.z / length,
  };
}

function getHybridCameraBasis(view: Hybrid3DViewState) {
  const yaw = (view.yawDeg * Math.PI) / 180;
  const pitch = (clampNumber(view.pitchDeg, 18, 82) * Math.PI) / 180;
  const horizontal = Math.cos(pitch);
  const direction = normalize3({
    x: Math.cos(yaw) * horizontal,
    y: Math.sin(yaw) * horizontal,
    z: Math.sin(pitch),
  });
  const lookDirection = {
    x: -direction.x,
    y: -direction.y,
    z: -direction.z,
  };
  const right = normalize3({
    x: -Math.sin(yaw),
    y: Math.cos(yaw),
    z: 0,
  });
  const up = normalize3({
    x: right.y * lookDirection.z - right.z * lookDirection.y,
    y: right.z * lookDirection.x - right.x * lookDirection.z,
    z: right.x * lookDirection.y - right.y * lookDirection.x,
  });

  return { direction, lookDirection, right, up };
}

function projectHybridPointToScreen(
  view: Hybrid3DViewState,
  pointMm: Point2D,
  screen: HybridAnchorScreen,
) {
  const basis = getHybridCameraBasis(view);
  const distance = clampNumber(view.distanceMm, 800, 220000);
  const target = { x: view.targetMm.x, y: view.targetMm.y, z: 220 };
  const camera = {
    x: target.x + basis.direction.x * distance,
    y: target.y + basis.direction.y * distance,
    z: target.z + basis.direction.z * distance,
  };
  const point = { x: pointMm.x, y: pointMm.y, z: 0 };
  const relative = {
    x: point.x - camera.x,
    y: point.y - camera.y,
    z: point.z - camera.z,
  };
  const depth = Math.max(1, dot3(relative, basis.lookDirection));
  const fovDeg = 30 + clampNumber(view.perspectiveStrength, 0, 1) * 14;
  const tanHalfFov = Math.tan((fovDeg * Math.PI) / 360);
  const aspect = Math.max(0.01, screen.width / Math.max(1, screen.height));
  const ndcX = dot3(relative, basis.right) / (depth * tanHalfFov * aspect);
  const ndcY = dot3(relative, basis.up) / (depth * tanHalfFov);

  return {
    x: ((ndcX + 1) / 2) * screen.width,
    y: ((1 - ndcY) / 2) * screen.height,
    depth,
    basis,
    tanHalfFov,
    aspect,
  };
}

function _stabilizeHybridAnchor(
  candidate: Hybrid3DViewState,
  anchorPointMm: Point2D,
  anchorScreen: HybridAnchorScreen,
): Hybrid3DViewState {
  let next = candidate;

  for (let index = 0; index < 3; index += 1) {
    const projected = projectHybridPointToScreen(
      next,
      anchorPointMm,
      anchorScreen,
    );
    const deltaX = projected.x - anchorScreen.x;
    const deltaY = projected.y - anchorScreen.y;
    if (Math.hypot(deltaX, deltaY) < 0.35) {
      break;
    }

    const verticalSpan = 2 * projected.tanHalfFov * projected.depth;
    const horizontalSpan = verticalSpan * projected.aspect;
    const rightOffset = (deltaX / Math.max(1, anchorScreen.width)) * horizontalSpan;
    const upOffset = (-deltaY / Math.max(1, anchorScreen.height)) * verticalSpan;
    next = {
      ...next,
      targetMm: {
        x:
          next.targetMm.x +
          projected.basis.right.x * rightOffset +
          projected.basis.up.x * upOffset,
        y:
          next.targetMm.y +
          projected.basis.right.y * rightOffset +
          projected.basis.up.y * upOffset,
      },
    };
  }

  return next;
}

// =============================================================================
// Component
// =============================================================================

// Stable defaults keep view-only React updates from invalidating the complete
// 3D geometry cache when a drawing has no optional object/equipment catalog.
const EMPTY_OBJECT_DEFINITIONS: ArchitecturalObjectDefinition[] = [];
const NO_FADED_RUN_IDS: readonly string[] = [];

// Wall edits preview into the immutable store. Keep the pre-gesture geometry
// and links so Escape can also put back attached walls and split boundaries.
function captureWallEdit() {
  const { walls, rooms, dimensions, selectedIds, selectedElementIds, history, historyIndex } = useSmartDrawingStore.getState();
  return () => {
    const current = useSmartDrawingStore.getState();
    if (current.history !== history || current.historyIndex !== historyIndex) return;
    if (current.walls !== walls || current.rooms !== rooms) {
      current.restoreDrawing({ walls, rooms, hvacElements: current.hvacElements, buildingParts: current.buildingParts });
    }
    useSmartDrawingStore.setState({ dimensions, selectedIds, selectedElementIds });
    current.setProcessingStatus("Edit cancelled", false);
  };
}

/** A transition slid off (or back onto) an elbow is numbered anew: its pinned card follows it. */
function followRefocus(plan: HvacMovePlan): void {
  const refocus = plan.resize?.refocus;
  const pinnedNow = useSegmentUiStore.getState().pinned;
  if (refocus && pinnedNow && pinnedNow.runId === refocus.runId && pinnedNow.key !== refocus.key) {
    useSegmentUiStore.getState().pin({ ...pinnedNow, key: refocus.key, anchorMark: null });
  }
}
const EMPTY_EQUIPMENT_DEFINITIONS: NonNullable<DrawingCanvasProps["equipmentDefinitions"]> = [];

export function DrawingCanvas({
  className = "",
  gridSize,
  snapToGrid,
  showGrid,
  showRulers,
  paperUnit = "mm",
  realWorldUnit,
  scaleDrawing = 1,
  scaleReal = 50,
  rulerMode: _rulerMode = "paper",
  majorTickInterval: _majorTickInterval = 10,
  tickSubdivisions: _tickSubdivisions = 10,
  showRulerLabels: _showRulerLabels = true,
  gridMode = "paper",
  majorGridSize = 10,
  gridSubdivisions = 10,
  backgroundColor = "transparent",
  onCanvasReady,
  objectDefinitions = EMPTY_OBJECT_DEFINITIONS,
  equipmentDefinitions = EMPTY_EQUIPMENT_DEFINITIONS,
  pendingPlacementObjectId = null,
  pendingPlacementEquipmentId = null,
  onObjectPlaced,
  onCancelObjectPlacement,
  onEquipmentPlaced,
  onCancelEquipmentPlacement,
  vrfRuleProfile,
}: DrawingCanvasProps) {
  // Core refs
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const snapOverlayRef = useRef<HTMLCanvasElement>(null); // [SNAP WIRE] overlay for snap indicators
  const outerRef = useRef<HTMLDivElement>(null);
  const [routingToolbarHost, setRoutingToolbarHost] = useState<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const fabricRef = useRef<fabric.Canvas | null>(null);
  const roomRendererRef = useRef<RoomRenderer | null>(null);
  const dimensionRendererRef = useRef<DimensionRenderer | null>(null);
  const objectRendererRef = useRef<ObjectRenderer | null>(null);
  const sectionLineRendererRef = useRef<SectionLineRenderer | null>(null);
  const hvacRendererRef = useRef<HvacPlanRenderer | null>(null);
  const ductOverlayRef = useRef<DuctOverlayHandle | null>(null);
  const buildingOverlayRef = useRef<BuildingOverlayHandle | null>(null);
  const zoomRef = useRef(1);
  const panOffsetRef = useRef<Point2D>({ x: 0, y: 0 });
  // Smooth view transform sync: one store update per frame for zoom/pan.
  const wheelRafId = useRef<number | null>(null);
  const wheelPendingZoom = useRef<number>(1);
  const wheelPendingPan = useRef<Point2D>({ x: 0, y: 0 });
  const paperScaleRatioRef = useRef(1);
  const placementCursorRef = useRef<Point2D | null>(null);
  const mousePositionRef = useRef<Point2D>({ x: 0, y: 0 });
  const mousePositionFrameRef = useRef<number | null>(null);
  const marqueeSelectionRef = useRef<MarqueeSelectionState>({
    active: false,
    start: null,
    current: null,
    mode: "window",
  });
  const lastMarqueeSelectionRef = useRef<MarqueeSelectionState>({
    active: false,
    start: null,
    current: null,
    mode: "window",
  });
  const applyMarqueeFilterRef = useRef(false);
  const canvasStateRef = useRef<CanvasState>({
    isPanning: false,
    lastPanPoint: null,
    isDrawing: false,
    drawingPoints: [],
  });
  const wallClipboardRef = useRef<Wall[] | null>(null);
  const openingResizeHandlesRef = useRef<fabric.Object[]>([]);
  const openingPointerInteractionRef = useRef<OpeningPointerInteraction | null>(
    null,
  );
  const suppressFabricSelectionSyncRef = useRef(0);
  const dimensionRefreshFrameRef = useRef<number | null>(null);
  const autoDimensionSyncFrameRef = useRef<number | null>(null);
  const hybridBlendFrameRef = useRef<number | null>(null);
  const hybridDragRef = useRef<{
    active: boolean;
    startClientX: number;
    startClientY: number;
    startView: Hybrid3DViewState;
    anchorPointMm: Point2D;
    anchorScreen: HybridAnchorScreen;
  } | null>(null);

  // Drag interaction state
  const isDraggingObjectRef = useRef(false);

  // State
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [fabricCanvas, setFabricCanvas] = useState<fabric.Canvas | null>(null);
  const [placementRotationDeg, setPlacementRotationDeg] = useState(0);
  const [placementValid, setPlacementValid] = useState(true);
  // Board rulers' active display unit (cycles mm → cm → m via the corner box).
  const [boardUnit, setBoardUnit] = useState<BoardUnit>("mm");
  // The host element camera-controls attaches to for the RMB 2D→3D tilt.
  const [interactionEl, setInteractionEl] = useState<HTMLElement | null>(null);
  // TEMP diagnostic overlay for the 2D↔3D scale (remove once the tilt is confirmed).
  const [tiltDebug, setTiltDebug] = useState<{
    vz: number;
    pxPerMm: number;
    camZoom: number;
    polarDeg: number;
    cx: number;
    cy: number;
  } | null>(null);
  const developerDiagnosticsEnabled = useMemo(() => {
    if ((globalThis as Record<string, unknown>).__HVAC_PIPE_ROUTING_DEBUG__ === true) {
      return true;
    }
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("hvac.pipe.debug") === "1";
    } catch {
      return false;
    }
  }, []);
  const [openingInteractionActive, setOpeningInteractionActive] =
    useState(false);
  const [isHandleDragging, setIsHandleDragging] = useState(false);
  const [activeRoomDragId, setActiveRoomDragId] = useState<string | null>(null);
  const [persistentRoomControlId, setPersistentRoomControlId] = useState<
    string | null
  >(null);
  const [canvasState, setCanvasState] = useState<CanvasState>({
    isPanning: false,
    lastPanPoint: null,
    isDrawing: false,
    drawingPoints: [],
  });
  const [hybridView, setHybridView] =
    useState<Hybrid3DViewState>(DEFAULT_HYBRID_VIEW);
  const hybridViewRef = useRef<Hybrid3DViewState>(DEFAULT_HYBRID_VIEW);
  // Azimuth-rotated flat plan (reference: "plan may be rotated deliberately"):
  // a valid VIEW state — content stays glued via the sheet matrix — but tools
  // and the axis-aligned rulers are suspended until the user squares up (2D
  // button) because Fabric hit-testing assumes an unrotated board.
  const [isViewRotated, setIsViewRotated] = useState(false);
  const hybridViewOnly = hybridView.blend > 0.05 || isViewRotated;
  // The plan's own tools (grips, badges, colour key) stay drawn while the tilting sheet is still on screen, so they
  // fade out with it rather than vanish at the first degree; the sheet takes no input meanwhile (the render pump).
  const [planChromeOnSheet, setPlanChromeOnSheet] = useState(true);
  // Solid → X-ray → Wire view style (reference cycle; button + X key).
  const [viewStyle, setViewStyle] = useState<HybridViewStyle>("solid");
  const [interactionViewMode, setInteractionViewMode] =
    useState<InteractionViewMode>("plan-2d");
  // Whether the 3D layer is drawing. Without WebGL (hardware acceleration off, the GPU blocklisted, an extension
  // blocking it, or a lost context) the plan keeps working, drawn over a 2D grid, and the 3D views are offered disabled.
  const [hybridWebglAvailable, setHybridWebglAvailable] = useState(true);
  const cycleViewStyle = useCallback(() => {
    setViewStyle((prev) => (prev === "solid" ? "xray" : prev === "xray" ? "wire" : "solid"));
  }, []);
  // Once per opened drawing: pipes and drains still on their units' old drawn ports move onto the maker's stubs (one undo).
  const drawingImportSerial = useSmartDrawingStore((state) => state.drawingImportSerial);
  useEffect(() => {
    if (drawingImportSerial > 0) migrateUnitConnectionsAfterOpen();
  }, [drawingImportSerial]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "x" || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      cycleViewStyle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleViewStyle]);

  const setViewportSizeIfChanged = useCallback(
    (width: number, height: number) => {
      const nextWidth = Math.max(1, Math.floor(width));
      const nextHeight = Math.max(1, Math.floor(height));
      setViewportSize((prev) => {
        if (prev.width === nextWidth && prev.height === nextHeight) {
          return prev;
        }
        return { width: nextWidth, height: nextHeight };
      });
    },
    [],
  );

  // Store
  const {
    activeTool: tool,
    refrigerantPipeDrawMode,
    refrigerantPipeAngleMode,
    refrigerantPipeLineMode,
    zoom: documentZoom,
    panOffset: documentPanOffset,
    displayUnit,
    selectedElementIds: selectedIds,
    dimensions,
    dimensionSettings: storeDimensionSettings,
    symbols,
    pageConfig,
    gridSize: storeGridSize,
    showGrid: storeShowGrid,
    showRulers: storeShowRulers,
    snapToGrid: storeSnapToGrid,
    setPanOffset,
    setViewTransform,
    setTool,
    setSelectedIds,
    setProcessingStatus,
    saveToHistory,
    detectRooms,
    addSketch,
    addDimension,
    updateDimension,
    deleteDimension,
    addSymbol,
    updateSymbol,
    deleteSymbol,
    addWall,
    wallGraphAddChain,
    wallGraphMoveNode,
    wallGraphMoveEnd,
    wallGraphCommitDrag,
    wallGraphMoveEdges,
    wallGraphFlip,
    wallGraphSplit,
    wallGraphSetLength,
    deleteSelected,
    updateWall,
    updateWalls,
    updateWallBevel,
    resetWallBevel,
    getCornerBevelDots,
    deleteWall,
    getWall,
    // Wall state and actions
    walls,
    rooms,
    wallDrawingState,
    wallSettings: storeWallSettings,
    sectionLines,
    sectionLineDrawingState,
    startWallDrawing,
    updateWallPreview,
    cancelWallDrawing,
    startSectionLineDrawing,
    updateSectionLinePreview,
    commitSectionLine,
    cancelSectionLineDrawing,
    setSectionLineDirection,
    flipSectionLineDirection,
    updateSectionLine,
    deleteSectionLine,
    generateElevationForSection,
    regenerateElevations,
    connectWalls,
    createRoomWalls,
    moveRoom,
    hvacElements,
    resetViewRequestId,
    addHvacElement,
    addHvacElements,
    commitHvacElementCommand,
    setPipeRoutingSettings,
    condensateSettings,
    ductSettings,
    pipeRoutingSettings,
    updateHvacElement,
    syncAutoDimensions,
    selectWallSegmentAtPoint,
    selectWallSegmentWithinInterval,
    resolveRoomPerimeterWallSegments,
  } = useSmartDrawingStore(
    (state) => ({
      activeTool: state.activeTool,
      refrigerantPipeDrawMode: state.refrigerantPipeDrawMode,
      refrigerantPipeAngleMode: state.refrigerantPipeAngleMode,
      refrigerantPipeLineMode: state.refrigerantPipeLineMode,
      zoom: state.zoom,
      panOffset: state.panOffset,
      displayUnit: state.displayUnit,
      selectedElementIds: state.selectedElementIds,
      dimensions: state.dimensions,
      dimensionSettings: state.dimensionSettings,
      symbols: state.symbols,
      pageConfig: state.pageConfig,
      gridSize: state.gridSize,
      showGrid: state.showGrid,
      showRulers: state.showRulers,
      snapToGrid: state.snapToGrid,
      setPanOffset: state.setPanOffset,
      setViewTransform: state.setViewTransform,
      setTool: state.setTool,
      setSelectedIds: state.setSelectedIds,
      setProcessingStatus: state.setProcessingStatus,
      saveToHistory: state.saveToHistory,
      detectRooms: state.detectRooms,
      addSketch: state.addSketch,
      addDimension: state.addDimension,
      updateDimension: state.updateDimension,
      deleteDimension: state.deleteDimension,
      addSymbol: state.addSymbol,
      updateSymbol: state.updateSymbol,
      deleteSymbol: state.deleteSymbol,
      addWall: state.addWall,
      wallGraphAddChain: state.wallGraphAddChain,
      wallGraphMoveNode: state.wallGraphMoveNode,
      wallGraphMoveEnd: state.wallGraphMoveEnd,
      wallGraphCommitDrag: state.wallGraphCommitDrag,
      wallGraphMoveEdges: state.wallGraphMoveEdges,
      wallGraphFlip: state.wallGraphFlip,
      wallGraphSplit: state.wallGraphSplit,
      wallGraphSetLength: state.wallGraphSetLength,
      deleteSelected: state.deleteSelected,
      updateWall: state.updateWall,
      updateWalls: state.updateWalls,
      updateWallBevel: state.updateWallBevel,
      resetWallBevel: state.resetWallBevel,
      getCornerBevelDots: state.getCornerBevelDots,
      deleteWall: state.deleteWall,
      getWall: state.getWall,
      walls: state.walls,
      rooms: state.rooms,
      wallDrawingState: state.wallDrawingState,
      wallSettings: state.wallSettings,
      sectionLines: state.sectionLines,
      sectionLineDrawingState: state.sectionLineDrawingState,
      startWallDrawing: state.startWallDrawing,
      updateWallPreview: state.updateWallPreview,
      commitWall: state.commitWall,
      cancelWallDrawing: state.cancelWallDrawing,
      startSectionLineDrawing: state.startSectionLineDrawing,
      updateSectionLinePreview: state.updateSectionLinePreview,
      commitSectionLine: state.commitSectionLine,
      cancelSectionLineDrawing: state.cancelSectionLineDrawing,
      setSectionLineDirection: state.setSectionLineDirection,
      flipSectionLineDirection: state.flipSectionLineDirection,
      updateSectionLine: state.updateSectionLine,
      deleteSectionLine: state.deleteSectionLine,
      generateElevationForSection: state.generateElevationForSection,
      regenerateElevations: state.regenerateElevations,
      connectWalls: state.connectWalls,
      createRoomWalls: state.createRoomWalls,
      moveRoom: state.moveRoom,
      hvacElements: state.hvacElements,
      resetViewRequestId: state.resetViewRequestId,
      addHvacElement: state.addHvacElement,
      addHvacElements: state.addHvacElements,
      commitHvacElementCommand: state.commitHvacElementCommand,
      setPipeRoutingSettings: state.setPipeRoutingSettings,
      condensateSettings: state.condensateSettings,
      ductSettings: state.ductSettings,
      pipeRoutingSettings: state.pipeRoutingSettings,
      updateHvacElement: state.updateHvacElement,
      syncAutoDimensions: state.syncAutoDimensions,
      selectWallSegmentAtPoint: state.selectWallSegmentAtPoint,
      selectWallSegmentWithinInterval: state.selectWallSegmentWithinInterval,
      resolveRoomPerimeterWallSegments: state.resolveRoomPerimeterWallSegments,
    }),
    shallow,
  );
  const {
    mousePosition,
    hoveredElementId,
    zoom,
    panOffset,
    setMousePosition: setInteractionMousePosition,
    setHoveredElement,
    setViewTransform: setInteractionViewTransform,
    resetInteractionState,
  } = useDrawingInteractionStore(
    (state) => ({
      mousePosition: state.mousePosition,
      hoveredElementId: state.hoveredElementId,
      zoom: state.zoom,
      panOffset: state.panOffset,
      setMousePosition: state.setMousePosition,
      setHoveredElement: state.setHoveredElement,
      setViewTransform: state.setViewTransform,
      resetInteractionState: state.resetInteractionState,
    }),
    shallow,
  );
  const wallsRef = useRef<Wall[]>(walls);
  const symbolsRef = useRef<SymbolInstance2D[]>(symbols);
  wallsRef.current = walls;
  symbolsRef.current = symbols;

  // Derived values
  const resolvedRealWorldUnit = realWorldUnit ?? displayUnit;
  const _resolvedGridSize = gridSize ?? storeGridSize ?? 20;
  const resolvedShowGrid = showGrid ?? storeShowGrid ?? true;
  const resolvedShowRulers = showRulers ?? storeShowRulers ?? true;
  const resolvedSnapToGrid = snapToGrid ?? storeSnapToGrid ?? true;
  const safeScaleDrawing =
    Number.isFinite(scaleDrawing) && scaleDrawing > 0 ? scaleDrawing : 1;
  const safeScaleReal =
    Number.isFinite(scaleReal) && scaleReal > 0 ? scaleReal : 1;
  const paperPerRealRatio = safeScaleDrawing / safeScaleReal;
  const safePaperPerRealRatio = Math.max(paperPerRealRatio, 0.000001);
  const viewportZoom = zoom * safePaperPerRealRatio;
  const _overlayPanOffset = useMemo(
    () => ({
      x: panOffset.x * safePaperPerRealRatio,
      y: panOffset.y * safePaperPerRealRatio,
    }),
    [panOffset.x, panOffset.y, safePaperPerRealRatio],
  );
  const projectionViewOnly = hybridViewOnly;
  /** The plan's own tools are drawn: in the plan, and through the tilt while its sheet still shows (inert then). */
  const planChromeShown = !projectionViewOnly || planChromeOnSheet;
  const vrfValidationReport = useVrfLiveValidation(hvacElements, vrfRuleProfile, pipeRoutingSettings);
  const condensateValidationReport = useCondensateLiveValidation(hvacElements, condensateSettings, pipeRoutingSettings);
  // The walls and rooms duct plans read (sleeves, fire dampers), synced before any child plans a run.
  const ductBuilding = useDuctBuilding();
  // Where hanger rods anchor: the building's underside (slab soffit, roof underside), synced before any child
  // builds a mesh or a schedule counts a rod (buildingUnderside.ts).
  const rodBuildingParts = useSmartDrawingStore((state) => state.buildingParts);
  useMemo(() => syncActiveBuildingUnderside(rodBuildingParts, walls, rooms), [rodBuildingParts, walls, rooms]);
  // While Auto route keeps to the building (its parts, "inside the ceiling void"), the duct checks and plans read the
  // building's soffit as Auto route does (buildingRoutingState.withBuildingLevels): a duct designed under a roof slab
  // (a rooftop unit's) is not called above the soffit the settings still give.
  const buildingLevels = useBuildingLevels();
  const designDuctSettings = useMemo(
    () => ductSettingsInBuilding(ductSettings, buildingLevels),
    [ductSettings, buildingLevels],
  );
  const ductValidationReport = useDuctLiveValidation(hvacElements, designDuctSettings, rooms, ductBuilding,
    rodBuildingParts.some((part) => part.kind !== "ceiling"));
  useEffect(() => {
    hvacRendererRef.current?.setDuctSettings(designDuctSettings);
    // The pipe clash check plans ducts as obstacles with the document's settings.
    setActiveDuctSettings(designDuctSettings);
  }, [designDuctSettings]);
  // A design-check marker sits on its element: clicking it selects the element; with Shift (or Ctrl/⌘) the element
  // joins the selection or leaves it, as a click on the canvas does.
  // A segment's card sits beside its piece: on the plan, where the plan overlay draws it; in a 3D view, where
  // the camera sees it (read every frame, so the card follows an orbit or a zoom).
  /** A model point on screen in the view shown (plan or 3D): where a duct gap's reconnect chip goes. */
  const gapToClient = useCallback((point: DuctPoint3) => {
    if (!projectionViewOnly) return ductOverlayRef.current?.clientPointOf(point) ?? null;
    const camera = hybridControllerRef.current?.camera;
    const host = hostRef.current;
    if (!camera || !host) return null;
    const hostRect = host.getBoundingClientRect();
    const clip = modelPointToWorld({ x: point.x, y: point.y }, point.z).project(camera);
    if (!Number.isFinite(clip.x) || !Number.isFinite(clip.y) || clip.z < -1 || clip.z > 1) return null;
    return { x: hostRect.left + ((clip.x + 1) / 2) * hostRect.width, y: hostRect.top + ((1 - clip.y) / 2) * hostRect.height };
  }, [projectionViewOnly]);

  const resolveSegmentAnchor = useCallback((focus: SegmentFocus) => {
    const domain = domainOf(focus);
    if (!projectionViewOnly) {
      return domain === "duct"
        ? ductOverlayRef.current?.segmentClientRect(focus.runId, focus.key, focus.anchorMark) ?? null
        : domain === "condensate"
          ? condensateOverlayRef.current?.segmentClientRect(focus.runId, focus.key) ?? null
          : pipeStudioOverlayRef.current?.segmentClientRect(focus.runId, focus.key) ?? null;
    }
    const controller = hybridControllerRef.current;
    const camera = controller?.camera;
    const host = hostRef.current;
    if (!controller || !camera || !host) return null;
    const state = useSmartDrawingStore.getState();
    const hostRect = host.getBoundingClientRect();
    // On the piece as the view draws it: flat while the plan fades into 3D, rising with the model after.
    const reveal = modelRevealScaleForPolar(controller.polar);
    if (domain !== "duct") return pipeSegmentClientRect3D(state.hvacElements, focus, camera, hostRect, reveal);
    const rect = segmentClientRect3D(state.hvacElements, state.ductSettings, focus, camera, hostRect, reveal);
    // A straight's resize grips (its ends, sides and top): its card (not its chip) keeps clear of them.
    if (rect && (/^leg:\d+$/.test(focus.key) || focus.key === "end:flex")) {
      const avoid = { left: rect.left - 18, top: rect.top - 18, right: rect.right + 18, bottom: rect.bottom + 18 };
      for (const grip of ductResizeGrips(state.hvacElements, state.ductSettings, focus.runId, focus.key, { probe: false })) {
        const clip = modelPointToWorld({ x: grip.point.x, y: grip.point.y }, grip.point.z * reveal).project(camera);
        if (!Number.isFinite(clip.x) || !Number.isFinite(clip.y) || clip.z < -1 || clip.z > 1) continue;
        const x = hostRect.left + ((clip.x + 1) / 2) * hostRect.width;
        const y = hostRect.top + ((1 - clip.y) / 2) * hostRect.height;
        avoid.left = Math.min(avoid.left, x - 18);
        avoid.right = Math.max(avoid.right, x + 18);
        avoid.top = Math.min(avoid.top, y - 18);
        avoid.bottom = Math.max(avoid.bottom, y + 18);
      }
      return { ...rect, avoid };
    }
    return rect;
  }, [projectionViewOnly]);
  // The services whose runs' pieces have cards: ducts, refrigerant lines (read with the active rule profile and the
  // live design checks) and condensate drains (with the project's drainage settings and checks), all in the
  // document's unit system.
  const segmentProviders = useMemo(() => {
    const unitSystem = ductSettings.unitSystem ?? "si";
    return [
      createDuctSegmentProvider(ductSettings, rooms),
      createRefrigerantSegmentProvider({ profile: vrfRuleProfile, report: vrfValidationReport, unitSystem }),
      createCondensateSegmentProvider({ settings: condensateSettings, routingSettings: pipeRoutingSettings, walls, rooms, report: condensateValidationReport, unitSystem }),
    ];
  }, [ductSettings, vrfRuleProfile, vrfValidationReport, condensateSettings, pipeRoutingSettings, walls, rooms, condensateValidationReport]);
  const segmentProvidersRef = useRef(segmentProviders);
  segmentProvidersRef.current = segmentProviders;
  const selectFromDesignCheck = useCallback((elementId: string, additive = false) => {
    setSelectedIds(selectionAfterMarkerClick(useSmartDrawingStore.getState().selectedIds, elementId, additive));
  }, [setSelectedIds]);
  // The building's checks (units in the void, services in the structure, roof pitch, ceilings): with building parts only.
  const buildingCheckReportNow = useMemo(
    () => (rodBuildingParts.length ? buildingCheckReport(hvacElements, resolveBuilding(rodBuildingParts, walls, rooms)) : null),
    [rodBuildingParts, hvacElements, walls, rooms],
  );
  // Packaged, rooftop and split units' checks (isolators, split pairing and lines, traps, outlets, clearances): with
  // such units only.
  const trapSealMarginMm = condensateSettings.trapSealMarginMm;
  const packagedCheckReportNow = useMemo(
    () => (hvacElements.some((element) => element.type === "packaged-ac" || element.type === "condensing-unit" || element.type === "air-handler")
      ? packagedCheckReport(hvacElements, { trapSealMarginMm }) : null),
    [hvacElements, trapSealMarginMm],
  );
  // One design-check list: refrigerant (VRF) rules, condensate drainage rules, duct (DU_*) checks, the building's and
  // the packaged and split units'.
  const designCheckReport = useMemo(() => {
    const merged = mergeValidationReports(mergeValidationReports(vrfValidationReport, condensateValidationReport), ductValidationReport);
    const withBuilding = buildingCheckReportNow ? mergeValidationReports(merged, buildingCheckReportNow) : merged;
    return packagedCheckReportNow ? mergeValidationReports(withBuilding, packagedCheckReportNow) : withBuilding;
  }, [vrfValidationReport, condensateValidationReport, ductValidationReport, buildingCheckReportNow, packagedCheckReportNow]);
  // Dev-only scripted-verification handle; the literal NODE_ENV test lets
  // bundlers strip the block from production builds.
  useEffect(() => {
    if (process.env.NODE_ENV !== "development" || typeof window === "undefined") {
      return undefined;
    }
    const root = window as unknown as Record<string, unknown>;
    root.__PROVACX_DEBUG__ = {
      getHvacElements: () => hvacElements,
      getVrfReport: () => vrfValidationReport,
      getCondensateReport: () => condensateValidationReport,
      getDuctReport: () => ductValidationReport,
      getDesignCheckReport: () => designCheckReport,
      getPipeSnapTargets: () => getRefrigerantPipeBundleSnapTargets(hvacElements),
      getPipeVisual: (elementId: string) => {
        const target = hvacElements.find((candidate) => candidate.id === elementId);
        return target ? buildRefrigerantPipeVisual(target, hvacElements) : null;
      },
      /** A unit's maker stubs in world coordinates, and how its field lines and drain meet them. */
      getUnitConnections: (unitId: string) => unitConnectionReport(hvacElements, unitId),
      /** What the pipe is welded to, and what each of its corners is made of. */
      getPipeEnvironment: (elementId: string) => {
        const target = hvacElements.find((candidate) => candidate.id === elementId);
        if (!target || !isEditablePipe(target)) return null;
        const skeleton = pipeDesignSkeleton(target);
        const environment = analysePipeEnvironment(target, hvacElements, skeleton, resolvePipeRuleContext(target));
        return { ...environment, summary: describePipeEnvironment(environment),
          designNodes: skeleton.nodes, legs: skeleton.legs };
      },
      /** Condensate: unit drain outlets, the open preview, and a scripted generate/apply. */
      getDrainPorts: () => getIndoorUnitDrainPorts(hvacElements),
      getCondensatePreview: () => useCondensatePreviewStore.getState().result,
      getSelectedIds: () => [...useSmartDrawingStore.getState().selectedIds],
      select: (ids: string[]) => setSelectedIds(ids),
      generateCondensate: (scope: 'drawing' | 'selection' = 'drawing') => runAutoRoute({ services: { gas: false, liquid: false, condensate: true }, scope, profile: vrfRuleProfile }),
      /** One Auto route for the ticked services (preview; apply with applyAutoRoute). */
      autoRoute: (services: { gas: boolean; liquid: boolean; condensate: boolean; supplyDuct?: boolean; returnDuct?: boolean }, scope: 'drawing' | 'selection' = 'drawing',
        duct?: { shape: 'rectangular' | 'rect' | 'round' | 'optimal'; fanSpeed: 'p-hi' | 'hi' | 'me' | 'lo'; rebuildExisting: boolean }, inlineTasks = false) =>
        runAutoRoute({ services, scope, profile: vrfRuleProfile, duct, inlineTasks }),
      /** The finished proposal (null while a run is under way, though the overlays show what has finished). */
      getAutoRoutePreview: () => {
        const { running, unified } = useCondensatePreviewStore.getState();
        return running ? null : unified;
      },
      /** Where a run has got: its stage, and how many elements of each service the overlays show so far. */
      getAutoRouteState: () => {
        const { running, unified, progress } = useCondensatePreviewStore.getState();
        return { running, stage: progress?.stage ?? null, fraction: progress?.fraction ?? null, shown: {
          ducts: unified?.ducts?.elementsToAdd.length ?? 0, refrigerant: unified?.refrigerant?.elementsToAdd.length ?? 0, condensate: unified?.condensate?.elementsToAdd.length ?? 0,
        } };
      },
      /** Speed checks: a scene and its settings as saved, put in as they are (not undoable: a driver puts back what it read). */
      readScene: () => {
        const { hvacElements: elements, walls, rooms, pipeRoutingSettings, ductSettings, condensateSettings, buildingParts: parts, buildingSettings } = useSmartDrawingStore.getState();
        return { hvacElements: elements, walls, rooms, pipeRoutingSettings, ductSettings, condensateSettings, buildingParts: parts, buildingSettings };
      },
      loadScene: (scene: Record<string, unknown>) => useSmartDrawingStore.setState(scene as never),
      /** Records the drawing as it is now as an undo step (after loadScene, so an Undo test goes back to the scene loaded). */
      saveHistory: (label: string) => useSmartDrawingStore.getState().saveToHistory(label),
      approveAllHops: () => {
        const store = useCondensatePreviewStore.getState();
        for (const hop of store.unified?.condensate?.hopProposals ?? []) if (!store.approvedHopKeys.includes(hop.key)) store.toggleHop(hop.key);
      },
      applyAutoRoute: () => applyAutoRoutePreview(),
      /** Put it right: whether it works, and what it did for its preview (its changes, what is still open, each round). */
      getPutRight: () => {
        const { running, outcome } = usePutRightStore.getState();
        return { running, outcome: outcome ? {
          changes: outcome.changes.map((change) => ({ kind: change.kind, key: change.key, title: change.title, unitIds: change.unitIds })),
          stillOpen: outcome.stillOpen, rounds: outcome.rounds, seconds: outcome.seconds, stoppedBecause: outcome.stoppedBecause, log: outcome.log,
        } : null };
      },
      discardAutoRoute: () => discardAutoRoutePreview(),
      planCondensate: () => {
        const state = useSmartDrawingStore.getState();
        return generateCondensateNetwork([...state.hvacElements], {
          settings: state.condensateSettings, routingSettings: state.pipeRoutingSettings,
          walls: state.walls, rooms: state.rooms,
        });
      },
      applyCondensate: () => applyAutoRoutePreview(),
      getCondensateProfile: (elementId: string) => {
        const target = hvacElements.find((candidate) => candidate.id === elementId);
        return target && isCondensatePipe(target) ? readCondensatePipeSpec(target) : null;
      },
      /** Ducts: air collars, plans, BOM/schedule, and a scripted run from a collar. */
      getAirPorts: () => listAirPorts(hvacElements),
      /** Air terminals' spigots (diffusers and grilles) a run can finish on. */
      getTerminalPorts: () => listTerminalPorts(hvacElements),
      /** Auto duct: generate a preview for a unit and terminals, read it back, apply it (one undo). */
      autoDuct: (request: Parameters<typeof generateAutoDuctPreview>[0]) => generateAutoDuctPreview(request),
      getAutoDuctPreview: () => {
        const result = useDuctAutoPreviewStore.getState().result;
        return result ? {
          unitId: result.unitId, airflowM3h: result.airflowM3h, airflowSource: result.airflowSource, requiredEspPa: result.requiredEspPa, maxEspPa: result.maxEspPa,
          runs: result.runs.map((run) => run.id), removeIds: result.removeIds,
          turnedTerminals: (result.terminalUpdates ?? []).map((element) => ({ id: element.id, spigotSide: readDuctTerminalSpec(element)?.spigotSide ?? null })),
          issues: [...result.issues, ...result.services.flatMap((service) => service.issues)].map((issue) => `${issue.severity}:${issue.code}: ${issue.message}`),
          services: result.services.map((service) => ({
            service: service.service, layout: service.layout, label: service.label, trunkSections: service.trunkSections, candidates: service.candidates,
            terminals: service.terminals, indexPa: service.pressure?.indexPa ?? null,
            sizing: service.sizingReport ? {
              basis: service.sizingReport.basis, errors: service.sizingReport.errors, warnings: service.sizingReport.warnings,
              sections: service.sizingReport.sections.map((section) => ({ run: section.runLabel, airflow: section.airflowM3h, size: section.section, velocity: section.velocityMs, friction: section.frictionPaPerM, setBy: section.setBy })),
            } : null,
          })),
          sizing: result.sizing,
          runLegs: result.runs.map((run) => ({ id: run.id, legs: readDuctRunSpec(run)?.legs ?? [], sizing: readDuctRunSpec(run)?.sizing ?? null })),
        } : null;
      },
      applyAutoDuct: () => applyAutoDuctPreview(),
      /** Air systems: each ducted unit's supply and return terminals, the unassigned ones, and the assignment commands. */
      getAirSystems: () => {
        const state = useSmartDrawingStore.getState();
        const analysis = analyseAirSystems(state.hvacElements, state.rooms);
        const member = (entry: AirSystemMember) => ({
          id: entry.terminal.id, tag: entry.tag, source: entry.source, mismatch: entry.mismatch, serviceMismatch: entry.serviceMismatch,
          connectedTo: entry.connection?.unitId ?? null, airflowM3h: Math.round(entry.airflowM3h), roomId: entry.roomId,
        });
        return {
          systems: analysis.systems.map((system) => ({
            unitId: system.unit.id, tag: system.tag, color: system.color, airflowM3h: system.airflowM3h, roomIds: system.roomIds,
            supply: system.supply.members.map(member), return: system.return.members.map(member),
          })),
          unassigned: analysis.unassigned.map((terminal) => terminal.id),
        };
      },
      assignTerminals: (unitId: string, terminalIds: string[]) => assignTerminalsToUnit(unitId, terminalIds),
      unassignTerminals: (terminalIds: string[]) => unassignTerminals(terminalIds),
      autoAssignTerminals: (unitId?: string) => autoAssignTerminals(unitId ? { unitId } : {}),
      setAirSystemPick: (unitId: string | null) => useAirSystemUiStore.getState().setPickUnit(unitId),
      getTerminalSchedule: () => {
        const state = useSmartDrawingStore.getState();
        return airTerminalSchedule(analyseAirSystems(state.hvacElements, state.rooms), state.ductSettings, new Map(state.rooms.map((room) => [room.id, room.name])));
      },
      /** Room outlines (scripted placement of room-mounted equipment). */
      getRooms: () => useSmartDrawingStore.getState().rooms.map((room) => ({ id: room.id, name: room.name, vertices: room.vertices, designCriteria: room.designCriteria ?? null })),
      /** Wall centre lines and thicknesses (scripted auto-layout checks). */
      getWalls: () => useSmartDrawingStore.getState().walls.map((wall) => ({ id: wall.id, startPoint: wall.startPoint, endPoint: wall.endPoint, thickness: wall.thickness })),
      /** The solved walls as every view sees them: bodies, junction cores and each wall's selection shape. */
      getWallReport: () => {
        const state = useSmartDrawingStore.getState();
        return { ...wallDebugReport(state.walls, state.rooms.length, state.selectedIds), activeTool: state.activeTool };
      },
      updateWall: (id: string, updates: Partial<Wall>) => useSmartDrawingStore.getState().updateWall(id, updates, { skipHistory: true }),
      setWallHeight: (ids: string[], height: number) => useSmartDrawingStore.getState().wallGraphSetParams(ids, { height }),
      /** Exports the document and opens it again, as saving and reopening does, without writing to the saved project. */
      roundTripDocument: () => {
        const store = useSmartDrawingStore.getState();
        store.importFromJSON(store.exportToJSON());
        return true;
      },
      /**
       * One wall committed as the wall tool commits it (one undo), for scripted checks. The canvas tool also splits
       * the walls it meets at a T, and room detection then loses the rooms either side; this path keeps the rooms.
       */
      addWall: (start: { x: number; y: number }, end: { x: number; y: number }, tool: 'wall' | 'partition-wall' = 'wall') => {
        const store = useSmartDrawingStore.getState();
        store.setTool(tool);
        store.startWallDrawing(start);
        store.updateWallPreview(end);
        const id = store.commitWall();
        store.cancelWallDrawing();
        store.setTool('select');
        return id;
      },
      /** Every wall penetration of the drawing's duct runs: the run, its mark, the wall, the sleeve opening and its fire damper. */
      getPenetrations: () => {
        const state = useSmartDrawingStore.getState();
        return state.hvacElements.filter(isDuctElement).flatMap((element) => (getDuctRunPlan(element, state.hvacElements, state.ductSettings)?.penetrations ?? [])
          .map((penetration) => ({
            runId: element.id, mark: penetration.mark, key: penetration.key, wallId: penetration.wallId, rooms: penetration.rooms, exterior: penetration.exterior,
            fireDamper: penetration.fireDamper, damperMark: penetration.damperMark ?? null, opening: penetration.opening, point: penetration.point,
            bottomZ: penetration.bottomZ, angleDeg: penetration.angleDeg, onFlex: penetration.onFlex,
          })));
      },
      getDuctPlan: (elementId: string) => {
        const state = useSmartDrawingStore.getState();
        const target = state.hvacElements.find((candidate) => candidate.id === elementId);
        return target && isDuctElement(target) ? getDuctRunPlan(target, state.hvacElements, state.ductSettings) : null;
      },
      getDuctBom: () => {
        const state = useSmartDrawingStore.getState();
        const plans = state.hvacElements.filter(isDuctElement)
          .map((element) => getDuctRunPlan(element, state.hvacElements, state.ductSettings))
          .filter((plan): plan is NonNullable<typeof plan> => plan !== null);
        const supports = plans.map((plan) => getDuctSupportPlan(plan, state.hvacElements, state.ductSettings));
        return { bom: buildDuctBom(plans, supports, state.hvacElements.filter(isDuctTerminalElement)), schedule: buildDuctFabricationSchedule(plans) };
      },
      getDuctSettings: () => useSmartDrawingStore.getState().ductSettings,
      /** The stretches the 3D views last washed for the unit panel's network (proxy names). */
      getNetworkOutlined3D: () => [...lastNetworkOutlined()],
      /** Add elements as one undoable command (scripted checks: e.g. a pipe across a duct). */
      commitHvacElements: (action: string, add: HvacElement[]) =>
        useSmartDrawingStore.getState().commitHvacElementCommand(action, { add, selectedIds: [] }),
      /** Change elements as one undoable command (scripted checks: e.g. a terminal's spigot turned). */
      commitHvacUpdates: (action: string, updates: Array<{ id: string; updates: Partial<HvacElement> }>) =>
        useSmartDrawingStore.getState().commitHvacElementCommand(action, { updates, selectedIds: [] }),
      getDuctSupports: (id: string) => {
        const state = useSmartDrawingStore.getState();
        const element = state.hvacElements.find((candidate) => candidate.id === id);
        const plan = element ? getDuctRunPlan(element, state.hvacElements, state.ductSettings) : null;
        return plan ? getDuctSupportPlan(plan, state.hvacElements, state.ductSettings) : null;
      },
      setDuctSettings: (updates: Partial<ReturnType<typeof useSmartDrawingStore.getState>['ductSettings']>) =>
        useSmartDrawingStore.getState().setDuctSettings(updates),
      /**
       * A run from a collar; a point's `z` (clear bottom) adds a riser or drop where the level changes. `end` (an air
       * terminal's spigot, say) ends it there; else an end cap.
       */
      drawDuct: (
        unitId: string,
        portId: string,
        points: Array<{ x: number; y: number; z?: number }>,
        legSizes?: Array<{ widthMm: number; heightMm: number }>,
        end?: Parameters<typeof buildDuctRunDraftElement>[0]["end"],
      ) => {
        const state = useSmartDrawingStore.getState();
        const port = listAirPorts(state.hvacElements).find((candidate) => candidate.unitId === unitId && candidate.portId === portId);
        if (!port) return null;
        const element = buildDuctRunDraftElement({ port, points, legSizes, ...(end ? { end } : {}) }, `duct-debug-${Date.now().toString(36)}`);
        return state.commitHvacElementCommand("Draw duct run", { add: [element], selectedIds: [element.id] })[0] ?? null;
      },
      /**
       * A branch exactly as the tool commits it. `offsets` are relative moves
       * from the branch's start, so a script need not know the wall or outlet point.
       */
      drawDuctBranch: (request: {
        parentId: string;
        kind: "tap" | "split";
        legIndex?: number;
        stationMm?: number;
        side: 1 | -1;
        style?: "shoe-45" | "straight" | "spin-in" | "conical" | "round-tee" | "round-conical" | "round-lateral" | "y" | "bullhead" | "wye";
        vcd?: boolean;
        widthMm: number;
        heightMm: number;
        /** Round branch (take-offs only, with a spin-in or conical collar). */
        diameterMm?: number;
        /** Relative moves; `dz` changes the level (a riser or drop at the point before). */
        offsets: Array<{ x: number; y: number; dz?: number }>;
        legSizes?: Array<{ widthMm: number; heightMm: number }>;
      }) => {
        const state = useSmartDrawingStore.getState();
        const parent = state.hvacElements.find((candidate) => candidate.id === request.parentId);
        if (!parent || !isDuctElement(parent)) return null;
        const section = request.diameterMm ? roundLeg(request.diameterMm) : { widthMm: request.widthMm, heightMm: request.heightMm };
        const tapStyle = request.style === "straight" || request.style === "spin-in" || request.style === "conical"
          || request.style === "round-tee" || request.style === "round-conical" || request.style === "round-lateral"
          ? request.style : request.diameterMm ? "spin-in" : "shoe-45";
        const origin = request.kind === "tap"
          ? tapOrigin(parent, state.ductSettings, {
            legIndex: request.legIndex ?? 0, stationMm: request.stationMm ?? 0, side: request.side,
            style: tapStyle, vcd: request.vcd ?? true,
          }, request.legSizes?.[0] ?? section)
          : splitOrigin(parent, state.ductSettings, {
            side: request.side, style: request.style === "bullhead" || request.style === "wye" ? request.style : "y", vcd: request.vcd ?? false,
          }, request.legSizes?.[0] ?? section);
        if (!origin || origin.kind === "port") return null;
        let cursor = { ...origin.point, z: origin.bottomZ };
        const points = request.offsets.map((offset) => (cursor = { x: cursor.x + offset.x, y: cursor.y + offset.y, z: cursor.z + (offset.dz ?? 0) }));
        const draft = buildDuctRunDraft(
          { origin, points, legSizes: request.legSizes ?? [section] },
          `duct-debug-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          state.hvacElements,
        );
        return state.commitHvacElementCommand("Draw duct branch", ductRunDraftCommand(draft))[0] ?? null;
      },
      worldToClient: (point: { x: number; y: number }) => {
        if (!fabricCanvas) return null;
        const viewport = fabricCanvas.viewportTransform;
        if (!viewport) return null;
        const screen = worldToScreenFromFabricViewport(point, viewport as unknown as readonly [number, number, number, number, number, number]);
        const rect = fabricCanvas.getElement().getBoundingClientRect();
        return { x: rect.left + screen.x, y: rect.top + screen.y };
      },
      /** The duct segment under the pointer and the one whose card is pinned. */
      getSegmentFocus: () => {
        const { hovered, pinned } = useSegmentUiStore.getState();
        return { hovered, pinned };
      },
      /** A run's segments in path order, each with a plan point inside it. */
      getDuctSegments: (runId: string) => {
        const state = useSmartDrawingStore.getState();
        const element = state.hvacElements.find((candidate) => candidate.id === runId);
        const plan = element ? getDuctRunPlan(element, state.hvacElements, state.ductSettings) : null;
        return plan ? ductSegments(plan).map((segment) => ({
          key: segment.key, kind: segment.kind, title: segment.title, size: segment.size, detail: segment.detail, marks: segment.marks,
          hotspot: segmentHotspot(plan, segment.key),
          // Other places on it (along its pieces' centrelines), for a click where its card covers the hotspot.
          spots: segment.pieceIndices.flatMap((index) => {
            const piece = plan.pieces[index];
            return piece ? [0.2, 0.5, 0.8].map((t) => ({ x: piece.start.x + (piece.end.x - piece.start.x) * t, y: piece.start.y + (piece.end.y - piece.start.y) * t })) : [];
          }),
        })) : null;
      },
      /** The segment card option being previewed: its service, its id and the elements it changes. */
      getSegmentPreview: () => {
        const { preview } = useSegmentUiStore.getState();
        return preview ? { domain: domainOf(preview), optionId: preview.optionId, ids: preview.updates.map((element) => element.id) } : null;
      },
      /** A refrigerant line's pieces in path order, each with a plan point and a model point half way along it. */
      getRefrigerantPieces: (runId: string) => {
        const state = useSmartDrawingStore.getState();
        const element = state.hvacElements.find((candidate) => candidate.id === runId);
        const line = element ? refrigerantLineOf(element, state.hvacElements) : null;
        return line ? line.pieces.map((piece) => {
          const middle = pieceMidpoint(piece);
          return { key: piece.key, kind: piece.kind, ordinal: piece.ordinal, lengthMm: piece.lengthMm, angleDeg: piece.angleDeg ?? null, hotspot: { x: middle.x, y: middle.y }, hotspot3D: middle };
        }) : null;
      },
      /** How long each option of a piece's card takes to judge the first time on this drawing (ms). */
      timeSegmentOptions: (domain: string, runId: string, key: string) => {
        const provider = segmentProvidersRef.current.find((candidate) => candidate.domain === domain) as SegmentProvider | undefined;
        const focus = { domain, runId, key, anchorMark: null, view: '2d' } as SegmentFocus;
        const model = provider?.model(useSmartDrawingStore.getState().hvacElements, focus);
        return model ? model.options.map((option) => {
          const started = performance.now();
          const evaluation = model.evaluate(option);
          return { id: option.id, ms: Math.round(performance.now() - started), refused: evaluation.refused ?? null };
        }) : null;
      },
      /** A drain run's pieces in flow order, with a point on each to rest on (plan and 3D). */
      getCondensatePieces: (runId: string) => {
        const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === runId);
        const run = element ? condensateRunOf(element) : null;
        return run ? run.pieces.map((piece) => {
          const middle = condensatePieceMidpoint(piece);
          return { key: piece.key, kind: piece.kind, ordinal: piece.ordinal, lengthMm: piece.lengthMm, hotspot: { x: middle.x, y: middle.y }, hotspot3D: middle };
        }) : null;
      },
      getCondensateSegmentClientRect2D: (runId: string, key: string) => condensateOverlayRef.current?.segmentClientRect(runId, key) ?? null,
      /** A branch kit's ports and outline in plan, as its segment card draws them. */
      getRefrigerantKit: (elementId: string) => {
        const element = useSmartDrawingStore.getState().hvacElements.find((candidate) => candidate.id === elementId);
        return element ? refrigerantKitOf(element) : null;
      },
      getSegmentFigures: (runId: string, key: string) => {
        const state = useSmartDrawingStore.getState();
        return ductSegmentFigures(state.hvacElements, state.ductSettings, runId, key, state.rooms);
      },
      /** Pick pieces as Ctrl/⌘ (or, `range`, Shift) + click would: [{ runId, key, domain? }]. */
      pickSegments: (list: Array<{ runId: string; key: string; domain?: SegmentFocus["domain"] }>, range = false) => {
        for (const item of list) pickWithModifier({ ...item, anchorMark: null, view: "2d" }, range);
        return useSegmentUiStore.getState().picked.map(({ domain, runId, key }) => ({ domain: domain ?? "duct", runId, key }));
      },
      getPicks: () => useSegmentUiStore.getState().picked.map(({ domain, runId, key }) => ({ domain: domain ?? "duct", runId, key })),
      /** What Delete would take now, then Delete's piece path (true when pieces were deleted). */
      getDeletablePicks: () => deletablePicks().map(({ domain, runId, key }) => ({ domain: domain ?? "duct", runId, key })),
      deletePicks: () => deletePickedPieces(),
      /** Every duct open end: where, which way it faces, and the gap it remembers. */
      getOpenEnds: () => ductOpenEnds(useSmartDrawingStore.getState().hvacElements),
      /** Every refrigerant line's open end that remembers a gap. */
      getPipeOpenEnds: () => refrigerantOpenEnds(useSmartDrawingStore.getState().hvacElements),
      /** Every drain's open end that remembers a gap, and the drain being drawn by hand (if any). */
      getDrainOpenEnds: () => condensateOpenEnds(useSmartDrawingStore.getState().hvacElements),
      getDrainDraw: () => useDrainDrawStore.getState().session,
      /** The drain tool: armed (waiting for a start), the fall a network it starts takes, and the drain being drawn. */
      getDrainTool: () => useDrainDrawStore.getState(),
      /** Takes the drain tool out (as its toolbox tile does). */
      armDrainTool: (fallPercent?: number | null) => armDrainTool({ fallPercent }),
      /** Where the drain tool may start: open drain ends, and the outlets (with riser feet) of units that drain nowhere. */
      getDrainStarts: () => {
        const state = useSmartDrawingStore.getState();
        return drainDrawStarts(state.hvacElements, state.condensateSettings);
      },
      /** What the pipe tool would continue from a plan point: a pair's two ends, or one line's (within `reachMm`). */
      getPipeExtensionTarget: (point: Point2D, reachMm = 5) => {
        const target = findNearestRefrigerantPipeExtensionTarget(useSmartDrawingStore.getState().hvacElements, point, reachMm);
        return target ? { lineMode: target.lineMode, point: target.bundle.point, gasPoint: target.bundle.gasPoint, liquidPoint: target.bundle.liquidPoint, connectionKind: target.bundle.connectionKind } : null;
      },
      /** The ways to reconnect a gap (a duct's or a refrigerant line's), best first (what the chip offers). */
      getGapProposal: (gapId: string) => {
        const state = useSmartDrawingStore.getState();
        const result = proposeGap(state.hvacElements, gapId, state.ductSettings);
        return {
          domain: result.domain, reason: result.reason,
          candidates: result.candidates.map(({ key, label, lengthMm, elbows, bridge, bridges, updates, removeIds }) => ({ key, label, lengthMm, elbows, bridge, bridges: bridges ?? [bridge], updateIds: updates.map((element) => element.id), removeIds })),
        };
      },
      /** The gap the chip is showing, and the way shown. */
      getGapChip: () => {
        const { gapId, proposals, index } = useDuctGapStore.getState();
        return gapId ? { gapId, index, way: proposals?.candidates[index]?.key ?? null, ways: proposals?.candidates.map((candidate) => candidate.key) ?? [] } : null;
      },
      /** A model point half way up a segment's first piece (where a pointer rests on it in 3D), or null. */
      getSegmentHotspot3D: (runId: string, key: string) => {
        const state = useSmartDrawingStore.getState();
        const element = state.hvacElements.find((candidate) => candidate.id === runId);
        const plan = element ? getDuctRunPlan(element, state.hvacElements, state.ductSettings) : null;
        return plan ? segmentHotspot3D(plan, key) : null;
      },
      /** A segment's box (its anchor piece's, given its mark) as the 3D camera sees it, in client pixels; null in the plan view. */
      getSegmentClientRect3D: (runId: string, key: string, anchorMark: string | null = null) => {
        const camera = hybridControllerRef.current?.camera;
        const host = hostRef.current;
        if (!camera || !host) return null;
        const state = useSmartDrawingStore.getState();
        return segmentClientRect3D(state.hvacElements, state.ductSettings, { runId, key, anchorMark }, camera, host.getBoundingClientRect());
      },
      /** A refrigerant piece's box (and the point its leader ends on) as the plan draws it, in client pixels. */
      getPipeSegmentClientRect2D: (runId: string, key: string) => pipeStudioOverlayRef.current?.segmentClientRect(runId, key) ?? null,
      /** A refrigerant piece's box as the 3D camera sees it, in client pixels; null without a 3D camera. */
      getPipeSegmentClientRect3D: (runId: string, key: string) => {
        const camera = hybridControllerRef.current?.camera;
        const host = hostRef.current;
        if (!camera || !host) return null;
        return pipeSegmentClientRect3D(useSmartDrawingStore.getState().hvacElements, { runId, key }, camera, host.getBoundingClientRect());
      },
      /** A model point (mm, z up) where the 3D views draw it, in client pixels; null without a 3D camera. */
      modelToClient3D: (point: { x: number; y: number; z: number }) => {
        const camera = hybridControllerRef.current?.camera;
        const host = hostRef.current;
        if (!camera || !host) return null;
        camera.updateMatrixWorld();
        const clip = modelPointToWorld({ x: point.x, y: point.y }, point.z).project(camera);
        const rect = host.getBoundingClientRect();
        return { x: rect.left + ((clip.x + 1) / 2) * rect.width, y: rect.top + ((1 - clip.y) / 2) * rect.height };
      },
      /** A slab's, roof's or ceiling's drag handles (model mm, z up) as the plan grips and the 3D handles place them. */
      /** The move (or ceiling move) being previewed mid-drag, as it would be stored; null when none. */
      getMovePreview: () => {
        const plan = lastMovePlanRef.current;
        return plan ? { updated: plan.updated, add: plan.add, removeIds: plan.removeIds, label: plan.label } : null;
      },
      getBuildingHandles: (partId: string) => {
        const state = useSmartDrawingStore.getState();
        const part = state.buildingParts.find((candidate) => candidate.id === partId);
        return part ? buildingHandles(part, resolveBuilding(state.buildingParts, state.walls, state.rooms))
          .map((handle) => ({ id: handle.id, kind: handle.kind, index: handle.index ?? null, motion: handle.motion, point: handle.point, outward: handle.outward ?? null })) : null;
      },
      /** Frame a model box (mm, z up) in the current 3D view, as a Fit to it would; until the scene changes, Fit keeps this box. */
      frame3D: (min: { x: number; y: number; z: number }, max: { x: number; y: number; z: number }) => {
        const controller = hybridControllerRef.current;
        if (!controller) return false;
        controller.setContentBounds(new Box3().setFromPoints([modelPointToWorld({ x: min.x, y: min.y }, min.z), modelPointToWorld({ x: max.x, y: max.y }, max.z)]));
        return controller.fitContent(undefined, false);
      },
      /** Turn the 3D camera about its target (degrees: polar from straight down, azimuth about the vertical). */
      orbit3D: (polarDeg: number, azimuthDeg: number) => {
        hybridControllerRef.current?.orbitTo((polarDeg * Math.PI) / 180, (azimuthDeg * Math.PI) / 180, false);
      },
    };
    return () => {
      delete root.__PROVACX_DEBUG__;
    };
  }, [fabricCanvas, hvacElements, vrfValidationReport, condensateValidationReport, ductValidationReport, designCheckReport]);
  const appliedVrfProfileRoutingKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vrfRuleProfile) {
      appliedVrfProfileRoutingKeyRef.current = null;
      return;
    }
    const routingSettings = routingSettingsFromRuleProfile(vrfRuleProfile);
    const routingKey = `${vrfRuleProfile.id}:${JSON.stringify(routingSettings)}`;
    if (appliedVrfProfileRoutingKeyRef.current === routingKey) return;
    appliedVrfProfileRoutingKeyRef.current = routingKey;
    setPipeRoutingSettings(routingSettings);
  }, [setPipeRoutingSettings, vrfRuleProfile]);
  const safeGridSubdivisions =
    Number.isFinite(gridSubdivisions) && gridSubdivisions >= 1
      ? Math.max(1, Math.floor(gridSubdivisions))
      : 1;
  const baseGridMajorMm =
    gridMode === "real"
      ? toMillimeters(majorGridSize, resolvedRealWorldUnit) * paperPerRealRatio
      : toMillimeters(majorGridSize, paperUnit);
  const configuredGridMajorPaperPx = Math.max(baseGridMajorMm * MM_TO_PX, 0.5);
  const effectiveSnapGridSize = Math.max(
    configuredGridMajorPaperPx / safeGridSubdivisions / safePaperPerRealRatio,
    0.5,
  );
  // The same step expressed in real millimetres — the space wall/room/dimension
  // tools snap in.
  const snapStepMm = effectiveSnapGridSize * PX_TO_MM;
  // Bind every tool's grid step to the board's visible sub-grid (and the
  // ribbon snap toggle) so previews and commits land where the grid says they
  // will, at any unit, scale or grid density. `wallSettings.gridSize` remains
  // in documents for backward compatibility but no longer drives snapping.
  const wallSettings = useMemo(
    () => ({
      ...storeWallSettings,
      gridSize: snapStepMm,
      snapToGrid: resolvedSnapToGrid,
    }),
    [storeWallSettings, snapStepMm, resolvedSnapToGrid],
  );
  // Dimension labels follow the assigned display unit when the format is
  // 'auto' (mm/cm → mm, m → m, ft-in → ft-in) so measurements read the same
  // on rulers, dimensions and the coordinate readout.
  const dimensionSettings = useMemo(
    () => ({
      ...storeDimensionSettings,
      preferredUnit:
        displayUnit === "m"
          ? ("m" as const)
          : displayUnit === "ft-in"
            ? ("ft-in" as const)
            : ("mm" as const),
    }),
    [storeDimensionSettings, displayUnit],
  );
  // While a drawing tool is active with snapping on, the ruler cursor lines
  // and the HUD track the grid-snapped point — where the vertex will actually
  // land — instead of the raw mouse position.
  const drawingToolActive =
    tool === "wall" ||
    tool === "partition-wall" ||
    tool === "room" ||
    tool === "dimension" ||
    tool === "refrigerant-pipe" ||
    tool === "duct";
  const cursorSnapActive =
    resolvedSnapToGrid && drawingToolActive && !projectionViewOnly;
  const displayMousePosition = useMemo(
    () =>
      cursorSnapActive
        ? snapPointToGrid(mousePosition, effectiveSnapGridSize)
        : mousePosition,
    [cursorSnapActive, mousePosition, effectiveSnapGridSize],
  );
  const _rulerMousePosition = useMemo(
    () => ({
      x: displayMousePosition.x * safePaperPerRealRatio,
      y: displayMousePosition.y * safePaperPerRealRatio,
    }),
    [displayMousePosition, safePaperPerRealRatio],
  );
  const boardFormatLength = useCallback(
    (mm: number) => formatDistance(mm, displayUnit),
    [displayUnit],
  );
  const rulerSize = 24;
  const leftRulerWidth = Math.round(rulerSize * 1.2);
  const originOffset = resolvedShowRulers
    ? { x: leftRulerWidth, y: rulerSize }
    : { x: 0, y: 0 };
  const hostWidth = Math.max(1, viewportSize.width - originOffset.x);
  const hostHeight = Math.max(1, viewportSize.height - originOffset.y);
  // `pageConfig` is stored in page pixels (96 dpi); the hybrid 3D world is in
  // millimetres. Convert once so the 3D page plane shares the exact same space
  // as walls/rooms/objects before the tilt begins.
  const pageWidthMm = pageConfig.width * PX_TO_MM;
  const pageHeightMm = pageConfig.height * PX_TO_MM;
  const hybridDrawingBounds = useMemo(() => {
    const points: Point2D[] = [];
    const addPoint = (point: Point2D | null | undefined): void => {
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        points.push({ x: point.x, y: point.y });
      }
    };
    rooms.forEach((room) => {
      room.vertices.forEach(addPoint);
      room.holes?.forEach((hole) => hole.forEach(addPoint));
    });
    walls.forEach((wall) => {
      addPoint(wall.startPoint);
      addPoint(wall.endPoint);
    });
    hvacElements.forEach((element) => {
      addPoint(element.position);
      addPoint({ x: element.position.x + element.width, y: element.position.y });
      addPoint({
        x: element.position.x + element.width,
        y: element.position.y + element.depth,
      });
      addPoint({ x: element.position.x, y: element.position.y + element.depth });
    });
    symbols.forEach((symbol) => addPoint(symbol.position));

    if (points.length === 0) {
      return {
        center: { x: pageWidthMm / 2, y: pageHeightMm / 2 },
        radius: Math.max(pageWidthMm, pageHeightMm) / 2,
      };
    }

    const bounds = points.reduce(
      (acc, point) => ({
        minX: Math.min(acc.minX, point.x),
        minY: Math.min(acc.minY, point.y),
        maxX: Math.max(acc.maxX, point.x),
        maxY: Math.max(acc.maxY, point.y),
      }),
      {
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: Number.NEGATIVE_INFINITY,
        maxY: Number.NEGATIVE_INFINITY,
      },
    );
    const width = Math.max(1, bounds.maxX - bounds.minX);
    const height = Math.max(1, bounds.maxY - bounds.minY);
    return {
      center: {
        x: bounds.minX + width / 2,
        y: bounds.minY + height / 2,
      },
      radius: Math.max(width, height, Math.hypot(width, height) / 2),
    };
  }, [hvacElements, pageHeightMm, pageWidthMm, rooms, symbols, walls]);
  // The render pump owns the exact sheet projection and opacity. React only
  // switches editing and screen chrome at the flat/engaged boundary.
  const planLayerOpacity = clampNumber(1 - hybridView.blend, 0, 1);
  const projectionPlaneStyle = useMemo(
    () => ({
      // The whole 2D stack (Fabric canvas + pipe overlays + HUD) is ONE sheet
      // of paper. The hybrid render pump tilts it per frame with the EXACT
      // affine camera projection of the model plane (planSheetTransform) and
      // fades it through the tuned polar band — transform/opacity are written
      // imperatively there, never through React, so the sheet moves in the
      // same frame as the 3D scene and the drawing stays glued to the paper.
      transformOrigin: "0 0" as const,
      willChange:
        planLayerOpacity < 0.999 || hybridView.isInteracting
          ? ("transform, opacity" as const)
          : ("auto" as const),
      // Sit above the 3D canvas (z-0) so the crisp DOM overlays the 3D scene while
      // flat; as it fades on tilt, the 3D grid + content (below) take over.
      zIndex: 1 as const,
    }),
    [hybridView.isInteracting, planLayerOpacity],
  );

  const objectDefinitionsById = useMemo(
    () =>
      new Map(
        objectDefinitions.map((definition) => [definition.id, definition]),
      ),
    [objectDefinitions],
  );
  const equipmentDefinitionsById = useMemo(
    () =>
      new Map(
        equipmentDefinitions.map((definition) => [definition.id, definition]),
      ),
    [equipmentDefinitions],
  );
  const wallIdSet = useMemo(
    () => new Set(walls.map((wall) => wall.id)),
    [walls],
  );
  const konvaPipeEditorEnabled = useMemo(() => {
    if (typeof window === "undefined") {
      return false;
    }
    try {
      return window.localStorage.getItem("hvac.pipe.engine") === "konva";
    } catch {
      return false;
    }
  }, []);
  const selectedRefrigerantPipeCount = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    return hvacElements.reduce((count, element) => {
      if (!selectedSet.has(element.id)) {
        return count;
      }
      return element.type === "refrigerant-pipe" ? count + 1 : count;
    }, 0);
  }, [hvacElements, selectedIds]);
  const konvaPipeOverlayActive =
    konvaPipeEditorEnabled &&
    tool === "select" &&
    selectedRefrigerantPipeCount > 0;
  const wallById = useMemo(
    () => new Map(walls.map((wall) => [wall.id, wall])),
    [walls],
  );
  const roomById = useMemo(
    () => new Map(rooms.map((room) => [room.id, room])),
    [rooms],
  );
  // Exactly-one-selected wall drives the temp-dimension chip (both views).
  const singleSelectedWall = useMemo(() => {
    if (selectedIds.length !== 1) return null;
    return walls.find((wall) => wall.id === selectedIds[0]) ?? null;
  }, [selectedIds, walls]);
  const handleSplitWallAtMidpoint = useCallback(
    (edgeId: string) => wallGraphSplit(edgeId, 0.5),
    [wallGraphSplit],
  );

  const {
    wallContextMenu,
    dimensionContextMenu,
    sectionLineContextMenu,
    objectContextMenu,
    setWallContextMenu,
    setDimensionContextMenu,
    setSectionLineContextMenu,
    setObjectContextMenu,
    closeWallContextMenu,
    closeDimensionContextMenu,
    closeSectionLineContextMenu,
    closeObjectContextMenu,
    handleEditWallProperties,
    handleDeleteWallFromContext,
    handleConvertWallToDoorOpening,
    handleEditDimensionProperties,
    handleDeleteDimensionFromContext,
    handleToggleDimensionVisibility,
    handleFlipSectionLineDirection,
    handleToggleSectionLineLock,
    handleGenerateElevationFromSection,
    handleDeleteSectionLineFromContext,
    handleEditObjectProperties,
    handleDeleteObjectFromContext,
    handleFlipDoorSwing,
  } = useContextMenuHandlers({
    selectedIds,
    dimensions,
    symbols,
    sectionLines,
    objectDefinitionsById: objectDefinitionsById as Map<
      string,
      { category?: string; widthMm?: number; depthMm?: number }
    >,
    setSelectedIds,
    setProcessingStatus,
    getWall: getWall as UseContextMenuHandlersOptions["getWall"],
    updateWall,
    deleteWall,
    deleteDimension,
    updateDimension,
    deleteSectionLine,
    updateSectionLine,
    flipSectionLineDirection,
    generateElevationForSection,
    deleteSymbol: deleteSymbol as (id: string) => void,
    updateSymbol,
  });

  useEffect(() => {
    hybridViewRef.current = hybridView;
  }, [hybridView]);

  const commitHybridView = useCallback(
    (
      updater:
        | Hybrid3DViewState
        | ((previous: Hybrid3DViewState) => Hybrid3DViewState),
    ) => {
      setHybridView((previous) => {
        const next =
          typeof updater === "function" ? updater(previous) : updater;
        hybridViewRef.current = next;
        return next;
      });
    },
    [],
  );

  const animateHybridBlend = useCallback(
    (targetBlend: number) => {
      const target = clampNumber(targetBlend, 0, 1);
      if (typeof window === "undefined") {
        commitHybridView((previous) => ({
          ...previous,
          blend: target,
          isInteracting: target > 0 ? previous.isInteracting : false,
        }));
        return;
      }

      if (hybridBlendFrameRef.current !== null) {
        window.cancelAnimationFrame(hybridBlendFrameRef.current);
        hybridBlendFrameRef.current = null;
      }

      const startBlend = hybridViewRef.current.blend;
      const startedAt = performance.now();
      const durationMs = target > startBlend ? 140 : 110;
      const step = (timestamp: number) => {
        const rawProgress = clampNumber(
          (timestamp - startedAt) / durationMs,
          0,
          1,
        );
        const easedProgress = 1 - Math.pow(1 - rawProgress, 3);
        const nextBlend =
          startBlend + (target - startBlend) * easedProgress;
        commitHybridView((previous) => ({
          ...previous,
          blend: nextBlend,
          isInteracting:
            target > 0 ? previous.isInteracting : rawProgress < 1,
        }));
        if (rawProgress < 1) {
          hybridBlendFrameRef.current = window.requestAnimationFrame(step);
          return;
        }
        hybridBlendFrameRef.current = null;
        commitHybridView((previous) => ({
          ...previous,
          blend: target,
          isInteracting: target > 0 ? previous.isInteracting : false,
        }));
      };

      hybridBlendFrameRef.current = window.requestAnimationFrame(step);
    },
    [commitHybridView],
  );

  const resetHybridView = useCallback(() => {
    hybridDragRef.current = null;
    if (hybridControllerRef.current) {
      hybridControllerRef.current.resetToPlan(true);
      return;
    }
    commitHybridView((previous) => ({
      ...previous,
      isInteracting: false,
    }));
    animateHybridBlend(0);
  }, [animateHybridBlend, commitHybridView]);

  useEffect(() => {
    if (resetViewRequestId > 0) {
      resetHybridView();
    }
  }, [resetHybridView, resetViewRequestId]);

  useEffect(() => {
    if (hybridViewRef.current.blend > 0.001) {
      return;
    }
    commitHybridView((previous) => ({
      ...previous,
      targetMm: hybridDrawingBounds.center,
      distanceMm: Math.max(2500, hybridDrawingBounds.radius * 2.6),
    }));
  }, [commitHybridView, hybridDrawingBounds.center, hybridDrawingBounds.radius]);

  const handleHybridWebglUnavailable = useCallback(() => {
    // The render pump has stopped, so a camera transition cannot publish the
    // flat state. Restore the editable plan directly for this fallback.
    hybridDragRef.current = null;
    animateHybridBlend(0);
    setHybridWebglAvailable(false);
    setInteractionViewMode("plan-2d");
    useSmartDrawingStore.getState().setProcessingStatus(
      "3D view unavailable: WebGL is off in this browser. The plan works on a 2D grid; Front, Side, Iso and Fit need WebGL.",
      false,
    );
  }, [animateHybridBlend]);
  const handleHybridWebglAvailable = useCallback(() => setHybridWebglAvailable(true), []);

  // Keep React out of the per-frame camera animation. Presentation is written
  // by the render pump; this coarse state only locks editing and screen chrome.
  const handleHybridPolarChange = useCallback(
    (polar: number) => {
      const blend = polar > 0.03 * (Math.PI / 180) ? 1 : 0;
      if (hybridViewRef.current.blend === blend) return;
      commitHybridView((previous) => {
        if (Math.abs(previous.blend - blend) < 0.0005) return previous;
        return { ...previous, blend, isInteracting: blend > 0.001 };
      });
    },
    [commitHybridView],
  );

  const pendingPlacementDefinition = pendingPlacementObjectId
    ? (objectDefinitionsById.get(pendingPlacementObjectId) ?? null)
    : null;
  const pendingPlacementEquipmentDefinition = pendingPlacementEquipmentId
    ? (equipmentDefinitionsById.get(pendingPlacementEquipmentId) ?? null)
    : null;
  const contextObjectInstance = objectContextMenu
    ? (symbols.find((entry) => entry.id === objectContextMenu.objectId) ?? null)
    : null;
  const contextObjectDefinition = contextObjectInstance
    ? (objectDefinitionsById.get(contextObjectInstance.symbolId) ?? null)
    : null;
  const isContextDoorObject = contextObjectDefinition?.category === "doors";
  const doorWindowSymbolsSignature = useMemo(() => {
    return symbols
      .map((instance) => {
        const definition = objectDefinitionsById.get(instance.symbolId);
        if (!definition) return null;
        if (
          definition.category !== "doors" &&
          definition.category !== "windows"
        )
          return null;
        return [
          instance.id,
          definition.type,
          instance.rotation.toFixed(2),
          String(instance.properties?.swingDirection ?? ""),
          String(instance.properties?.type ?? ""),
          String(instance.properties?.widthMm ?? ""),
          String(instance.properties?.heightMm ?? ""),
          String(instance.properties?.hostWallId ?? ""),
        ].join(":");
      })
      .filter((entry): entry is string => Boolean(entry))
      .sort()
      .join("|");
  }, [symbols, objectDefinitionsById]);

  void MM_TO_PX;

  const queueMousePositionUpdate = useCallback(
    (position: Point2D) => {
      mousePositionRef.current = position;
      if (typeof window === "undefined") return;
      if (mousePositionFrameRef.current !== null) return;
      mousePositionFrameRef.current = window.requestAnimationFrame(() => {
        mousePositionFrameRef.current = null;
        const nextMousePosition = mousePositionRef.current;
        setInteractionMousePosition({
          x: nextMousePosition.x / MM_TO_PX,
          y: nextMousePosition.y / MM_TO_PX,
        });
      });
    },
    [setInteractionMousePosition],
  );

  const setMarqueeSelectionMode = useCallback((mode: "window" | "crossing") => {
    const canvas = fabricRef.current as
      | (fabric.Canvas & { selectionFullyContained?: boolean })
      | null;
    if (!canvas) return;
    canvas.selectionFullyContained = mode === "window";
  }, []);

  const getSelectionRect = useCallback((selection: MarqueeSelectionState) => {
    if (!selection.start || !selection.current) return null;
    return {
      minX: Math.min(selection.start.x, selection.current.x),
      minY: Math.min(selection.start.y, selection.current.y),
      maxX: Math.max(selection.start.x, selection.current.x),
      maxY: Math.max(selection.start.y, selection.current.y),
    };
  }, []);

  const getTargetBoundsMm = useCallback((target: fabric.Object) => {
    const rect = target.getBoundingRect();
    if (
      !Number.isFinite(rect.left) ||
      !Number.isFinite(rect.top) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height)
    ) {
      return null;
    }
    return {
      minX: rect.left / MM_TO_PX,
      minY: rect.top / MM_TO_PX,
      maxX: (rect.left + rect.width) / MM_TO_PX,
      maxY: (rect.top + rect.height) / MM_TO_PX,
    };
  }, []);

  const filterMarqueeSelectionTargets = useCallback(
    (targets: fabric.Object[]) => {
      if (!applyMarqueeFilterRef.current) return targets;

      const lastSelection = lastMarqueeSelectionRef.current;
      const selectionRect = getSelectionRect(lastSelection);
      if (!selectionRect) return targets;

      const width = selectionRect.maxX - selectionRect.minX;
      const height = selectionRect.maxY - selectionRect.minY;
      if (width < 2 && height < 2) {
        return targets;
      }

      return targets.filter((target) => {
        const bounds = getTargetBoundsMm(target);
        if (!bounds) return true;

        const intersects = !(
          bounds.maxX < selectionRect.minX ||
          bounds.minX > selectionRect.maxX ||
          bounds.maxY < selectionRect.minY ||
          bounds.minY > selectionRect.maxY
        );

        if (lastSelection.mode === "crossing") {
          return intersects;
        }

        return (
          bounds.minX >= selectionRect.minX &&
          bounds.maxX <= selectionRect.maxX &&
          bounds.minY >= selectionRect.minY &&
          bounds.maxY <= selectionRect.maxY
        );
      });
    },
    [getSelectionRect, getTargetBoundsMm],
  );

  useEffect(() => {
    return () => {
      if (
        mousePositionFrameRef.current !== null &&
        typeof window !== "undefined"
      ) {
        window.cancelAnimationFrame(mousePositionFrameRef.current);
        mousePositionFrameRef.current = null;
      }
      if (
        hybridBlendFrameRef.current !== null &&
        typeof window !== "undefined"
      ) {
        window.cancelAnimationFrame(hybridBlendFrameRef.current);
        hybridBlendFrameRef.current = null;
      }
      resetInteractionState();
    };
  }, [resetInteractionState]);

  useEffect(() => {
    const previousRatio = paperScaleRatioRef.current;
    if (!Number.isFinite(previousRatio) || previousRatio <= 0) {
      paperScaleRatioRef.current = safePaperPerRealRatio;
      return;
    }
    if (Math.abs(previousRatio - safePaperPerRealRatio) < 0.0000001) {
      paperScaleRatioRef.current = safePaperPerRealRatio;
      return;
    }

    const currentPan = panOffsetRef.current;
    const nextPan = {
      x: (currentPan.x * previousRatio) / safePaperPerRealRatio,
      y: (currentPan.y * previousRatio) / safePaperPerRealRatio,
    };
    paperScaleRatioRef.current = safePaperPerRealRatio;
    panOffsetRef.current = nextPan;
    setInteractionViewTransform(zoom, nextPan);
    setPanOffset(nextPan);
  }, [safePaperPerRealRatio, setInteractionViewTransform, setPanOffset, zoom]);

  useEffect(() => {
    const documentViewportZoom = documentZoom * safePaperPerRealRatio;
    // An earlier camera publication can reach React after the live camera has
    // advanced. Do not let that echo roll the interaction store/Fabric back.
    if (
      matchesBoardCameraSnapshot(lastPublishedCameraViewRef.current, documentViewportZoom, documentPanOffset) &&
      !matchesBoardCameraSnapshot(lastCameraViewRef.current, documentViewportZoom, documentPanOffset)
    ) return;
    setInteractionViewTransform(documentZoom, documentPanOffset);
  }, [documentZoom, documentPanOffset, safePaperPerRealRatio, setInteractionViewTransform]);

  const {
    projectPointToSegment,
    roomBoundaryDistance,
    perimeterWallIdsForRooms,
    findWallPlacementSnap,
    findOpeningAtPoint,
  } = useGeometryHelpers({
    walls,
    rooms,
    roomById,
    wallById,
    wallIdSet,
    viewportZoom,
  });

  const {
    resolveOpeningWidthMm,
    resolveOpeningHeightMm,
    resolveOpeningSillHeightMm,
    fitOpeningToWall,
    hasFurnitureCollision,
    computePlacement,
    syncOpeningForSymbol,
    buildHostedOpeningSymbolProperties,
    buildOpeningPreviewProperties,
    placePendingObject,
  } = useOpeningPlacement({
    findWallPlacementSnap,
    projectPointToSegment,
    walls,
    rooms,
    symbols,
    objectDefinitionsById: objectDefinitionsById as Map<
      string,
      ArchitecturalObjectDefinition
    >,
    resolvedSnapToGrid,
    wallSettings,
    placementRotationDeg,
    pendingPlacementDefinition,
    addSymbol,
    updateWall,
    updateSymbol,
    setSelectedIds,
    setProcessingStatus,
    onObjectPlaced,
    setPlacementValid,
  });

  const { computeHvacPlacement, placePendingHvacElement } = useHvacPlacement({
    rooms,
    hvacElements,
    equipmentDefinitions,
    pendingPlacementEquipmentDefinition,
    placementRotationDeg,
    findWallPlacementSnap,
    addHvacElement,
    setSelectedIds,
    setProcessingStatus,
    onEquipmentPlaced,
    commitHvacElementCommand,
  });

  const {
    resolveWallIdFromTarget,
    resolveRoomIdFromTarget,
    resolveDimensionIdFromTarget,
    resolveSectionLineIdFromTarget,
    resolveObjectIdFromTarget,
    resolveHvacIdFromTarget,
    resolveOpeningIdFromTarget,
    resolveOpeningResizeHandleFromTarget,
  } = useTargetResolvers();

  const {
    clearOpeningResizeHandles,
    updateOpeningPointerInteraction,
    beginOpeningPointerInteraction,
    finishOpeningPointerInteraction,
    nudgeSelectedObjects,
  } = useOpeningInteraction({
    fabricRef,
    walls,
    symbols,
    selectedIds,
    objectDefinitionsById: objectDefinitionsById as Map<
      string,
      ArchitecturalObjectDefinition
    >,
    openingResizeHandlesRef,
    openingPointerInteractionRef,
    computePlacement,
    syncOpeningForSymbol,
    buildHostedOpeningSymbolProperties,
    resolveOpeningWidthMm,
    resolveOpeningHeightMm,
    resolveOpeningSillHeightMm,
    hasFurnitureCollision,
    findWallPlacementSnap,
    projectPointToSegment,
    updateWall,
    updateSymbol,
    saveToHistory,
    setProcessingStatus,
    setOpeningInteractionActive,
  });

  const {
    handleMouseDown: handleDuctMouseDown,
    handleMouseMove: handleDuctMouseMove,
    handleDoubleClick: handleDuctDoubleClick,
    handleKeyDown: handleDuctKeyDown,
    handleKeyUp: handleDuctKeyUp,
    cancelDrawing: cancelDuctDrawing,
    startFrom: startDuctFrom,
    startFromPort: startDuctFromPort,
    startFromTerminal: startDuctFromTerminal,
    appendLegLength: appendDuctLegLength,
    undoStep: undoDuctStep,
    finishDraft: finishDuctDraft,
  } = useDuctTool({
    activeTool: tool,
    hvacElements,
    ductSettings,
    onDraftElementsChange: (elements) => hybridPipeInteractionRef.current?.setDraftPipes(elements),
    zoom: viewportZoom,
    ductOverlayRef,
    commitHvacElementCommand,
    setSelectedIds,
    setProcessingStatus,
  });
  /** A duct gap's [Draw]: the duct tool, drawing on from the gap's first open end (finish on the other part's open start). */
  const drawDuctGap = useCallback((gapId: string) => {
    const ends = ductOpenEnds(useSmartDrawingStore.getState().hvacElements).filter((end) => end.gap?.id === gapId);
    const from = ends.find((end) => end.end === "end") ?? ends[0];
    if (!from) return;
    dismissGap();
    setTool("duct");
    // The tool resets its draft when it becomes active: start once it has.
    requestAnimationFrame(() => startDuctFrom(from.runId, from.end));
  }, [setTool, startDuctFrom]);

  // The studio overlay renders the live draw preview as its own pair, so the
  // draw tool feeds it the route here (imperatively — only the overlay re-renders).
  const pipeStudioOverlayRef = useRef<PipeStudioOverlayHandle | null>(null);
  const condensateOverlayRef = useRef<CondensateOverlayHandle | null>(null);
  const condensatePreview = useCondensatePreviewStore((state) => state.result);
  const refrigerantPreview = useCondensatePreviewStore((state) => state.unified?.refrigerant ?? null);
  const ductRoutePreview = useCondensatePreviewStore((state) => state.unified?.ducts ?? null);
  const turnedUnitsPreview = useCondensatePreviewStore((state) => (state.unified?.orientation?.units.length ? state.unified.orientation.units : null));
  // The drawing as the plan draws it: while an Auto route preview turns units, those units as the preview would leave
  // them, as the 3D view shows them. Its proposed pipes, ducts and drains start at the turned units' connections: drawn
  // against the units as placed, a pipe's end was joined back to the old connection, straight across the unit's body.
  const hvacPlanElements = useMemo(() => {
    if (!turnedUnitsPreview) return hvacElements;
    const turned = new Map(turnedUnitsPreview.map((unit) => [unit.id, unit]));
    return hvacElements.map((element) => turned.get(element.id) ?? element);
  }, [hvacElements, turnedUnitsPreview]);
  // Terminals the Auto route panel proposes (shown until added or put away).
  const terminalProposal = useTerminalProposalStore((state) => state.proposal);
  // Terminals an Auto duct card preview turns the spigot of show turned in 3D until Apply or Discard.
  const autoDuctTurned = useDuctAutoPreviewStore((state) => (isAutoDuctPreviewCurrent(state, hvacElements, ductSettings, walls, rooms) && state.result?.terminalUpdates?.length ? state.result.terminalUpdates : null));
  // An Auto route preview renders in 3D through the same transient path as a
  // pipe edit: new and changed pipes are previews; replaced ones become empty
  // placeholders so their committed meshes are hidden until Apply.
  // A drain micro-edit being dragged: the re-solved network shows in 3D live.
  const [condensateEditPreview, setCondensateEditPreview] = useState<{ elements: HvacElement[]; removeIds: string[] } | null>(null);
  const handleCondensateEditPreview = useCallback((elements: HvacElement[] | null, removeIds: string[]) => {
    setCondensateEditPreview(elements ? { elements, removeIds } : null);
  }, []);
  // A segment card's option on the drawing before it is applied (any service): 3D draws it as a transient preview,
  // runs it adds as well (a drain's network solved again).
  const segmentCardPreview = useSegmentUiStore((state) => state.preview);
  // The drain tool (a drain drawn by hand on the plan): the reconnect chip and the design-check markers keep out of its
  // way. Taken out in a 3D view it turns the view back to the plan; it is put down when another tool is taken or the
  // view leaves the plan.
  const drainDrawing = useDrainDrawStore((state) => state.armed || Boolean(state.session));
  // An Auto route preview open (or being worked out): the design checks describe the drawing before it, so they wait.
  const autoRoutePreviewOpen = useCondensatePreviewStore((state) => state.running || state.unified !== null);
  const onPlanRef = useRef(!projectionViewOnly);
  useEffect(() => {
    // Leaving the plan puts it down, not being out of it (it is taken out in 3D, then the view turns).
    const leftPlan = onPlanRef.current && projectionViewOnly;
    onPlanRef.current = !projectionViewOnly;
    if (tool !== "select" || leftPlan) stopDrainDraw();
  }, [tool, projectionViewOnly]);
  const ductSegmentPreview = useMemo(() => (segmentCardPreview ? [...segmentCardPreview.updates, ...(segmentCardPreview.add ?? [])] : null), [segmentCardPreview]);
  // In plan, a refrigerant card's option (or a pipe gap's reconnection) is drawn by the pipe overlay in place of the
  // lines it changes, without the ones it removes.
  const refrigerantCardPreview = useSegmentUiStore((state) => (state.preview && domainOf(state.preview) === "refrigerant" ? state.preview : null));
  const autoRoutePreviewElements = useMemo(() => {
    if (!condensatePreview && !refrigerantPreview && !condensateEditPreview && !ductRoutePreview && !autoDuctTurned && !ductSegmentPreview && !terminalProposal
      && !turnedUnitsPreview) return null;
    const removed = new Set([
      ...(ductRoutePreview?.removeElementIds ?? []),
      ...(condensatePreview?.removeElementIds ?? []),
      ...(refrigerantPreview?.removeElementIds ?? []),
      ...(condensateEditPreview?.removeIds ?? []),
      ...(segmentCardPreview?.removeIds ?? []),
    ]);
    const hidden = hvacElements
      .filter((element) => removed.has(element.id))
      .map((element): HvacElement => ({ ...element, type: "condensate-pipe", properties: { routeNodes3d: [], routePoints: [], fittings: [] } }));
    return [
      ...(turnedUnitsPreview ?? []),
      ...(ductRoutePreview?.elementsToAdd ?? []),
      ...(ductRoutePreview?.terminalUpdates ?? []),
      ...(autoDuctTurned ?? []),
      ...(refrigerantPreview?.elementsToAdd ?? []),
      ...(refrigerantPreview?.updates ?? []),
      ...(condensatePreview?.elementsToAdd ?? []),
      ...(condensateEditPreview?.elements ?? []),
      ...(ductSegmentPreview ?? []),
      ...(terminalProposal ? [...terminalProposal.add, ...terminalProposal.updates] : []),
      ...hidden,
    ];
  }, [condensatePreview, refrigerantPreview, condensateEditPreview, ductRoutePreview, autoDuctTurned, ductSegmentPreview, segmentCardPreview, terminalProposal,
    turnedUnitsPreview, hvacElements]);
  const hybridPlanPaintPendingRef = useRef(false);
  const hybridPipeInteractionRef = useRef<HybridPipeInteractionHandle | null>(null);
  // The 2D plan stack as one tiltable sheet (see projectionPlaneStyle) and the
  // live camera-controls tilt controller (for the explicit 2D/3D toggle).
  const planSheetRef = useRef<HTMLDivElement | null>(null);
  // The rulers' strip: the render pump fades it with the sheet (and hides it while the plan is turned).
  const planRulersRef = useRef<HTMLDivElement | null>(null);
  const hybridControllerRef = useRef<HybridViewportController | null>(null);
  const [pipeEditPreview, setPipeEditPreview] = useState<HvacElement[] | null>(null);
  const hybridEditPreviewElements = useMemo(
    () => autoRoutePreviewElements
      ? [...(pipeEditPreview ?? []), ...autoRoutePreviewElements]
      : pipeEditPreview,
    [pipeEditPreview, autoRoutePreviewElements],
  );
  const [activePipeWorkplane, setActivePipeWorkplane] = useState<PipeDrawingPlane | null>(null);
  // The plan's layers (the Layers menu): a service off is not drawn on the plan (its own tool still shows it).
  const planLayers = usePlanLayersStore((state) => state.layers);
  const roofLook = usePlanLayersStore((state) => state.roofLook);
  const showVoidMap = usePlanLayersStore((state) => state.voidMap);
  const buildingParts = useSmartDrawingStore((state) => state.buildingParts);
  // Slabs, roofs and ceilings in 3D, as the Layers menu shows them (the ceilings open for every unit and terminal).
  const hybridBuilding = useMemo(() => ({
    parts: buildingParts, hvacElements, showRoof: planLayers.roof, roofLook, showCeiling: planLayers.ceiling,
    // A part's handle dragged in 3D: one undo, walls following a new slab soffit or wall plate.
    onCommit: (partId: string, updates: Partial<BuildingPart>, label: string) => {
      const state = useSmartDrawingStore.getState();
      state.commitBuildingCommand(label, updatePartCommand(partId, updates, state.buildingParts, state.walls, state.rooms));
    },
  }), [buildingParts, hvacElements, planLayers.roof, planLayers.ceiling, roofLook]);
  const [layersOpen, setLayersOpen] = useState(false);
  const ductSettingsShown = useMemo(() => (planLayers.tags ? ductSettings : { ...ductSettings, showSizeTags: false }), [planLayers.tags, ductSettings]);
  const pipeDisplayElements = useMemo(() => {
    // The plan pipe studio paints the refrigerant part of an Auto route preview (over the units it turns, turned).
    const base = refrigerantPreview ? applyRefrigerantProposal(hvacPlanElements, refrigerantPreview) : hvacPlanElements;
    if (!pipeEditPreview && !refrigerantCardPreview) return base;
    const replacements = new Map([...(refrigerantCardPreview?.updates ?? []), ...(pipeEditPreview ?? [])].map(element => [element.id, element]));
    const removed = new Set(refrigerantCardPreview?.removeIds ?? []);
    const shown = base.filter(element => !removed.has(element.id)).map(element => replacements.get(element.id) ?? element);
    return refrigerantCardPreview?.add?.length ? [...shown, ...refrigerantCardPreview.add] : shown;
  }, [hvacPlanElements, pipeEditPreview, refrigerantPreview, refrigerantCardPreview]);
  // The 3D view shows the same services (the very array while every layer is on, so the scene is not rebuilt).
  const hvac3DElements = useMemo(() => {
    const showDucts = planLayers.ducts || tool === "duct";
    const showPipes = planLayers.refrigerant || tool === "refrigerant-pipe";
    const showDrains = planLayers.drains || drainDrawing;
    if (showDucts && showPipes && showDrains) return hvacElements;
    return hvacElements.filter((element) => {
      if (isDuctElement(element) || element.type === "diffuser" || element.type === "return-grille") return showDucts;
      if (isRefrigerantPipeElementType(element.type) || element.type === "refrigerant-branch-kit") return showPipes;
      if (isCondensatePipe(element) || element.type === "condensate-gully") return showDrains;
      return true;
    });
  }, [hvacElements, planLayers.ducts, planLayers.refrigerant, planLayers.drains, tool, drainDrawing]);
  const pipeLayerElements = useMemo(() => (planLayers.refrigerant || tool === "refrigerant-pipe" ? pipeDisplayElements
    : pipeDisplayElements.filter((element) => !isRefrigerantPipeElementType(element.type) && element.type !== "refrigerant-branch-kit")),
  [planLayers.refrigerant, tool, pipeDisplayElements]);
  const handleHybridControllerReady = useCallback(
    (controller: HybridViewportController | null) => {
      hybridControllerRef.current = controller;
    },
    [],
  );
  const handleCameraViewChange = useCallback((view: HybridCameraView) => {
    setInteractionViewMode(CAMERA_TO_INTERACTION_VIEW[view]);
  }, []);
  const setCameraView = useCallback((view: HybridCameraView) => {
    // With no 3D layer there is only the plan to show.
    if (!hybridControllerRef.current && view !== "plan") return;
    setInteractionViewMode(CAMERA_TO_INTERACTION_VIEW[view]);
    hybridControllerRef.current?.setCameraView(view, true);
  }, []);
  // The drain tool draws on the plan: taken out in a 3D view, the view turns back to it (only as it is taken out).
  const drainToolArmed = useDrainDrawStore((state) => state.armed);
  useEffect(() => {
    if (drainToolArmed && projectionViewOnly) setCameraView("plan");
  }, [drainToolArmed]);
  const fitCameraContent = useCallback(() => {
    hybridControllerRef.current?.fitContent(undefined, true);
  }, []);
  const handleCommitHybridPipeRouteEdit = useCallback(
    (elementId: string, routeNodes3d: PipeRouteNode3D[]) => {
      const element = hvacElements.find((candidate) => candidate.id === elementId);
      if (!element || !isRefrigerantPipeElementType(element.type) || routeNodes3d.length < 2) {
        return;
      }
      const baselineNodes = editablePipeNodes(element);
      const changed = baselineNodes.map((node, index) => {
        const next = routeNodes3d[index];
        return !next || Math.hypot(node.x - next.x, node.y - next.y, node.z - next.z) > 1e-6 ? index : -1;
      }).filter(index => index >= 0);
      if (changed.length === 0) return;
      if (changed.length !== 1 || baselineNodes.length !== routeNodes3d.length) {
        setProcessingStatus("The pipe changed during this drag. Start a new edit.", false);
        return;
      }
      const selection = { kind: "node" as const, index: changed[0]! };
      const frame = resolvePipeEditFrame({ mode: "world", nodes: baselineNodes, selection });
      if (!frame) return;
      const result = buildPipeModelEdit({ elementId, elements: hvacElements, selection, frame,
        operation: { kind: "set-node", position: routeNodes3d[selection.index]! } });
      if (!result.ok) { setProcessingStatus(result.message, false); return; }
      commitHvacElementCommand("Edit refrigerant pipe vertex", {
        updates: result.elements.map(next => ({ id: next.id, updates: next })),
      });
    },
    [commitHvacElementCommand, hvacElements, setProcessingStatus],
  );
  // Last view the CAMERA wrote to the board — the store→camera bridge uses it
  // to tell camera echoes apart from external (toolbar/fit) view changes.
  const lastCameraViewRef = useRef<BoardCameraSnapshot | null>(null);
  const lastPublishedCameraViewRef = useRef<BoardCameraSnapshot | null>(null);
  const cameraStorePublicationPendingRef = useRef(false);
  // Pan tool / space-drag route: truck the CAMERA (the one navigation owner);
  // the Fabric viewport derives from it in the same render-pump frame.
  const handlePanViewportByPixels = useCallback((dxPx: number, dyPx: number) => {
    hybridControllerRef.current?.truckPixels(dxPx, dyPx);
  }, []);
  // CAMERA → BOARD (reference-app practice): the hybrid camera owns all
  // navigation (wheel-zoom-to-cursor, MMB pan, RMB tilt); each frame it hands
  // us the flat-equivalent Fabric viewport. Apply to Fabric + refs in the SAME
  // frame; commit to the store once per rAF (same contract the old fabric
  // wheel/pan path used, so every downstream consumer keeps working).
  const applyDerivedHybridView = useCallback(
    (derived: DerivedBoardView, synchronousPaint = false) => {
      const canvas = fabricRef.current;
      if (!canvas) return;
      if (
        !Number.isFinite(derived.zoom) ||
        derived.zoom <= 0 ||
        !Number.isFinite(derived.panPxX) ||
        !Number.isFinite(derived.panPxY)
      ) {
        return;
      }
      const nextZoom = Math.max(derived.zoom, 1e-6);
      const nextPan = {
        x: -derived.panPxX / nextZoom,
        y: -derived.panPxY / nextZoom,
      };
      const zoomDelta = Math.abs(zoomRef.current - nextZoom);
      const panDeltaPx = Math.max(
        Math.abs(panOffsetRef.current.x - nextPan.x) * nextZoom,
        Math.abs(panOffsetRef.current.y - nextPan.y) * nextZoom,
      );
      // Paint and store publication have different clocks. A no-op paint may
      // still be the settled endpoint of a deferred camera transition.
      const viewChanged = zoomDelta >= 1e-7 || panDeltaPx >= 0.01;
      if (!viewChanged) {
        // A hidden-plan update may still be waiting for Fabric's next frame
        // when the user returns to plan. Finish that paint before revealing it.
        if (synchronousPaint && hybridPlanPaintPendingRef.current) canvas.renderAll();
      } else {
        const nextViewport = buildViewportTransform(nextZoom, nextPan);
        canvas.setViewportTransform(nextViewport);
        pipeStudioOverlayRef.current?.syncViewTransform(nextViewport);
        condensateOverlayRef.current?.syncViewTransform(nextViewport);
        ductOverlayRef.current?.syncViewTransform(nextViewport);
        buildingOverlayRef.current?.syncViewTransform(nextViewport);
        if (synchronousPaint) canvas.renderAll();
        else {
          hybridPlanPaintPendingRef.current = true;
          canvas.requestRenderAll();
        }
        cameraStorePublicationPendingRef.current = true;
      }
      zoomRef.current = nextZoom;
      panOffsetRef.current = nextPan;
      lastCameraViewRef.current = { zoom: nextZoom, pan: nextPan };
      wheelPendingZoom.current = nextZoom / safePaperPerRealRatio;
      wheelPendingPan.current = nextPan;
      if (hybridControllerRef.current?.isTransitioning) {
        if (wheelRafId.current !== null) {
          cancelAnimationFrame(wheelRafId.current);
          wheelRafId.current = null;
        }
        return;
      }
      if (!cameraStorePublicationPendingRef.current) return;
      if (!wheelRafId.current) {
        wheelRafId.current = requestAnimationFrame(() => {
          wheelRafId.current = null;
          // A new view request may have begun between queuing and this frame.
          if (hybridControllerRef.current?.isTransitioning) return;
          if (!cameraStorePublicationPendingRef.current) return;
          cameraStorePublicationPendingRef.current = false;
          lastPublishedCameraViewRef.current = {
            zoom: wheelPendingZoom.current * safePaperPerRealRatio,
            pan: { ...wheelPendingPan.current },
          };
          setInteractionViewTransform(wheelPendingZoom.current, wheelPendingPan.current);
          setViewTransform(wheelPendingZoom.current, wheelPendingPan.current);
        });
      }
    },
    [safePaperPerRealRatio, setInteractionViewTransform, setViewTransform],
  );
  // BOARD → CAMERA bridge: when the store view changes and it is NOT an echo
  // of what the camera just wrote (toolbar zoom buttons, fit-to-page,
  // programmatic pans), push it into the camera — the one navigation owner.
  useEffect(() => {
    const controller = hybridControllerRef.current;
    if (
      !Number.isFinite(viewportZoom) ||
      viewportZoom <= 0 ||
      !Number.isFinite(panOffset.x) ||
      !Number.isFinite(panOffset.y)
    ) {
      return;
    }
    // No camera (no WebGL): the plan itself shows the store's view.
    if (!controller) {
      if (!hybridWebglAvailable) {
        applyDerivedHybridView({ zoom: viewportZoom, panPxX: -panOffset.x * viewportZoom, panPxY: -panOffset.y * viewportZoom }, true);
      }
      return;
    }
    const isCameraEcho =
      matchesBoardCameraSnapshot(lastCameraViewRef.current, viewportZoom, panOffset) ||
      matchesBoardCameraSnapshot(lastPublishedCameraViewRef.current, viewportZoom, panOffset);
    if (isCameraEcho) return;
    // A different store view is a real external navigation command. Honor it
    // immediately and prevent a queued camera publication overwriting it.
    cameraStorePublicationPendingRef.current = false;
    lastPublishedCameraViewRef.current = null;
    if (wheelRafId.current !== null) {
      cancelAnimationFrame(wheelRafId.current);
      wheelRafId.current = null;
    }
    const pxPerMm = MM_TO_PX * Math.max(viewportZoom, 1e-9);
    const centerWorld = modelPointToWorld({
      x: (hostWidth / 2 + panOffset.x * viewportZoom) / pxPerMm,
      y: (hostHeight / 2 + panOffset.y * viewportZoom) / pxPerMm,
    });
    controller.setBoardView(pxPerMm, centerWorld.x, centerWorld.y, 0);
  }, [viewportZoom, panOffset.x, panOffset.y, hostWidth, hostHeight, hybridWebglAvailable, applyDerivedHybridView]);

  // "Show this area" (viewFrameRequest.ts: the design checks' Zoom to): framed through the store view, which the bridge
  // above hands to the camera, as the toolbar's zoom buttons do. On the plan only.
  useEffect(() => {
    const onFrame = (event: Event) => {
      const bounds = (event as CustomEvent<FrameModelRequest>).detail;
      if (!bounds || projectionViewOnly || hostWidth <= 0 || hostHeight <= 0) return;
      const view = frameView(bounds, hostWidth, hostHeight, MM_TO_PX);
      const storeZoom = view.viewportZoom / safePaperPerRealRatio;
      setInteractionViewTransform(storeZoom, view.pan);
      setViewTransform(storeZoom, view.pan);
    };
    window.addEventListener(FRAME_MODEL_EVENT, onFrame);
    return () => window.removeEventListener(FRAME_MODEL_EVENT, onFrame);
  }, [projectionViewOnly, hostWidth, hostHeight, safePaperPerRealRatio, setInteractionViewTransform, setViewTransform]);

  // 2D NAVIGATION FALLBACK. The camera owns navigation; with no WebGL there is no camera, so the plan is zoomed and
  // panned here instead: the wheel zooms about the pointer (within the camera's own limits), a middle-button drag,
  // Space + drag or the Pan tool pans. Every change goes through the same path the camera's views do.
  const fallbackToolRef = useRef(tool);
  fallbackToolRef.current = tool;
  useEffect(() => {
    const host = hostRef.current;
    if (hybridWebglAvailable || !host) return undefined;
    const showView = (zoom: number, pan: Point2D) => {
      applyDerivedHybridView({ zoom, panPxX: -pan.x * zoom, panPxY: -pan.y * zoom }, true);
    };
    const local = (event: { clientX: number; clientY: number }) => {
      const rect = host.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey && event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const zoom = zoomRef.current;
      const nextZoom = clampOrthoZoom(MM_TO_PX * zoom * Math.exp(-event.deltaY * lines * 0.0015)) / MM_TO_PX;
      if (Math.abs(nextZoom - zoom) < 1e-9) return;
      // The scene point under the pointer stays under it.
      const at = local(event);
      const pan = panOffsetRef.current;
      const scene = { x: at.x / zoom + pan.x, y: at.y / zoom + pan.y };
      showView(nextZoom, { x: scene.x - at.x / nextZoom, y: scene.y - at.y / nextZoom });
    };
    let spaceHeld = false;
    let drag: { pointerId: number; x: number; y: number } | null = null;
    const typing = (target: EventTarget | null) => target instanceof HTMLElement
      && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Space" && !typing(event.target)) spaceHeld = true;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") spaceHeld = false;
    };
    const onPointerDown = (event: PointerEvent) => {
      const pans = event.button === 1 || (event.button === 0 && (spaceHeld || fallbackToolRef.current === "pan"));
      if (!pans) return;
      event.preventDefault();
      event.stopPropagation();
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      host.setPointerCapture?.(event.pointerId);
      host.style.cursor = "grabbing";
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const zoom = zoomRef.current;
      const pan = panOffsetRef.current;
      showView(zoom, { x: pan.x - (event.clientX - drag.x) / zoom, y: pan.y - (event.clientY - drag.y) / zoom });
      drag.x = event.clientX;
      drag.y = event.clientY;
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.stopPropagation();
      drag = null;
      host.releasePointerCapture?.(event.pointerId);
      host.style.cursor = "";
    };
    const onAuxClick = (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    };
    host.addEventListener("wheel", onWheel, { capture: true, passive: false });
    host.addEventListener("pointerdown", onPointerDown, true);
    host.addEventListener("pointermove", onPointerMove, true);
    host.addEventListener("pointerup", onPointerUp, true);
    host.addEventListener("pointercancel", onPointerUp, true);
    host.addEventListener("auxclick", onAuxClick, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      host.removeEventListener("wheel", onWheel, { capture: true });
      host.removeEventListener("pointerdown", onPointerDown, true);
      host.removeEventListener("pointermove", onPointerMove, true);
      host.removeEventListener("pointerup", onPointerUp, true);
      host.removeEventListener("pointercancel", onPointerUp, true);
      host.removeEventListener("auxclick", onAuxClick, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      host.style.cursor = "";
    };
  }, [hybridWebglAvailable, applyDerivedHybridView]);
  // Last committed vertex of the pipe draft (real mm) — the HUD measures the
  // active run from here. Guarded set: the route updates on every mouse move.
  const [draftPipeAnchorMm, setDraftPipeAnchorMm] = useState<Point2D | null>(
    null,
  );
  const handleDraftPipeRoute = useCallback((route: Point2D[] | null) => {
    pipeStudioOverlayRef.current?.setDraftRoute(route);
    hybridPipeInteractionRef.current?.setRouteActive(Boolean(route && route.length > 0));
    const anchor =
      route && route.length >= 2 ? route[route.length - 2] ?? null : null;
    setDraftPipeAnchorMm((current) => {
      if (!anchor) return current === null ? current : null;
      if (current && current.x === anchor.x && current.y === anchor.y) {
        return current;
      }
      return { x: anchor.x, y: anchor.y };
    });
  }, []);
  const handleDraftPipeAnchor = useCallback((point: PipePlacementPoint | null) => {
    hybridPipeInteractionRef.current?.setDraftAnchor(point);
  }, []);
  // Real-diameter preview elements for the in-progress pipe — rendered by the
  // overlay exactly like a committed pipe so the preview never changes size on
  // Enter (imperative: only the overlay re-renders).
  const handleDraftPipes = useCallback((elements: HvacElement[] | null) => {
    pipeStudioOverlayRef.current?.setDraftPipes(elements);
    hybridPipeInteractionRef.current?.setDraftPipes(elements);
  }, []);
  // Auto duct preview in 3D, through the same draft path the duct tool uses.
  const autoDuctPreview = useDuctAutoPreviewStore((state) => (isAutoDuctPreviewCurrent(state, hvacElements, ductSettings, walls, rooms) ? state.result : null));
  useEffect(() => {
    if (!autoDuctPreview?.runs.length) return undefined;
    hybridPipeInteractionRef.current?.setDraftPipes(autoDuctPreview.runs);
    return () => hybridPipeInteractionRef.current?.setDraftPipes(null);
  }, [autoDuctPreview]);
  // Snap-hover indicator: the tool forwards the detected snap point; the overlay
  // renders it with the same endpoint-handle bullseye a committed pipe shows.
  const handleSnapIndicator = useCallback((point: (Point2D & { label?: string }) | null) => {
    pipeStudioOverlayRef.current?.setSnapIndicator(point);
  }, []);

  const {
    handleMouseDown: handleRefrigerantPipeMouseDown,
    handleMouseMove: handleRefrigerantPipeMouseMove,
    handleDoubleClick: handleRefrigerantPipeDoubleClick,
    handleKeyDown: handleRefrigerantPipeKeyDown,
    handleKeyUp: handleRefrigerantPipeKeyUp,
    cancelDrawing: _cancelRefrigerantPipeDrawing,
    undoDrawingStep: undoPipeDrawingStep,
    appendSegmentLength: appendPipeSegmentLength,
    isDrawing: pipeDrawingStarted,
    draftLineMode: pipeDraftLineMode,
    draftElevationMm: pipeDraftElevationMm,
    setDrawingElevation: setPipeDrawingElevation,
    beginRouteFromBundle: beginRefrigerantRouteFromBundle,
    branchKitProposal: refrigerantBranchKitProposal,
    acceptBranchKitProposal: acceptRefrigerantBranchKit,
    flipBranchKitProposal: flipRefrigerantBranchKit,
    dismissBranchKitProposal: dismissRefrigerantBranchKit,
  } = useRefrigerantPipeTool({
    fabricRef,
    hvacRendererRef,
    activeTool: tool,
    pipeMaterialMode: refrigerantPipeDrawMode,
    pipeAngleMode: refrigerantPipeAngleMode,
    pipeLineMode: refrigerantPipeLineMode,
    planRouting: !projectionViewOnly && !activePipeWorkplane,
    hvacElements,
    zoom: viewportZoom,
    snapToGrid: resolvedSnapToGrid,
    // Pipe pointer coordinates are canonical model millimetres. Passing the
    // Fabric scene-pixel step here made a 20 mm grid behave like 75.59 mm and
    // visibly pulled the preview away from the cursor.
    gridSize: snapStepMm,
    addHvacElements,
    commitHvacElementCommand,
    updateHvacElement,
    saveToHistory,
    setSelectedIds,
    setProcessingStatus,
    onDraftRouteChange: handleDraftPipeRoute,
    onDraftAnchorChange: handleDraftPipeAnchor,
    onDraftPipesChange: handleDraftPipes,
    onSnapIndicatorChange: handleSnapIndicator,
    // Both the flat SVG overlay and the tilted Three preview consume the same
    // built elements. Each renderer decides visibility from the camera state.
    overlayOwnsPipePreview: true,
  });

  // Extension: a pipe-end / bundle / branch-kit-port grip hands us the bundle to
  // continue from. Switch to the pipe tool (so its mouse/keys are live) and seed
  // a routing session there, so extension reuses the full draw flow.
  const handleBeginExtendRoute = useCallback(
    (bundle: RefrigerantPipeBundleConnection, lineMode: RefrigerantPipeLineMode) => {
      setTool("refrigerant-pipe");
      beginRefrigerantRouteFromBundle(bundle, { lineMode });
    },
    [setTool, beginRefrigerantRouteFromBundle],
  );

  /**
   * A gap's [Draw]: the gap's own tool from its first open end. A refrigerant gap continues as the open end itself is
   * (a pair's two ends as a pair, a lone line as that line); finishing on the other part's open end joins them.
   */
  const drawGap = useCallback((gapId: string, domain: GapDomain) => {
    if (domain === "duct") {
      drawDuctGap(gapId);
      return;
    }
    if (domain === "condensate") {
      // Drawn on the plan: clicks where the drain turns, finished on the other part's open end.
      dismissGap();
      if (projectionViewOnly) setCameraView("plan");
      startDrainDraw(gapId);
      return;
    }
    const scene = useSmartDrawingStore.getState().hvacElements;
    const ends = refrigerantOpenEnds(scene).filter((end) => end.gap.id === gapId);
    const from = ends.find((end) => end.end === "end" && end.lineKind === "gas") ?? ends.find((end) => end.end === "end") ?? ends[0];
    const target = from ? findNearestRefrigerantPipeExtensionTarget(scene, from.point, 5) : null;
    if (!from || !target) return;
    dismissGap();
    handleBeginExtendRoute(target.bundle, target.lineMode);
    setProcessingStatus(`Drawing on from the ${target.lineMode === "pair" ? "pair's open ends" : `${target.lineMode} line's open end`}: `
      + "finish on the other part's open end to join them.", false);
  }, [drawDuctGap, handleBeginExtendRoute, projectionViewOnly, setCameraView, setProcessingStatus]);

  // The draw bridge (hvacDrawSessionBridge.ts): what the port buttons (SmartPortOverlay) and the bar above the drawing
  // start, measure and end, through the tools drawn here. Registered once; each call reads the tools as they are now.
  const drawBridgeTools = useRef({
    setTool, startDuctFrom, startDuctFromPort, startDuctFromTerminal, appendDuctLegLength, undoDuctStep, finishDuctDraft, cancelDuctDrawing,
    handleBeginExtendRoute, appendPipeSegmentLength, undoPipeDrawingStep, cancelPipeDrawing: _cancelRefrigerantPipeDrawing,
    setPipeDrawingElevation, acceptRefrigerantBranchKit, toPlanForDrains: () => { if (projectionViewOnly) setCameraView("plan"); },
  });
  drawBridgeTools.current = {
    setTool, startDuctFrom, startDuctFromPort, startDuctFromTerminal, appendDuctLegLength, undoDuctStep, finishDuctDraft, cancelDuctDrawing,
    handleBeginExtendRoute, appendPipeSegmentLength, undoPipeDrawingStep, cancelPipeDrawing: _cancelRefrigerantPipeDrawing,
    setPipeDrawingElevation, acceptRefrigerantBranchKit, toPlanForDrains: () => { if (projectionViewOnly) setCameraView("plan"); },
  };
  useEffect(() => {
    const tools = () => drawBridgeTools.current;
    // (The duct tool resets its draft as it becomes active: a draft is started once it has, as a gap's [Draw] does.)
    const asDuct = (start: () => boolean) => {
      tools().setTool("duct");
      requestAnimationFrame(() => { start(); });
      return true;
    };
    const domain = () => useHvacDrawSessionStore.getState().domain;
    const handlers: HvacDrawBridgeHandlers = {
      launchSmartPort: (launch) => {
        switch (launch.kind) {
          case "duct-collar": return asDuct(() => tools().startDuctFromPort(launch.unitId, launch.portId));
          case "duct-terminal": return asDuct(() => tools().startDuctFromTerminal(launch.terminalId, launch.portId));
          case "duct-extend": return asDuct(() => tools().startDuctFrom(launch.runId, launch.end));
          case "refrigerant":
            tools().handleBeginExtendRoute(launch.bundle, launch.lineMode);
            return true;
          case "drain-unit":
            tools().toPlanForDrains();
            return startDrainDrawFrom(launch.start);
          case "drain-extend":
            tools().toPlanForDrains();
            return startDrainDraw(launch.gapId);
          default:
            return false;
        }
      },
      extendDuctRun: (runId, end) => asDuct(() => tools().startDuctFrom(runId, end)),
      appendDraftLength: (lengthMm) => {
        if (domain() === "duct") return tools().appendDuctLegLength(lengthMm);
        if (domain() === "refrigerant") { tools().appendPipeSegmentLength(lengthMm); return true; }
        if (domain() === "drain") return appendDrainDrawLength(lengthMm);
        return false;
      },
      undoDraftStep: () => {
        if (domain() === "duct") tools().undoDuctStep();
        else if (domain() === "refrigerant") tools().undoPipeDrawingStep();
        else if (domain() === "drain") undoDrainDrawPoint();
      },
      finishDraft: () => {
        if (domain() === "duct") tools().finishDuctDraft();
      },
      cancelDraft: () => {
        if (domain() === "duct") tools().cancelDuctDrawing();
        else if (domain() === "refrigerant") tools().cancelPipeDrawing();
        else if (domain() === "drain") cancelDrainDraw();
      },
      setDraftElevation: (elevationMm) => {
        if (domain() === "refrigerant") tools().setPipeDrawingElevation(elevationMm);
      },
      placeRefrigerantBranchKit: () => tools().acceptRefrigerantBranchKit(),
    };
    useHvacDrawSessionStore.getState().registerHandlers(handlers);
    return () => useHvacDrawSessionStore.getState().registerHandlers(null);
  }, []);

  // The pipe tool's and the drain's drafts on the bridge too (the duct tool says its own): the bar shows what is drawn.
  const drainDraftActive = useDrainDrawStore((state) => state.session !== null);
  useEffect(() => {
    const bridge = useHvacDrawSessionStore.getState();
    if (pipeDrawingStarted) bridge.setDraftState({ domain: "refrigerant", started: true, elevationMm: pipeDraftElevationMm ?? null });
    else if (drainDraftActive) bridge.setDraftState({ domain: "drain", started: true, elevationMm: null });
    else if (bridge.domain === "refrigerant" || bridge.domain === "drain") bridge.resetDraftState();
  }, [pipeDrawingStarted, pipeDraftElevationMm, drainDraftActive]);

  // Arrow keys (Alt + Up / Down, or Up / Down in Front and Side: up and down) move the selection through the one
  // move model every input shares: rules hold for the whole selection, what is attached follows, one undo.
  const nudgeSelectedEntities = useCallback(
    (dxMm: number, dyMm: number, dzMm = 0, seat = false) => {
      const movedObjects = dzMm === 0
        ? nudgeSelectedObjects(dxMm, dyMm)
        : false;
      const state = useSmartDrawingStore.getState();
      const plan = planHvacMove(hvacElements, { ids: selectedIds, delta: { x: dxMm, y: dyMm, z: dzMm }, seat }, {
        ductSettings: state.ductSettings,
        place: computeHvacPlacement,
        condensate: condensateEditContext(),
        ceilingVoid: resolveHvacCeilingVoid(hvacElements, state.rooms, resolveSoffitZ(state.ductSettings), drawingBuildingRouting(state)),
      });
      if (plan.messages.length) setProcessingStatus(plan.messages.join(" "), false);
      if (!hvacMoveChanges(plan)) return movedObjects;
      commitHvacElementCommand(plan.label, hvacMoveCommand(plan));
      return true;
    },
    [
      computeHvacPlacement,
      commitHvacElementCommand,
      hvacElements,
      nudgeSelectedObjects,
      selectedIds,
      setProcessingStatus,
    ],
  );

  // "Move by" in the Properties panel runs the same move as the arrow keys.
  useEffect(() => {
    setHvacMoveHandler((delta, options) => nudgeSelectedEntities(delta.x, delta.y, delta.z, options?.seat === true));
    return () => setHvacMoveHandler(null);
  }, [nudgeSelectedEntities]);

  // A turn just stored: the turned units' ducts are re-designed by the optimiser for their new collars and joined to
  // the turn's own undo step (the turn shows its quick re-route meanwhile).
  const redesignTurnedDucts = useCallback((plan: HvacMovePlan, before: readonly HvacElement[]) => {
    if (!plan.rotation) return;
    void redesignAfterTurn({ before, ...turnedBy(plan, before), label: plan.label });
  }, []);

  // A turn of the selected units and terminals (R / Shift + R, the Properties panel's Rotate) is the same command:
  // rules for the whole selection, ducts re-aimed or re-routed, pipes re-attached, drains re-solved, one undo.
  const rotateSelectedEntities = useCallback(
    (rotation: HvacRotation) => {
      // The selection and the drawing as they are now: a caller may select, then turn, before the canvas renders
      // again (the Auto route panel's "Turn the unit").
      const state = useSmartDrawingStore.getState();
      const scene = state.hvacElements;
      const plan = planHvacMove(scene, { ids: state.selectedElementIds, delta: { x: 0, y: 0, z: 0 }, rotation }, {
        ductSettings: state.ductSettings,
        place: computeHvacPlacement,
        condensate: condensateEditContext(),
        ceilingVoid: resolveHvacCeilingVoid(scene, state.rooms, resolveSoffitZ(state.ductSettings), drawingBuildingRouting(state)),
      });
      if (plan.messages.length) setProcessingStatus(plan.messages.join(" "), false);
      if (!hvacMoveChanges(plan)) return false;
      commitHvacElementCommand(plan.label, hvacMoveCommand(plan));
      redesignTurnedDucts(plan, scene);
      return true;
    },
    [computeHvacPlacement, commitHvacElementCommand, redesignTurnedDucts, setProcessingStatus],
  );
  useEffect(() => {
    setHvacRotateHandler(rotateSelectedEntities);
    return () => setHvacRotateHandler(null);
  }, [rotateSelectedEntities]);

  // "Seat units in the ceiling" (the Building panel, Auto route): each unit and terminal off its place moved up or
  // down to it through the move model (pipes, ducts and drains follow), one undo.
  const seatUnitsInCeiling = useCallback((unitIds?: readonly string[]) => {
    const state = useSmartDrawingStore.getState();
    if (!state.buildingParts.length) return { seated: 0, messages: [] };
    const building = resolveBuilding(state.buildingParts, state.walls, state.rooms);
    const wanted = unitIds ? new Set(unitIds) : null;
    const fits = unitFits(state.hvacElements, building).filter((fit) => !wanted || wanted.has(fit.unitId));
    const result = seatUnitsCommand(state.hvacElements, fits, {
      ductSettings: state.ductSettings,
      place: computeHvacPlacement,
      condensate: condensateEditContext(),
      ceilingVoid: null,
    });
    if (result.command) commitHvacElementCommand(result.seatedIds.length === 1 ? "Seat a unit in the ceiling" : "Seat units in the ceiling", result.command);
    return { seated: result.seatedIds.length, messages: result.messages };
  }, [computeHvacPlacement, commitHvacElementCommand]);
  useEffect(() => {
    setSeatUnitsHandler(seatUnitsInCeiling);
    return () => setSeatUnitsHandler(null);
  }, [seatUnitsInCeiling]);

  // A drag of the selection on the plan (units, terminals, runs, one straight): the move session runs the same
  // move model as the arrow keys, previews it in every layer each frame and stores it as one undo step.
  const moveHudRef = useRef<HvacMoveHudHandle | null>(null);
  /** A turned unit's ducts while the optimiser designs them: drawn faint until the design lands. */
  const turnRedesignRunIds = useTurnRedesignStore((state) => state.busy?.runIds) ?? NO_FADED_RUN_IDS;
  const moveHostRef = useRef<HvacMoveSessionHost | null>(null);
  /** Items being dragged (their design-check markers wait until the move is stored). */
  const [movingIds, setMovingIds] = useState<ReadonlySet<string> | null>(null);
  // A solid roof turns see-through while services under it are moved or drawn (back to solid on release).
  const hybridBuildingShown = useMemo(() => {
    const busy = Boolean(movingIds) || tool === "refrigerant-pipe" || tool === "duct" || drainDrawing;
    return busy && hybridBuilding.roofLook === "solid" ? { ...hybridBuilding, roofLook: "see-through" as const } : hybridBuilding;
  }, [hybridBuilding, movingIds, tool, drainDrawing]);
  /** The 3D scene shows the move being made (a 3D view). */
  const movePreview3DRef = useRef(false);
  /** The move as last previewed (its ghosts: where the moved units and terminals were). */
  const lastMovePlanRef = useRef<HvacMovePlan | null>(null);
  /** A turn's readout line: what its units' ducts do on release (for the items turned, in the drawing turned). */
  const redesignNoteRef = useRef<{ key: string; scene: readonly HvacElement[] | null; note: string | null }>({ key: "", scene: null, note: null });
  moveHostRef.current = {
    scene: () => useSmartDrawingStore.getState().hvacElements,
    selection: () => useSmartDrawingStore.getState().selectedIds,
    select: (ids) => setSelectedIds(ids),
    clientToWorld: (clientX, clientY) => {
      const canvas = fabricRef.current;
      const viewport = canvas?.viewportTransform;
      if (!canvas || !viewport) return null;
      return clientPointToWorldFromFabricViewport(clientX, clientY, canvas.getElement().getBoundingClientRect(), viewport as unknown as FabricViewportMatrix);
    },
    pxPerMm: () => MM_TO_PX * (fabricRef.current?.getZoom() ?? viewportZoom),
    gridMm: () => (resolvedSnapToGrid ? snapStepMm : null),
    context: (preview) => {
      const state = useSmartDrawingStore.getState();
      return {
        ductSettings: state.ductSettings,
        place: computeHvacPlacement,
        // The drain re-solve is the slow part: the preview leaves it out, the commit does it. A turned unit's ducts wait
        // for the release too (they are designed then), so its turn is not a duct re-route each frame.
        ...(preview ? { deferTurnedDucts: true } : { condensate: condensateEditContext() }),
        ceilingVoid: resolveHvacCeilingVoid(state.hvacElements, state.rooms, resolveSoffitZ(state.ductSettings), drawingBuildingRouting(state)),
        rooms: state.rooms,
      };
    },
    preview: (plan) => {
      lastMovePlanRef.current = plan;
      if (plan?.rotation) {
        const { hvacElements: scene, ductSettings } = useSmartDrawingStore.getState();
        const key = `${[...plan.outcomes].filter(([, outcome]) => outcome.kind === "moved").map(([id]) => id).join("|")}|${plan.rotation.pivot ? "pivot" : "each"}`;
        if (redesignNoteRef.current.key !== key || redesignNoteRef.current.scene !== scene) {
          redesignNoteRef.current = { key, scene, note: turnRedesignNote(plan, scene, ductSettings) };
        }
      }
      const updated = plan?.updated ?? null;
      useDuctResizePreviewStore.getState().setPreview(plan?.resize
        ? { grip: plan.resize.grip, made: plan.resize.made, elements: plan.updated, ...(plan.resize.refocus ? { key: plan.resize.refocus.key } : {}) }
        : null);
      hvacRendererRef.current?.previewMove(updated);
      // A turned unit's ducts wait for the release, faint (they are designed then).
      const faded = plan?.pendingRunIds ? { faded: plan.pendingRunIds } : {};
      ductOverlayRef.current?.previewMove(updated ? updated.filter((element) => isDuctElement(element) || isDuctTerminalElement(element)) : null, faded);
      // Pipes and kits re-attach to what moves, live (the pipe overlay draws them).
      pipeStudioOverlayRef.current?.setMovePreview(updated);
      // A 3D view draws the move in its scene too (the plan layers lie under it).
      if (projectionViewOnly || movePreview3DRef.current) {
        hybridPipeInteractionRef.current?.setMovePreview(updated, faded);
        movePreview3DRef.current = Boolean(updated);
      }
    },
    hud: (state) => {
      const hud = moveHudRef.current;
      if (!hud) return;
      if (!state) {
        hud.hide();
        return;
      }
      const resize = state.resize;
      if (resize) {
        const kind = resize.grip.kind;
        const slide = resize.grip.slide;
        const what = slide ? (slide.piece === "takeoff" ? "along the main" : "along its straight")
          : kind === "width" ? (resize.grip.round ? "diameter" : "width") : kind === "depth" ? (resize.grip.round ? "diameter" : "depth") : "length";
        const mm = (value: number) => Math.round(value).toLocaleString("en-GB");
        const figures = resize.figures;
        // The air-side figures in the document's unit system (lengths stay the drawing's mm).
        const system = useSmartDrawingStore.getState().ductSettings.unitSystem ?? "si";
        const index = figures && figures.indexPa.from !== null && figures.indexPa.to !== null
          ? ` · fan ${formatNumberIn("pressure", figures.indexPa.from, system)} → ${formatQuantity("pressure", figures.indexPa.to, system)}` : "";
        const sectional = kind === "width" || kind === "depth";
        hud.show({
          client: state.client,
          title: `${resize.subject} · ${what}`,
          readout: state.typed !== null ? `${state.typed} mm`
            : resize.sections ? sizesText(`${resize.sections.from} → ${resize.sections.to}`, system) : `${mm(resize.from)} → ${mm(resize.made)} mm`,
          typing: state.typed !== null,
          typingHint: "Enter sets it · Esc cancels",
          limitedBy: state.limitedBy,
          notes: state.notes,
          infos: [
            ...(figures ? [`${formatQuantity("velocity", figures.velocityMs, system)} · ${formatQuantity("friction", figures.frictionPaPerM, system)}${index}`] : []),
            ...(sectional && resize.sections ? [sizesText(resize.scope === "size" ? `Every ${resize.sections.from} straight of the run` : `Shift: every ${resize.sections.from} straight of the run`, system)] : []),
            ...(state.infos ?? []),
          ],
          guides: [],
        });
        return;
      }
      const canvas = fabricRef.current;
      const viewport = canvas?.viewportTransform;
      const rect = canvas?.getElement().getBoundingClientRect();
      const toClient = (point: Point2D): Point2D => {
        if (!viewport || !rect) return point;
        const screen = worldToScreenFromFabricViewport(point, viewport as unknown as FabricViewportMatrix);
        return { x: rect.left + screen.x, y: rect.top + screen.y };
      };
      // The plan keeps a faint outline where each moved unit and terminal was.
      const before = new Map(useSmartDrawingStore.getState().hvacElements.map((element) => [element.id, element]));
      const ghosts = projectionViewOnly ? [] : (lastMovePlanRef.current?.updated ?? []).flatMap((moved) => {
        const original = before.get(moved.id);
        if (!original || isDuctElement(original) || isRefrigerantPipeElementType(original.type) || isCondensatePipe(original)) return [];
        if (Math.hypot(moved.position.x - original.position.x, moved.position.y - original.position.y) < 1
          && Math.abs((moved.rotation ?? 0) - (original.rotation ?? 0)) < 0.01) return [];
        const centre = { x: original.position.x + original.width / 2, y: original.position.y + original.depth / 2 };
        const angle = ((original.rotation ?? 0) * Math.PI) / 180;
        return [[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
          const lx = (sx! * original.width) / 2;
          const ly = (sy! * original.depth) / 2;
          return toClient({ x: centre.x + lx * Math.cos(angle) - ly * Math.sin(angle), y: centre.y + lx * Math.sin(angle) + ly * Math.cos(angle) });
        })];
      });
      const { x, y, z } = state.applied;
      // Δz once the move has height (the 3D views, the gizmo's Z arrow, the plan's height grip).
      const rises = Math.abs(z) > 0.5 || Math.abs(state.requested.z) > 0.5;
      // A height move: the unit against the ceiling and the slab or roof (the ruler), and where its bottom is.
      const heightUnit = rises ? (lastMovePlanRef.current?.updated ?? []).find((element) => element.type === "ducted-ac"
        || element.type === "ceiling-cassette-ac" || element.type === "diffuser" || element.type === "return-grille") ?? null : null;
      const ruler = heightUnit ? (() => {
        const store = useSmartDrawingStore.getState();
        const fallback = resolveHvacCeilingVoid(store.hvacElements, store.rooms, resolveSoffitZ(store.ductSettings), null);
        return heightRulerView(heightUnit, store.buildingParts.length ? resolveBuilding(store.buildingParts, store.walls, store.rooms) : null,
          { ceilingMm: fallback.ceilingMm, soffitMm: fallback.soffitMm });
      })() : null;
      const onlyHeight = rises && Math.abs(x) < 0.5 && Math.abs(y) < 0.5;
      // A turn: its angle, and on the plan its pivot and the angle swept (the plan's screen turns as the model does).
      const turn = state.turn;
      const pivotClient = turn && !projectionViewOnly ? toClient(turn.pivot) : null;
      hud.show({
        client: state.client,
        title: state.label,
        readout: turn
          ? (state.typed !== null ? `${state.typed.replace("-", "−")}°` : `${formatTurnDeg(turn.appliedDeg)}${formatTurnStop(turn.stop)}`)
          : state.typed !== null
            ? `${state.typed} mm`
            : onlyHeight && heightUnit
              ? `Δz ${formatMoveMm(z)} mm  ·  bottom ${Math.round(heightUnit.elevation).toLocaleString("en-GB")}${state.heightStop ? `  ·  ${state.heightStop}` : ""}`
              : `Δx ${formatMoveMm(x)}  Δy ${formatMoveMm(y)}${rises ? `  Δz ${formatMoveMm(z)}` : ""}  ·  ${Math.round(Math.hypot(x, y, z)).toLocaleString("en-GB")} mm`,
        ...(turn && pivotClient ? {
          turn: {
            pivot: pivotClient, startDeg: turn.startDeg, sweepDeg: turn.appliedDeg,
            radius: Math.min(160, Math.max(36, Math.hypot(state.client.x - pivotClient.x, state.client.y - pivotClient.y) * 0.55)),
            // The stops on the protractor, and the one holding the turn (it sits at the angle swept).
            ticks: (turn.stopsDeg ?? []).map((sweep) => turn.startDeg + sweep),
            held: Boolean(turn.stop) && state.typed === null,
          },
        } : {}),
        typing: state.typed !== null,
        limitedBy: state.limitedBy,
        notes: state.notes,
        infos: [...(state.infos ?? []), ...(turn && redesignNoteRef.current.note ? [redesignNoteRef.current.note] : []),
          ...(state.drainsSettled ? ["Drains re-fitted (they settle each time you pause)"] : [])],
        ruler,
        guides: state.guides.map((guide) => {
          const a = toClient(guide.axis === "x" ? { x: guide.at, y: guide.from } : { x: guide.from, y: guide.at });
          const b = toClient(guide.axis === "x" ? { x: guide.at, y: guide.to } : { x: guide.to, y: guide.at });
          return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
        }),
        ghosts,
      });
    },
    commit: (plan) => {
      useDuctResizePreviewStore.getState().setPreview(null);
      if (plan.resize) setProcessingStatus([`${plan.label}.`, ...(plan.limitedBy ? [`${plan.limitedBy.reason}.`] : []), ...plan.messages.map((message) => `${message}.`), ...(plan.infos ?? [])].join(" "), false);
      else if (plan.messages.length) setProcessingStatus(plan.messages.join(" "), false);
      if (!hvacMoveChanges(plan)) {
        hvacRendererRef.current?.previewMove(null);
        ductOverlayRef.current?.previewMove(null);
        pipeStudioOverlayRef.current?.setMovePreview(null);
        if (movePreview3DRef.current) hybridPipeInteractionRef.current?.setMovePreview(null);
        movePreview3DRef.current = false;
        return;
      }
      const before = useSmartDrawingStore.getState().hvacElements;
      commitHvacElementCommand(plan.label, hvacMoveCommand(plan));
      followRefocus(plan);
      redesignTurnedDucts(plan, before);
      // The bodies and runs stay where the preview drew them until the stored move re-renders them.
      hvacRendererRef.current?.previewMove(null, { committed: true });
      ductOverlayRef.current?.previewMove(null, { committed: true });
      pipeStudioOverlayRef.current?.setMovePreview(null, { committed: true });
      if (movePreview3DRef.current) hybridPipeInteractionRef.current?.setMovePreview(null, { committed: true });
      movePreview3DRef.current = false;
    },
    dragState: (ids) => setMovingIds(ids ? new Set(ids) : null),
    // A height drag stops where the unit sits right: seated in the ceiling, the highest that fits, where it was.
    heightStops: (pressedId) => {
      const store = useSmartDrawingStore.getState();
      const element = store.hvacElements.find((candidate) => candidate.id === pressedId);
      if (!element) return null;
      const fallback = resolveHvacCeilingVoid(store.hvacElements, store.rooms, resolveSoffitZ(store.ductSettings), null);
      const ruler = heightRulerView(element, store.buildingParts.length ? resolveBuilding(store.buildingParts, store.walls, store.rooms) : null,
        { ceilingMm: fallback.ceilingMm, soffitMm: fallback.soffitMm });
      return { baseMm: element.elevation, stops: [...(ruler?.stops ?? []), { mm: element.elevation, label: "where it was" }] };
    },
    // A turn squares up with the walls (their directions on the plan) as with 15° steps.
    snapAnglesDeg: () => {
      const angles = new Set<number>();
      for (const wall of useSmartDrawingStore.getState().walls) {
        const angle = (Math.atan2(wall.endPoint.y - wall.startPoint.y, wall.endPoint.x - wall.startPoint.x) * 180) / Math.PI;
        angles.add(Math.round((((angle % 90) + 90) % 90) * 10) / 10);
      }
      return [...angles];
    },
  };
  const moveSession = useMemo(
    () => (typeof window === "undefined" ? null : new HvacMoveSession(latestHost(() => moveHostRef.current!))),
    [],
  );
  useEffect(() => () => moveSession?.cancel(), [moveSession]);
  const beginHvacMove = useCallback(
    (request: HvacMoveBegin) => moveSession?.begin(request) ?? false,
    [moveSession],
  );
  // A ceiling's level dragged, typed or set (its 3D handle, its level tags on the plan, the section picture, a level
  // box): building/ceilingDragController.ts previews what it carries and their services, settles the drains on a rest,
  // takes a number typed while dragging, and stores the whole as one undo step.
  const clearMovePreviews = useCallback((committed: boolean) => {
    const options = committed ? { committed: true } : undefined;
    lastMovePlanRef.current = null;
    hvacRendererRef.current?.previewMove(null, options);
    ductOverlayRef.current?.previewMove(null, options);
    pipeStudioOverlayRef.current?.setMovePreview(null, options);
    if (movePreview3DRef.current) hybridPipeInteractionRef.current?.setMovePreview(null, options);
    movePreview3DRef.current = false;
  }, []);
  const ceilingHostRef = useRef({ computeHvacPlacement, setProcessingStatus, clearMovePreviews });
  ceilingHostRef.current = { computeHvacPlacement, setProcessingStatus, clearMovePreviews };
  const ceilingController = useMemo(() => (typeof window === "undefined" ? null : new CeilingDragController({
    state: () => useSmartDrawingStore.getState(),
    // (The drains' room rides with the ceiling: ceilingMoveCondensate.)
    context: (plan, parts, withDrains) => {
      const state = useSmartDrawingStore.getState();
      return {
        ductSettings: state.ductSettings, place: ceilingHostRef.current.computeHvacPlacement, rooms: state.rooms,
        ...(withDrains
          ? { condensate: ceilingMoveCondensate(condensateEditContext(), plan, ceilingMoveStructureMm({ ...state, buildingParts: parts }, plan)) }
          : { deferTurnedDucts: true }),
      };
    },
    preview: (plan, ids) => moveHostRef.current?.preview(plan, [...ids]),
    clearPreview: (committed) => ceilingHostRef.current.clearMovePreviews(committed),
    setMoving: (ids) => setMovingIds(ids ? new Set(ids) : null),
    showHud: (view) => moveHudRef.current?.show(view),
    hideHud: () => moveHudRef.current?.hide(),
    commit: (label, command) => useSmartDrawingStore.getState().commitBuildingCommand(label, command),
    status: (message) => ceilingHostRef.current.setProcessingStatus(message, false),
    publish: publishCeilingDrag,
    newId: () => generateId(),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (id) => window.clearTimeout(id),
    listenKeys: (onKey) => {
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    },
  })), []);
  useEffect(() => {
    if (!ceilingController) return undefined;
    setCeilingDragHandler((event) => ceilingController.handle(event));
    return () => {
      setCeilingDragHandler(null);
      ceilingController.dispose();
    };
  }, [ceilingController]);

  // A height drag from the Properties panel's height picture: the same session, Z only, at the picture's scale.
  useEffect(() => {
    setHeightDragHandler((request) => {
      const unit = useSmartDrawingStore.getState().hvacElements.find((element) => element.id === request.unitId);
      if (!unit) return false;
      const centre = { x: unit.position.x + unit.width / 2, y: unit.position.y + unit.depth / 2 };
      return beginHvacMove({
        pressedId: unit.id, clientX: request.clientX, clientY: request.clientY,
        resolve: (_clientX, clientY) => ({ x: centre.x, y: centre.y, z: unit.elevation + (request.clientY - clientY) * request.mmPerPx }),
        axes: { x: false, y: false, z: true },
      });
    });
    return () => setHeightDragHandler(null);
  }, [beginHvacMove]);
  const beginHvacRotate = useCallback(
    (request: HvacRotateBegin) => moveSession?.beginRotate(request) ?? false,
    [moveSession],
  );
  // A straight's resize grip dragged (the session's resize mode), or stepped from the keyboard (one undo step each).
  const beginDuctResize = useCallback(
    (request: HvacResizeBegin) => moveSession?.beginResize(request) ?? false,
    [moveSession],
  );
  const stepDuctResize = useCallback((grip: DuctResizeGrip, value: number) => {
    const state = useSmartDrawingStore.getState();
    const voidMm = resolveHvacCeilingVoid(state.hvacElements, state.rooms, resolveSoffitZ(state.ductSettings), drawingBuildingRouting(state)).soffitMm;
    const plan = new DuctResizeSolver(state.hvacElements, state.ductSettings, grip, { soffitMm: voidMm, rooms: state.rooms }).plan(value);
    setProcessingStatus([`${plan.label}.`, ...(plan.limitedBy ? [`${plan.limitedBy.reason}.`] : []), ...plan.messages.map((message) => `${message}.`)].join(" "), false);
    if (!hvacMoveChanges(plan)) return;
    commitHvacElementCommand(plan.label, hvacMoveCommand(plan));
    followRefocus(plan);
  }, [commitHvacElementCommand, setProcessingStatus]);

  const handleApplyVrfValidationFix = useCallback(
    (issue: VrfValidationIssue) => {
      if (issue.fix?.kind === "regenerate-condensate") {
        // Condensate fixes re-run the generator; the user reviews and applies.
        runAutoRoute({ services: { gas: false, liquid: false, condensate: true }, scope: "drawing", profile: vrfRuleProfile });
        return;
      }
      if (issue.fix?.kind === "reroute-refrigerant") {
        // Auto route the pipe's system again (its units selected; all of them when it is no Auto-routed one): the
        // user reviews the preview and applies it, one undo.
        const state = useSmartDrawingStore.getState();
        const unitIds = autoRoutedSystemUnitIds(state.hvacElements, issue.entityId);
        if (unitIds.length) state.setSelectedIds(unitIds);
        runAutoRoute({ services: { gas: true, liquid: true, condensate: false }, scope: unitIds.length ? "selection" : "drawing", profile: vrfRuleProfile });
        return;
      }
      if (issue.fix?.kind === "raise-walls-to-soffit") {
        const state = useSmartDrawingStore.getState();
        state.updateWalls(raisedWallUpdates(state.walls, issue.fix.wallIds, issue.fix.soffitMm));
        setProcessingStatus(`${issue.fix.wallIds.length} wall${issue.fix.wallIds.length === 1 ? "" : "s"} raised to the soffit: services crossing them have their sleeves. One undo reverts it.`, false);
        return;
      }
      if (issue.fix?.kind === "reassign-far-terminals") {
        // Re-solved by the balanced assignment; one undo, the message in the status bar.
        reassignToNearestUnits(issue.fix.terminalIds);
        return;
      }
      if (issue.fix?.kind === "seat-units") {
        const outcome = seatUnitsInCeiling(issue.fix.unitIds);
        setProcessingStatus(outcome.seated
          ? `Seated ${outcome.seated} unit${outcome.seated === 1 ? "" : "s"} in the ceiling: pipes, ducts and drains followed. One undo reverts it.`
          : outcome.messages.join(" ") || "Nothing to seat.", false);
        return;
      }
      if (issue.fix?.kind === "open-building-panel") {
        window.dispatchEvent(new CustomEvent("smart-drawing:open-building-panel"));
        return;
      }
      if (issue.fix?.kind === "redesign-unit-ducts") {
        // Laid again by Auto duct in the shape they are in (its worker; one undo): the status says what changed.
        const { unitId } = issue.fix;
        void redesignSystemAs(unitId, unitDuctShape(useSmartDrawingStore.getState().hvacElements, unitId) ?? "rectangular");
        return;
      }
      const command = buildVrfValidationFixCommand(issue, hvacElements);
      if (!command) return;
      const target = resolveVrfValidationIssueElement(issue, hvacElements);
      commitHvacElementCommand(command.action, {
        updates: command.updates,
        selectedIds: target ? [target.id] : undefined,
      });
    },
    [commitHvacElementCommand, hvacElements, vrfRuleProfile, seatUnitsInCeiling],
  );

  // Global close effect is inside useContextMenuHandlers hook.

  // Mode hooks
  const selectMode = useSelectMode({
    fabricRef,
    walls,
    rooms,
    selectedIds,
    wallSettings,
    zoom: viewportZoom,
    hvacElements,
    setSelectedIds,
    setHoveredElement,
    getWall,
    updateWall,
    updateWalls,
    updateWallBevel,
    updateHvacElement,
    resetWallBevel,
    getCornerBevelDots,
    moveRoom,
    connectWalls,
    selectWallSegmentWithinInterval,
    detectRooms,
    regenerateElevations,
    wallGraphMoveNode,
    wallGraphCommitDrag,
    saveToHistory,
    setProcessingStatus,
    onDragStateChange: setIsHandleDragging,
    captureWallEdit,
    onRoomDragStateChange: setActiveRoomDragId,
    originOffset,
  });
  const {
    isWallHandleDraggingRef,
    getTargetMeta,
    updateSelectionFromTarget,
    updateSelectionFromTargets,
    finalizeHandleDrag,
    cancelWallGripDrag,
    handleObjectMoving: handleSelectObjectMoving,
    handleDoubleClick: handleSelectDoubleClick,
    handleMouseDown: handleSelectMouseDown,
    handleMouseMove: handleSelectMouseMove,
    handleMouseUp: handleSelectMouseUp,
  } = selectMode;

  const {
    middlePanRef,
    stopMiddlePan,
    handleMiddleMouseDown,
    handleMiddleMouseMove,
    handleMiddleMouseUp,
    preventMiddleAuxClick,
  } = useMiddlePan({
    fabricRef,
    zoomRef,
    panOffsetRef,
    safePaperPerRealRatio,
    setInteractionViewTransform,
    setViewTransform,
    wheelPendingZoom,
    wheelPendingPan,
    wheelRafId,
    setCanvasState,
    canvasStateRef,
  });

  // Wall tool hook
  const {
    wallRenderer,
    handleMouseDown: handleWallMouseDown,
    handleMouseMove: handleWallMouseMove,
    handleDoubleClick: handleWallDoubleClick,
    handleKeyDown: handleWallToolKeyDown,
    handleKeyUp: handleWallToolKeyUp,
    isDrawing: isWallDrawing,
  } = useWallTool({
    fabricRef,
    canvas: fabricCanvas,
    walls,
    rooms,
    selectedIds,
    isHandleDragging,
    wallDrawingState,
    wallSettings,
    zoom: viewportZoom,
    panOffset,
    pageHeight: pageConfig.height,
    overlayCanvasRef: snapOverlayRef, // [SNAP WIRE]
    startWallDrawing,
    updateWallPreview,
    cancelWallDrawing,
    wallGraphAddChain,
  });

  // Room tool hook (2-click rectangle)
  const roomTool = useRoomTool({
    gridSize: wallSettings.gridSize,
    wallThickness: wallSettings.defaultThickness,
    wallMaterial: wallSettings.defaultMaterial,
    snapPoint: (scenePoint) => {
      if (!resolvedSnapToGrid) {
        return scenePoint;
      }
      const snapResult = snapWallPoint(
        scenePoint,
        null,
        wallSettings,
        walls,
        false,
        viewportZoom,
        undefined,
      );
      return snapResult.snappedPoint;
    },
    createRoomWalls,
  });
  const {
    isDrawing: isRoomDrawing,
    startCorner: roomStartCorner,
    handleMouseDown: handleRoomMouseDown,
    handleMouseMove: handleRoomMouseMove,
    cancelRoomCreation,
  } = roomTool;

  const {
    handlePlacementMouseDown: handleDimensionPlacementMouseDown,
    handlePlacementMouseMove: handleDimensionPlacementMouseMove,
    handleSelectMouseDown: handleDimensionSelectMouseDown,
    handleSelectMouseMove: handleDimensionSelectMouseMove,
    handleSelectMouseUp: handleDimensionSelectMouseUp,
    handleDoubleClick: handleDimensionDoubleClick,
    handleKeyDown: handleDimensionKeyDown,
    cancelPlacement: cancelDimensionPlacement,
    isSelectDragActive: isDimensionSelectDragActive,
  } = useDimensionTool({
    fabricRef,
    walls,
    rooms,
    dimensions,
    dimensionSettings,
    wallSettings,
    zoom: viewportZoom,
    selectedIds,
    addDimension,
    updateDimension,
    deleteDimension,
    setSelectedIds,
    setHoveredElement,
    setProcessingStatus,
    saveToHistory,
  });

  const restackInteractiveOverlays = useCallback((canvas: fabric.Canvas) => {
    const selectModeOverlays: fabric.Object[] = [];
    const roomControlDecorations: fabric.Object[] = [];
    const roomControls: fabric.Object[] = [];
    const dimensionControlDecorations: fabric.Object[] = [];
    const dimensionControls: fabric.Object[] = [];
    const wallControlDecorations: fabric.Object[] = [];
    const wallControls: fabric.Object[] = [];
    const openingResizeHandles: fabric.Object[] = [];

    canvas.getObjects().forEach((obj) => {
      const typed = obj as fabric.Object & {
        isWallControl?: boolean;
        isWallControlDecoration?: boolean;
        isRoomControl?: boolean;
        isRoomControlDecoration?: boolean;
        isDimensionControl?: boolean;
        isDimensionControlDecoration?: boolean;
        isOpeningResizeHandle?: boolean;
        isSelectModeOverlay?: boolean;
      };

      if (typed.isSelectModeOverlay) {
        selectModeOverlays.push(obj);
        return;
      }
      if (typed.isRoomControlDecoration) {
        roomControlDecorations.push(obj);
        return;
      }
      if (typed.isRoomControl) {
        roomControls.push(obj);
        return;
      }
      if (typed.isDimensionControlDecoration) {
        dimensionControlDecorations.push(obj);
        return;
      }
      if (typed.isDimensionControl) {
        dimensionControls.push(obj);
        return;
      }
      if (typed.isWallControlDecoration) {
        wallControlDecorations.push(obj);
        return;
      }
      if (typed.isWallControl) {
        wallControls.push(obj);
        return;
      }
      if (typed.isOpeningResizeHandle) {
        openingResizeHandles.push(obj);
      }
    });

    [
      selectModeOverlays,
      roomControlDecorations,
      roomControls,
      dimensionControlDecorations,
      dimensionControls,
      wallControlDecorations,
      wallControls,
      openingResizeHandles,
    ].forEach((objects) => {
      objects.forEach((obj) => canvas.bringObjectToFront(obj));
    });
  }, []);

  // Offset tool hook
  const offsetTool = useOffsetTool({
    fabricRef,
    walls,
    selectedIds,
    zoom: viewportZoom,
    addWall,
    setSelectedIds,
    setTool,
    detectRooms,
    saveToHistory,
    setProcessingStatus,
  });

  // Trim tool hook
  const trimTool = useTrimTool({
    fabricRef,
    walls,
    wallGraphMoveEnd,
    addWall,
    deleteWall,
    connectWalls,
    setTool,
    detectRooms,
    saveToHistory,
    setProcessingStatus,
  });

  const extendTool = useExtendTool({
    fabricRef,
    walls,
    wallGraphMoveEnd,
    setTool,
    detectRooms,
    saveToHistory,
    setProcessingStatus,
  });

  const copySelectedWalls = useCallback(() => {
    const selectedWallIds = new Set(selectedIds);
    const selectedWalls = walls
      .filter((wall) => selectedWallIds.has(wall.id))
      .map((wall) => ({
        ...wall,
        startPoint: { ...wall.startPoint },
        endPoint: { ...wall.endPoint },
        interiorLine: {
          start: { ...wall.interiorLine.start },
          end: { ...wall.interiorLine.end },
        },
        exteriorLine: {
          start: { ...wall.exteriorLine.start },
          end: { ...wall.exteriorLine.end },
        },
        openings: wall.openings.map((opening) => ({ ...opening })),
        connectedWalls: [...wall.connectedWalls],
        startBevel: { ...wall.startBevel },
        endBevel: { ...wall.endBevel },
      }));
    if (selectedWalls.length === 0) return;
    wallClipboardRef.current = selectedWalls;
    setProcessingStatus(`Copied ${selectedWalls.length} wall(s).`, false);
  }, [selectedIds, walls, setProcessingStatus]);

  const pasteWalls = useCallback(() => {
    const copied = wallClipboardRef.current;
    if (!copied || copied.length === 0) return;

    const offset = Math.max(100, wallSettings.gridSize * 2);
    const idMap = new Map<string, string>();
    const newIds: string[] = [];

    for (const wall of copied) {
      const newId = addWall({
        startPoint: {
          x: wall.startPoint.x + offset,
          y: wall.startPoint.y + offset,
        },
        endPoint: { x: wall.endPoint.x + offset, y: wall.endPoint.y + offset },
        thickness: wall.thickness,
        material: wall.material,
        layer: wall.layer,
      });
      updateWall(
        newId,
        {
          openings: wall.openings.map((opening) => ({
            ...opening,
            id: generateId(),
          })),
          startBevel: { ...wall.startBevel },
          endBevel: { ...wall.endBevel },
        },
        { skipHistory: true, source: "ui" },
      );
      idMap.set(wall.id, newId);
      newIds.push(newId);
    }

    for (const wall of copied) {
      const sourceNewId = idMap.get(wall.id);
      if (!sourceNewId) continue;
      for (const connectedId of wall.connectedWalls) {
        const targetNewId = idMap.get(connectedId);
        if (!targetNewId || sourceNewId >= targetNewId) continue;
        connectWalls(sourceNewId, targetNewId);
      }
    }

    setSelectedIds(newIds);
    saveToHistory("Paste walls");
    setProcessingStatus(`Pasted ${newIds.length} wall(s).`, false);
  }, [
    wallSettings.gridSize,
    addWall,
    updateWall,
    connectWalls,
    setSelectedIds,
    saveToHistory,
    setProcessingStatus,
  ]);

  // R turns the selected units and terminals 90° clockwise, Shift + R anticlockwise (with none selected, R is the Room tool).
  const handleRotateShortcut = useCallback(
    (clockwise: boolean) => {
      if (pendingPlacementDefinition || pendingPlacementEquipmentDefinition) return false;
      const selected = new Set(selectedIds);
      if (!hvacElements.some((element) => selected.has(element.id) && isTurnableElement(element))) return false;
      rotateSelectedEntities({ angleDeg: clockwise ? 90 : -90, pivot: "group" });
      return true;
    },
    [hvacElements, pendingPlacementDefinition, pendingPlacementEquipmentDefinition, rotateSelectedEntities, selectedIds],
  );

  const handleEscapeShortcut = useCallback(() => {
    if (cancelWallGripDrag()) return true;
    if (cancelTurnRedesign()) return true;
    if (pendingPlacementDefinition || pendingPlacementEquipmentDefinition)
      return true;
    if ((tool === "wall" || tool === "partition-wall") && isWallDrawing)
      return true;
    if (tool === "room" && isRoomDrawing) {
      cancelRoomCreation();
      wallRenderer?.clearPreviewWall();
      return true;
    }
    if (tool === "refrigerant-pipe") {
      setTool("select");
      return true;
    }
    if (tool === "duct") {
      // First Esc cancels a draft run; the next one leaves the tool.
      if (!cancelDuctDrawing()) setTool("select");
      return true;
    }
    if (tool === "section-line" && sectionLineDrawingState.isDrawing)
      return true;
    if (selectedIds.length > 0 || persistentRoomControlId) {
      const canvas = fabricRef.current;
      if (canvas) {
        canvas.discardActiveObject();
        hideActiveSelectionChrome(canvas);
        canvas.requestRenderAll();
      }
      setSelectedIds([]);
      setHoveredElement(null);
      wallRenderer?.setHoveredWall(null);
      roomRendererRef.current?.setHoveredRoom(null);
      roomRendererRef.current?.setSelectedRooms([]);
      roomRendererRef.current?.setActiveDragRoom(null);
      roomRendererRef.current?.setPersistentControlRoom(null);
      setActiveRoomDragId(null);
      setPersistentRoomControlId(null);
      return true;
    }
    return false;
  }, [
    cancelWallGripDrag,
    pendingPlacementDefinition,
    pendingPlacementEquipmentDefinition,
    tool,
    isWallDrawing,
    isRoomDrawing,
    cancelRoomCreation,
    cancelDuctDrawing,
    setTool,
    sectionLineDrawingState.isDrawing,
    selectedIds.length,
    persistentRoomControlId,
    fabricRef,
    setSelectedIds,
    setHoveredElement,
    wallRenderer,
  ]);

  // A press on the drawing takes keyboard focus back from a button clicked before it (Undo, a view, a panel's), so the
  // drawing's keys (Delete, Esc, R, …) reach it: the overlays prevent the press's default, which would otherwise have.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.('button, input, textarea, select, [contenteditable], [data-hvac-overlay-ui], [role="dialog"], [role="toolbar"], [role="menu"]')) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && active.matches('button, [role="button"], a')) active.blur();
    };
    host.addEventListener("pointerdown", onDown, true);
    return () => host.removeEventListener("pointerdown", onDown, true);
  }, []);

  // Keyboard handling
  useCanvasKeyboard({
    tool,
    selectedIds,
    deleteSelected,
    deletePieces: deletePickedPieces,
    setIsSpacePressed,
    setTool,
    onEscape: handleEscapeShortcut,
    onRotate: handleRotateShortcut,
    onCopy: copySelectedWalls,
    onPaste: pasteWalls,
  });

  // Ensure room perimeter preview is cleared when leaving room tool.
  useEffect(() => {
    if (tool !== "room") {
      wallRenderer?.clearPreviewWall();
    }
  }, [tool, wallRenderer]);

  // ---------------------------------------------------------------------------
  // Canvas Initialization
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!canvasRef.current || !hostRef.current || !outerRef.current) return;

    const host = hostRef.current;
    const outer = outerRef.current;
    const canvas = new fabric.Canvas(canvasRef.current, {
      width: host.clientWidth,
      height: host.clientHeight,
      backgroundColor,
      selection: tool === "select",
      preserveObjectStacking: true,
      enableRetinaScaling: true,
    });
    installCanvasRenderScheduler(canvas);

    fabricRef.current = canvas;
    roomRendererRef.current = new RoomRenderer(canvas);
    dimensionRendererRef.current = new DimensionRenderer(canvas);
    objectRendererRef.current = new ObjectRenderer(canvas);
    sectionLineRendererRef.current = new SectionLineRenderer(canvas);
    hvacRendererRef.current = new HvacPlanRenderer(canvas);
    hvacRendererRef.current.setDuctSettings(useSmartDrawingStore.getState().ductSettings);

    // Enable section line dragging with store update
    sectionLineRendererRef.current.setDraggable(true);
    sectionLineRendererRef.current.onMoved((id, deltaX, deltaY) => {
      const {
        sectionLines: lines,
        updateSectionLine: update,
        regenerateElevations: regen,
      } = useSmartDrawingStore.getState();
      const line = lines.find((l) => l.id === id);
      if (!line) return;
      const pxToMm = 1 / MM_TO_PX;
      update(id, {
        startPoint: {
          x: line.startPoint.x + deltaX * pxToMm,
          y: line.startPoint.y + deltaY * pxToMm,
        },
        endPoint: {
          x: line.endPoint.x + deltaX * pxToMm,
          y: line.endPoint.y + deltaY * pxToMm,
        },
      });
      regen({ debounce: true });
    });

    setFabricCanvas(canvas);
    onCanvasReady?.(canvas);
    setViewportSizeIfChanged(outer.clientWidth, outer.clientHeight);

    // Same-frame viewport bond: every time Fabric paints (its own rAF), push
    // the live viewportTransform into the SVG pipe overlay so pipes/kits move
    // in the SAME frame as walls — never trailing the rAF-deferred store.
    const syncOverlayViewTransform = () => {
      hybridPlanPaintPendingRef.current = false;
      const vpt = canvas.viewportTransform;
      if (vpt) {
        pipeStudioOverlayRef.current?.syncViewTransform(vpt);
        condensateOverlayRef.current?.syncViewTransform(vpt);
        ductOverlayRef.current?.syncViewTransform(vpt);
        buildingOverlayRef.current?.syncViewTransform(vpt);
      }
    };
    canvas.on("after:render", syncOverlayViewTransform);
    syncOverlayViewTransform();

    // [SNAP WIRE] Size overlay canvas to match fabric canvas
    if (snapOverlayRef.current) {
      snapOverlayRef.current.width = host.clientWidth;
      snapOverlayRef.current.height = host.clientHeight;
    }

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (entry.target === host) {
          const nextWidth = Math.max(1, Math.floor(width));
          const nextHeight = Math.max(1, Math.floor(height));
          if (nextWidth <= 2 || nextHeight <= 2) {
            continue;
          }
          canvas.setDimensions({ width: nextWidth, height: nextHeight });
          canvas.renderAll();
          // [SNAP WIRE] Keep overlay in sync
          if (snapOverlayRef.current) {
            snapOverlayRef.current.width = nextWidth;
            snapOverlayRef.current.height = nextHeight;
          }
        }
        if (entry.target === outer) {
          setViewportSizeIfChanged(width, height);
        }
      }
    });
    resizeObserver.observe(host);
    resizeObserver.observe(outer);

    return () => {
      roomRendererRef.current?.dispose();
      roomRendererRef.current = null;
      dimensionRendererRef.current?.dispose();
      dimensionRendererRef.current = null;
      objectRendererRef.current?.dispose();
      objectRendererRef.current = null;
      sectionLineRendererRef.current?.dispose();
      sectionLineRendererRef.current = null;
      hvacRendererRef.current?.dispose();
      hvacRendererRef.current = null;
      resizeObserver.disconnect();
      canvas.off("after:render", syncOverlayViewTransform);
      restoreCanvasRenderScheduler(canvas);
      canvas.dispose();
      fabricRef.current = null;
      setFabricCanvas(null);
    };
  }, [onCanvasReady, setViewportSizeIfChanged]);

  // Recover from transient layout glitches (tab restore/focus/resize) that can
  // leave Fabric canvas dimensions stale after heavy frame drops.
  useEffect(() => {
    const canvas = fabricRef.current;
    const outer = outerRef.current;
    if (!canvas || !outer) return;

    const syncCanvasDimensions = () => {
      const outerWidth = Math.max(1, Math.floor(outer.clientWidth));
      const outerHeight = Math.max(1, Math.floor(outer.clientHeight));
      setViewportSizeIfChanged(outerWidth, outerHeight);

      const targetWidth = Math.max(1, outerWidth - originOffset.x);
      const targetHeight = Math.max(1, outerHeight - originOffset.y);
      if (targetWidth <= 2 || targetHeight <= 2) {
        return;
      }

      const currentWidth = Math.round(canvas.getWidth());
      const currentHeight = Math.round(canvas.getHeight());
      if (
        Math.abs(currentWidth - targetWidth) > 1 ||
        Math.abs(currentHeight - targetHeight) > 1
      ) {
        canvas.setDimensions({ width: targetWidth, height: targetHeight });
        if (snapOverlayRef.current) {
          snapOverlayRef.current.width = targetWidth;
          snapOverlayRef.current.height = targetHeight;
        }
        canvas.requestRenderAll();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) return;
      window.requestAnimationFrame(syncCanvasDimensions);
    };

    syncCanvasDimensions();
    window.addEventListener("resize", syncCanvasDimensions);
    window.addEventListener("focus", syncCanvasDimensions);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("resize", syncCanvasDimensions);
      window.removeEventListener("focus", syncCanvasDimensions);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [fabricCanvas, originOffset.x, originOffset.y, setViewportSizeIfChanged]);

  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.set("backgroundColor", backgroundColor);
    canvas.renderAll();
  }, [backgroundColor]);

  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;

    if (projectionViewOnly) {
      canvas.discardActiveObject();
      hideActiveSelectionChrome(canvas);
      canvas.skipTargetFind = true;
      canvas.requestRenderAll();
      return;
    }

    canvas.skipTargetFind = false;
    canvas.requestRenderAll();
  }, [projectionViewOnly]);

  // ---------------------------------------------------------------------------
  // Renderer Synchronisation
  // ---------------------------------------------------------------------------

  const { scheduleDimensionLayerRefresh } = useRendererSync({
    fabricRef,
    roomRendererRef,
    dimensionRendererRef,
    objectRendererRef,
    sectionLineRendererRef,
    hvacRendererRef,
    wallsRef,
    symbolsRef,
    dimensionRefreshFrameRef,
    autoDimensionSyncFrameRef,
    wheelRafId,
    zoomRef,
    panOffsetRef,
    mousePositionRef,
    placementCursorRef,
    openingResizeHandlesRef,
    openingPointerInteractionRef,
    canvasStateRef,
    marqueeSelectionRef,
    lastMarqueeSelectionRef,
    applyMarqueeFilterRef,
    wallRenderer,
    fabricCanvas,
    tool,
    viewportZoom,
    panOffset,
    walls,
    rooms,
    symbols,
    dimensions,
    dimensionSettings,
    wallSettings,
    wallDrawingState,
    sectionLines,
    sectionLineDrawingState,
    // The units an Auto route preview turns are drawn turned (hvacPlanElements).
    hvacElements: hvacPlanElements,
    selectedIds,
    hoveredElementId,
    wallIdSet,
    objectDefinitions,
    objectDefinitionsById: objectDefinitionsById as Map<
      string,
      ArchitecturalObjectDefinition
    >,
    doorWindowSymbolsSignature,
    isSpacePressed,
    canvasState,
    isHandleDragging,
    activeRoomDragId,
    persistentRoomControlId,
    openingInteractionActive,
    projectionViewOnly,
    pendingPlacementDefinition,
    pendingPlacementEquipmentDefinition,
    placementRotationDeg,
    setPlacementRotationDeg,
    setPlacementValid,
    setOpeningInteractionActive,
    setActiveRoomDragId,
    setPersistentRoomControlId,
    restackInteractiveOverlays,
    cancelDimensionPlacement,
    syncAutoDimensions,
    updateWall,
    updateSymbol,
    clearOpeningResizeHandles,
    buildHostedOpeningSymbolProperties,
    fitOpeningToWall,
    resolveOpeningSillHeightMm,
    computePlacement,
    buildOpeningPreviewProperties,
    computeHvacPlacement,
    offsetTool,
    trimTool,
    extendTool,
    konvaPipeEditorEnabled: konvaPipeOverlayActive,
  });

  // ---------------------------------------------------------------------------
  // Mouse Event Handlers
  // ---------------------------------------------------------------------------

  const { handleMouseDown, handleMouseMove, handleMouseUp, handleWheel } =
    useCanvasMouseHandlers({
      fabricRef,
      canvasStateRef,
      zoomRef,
      panOffsetRef,
      mousePositionRef,
      placementCursorRef,
      middlePanRef,
      marqueeSelectionRef,
      lastMarqueeSelectionRef,
      applyMarqueeFilterRef,
      isDraggingObjectRef,
      isWallHandleDraggingRef,
      openingPointerInteractionRef,
      wheelPendingZoom,
      wheelPendingPan,
      wheelRafId,
      roomRendererRef,
      dimensionRendererRef,
      objectRendererRef,
      hvacRendererRef,
      tool,
      resolvedSnapToGrid,
      effectiveSnapGridSize,
      isSpacePressed,
      pendingPlacementDefinition,
      pendingPlacementEquipmentDefinition,
      projectionViewOnly,
      isWallDrawing,
      isRoomDrawing,
      roomStartCorner,
      viewportZoom,
      safePaperPerRealRatio,
      walls,
      wallSettings,
      sectionLineDrawingState,
      queueMousePositionUpdate,
      closeWallContextMenu,
      closeDimensionContextMenu,
      closeSectionLineContextMenu,
      closeObjectContextMenu,
      placePendingObject,
      placePendingHvacElement,
      handleWallMouseDown,
      handleWallMouseMove,
      handleRoomMouseDown,
      handleRoomMouseMove,
      handleDimensionPlacementMouseDown,
      handleDimensionPlacementMouseMove,
      handleDimensionSelectMouseMove,
      isDimensionSelectDragActive,
      handleDimensionSelectMouseUp,
      handleDuctMouseDown,
      handleDuctMouseMove,
      handleRefrigerantPipeMouseDown: activePipeWorkplane ? () => undefined : handleRefrigerantPipeMouseDown,
      handleRefrigerantPipeMouseMove: activePipeWorkplane ? () => undefined : handleRefrigerantPipeMouseMove,
      handleSelectMouseMove,
      handleSelectMouseUp,
      findOpeningAtPoint,
      updateOpeningPointerInteraction,
      finishOpeningPointerInteraction,
      computePlacement,
      computeHvacPlacement,
      buildOpeningPreviewProperties,
      scheduleDimensionLayerRefresh,
      setViewTransform,
      setInteractionViewTransform,
      panViewportByPixels: handlePanViewportByPixels,
      setCanvasState,
      setPlacementValid,
      setHoveredElement,
      setMarqueeSelectionMode,
      addSketch,
      getSelectionRect,
      getTargetMeta,
      resolveObjectIdFromTarget,
      resolveHvacIdFromTarget,
      resolveRoomIdFromTarget,
      resolveSectionLineIdFromTarget,
      startSectionLineDrawing,
      updateSectionLinePreview,
      commitSectionLine,
      wallRenderer,
      offsetTool,
      trimTool,
      extendTool,
    });

  // ---------------------------------------------------------------------------
  // Event Binding
  // ---------------------------------------------------------------------------

  useCanvasEventBinding({
    // Refs
    fabricRef,
    outerRef,
    wheelRafId,
    marqueeSelectionRef,
    lastMarqueeSelectionRef,
    applyMarqueeFilterRef,
    openingPointerInteractionRef,
    suppressFabricSelectionSyncRef,
    isWallHandleDraggingRef,
    isDraggingObjectRef,
    placementCursorRef,
    objectRendererRef,
    hvacRendererRef,
    roomRendererRef,
    // State values
    tool,
    isSpacePressed,
    beginHvacMove,
    selectedIds,
    symbols,
    hvacElements,
    walls,
    objectDefinitionsById: objectDefinitionsById as Map<
      string,
      ArchitecturalObjectDefinition
    >,
    resolvedSnapToGrid,
    effectiveSnapGridSize,
    nudgeStepMm: snapStepMm,
    interactionViewMode,
    projectionViewOnly,
    pendingPlacementDefinition,
    pendingPlacementEquipmentDefinition,
    sectionLineDrawingState,
    wallById,
    roomById,
    wallIdSet,
    perimeterWallIdsForRooms,
    roomBoundaryDistance,
    projectPointToSegment,
    selectWallSegmentAtPoint,
    resolveRoomPerimeterWallSegments,
    // Canvas mouse handlers
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleWheel,
    // Middle-pan handlers
    stopMiddlePan,
    handleMiddleMouseDown,
    handleMiddleMouseMove,
    handleMiddleMouseUp,
    preventMiddleAuxClick,
    // Select-mode handlers
    handleSelectDoubleClick: handleSelectDoubleClick,
    updateSelectionFromTarget,
    updateSelectionFromTargets,
    handleSelectMouseDown: (
      target: fabric.Object | null | undefined,
      wallPointMm: Point2D,
      _addToSelection: boolean,
    ) => {
      // Adapter: the original event binding calls handleSelectMouseDown from useSelectMode
      // which has a different signature than our mouse handlers version
      handleSelectMouseDown(target as fabric.Object | null, wallPointMm);
    },
    handleSelectObjectMoving: handleSelectObjectMoving,
    finalizeHandleDrag,
    handleSelectMouseMove,
    // Target resolvers
    resolveWallIdFromTarget: resolveWallIdFromTarget as (
      target: fabric.Object | null | undefined,
    ) => string | null,
    resolveDimensionIdFromTarget: resolveDimensionIdFromTarget as (
      target: fabric.Object | null | undefined,
    ) => string | null,
    resolveSectionLineIdFromTarget,
    resolveRoomIdFromTarget,
    resolveObjectIdFromTarget,
    resolveHvacIdFromTarget,
    resolveOpeningIdFromTarget,
    resolveOpeningResizeHandleFromTarget,
    findOpeningAtPoint,
    filterMarqueeSelectionTargets,
    getTargetMeta,
    // Wall tool handlers
    handleWallDoubleClick,
    handleWallToolKeyDown,
    handleWallToolKeyUp,
    handleDuctDoubleClick,
    handleDuctKeyDown,
    handleDuctKeyUp,
    handleRefrigerantPipeDoubleClick: activePipeWorkplane ? () => undefined : handleRefrigerantPipeDoubleClick,
    handleRefrigerantPipeKeyDown,
    handleRefrigerantPipeKeyUp,
    // Dimension tool handlers
    handleDimensionDoubleClick,
    handleDimensionKeyDown,
    handleDimensionSelectMouseDown,
    // Tool hooks
    offsetTool,
    trimTool,
    extendTool,
    // Opening placement
    computePlacement,
    syncOpeningForSymbol,
    buildHostedOpeningSymbolProperties,
    computeHvacPlacement,
    resolveOpeningWidthMm,
    resolveOpeningHeightMm,
    resolveOpeningSillHeightMm,
    hasFurnitureCollision,
    // Opening interaction
    beginOpeningPointerInteraction,
    finishOpeningPointerInteraction,
    // Context menus
    closeWallContextMenu,
    closeDimensionContextMenu,
    closeSectionLineContextMenu,
    closeObjectContextMenu,
    // Store actions
    setSelectedIds,
    setHoveredElement,
    setTool,
    setProcessingStatus,
    saveToHistory,
    updateSymbol,
    updateHvacElement,
    placePendingObject,
    placePendingHvacElement,
    onCancelObjectPlacement,
    onCancelEquipmentPlacement,
    // Local state setters
    setOpeningInteractionActive,
    setMarqueeSelectionMode,
    setPersistentRoomControlId,
    setPlacementRotationDeg,
    setWallContextMenu,
    setDimensionContextMenu,
    setSectionLineContextMenu,
    setObjectContextMenu,
    // Section-line actions
    cancelSectionLineDrawing,
    commitSectionLine,
    setSectionLineDirection,
    // Nudge
    nudgeSelectedObjects: nudgeSelectedEntities,
    // Wall renderer
    wallRenderer,
  });

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className={`flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden ${className}`}>
      {/* Routing owns layout space, so neither its service controls nor its
          expanded settings cover the drawing or inherit the plan's 3D tilt. */}
      <div ref={setRoutingToolbarHost} data-testid="drawing-routing-dock"
        className="relative z-[35] max-h-[45%] shrink-0 overflow-y-auto overscroll-contain empty:hidden" />
    <div
      ref={outerRef}
      data-testid="drawing-viewport"
      className="relative min-h-0 w-full flex-1 overflow-hidden"
    >
      <div
        ref={(el) => {
          hostRef.current = el;
          setInteractionEl(el);
        }}
        className="absolute"
        style={{
          top: originOffset.y,
          left: originOffset.x,
          width: hostWidth,
          height: hostHeight,
          overflow: "hidden",
        }}
      >
          {/* The plan's grid when the 3D layer cannot draw its shader grid (no WebGL): the same steps, under the sheet. */}
          {!hybridWebglAvailable ? (
            <BoardGrid width={hostWidth} height={hostHeight} viewportZoom={viewportZoom} panOffset={panOffset}
              show={resolvedShowGrid} testId="board-grid-fallback" />
          ) : null}
          <div
            ref={planSheetRef}
            className="absolute inset-0"
            style={projectionPlaneStyle}
          >
          {/* Single grid: the 3D shader ground grid (in HybridProjectionLayer,
              below this plane) is the only grid — it rotates with the plane. */}
          <canvas ref={canvasRef} className="relative z-[2] block" />
          <PipeKonvaInteractionLayer
            enabled={konvaPipeOverlayActive && !projectionViewOnly}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            hvacElements={hvacElements}
            selectedIds={selectedIds}
            wallSettings={wallSettings}
            updateHvacElement={updateHvacElement}
            saveToHistory={saveToHistory}
            setProcessingStatus={setProcessingStatus}
            setSelectedIds={setSelectedIds}
          />
          <BuildingOverlay
            ref={buildingOverlayRef}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            walls={walls}
            rooms={rooms}
            parts={buildingParts}
            hvacElements={hvacElements}
            selectedIds={selectedIds}
            showRoof={planLayers.roof}
            showCeiling={planLayers.ceiling}
            showVoidMap={showVoidMap}
            showTags={planLayers.tags}
            interactive={tool === "select" && !projectionViewOnly && !isSpacePressed}
            canDraw={!projectionViewOnly}
            onSelect={setSelectedIds}
          />
          <DuctOverlay
            ref={ductOverlayRef}
            enabled={planLayers.ducts || tool === "duct"}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            hvacElements={hvacPlanElements}
            selectedIds={selectedIds}
            settings={ductSettingsShown}
            walls={walls}
            rooms={rooms}
            showPorts={tool === "duct" && !projectionViewOnly}
            moveEnabled={tool === "select" && !projectionViewOnly && !isSpacePressed}
            onBeginMove={beginHvacMove}
            onEditCommit={commitDuctRunEdit}
            fadedRunIds={turnRedesignRunIds}
          />
          {/* Air-system pick mode: its chip above every canvas overlay. */}
          <div className="pointer-events-none absolute left-0 top-0 z-[30]" style={{ width: hostWidth, height: hostHeight }}>
            <AirSystemPickChip />
          </div>
          <CondensateOverlay
            ref={condensateOverlayRef}
            enabled={planLayers.drains || drainDrawing}
            hideLabels={!planLayers.tags}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            hvacElements={hvacPlanElements}
            selectedIds={selectedIds}
            settings={condensateSettings}
            interactive={!projectionViewOnly && tool === "select"}
            onEditPreviewChange={handleCondensateEditPreview}
          />
          <PipeStudioOverlay
            ref={pipeStudioOverlayRef}
            ruleProfile={vrfRuleProfile}
            enabled
            interactive={!projectionViewOnly && !pipeEditPreview && !refrigerantPreview
              && (tool === "select" || !activePipeWorkplane)}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            selectionHitTesting={tool === "select"}
            // Corner handles on a selected pipe. Dragging one re-solves the
            // route adaptively — the bends either side re-angle or roll and the
            // adjoining straights resize — so a generated route can be reshaped
            // at its fittings, not only slid segment by segment.
            showRouteHandles
            showEndpointHandles={false}
            showInsertHandles={false}
            directSegmentEditing
            showRoutingToolbar={tool !== "refrigerant-pipe" && !hvacElements.some(element => selectedIds.includes(element.id) && isRefrigerantPipeElementType(element.type))}
            routingToolbarHost={routingToolbarHost}
            pipeToolActive={tool === "refrigerant-pipe"}
            pipeLineMode={refrigerantPipeLineMode}
            hvacElements={pipeLayerElements}
            selectedIds={selectedIds}
            setSelectedIds={setSelectedIds}
            commitHvacElementCommand={commitHvacElementCommand}
            onBeginExtendRoute={handleBeginExtendRoute}
          />
          {/* A unit's, terminal's or gully's ports: "+" starts a run there in one click, "✓" selects what is connected. */}
          <SmartPortOverlay
            enabled={tool === "select" && planChromeShown && !projectionViewOnly && !isSpacePressed && !drawingToolActive && !drainDrawing && !autoRoutePreviewOpen}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            hvacElements={hvacPlanElements}
            selectedIds={selectedIds}
            hoveredElementId={hoveredElementId}
            condensateSettings={condensateSettings}
            unitSystem={ductSettings.unitSystem ?? "si"}
            onLaunchPort={(launch) => { useHvacDrawSessionStore.getState().handlers?.launchSmartPort(launch); }}
            onSelectConnected={setSelectedIds}
          />
          <VrfValidationOverlay
            enabled={planChromeShown}
            showMarkers={!drawingToolActive && !drainDrawing}
            showSummary={false}
            paused={autoRoutePreviewOpen}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            hvacElements={hvacElements}
            report={designCheckReport}
            onSelectElement={selectFromDesignCheck}
            onApplyFix={handleApplyVrfValidationFix}
            onBeginMove={tool === "select" && !isSpacePressed ? beginHvacMove : undefined}
            hiddenIds={movingIds ?? undefined}
          />
          {/* The plan's colour key (and, in an Auto route preview, what its look means). */}
          {planChromeShown ? <PlanLegend hvacElements={hvacElements} /> : null}
          {/* The moment an Auto route is applied: what it did, Undo, Review checks. */}
          <AutoRouteAppliedToast />
          {/* A run's progress (and Auto route's messages) floating on the plan, so the toolbar keeps to one row. */}
          <AutoRouteStatusPill />
          <DuctLegDimension enabled={planChromeShown && tool === "select"} hidden={Boolean(movingIds)}
            width={hostWidth} height={hostHeight} viewportZoom={viewportZoom} panOffset={panOffset} hvacElements={hvacElements} />
          <DuctResizeGrips enabled={planChromeShown && tool === "select" && !isSpacePressed}
            width={hostWidth} height={hostHeight} viewportZoom={viewportZoom} panOffset={panOffset} hvacElements={hvacElements}
            settings={ductSettings} onBeginResize={beginDuctResize} onStep={stepDuctResize} />
          <HvacRotateGrip enabled={planChromeShown && tool === "select" && !isSpacePressed} hidden={Boolean(movingIds)}
            width={hostWidth} height={hostHeight} viewportZoom={viewportZoom} panOffset={panOffset}
            hvacElements={hvacElements} selectedIds={selectedIds} onBeginRotate={beginHvacRotate} />
          <HvacHeightGrip enabled={planChromeShown && tool === "select" && !isSpacePressed} hidden={Boolean(movingIds)}
            width={hostWidth} height={hostHeight} viewportZoom={viewportZoom} panOffset={panOffset}
            hvacElements={hvacElements} selectedIds={selectedIds} onBeginMove={beginHvacMove} />
          <HvacMoveHud ref={moveHudRef} />
          <PipeClashOverlay
            enabled={planChromeShown && planLayers.refrigerant}
            width={hostWidth}
            height={hostHeight}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            hvacElements={hvacElements}
            selectedIds={selectedIds}
            updateHvacElement={updateHvacElement}
            setProcessingStatus={setProcessingStatus}
          />
          {!projectionViewOnly &&
            tool === "refrigerant-pipe" &&
            refrigerantBranchKitProposal && (
              <PipeBranchKitProposalCard
                viewportWidth={hostWidth}
                viewportHeight={hostHeight}
                screenX={
                  -panOffset.x * viewportZoom +
                  viewportZoom * refrigerantBranchKitProposal.teePoint.x * MM_TO_PX
                }
                screenY={
                  -panOffset.y * viewportZoom +
                  viewportZoom * refrigerantBranchKitProposal.teePoint.y * MM_TO_PX
                }
                connectionLabel={refrigerantBranchKitProposal.connectionLabel}
                validity={refrigerantBranchKitProposal.validity}
                violations={refrigerantBranchKitProposal.violations}
                orientationLocked={refrigerantBranchKitProposal.orientationLocked}
                notes={refrigerantBranchKitProposal.notes}
                levelSummary={refrigerantBranchKitProposal.levelSummary}
                onAccept={acceptRefrigerantBranchKit}
                onFlip={flipRefrigerantBranchKit}
                onDismiss={dismissRefrigerantBranchKit}
              />
            )}
          <canvas
            ref={snapOverlayRef}
            className="absolute left-0 top-0 z-[10] block"
            style={{ pointerEvents: "none" }}
          />
          <BoardCursorHud
            cursorScenePx={displayMousePosition}
            anchorMm={
              tool === "wall" || tool === "partition-wall"
                ? wallDrawingState.isDrawing
                  ? wallDrawingState.startPoint
                  : null
                : tool === "room"
                  ? isRoomDrawing
                    ? roomStartCorner
                    : null
                  : tool === "refrigerant-pipe"
                    ? draftPipeAnchorMm
                    : null
            }
            formatLength={boardFormatLength}
            viewportZoom={viewportZoom}
            panOffset={panOffset}
            viewportWidth={hostWidth}
            viewportHeight={hostHeight}
            visible={!projectionViewOnly && drawingToolActive}
            snapped={cursorSnapActive}
          />
        </div>
        <VrfValidationOverlay
          enabled={tool === "select"}
          showMarkers={false}
          paused={autoRoutePreviewOpen}
          width={hostWidth}
          height={hostHeight}
          viewportZoom={viewportZoom}
          panOffset={panOffset}
          hvacElements={hvacElements}
          report={designCheckReport}
          onSelectElement={selectFromDesignCheck}
          onApplyFix={handleApplyVrfValidationFix}
        />
        <HybridProjectionLayer
          width={hostWidth}
          height={hostHeight}
          showGrid={resolvedShowGrid}
          pageWidthMm={pageWidthMm}
          pageHeightMm={pageHeightMm}
          viewportZoom={viewportZoom}
          panOffset={panOffset}
          view={hybridView}
          interactionElement={interactionEl}
          planSheetRef={planSheetRef}
          onControllerReady={handleHybridControllerReady}
          applyDerivedView={applyDerivedHybridView}
          onPolarChange={handleHybridPolarChange}
          interactionViewMode={interactionViewMode}
          onCameraViewChange={handleCameraViewChange}
          onViewRotatedChange={setIsViewRotated}
          onPlanChromeShownChange={setPlanChromeOnSheet}
          planRulersRef={planRulersRef}
          onDebug={developerDiagnosticsEnabled ? setTiltDebug : undefined}
          getViewportMatrix={() => fabricRef.current?.viewportTransform ?? null}
          walls={walls}
          wallColorMode={wallSettings.wallColorMode}
          rooms={rooms}
          symbols={symbols}
          objectDefinitions={objectDefinitions}
          hvacElements={hvac3DElements}
          building={hybridBuildingShown}
          pipeEditPreviewElements={hybridEditPreviewElements}
          fadedRunIds={turnRedesignRunIds}
          activePipeWorkplane={activePipeWorkplane}
          onWebglUnavailable={handleHybridWebglUnavailable}
          onWebglAvailable={handleHybridWebglAvailable}
          selectedIds={selectedIds}
          hoveredElementId={hoveredElementId}
          viewStyle={viewStyle}
          onHoverWall={setHoveredElement}
          onSelectWall={setSelectedIds}
          onSplitWall={handleSplitWallAtMidpoint}
          onMoveWallNode={wallGraphMoveNode}
          onMoveWallEdges={wallGraphMoveEdges}
          onBeginHvacMove={tool === "select" ? beginHvacMove : undefined}
          onCommitPipeRouteEdit={handleCommitHybridPipeRouteEdit}
          showPipeEditHandles={false}
          pipeToolActive={tool === "refrigerant-pipe"}
          onPipePointerDown={handleRefrigerantPipeMouseDown}
          onPipePointerMove={handleRefrigerantPipeMouseMove}
          onPipePointerCancel={_cancelRefrigerantPipeDrawing}
          pipeInteractionRef={hybridPipeInteractionRef}
        />
        <TurnRedesignBadge />
        <HvacMoveGizmo3D enabled={projectionViewOnly && tool === "select"} hidden={Boolean(movingIds)} controllerRef={hybridControllerRef}
          width={hostWidth} height={hostHeight} hvacElements={hvacElements} selectedIds={selectedIds}
          viewMode={interactionViewMode} onBeginMove={beginHvacMove} onBeginRotate={beginHvacRotate} />
        <DuctResizeGrips3D enabled={projectionViewOnly && tool === "select"} controllerRef={hybridControllerRef}
          width={hostWidth} height={hostHeight} hvacElements={hvacElements} settings={ductSettings}
          viewMode={interactionViewMode} onBeginResize={beginDuctResize} onStep={stepDuctResize} />
        <CondensateEditGizmo3D enabled={projectionViewOnly && tool === "select"} controllerRef={hybridControllerRef}
          width={hostWidth} height={hostHeight} hvacElements={hvacElements} selectedIds={selectedIds}
          settings={condensateSettings} onPreviewChange={handleCondensateEditPreview} />
        <SegmentCardLayer enabled={tool === "select"} hvacElements={hvacElements} providers={segmentProviders}
          selectedIds={selectedIds} resolveAnchor={resolveSegmentAnchor} dragging={Boolean(movingIds)} />
        <DuctGapChip enabled={tool === "select" && !movingIds && !drainDrawing} toClient={gapToClient} hostRef={hostRef} onDraw={drawGap} />
        <PipeEditingTools elements={hvacElements} selectedIds={selectedIds} enabled={tool === "select"}
          showInteriorNodeHandles={projectionViewOnly} cardView={projectionViewOnly ? "3d" : "2d"}
          drawing={tool === "refrigerant-pipe"} unit={displayUnit} controllerRef={hybridControllerRef}
          drawingStarted={pipeDrawingStarted} drawingService={pipeDraftLineMode}
          drawingElevationMm={pipeDraftElevationMm} onSetDrawingElevation={setPipeDrawingElevation}
          onPlaceBranchKit={() => pipeStudioOverlayRef.current?.beginPlaceKit()}
          width={hostWidth} height={hostHeight} onPreviewChange={setPipeEditPreview} onWorkplaneChange={setActivePipeWorkplane}
          onUndoDrawingStep={undoPipeDrawingStep} onAppendDrawingLength={appendPipeSegmentLength}
          onFinishDrawing={handleRefrigerantPipeDoubleClick} onCancelDrawing={_cancelRefrigerantPipeDrawing} />
        {singleSelectedWall && tool === "select" && !isHandleDragging && <WallDimensionChip
          key={singleSelectedWall.id}
          wall={singleSelectedWall}
          canvas={fabricCanvas}
          projected={projectionViewOnly}
          controllerRef={hybridControllerRef}
          viewportWidth={hostWidth}
          viewportHeight={hostHeight}
          onCommitLength={wallGraphSetLength}
        />}
      </div>

      {wallContextMenu && (
        <div
          className="absolute z-[30] min-w-[200px] rounded-xl border border-slate-200/90 bg-white/96 p-1 shadow-[0_16px_36px_-8px_rgba(15,23,42,0.2)] backdrop-blur-md"
          style={{ left: wallContextMenu.x, top: wallContextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={handleEditWallProperties}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Edit Properties
          </button>
          <button
            type="button"
            onClick={handleConvertWallToDoorOpening}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Convert to Door Opening
          </button>
          <button
            type="button"
            title="Mirror the wall body to the other side of its centerline (justification left↔right)"
            onClick={() => {
              // FLIP (reference practice): the centerline nodes never move —
              // only the body side changes, and joins re-solve on that side.
              wallGraphFlip([wallContextMenu.wallId]);
              closeWallContextMenu();
            }}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Flip Side
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={handleDeleteWallFromContext}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50"
          >
            Delete
          </button>
        </div>
      )}

      {dimensionContextMenu && (
        <div
          className="absolute z-[30] min-w-[200px] rounded-xl border border-slate-200/90 bg-white/96 p-1 shadow-[0_16px_36px_-8px_rgba(15,23,42,0.2)] backdrop-blur-md"
          style={{ left: dimensionContextMenu.x, top: dimensionContextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={handleEditDimensionProperties}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Properties
          </button>
          <button
            type="button"
            onClick={handleToggleDimensionVisibility}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Toggle Display
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={handleDeleteDimensionFromContext}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50"
          >
            Delete
          </button>
        </div>
      )}

      {sectionLineContextMenu && (
        <div
          className="absolute z-[30] min-w-[216px] rounded-xl border border-slate-200/90 bg-white/96 p-1 shadow-[0_16px_36px_-8px_rgba(15,23,42,0.2)] backdrop-blur-md"
          style={{
            left: sectionLineContextMenu.x,
            top: sectionLineContextMenu.y,
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={handleGenerateElevationFromSection}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Generate Elevation
          </button>
          <button
            type="button"
            onClick={handleFlipSectionLineDirection}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Flip View Direction
          </button>
          <button
            type="button"
            onClick={handleToggleSectionLineLock}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Toggle Lock
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={handleDeleteSectionLineFromContext}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50"
          >
            Delete
          </button>
        </div>
      )}

      {objectContextMenu && (
        <div
          className="absolute z-[30] min-w-[200px] rounded-xl border border-slate-200/90 bg-white/96 p-1 shadow-[0_16px_36px_-8px_rgba(15,23,42,0.2)] backdrop-blur-md"
          style={{ left: objectContextMenu.x, top: objectContextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={handleEditObjectProperties}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            Edit Properties
          </button>
          {isContextDoorObject && (
            <button
              type="button"
              onClick={handleFlipDoorSwing}
              className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              Flip Swing
            </button>
          )}
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={handleDeleteObjectFromContext}
            className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50"
          >
            Delete
          </button>
        </div>
      )}

      {(pendingPlacementDefinition || pendingPlacementEquipmentDefinition) &&
        !placementValid && (
          <div className="absolute left-10 top-9 z-[25] rounded-xl border border-rose-200/90 bg-rose-50/95 px-3 py-1.5 text-xs font-medium text-rose-800 shadow-[0_8px_24px_-6px_rgba(225,29,72,0.18)] backdrop-blur-md">
            {pendingPlacementEquipmentDefinition
              ? pendingPlacementEquipmentDefinition.placementMode === "outdoor"
                ? "Placement blocked: outdoor equipment must stay outside enclosed rooms."
                : pendingPlacementEquipmentDefinition.placementMode === "wall"
                  ? "Placement blocked: equipment must align to a valid room wall."
                  : "Placement blocked: equipment must be placed inside a valid room."
              : pendingPlacementDefinition &&
                  (pendingPlacementDefinition.category === "doors" ||
                    pendingPlacementDefinition.category === "windows")
                ? "Placement blocked: opening does not fit or overlaps an existing opening."
                : "Placement blocked: furniture overlap detected."}
          </div>
        )}

      <div
        ref={planRulersRef}
        style={{
          // Rulers are axis-aligned world X/Y strips: the render pump fades them
          // with the plan sheet through the tilt and hides them while the plan is
          // azimuth-rotated (they'd read wrong). Without WebGL there is no tilt.
          pointerEvents: projectionViewOnly ? "none" : undefined,
        }}
      >
        <BoardRulers
          width={viewportSize.width}
          height={viewportSize.height}
          viewportZoom={viewportZoom}
          panOffset={panOffset}
          offset={originOffset}
          unit={boardUnit}
          onCycleUnit={() => setBoardUnit((prev) => cycleBoardUnit(prev))}
          cursorScreen={null}
          topSize={rulerSize}
          leftSize={leftRulerWidth}
          show={resolvedShowRulers}
        />
      </div>

      {/* Drawing a slab, roof or ceiling zone (plan or 3D): how, and what next. */}
      <BuildingDrawBar threeD={projectionViewOnly} />

      {/* SketchUp-style explicit view toggle: camera-only SmoothDamp tween via
          camera-controls — the model never moves. RMB tilt remains available. */}
      <div
        className="absolute right-3 top-8 z-[30] flex max-w-[calc(100%-2.5rem)] items-center overflow-x-auto whitespace-nowrap rounded-xl border border-slate-200/90 bg-white/94 p-0.5 text-[11px] font-semibold text-slate-600 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.14),0_2px_6px_-2px_rgba(15,23,42,0.06)] backdrop-blur-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        aria-label="Drawing view controls"
      >
        <div className="flex items-center gap-0.5 rounded-lg bg-slate-100/80 p-0.5">
          {([
            ["plan", "Plan"],
            ["front", "Front"],
            ["side", "Side"],
            ["iso", "Iso"],
          ] as const).map(([cameraView, label]) => {
            const active =
              interactionViewMode === CAMERA_TO_INTERACTION_VIEW[cameraView];
            const unavailable = !hybridWebglAvailable && cameraView !== "plan";
            return (
              <button
                key={cameraView}
                type="button"
                title={unavailable ? `${label} view needs WebGL, which is off in this browser` : `${label} manipulation view`}
                aria-pressed={active}
                disabled={unavailable}
                onClick={() => setCameraView(cameraView)}
                className={`shrink-0 rounded-md px-2.5 py-1 transition-all ${
                  active ? "bg-slate-900 text-white shadow-sm" : unavailable ? "cursor-not-allowed text-slate-300" : "text-slate-600 hover:bg-white/80 hover:text-slate-900"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          title={hybridWebglAvailable ? "Fit all visible drawing content" : "Fit needs WebGL, which is off in this browser"}
          disabled={!hybridWebglAvailable}
          onClick={fitCameraContent}
          className={`ml-0.5 shrink-0 rounded-lg px-2.5 py-1 transition-colors ${
            hybridWebglAvailable ? "hover:bg-slate-100 hover:text-slate-900" : "cursor-not-allowed text-slate-300"
          }`}
        >
          Fit
        </button>
        <button
          type="button"
          title={hybridWebglAvailable ? "View style: Solid → X-ray → Wire (X)" : "View styles need WebGL, which is off in this browser"}
          disabled={!hybridWebglAvailable}
          onClick={cycleViewStyle}
          className={`shrink-0 rounded-lg px-2.5 py-1 capitalize transition-colors ${
            !hybridWebglAvailable ? "cursor-not-allowed text-slate-300"
              : viewStyle !== "solid" ? "bg-teal-700 text-white shadow-sm" : "hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          {viewStyle}
        </button>
        <RoofLookButton viewStyle={viewStyle} />
        <DuctInsulationButton />
        <button
            type="button"
            data-plan-layers-button
            aria-expanded={layersOpen}
            aria-haspopup="menu"
            title="Show or hide the services (plan and 3D)"
            onClick={() => { useDesignCheckUiStore.getState().setPanelOpen(false); setLayersOpen((open) => !open); }}
            className={`relative ml-0.5 shrink-0 rounded-lg border-l border-slate-200/80 px-2.5 py-1 transition-colors ${layersOpen ? "bg-teal-50 text-teal-800" : "hover:bg-slate-100 hover:text-slate-900"}`}
          >
            Layers
            {!allLayersOn(planLayers) ? <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-teal-600" aria-label="Some layers are hidden" /> : null}
          </button>
      </div>
      {layersOpen ? <PlanLayersMenu onClose={() => setLayersOpen(false)} /> : null}
      {/* What the Ducts button did (plan and 3D): how much rubber, what had no room for it, Undo. */}
      <DuctInsulationToast />

      {developerDiagnosticsEnabled && tiltDebug && (
        <div
          className="pointer-events-none absolute right-2 bottom-2 z-[40] rounded bg-black/75 px-2 py-1 font-mono text-[11px] leading-tight text-lime-300"
          style={{ whiteSpace: "pre" }}
        >
          {`tilt debug
zoom(store)   ${zoom.toFixed(4)}
viewportZoom  ${viewportZoom.toFixed(5)}
paperPerReal  ${safePaperPerRealRatio.toFixed(5)}
pxPerMm(pump) ${tiltDebug.pxPerMm.toFixed(5)}
camera.zoom   ${tiltDebug.camZoom.toFixed(5)}
polar°        ${tiltDebug.polarDeg.toFixed(1)}
center mm     ${tiltDebug.cx.toFixed(0)}, ${tiltDebug.cy.toFixed(0)}`}
        </div>
      )}
    </div>
    </div>
  );
}

export default DrawingCanvas;
