"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import * as THREE from "three";

import {
  colorFromExposure,
  heatColorFromUValue,
  PROFESSIONAL_WALL_EDGES,
  resolveWallVisualStyle,
  type WallVisualStyle,
} from "../../../attributes";
import { newPart } from "../../../building/buildingCommands";
import { applyHandleDrag, buildingHandles, changesPart, snapLevels, type BuildingHandle, type DragResult as BuildingDragResult } from "../../../building/buildingDrag";
import { drainControlSide } from "../../../building/buildingHvac";
import { envelopeAt, resolveBuilding } from "../../../building/buildingModel";
import { normalizeBuildingPart } from "../../../building/buildingNormalize";
import { roomPolygon } from "../../../building/buildingOutline";
import { buildingSnapPoints, rectangleCorners, snapCorner } from "../../../building/buildingSnap";
import { pointInPolygon } from "../../../building/polygon2d";
import { planeZ, roofGeometry } from "../../../building/roofGeometry";
import type { ArchitecturalObjectDefinition } from "../../../data";
import { useSmartDrawingStore } from "../../../store";
import type {
  BuildingPart,
  HvacElement,
  Point2D,
  Room,
  SymbolInstance2D,
  Wall,
  WallColorMode,
} from "../../../types";
import {
  beginDrag,
  createWorkplane,
  updateDrag,
  type FrozenDragContext,
  type TransformConstraint,
} from "../../../vrf/interaction/interaction-coordinate-service";
import {
  SnapManager,
  type SnapCandidate,
  type SnapType,
} from "../../../vrf/interaction/snap-manager";
import { resolveViewManipulationPolicy, type InteractionViewMode } from "../../../vrf/interaction/view-manipulation-policy";
import { solveWallList } from "../../../wallcore/solvedWalls";
import { computeBoardGridSteps } from "../board/boardGridMath";
import { buildingDrawLevel, finishBuildingDraw, finishBuildingDrawShape } from "../building/buildingDrawActions";
import { useBuildingDrawStore } from "../building/buildingDrawStore";
import { ceilingDrag, subscribeCeilingDrag } from "../building/ceilingDragBus";
import { applyBuildingLook, buildBuildingCeilings, buildBuildingCover, type RoofLook } from "../building3d/buildingMeshes";
import { useDuctNetworkFocusStore, type DuctNetworkFocus } from "../hvac/duct/ductNetworkFocusStore";
import { domainOf, focusId, useDuctSegmentUiStore, type DuctSegmentFocus } from "../hvac/duct/ductSegmentUiStore";
import type { DuctDesignSettings } from "../hvac/duct/ductSettings";
import { useDuctBuilding } from "../hvac/duct/useDuctBuilding";
import type { HvacMoveBegin } from "../hvac/move/hvacMoveSession";
import { constrainPipeDraftDelta, resolvePipeDraftAngleMode } from "../hvac/pipeDraftingPolicy";
import { editablePipeNodes, pipeEditControlIndices } from "../hvac/pipeEditModel";
import {
  createDrawingPlane,
  createPointerRay,
  getPointerNDC,
  intersectPointerRayWithAxis,
  pointSatisfiesPipeAxisConstraint,
  pointSatisfiesPipeDrawingPlane,
  projectPointerToDrawingPlane,
  resolveActiveDrawingPlane,
  worldPointScreenDistance,
  type DrawingSurfaceHit,
  type PipeAxisConstraint,
  type PipeDrawingPlane,
  type PipeSnapCandidate,
} from "../hvac/pipePointerProjection";
import { createPipeRenderStateCache } from "../hvac/pipeRenderStateCache";
import {
  readPipeRouteNodes3d,
  withCanonicalPipeRoute,
  type PipePlacementPoint,
  type PipeRouteNode3D,
} from "../hvac/pipeRoute3d";
import {
  getRefrigerantPipeBundleSnapTargets,
  isRefrigerantPipeElementType,
  resolveRefrigerantPipePairSpec,
  resolveRefrigerantPipeSpec,
  type RefrigerantPipeBundleConnection,
} from "../hvac/refrigerantPipePairModel";
import {
  getVisibleRefrigerantPipeStraightSegmentTargets,
} from "../hvac/refrigerantPipeRenderState";
import { pickWithModifier } from "../hvac/segments/piecePicking";
import { buildSmartDraftingFeedback } from "../hvac/smartDraftingFeedback";
import { buildHvacElementMesh } from "../hvac/three3d";
import {
  getUniqueHvacModelUrls,
  preloadGlb,
} from "../hvac/three3d/glbModelCache";
import { buildPipeStandGroup } from "../hvac/three3d/pipeStandMeshes";
import { createWallOpenings3D } from "../isometric/Opening3DRenderer";
import { buildOpeningRenderOptions } from "../isometric/openingRenderOptions";
import {
  MODEL_SPACE_DEV_ASSERTIONS,
  applyModelToWorldBasis,
  assertCanonicalModelRoot,
  assertModelToWorldBasis,
  modelPointToWorld,
  worldPointToModel,
} from "../modelSpace";
import { MM_TO_PX } from "../scale";
import { disposeObject3DResources } from "../threeResourceLifecycle";
import { getWallSurfaceTexture } from "../wall/wallSurfaceTexture";
import { createWallOutline } from "../wall/wallThreeVisual";
import { buildWallChunkGeometry } from "../wallview/wallMeshBuilder";

import { HandleLayer3D, type HandleDef3D } from "./handleLayer3D";
import {
  ductRunMeshes, ductSegmentEndRings, ductSegmentFocusAt, ductSegmentProxy, ductStretchProxy, noteNetworkOutlined, raycastDuctRun, type DuctHit3D,
} from "./hybridDuctSegments";
import { createHybridHvacScene } from "./hybridHvacScene";
import {
  getProtectedPipeNodeIndexes,
  moveEditablePipeNode,
  resolveHybridPipeConstraintKey,
  type HybridPipeConstraintKey,
} from "./hybridPipeEditing";
import { clearHybridPipePreviewScene, updateHybridPipePreviewScene } from "./hybridPipePreviewScene";
import { condensateFocusAt, pipePieceEndRings, pipePieceProxy, raycastPipe, refrigerantFocusAt, type PipeHit3D } from "./hybridPipeSegments";
import { createHybridPointerMoveQueue } from "./hybridPointerMoveQueue";
import { measureUnrevealedContentBounds } from "./hybridScenePresentation";
import {
  HybridViewportController,
  type DerivedBoardView,
  type HybridCameraView,
} from "./hybridViewportController";
import {
  updateOrthographicCameraClipping,
  worldToScreen as projectWorldToScreen,
} from "./hybridViewportMath";
import {
  computePlanSheetCssMatrix,
  modelChromeOpacity,
  modelRevealScaleForPolar,
  planChromeShown,
  planSheetCssMatrixToString,
  planSheetOpacityForPolar,
  wallRiseForPolar,
} from "./planSheetTransform";
import { createPlanToneResolver } from "./planTone";
import { PlanToneMorph, planLightWeights } from "./planToneMorph";
import { FOCUS_OVERLAY_MATERIAL, HybridPostFX, NETWORK_HOVER_MATERIAL, NETWORK_PINNED_MATERIAL, OUTLINE_PROXY_MATERIAL } from "./postfx";
import { extractEntityTriangles, resolveWallHitId } from "./wallPicking";

/** The ceiling level a handle drag asks for (only a ceiling part has one). */
function ceilingLevelOf(updates: Partial<BuildingPart>): number | null {
  return "levelMm" in updates && typeof updates.levelMm === "number" ? updates.levelMm : null;
}

export type Hybrid3DViewState = {
  blend: number;
  yawDeg: number;
  pitchDeg: number;
  targetMm: Point2D;
  distanceMm: number;
  perspectiveStrength: number;
  isInteracting: boolean;
};

export interface HybridProjectionLayerProps {
  width: number;
  height: number;
  /** Visibility of the persistent WebGL ground grid, including its world axes. */
  showGrid?: boolean;
  pageWidthMm: number;
  pageHeightMm: number;
  /** Real-world zoom (== DrawingCanvas viewportZoom) — drives ground-grid density + ortho scale. */
  viewportZoom: number;
  /** Scene-pixel pan (== DrawingCanvas panOffset) — drives the ortho camera centre. */
  panOffset: Point2D;
  view: Hybrid3DViewState;
  /** DOM element camera-controls attaches to for the RMB tilt (the interactive host). */
  interactionElement: HTMLElement | null;
  /**
   * The 2D plan stack (Fabric canvas + overlays) as ONE sheet of paper. Each
   * frame the pump tilts it with the exact affine CSS matrix of the camera's
   * view of the model plane and fades it through the tuned polar band — the
   * drawing stays glued to the paper through the whole 2D↔3D transition.
   * Must have `transform-origin: 0 0`.
   */
  planSheetRef?: RefObject<HTMLElement | null>;
  /** Hands the live tilt controller to the host (for the 2D/3D toggle); null on teardown. */
  onControllerReady?: (controller: HybridViewportController | null) => void;
  /**
   * CAMERA → BOARD (reference-app practice): the camera owns navigation; each
   * frame the pump derives the flat-equivalent Fabric viewport of the camera
   * pose and hands it here — the host applies it to Fabric, refs, and store.
   */
  applyDerivedView?: (view: DerivedBoardView, synchronousPaint?: boolean) => void;
  /** Live polar (tilt) angle in radians from camera-controls, for the host to derive blend. */
  onPolarChange?: (polar: number) => void;
  /** Active view policy shared by 3D pipe drawing and vertex manipulation. */
  interactionViewMode?: InteractionViewMode;
  /** Explicit construction frame in Three world coordinates, independent of the camera. */
  activePipeWorkplane?: PipeDrawingPlane | null;
  /** Classifies toolbar poses and arbitrary RMB orbit for host button state. */
  onCameraViewChange?: (view: HybridCameraView) => void;
  /**
   * Fires when the flat plan becomes azimuth-ROTATED (reference SPEC §10:
   * "plan may be rotated deliberately") or squares up again. The host locks
   * editing and hides the axis-aligned rulers while rotated — the sheet
   * matrix keeps content/grid glued at any orientation.
   */
  onViewRotatedChange?: (rotated: boolean) => void;
  /**
   * Fires when the plan's own tools (grips, badges, colour key) start or stop being drawn: while the sheet is on
   * screen they stay, without input, so they fade out with it (planSheetTransform.planChromeShown).
   */
  onPlanChromeShownChange?: (shown: boolean) => void;
  /** The axis-aligned rulers: they fade with the sheet through the tilt, and hide while the plan is turned. */
  planRulersRef?: RefObject<HTMLElement | null>;
  /**
   * Returns the fabric canvas's live viewport matrix `[z,0,0,z,panPx.x,panPx.y]` (the
   * IMPERATIVE source of truth that pan/zoom updates first). The grid camera derives
   * from this each frame so it stays pixel-locked to the DOM objects — the store lags
   * pan by a frame or two. Falls back to viewportZoom/panOffset props when null.
   */
  getViewportMatrix?: () => readonly number[] | null;
  /** TEMP diagnostic: live camera/scale values for the on-screen debug readout. */
  onDebug?: (info: {
    vz: number;
    pxPerMm: number;
    camZoom: number;
    polarDeg: number;
    cx: number;
    cy: number;
  }) => void;
  walls: Wall[];
  wallColorMode?: WallColorMode;
  rooms: Room[];
  symbols: SymbolInstance2D[];
  objectDefinitions: ArchitecturalObjectDefinition[];
  hvacElements: HvacElement[];
  /** Transient replacements. Keep hvacElements committed so pointer moves never rebuild the main scene. */
  pipeEditPreviewElements?: HvacElement[] | null;
  /** Runs drawn faint: a turned unit's ducts while they are designed. */
  fadedRunIds?: readonly string[];
  /** Disable legacy mesh grips when the shared pipe gizmo owns editing. */
  showPipeEditHandles?: boolean;
  /**
   * Slabs, roofs and ceilings, with what the Layers menu shows of them. The HVAC
   * here is the whole drawing's (the ceilings' openings and access panels follow
   * every unit and terminal, whatever the HVAC layers show).
   */
  building?: {
    parts: BuildingPart[];
    hvacElements: HvacElement[];
    showRoof: boolean;
    roofLook: RoofLook;
    showCeiling: boolean;
    /** A part's handle dragged and let go: its changes, as one undo (walls follow). */
    onCommit?: (partId: string, updates: Partial<BuildingPart>, label: string) => void;
  };
  onWebglUnavailable?: () => void;
  /** Called each time the renderer is created and drawing again: on mount, and after a lost WebGL context is restored. */
  onWebglAvailable?: () => void;
  /** Wall selection (edge ids) + hover for 3D outlines/handles. */
  selectedIds?: string[];
  hoveredElementId?: string | null;
  /** Solid → X-ray → Wire view style (reference cycle). */
  viewStyle?: HybridViewStyle;
  onHoverWall?: (id: string | null) => void;
  onSelectWall?: (ids: string[]) => void;
  /** Diamond midpoint handle click → split the wall at t=0.5. */
  onSplitWall?: (edgeId: string) => void;
  /** Endpoint-handle drop → move the shared corner (weld-on-drop). */
  onMoveWallNode?: (nodeId: string, to: Point2D, weld: boolean) => void;
  /** Body-drag drop → translate the whole wall(s) by a delta. */
  onMoveWallEdges?: (edgeIds: string[], delta: Point2D) => void;
  /**
   * A press on a unit, terminal or duct run arms the move session with this
   * view's pointer (its drag surface through the point grabbed); false: it did
   * not arm (the press then selects as before).
   */
  onBeginHvacMove?: (request: HvacMoveBegin) => boolean;
  /** Hybrid vertex-drag drop -> commit one canonical, undoable pipe update. */
  onCommitPipeRouteEdit?: (elementId: string, routeNodes3d: PipeRouteNode3D[]) => void;
  /** Active CAD tool. Pipe LMB is resolved here while the 3D sheet is engaged. */
  pipeToolActive?: boolean;
  onPipePointerDown?: (point: PipePlacementPoint) => void;
  onPipePointerMove?: (point: PipePlacementPoint) => void;
  onPipePointerCancel?: () => void;
  /** Imperative preview/session bridge; avoids React updates per pointer frame. */
  pipeInteractionRef?: MutableRefObject<HybridPipeInteractionHandle | null>;
}

export interface HybridPipeInteractionHandle {
  setDraftAnchor: (point: PipePlacementPoint | null) => void;
  setDraftPipes: (elements: HvacElement[] | null) => void;
  setRouteActive: (active: boolean) => void;
  /**
   * A move shown in 3D: the elements it changes, drawn as they would be, their
   * committed meshes hidden (null ends it). `committed`: the move was just
   * stored, so it holds until the stored elements re-render. `faded`: runs
   * left as they are, drawn faint (a turned unit's ducts wait for the release).
   */
  setMovePreview: (elements: readonly HvacElement[] | null, options?: { committed?: boolean; faded?: readonly string[] }) => void;
}

type SceneState = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  /** Permanent model→world basis (scale(1,−1,1)) — see modelSpace.ts. */
  viewBasis: THREE.Group;
  /** View-only height reveal shared by equipment, pipework and architecture. */
  revealLayer: THREE.Group;
  /** Page and floor surfaces retain their actual depth throughout the reveal. */
  surfaceLayer: THREE.Group;
  root: THREE.Group;
  architectureLayer: THREE.Group;
  /** Slabs, roofs and ceilings (rises with the walls). */
  buildingLayer: THREE.Group;
  hvacScene: ReturnType<typeof createHybridHvacScene<THREE.Group>>;
  /** Tight world-space bounds for camera depth clipping (ground grid excluded). */
  contentBounds: THREE.Box3;
  committedContentBounds: THREE.Box3;
  groundGridMaterial: THREE.ShaderMaterial;
  /** Outline proxy meshes (survives content clears; rise-synced in the pump). */
  proxyLayer: THREE.Group;
  /** Micro-edit handles (screen-space sized, topmost). */
  handleLayer: HandleLayer3D;
  /** Current wall chunk (solid+edges+pick); set by the content effect. */
  wallChunk: WallChunkGroupData | null;
  /** Transient pipe preview, rebuilt at most once per animation frame. */
  pipePreviewLayer: THREE.Group;
  /** Outline composer; created once the controller/camera exist. */
  postfx: HybridPostFX | null;
  /** The model in the plan's colours through the 2D -> 3D handover (planToneMorph.ts). */
  planTone: PlanToneMorph;
  /** Bumped whenever the content is rebuilt: the handover dresses the new parts. */
  contentVersion: number;
  /** The flat light the model is drawn in while it is flat, and the lighting rig it hands over to as it rises. */
  lights: { flat: THREE.AmbientLight; hemisphere: THREE.HemisphereLight; key: THREE.DirectionalLight };
};

const HEMISPHERE_INTENSITY = 1.15;
const KEY_LIGHT_INTENSITY = 0.8;

/** Draw the scene in flat light while the model is flat, in its lighting rig once it stands (planLightWeights). */
function applyPlanLights(sceneState: SceneState, rise: number): void {
  const weights = planLightWeights(rise);
  sceneState.lights.flat.intensity = weights.flat;
  sceneState.lights.hemisphere.intensity = HEMISPHERE_INTENSITY * weights.rig;
  sceneState.lights.key.intensity = KEY_LIGHT_INTENSITY * weights.rig;
}

/** One small geometry the handover's shader warm-up draws its copies on (never rendered). */
const WARM_UP_GEOMETRY = new THREE.BufferGeometry()
  .setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3))
  .setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));

/**
 * Make the handover's copies for the content as it is now, and compile the shaders of those that draw unlike their
 * originals (the building's slabs, roofs and ceilings fading in from unseen), so the first tilt after an edit only
 * swaps materials and never stalls on a shader.
 */
function preparePlanTone(sceneState: SceneState): void {
  sceneState.planTone.prepare([sceneState.root, sceneState.surfaceLayer], (materials) => {
    const group = new THREE.Group();
    for (const material of materials) group.add(new THREE.Mesh(WARM_UP_GEOMETRY, material));
    try {
      sceneState.renderer.compile(group, sceneState.camera, sceneState.scene);
    } catch {
      // A failed warm-up only means the shader compiles on first use.
    }
  });
  // The model itself is hidden while the plan is flat, so its shaders would compile on the first frame of a tilt (a
  // stall at the very start of the handover). Start them now: the driver links them in the background where it can.
  // (Not compileAsync: its polling throws on a material disposed by a rebuild before its shader is ready.)
  try {
    sceneState.renderer.compile(sceneState.scene, sceneState.camera);
  } catch {
    // They compile on first use instead.
  }
}

const EPSILON = 0.001;
const MAX_CAMERA_DISTANCE_MM = 220000;
/** Below this polar the view is "flat": untransformed crisp sheet, no 3D content. */
const FLAT_SHEET_POLAR = THREE.MathUtils.degToRad(0.03);
/** Coarser threshold for the rotated-plan STATE (avoids flicker in damping tails). */
const ROTATED_PLAN_EPSILON = THREE.MathUtils.degToRad(0.5);

function resolvePipeEndpointProtection(
  element: HvacElement,
  contextElements: readonly HvacElement[],
): {
  start: { connected: boolean; unitPort: boolean };
  end: { connected: boolean; unitPort: boolean };
} {
  const context = [...contextElements];
  if (element.type === "refrigerant-pipe-pair") {
    const spec = resolveRefrigerantPipePairSpec(element.properties, context);
    return {
      start: {
        connected: Boolean(spec.startBundleConnection),
        unitPort: spec.startBundleConnection?.connectionKind === "unit-port",
      },
      end: {
        connected: Boolean(spec.endBundleConnection),
        unitPort: spec.endBundleConnection?.connectionKind === "unit-port",
      },
    };
  }
  const spec = resolveRefrigerantPipeSpec(element.properties, context);
  return {
    start: {
      connected: Boolean(spec.startConnection),
      unitPort: spec.startConnection?.connectionKind === "unit-port",
    },
    end: {
      connected: Boolean(spec.endConnection),
      unitPort: spec.endConnection?.connectionKind === "unit-port",
    },
  };
}

function withHybridPipeEditPreview(
  element: HvacElement,
  routeNodes3d: readonly PipeRouteNode3D[],
): HvacElement {
  const routePoints = routeNodes3d.map(({ x, y }) => ({ x, y }));
  const routed = withCanonicalPipeRoute(element, routePoints);
  const properties: Record<string, unknown> = {
    ...routed.properties,
    routeNodes3d: routeNodes3d.map((node) => ({ ...node })),
  };
  if (element.type === "refrigerant-pipe") {
    properties.centerline_start = routePoints[0] ?? element.properties.centerline_start;
    properties.centerline_end = routePoints.at(-1) ?? element.properties.centerline_end;
  }
  return { ...routed, properties };
}

/** 3D bodies the equipment pick passes over: runs, pipes and kits have picks of their own. */
const NOT_EQUIPMENT_3D: ReadonlySet<string> = new Set(["duct", "refrigerant-pipe", "refrigerant-pipe-pair", "refrigerant-branch-kit", "condensate-pipe"]);

function pipeTransformConstraint(
  key: HybridPipeConstraintKey,
  anchor: THREE.Vector3,
): TransformConstraint {
  if (key === "x" || key === "y" || key === "z") {
    return {
      kind: "axis",
      origin: anchor,
      direction: key === "x"
        ? new THREE.Vector3(1, 0, 0)
        : key === "y"
          ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(0, 0, 1),
    };
  }
  if (key === "xy" || key === "xz" || key === "yz") {
    const normal = key === "xy"
      ? new THREE.Vector3(0, 0, 1)
      : key === "xz"
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);
    return {
      kind: "plane",
      workplane: createWorkplane(`pipe-${key}`, anchor, normal),
    };
  }
  return { kind: "free" };
}

function pipeProjectionDebugEnabled(): boolean {
  if ((globalThis as Record<string, unknown>).__HVAC_PIPE_ROUTING_DEBUG__ === true) return true;
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem("hvac.pipe.debug") === "1";
  } catch {
    return false;
  }
}
const FLOOR_MATERIAL = new THREE.MeshStandardMaterial({
  color: "#eef4ec",
  transparent: true,
  opacity: 0.88,
  roughness: 0.98,
  metalness: 0,
  side: THREE.DoubleSide,
});
const PAGE_MATERIAL = new THREE.MeshStandardMaterial({
  color: "#ffffff",
  transparent: true,
  opacity: 0.96,
  roughness: 1,
  metalness: 0,
  side: THREE.DoubleSide,
});
const SYMBOL_MATERIAL_CACHE = new Map<string, THREE.MeshStandardMaterial>();

function polygonSignedArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    area += current.x * next.y - next.x * current.y;
  }
  return area / 2;
}

function sanitizeRing(points: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = [];
  points.forEach((point) => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const previous = cleaned[cleaned.length - 1];
    if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) > EPSILON) {
      cleaned.push({ x: point.x, y: point.y });
    }
  });
  if (cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= EPSILON) {
      cleaned.pop();
    }
  }
  return cleaned;
}

function orientRing(points: Point2D[], clockwise: boolean): Point2D[] {
  const ring = sanitizeRing(points);
  if (ring.length < 3) return ring;
  const isClockwise = polygonSignedArea(ring) < 0;
  return isClockwise === clockwise ? ring : [...ring].reverse();
}

function buildShapeFromPolygon(polygon: Point2D[][]): THREE.Shape | null {
  const [outerRing, ...holeRings] = polygon;
  const outer = orientRing(outerRing ?? [], false);
  if (outer.length < 3 || Math.abs(polygonSignedArea(outer)) <= EPSILON) {
    return null;
  }

  const shape = new THREE.Shape();
  shape.moveTo(outer[0].x, outer[0].y);
  for (let index = 1; index < outer.length; index += 1) {
    shape.lineTo(outer[index].x, outer[index].y);
  }
  shape.closePath();

  holeRings.forEach((ring) => {
    const hole = orientRing(ring, true);
    if (hole.length < 3 || Math.abs(polygonSignedArea(hole)) <= EPSILON) return;
    const path = new THREE.Path();
    path.moveTo(hole[0].x, hole[0].y);
    for (let index = 1; index < hole.length; index += 1) {
      path.lineTo(hole[index].x, hole[index].y);
    }
    path.closePath();
    shape.holes.push(path);
  });

  return shape;
}

function getSymbolMaterial(category: ArchitecturalObjectDefinition["category"]): THREE.MeshStandardMaterial {
  const colors: Record<ArchitecturalObjectDefinition["category"], string> = {
    doors: "#c79d74",
    windows: "#9ecdf5",
    furniture: "#8db5c6",
    fixtures: "#96b8a8",
    symbols: "#c3b4db",
    "my-library": "#aab8c8",
  };
  const color = colors[category] ?? "#aab8c8";
  let material = SYMBOL_MATERIAL_CACHE.get(color);
  if (!material) {
    material = new THREE.MeshStandardMaterial({
      color,
      transparent: true,
      opacity: category === "windows" ? 0.58 : 0.9,
      roughness: 0.86,
      metalness: 0.02,
    });
    SYMBOL_MATERIAL_CACHE.set(color, material);
  }
  return material;
}

function createRoomFloor(room: Room): THREE.Object3D | null {
  const shape = buildShapeFromPolygon([room.vertices, ...(room.holes ?? [])]);
  if (!shape) return null;
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), FLOOR_MATERIAL);
  mesh.name = `hybrid-room-floor-${room.id}`;
  mesh.position.z = (room.properties3D.floorElevation ?? 0) + 2;
  mesh.receiveShadow = true;
  return mesh;
}

// Caps preserve the exact plan albedo during camera transitions. Vertical
// faces keep lighting cues while using that same material tile and scale.
type HybridWallMaterial = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
const WALL_SOLID_MATERIAL_CACHE = new Map<string, HybridWallMaterial>();
const WALL_GHOST_MATERIAL_CACHE = new Map<string, HybridWallMaterial>();

function getHybridWallMaterial(
  style: WallVisualStyle,
  ghost: boolean,
  top = false,
): HybridWallMaterial {
  const cache = ghost ? WALL_GHOST_MATERIAL_CACHE : WALL_SOLID_MATERIAL_CACHE;
  const key = `${style.key}|${ghost ? "ghost" : "solid"}|${top ? "top" : "side"}`;
  let material = cache.get(key);
  if (!material) {
    const map = getWallSurfaceTexture(style);
    const parameters = {
      color: map ? '#ffffff' : (top ? style.surface.topColor : style.surface.color),
      map,
      transparent: ghost,
      opacity: ghost ? 0.14 : 1,
      depthWrite: !ghost,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      toneMapped: false,
    };
    material = top
      ? new THREE.MeshBasicMaterial(parameters)
      : new THREE.MeshStandardMaterial({ ...parameters, roughness: style.surface.roughness, metalness: style.surface.metalness });
    cache.set(key, material);
  }
  return material;
}

export type HybridViewStyle = "solid" | "xray" | "wire";

interface WallChunkGroupData {
  group: THREE.Group;
  solid: THREE.Mesh;
  edges: ReturnType<typeof createWallOutline>;
  /** Always-invisible full-geometry raycast target (works in every style). */
  pick: THREE.Mesh;
  entityIds: string[];
  solidMaterials: THREE.Material | THREE.Material[];
  ghostMaterials: THREE.Material | THREE.Material[];
}

/**
 * Walls render from the shared-node wall graph through the reference solver:
 * ONE merged prism chunk (footprints + junction wedges) per rebuild, so miters,
 * T/X junction cores and flipped bodies are topology-true in 3D — identical
 * source of truth as the 2D plan (see src/wallcore).
 */
function resolveHybridWallStyle(wall: Wall, colorMode: WallColorMode): WallVisualStyle {
  const style = resolveWallVisualStyle(wall);
  if (colorMode === "material") return style;

  const exposureDirection = wall.properties3D.exposureOverride ?? wall.properties3D.exposureDirection;
  const displayColor = colorMode === "u-value"
    ? heatColorFromUValue(wall.properties3D.overallUValue)
    : colorFromExposure(exposureDirection);
  return {
    ...style,
    key: `${style.key}|${colorMode}|${displayColor}`,
    baseColor: displayColor,
    plan: {
      ...style.plan,
      fillColor: displayColor,
    },
    surface: {
      ...style.surface,
      color: displayColor,
      topColor: displayColor,
      patternOpacity: 0,
    },
  };
}

function createWallChunkGroup(
  walls: Wall[],
  wallColorMode: WallColorMode,
): WallChunkGroupData | null {
  if (walls.length === 0) return null;
  const { doc: graph, solve } = solveWallList(walls);
  if (solve.footprints.length === 0) return null;

  // Material slots are stable regardless of wall iteration order. Edge
  // footprints retain their own detailed materialId; junction wedges inherit
  // the dominant adjacent wall (structural first, then thicker, then id).
  const styleByWallId = new Map(
    walls.map((wall) => [wall.id, resolveHybridWallStyle(wall, wallColorMode)] as const),
  );
  const styles = [...new Map(
    [...styleByWallId.values()].map((style) => [style.key, style] as const),
  ).values()].sort((left, right) => left.key.localeCompare(right.key));
  const materialIndexByStyleKey = new Map(
    styles.map((style, index) => [style.key, index] as const),
  );
  const materialIndexByEntityId = new Map<string, number>();
  walls.forEach((wall) => {
    const style = styleByWallId.get(wall.id);
    if (style) materialIndexByEntityId.set(wall.id, materialIndexByStyleKey.get(style.key) ?? 0);
  });
  Object.keys(graph.nodes).forEach((nodeId) => {
    const dominantWall = walls
      .filter((wall) => {
        const edge = graph.edges[wall.id];
        return edge?.a === nodeId || edge?.b === nodeId;
      })
      .sort((left, right) => {
        const layerPriority = Number(right.layer === "structural") - Number(left.layer === "structural");
        if (layerPriority !== 0) return layerPriority;
        if (right.thickness !== left.thickness) return right.thickness - left.thickness;
        return left.id.localeCompare(right.id);
      })[0];
    const style = dominantWall ? styleByWallId.get(dominantWall.id) : undefined;
    materialIndexByEntityId.set(nodeId, style ? materialIndexByStyleKey.get(style.key) ?? 0 : 0);
  });

  const topMaterialIndexByEntityId = new Map(
    [...materialIndexByEntityId].map(([id, index]) => [id, index + styles.length]),
  );
  const chunk = buildWallChunkGeometry(solve, 0, { walls, materialIndexByEntityId, topMaterialIndexByEntityId });

  const group = new THREE.Group();
  group.name = "hybrid-wall-chunk";

  const solidMaterialList = [
    ...styles.map((style) => getHybridWallMaterial(style, false)),
    ...styles.map((style) => getHybridWallMaterial(style, false, true)),
  ];
  const ghostMaterialList = [
    ...styles.map((style) => getHybridWallMaterial(style, true)),
    ...styles.map((style) => getHybridWallMaterial(style, true, true)),
  ];
  const solidMaterials: THREE.Material | THREE.Material[] =
    solidMaterialList.length === 1 ? solidMaterialList[0]! : solidMaterialList;
  const ghostMaterials: THREE.Material | THREE.Material[] =
    ghostMaterialList.length === 1 ? ghostMaterialList[0]! : ghostMaterialList;
  const solid = new THREE.Mesh(chunk.geometry, solidMaterials);
  solid.name = "hybrid-wall-solid";
  solid.castShadow = true;
  solid.receiveShadow = true;

  const edges = createWallOutline(chunk.edgesGeometry, {
    color: PROFESSIONAL_WALL_EDGES.modelColor,
    opacity: PROFESSIONAL_WALL_EDGES.modelOpacity,
    widthPx: PROFESSIONAL_WALL_EDGES.modelWidthPx,
  });
  chunk.edgesGeometry.dispose();
  edges.name = "hybrid-wall-edges";

  // Reference practice: picking uses an ALWAYS-INVISIBLE full mesh so hover/
  // selection raycasts keep working when the render mesh is ghosted or hidden.
  const pick = new THREE.Mesh(chunk.geometry, OUTLINE_PROXY_MATERIAL);
  pick.name = "hybrid-wall-pick";
  pick.visible = false;
  pick.userData.entityIds = chunk.entityIds;

  group.add(solid, edges, pick);
  return {
    group,
    solid,
    edges,
    pick,
    entityIds: chunk.entityIds,
    solidMaterials,
    ghostMaterials,
  };
}

function createSymbolMesh(
  instance: SymbolInstance2D,
  definition: ArchitecturalObjectDefinition,
): THREE.Object3D | null {
  if (definition.category === "doors" || definition.category === "windows") {
    return null;
  }
  const width = Math.max(40, definition.widthMm * Math.max(instance.scale, 0.05));
  const depth = Math.max(40, definition.depthMm * Math.max(instance.scale, 0.05));
  const height = Math.max(40, Math.min(definition.heightMm || 450, 1200));
  const geometry = new THREE.BoxGeometry(width, depth, height);
  const mesh = new THREE.Mesh(geometry, getSymbolMaterial(definition.category));
  mesh.name = `hybrid-symbol-${instance.id}`;
  mesh.position.set(instance.position.x, instance.position.y, height / 2);
  mesh.rotation.z = THREE.MathUtils.degToRad(instance.rotation);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function tuneHvacMesh(mesh: THREE.Object3D): void {
  mesh.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;
  });
}

function disposeObject(object: THREE.Object3D): void {
  disposeObject3DResources(object);
}

function clearGroup(group: THREE.Group): void {
  [...group.children].forEach((child) => {
    group.remove(child);
    disposeObject(child);
  });
}

function refreshSceneContentBounds(sceneState: SceneState, committedChanged = false): void {
  // New or changed parts: the handover dresses them on its next frame.
  sceneState.contentVersion += 1;
  if (committedChanged) {
    measureUnrevealedContentBounds(sceneState.revealLayer,
      [sceneState.root, sceneState.surfaceLayer], sceneState.committedContentBounds);
  }
  sceneState.contentBounds.copy(sceneState.committedContentBounds);
  if (sceneState.pipePreviewLayer.children.length > 0) {
    const previewBounds = new THREE.Box3();
    measureUnrevealedContentBounds(sceneState.revealLayer, [sceneState.pipePreviewLayer], previewBounds);
    sceneState.contentBounds.union(previewBounds);
  }
}

/**
 * Adaptive GPU grid shader for the ground plane (z=0, world mm). Draws minor +
 * major lines and red-X / green-Y world axes with fwidth anti-aliasing at the
 * step handed in each frame (same 1-2-5 ladder as the 2D board), so the floor
 * grid stays crisp and correctly dense at *any* zoom — the reference-app floor.
 * The plane is huge; the shader only lights fragments that land on a line.
 */
const GROUND_GRID_VERTEX = `
  varying vec2 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const GROUND_GRID_FRAGMENT = `
  precision highp float;
  varying vec2 vWorld;
  uniform float uMinor;
  uniform float uMajor;
  uniform float uOpacity;
  uniform vec3 uMinorColor;
  uniform vec3 uMajorColor;
  uniform vec3 uAxisX;
  uniform vec3 uAxisY;

  float lineMask(float coord, float step) {
    float d = coord / step;
    float w = fwidth(d);
    float dist = abs(fract(d - 0.5) - 0.5);
    return 1.0 - smoothstep(0.0, max(w, 1e-5), dist);
  }
  float axisMask(float coord) {
    float w = fwidth(coord);
    return 1.0 - smoothstep(0.0, max(w * 1.5, 1e-5), abs(coord));
  }

  void main() {
    float minor = max(lineMask(vWorld.x, uMinor), lineMask(vWorld.y, uMinor));
    float major = max(lineMask(vWorld.x, uMajor), lineMask(vWorld.y, uMajor));
    float ax = axisMask(vWorld.y); // line along +X (y = 0)
    float ay = axisMask(vWorld.x); // line along +Y (x = 0)

    vec3 color = uMinorColor;
    float alpha = minor * 0.3;
    color = mix(color, uMajorColor, major);
    alpha = max(alpha, major * 0.5);
    color = mix(color, uAxisX, ax);
    alpha = max(alpha, ax);
    color = mix(color, uAxisY, ay);
    alpha = max(alpha, ay);

    alpha *= uOpacity;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

function createGroundGridMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMinor: { value: 1000 },
      uMajor: { value: 5000 },
      uOpacity: { value: 1 },
      uMinorColor: { value: new THREE.Color(0x64748b) },
      uMajorColor: { value: new THREE.Color(0x334155) },
      uAxisX: { value: new THREE.Color(0xdc4444) },
      uAxisY: { value: new THREE.Color(0x22a05a) },
    },
    vertexShader: GROUND_GRID_VERTEX,
    fragmentShader: GROUND_GRID_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createGroundGridPlane(material: THREE.ShaderMaterial): THREE.Mesh {
  const size = 4_000_000; // 4 km — the shader only draws lines that hit the screen
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
  mesh.name = "hybrid-ground-grid";
  mesh.position.z = -0.5;
  mesh.renderOrder = -1;
  return mesh;
}

function createPagePlane(pageWidthMm: number, pageHeightMm: number): THREE.Object3D {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(pageWidthMm, 0);
  shape.lineTo(pageWidthMm, pageHeightMm);
  shape.lineTo(0, pageHeightMm);
  shape.closePath();
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), PAGE_MATERIAL);
  mesh.name = "hybrid-page-plane";
  mesh.position.z = -2;
  mesh.receiveShadow = true;
  return mesh;
}

function createSceneState(canvas: HTMLCanvasElement, elementById: (id: string) => HvacElement | undefined): SceneState {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0xf8fafc, 0);

  const scene = new THREE.Scene();
  // Orthographic / parallel projection: top-down == the 2D plan at scale, tilt ==
  // isometric (reference-app behaviour). Frustum is set per frame from the zoom.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, MAX_CAMERA_DISTANCE_MM * 4);
  camera.up.set(0, 0, 1);

  // ALL model content (objects, page plane, ground grid) renders through ONE
  // permanent model→world view basis: the board plane is y-down (left-handed),
  // the render world is right-handed, so the chirality conversion happens here —
  // once, at the shared parent — never per object and never in camera logic.
  // Without it the plan fades into 3D vertically mirrored (see modelSpace.ts).
  const viewBasis = new THREE.Group();
  viewBasis.name = "hybrid-model-to-world-basis";
  applyModelToWorldBasis(viewBasis);
  scene.add(viewBasis);

  const revealLayer = new THREE.Group();
  revealLayer.name = "hybrid-height-reveal";
  viewBasis.add(revealLayer);
  const surfaceLayer = new THREE.Group();
  surfaceLayer.name = "hybrid-ground-surfaces";
  viewBasis.add(surfaceLayer);

  const root = new THREE.Group();
  root.name = "hybrid-model-root";
  revealLayer.add(root);
  const architectureLayer = new THREE.Group();
  architectureLayer.name = "hybrid-architecture";
  root.add(architectureLayer);
  const buildingLayer = new THREE.Group();
  buildingLayer.name = "hybrid-building-parts";
  root.add(buildingLayer);
  const hvacScene = createHybridHvacScene<THREE.Group>({
    build: (element, context) => {
      const mesh = buildHvacElementMesh(element, context);
      if (!mesh) return null;
      if (mesh.children.length === 0) {
        disposeObject(mesh);
        return null;
      }
      tuneHvacMesh(mesh);
      return mesh;
    },
    attach: mesh => { root.add(mesh); },
    dispose: mesh => { root.remove(mesh); disposeObject(mesh); },
  });

  // Persistent adaptive ground grid (survives content clears — never in `root`).
  const groundGridMaterial = createGroundGridMaterial();
  viewBasis.add(createGroundGridPlane(groundGridMaterial));

  // Outline proxies + micro-edit handles live under the view basis so they
  // survive content rebuilds; the pump keeps proxies rise-synced with walls.
  const proxyLayer = new THREE.Group();
  proxyLayer.name = "hybrid-outline-proxies";
  revealLayer.add(proxyLayer);
  const handleLayer = new HandleLayer3D();
  viewBasis.add(handleLayer.group);
  const pipePreviewLayer = new THREE.Group();
  pipePreviewLayer.name = "hybrid-pipe-preview";
  pipePreviewLayer.renderOrder = 880;
  revealLayer.add(pipePreviewLayer);

  // Reference lighting rig (light-adapted): hemisphere + one angled key so
  // wall faces shade distinctly (top vs side) without shadow maps.
  const hemisphereLight = new THREE.HemisphereLight(0xffffff, 0x8f939b, HEMISPHERE_INTENSITY);
  scene.add(hemisphereLight);
  const dirLight = new THREE.DirectionalLight(0xffffff, KEY_LIGHT_INTENSITY);
  dirLight.position.set(0.6, -0.8, 1.4).multiplyScalar(100_000);
  scene.add(dirLight);
  // While the model lies flat under the fading plan it is drawn as the plan is: flat, every material at its own
  // colour (an ambient light of π shows a lit material at exactly its albedo). Off once the model stands.
  const flatLight = new THREE.AmbientLight(0xffffff, 0);
  scene.add(flatLight);

  return {
    renderer,
    scene,
    camera,
    viewBasis,
    revealLayer,
    surfaceLayer,
    root,
    architectureLayer,
    buildingLayer,
    hvacScene,
    contentBounds: new THREE.Box3(),
    committedContentBounds: new THREE.Box3(),
    groundGridMaterial,
    proxyLayer,
    handleLayer,
    pipePreviewLayer,
    wallChunk: null,
    postfx: null,
    planTone: new PlanToneMorph(createPlanToneResolver(elementById)),
    contentVersion: 0,
    lights: { flat: flatLight, hemisphere: hemisphereLight, key: dirLight },
  };
}

/** The pieces in focus (the cards'), a duct's segments or a refrigerant line's pieces, and the drawing they are read from. */
interface SegmentOutlineFocus {
  scene: readonly HvacElement[];
  settings: DuctDesignSettings;
  hovered: DuctSegmentFocus | null;
  pinned: DuctSegmentFocus | null;
  /** The pieces picked besides the pinned one (Ctrl/⌘, Shift): washed as it is, without its end rings. */
  picked?: readonly DuctSegmentFocus[];
  /** An option of the card is being previewed. */
  previewing: boolean;
  /** The stretches the unit panel's network points at (hovered, pinned): their runs need not be selected. */
  network?: { hovered: DuctNetworkFocus | null; pinned: DuctNetworkFocus | null };
}

/**
 * Outline proxies for hover/selection: a wall's triangles PLUS its two node
 * wedges, so mitered junction corners outline as part of the wall. A duct run
 * outlines with its own meshes; the piece whose card is pinned (instead of
 * its run) and the one hovered, with a proxy of their outer surface (a duct
 * segment's pieces, a refrigerant piece's insulated tube).
 */
function refreshOutlineProxies(
  sceneState: SceneState,
  walls: Wall[],
  selectedIds: readonly string[],
  hoveredId: string | null,
  focus: SegmentOutlineFocus | null = null,
): void {
  const layer = sceneState.proxyLayer;
  const disposed = new Set<THREE.BufferGeometry>();
  [...layer.children].forEach((child) => {
    layer.remove(child);
    if (child instanceof THREE.Mesh && !disposed.has(child.geometry)) {
      disposed.add(child.geometry);
      child.geometry.dispose();
    }
  });
  const chunk = sceneState.wallChunk;
  const postfx = sceneState.postfx;
  if (!postfx) return;

  const wallById = new Map(walls.map((wall) => [wall.id, wall]));
  const buildProxy = (wallId: string): THREE.Mesh | null => {
    const wall = wallById.get(wallId);
    if (!wall || !chunk) return null;
    const targets = new Set<string>([wallId]);
    if (wall.graph) {
      targets.add(wall.graph.a);
      targets.add(wall.graph.b);
    }
    const geometry = extractEntityTriangles(chunk.pick.geometry, chunk.entityIds, targets);
    if (!geometry) return null;
    const mesh = new THREE.Mesh(geometry, OUTLINE_PROXY_MATERIAL);
    layer.add(mesh);
    return mesh;
  };
  const segmentProxy = (piece: DuctSegmentFocus): THREE.Mesh | null => {
    const domain = domainOf(piece);
    const mesh = !focus ? null
      : domain === "duct" ? ductSegmentProxy(focus.scene, focus.settings, piece.runId, piece.key)
        : domain === "refrigerant" || domain === "condensate" ? pipePieceProxy(focus.scene, piece.runId, piece.key) : null;
    if (mesh) layer.add(mesh);
    return mesh;
  };
  const endRings = (piece: DuctSegmentFocus): THREE.Mesh | null => {
    const domain = domainOf(piece);
    return !focus ? null
      : domain === "duct" ? ductSegmentEndRings(focus.scene, focus.settings, piece.runId, piece.key)
        : domain === "refrigerant" || domain === "condensate" ? pipePieceEndRings(focus.scene, piece.runId, piece.key) : null;
  };
  // A card's piece belongs to a selected run (the card closes with its run). While one of its options is previewed
  // the drawing shows the option, not the piece it replaces.
  const pinned = focus?.pinned && selectedIds.includes(focus.pinned.runId) && !focus.previewing ? focus.pinned : null;
  const selectionMeshes: THREE.Object3D[] = [];
  const focusMeshes: THREE.Object3D[] = [];
  // The other picked pieces: the pinned piece's outline and wash.
  for (const pick of focus?.previewing ? [] : focus?.picked ?? []) {
    if (!selectedIds.includes(pick.runId) || focusId(pick) === focusId(pinned)) continue;
    const proxy = segmentProxy(pick);
    if (!proxy) continue;
    focusMeshes.push(proxy);
    const wash = new THREE.Mesh(proxy.geometry, FOCUS_OVERLAY_MATERIAL);
    wash.name = `${proxy.name}-wash`;
    wash.renderOrder = 900;
    layer.add(wash);
  }
  for (const id of selectedIds) {
    const run = ductRunMeshes(sceneState.root, id);
    if (pinned?.runId === id && (run.length || domainOf(pinned) !== "duct")) {
      // The pinned piece: a thick violet outline and a violet wash over its surface, instead of the run's outline,
      // and a ring round each of its ends.
      const proxy = segmentProxy(pinned);
      if (proxy) {
        focusMeshes.push(proxy);
        const wash = new THREE.Mesh(proxy.geometry, FOCUS_OVERLAY_MATERIAL);
        wash.name = `${proxy.name}-wash`;
        wash.renderOrder = 900;
        layer.add(wash);
        const rings = endRings(pinned);
        if (rings) {
          rings.renderOrder = 901;
          layer.add(rings);
          focusMeshes.push(rings);
        }
        continue;
      }
    }
    const proxy = run.length ? null : buildProxy(id);
    if (proxy) selectionMeshes.push(proxy);
    else selectionMeshes.push(...run);
  }
  const hovered = focus?.hovered && selectedIds.includes(focus.hovered.runId) && focusId(focus.hovered) !== focusId(pinned)
    ? focus.hovered : null;
  const hoverMeshes: THREE.Object3D[] = [];
  if (hovered) {
    const proxy = segmentProxy(hovered);
    if (proxy) hoverMeshes.push(proxy);
  } else if (hoveredId && !selectedIds.includes(hoveredId)) {
    // Hover suppressed when the hovered element is already selected (reference).
    const run = ductRunMeshes(sceneState.root, hoveredId);
    const proxy = run.length ? null : buildProxy(hoveredId);
    if (proxy) hoverMeshes.push(proxy);
    else hoverMeshes.push(...run);
  }
  // The unit panel's network pointing at a stretch: a sky wash over it (stronger when pinned), outlined as hovered.
  const outlined: string[] = [];
  const network = focus?.network;
  const stretches = network ? [
    ...(network.pinned ? [{ stretch: network.pinned, pinned: true }] : []),
    ...(network.hovered && network.hovered.key !== network.pinned?.key ? [{ stretch: network.hovered, pinned: false }] : []),
  ] : [];
  for (const { stretch, pinned: held } of stretches) {
    const proxy = focus ? ductStretchProxy(focus.scene, focus.settings, stretch.runId, stretch.fromMm, stretch.toMm, stretch.toEnd) : null;
    if (!proxy) continue;
    layer.add(proxy);
    hoverMeshes.push(proxy);
    const wash = new THREE.Mesh(proxy.geometry, held ? NETWORK_PINNED_MATERIAL : NETWORK_HOVER_MATERIAL);
    wash.name = `${proxy.name}-wash`;
    wash.renderOrder = 900;
    layer.add(wash);
    outlined.push(proxy.name);
  }
  noteNetworkOutlined(outlined);
  postfx.setSelection(selectionMeshes);
  postfx.setHover(hoverMeshes);
  postfx.setFocus(focusMeshes);
}

/** Solid → X-ray → Wire (reference applyStyles): render styles only; the
 * invisible pick mesh keeps raycasting in every mode. */
function applyViewStyle(sceneState: SceneState, style: HybridViewStyle): void {
  const chunk = sceneState.wallChunk;
  if (chunk) {
    chunk.solid.visible = style !== "wire";
    chunk.solid.material = style === "xray" ? chunk.ghostMaterials : chunk.solidMaterials;
    chunk.edges.visible = true;
  }
  sceneState.surfaceLayer.traverse((object) => {
    if (object.name.startsWith("hybrid-room-floor-")) {
      object.visible = style !== "wire";
    } else if (object.name === "hybrid-page-plane") {
      object.visible = style === "solid";
    }
  });
}

/** A run that waits for a turn's release, or is being designed, is drawn this faint. */
const FADED_RUN_OPACITY = 0.25;
const NO_FADED_RUNS: readonly string[] = [];

/**
 * Draw the committed meshes of `faded` faint (and the others as they were):
 * a faded mesh takes clones of its materials, made transparent, and gets its
 * own back when it is shown again (materials are shared between meshes).
 */
function applyFadedHvac(root: THREE.Object3D, faded: ReadonlySet<string>): void {
  root.children.forEach((child) => {
    const elementId = child.userData.hvacElementId as string | undefined;
    if (!elementId) return;
    const fade = faded.has(elementId);
    if (Boolean(child.userData.faded) === fade) return;
    child.userData.faded = fade;
    child.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.material) return;
      if (fade) {
        mesh.userData.unfadedMaterial = mesh.material;
        const faint = (material: THREE.Material) => {
          const clone = material.clone();
          clone.transparent = true;
          clone.opacity = material.opacity * FADED_RUN_OPACITY;
          clone.depthWrite = false;
          return clone;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(faint) : faint(mesh.material);
      } else if (mesh.userData.unfadedMaterial) {
        (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => material.dispose());
        mesh.material = mesh.userData.unfadedMaterial as THREE.Material | THREE.Material[];
        delete mesh.userData.unfadedMaterial;
      }
    });
  });
}

function rebuildPipePreviewLayer(
  sceneState: SceneState,
  draftPipes: readonly HvacElement[] | null,
  editPipe: HvacElement | null,
  committedElements: readonly HvacElement[],
  externalEdits: readonly HvacElement[] | null,
  buildRenderContext: ReturnType<typeof createPipeRenderStateCache>,
  ductSettings?: DuctDesignSettings,
  frozen?: ReadonlySet<string>,
): boolean {
  const { hiddenIds, changed } = updateHybridPipePreviewScene(sceneState.pipePreviewLayer, {
    committedScene: sceneState.hvacScene,
    committed: committedElements,
    drafts: draftPipes,
    edits: [...(externalEdits ?? []), ...(editPipe ? [editPipe] : [])],
    buildRenderContext,
    ductSettings,
    ...(frozen?.size ? { frozen } : {}),
  }, (element, context) => {
    const mesh = buildHvacElementMesh(element, context);
    if (mesh) tuneHvacMesh(mesh);
    return mesh;
  });
  // Committed elements an edit replaces are hidden while it is previewed; true when one is hidden or shown again.
  let shownOrHidden = false;
  sceneState.root.children.forEach((child) => {
    const elementId = child.userData.hvacElementId as string | undefined;
    if (!elementId) return;
    const visible = !hiddenIds.has(elementId);
    if (child.visible !== visible) shownOrHidden = true;
    child.visible = visible;
  });
  if (changed) refreshSceneContentBounds(sceneState);
  return shownOrHidden;
}

export function HybridProjectionLayer({
  width,
  height,
  showGrid = true,
  pageWidthMm,
  pageHeightMm,
  viewportZoom,
  panOffset,
  view,
  interactionElement,
  planSheetRef,
  onControllerReady,
  applyDerivedView,
  onPolarChange,
  interactionViewMode = "isometric",
  activePipeWorkplane,
  onCameraViewChange,
  onViewRotatedChange,
  onPlanChromeShownChange,
  planRulersRef,
  onDebug,
  getViewportMatrix,
  walls,
  wallColorMode = "material",
  rooms,
  symbols,
  objectDefinitions,
  hvacElements,
  pipeEditPreviewElements = null,
  fadedRunIds = NO_FADED_RUNS,
  showPipeEditHandles = true,
  building,
  onWebglUnavailable,
  onWebglAvailable,
  selectedIds,
  hoveredElementId,
  viewStyle,
  onHoverWall,
  onSelectWall,
  onSplitWall,
  onMoveWallNode,
  onMoveWallEdges,
  onBeginHvacMove,
  onCommitPipeRouteEdit,
  pipeToolActive = false,
  onPipePointerDown,
  onPipePointerMove,
  onPipePointerCancel,
  pipeInteractionRef,
}: HybridProjectionLayerProps) {
  const routingSettings = useSmartDrawingStore(state => state.pipeRoutingSettings);
  const ductSettings = useSmartDrawingStore(state => state.ductSettings);
  // The walls ducts pass through (sleeves, fire dampers): a moved wall rebuilds the runs it crosses.
  const ductBuilding = useDuctBuilding();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipeDiagnosticRef = useRef<HTMLPreElement | null>(null);
  const smartDraftingHudRef = useRef<HTMLDivElement | null>(null);
  /** The readout by the pointer while a slab's, roof's or ceiling's handle is dragged. */
  const buildingReadoutRef = useRef<HTMLDivElement | null>(null);
  const rebuildBuildingCoverRef = useRef<((parts: readonly BuildingPart[] | undefined) => void) | null>(null);
  const rebuildBuildingCeilingsRef = useRef<((parts: readonly BuildingPart[] | undefined) => void) | null>(null);
  const buildingHandleDefsRef = useRef<((parts: readonly BuildingPart[], partIds: readonly string[]) => HandleDef3D[]) | null>(null);
  const smartDraftingLabelRef = useRef<HTMLDivElement | null>(null);
  const smartDraftingMetricsRef = useRef<HTMLDivElement | null>(null);
  const smartDraftingHintRef = useRef<HTMLDivElement | null>(null);
  const smartDraftingStatusRef = useRef<HTMLDivElement | null>(null);
  const workplaneGuideRef = useRef<SVGSVGElement | null>(null);
  const sceneStateRef = useRef<SceneState | null>(null);
  const controllerRef = useRef<HybridViewportController | null>(null);
  const requestFrameRef = useRef<(() => void) | null>(null);
  // Kept in a ref: a new callback must not re-create the renderer.
  const onWebglAvailableRef = useRef(onWebglAvailable);
  onWebglAvailableRef.current = onWebglAvailable;
  const [glbLoadRevision, setGlbLoadRevision] = useState(0);
  const [rendererRevision, setRendererRevision] = useState(0);
  const draftPipesRef = useRef<HvacElement[] | null>(null);
  /** A move in progress (or just stored, `held` until the stored elements re-render). */
  const movePreviewRef = useRef<{ elements: readonly HvacElement[]; held: boolean; faded: readonly string[] } | null>(null);
  /** Runs drawn faint while a turned unit's ducts are designed. */
  const fadedRunIdsRef = useRef(fadedRunIds);
  fadedRunIdsRef.current = fadedRunIds;
  const editPipePreviewRef = useRef<HvacElement | null>(null);
  const externalPipeEditsRef = useRef(pipeEditPreviewElements);
  externalPipeEditsRef.current = pipeEditPreviewElements;
  const [buildPreviewRenderContext] = useState(() => createPipeRenderStateCache());
  const routeActiveRef = useRef(false);
  const resetPipePlacementRef = useRef<(() => void) | null>(null);
  const setPipeAnchorRef = useRef<((point: PipePlacementPoint | null) => void) | null>(null);
  const previewRebuildFrameRef = useRef<number | null>(null);
  const hvacElementsRef = useRef(hvacElements);
  hvacElementsRef.current = hvacElements;
  // The drawing as the 3D view has it, by id (the handover's plan colours read it).
  const elementByIdRef = useRef<(id: string) => HvacElement | undefined>(() => undefined);
  const elementIndex = useMemo(() => new Map(hvacElements.map((element) => [element.id, element] as const)), [hvacElements]);
  elementByIdRef.current = (id) => elementIndex.get(id);
  // The handover's copies for the content as it now is, made when the page is idle after a rebuild (planToneMorph).
  const planTonePrepareScheduledRef = useRef(false);
  const schedulePlanTonePrepare = useCallback(() => {
    if (typeof window === "undefined" || planTonePrepareScheduledRef.current) return;
    planTonePrepareScheduledRef.current = true;
    const run = () => {
      planTonePrepareScheduledRef.current = false;
      const sceneState = sceneStateRef.current;
      if (sceneState) preparePlanTone(sceneState);
    };
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number })
      .requestIdleCallback;
    if (idle) idle(run, { timeout: 600 });
    else window.setTimeout(run, 150);
  }, []);
  const ductSettingsRef = useRef(ductSettings);
  ductSettingsRef.current = ductSettings;
  /** Outlines of what is selected and hovered, and of the duct segments in focus (set below). */
  const refreshOutlinesRef = useRef<() => void>(() => undefined);
  const schedulePreviewRebuild = useCallback(() => {
    if (previewRebuildFrameRef.current !== null || typeof window === "undefined") return;
    previewRebuildFrameRef.current = window.requestAnimationFrame(() => {
      previewRebuildFrameRef.current = null;
      const sceneState = sceneStateRef.current;
      if (!sceneState) return;
      const shownOrHidden = rebuildPipePreviewLayer(
        sceneState,
        draftPipesRef.current,
        editPipePreviewRef.current,
        hvacElementsRef.current,
        movePreviewRef.current
          ? [...(externalPipeEditsRef.current ?? []), ...movePreviewRef.current.elements]
          : externalPipeEditsRef.current,
        buildPreviewRenderContext,
        ductSettingsRef.current,
        // A turned unit's ducts wait for the release: left as they are (faint), not re-drawn against the turned unit.
        movePreviewRef.current?.faded.length ? new Set(movePreviewRef.current.faded) : undefined,
      );
      // A turned unit's ducts, waiting for the release (the move) and then being designed: faint. (The handover's
      // copies step aside first: the faint ones are made from, and given back, each part's own material.)
      sceneState.planTone.undress();
      applyFadedHvac(sceneState.root, new Set([...(movePreviewRef.current?.faded ?? []), ...fadedRunIdsRef.current]));
      controllerRef.current?.setContentBounds(sceneState.contentBounds);
      // Outlines are drawn from visible meshes: an element hidden under a preview, or shown again after it, is outlined afresh.
      if (shownOrHidden) refreshOutlinesRef.current();
      requestFrameRef.current?.();
    });
  }, [buildPreviewRenderContext]);
  useEffect(() => { schedulePreviewRebuild(); }, [pipeEditPreviewElements, fadedRunIds, schedulePreviewRebuild]);
  const interactionHandleRef = useRef<HybridPipeInteractionHandle | null>(null);
  if (!interactionHandleRef.current) {
    interactionHandleRef.current = {
      setDraftAnchor: (point) => setPipeAnchorRef.current?.(point),
      setDraftPipes: (elements) => {
        draftPipesRef.current = elements;
        schedulePreviewRebuild();
      },
      setRouteActive: (active) => {
        routeActiveRef.current = active;
        if (!active) resetPipePlacementRef.current?.();
      },
      setMovePreview: (elements, options = {}) => {
        if (elements) movePreviewRef.current = { elements, held: false, faded: options.faded ?? [] };
        else if (options.committed && movePreviewRef.current) movePreviewRef.current = { ...movePreviewRef.current, held: true };
        else movePreviewRef.current = null;
        schedulePreviewRebuild();
      },
    };
  }
  useEffect(() => {
    if (!pipeInteractionRef) return undefined;
    pipeInteractionRef.current = interactionHandleRef.current;
    return () => {
      if (pipeInteractionRef.current === interactionHandleRef.current) {
        pipeInteractionRef.current = null;
      }
    };
  }, [pipeInteractionRef]);
  // Live prop mirrors so the render pump reads current values without re-subscribing.
  const boardRef = useRef({ width, height, viewportZoom, panOffset, blend: view.blend });
  boardRef.current = { width, height, viewportZoom, panOffset, blend: view.blend };
  const onPolarChangeRef = useRef(onPolarChange);
  onPolarChangeRef.current = onPolarChange;
  const interactionViewModeRef = useRef(interactionViewMode);
  interactionViewModeRef.current = interactionViewMode;
  const activePipeWorkplaneRef = useRef(activePipeWorkplane);
  activePipeWorkplaneRef.current = activePipeWorkplane;
  const onCameraViewChangeRef = useRef(onCameraViewChange);
  onCameraViewChangeRef.current = onCameraViewChange;
  const lastCameraViewRef = useRef<HybridCameraView>("plan");
  const onViewRotatedChangeRef = useRef(onViewRotatedChange);
  onViewRotatedChangeRef.current = onViewRotatedChange;
  const lastViewRotatedRef = useRef(false);
  const onPlanChromeShownChangeRef = useRef(onPlanChromeShownChange);
  onPlanChromeShownChangeRef.current = onPlanChromeShownChange;
  const lastPlanChromeShownRef = useRef(true);
  const planRulersRefRef = useRef(planRulersRef);
  planRulersRefRef.current = planRulersRef;
  const onDebugRef = useRef(onDebug);
  onDebugRef.current = onDebug;
  const getViewportMatrixRef = useRef(getViewportMatrix);
  getViewportMatrixRef.current = getViewportMatrix;
  const planSheetRefRef = useRef(planSheetRef);
  planSheetRefRef.current = planSheetRef;
  const onControllerReadyRef = useRef(onControllerReady);
  onControllerReadyRef.current = onControllerReady;
  const applyDerivedViewRef = useRef(applyDerivedView);
  applyDerivedViewRef.current = applyDerivedView;
  const wallsRef = useRef(walls);
  wallsRef.current = walls;
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const buildingPartsRef = useRef<readonly BuildingPart[]>(building?.parts ?? []);
  buildingPartsRef.current = building?.parts ?? [];
  const buildingHvacRef = useRef<readonly HvacElement[]>(building?.hvacElements ?? []);
  buildingHvacRef.current = building?.hvacElements ?? [];
  const onCommitBuildingEditRef = useRef(building?.onCommit);
  onCommitBuildingEditRef.current = building?.onCommit;
  const selectedIdsRef = useRef(selectedIds ?? []);
  selectedIdsRef.current = selectedIds ?? [];
  const hoveredRef = useRef(hoveredElementId ?? null);
  hoveredRef.current = hoveredElementId ?? null;
  refreshOutlinesRef.current = () => {
    const sceneState = sceneStateRef.current;
    if (!sceneState) return;
    const { hovered, pinned, picked, preview } = useDuctSegmentUiStore.getState();
    const network = useDuctNetworkFocusStore.getState();
    refreshOutlineProxies(sceneState, wallsRef.current, selectedIdsRef.current, hoveredRef.current, {
      scene: hvacElementsRef.current, settings: ductSettingsRef.current, hovered, pinned, picked, previewing: Boolean(preview),
      network: { hovered: network.hovered, pinned: network.pinned },
    });
    requestFrameRef.current?.();
  };
  const viewStyleRef = useRef<HybridViewStyle>(viewStyle ?? "solid");
  viewStyleRef.current = viewStyle ?? "solid";
  const onHoverWallRef = useRef(onHoverWall);
  onHoverWallRef.current = onHoverWall;
  const onSelectWallRef = useRef(onSelectWall);
  onSelectWallRef.current = onSelectWall;
  const onSplitWallRef = useRef(onSplitWall);
  onSplitWallRef.current = onSplitWall;
  const onMoveWallNodeRef = useRef(onMoveWallNode);
  onMoveWallNodeRef.current = onMoveWallNode;
  const onMoveWallEdgesRef = useRef(onMoveWallEdges);
  onMoveWallEdgesRef.current = onMoveWallEdges;
  const onBeginHvacMoveRef = useRef(onBeginHvacMove);
  onBeginHvacMoveRef.current = onBeginHvacMove;
  const onCommitPipeRouteEditRef = useRef(onCommitPipeRouteEdit);
  onCommitPipeRouteEditRef.current = onCommitPipeRouteEdit;
  const pipeToolActiveRef = useRef(pipeToolActive);
  pipeToolActiveRef.current = pipeToolActive;
  const onPipePointerDownRef = useRef(onPipePointerDown);
  onPipePointerDownRef.current = onPipePointerDown;
  const onPipePointerMoveRef = useRef(onPipePointerMove);
  onPipePointerMoveRef.current = onPipePointerMove;
  const onPipePointerCancelRef = useRef(onPipePointerCancel);
  onPipePointerCancelRef.current = onPipePointerCancel;
  const objectDefinitionsById = useMemo(
    () => new Map(objectDefinitions.map((definition) => [definition.id, definition])),
    [objectDefinitions],
  );
  const hvacModelUrlKey = useMemo(
    () => getUniqueHvacModelUrls(hvacElements).join("\u0000"),
    [hvacElements],
  );

  useEffect(() => {
    if (!hvacModelUrlKey) return;
    let active = true;
    hvacModelUrlKey.split("\u0000").forEach((url) => {
      preloadGlb(url, () => {
        if (!active) return;
        setGlbLoadRevision((revision) => revision + 1);
      });
    });
    return () => {
      active = false;
    };
  }, [hvacModelUrlKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !interactionElement) return;

    let sceneState: SceneState;
    try {
      sceneState = createSceneState(canvas, (id) => elementByIdRef.current(id));
    } catch {
      onWebglUnavailable?.();
      return undefined;
    }
    canvas.style.visibility = "";
    sceneStateRef.current = sceneState;
    onWebglAvailableRef.current?.();
    if (draftPipesRef.current) schedulePreviewRebuild();

    const controller = new HybridViewportController();
    controllerRef.current = controller;
    controller.attach(
      interactionElement,
      Math.max(1, boardRef.current.width),
      Math.max(1, boardRef.current.height),
    );
    // Outline composer (reference postfx): needs the live camera.
    try {
      sceneState.postfx = new HybridPostFX(
        sceneState.renderer,
        sceneState.scene,
        controller.camera,
      );
    } catch {
      sceneState.postfx = null; // plain render fallback
    }

    let renderingDisabled = false;
    // Set when the browser gives a lost context back: the renderer is re-created on it, so this effect's cleanup
    // must not force that same context lost again (the canvas has one context, shared by old and new renderer).
    let restoringContext = false;
    const resetPlanSheet = (): void => {
      const rulers = planRulersRefRef.current?.current ?? null;
      if (rulers) rulers.style.opacity = "";
      const sheet = planSheetRefRef.current?.current ?? null;
      if (!sheet) return;
      sheet.style.transform = "";
      sheet.style.opacity = "";
      sheet.style.pointerEvents = "";
      sheet.style.willChange = "";
      sheet.inert = false;
    };
    const disableWebgl = (error?: unknown): void => {
      if (renderingDisabled) return;
      renderingDisabled = true;
      if (raf !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(raf);
        raf = null;
      }
      canvas.style.visibility = "hidden";
      resetPlanSheet();
      if (error) {
        console.error("Hybrid WebGL renderer disabled; using the 2D plan fallback.", error);
      }
      onWebglUnavailable?.();
    };
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      disableWebgl();
    };
    const handleContextRestored = () => {
      if (!renderingDisabled) return;
      restoringContext = true;
      setRendererRevision((revision) => revision + 1);
    };
    canvas.addEventListener("webglcontextlost", handleContextLost, false);
    canvas.addEventListener("webglcontextrestored", handleContextRestored, false);

    // ── 3D wall picking / selection / micro-edit handles ──────────────────
    // LMB is unclaimed while the 3D view is engaged (the plan sheet is
    // pointer-events:none and camera-controls binds only MMB/RMB), so the
    // reference practice applies: tools own LMB. Handles hit-test FIRST in
    // screen space, then the invisible pick mesh resolves wall ids from the
    // per-vertex entityIndex attribute.
    const raycaster = new THREE.Raycaster();
    const pickState: {
      pointerId: number | null;
      downX: number;
      downY: number;
      downHandled: boolean;
      /** Corner-handle drag (endpoint node move, weld-on-drop). */
      drag: { nodeId: string; handleId: string; anchors: Array<[number, number]> } | null;
      /** Wall body drag (translate the whole selected wall(s)). */
      bodyDrag: {
        edgeIds: string[];
        downModel: { x: number; y: number };
        active: boolean;
        pressedId: string;
      } | null;
      pipeDrag: {
        elementId: string;
        nodeIndex: number;
        handleId: string;
        protectedIndexes: Set<number>;
        originalNodes: PipeRouteNode3D[];
        currentNodes: PipeRouteNode3D[];
        drag: FrozenDragContext;
        lastPointer: { clientX: number; clientY: number; pointerId: number };
      } | null;
      pipePressedId: string | null;
      /** Where on the pressed pipe (model mm): a click pins the card of a refrigerant line's piece there. */
      pipePressedModel: { x: number; y: number; z: number } | null;
      /** A press on a duct run: a click selects it, or (selected) pins the card of the segment under it. */
      ductPressed: DuctHit3D | null;
      /** A Shift-press on a unit or terminal: a click adds it to the selection or takes it out. */
      equipmentPressed: string | null;
      /** A press on a slab, roof or ceiling (nothing else under the pointer): a click selects it. */
      buildingPressed: string | null;
      /** A slab's, roof's or ceiling's handle being dragged (its level, pitch, overhang, a corner, an edge, the whole part). */
      buildingDrag: {
        drag: FrozenDragContext; handle: BuildingHandle; part: BuildingPart; result: BuildingDragResult | null;
        /** A ceiling's level carried through the canvas (ceilingDragBus.ts): begun there, its hearing, stored by Enter. */
        carry?: { unsubscribe: () => void; finished: boolean; inMove: boolean };
      } | null;
      lastModel: { x: number; y: number } | null;
      ghost: THREE.LineSegments | null;
      ghostBody: THREE.Object3D | null;
      /** Original footprint corners of the moved wall(s) (leader-line anchors). */
      leaderAnchors: Array<[number, number]>;
      ghostLeaders: THREE.LineSegments | null;
    } = {
      pointerId: null,
      downX: 0,
      downY: 0,
      downHandled: false,
      drag: null,
      bodyDrag: null,
      pipeDrag: null,
      pipePressedId: null,
      pipePressedModel: null,
      ductPressed: null,
      equipmentPressed: null,
      buildingPressed: null,
      buildingDrag: null,
      lastModel: null,
      ghost: null,
      ghostBody: null,
      leaderAnchors: [],
      ghostLeaders: null,
    };
    const BODY_GHOST_MATERIAL = new THREE.MeshBasicMaterial({
      color: 0x4f8cff,
      transparent: true,
      opacity: 0.3,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    // Dashed leader lines from each original corner to its moved preview corner
    // (dash sizes are refreshed per drag frame to stay ~screen-consistent).
    const LEADER_MATERIAL = new THREE.LineDashedMaterial({
      color: 0x2f6fe0,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      dashSize: 60,
      gapSize: 40,
    });

    const hostPoint = (e: PointerEvent): { x: number; y: number } | null => {
      const rect = interactionElement.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (pickState.pointerId !== e.pointerId
        && (x < 0 || y < 0 || x > rect.width || y > rect.height)) return null;
      return { x, y };
    };
    const viewportSize = () => ({
      width: Math.max(1, boardRef.current.width),
      height: Math.max(1, boardRef.current.height),
    });
    const worldToHostScreen = (world: THREE.Vector3): { x: number; y: number } => {
      controller.camera.updateMatrixWorld();
      return projectWorldToScreen(world, controller.camera, viewportSize());
    };
    const modelToWorldPoint = (p: readonly [number, number, number]): THREE.Vector3 =>
      modelPointToWorld({ x: p[0], y: p[1] }, p[2]);
    // The pipe editor's own controls, and floating controls over the view (a gap's reconnect chip, the picks bar).
    const isPipeEditorTarget = (target: EventTarget | null): boolean => target instanceof Element
      && Boolean(target.closest('[data-pipe-edit-gizmo], [data-testid="pipe-editing-tools"], [data-hvac-overlay-ui]'));
    const paintWorkplaneGuide = (): void => {
      const guide = workplaneGuideRef.current;
      const plane = activePipeWorkplaneRef.current;
      if (!guide) return;
      if (!plane || !pipeToolActiveRef.current || controller.isTransitioning) {
        guide.style.display = "none";
        return;
      }
      const worldPerPixel = (controller.camera.right - controller.camera.left)
        / Math.max(1, boardRef.current.width) / Math.max(1e-9, controller.camera.zoom);
      const extent = 80 * worldPerPixel;
      const project = (u: number, v: number, n = 0) => worldToHostScreen(plane.origin.clone()
        .addScaledVector(plane.xAxis, u * extent)
        .addScaledVector(plane.yAxis, v * extent)
        .addScaledVector(plane.normal, n * extent));
      const origin = project(0, 0);
      const corners = [project(-1, -1), project(1, -1), project(1, 1), project(-1, 1)];
      if (![origin, ...corners].every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
        guide.style.display = "none";
        return;
      }
      guide.querySelector("polygon")?.setAttribute("points", corners.map((point) => `${point.x},${point.y}`).join(" "));
      const axes = { u: project(1.25, 0), v: project(0, 1.25), n: project(0, 0, 0.9) };
      for (const [axis, tip] of Object.entries(axes)) {
        const line = guide.querySelector(`[data-guide-axis="${axis}"]`);
        line?.setAttribute("x1", String(origin.x));
        line?.setAttribute("y1", String(origin.y));
        line?.setAttribute("x2", String(tip.x));
        line?.setAttribute("y2", String(tip.y));
        const label = guide.querySelector(`[data-guide-label="${axis}"]`);
        label?.setAttribute("x", String(tip.x + 6));
        label?.setAttribute("y", String(tip.y - 6));
        if (label) label.textContent = axis === "n" && Math.hypot(tip.x - origin.x, tip.y - origin.y) < 8
          ? "N (depth)" : axis.toUpperCase();
      }
      guide.style.display = "block";
    };

    const pipePlacementState: {
      lockedPlane: PipeDrawingPlane | null;
      lastCommittedWorld: THREE.Vector3 | null;
      pointerId: number | null;
    } = {
      lockedPlane: null,
      lastCommittedWorld: null,
      pointerId: null,
    };
    setPipeAnchorRef.current = (point) => {
      pipePlacementState.lastCommittedWorld = point ? modelPointToWorld(point, point.z ?? useSmartDrawingStore.getState().pipeRoutingSettings.defaultPipeElevationMm) : null;
    };
    const pipeSnapManager = new SnapManager();
    const draftingAnnouncementIntervalMs = 1_000;
    let lastAnnouncedDraftingStatus = "";
    let lastAnnouncedDraftingLabel = "";
    let lastDraftingAnnouncementAt = Number.NEGATIVE_INFINITY;
    let pendingDraftingAnnouncement: { status: string; label: string } | null = null;
    let draftingAnnouncementTimer: number | null = null;
    const publishDraftingAnnouncement = (status: string, label: string): void => {
      const liveRegion = smartDraftingStatusRef.current;
      if (liveRegion && status !== lastAnnouncedDraftingStatus) {
        liveRegion.textContent = status;
        lastAnnouncedDraftingStatus = status;
      }
      lastAnnouncedDraftingLabel = label;
      lastDraftingAnnouncementAt = performance.now();
    };
    const queueDraftingAnnouncement = (status: string, label: string): void => {
      const now = performance.now();
      const semanticContextChanged = label !== lastAnnouncedDraftingLabel;
      const remainingDelay = draftingAnnouncementIntervalMs - (now - lastDraftingAnnouncementAt);
      pendingDraftingAnnouncement = { status, label };
      if (semanticContextChanged || remainingDelay <= 0) {
        if (draftingAnnouncementTimer !== null) {
          window.clearTimeout(draftingAnnouncementTimer);
          draftingAnnouncementTimer = null;
        }
        const pending = pendingDraftingAnnouncement;
        pendingDraftingAnnouncement = null;
        publishDraftingAnnouncement(pending.status, pending.label);
        return;
      }
      if (draftingAnnouncementTimer !== null) return;
      draftingAnnouncementTimer = window.setTimeout(() => {
        draftingAnnouncementTimer = null;
        const pending = pendingDraftingAnnouncement;
        pendingDraftingAnnouncement = null;
        if (pending) publishDraftingAnnouncement(pending.status, pending.label);
      }, Math.max(0, remainingDelay));
    };
    const hideSmartDraftingHud = (): void => {
      const draftingHud = smartDraftingHudRef.current;
      if (draftingHud) draftingHud.style.display = "none";
      if (draftingAnnouncementTimer !== null) {
        window.clearTimeout(draftingAnnouncementTimer);
        draftingAnnouncementTimer = null;
      }
      pendingDraftingAnnouncement = null;
      const liveRegion = smartDraftingStatusRef.current;
      if (liveRegion) liveRegion.textContent = "";
      lastAnnouncedDraftingStatus = "";
      lastAnnouncedDraftingLabel = "";
      lastDraftingAnnouncementAt = Number.NEGATIVE_INFINITY;
    };
    const resetPipePlacement = (): void => {
      pipePlacementState.lockedPlane = null;
      pipePlacementState.lastCommittedWorld = null;
      pipePlacementState.pointerId = null;
      pipeSnapManager.reset();
      const diagnostic = pipeDiagnosticRef.current;
      if (diagnostic) diagnostic.style.display = "none";
      hideSmartDraftingHud();
    };
    resetPipePlacementRef.current = resetPipePlacement;

    const objectAncestry = (object: THREE.Object3D): THREE.Object3D[] => {
      const result: THREE.Object3D[] = [];
      let current: THREE.Object3D | null = object;
      while (current && current !== sceneState.root) {
        result.push(current);
        current = current.parent;
      }
      return result;
    };

    const raycastDrawingSurface = (ray: THREE.Ray): DrawingSurfaceHit | null => {
      const s = sceneStateRef.current;
      if (!s) return null;
      raycaster.ray.copy(ray);
      raycaster.near = 0;
      raycaster.far = Number.POSITIVE_INFINITY;
      const hits = raycaster.intersectObject(s.root, true);
      for (const hit of hits) {
        if (!(hit.object instanceof THREE.Mesh) || !hit.face) continue;
        const ancestry = objectAncestry(hit.object);
        const names = ancestry.map((object) => object.name);
        if (names.some((name) => name === "hybrid-wall-pick")) continue;
        const hvacRoot = ancestry.find((object) => object.name.startsWith("hvac-"));
        const hvacType = hvacRoot?.userData.hvacElementType as string | undefined;
        if (hvacType === "refrigerant-pipe" || hvacType === "refrigerant-pipe-pair" || hvacType === "condensate-pipe") {
          continue;
        }
        const kind: DrawingSurfaceHit["kind"] | null = names.some(
          (name) => name === "hybrid-page-plane" || name.startsWith("hybrid-room-floor-"),
        )
          ? "floor"
          : names.some((name) => name === "hybrid-wall-solid" || name.startsWith("hybrid-openings-"))
            ? "wall"
            : hvacRoot
              ? "equipment-face"
              : null;
        if (!kind) continue;
        const normal = hit.face.normal
          .clone()
          .applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld))
          .normalize();
        const xAxisHint = new THREE.Vector3(1, 0, 0)
          .transformDirection(hit.object.matrixWorld)
          .normalize();
        return {
          id: `${kind}:${hvacRoot?.name ?? (hit.object.name || hit.object.uuid)}`,
          kind,
          point: hit.point.clone(),
          normal,
          xAxisHint,
        };
      }
      return null;
    };

    const pipeSnapBundleByCandidateId = new Map<string, RefrigerantPipeBundleConnection>();
    const pipeSnapCandidates = (
      canvasPoint: THREE.Vector2,
    ): PipeSnapCandidate[] => {
      const result: PipeSnapCandidate[] = [];
      const viewport = viewportSize();
      pipeSnapBundleByCandidateId.clear();
      const elements = hvacElementsRef.current;
      const typeById = new Map(elements.map((element) => [element.id, element.type]));
      getRefrigerantPipeBundleSnapTargets(elements).forEach((target, index) => {
        const world = modelPointToWorld(target.point, target.elevationMm);
        const cameraPoint = world.clone().applyMatrix4(controller.camera.matrixWorldInverse);
        const projected = world.clone().project(controller.camera);
        if (cameraPoint.z >= 0 || projected.z < -1 || projected.z > 1) return;
        const sourceType = target.sourceElementId
          ? typeById.get(target.sourceElementId)
          : undefined;
        const kind: PipeSnapCandidate["kind"] = target.connectionKind === "unit-port"
          ? "equipment-port"
          : sourceType === "refrigerant-branch-kit" || sourceType === "accessory"
            ? "fitting"
            : "pipe-endpoint";
        const id = `bundle:${target.sourceElementId ?? "anonymous"}:${target.terminalRole ?? index}`;
        const candidate: PipeSnapCandidate = {
          id,
          kind,
          point: world,
          screenDistancePx: worldPointScreenDistance(
            world,
            canvasPoint,
            controller.camera,
            viewport,
          ),
        };
        result.push(candidate);
        pipeSnapBundleByCandidateId.set(id, target);
      });
      const pipeSpecs = elements.flatMap((element) => (
        element.type === "refrigerant-pipe"
          ? [{ element, spec: resolveRefrigerantPipeSpec(element.properties, elements) }]
          : []
      ));
      const bundleCounts = new Map<string, number>();
      pipeSpecs.forEach(({ spec }) => {
        if (spec.bundleId) bundleCounts.set(spec.bundleId, (bundleCounts.get(spec.bundleId) ?? 0) + 1);
      });
      pipeSpecs.forEach(({ element, spec }) => {
        if (spec.bundleId && (bundleCounts.get(spec.bundleId) ?? 0) > 1) return;
        const route3d = readPipeRouteNodes3d(element);
        const nodes = route3d.length >= 2
          ? route3d
          : spec.routePoints.map((point) => ({
              ...point,
              z: element.elevation + spec.outerDiameterMm / 2,
            }));
        if (nodes.length < 2) return;
        [0, nodes.length - 1].forEach((nodeIndex, endpointIndex) => {
          const node = nodes[nodeIndex]!;
          const adjacent = nodes[nodeIndex === 0 ? 1 : nodeIndex - 1]!;
          const dx = node.x - adjacent.x;
          const dy = node.y - adjacent.y;
          const length = Math.hypot(dx, dy) || 1;
          const direction = { x: dx / length, y: dy / length };
          const target: RefrigerantPipeBundleConnection = {
            point: { x: node.x, y: node.y },
            gasPoint: { x: node.x, y: node.y },
            liquidPoint: { x: node.x, y: node.y },
            gasFieldPoint: { x: node.x, y: node.y },
            liquidFieldPoint: { x: node.x, y: node.y },
            gasOuterDiameterMm: spec.outerDiameterMm,
            liquidOuterDiameterMm: spec.outerDiameterMm,
            gasDirection: direction,
            liquidDirection: direction,
            direction,
            elevationMm: node.z,
            gasElevationMm: node.z,
            liquidElevationMm: node.z,
            connectionKind: "field-pipe",
            guideReference: spec.lineKind,
            sourceElementId: element.id,
          };
          const world = modelPointToWorld(target.point, target.elevationMm);
          const cameraPoint = world.clone().applyMatrix4(controller.camera.matrixWorldInverse);
          const projected = world.clone().project(controller.camera);
          if (cameraPoint.z >= 0 || projected.z < -1 || projected.z > 1) return;
          const id = `single:${element.id}:${endpointIndex === 0 ? "start" : "end"}`;
          result.push({
            id,
            kind: "pipe-endpoint",
            point: world,
            screenDistancePx: worldPointScreenDistance(
              world,
              canvasPoint,
              controller.camera,
              viewport,
            ),
          });
          pipeSnapBundleByCandidateId.set(id, target);
        });
      });
      return result;
    };

    const managedSnapType = (kind: PipeSnapCandidate["kind"]): SnapType => {
      switch (kind) {
        case "fitting":
          return "branch-outlet";
        case "guide":
          return "pipe-centreline";
        case "surface":
          return "wall-face";
        case "construction-plane":
          return "level";
        default:
          return kind;
      }
    };

    const managedSnapMessage = (candidate: PipeSnapCandidate): string => {
      const target = pipeSnapBundleByCandidateId.get(candidate.id);
      const source = target?.sourceElementId
        ? hvacElementsRef.current.find((element) => element.id === target.sourceElementId)
        : undefined;
      const role = target?.terminalRole?.replaceAll("-", " ");
      if (source) {
        return role ? `${source.label} ${role}` : source.label;
      }
      switch (candidate.kind) {
        case "equipment-port":
          return "Equipment port";
        case "pipe-endpoint":
          return "Pipe endpoint";
        case "fitting":
          return "Fitting connection";
        case "guide":
          return "Pipe centreline";
        case "surface":
          return "Surface";
        case "construction-plane":
          return "Construction plane";
      }
    };

    const toManagedSnapCandidate = (
      candidate: PipeSnapCandidate,
      isValid = true,
    ): SnapCandidate => {
      const target = pipeSnapBundleByCandidateId.get(candidate.id);
      return {
        id: candidate.id,
        type: managedSnapType(candidate.kind),
        worldPoint: candidate.point,
        screenDistancePx: candidate.screenDistancePx,
        targetEntityId: target?.sourceElementId,
        message: managedSnapMessage(candidate),
        isValid,
        metadata: {
          pipeSnapKind: candidate.kind,
          terminalRole: target?.terminalRole,
        },
      };
    };

    const writePipeDiagnostic = (
      e: PointerEvent,
      plane: PipeDrawingPlane,
      rawWorld: THREE.Vector3,
      snappedWorld: THREE.Vector3,
      ray: THREE.Ray,
      constraint: string,
      snap: PipeSnapCandidate | null,
    ): void => {
      const diagnostic = pipeDiagnosticRef.current;
      if (!diagnostic || !pipeProjectionDebugEnabled()) return;
      const rect = canvas.getBoundingClientRect();
      const coordinates = getPointerNDC(e.clientX, e.clientY, rect);
      const fmt = (value: THREE.Vector3 | THREE.Vector2) => value
        .toArray()
        .map((component) => component.toFixed(3))
        .join(", ");
      diagnostic.style.display = "block";
      diagnostic.textContent = [
        `client: ${e.clientX.toFixed(1)}, ${e.clientY.toFixed(1)}`,
        `canvas: ${fmt(coordinates.canvas)}  ndc: ${fmt(coordinates.ndc)}`,
        `ray.o: ${fmt(ray.origin)}  ray.d: ${fmt(ray.direction)}`,
        `plane: ${plane.kind} / ${plane.id}  n: ${fmt(plane.normal)}`,
        `raw: ${fmt(rawWorld)}`,
        `snapped: ${fmt(snappedWorld)}${snap ? ` (${snap.kind}:${snap.id})` : ""}`,
        `constraint: ${constraint}`,
      ].join("\n");
    };

    const updateSmartDraftingHud = (
      e: PointerEvent,
      plane: PipeDrawingPlane,
      constraint: PipeAxisConstraint,
      currentWorld: THREE.Vector3,
      snap: PipeSnapCandidate | null,
      snapMessage?: string,
    ): void => {
      const hud = smartDraftingHudRef.current;
      const anchorWorld = pipePlacementState.lastCommittedWorld;
      if (!hud || !anchorWorld) {
        if (hud) hud.style.display = "none";
        return;
      }
      const anchor = worldPointToModel(anchorWorld);
      const current = worldPointToModel(currentWorld);
      const feedback = buildSmartDraftingFeedback({
        anchor,
        current,
        workplaneKind: plane.kind,
        axisConstraint: constraint,
        snap: snap
          ? {
              kind: snap.kind,
              message: snapMessage,
            }
          : null,
      });
      if (smartDraftingLabelRef.current) {
        smartDraftingLabelRef.current.textContent = feedback.nearCursor.label;
      }
      if (smartDraftingMetricsRef.current) {
        smartDraftingMetricsRef.current.textContent = feedback.nearCursor.metrics;
      }
      if (smartDraftingHintRef.current) {
        smartDraftingHintRef.current.textContent = feedback.nearCursor.hint;
      }
      queueDraftingAnnouncement(feedback.ariaLabel, feedback.label);

      const rect = canvas.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const estimatedWidth = 288;
      const estimatedHeight = 78;
      const left = Math.max(
        12,
        Math.min(pointerX + 18, Math.max(12, rect.width - estimatedWidth - 12)),
      );
      const preferredTop = pointerY + 18;
      const desiredTop = preferredTop + estimatedHeight <= rect.height - 12
        ? preferredTop
        : pointerY - estimatedHeight - 18;
      const top = Math.max(
        12,
        Math.min(desiredTop, Math.max(12, rect.height - estimatedHeight - 12)),
      );
      hud.style.left = `${left}px`;
      hud.style.top = `${top}px`;
      hud.style.display = "block";
    };

    const showPipeProjectionUnavailable = (e: PointerEvent): void => {
      const hud = smartDraftingHudRef.current;
      if (!hud) return;
      if (smartDraftingLabelRef.current) smartDraftingLabelRef.current.textContent = "Projection unavailable";
      if (smartDraftingMetricsRef.current) smartDraftingMetricsRef.current.textContent = "Plane or axis is nearly edge-on";
      if (smartDraftingHintRef.current) smartDraftingHintRef.current.textContent = "Change the view or use numeric coordinates";
      const rect = canvas.getBoundingClientRect();
      hud.style.left = `${Math.max(12, Math.min(e.clientX - rect.left + 18, rect.width - 300))}px`;
      hud.style.top = `${Math.max(12, Math.min(e.clientY - rect.top + 18, rect.height - 90))}px`;
      hud.style.display = "block";
      queueDraftingAnnouncement("Plane or axis is nearly edge-on. Change the view or use numeric coordinates.", "Projection unavailable");
    };

    const resolvePipePointer = (
      e: PointerEvent,
      lockPlane: boolean,
    ): { point: PipePlacementPoint; world: THREE.Vector3; plane: PipeDrawingPlane } | null => {
      const rect = canvas.getBoundingClientRect();
      const coordinates = getPointerNDC(e.clientX, e.clientY, rect);
      const ray = createPointerRay(coordinates.ndc, controller.camera);
      const surfaceHit = pipePlacementState.lockedPlane ? null : raycastDrawingSurface(ray);
      const fallbackZ = pipePlacementState.lastCommittedWorld?.z ?? 0;
      const plane = resolveActiveDrawingPlane({
        camera: controller.camera,
        explicitPlane: activePipeWorkplaneRef.current,
        lockedPlane: pipePlacementState.lockedPlane,
        surfaceHit,
        viewMode: interactionViewModeRef.current,
        anchor: pipePlacementState.lastCommittedWorld,
        fallbackOrigin: new THREE.Vector3(0, 0, fallbackZ),
      });
      const axisRequested = Boolean(pipePlacementState.lastCommittedWorld && (e.ctrlKey || e.metaKey));
      const axisHit = axisRequested ? intersectPointerRayWithAxis(
        ray,
        pipePlacementState.lastCommittedWorld!,
        new THREE.Vector3(0, 0, 1),
      ) : null;
      const projection = axisRequested
        ? axisHit ? { ray, rawWorldPoint: axisHit } : null
        : projectPointerToDrawingPlane(
        e.clientX,
        e.clientY,
        rect,
        controller.camera,
        plane,
      );
      if (!projection) {
        pipeSnapManager.reset();
        showPipeProjectionUnavailable(e);
        return null;
      }
      let constrained = projection.rawWorldPoint;
      let constraint: PipeAxisConstraint = "none";
      const drawingSettings = useSmartDrawingStore.getState();
      const constrainInPlane = (point: THREE.Vector3): THREE.Vector3 => {
        const anchor = pipePlacementState.lastCommittedWorld;
        if (!anchor) return point;
        const delta = point.clone().sub(anchor);
        const local = constrainPipeDraftDelta({ x: delta.dot(plane.xAxis), y: delta.dot(plane.yAxis) }, {
          angleMode: drawingSettings.refrigerantPipeAngleMode,
          material: drawingSettings.refrigerantPipeDrawMode,
          shift: e.shiftKey, alt: e.altKey,
        });
        if (!local) return point;
        return anchor.clone().addScaledVector(plane.xAxis, local.x).addScaledVector(plane.yAxis, local.y)
          .addScaledVector(plane.normal, delta.dot(plane.normal));
      };
      if (axisRequested) {
        constraint = "world-z";
      } else if (pipePlacementState.lastCommittedWorld) {
        constrained = constrainInPlane(constrained);
        const delta = constrained.clone().sub(pipePlacementState.lastCommittedWorld);
        const angleConstrained = !e.altKey && (e.shiftKey || resolvePipeDraftAngleMode(
          drawingSettings.refrigerantPipeAngleMode, drawingSettings.refrigerantPipeDrawMode,
        ) !== "free");
        if (angleConstrained && Math.abs(delta.dot(plane.normal)) <= 0.25 && delta.lengthSq() > 1e-6) {
          if (Math.abs(delta.dot(plane.yAxis)) <= 1e-6) constraint = "local-x";
          else if (Math.abs(delta.dot(plane.xAxis)) <= 1e-6) constraint = "local-y";
        }
      }
      const rawSnapCandidates = pipeSnapCandidates(coordinates.canvas);
      const rawCandidateById = new Map(
        rawSnapCandidates.map((candidate) => [candidate.id, candidate]),
      );
      const snappingDisabled = e.altKey || e.ctrlKey || e.metaKey;
      if (snappingDisabled) pipeSnapManager.reset();
      const snapResolution = snappingDisabled
        ? {
            point: constrained.clone(),
            candidate: null,
          }
        : pipeSnapManager.resolve(
            constrained,
            rawSnapCandidates.map((candidate) => toManagedSnapCandidate(
              candidate,
              (!activePipeWorkplaneRef.current && !pipePlacementState.lockedPlane
                || pointSatisfiesPipeDrawingPlane(candidate.point, plane))
              && constrainInPlane(candidate.point).distanceTo(candidate.point) <= 0.25
              && (!pipePlacementState.lastCommittedWorld
              || pointSatisfiesPipeAxisConstraint(
                pipePlacementState.lastCommittedWorld,
                candidate.point,
                constraint,
                plane,
              )),
            )),
          );
      const snappedCandidate = snapResolution.candidate
        ? rawCandidateById.get(snapResolution.candidate.id) ?? null
        : null;
      if (lockPlane && !pipePlacementState.lockedPlane) {
        pipePlacementState.lockedPlane = createDrawingPlane(
          `${plane.id}:anchor`,
          plane.kind,
          snapResolution.point,
          plane.normal,
          plane.xAxis,
        );
      }
      writePipeDiagnostic(
        e,
        plane,
        projection.rawWorldPoint,
        snapResolution.point,
        projection.ray,
        constraint,
        snappedCandidate,
      );
      updateSmartDraftingHud(
        e,
        plane,
        constraint,
        snapResolution.point,
        snappedCandidate,
        snapResolution.candidate?.message,
      );
      const model = worldPointToModel(snapResolution.point);
      return {
        point: {
          x: model.x,
          y: model.y,
          z: model.z,
          snapTarget: snappedCandidate
            ? pipeSnapBundleByCandidateId.get(snappedCandidate.id)
            : undefined,
        },
        world: snapResolution.point,
        plane,
      };
    };

    /** The slab, roof or ceiling under the pointer (its meshes, not its lines), nearest first. */
    const raycastBuildingPart = (point: { x: number; y: number }): string | null => {
      const s = sceneStateRef.current;
      if (!s || !s.buildingLayer.children.length) return null;
      const { width: w, height: h } = viewportSize();
      raycaster.setFromCamera(new THREE.Vector2((point.x / w) * 2 - 1, 1 - (point.y / h) * 2), controller.camera);
      for (const hit of raycaster.intersectObject(s.buildingLayer, true)) {
        if (!(hit.object instanceof THREE.Mesh) || !hit.object.visible) continue;
        const id = hit.object.userData.buildingPartId as string | undefined;
        if (id) return id;
      }
      return null;
    };

    const raycastWallId = (point: { x: number; y: number }): string | null => {
      const s = sceneStateRef.current;
      if (!s?.wallChunk) return null;
      const { width: w, height: h } = viewportSize();
      raycaster.setFromCamera(
        new THREE.Vector2((point.x / w) * 2 - 1, 1 - (point.y / h) * 2),
        controller.camera,
      );
      const hits = raycaster.intersectObject(s.wallChunk.pick, false);
      const wallIds = new Set(wallsRef.current.map((wall) => wall.id));
      return resolveWallHitId(hits, s.wallChunk.entityIds, wallIds);
    };

    /**
     * The pipe under the pointer (refrigerant or drain; drain runs are selectable in 3D too, their edit handles live
     * there) and where on it. Pipe picking never consumes architecture/equipment hits: only the visible pipe roots are
     * tested, so detailed casings, ducts and wall triangles are not on every hover, and a hidden committed preview is
     * not selectable.
     */
    const raycastPipeHit = (point: { x: number; y: number }): PipeHit3D | null => {
      const s = sceneStateRef.current;
      if (!s) return null;
      const { width: w, height: h } = viewportSize();
      raycaster.setFromCamera(
        new THREE.Vector2((point.x / w) * 2 - 1, 1 - (point.y / h) * 2),
        controller.camera,
      );
      return raycastPipe(raycaster, s.root);
    };

    /** A unit, terminal or gully under the pointer (its nearest surface), as the move picks it. */
    const raycastEquipment = (point: { x: number; y: number }): { elementId: string; model: { x: number; y: number; z: number }; distance: number } | null => {
      const s = sceneStateRef.current;
      if (!s) return null;
      const { width: w, height: h } = viewportSize();
      raycaster.setFromCamera(new THREE.Vector2((point.x / w) * 2 - 1, 1 - (point.y / h) * 2), controller.camera);
      const bodies = s.root.children.filter((object) => {
        const type = object.userData.hvacElementType as string | undefined;
        return object.visible && Boolean(type) && !NOT_EQUIPMENT_3D.has(type!);
      });
      for (const hit of raycaster.intersectObjects(bodies, true)) {
        let node: THREE.Object3D | null = hit.object;
        while (node && node.parent !== s.root) node = node.parent;
        const elementId = node?.userData.hvacElementId as string | undefined;
        if (!elementId) continue;
        const local = s.root.worldToLocal(hit.point.clone());
        return { elementId, model: { x: local.x, y: local.y, z: local.z }, distance: hit.distance };
      }
      return null;
    };
    /**
     * Arm a move of what was pressed: the drag runs on this view's own surface (plan / iso / 3D: level; front:
     * XZ; side: YZ) through the point grabbed, so the item stays under the cursor.
     */
    const beginHvacMove3D = (e: PointerEvent, pressedId: string, model: { x: number; y: number; z: number }, onClick?: () => void): boolean => {
      const begin = onBeginHvacMoveRef.current;
      if (!begin) return false;
      const policy = resolveViewManipulationPolicy(interactionViewModeRef.current);
      const surface: HybridPipeConstraintKey = policy.defaultDragPlane === "xz" || policy.defaultDragPlane === "yz" ? policy.defaultDragPlane : "xy";
      const rect = interactionElement.getBoundingClientRect();
      const anchorWorld = modelToWorldPoint([model.x, model.y, model.z]);
      const drag = beginDrag(
        { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId },
        { camera: controller.camera, viewport: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, viewMode: interactionViewModeRef.current },
        { anchorWorld, constraint: pipeTransformConstraint(surface, anchorWorld) },
      );
      if (!drag) return false;
      return begin({
        pressedId, clientX: e.clientX, clientY: e.clientY, onClick,
        axes: { x: surface !== "yz", y: surface !== "xz", z: surface !== "xy" },
        resolve: (clientX, clientY) => {
          const solved = updateDrag(drag, { clientX, clientY, pointerId: e.pointerId });
          if (!solved) return null;
          const at = worldPointToModel(solved.worldPoint);
          return { x: at.x, y: at.y, z: at.z };
        },
      });
    };

    const raycastDuct = (point: { x: number; y: number }): DuctHit3D | null => {
      const s = sceneStateRef.current;
      if (!s) return null;
      const { width: w, height: h } = viewportSize();
      raycaster.setFromCamera(
        new THREE.Vector2((point.x / w) * 2 - 1, 1 - (point.y / h) * 2),
        controller.camera,
      );
      return raycastDuctRun(raycaster, s.root);
    };
    /** The piece of a selected run under the pointer in 3D, a duct's or a refrigerant line's (or none): the same focus the plan writes. */
    const setSegmentHover = (focus: DuctSegmentFocus | null): void => {
      const store = useDuctSegmentUiStore.getState();
      if (focus || store.hovered?.view === "3d") store.setHovered(focus);
    };

    const GHOST_MATERIAL_3D = new THREE.LineBasicMaterial({
      color: 0x4f8cff,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const removeGhost = (): void => {
      const s = sceneStateRef.current;
      if (pickState.ghost && s) {
        s.viewBasis.remove(pickState.ghost);
        pickState.ghost.geometry.dispose();
      }
      pickState.ghost = null;
    };
    const updateGhost = (model: { x: number; y: number }): void => {
      const s = sceneStateRef.current;
      if (!s || !pickState.drag) return;
      const anchors = pickState.drag.anchors;
      if (!pickState.ghost) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(anchors.length * 6), 3)
          .setUsage(THREE.DynamicDrawUsage));
        pickState.ghost = new THREE.LineSegments(geometry, GHOST_MATERIAL_3D);
        pickState.ghost.renderOrder = 890;
        pickState.ghost.frustumCulled = false;
        s.viewBasis.add(pickState.ghost);
      }
      const positions = pickState.ghost.geometry.getAttribute("position") as THREE.BufferAttribute;
      anchors.forEach(([ax, ay], i) => {
        positions.setXYZ(i * 2, ax, ay, 5);
        positions.setXYZ(i * 2 + 1, model.x, model.y, 5);
      });
      positions.needsUpdate = true;
    };

    // Body-drag ghost: a translucent copy of the moved wall(s) (triangles +
    // node wedges) that follows the cursor delta, PLUS dashed leader lines from
    // every original footprint corner to its moved preview corner. The real
    // move commits on drop.
    const buildBodyGhost = (edgeIds: string[]): void => {
      const s = sceneStateRef.current;
      if (!s?.wallChunk) return;
      const targets = new Set<string>();
      const anchors: Array<[number, number]> = [];
      for (const id of edgeIds) {
        targets.add(id);
        const wall = wallsRef.current.find((candidate) => candidate.id === id);
        if (!wall) continue;
        if (wall.graph) {
          targets.add(wall.graph.a);
          targets.add(wall.graph.b);
        }
        // The four solved footprint corners (stamped into interior/exterior
        // lines by the mirror) are the natural leader anchors.
        anchors.push(
          [wall.interiorLine.start.x, wall.interiorLine.start.y],
          [wall.interiorLine.end.x, wall.interiorLine.end.y],
          [wall.exteriorLine.start.x, wall.exteriorLine.start.y],
          [wall.exteriorLine.end.x, wall.exteriorLine.end.y],
        );
      }
      const geometry = extractEntityTriangles(
        s.wallChunk.pick.geometry,
        s.wallChunk.entityIds,
        targets,
      );
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, BODY_GHOST_MATERIAL);
      mesh.renderOrder = 895;
      mesh.frustumCulled = false;
      s.viewBasis.add(mesh);
      pickState.ghostBody = mesh;

      pickState.leaderAnchors = anchors;
      const leaderGeometry = new THREE.BufferGeometry();
      leaderGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(anchors.length * 6), 3)
        .setUsage(THREE.DynamicDrawUsage));
      leaderGeometry.setAttribute("lineDistance", new THREE.BufferAttribute(new Float32Array(anchors.length * 2), 1)
        .setUsage(THREE.DynamicDrawUsage));
      const leaders = new THREE.LineSegments(leaderGeometry, LEADER_MATERIAL);
      leaders.renderOrder = 896;
      leaders.frustumCulled = false;
      s.viewBasis.add(leaders);
      pickState.ghostLeaders = leaders;
    };
    const updateBodyGhost = (delta: { x: number; y: number }): void => {
      if (pickState.ghostBody) pickState.ghostBody.position.set(delta.x, delta.y, 0);
      const leaders = pickState.ghostLeaders;
      if (!leaders) return;
      const anchors = pickState.leaderAnchors;
      const positions = leaders.geometry.getAttribute("position") as THREE.BufferAttribute;
      const distances = leaders.geometry.getAttribute("lineDistance") as THREE.BufferAttribute;
      const length = Math.hypot(delta.x, delta.y);
      anchors.forEach(([ax, ay], i) => {
        // original corner → moved preview corner (both on the wall base plane)
        positions.setXYZ(i * 2, ax, ay, 6);
        positions.setXYZ(i * 2 + 1, ax + delta.x, ay + delta.y, 6);
        distances.setX(i * 2, i * length);
        distances.setX(i * 2 + 1, (i + 1) * length);
      });
      positions.needsUpdate = true;
      distances.needsUpdate = true;
      // Keep the dash cadence roughly screen-consistent across zoom.
      const mmPerPx = 1 / Math.max(controller.camera.zoom, 1e-9);
      LEADER_MATERIAL.dashSize = 8 * mmPerPx;
      LEADER_MATERIAL.gapSize = 5 * mmPerPx;
    };
    const removeBodyGhost = (): void => {
      const s = sceneStateRef.current;
      if (pickState.ghostBody && s) {
        s.viewBasis.remove(pickState.ghostBody);
        (pickState.ghostBody as THREE.Mesh).geometry?.dispose();
      }
      pickState.ghostBody = null;
      if (pickState.ghostLeaders && s) {
        s.viewBasis.remove(pickState.ghostLeaders);
        pickState.ghostLeaders.geometry.dispose();
      }
      pickState.ghostLeaders = null;
      pickState.leaderAnchors = [];
    };

    let activePipeConstraintKey: HybridPipeConstraintKey = "free";
    const beginPipeDragProjection = (
      pointer: { clientX: number; clientY: number; pointerId: number },
      anchorModel: PipeRouteNode3D,
      constraintKey: HybridPipeConstraintKey,
    ): FrozenDragContext | null => {
      const rect = interactionElement.getBoundingClientRect();
      const anchorWorld = modelToWorldPoint([anchorModel.x, anchorModel.y, anchorModel.z]);
      return beginDrag(
        pointer,
        {
          camera: controller.camera,
          viewport: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          },
          viewMode: interactionViewModeRef.current,
          activeWorkplane: activePipeWorkplaneRef.current,
        },
        {
          anchorWorld,
          constraint: pipeTransformConstraint(constraintKey, anchorWorld),
        },
      );
    };

    const beginPipeVertexDrag = (handle: HandleDef3D, e: PointerEvent): boolean => {
      if (handle.editTarget?.kind !== "pipeVertex") return false;
      if (!onCommitPipeRouteEditRef.current) return false;
      const element = hvacElementsRef.current.find((candidate) => candidate.id === handle.entityId);
      if (!element || !isRefrigerantPipeElementType(element.type)) return false;
      // Handles, previews and final validation must share one canonical route
      // resolver, including the legacy route's elevation fallback.
      const nodes = editablePipeNodes(element);
      const nodeIndex = handle.editTarget.nodeIndex;
      const anchor = nodes[nodeIndex];
      if (!anchor) return false;
      const protection = resolvePipeEndpointProtection(element, hvacElementsRef.current);
      const protectedIndexes = getProtectedPipeNodeIndexes(
        nodes.length,
        protection.start,
        protection.end,
      );
      if (protectedIndexes.has(nodeIndex)) return false;
      const pointer = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId };
      const constraintKey = e.ctrlKey || e.metaKey
        ? resolveHybridPipeConstraintKey(e)
        : activePipeConstraintKey;
      const drag = beginPipeDragProjection(pointer, anchor, constraintKey);
      if (!drag) return false;
      pickState.pipeDrag = {
        elementId: element.id,
        nodeIndex,
        handleId: handle.id,
        protectedIndexes,
        originalNodes: nodes.map((node) => ({ ...node })),
        currentNodes: nodes.map((node) => ({ ...node })),
        drag,
        lastPointer: pointer,
      };
      editPipePreviewRef.current = withHybridPipeEditPreview(element, nodes);
      schedulePreviewRebuild();
      return true;
    };

    const rebasePipeVertexDrag = (constraintKey: HybridPipeConstraintKey): void => {
      const current = pickState.pipeDrag;
      if (!current) return;
      const anchor = current.currentNodes[current.nodeIndex];
      if (!anchor) return;
      const drag = beginPipeDragProjection(current.lastPointer, anchor, constraintKey);
      if (!drag) return;
      current.drag = drag;
      activePipeConstraintKey = constraintKey;
    };

    const updatePipeVertexDrag = (e: PointerEvent): boolean => {
      const current = pickState.pipeDrag;
      if (!current) return false;
      current.lastPointer = {
        clientX: e.clientX,
        clientY: e.clientY,
        pointerId: e.pointerId,
      };
      const update = updateDrag(current.drag, current.lastPointer);
      if (!update) {
        showPipeProjectionUnavailable(e);
        return true;
      }
      hideSmartDraftingHud();
      const modelPoint = worldPointToModel(update.worldPoint);
      current.currentNodes = moveEditablePipeNode(
        current.currentNodes,
        current.nodeIndex,
        { x: modelPoint.x, y: modelPoint.y, z: modelPoint.z },
        current.protectedIndexes,
      );
      const activeNode = current.currentNodes[current.nodeIndex];
      const sceneState = sceneStateRef.current;
      if (activeNode && sceneState) {
        sceneState.handleLayer.setDefs(
          sceneState.handleLayer.getDefs().map((definition) =>
            definition.id === current.handleId
              ? { ...definition, p: [activeNode.x, activeNode.y, activeNode.z] }
              : definition,
          ),
        );
      }
      const element = hvacElementsRef.current.find(
        (candidate) => candidate.id === current.elementId,
      );
      if (element) {
        editPipePreviewRef.current = withHybridPipeEditPreview(element, current.currentNodes);
        schedulePreviewRebuild();
      }
      return true;
    };

    const restorePipeDragHandle = (drag: NonNullable<typeof pickState.pipeDrag>): void => {
      const original = drag.originalNodes[drag.nodeIndex];
      const sceneState = sceneStateRef.current;
      if (!original || !sceneState) return;
      sceneState.handleLayer.setDefs(sceneState.handleLayer.getDefs().map((definition) =>
        definition.id === drag.handleId
          ? { ...definition, p: [original.x, original.y, original.z] }
          : definition,
      ));
    };

    /** The readout by the pointer while a building handle is dragged ("Pitch 32.5°", "Ceiling 2650 · void 285 mm"). */
    const showBuildingReadout = (text: string | null, clientX = 0, clientY = 0): void => {
      const readout = buildingReadoutRef.current;
      if (!readout) return;
      if (!text) {
        readout.style.display = "none";
        return;
      }
      const rect = interactionElement.getBoundingClientRect();
      readout.textContent = text;
      readout.style.display = "block";
      readout.style.left = `${clientX - rect.left + 16}px`;
      readout.style.top = `${clientY - rect.top + 16}px`;
    };
    /** The handles of the parts selected, as the handle layer draws them (a part being dragged: as dragged). */
    const buildingHandleDefs = (parts: readonly BuildingPart[], partIds: readonly string[]): HandleDef3D[] => {
      const selectedParts = parts.filter((part) => partIds.includes(part.id));
      if (selectedParts.length !== 1) return [];
      const resolved = resolveBuilding(parts, wallsRef.current, roomsRef.current);
      return buildingHandles(selectedParts[0]!, resolved).map((handle): HandleDef3D => ({
        id: `bld:${handle.id}`,
        kind: handle.kind === "corner" ? "endpoint" : handle.kind === "edge" ? "midpointInsert" : handle.kind === "move" ? "pipeVertex" : "level",
        p: [handle.point.x, handle.point.y, handle.point.z],
        entityId: handle.partId,
        editTarget: { kind: "building", handleId: handle.id },
      }));
    };
    /** Arm a building handle's drag: on the view's own surface for a corner, edge, move or overhang; up and down for a level or pitch. */
    const beginBuildingHandleDrag = (definition: HandleDef3D, e: PointerEvent): boolean => {
      const target = definition.editTarget;
      if (target?.kind !== "building") return false;
      const parts = buildingPartsRef.current;
      const part = parts.find((candidate) => candidate.id === definition.entityId);
      if (!part) return false;
      const spec = buildingHandles(part, resolveBuilding(parts, wallsRef.current, roomsRef.current)).find((handle) => handle.id === target.handleId);
      if (!spec) return false;
      const anchorWorld = modelToWorldPoint([spec.point.x, spec.point.y, spec.point.z]);
      const policy = resolveViewManipulationPolicy(interactionViewModeRef.current);
      const surface: HybridPipeConstraintKey = policy.defaultDragPlane === "xz" || policy.defaultDragPlane === "yz" ? policy.defaultDragPlane : "xy";
      const constraint: TransformConstraint = spec.motion === "vertical"
        ? { kind: "axis", origin: anchorWorld.clone(), direction: new THREE.Vector3(0, 0, 1) }
        : pipeTransformConstraint(surface, anchorWorld);
      const rect = interactionElement.getBoundingClientRect();
      const drag = beginDrag(
        { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId },
        { camera: controller.camera, viewport: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, viewMode: interactionViewModeRef.current },
        { anchorWorld, constraint },
      );
      if (!drag) return false;
      pickState.buildingDrag = { drag, handle: spec, part, result: null };
      return true;
    };
    const updateBuildingHandleDrag = (e: PointerEvent): void => {
      const current = pickState.buildingDrag;
      if (!current) return;
      const solved = updateDrag(current.drag, { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId });
      if (!solved) return;
      const now = worldPointToModel(solved.worldPoint);
      const parts = buildingPartsRef.current;
      const walls = wallsRef.current;
      const rooms = roomsRef.current;
      const result = applyHandleDrag(current.part, current.handle, {
        start: current.handle.point, now: { x: now.x, y: now.y, z: now.z }, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey,
      }, {
        snapPoints: buildingSnapPoints(walls, rooms),
        snapMm: 12 / Math.max(controller.camera.zoom, 1e-9),
        levels: snapLevels({
          wallTops: walls.map((wall) => (wall.properties3D?.baseElevation ?? 0) + (wall.properties3D?.height ?? 0)),
          faces: buildingHvacRef.current.filter((element) => element.type === "ceiling-cassette-ac" || element.type === "diffuser" || element.type === "return-grille").map((element) => element.elevation),
          parts: parts.filter((part) => part.id !== current.part.id),
        }),
      });
      if (!result) return;
      if (current.carry?.finished) return;
      // A ceiling's level carries what sits on it (ceilingDragBus.ts): the canvas previews its units and services and
      // says how far it may go (a number typed while dragging sets it); the ceiling is drawn at that level, the canvas's
      // readout in place of this one.
      const askedLevel = current.part.kind === "ceiling" && current.handle.kind === "level" ? ceilingLevelOf(result.updates) : null;
      if (askedLevel !== null && !current.carry) {
        ceilingDrag({ phase: "begin", partId: current.part.id, levelMm: ceilingLevelOf(current.part) ?? askedLevel, client: { x: e.clientX, y: e.clientY }, source: "drag" });
        const carry = { finished: false, inMove: false, unsubscribe: () => undefined as void };
        carry.unsubscribe = subscribeCeilingDrag((state) => {
          const now = pickState.buildingDrag;
          if (!now || now.carry !== carry || !state || state.partId !== now.part.id) return;
          if (state.finished) {
            // Stored by Enter: the drag is over but for its release.
            carry.finished = true;
            showBuildingReadout(null);
            return;
          }
          // (A number typed: the level is drawn here; the pointer's own moves draw theirs below.)
          if (!carry.inMove && now.result && ceilingLevelOf(now.result.updates) !== state.levelMm) {
            drawBuildingDraft(now, { ...now.result, updates: { ...now.result.updates, levelMm: state.levelMm } as Partial<BuildingPart> });
          }
        });
        current.carry = carry;
      }
      if (current.carry) current.carry.inMove = true;
      const carried = askedLevel !== null
        ? ceilingDrag({ phase: "move", partId: current.part.id, levelMm: askedLevel, client: { x: e.clientX, y: e.clientY } })
        : null;
      if (current.carry) current.carry.inMove = false;
      if (carried?.finished) return;
      const updates = carried ? { ...result.updates, levelMm: carried.levelMm } : result.updates;
      drawBuildingDraft(current, carried ? { ...result, updates } : result, carried ? null : { x: e.clientX, y: e.clientY });
    };
    /** The part drawn as the drag has it (and its handles), and, given the pointer, the drag's own readout. */
    const drawBuildingDraft = (current: NonNullable<typeof pickState.buildingDrag>, result: BuildingDragResult, readoutAt: { x: number; y: number } | null = null): void => {
      const parts = buildingPartsRef.current;
      const walls = wallsRef.current;
      const rooms = roomsRef.current;
      const updates = result.updates;
      current.result = result;
      const draft = parts.map((part) => (part.id === current.part.id ? (normalizeBuildingPart({ ...part, ...updates, id: part.id, kind: part.kind }) ?? part) : part));
      if (current.part.kind === "ceiling") rebuildBuildingCeilingsRef.current?.(draft);
      else rebuildBuildingCoverRef.current?.(draft);
      // The void under the part as dragged, where a level changes it.
      let readout = result.readout;
      if (current.handle.kind === "level" && current.part.kind !== "roof") {
        const at = envelopeAt(resolveBuilding(draft, walls, rooms), { x: current.handle.point.x, y: current.handle.point.y });
        if (at.ceilingTopMm !== null && at.structureMm !== null) readout += ` · void ${Math.round(at.structureMm - at.ceilingTopMm)} mm`;
      }
      if (readoutAt) showBuildingReadout(readout, readoutAt.x, readoutAt.y);
      else showBuildingReadout(null);
      const s = sceneStateRef.current;
      if (s) {
        const others = s.handleLayer.getDefs().filter((definition) => definition.editTarget?.kind !== "building");
        const moved = buildingHandleDefs(draft, [current.part.id]).map((definition) => (definition.id === `bld:${current.handle.id}` ? { ...definition, state: "active" as const } : definition));
        s.handleLayer.setDefs([...others, ...moved]);
      }
      request();
    };
    /** Let go: the change as one undo (walls follow), or (cancelled) the part as it was. */
    const finishBuildingHandleDrag = (commit: boolean): void => {
      const current = pickState.buildingDrag;
      if (!current) return;
      pickState.buildingDrag = null;
      showBuildingReadout(null);
      current.carry?.unsubscribe();
      const s = sceneStateRef.current;
      const carriedLevel = current.part.kind === "ceiling" && current.handle.kind === "level" && current.result ? ceilingLevelOf(current.result.updates) : null;
      if (current.carry?.finished) {
        // (Enter stored it: the canvas has nothing more to do; the handles come from the stored part.)
        ceilingDrag({ phase: "end", partId: current.part.id, levelMm: carriedLevel ?? 0 });
        rebuildBuildingCeilingsRef.current?.(buildingPartsRef.current);
        if (s) s.handleLayer.setDefs([...s.handleLayer.getDefs().filter((definition) => definition.editTarget?.kind !== "building"), ...buildingHandleDefs(buildingPartsRef.current, selectedIdsRef.current)]);
      } else if (current.result && carriedLevel !== null) {
        // The canvas stores the ceiling with what it carries (one undo), or drops its preview.
        ceilingDrag({ phase: commit && changesPart(current.part, current.result.updates) ? "end" : "cancel", partId: current.part.id, levelMm: carriedLevel });
        if (!commit || !changesPart(current.part, current.result.updates)) {
          rebuildBuildingCeilingsRef.current?.(buildingPartsRef.current);
          if (s) s.handleLayer.setDefs([...s.handleLayer.getDefs().filter((definition) => definition.editTarget?.kind !== "building"), ...buildingHandleDefs(buildingPartsRef.current, selectedIdsRef.current)]);
        }
      } else if (commit && current.result && changesPart(current.part, current.result.updates)) {
        onCommitBuildingEditRef.current?.(current.part.id, current.result.updates, current.result.label);
      } else {
        const parts = buildingPartsRef.current;
        if (current.part.kind === "ceiling") rebuildBuildingCeilingsRef.current?.(parts);
        else rebuildBuildingCoverRef.current?.(parts);
        if (s) {
          const others = s.handleLayer.getDefs().filter((definition) => definition.editTarget?.kind !== "building");
          s.handleLayer.setDefs([...others, ...buildingHandleDefs(parts, selectedIdsRef.current)]);
        }
      }
      s?.handleLayer.setState("", "idle");
      request();
    };
    buildingHandleDefsRef.current = buildingHandleDefs;

    // ---- Drawing a slab, roof or ceiling zone in 3D, on the level it will sit at ----
    let buildingDrawCursor: { point: Point2D; snapped: boolean } | null = null;
    const buildingDraftGroup = (): THREE.Group | null => {
      const s = sceneStateRef.current;
      if (!s) return null;
      let group = s.revealLayer.getObjectByName("hybrid-building-draft") as THREE.Group | undefined;
      if (!group) {
        group = new THREE.Group();
        group.name = "hybrid-building-draft";
        group.renderOrder = 890;
        s.revealLayer.add(group);
      }
      return group;
    };
    const clearBuildingDraft = (): void => {
      const group = sceneStateRef.current?.revealLayer.getObjectByName("hybrid-building-draft");
      if (!group) return;
      [...group.children].forEach((child) => {
        group.remove(child);
        disposeObject(child);
      });
    };
    /** The pointer on the drawing's level (raw), and snapped to a building corner within 12 px (Shift: square). */
    const buildingDrawPoint = (e: PointerEvent): { point: Point2D; snapped: boolean; raw: Point2D } | null => {
      const draw = useBuildingDrawStore.getState();
      if (!draw.kind) return null;
      const level = buildingDrawLevel(draw.kind);
      const rect = interactionElement.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2), controller.camera);
      const hit = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -level), new THREE.Vector3());
      if (!hit) return null;
      const model = worldPointToModel(hit);
      const host = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      let best: { point: Point2D; d: number } | null = null;
      for (const candidate of buildingSnapPoints(wallsRef.current, roomsRef.current)) {
        const screen = worldToHostScreen(modelToWorldPoint([candidate.x, candidate.y, level]));
        const d = Math.hypot(screen.x - host.x, screen.y - host.y);
        if (d <= 12 && (!best || d < best.d)) best = { point: { x: candidate.x, y: candidate.y }, d };
      }
      const raw = { x: model.x, y: model.y };
      if (best) return { point: best.point, snapped: true, raw };
      const previous = draw.points[draw.points.length - 1] ?? null;
      const square = snapCorner(raw, [], 0, previous, e.shiftKey);
      return { point: square.point, snapped: false, raw };
    };
    const paintBuildingDraft = (): void => {
      const draw = useBuildingDrawStore.getState();
      const group = buildingDraftGroup();
      clearBuildingDraft();
      if (!draw.kind || !group) {
        request();
        return;
      }
      const level = buildingDrawLevel(draw.kind) + 5;
      const color = draw.kind === "roof" ? 0xb5532e : draw.kind === "slab" ? 0x57534e : 0x0284c7;
      const material = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
      const lines = (points: number[], name: string) => {
        if (points.length < 6) return;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
        const segments = new THREE.LineSegments(geometry, material);
        segments.name = name;
        segments.renderOrder = 890;
        group.add(segments);
      };
      const ringSegments = (ring: readonly Point2D[], z: number, closed: boolean): number[] => {
        const out: number[] = [];
        for (let i = 0; i + 1 < ring.length + (closed ? 1 : 0); i += 1) {
          const a = ring[i]!;
          const b = ring[(i + 1) % ring.length]!;
          out.push(a.x, a.y, z, b.x, b.y, z);
        }
        return out;
      };
      if (draw.shape === "rooms") {
        const chosen = roomsRef.current.filter((room) => draw.roomIds.includes(room.id));
        lines(chosen.flatMap((room) => ringSegments(room.vertices, level, true)), "building-draft-rooms");
      } else {
        const cursor = buildingDrawCursor?.point ?? null;
        const ring = draw.shape === "rect"
          ? (draw.points.length && cursor ? rectangleCorners(draw.points[0]!, cursor) : [])
          : (cursor ? [...draw.points, cursor] : [...draw.points]);
        lines(ringSegments(ring, level, ring.length >= 3), "building-draft-outline");
        // A roof forms as it is drawn: its ridges and hips at their heights.
        if (draw.kind === "roof" && ring.length >= 3) {
          const parts = buildingPartsRef.current;
          const part = newPart("roof", { kind: "drawn", points: ring }, parts, wallsRef.current, roomsRef.current);
          if (part.kind === "roof") {
            const roof = roofGeometry({ ...part, wallPlateMm: level - 5 }, [ring]);
            const top = roof.verticalDepthMm;
            const points: number[] = [];
            for (const line of roof.lines) {
              const face = roof.faces[line.faces[0] ?? -1];
              if (!face) continue;
              points.push(line.a.x, line.a.y, planeZ(face.plane, line.a) + top, line.b.x, line.b.y, planeZ(face.plane, line.b) + top);
            }
            lines(points, "building-draft-roof");
          }
        }
        // The cursor: a ring, white-filled when it sits on a building corner.
        if (cursor) {
          const r = 9 / Math.max(controller.camera.zoom, 1e-9);
          const circle: number[] = [];
          for (let k = 0; k < 16; k += 1) {
            const a0 = (k / 16) * Math.PI * 2;
            const a1 = ((k + 1) / 16) * Math.PI * 2;
            circle.push(cursor.x + r * Math.cos(a0), cursor.y + r * Math.sin(a0), level, cursor.x + r * Math.cos(a1), cursor.y + r * Math.sin(a1), level);
          }
          if (buildingDrawCursor?.snapped) circle.push(cursor.x - r * 0.6, cursor.y, level, cursor.x + r * 0.6, cursor.y, level, cursor.x, cursor.y - r * 0.6, level, cursor.x, cursor.y + r * 0.6, level);
          lines(circle, "building-draft-cursor");
        }
      }
      request();
    };
    const handleBuildingDrawDown = (e: PointerEvent): void => {
      const draw = useBuildingDrawStore.getState();
      if (!draw.kind) return;
      const at = buildingDrawPoint(e);
      if (!at) return;
      if (draw.shape === "rooms") {
        // The room under the pointer itself (a corner snap would sit on a room's edge).
        const room = roomsRef.current.find((candidate) => candidate.vertices.length >= 3 && pointInPolygon(at.raw, roomPolygon(candidate)));
        if (room) draw.toggleRoom(room.id);
        return;
      }
      if (draw.shape === "rect") {
        if (!draw.points.length) draw.setPoints([at.point]);
        else {
          const a = draw.points[0]!;
          if (Math.abs(at.point.x - a.x) < 50 || Math.abs(at.point.y - a.y) < 50) return;
          buildingDrawCursor = null;
          finishBuildingDraw({ kind: "drawn", points: rectangleCorners(a, at.point) });
        }
        return;
      }
      const first = draw.points[0];
      if (first && draw.points.length >= 3) {
        const level = buildingDrawLevel(draw.kind);
        const a = worldToHostScreen(modelToWorldPoint([first.x, first.y, level]));
        const b = worldToHostScreen(modelToWorldPoint([at.point.x, at.point.y, level]));
        if (Math.hypot(a.x - b.x, a.y - b.y) <= 12) {
          buildingDrawCursor = null;
          finishBuildingDraw({ kind: "drawn", points: draw.points });
          return;
        }
      }
      const last = draw.points[draw.points.length - 1];
      if (last && Math.hypot(at.point.x - last.x, at.point.y - last.y) < 20) return;
      draw.setPoints([...draw.points, at.point]);
    };
    const unsubscribeBuildingDraw = useBuildingDrawStore.subscribe((state, previous) => {
      if (!state.kind) {
        buildingDrawCursor = null;
        if (previous.kind) {
          clearBuildingDraft();
          request();
        }
        return;
      }
      if (state.points !== previous.points || state.roomIds !== previous.roomIds || state.shape !== previous.shape || state.kind !== previous.kind) paintBuildingDraft();
    });
    const handleBuildingDrawDoubleClick = (): void => {
      if (useBuildingDrawStore.getState().kind && !controller.isFlatView(FLAT_SHEET_POLAR)) finishBuildingDrawShape();
    };
    interactionElement.addEventListener("dblclick", handleBuildingDrawDoubleClick);

    const processPointerMove3D = (e: PointerEvent): void => {
      if (pickState.pointerId !== null && pickState.pointerId !== e.pointerId) return;
      if (pickState.buildingDrag) {
        updateBuildingHandleDrag(e);
        return;
      }
      const s = sceneStateRef.current;
      if (!s || controller.isTransitioning
        || (controller.isFlatView(FLAT_SHEET_POLAR)
          && !(activePipeWorkplaneRef.current && pipeToolActiveRef.current))) {
        hideSmartDraftingHud();
        return;
      }
      if (pickState.pipeDrag) {
        updatePipeVertexDrag(e);
        request();
        return;
      }
      if (useBuildingDrawStore.getState().kind) {
        // MMB/RMB still turn and pan the view; the pointer otherwise shows the next corner.
        if ((e.buttons & 6) !== 0) return;
        buildingDrawCursor = buildingDrawPoint(e);
        paintBuildingDraft();
        return;
      }
      if (pipeToolActiveRef.current) {
        // MMB/RMB remain camera navigation; LMB/hover belong to the pipe tool.
        if ((e.buttons & 6) !== 0) {
          hideSmartDraftingHud();
          return;
        }
        const resolved = resolvePipePointer(e, false);
        if (resolved) onPipePointerMoveRef.current?.(resolved.point);
        return;
      }
      const point = hostPoint(e);
      if (!point) return;
      if (pickState.drag) {
        const hit = controller.screenToPlane(point.x, point.y);
        if (hit) {
          const model = worldPointToModel(hit);
          pickState.lastModel = { x: model.x, y: model.y };
          updateGhost(pickState.lastModel);
          request();
        }
        return;
      }
      if (pickState.bodyDrag) {
        const hit = controller.screenToPlane(point.x, point.y);
        if (!hit) return;
        const model = worldPointToModel(hit);
        pickState.lastModel = { x: model.x, y: model.y };
        const screenMoved = Math.hypot(e.clientX - pickState.downX, e.clientY - pickState.downY);
        if (!pickState.bodyDrag.active && screenMoved > 4) {
          pickState.bodyDrag.active = true;
          buildBodyGhost(pickState.bodyDrag.edgeIds);
        }
        if (pickState.bodyDrag.active) {
          // updateBodyGhost moves the translucent ghost AND rebuilds the
          // dashed leader lines from each original footprint corner to its
          // moved preview corner.
          updateBodyGhost({
            x: model.x - pickState.bodyDrag.downModel.x,
            y: model.y - pickState.bodyDrag.downModel.y,
          });
          request();
        }
        return;
      }
      if (e.buttons !== 0) return; // navigating (pan/orbit) — leave hover alone
      const handle = s.handleLayer.hitTest(point.x, point.y, worldToHostScreen, modelToWorldPoint);
      if (handle) {
        if (s.handleLayer.setState(handle.id, "hover")) request();
        setSegmentHover(null);
        onHoverWallRef.current?.(null);
        return;
      }
      if (s.handleLayer.setState("", "idle")) request();
      const pipe = raycastPipeHit(point);
      const pipeId = pipe?.elementId ?? null;
      const duct = pipeId ? null : raycastDuct(point);
      // A selected run: the piece under the pointer (its card peeks); another run: the run.
      const pieceFocus = pipe && selectedIdsRef.current.includes(pipe.elementId)
        ? (hvacElementsRef.current.find((element) => element.id === pipe.elementId)?.type === "condensate-pipe"
          ? condensateFocusAt(hvacElementsRef.current, pipe.elementId, pipe.model)
          : refrigerantFocusAt(hvacElementsRef.current, pipe.elementId, pipe.model))
        : duct && selectedIdsRef.current.includes(duct.runId)
          ? ductSegmentFocusAt(hvacElementsRef.current, ductSettingsRef.current, duct.runId, duct.model)
          : null;
      if (pieceFocus) {
        setSegmentHover(pieceFocus);
        onHoverWallRef.current?.(null);
        return;
      }
      setSegmentHover(null);
      onHoverWallRef.current?.(pipeId ?? duct?.runId ?? raycastWallId(point));
    };

    const pointerMoves = createHybridPointerMoveQueue(processPointerMove3D);
    const handlePointerMove3D = (ev: Event): void => {
      const e = ev as PointerEvent;
      if (pickState.pointerId !== null && pickState.pointerId !== e.pointerId) return;
      if (pickState.pointerId === null && isPipeEditorTarget(e.target)) return;
      // Decide ownership synchronously, then project/pick only the latest input
      // per frame, independently of the mouse's hardware polling rate.
      if (pickState.pointerId === e.pointerId) {
        // An OS/window boundary can swallow pointerup. A returning mouse with
        // no primary button ends the abandoned edit without committing it.
        if (e.pointerType !== "touch" && (e.buttons & 1) === 0) {
          cancelModelDrag();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
      } else if (e.buttons !== 0 && pipePlacementState.pointerId !== e.pointerId) {
        pointerMoves.cancel();
        hideSmartDraftingHud();
        return;
      }
      pointerMoves.push(e);
    };

    const handlePointerDown3D = (ev: Event): void => {
      const e = ev as PointerEvent;
      pointerMoves.cancel();
      if (pickState.pointerId !== null) return;
      if (isPipeEditorTarget(e.target)) return;
      if (e.button !== 0) {
        if (pipeToolActiveRef.current) hideSmartDraftingHud();
        return;
      }
      const s = sceneStateRef.current;
      if (!s || controller.isTransitioning
        || (controller.isFlatView(FLAT_SHEET_POLAR)
          && !(activePipeWorkplaneRef.current && pipeToolActiveRef.current))) {
        hideSmartDraftingHud();
        return;
      }
      if (pipeToolActiveRef.current) {
        e.preventDefault();
        e.stopPropagation();
        const resolved = resolvePipePointer(e, true);
        if (!resolved) return;
        // preventDefault retains focus on the last numeric field or toolbar
        // button. Return keyboard commands to the drawing after a canvas click.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        pipePlacementState.lastCommittedWorld = resolved.world.clone();
        pipePlacementState.pointerId = e.pointerId;
        interactionElement.setPointerCapture?.(e.pointerId);
        onPipePointerDownRef.current?.(resolved.point);
        request();
        return;
      }
      // Drawing a slab, roof or ceiling zone: the click is a corner (or a room), on the level it will sit at.
      if (useBuildingDrawStore.getState().kind) {
        e.preventDefault();
        e.stopPropagation();
        handleBuildingDrawDown(e);
        return;
      }
      const point = hostPoint(e);
      if (!point) return;
      pickState.downX = e.clientX;
      pickState.downY = e.clientY;
      pickState.downHandled = false;
      pickState.bodyDrag = null;
      pickState.pipePressedId = null;
      pickState.pipePressedModel = null;
      pickState.ductPressed = null;
      pickState.equipmentPressed = null;
      pickState.buildingPressed = null;
      const handle = s.handleLayer.hitTest(point.x, point.y, worldToHostScreen, modelToWorldPoint);
      if (handle) {
        pickState.downHandled = true;
        e.preventDefault();
        e.stopPropagation();
        if (handle.editTarget?.kind === "building") {
          if (beginBuildingHandleDrag(handle, e)) {
            pickState.pointerId = e.pointerId;
            s.handleLayer.setState(handle.id, "active");
            interactionElement.setPointerCapture?.(e.pointerId);
            request();
          }
          return;
        }
        if (beginPipeVertexDrag(handle, e)) {
          pickState.pointerId = e.pointerId;
          s.handleLayer.setState(handle.id, "active");
          interactionElement.setPointerCapture?.(e.pointerId);
          request();
          return;
        }
        if (handle.kind === "pipeVertex") return;
        if (handle.kind === "midpointInsert") {
          onSplitWallRef.current?.(handle.entityId);
          return;
        }
        // Endpoint corner drag (weld-on-drop on release, reference wall.moveNode).
        const anchors: Array<[number, number]> = [];
        for (const wall of wallsRef.current) {
          if (wall.graph?.a === handle.entityId) anchors.push([wall.endPoint.x, wall.endPoint.y]);
          else if (wall.graph?.b === handle.entityId) anchors.push([wall.startPoint.x, wall.startPoint.y]);
        }
        pickState.drag = { nodeId: handle.entityId, handleId: handle.id, anchors };
        pickState.pointerId = e.pointerId;
        pickState.lastModel = null;
        s.handleLayer.setState(handle.id, "active");
        interactionElement.setPointerCapture?.(e.pointerId);
        request();
        return;
      }
      // No handle → press on a wall BODY arms a body-drag-to-move (activates
      // past a 4px threshold; a pure click falls through to select on up).
      const pipeHit = raycastPipeHit(point);
      if (pipeHit) {
        pickState.pointerId = e.pointerId;
        pickState.downHandled = true;
        pickState.pipePressedId = pipeHit.elementId;
        pickState.pipePressedModel = pipeHit.model;
        e.preventDefault();
        e.stopPropagation();
        interactionElement.setPointerCapture?.(e.pointerId);
        return;
      }
      const duct = raycastDuct(point);
      const equipment = raycastEquipment(point);
      // A unit or terminal in front of the run (or alone): a press arms its move; a click selects it (Shift toggles).
      if (equipment && (!duct || equipment.distance <= duct.distance)) {
        pickState.downHandled = true;
        e.preventDefault();
        e.stopPropagation();
        if (!e.shiftKey && beginHvacMove3D(e, equipment.elementId, equipment.model)) return;
        pickState.pointerId = e.pointerId;
        pickState.equipmentPressed = equipment.elementId;
        interactionElement.setPointerCapture?.(e.pointerId);
        return;
      }
      if (duct) {
        pickState.downHandled = true;
        e.preventDefault();
        e.stopPropagation();
        // A selected run: a drag moves the selection, a click pins the segment under it (as the plan does).
        const pinSegment = () => {
          const focus = ductSegmentFocusAt(hvacElementsRef.current, ductSettingsRef.current, duct.runId, duct.model);
          if (focus) useDuctSegmentUiStore.getState().pin(focus);
        };
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey && beginHvacMove3D(e, duct.runId, duct.model, pinSegment)) return;
        pickState.pointerId = e.pointerId;
        pickState.ductPressed = duct;
        interactionElement.setPointerCapture?.(e.pointerId);
        return;
      }
      const wallId = raycastWallId(point);
      if (!wallId) {
        // A slab, roof or ceiling, when nothing else is under the pointer: a click selects it.
        const partId = raycastBuildingPart(point);
        if (!partId) return; // empty space; up() clears selection
        pickState.downHandled = true;
        pickState.buildingPressed = partId;
        pickState.pointerId = e.pointerId;
        e.preventDefault();
        e.stopPropagation();
        interactionElement.setPointerCapture?.(e.pointerId);
        return;
      }
      pickState.downHandled = true;
      e.preventDefault();
      e.stopPropagation();
      const hit = controller.screenToPlane(point.x, point.y);
      if (!hit) return;
      const downModel = worldPointToModel(hit);
      const current = selectedIdsRef.current;
      // Drag the whole selection when pressing an already-selected wall,
      // otherwise just the pressed one (reference dragMove semantics).
      const edgeIds = current.includes(wallId) ? [...current] : [wallId];
      pickState.bodyDrag = {
        edgeIds,
        downModel: { x: downModel.x, y: downModel.y },
        active: false,
        pressedId: wallId,
      };
      pickState.lastModel = { x: downModel.x, y: downModel.y };
      pickState.pointerId = e.pointerId;
      interactionElement.setPointerCapture?.(e.pointerId);
    };

    const selectWall = (id: string | null, shiftKey: boolean): void => {
      const current = selectedIdsRef.current;
      if (id) {
        if (shiftKey) {
          onSelectWallRef.current?.(
            current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
          );
        } else {
          onSelectWallRef.current?.([id]);
        }
      } else if (!shiftKey && current.length > 0) {
        onSelectWallRef.current?.([]);
      }
    };

    const handlePointerUp3D = (ev: Event): void => {
      const e = ev as PointerEvent;
      if (e.button !== 0) return;
      if (pickState.pointerId !== null && pickState.pointerId !== e.pointerId) return;
      if (pipePlacementState.pointerId !== null && pipePlacementState.pointerId !== e.pointerId) return;
      if (pickState.pointerId === null && isPipeEditorTarget(e.target)) return;
      if (pickState.pipeDrag || pickState.drag || pickState.bodyDrag || pickState.buildingDrag) pointerMoves.finish(e);
      else pointerMoves.cancel();
      // Clear ownership before releasePointerCapture can dispatch lostcapture.
      pickState.pointerId = null;
      const s = sceneStateRef.current;
      const releaseCapture = (): void => {
        try {
          interactionElement.releasePointerCapture?.(e.pointerId);
        } catch {
          /* pointer already released */
        }
      };
      if (pickState.buildingDrag) {
        releaseCapture();
        finishBuildingHandleDrag(true);
        return;
      }
      if (pipeToolActiveRef.current && e.button === 0) {
        releaseCapture();
        pipePlacementState.pointerId = null;
        return;
      }
      if (pickState.pipeDrag) {
        if (pickState.pipeDrag.drag.pointerId !== null
          && pickState.pipeDrag.drag.pointerId !== e.pointerId) return;
        const pipeDrag = pickState.pipeDrag;
        pickState.pipeDrag = null;
        editPipePreviewRef.current = null;
        // If final validation rejects the edit, keep the original handle in
        // place. A successful model update supplies the committed position.
        restorePipeDragHandle(pipeDrag);
        s?.handleLayer.setState("", "idle");
        releaseCapture();
        const changed = pipeDrag.currentNodes.some((node, index) => {
          const original = pipeDrag.originalNodes[index];
          return !original || Math.hypot(
            node.x - original.x,
            node.y - original.y,
            node.z - original.z,
          ) > 1e-6;
        });
        if (changed) {
          onCommitPipeRouteEditRef.current?.(
            pipeDrag.elementId,
            pipeDrag.currentNodes.map((node) => ({ ...node })),
          );
        }
        schedulePreviewRebuild();
        request();
        return;
      }
      if (pickState.pipePressedId) {
        const pipeId = pickState.pipePressedId;
        const model = pickState.pipePressedModel;
        pickState.pipePressedId = null;
        pickState.pipePressedModel = null;
        releaseCapture();
        // A click (not a drag) on a refrigerant line or a drain selects it and pins the card of the piece under it, as a
        // duct's; with Shift it adds the pipe to the selection, or takes it out, and pins nothing.
        const element = hvacElementsRef.current.find((candidate) => candidate.id === pipeId);
        const click = Math.hypot(e.clientX - pickState.downX, e.clientY - pickState.downY) <= 4;
        const modified = e.shiftKey || e.ctrlKey || e.metaKey;
        const pieceAt = !click || !model || !element ? null
          : isRefrigerantPipeElementType(element.type) ? refrigerantFocusAt(hvacElementsRef.current, pipeId, model)
            : element.type === "condensate-pipe" ? condensateFocusAt(hvacElementsRef.current, pipeId, model) : null;
        // A refrigerant line's or a drain's piece with Ctrl/⌘ (one, in or out) or Shift (the stretch to it), as on the plan.
        if (modified && pieceAt && (domainOf(pieceAt) === "refrigerant" || domainOf(pieceAt) === "condensate")) {
          if (!selectedIdsRef.current.includes(pipeId)) useSmartDrawingStore.getState().setSelectedIds([...selectedIdsRef.current, pipeId]);
          pickWithModifier(pieceAt, e.shiftKey && !(e.ctrlKey || e.metaKey));
          request();
          return;
        }
        const focus = modified ? null : pieceAt;
        if (focus) {
          if (!selectedIdsRef.current.includes(pipeId)) selectWall(pipeId, false);
          useDuctSegmentUiStore.getState().pin(focus);
        } else selectWall(pipeId, e.shiftKey);
        request();
        return;
      }
      if (pickState.equipmentPressed) {
        const pressedId = pickState.equipmentPressed;
        pickState.equipmentPressed = null;
        releaseCapture();
        if (Math.hypot(e.clientX - pickState.downX, e.clientY - pickState.downY) <= 4) selectWall(pressedId, e.shiftKey);
        request();
        return;
      }
      if (pickState.buildingPressed) {
        const pressedId = pickState.buildingPressed;
        pickState.buildingPressed = null;
        releaseCapture();
        if (Math.hypot(e.clientX - pickState.downX, e.clientY - pickState.downY) <= 4) selectWall(pressedId, e.shiftKey);
        request();
        return;
      }
      if (pickState.ductPressed) {
        const pressed = pickState.ductPressed;
        pickState.ductPressed = null;
        releaseCapture();
        // A click (not a drag) selects the run and pins the card of the segment under it. Ctrl/⌘ puts the piece in or
        // out of the picks, Shift adds the stretch to it, the run joining the selection (as on the plan).
        if (Math.hypot(e.clientX - pickState.downX, e.clientY - pickState.downY) <= 4) {
          const focus = ductSegmentFocusAt(hvacElementsRef.current, ductSettingsRef.current, pressed.runId, pressed.model);
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            if (!focus) selectWall(pressed.runId, true);
            else {
              if (!selectedIdsRef.current.includes(pressed.runId)) {
                useSmartDrawingStore.getState().setSelectedIds([...selectedIdsRef.current, pressed.runId]);
              }
              pickWithModifier(focus, e.shiftKey && !(e.ctrlKey || e.metaKey));
            }
          } else {
            if (!selectedIdsRef.current.includes(pressed.runId)) selectWall(pressed.runId, false);
            if (focus) useDuctSegmentUiStore.getState().pin(focus);
          }
        }
        request();
        return;
      }
      if (pickState.drag) {
        const drag = pickState.drag;
        pickState.drag = null;
        removeGhost();
        s?.handleLayer.setState("", "idle");
        releaseCapture();
        if (pickState.lastModel) {
          onMoveWallNodeRef.current?.(drag.nodeId, pickState.lastModel, true);
        }
        request();
        return;
      }
      if (pickState.bodyDrag) {
        const body = pickState.bodyDrag;
        pickState.bodyDrag = null;
        removeBodyGhost();
        releaseCapture();
        if (body.active && pickState.lastModel) {
          const delta = {
            x: pickState.lastModel.x - body.downModel.x,
            y: pickState.lastModel.y - body.downModel.y,
          };
          if (Math.hypot(delta.x, delta.y) > 1e-6) {
            onMoveWallEdgesRef.current?.(body.edgeIds, delta);
          }
        } else {
          // No drag → a click: select the pressed wall.
          selectWall(body.pressedId, e.shiftKey);
        }
        request();
        return;
      }
      if (e.button !== 0 || pickState.downHandled) return;
      if (!s || controller.isFlatView(FLAT_SHEET_POLAR)) return;
      const moved = Math.hypot(e.clientX - pickState.downX, e.clientY - pickState.downY);
      if (moved > 4) return; // it was a pan on empty space, not a click
      const point = hostPoint(e);
      if (!point) return;
      selectWall(raycastWallId(point), e.shiftKey);
    };

    // Capture makes the explicit workplane own placement even in a flat view,
    // before the Fabric canvas can also interpret the same pointer event.
    interactionElement.addEventListener("pointermove", handlePointerMove3D, true);
    interactionElement.addEventListener("pointerdown", handlePointerDown3D, true);
    interactionElement.addEventListener("pointerup", handlePointerUp3D, true);
    const handlePipeConstraintKeyDown = (e: KeyboardEvent): void => {
      if (isPipeEditorTarget(e.target)) return;
      if (e.key === "Escape" && pickState.pointerId !== null) {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancelModelDrag();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !["Control", "Meta"].includes(e.key)) {
        // Let undo/redo and application shortcuts retain their meaning.
        if (pickState.pointerId !== null && ["z", "y"].includes(e.key.toLowerCase())) cancelModelDrag();
        return;
      }
      const target = e.target;
      if (
        !pickState.pipeDrag
        && target instanceof HTMLElement
        && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        return;
      }
      const constraintKey = resolveHybridPipeConstraintKey(e);
      if (constraintKey === "free") return;
      activePipeConstraintKey = constraintKey;
      if (pickState.pipeDrag) {
        e.preventDefault();
        rebasePipeVertexDrag(constraintKey);
      }
    };
    const handlePipeConstraintKeyUp = (e: KeyboardEvent): void => {
      if (["x", "y", "z", "control", "meta"].includes(e.key.toLowerCase())) {
        activePipeConstraintKey = "free";
        rebasePipeVertexDrag("free");
      }
    };
    window.addEventListener("keydown", handlePipeConstraintKeyDown, true);
    window.addEventListener("keyup", handlePipeConstraintKeyUp);
    const cancelModelDrag = (): void => {
      pointerMoves.cancel();
      const pointerId = pickState.pointerId;
      pickState.pointerId = null;
      if (pickState.buildingDrag) {
        finishBuildingHandleDrag(false);
        if (pointerId !== null) {
          try {
            interactionElement.releasePointerCapture?.(pointerId);
          } catch { /* pointer already released */ }
        }
      }
      if (pickState.pipeDrag || pickState.pipePressedId || pickState.ductPressed || pickState.drag || pickState.bodyDrag) {
        const cancelledDrag = pickState.pipeDrag;
        if (cancelledDrag) restorePipeDragHandle(cancelledDrag);
        pickState.pipeDrag = null;
        pickState.pipePressedId = null;
        pickState.ductPressed = null;
        pickState.drag = null;
        pickState.bodyDrag = null;
        pickState.lastModel = null;
        pickState.downHandled = true;
        removeGhost();
        removeBodyGhost();
        activePipeConstraintKey = "free";
        editPipePreviewRef.current = null;
        sceneStateRef.current?.handleLayer.setState("", "idle");
        schedulePreviewRebuild();
        request();
        if (pointerId !== null) {
          try {
            interactionElement.releasePointerCapture?.(pointerId);
          } catch { /* pointer already released */ }
        }
      }
      hideSmartDraftingHud();
    };
    const handlePointerCancel3D = (ev: Event): void => {
      const e = ev as PointerEvent;
      if (pickState.pointerId !== null && pickState.pointerId !== e.pointerId) return;
      if (pipePlacementState.pointerId !== null && pipePlacementState.pointerId !== e.pointerId) return;
      cancelModelDrag();
      try {
        interactionElement.releasePointerCapture?.(e.pointerId);
      } catch {
        /* pointer already released */
      }
      if (!pipeToolActiveRef.current) return;
      routeActiveRef.current = false;
      resetPipePlacement();
      onPipePointerCancelRef.current?.();
    };
    interactionElement.addEventListener("pointercancel", handlePointerCancel3D);
    const handleLostPointerCapture = (event: PointerEvent): void => {
      if (pickState.pointerId === event.pointerId) cancelModelDrag();
    };
    interactionElement.addEventListener("lostpointercapture", handleLostPointerCapture);
    const handleWindowBlur = (): void => {
      cancelModelDrag();
      const pointerId = pipePlacementState.pointerId;
      pipePlacementState.pointerId = null;
      if (pointerId !== null) {
        try { interactionElement.releasePointerCapture?.(pointerId); } catch { /* already released */ }
      }
    };
    window.addEventListener("blur", handleWindowBlur);

    // Continue a live multi-click route even if the pointer briefly leaves the
    // host. Avoid duplicating events that already bubbled from the host.
    const handleWindowPipeMove = (ev: Event): void => {
      const e = ev as PointerEvent;
      if (isPipeEditorTarget(e.target)) return;
      if (!pipeToolActiveRef.current || !routeActiveRef.current) return;
      if (e.target instanceof Node && interactionElement.contains(e.target)) return;
      if ((e.buttons & 6) !== 0 || controller.isTransitioning || controller.isFlatView(FLAT_SHEET_POLAR)) {
        hideSmartDraftingHud();
        return;
      }
      pointerMoves.push(e);
    };
    window.addEventListener("pointermove", handleWindowPipeMove);

    let raf: number | null = null;
    let lastTs = typeof performance !== "undefined" ? performance.now() : 0;
    let pumpActive = false;
    // Frames that failed in a row: one is tried again, a second in a row turns the renderer off.
    let failedFrames = 0;
    let lastW = -1;
    let lastH = -1;
    let lastPixelRatio = -1;
    // The camera adopts the board's CURRENT pan/zoom once on mount, then OWNS
    // the view (reference-app practice: camera is the one navigation owner).
    let cameraAdoptedBoard = false;
    const adoptBoardCamera = (): void => {
      if (cameraAdoptedBoard) return;
      const { width: width0, height: height0, viewportZoom: zoom0, panOffset: pan } =
        boardRef.current;
      const boardWidth = Math.max(1, Math.floor(width0));
      const boardHeight = Math.max(1, Math.floor(height0));
      const matrix = getViewportMatrixRef.current?.();
      const matrixZoom = matrix && matrix.length >= 6 ? Number(matrix[0]) : Number.NaN;
      const fallbackZoom = Number.isFinite(zoom0) && zoom0 > 0 ? zoom0 : 1;
      const liveZoom = Number.isFinite(matrixZoom) && matrixZoom > 0
        ? matrixZoom
        : fallbackZoom;
      const matrixPanX = matrix && matrix.length >= 6 ? Number(matrix[4]) : Number.NaN;
      const matrixPanY = matrix && matrix.length >= 6 ? Number(matrix[5]) : Number.NaN;
      const safePanX = Number.isFinite(pan.x) ? pan.x : 0;
      const safePanY = Number.isFinite(pan.y) ? pan.y : 0;
      const panPxX = Number.isFinite(matrixPanX) ? matrixPanX : -safePanX * liveZoom;
      const panPxY = Number.isFinite(matrixPanY) ? matrixPanY : -safePanY * liveZoom;
      const pxPerMm = MM_TO_PX * liveZoom;
      const centerWorld = modelPointToWorld({
        x: (boardWidth / 2 - panPxX) / pxPerMm,
        y: (boardHeight / 2 - panPxY) / pxPerMm,
      });
      controller.setBoardView(pxPerMm, centerWorld.x, centerWorld.y, 0);
      cameraAdoptedBoard = true;
    };

    // One frame: board zoom/centre → ortho camera, camera-controls adds the tilt,
    // grid density follows the zoom, render. Returns true while still animating.
    const renderScene = (delta: number, elapsedDelta: number): boolean => {
      const s = sceneStateRef.current;
      if (!s) return false;
      const { width: w0, height: h0 } = boardRef.current;
      const w = Math.max(1, Math.floor(w0));
      const h = Math.max(1, Math.floor(h0));
      const pixelRatio =
        typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const sizeChanged = w !== lastW || h !== lastH;
      const pixelRatioChanged = Math.abs(pixelRatio - lastPixelRatio) > 1e-6;
      // A backing-buffer resize reallocates and clears GPU storage. Resize the
      // renderer and composer only when the CSS size or DPR actually changed.
      if (pixelRatioChanged) {
        s.renderer.setPixelRatio(pixelRatio);
        lastPixelRatio = pixelRatio;
      }
      if (sizeChanged || pixelRatioChanged) {
        s.renderer.setSize(w, h, false);
        s.postfx?.setSize(w, h);
      }
      // Frustum (in pixels) only on actual resize — matches the reference; resetting
      // it every frame can fight camera-controls' ortho zoom.
      if (sizeChanged) {
        controller.setSize(w, h);
        lastW = w;
        lastH = h;
      }
      // One-time adoption: seed the camera from wherever the board currently
      // is (restored project pan/zoom); after this the flow is CAMERA → BOARD.
      adoptBoardCamera();
      const animating = controller.update(delta, elapsedDelta);
      updateOrthographicCameraClipping(controller.camera, s.contentBounds);
      // CAMERA → BOARD: derive the flat-equivalent Fabric viewport from the
      // camera pose and hand it to the host (fabric + refs + store) so every
      // DOM layer shows exactly what the camera sees — one navigation owner.
      const derived = controller.deriveBoardView();
      if (
        !Number.isFinite(derived.zoom) ||
        derived.zoom <= 0 ||
        !Number.isFinite(derived.panPxX) ||
        !Number.isFinite(derived.panPxY)
      ) {
        throw new Error("Hybrid camera produced a non-finite viewport.");
      }
      const polar = controller.polar;
      const isFlat = controller.isFlatView(FLAT_SHEET_POLAR);
      const sheetOpacity = isFlat ? 1 : planSheetOpacityForPolar(polar);
      // Paint the raster and SVG before their CSS projection, in this frame.
      // While fully in 3D, avoid rebuilding the invisible plan on every tick.
      if (sheetOpacity > 0 || !animating) {
        applyDerivedViewRef.current?.(derived, sheetOpacity > 0);
      }
      const z = Math.max(derived.zoom, 1e-6);
      const panPxX = derived.panPxX;
      const panPxY = derived.panPxY;
      const pxPerMm = MM_TO_PX * z;
      const centerX = (w / 2 - panPxX) / pxPerMm;
      const centerY = (h / 2 - panPxY) / pxPerMm;
      if (MODEL_SPACE_DEV_ASSERTIONS) {
        // View/camera code must never touch the model graph: the basis stays
        // the permanent mirror, the content root stays identity.
        assertModelToWorldBasis(s.viewBasis, "Hybrid view basis");
        assertCanonicalModelRoot(s.root, "Hybrid content root");
      }
      // "Flat" means polar AND azimuth are home — an azimuth-only rotation
      // still needs the sheet matrix (the Fabric board cannot rotate).
      if ((isFlat && !activePipeWorkplaneRef.current) || controller.isTransitioning
        || (!pipeToolActiveRef.current && !pickState.pipeDrag)) {
        hideSmartDraftingHud();
      }
      // The 3D content is live the moment any tilt begins; while flat only the
      // grid shows (the crisp DOM sheet carries the drawing).
      s.root.visible = !isFlat;
      s.surfaceLayer.visible = !isFlat;
      s.pipePreviewLayer.visible = !isFlat;
      s.proxyLayer.visible = !isFlat;
      // All elevated geometry rises together. Revealing only walls left units
      // and connected pipes floating above the plan during the crossfade.
      const rise = modelRevealScaleForPolar(polar);
      s.revealLayer.scale.z = rise;
      // While the sheet fades over it the model wears the plan's colours, drawn flat; it eases into its own
      // materials and lighting as it rises (planToneMorph.ts). Flat: the content is hidden, its materials its own.
      const handover = isFlat ? null : { sheet: sheetOpacity, rise: wallRiseForPolar(polar) };
      s.planTone.update([s.root, s.surfaceLayer], handover, s.contentVersion);
      applyPlanLights(s, handover?.rise ?? 1);
      // Handles stay ~10px on screen at any zoom (reference practice).
      s.handleLayer.updateScale(1 / Math.max(controller.camera.zoom, 1e-9));
      s.handleLayer.updateFacing(controller.camera.quaternion, s.viewBasis.matrixWorld);
      s.handleLayer.group.visible = !isFlat && rise === 1 && !controller.isTransitioning;
      paintWorkplaneGuide();
      // Paper bond through the transition: tilt the ENTIRE 2D sheet (Fabric +
      // overlays) with the exact affine projection of the model plane, so the
      // drawing stays glued to the paper while the sheet cross-fades into the
      // pixel-identical 3D view. Snap back to no transform when flat so text
      // renders crisp (no subpixel rasterising).
      const sheet = planSheetRefRef.current?.current ?? null;
      if (sheet) {
        // While the sheet tilts or turns nothing on it takes input, even a control of its own that asks for pointer
        // events (the plan's grips and badges stay drawn, to fade out with it).
        sheet.inert = !isFlat;
        if (isFlat) {
          if (sheet.style.transform !== "") sheet.style.transform = "";
          if (sheet.style.opacity !== "1") sheet.style.opacity = "1";
          sheet.style.pointerEvents = controller.isTransitioning ? "none" : "";
          if (sheet.style.willChange !== "auto") sheet.style.willChange = "auto";
        } else {
          controller.camera.updateMatrixWorld();
          const sheetMatrix = computePlanSheetCssMatrix(
            controller.camera,
            getViewportMatrixRef.current?.() ?? [z, 0, 0, z, panPxX, panPxY],
            w,
            h,
          );
          sheet.style.transform = planSheetCssMatrixToString(sheetMatrix);
          sheet.style.opacity = String(sheetOpacity);
          sheet.style.pointerEvents = "none";
          sheet.style.willChange = sheetOpacity > 0 ? "transform, opacity" : "auto";
        }
      }
      // The rulers are axis-aligned world X/Y strips: they fade with the sheet and hide while the plan is turned.
      const rulers = planRulersRefRef.current?.current ?? null;
      if (rulers) {
        const rulerOpacity = isFlat ? "1"
          : Math.abs(controller.azimuthWrapped) > ROTATED_PLAN_EPSILON ? "0" : String(sheetOpacity);
        if (rulers.style.opacity !== rulerOpacity) rulers.style.opacity = rulerOpacity;
      }
      // The plan's own tools stay drawn while the sheet shows; the 3D outlines fade in as it goes.
      const chromeShown = isFlat || planChromeShown(polar, controller.azimuthWrapped);
      if (chromeShown !== lastPlanChromeShownRef.current) {
        lastPlanChromeShownRef.current = chromeShown;
        onPlanChromeShownChangeRef.current?.(chromeShown);
      }
      s.groundGridMaterial.uniforms.uMinor.value = computeBoardGridSteps(z).minorMm;
      s.groundGridMaterial.uniforms.uMajor.value = computeBoardGridSteps(z).majorMm;
      if (!isFlat && s.postfx?.hasOutlines) {
        s.postfx.setStrength(modelChromeOpacity(polar, controller.azimuthWrapped));
        s.postfx.render(delta);
      } else {
        // The outline composer turned the renderer's autoClear off (postprocessing's EffectComposer does): a plain
        // render clears for itself, or what the frame before drew stays — a grid switched off, a view moved off it.
        s.renderer.setRenderTarget(null);
        s.renderer.clear();
        s.renderer.render(s.scene, controller.camera);
      }
      onPolarChangeRef.current?.(controller.polar);
      const cameraView = controller.cameraView;
      if (cameraView !== lastCameraViewRef.current) {
        lastCameraViewRef.current = cameraView;
        onCameraViewChangeRef.current?.(cameraView);
      }
      // Rotated-plan state (transition-edge only, coarse threshold): the host
      // locks editing + hides the axis-aligned rulers while rotated.
      const viewRotated = Math.abs(controller.azimuthWrapped) > ROTATED_PLAN_EPSILON;
      if (viewRotated !== lastViewRotatedRef.current) {
        lastViewRotatedRef.current = viewRotated;
        onViewRotatedChangeRef.current?.(viewRotated);
      }
      onDebugRef.current?.({
        vz: z,
        pxPerMm,
        camZoom: controller.camera.zoom,
        polarDeg: (controller.polar * 180) / Math.PI,
        cx: centerX,
        cy: centerY,
      });
      return animating;
    };

    // Invalidation-driven pump: interaction and prop changes request one frame;
    // camera damping alone keeps it alive for subsequent animation frames.
    const frame = (ts: number): void => {
      raf = null;
      if (renderingDisabled || (typeof document !== "undefined" && document.hidden)) return;
      const elapsedDelta = Math.max(0, (ts - lastTs) / 1000);
      const delta = Math.min(0.05, elapsedDelta);
      lastTs = ts;
      try {
        pumpActive = renderScene(delta, elapsedDelta);
        failedFrames = 0;
        if (pumpActive) request();
      } catch (error) {
        failedFrames += 1;
        if (failedFrames >= 2) {
          disableWebgl(error);
        } else {
          console.warn("Hybrid frame failed; drawing it once more.", error);
          request();
        }
      }
    };
    const request = (): void => {
      if (!renderingDisabled && raf == null && typeof window !== "undefined") {
        if (!pumpActive) lastTs = performance.now();
        raf = window.requestAnimationFrame(frame);
      }
    };
    const handleVisibilityChange = (): void => {
      lastTs = performance.now();
      if (!document.hidden) request();
      else cancelModelDrag();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    controller.onChange = request;
    requestFrameRef.current = request;
    // Seed restored pan/zoom before exposing programmatic view controls. This
    // prevents a fast Plan/Front/Side/Iso/Fit click from being overwritten by
    // the first animation frame's one-time board adoption.
    adoptBoardCamera();
    onControllerReadyRef.current?.(controller);
    request();

    return () => {
      renderingDisabled = true;
      canvas.removeEventListener("webglcontextlost", handleContextLost, false);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored, false);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      interactionElement.removeEventListener("pointermove", handlePointerMove3D, true);
      interactionElement.removeEventListener("pointerdown", handlePointerDown3D, true);
      interactionElement.removeEventListener("pointerup", handlePointerUp3D, true);
      interactionElement.removeEventListener("pointercancel", handlePointerCancel3D);
      interactionElement.removeEventListener("lostpointercapture", handleLostPointerCapture);
      interactionElement.removeEventListener("dblclick", handleBuildingDrawDoubleClick);
      unsubscribeBuildingDraw();
      clearBuildingDraft();
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("pointermove", handleWindowPipeMove);
      window.removeEventListener("keydown", handlePipeConstraintKeyDown, true);
      window.removeEventListener("keyup", handlePipeConstraintKeyUp);
      if (draftingAnnouncementTimer !== null) {
        window.clearTimeout(draftingAnnouncementTimer);
        draftingAnnouncementTimer = null;
      }
      editPipePreviewRef.current = null;
      resetPipePlacementRef.current = null;
      setPipeAnchorRef.current = null;
      pointerMoves.cancel();
      removeGhost();
      removeBodyGhost();
      if (raf != null && typeof window !== "undefined") window.cancelAnimationFrame(raf);
      if (previewRebuildFrameRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(previewRebuildFrameRef.current);
        previewRebuildFrameRef.current = null;
      }
      requestFrameRef.current = null;
      onControllerReadyRef.current?.(null);
      controller.dispose();
      controllerRef.current = null;
      resetPlanSheet();
      if (workplaneGuideRef.current) workplaneGuideRef.current.style.display = "none";
      canvas.style.visibility = "";
      sceneState.postfx?.dispose();
      sceneState.postfx = null;
      sceneState.planTone.dispose();
      sceneState.handleLayer.dispose();
      sceneState.wallChunk = null;
      sceneState.hvacScene.clear();
      clearGroup(sceneState.root);
      clearGroup(sceneState.surfaceLayer);
      clearHybridPipePreviewScene(sceneState.pipePreviewLayer);
      clearGroup(sceneState.proxyLayer);
      const groundGrid = sceneState.viewBasis.getObjectByName("hybrid-ground-grid");
      if (groundGrid instanceof THREE.Mesh) groundGrid.geometry.dispose();
      sceneState.groundGridMaterial.dispose();
      BODY_GHOST_MATERIAL.dispose();
      LEADER_MATERIAL.dispose();
      GHOST_MATERIAL_3D.dispose();
      sceneState.renderer.renderLists.dispose();
      sceneState.renderer.dispose();
      if (!restoringContext) sceneState.renderer.forceContextLoss();
      sceneStateRef.current = null;
    };
  }, [interactionElement, onWebglUnavailable, rendererRevision]);

  useEffect(() => {
    const sceneState = sceneStateRef.current;
    if (!sceneState) return;

    sceneState.planTone.undress();
    clearGroup(sceneState.architectureLayer);
    clearGroup(sceneState.surfaceLayer);
    sceneState.surfaceLayer.add(createPagePlane(pageWidthMm, pageHeightMm));

    rooms.forEach((room) => {
      const floor = createRoomFloor(room);
      if (floor) sceneState.surfaceLayer.add(floor);
    });

    const wallChunkData = createWallChunkGroup(walls, wallColorMode);
    sceneState.wallChunk = wallChunkData;
    if (wallChunkData) sceneState.architectureLayer.add(wallChunkData.group);

    const openingRenderOptions = buildOpeningRenderOptions(symbols, objectDefinitionsById);
    walls.forEach((wall) => {
      const openings = createWallOpenings3D(wall, openingRenderOptions);
      if (openings.children.length > 0) {
        openings.name = `hybrid-openings-${wall.id}`;
        // Wall body, linework and hosted openings rise as one architectural
        // system during the 2D -> 3D handoff.
        (wallChunkData?.group ?? sceneState.architectureLayer).add(openings);
      }
    });

    symbols.forEach((symbol) => {
      const definition = objectDefinitionsById.get(symbol.symbolId);
      if (!definition) return;
      const mesh = createSymbolMesh(symbol, definition);
      if (mesh) sceneState.architectureLayer.add(mesh);
    });

    refreshSceneContentBounds(sceneState, true);
    schedulePlanTonePrepare();
    controllerRef.current?.setContentBounds(sceneState.contentBounds);
    // Content changed → re-apply the view style and rebuild outline proxies
    // against the fresh chunk (selection may reference rebuilt geometry).
    applyViewStyle(sceneState, viewStyleRef.current);
    refreshOutlinesRef.current();
    schedulePreviewRebuild();
  }, [
    interactionElement,
    rendererRevision,
    objectDefinitionsById,
    pageHeightMm,
    pageWidthMm,
    rooms,
    symbols,
    wallColorMode,
    walls,
    schedulePreviewRebuild,
    schedulePlanTonePrepare,
  ]);

  // Slabs, roofs and ceilings: slabs and roofs rebuilt when the parts, the walls and rooms they follow, the selected
  // parts or the Layers menu change; the ceilings also when the units and terminals they open for do. A drag of a
  // part's handle rebuilds them imperatively with the part as dragged (no React render per frame).
  const buildingParts = building?.parts;
  const buildingHvac = building?.hvacElements;
  const showRoof = building?.showRoof ?? true;
  const showCeiling = building?.showCeiling ?? true;
  // The look: the Roof choice in the Solid view style; X-ray ghosts the roof with the walls, Wire draws its lines.
  const effectiveRoofLook: RoofLook = viewStyle === "xray" ? "see-through" : viewStyle === "wire" ? "wire" : (building?.roofLook ?? "solid");
  const selectedPartKey = useMemo(() => {
    const ids = new Set((buildingParts ?? []).map((part) => part.id));
    return (selectedIds ?? []).filter((id) => ids.has(id)).join("|");
  }, [buildingParts, selectedIds]);
  const buildingViewRef = useRef({ walls, rooms, hvac: buildingHvac ?? [], showRoof, showCeiling, look: effectiveRoofLook, selectedPartKey });
  buildingViewRef.current = { walls, rooms, hvac: buildingHvac ?? [], showRoof, showCeiling, look: effectiveRoofLook, selectedPartKey };
  const rebuildBuildingGroup = useCallback((name: string, build: () => THREE.Group | null) => {
    const sceneState = sceneStateRef.current;
    if (!sceneState) return;
    // The handover's copies step aside before parts are disposed (their own materials go with them).
    sceneState.planTone.undress();
    const old = sceneState.buildingLayer.getObjectByName(name);
    if (old) {
      sceneState.buildingLayer.remove(old);
      disposeObject(old);
    }
    const built = build();
    if (built) {
      built.name = name;
      sceneState.buildingLayer.add(built);
    }
    refreshSceneContentBounds(sceneState, true);
    schedulePlanTonePrepare();
    controllerRef.current?.setContentBounds(sceneState.contentBounds);
    requestFrameRef.current?.();
  }, [schedulePlanTonePrepare]);
  /** The slabs and roofs of `parts` (committed, or as a drag has them now). */
  const rebuildBuildingCover = useCallback((parts: readonly BuildingPart[] | undefined) => {
    const view = buildingViewRef.current;
    rebuildBuildingGroup("hybrid-building-cover", () => (parts?.length ? buildBuildingCover(resolveBuilding(parts, view.walls, view.rooms), {
      showRoof: view.showRoof, roofLook: view.look, showCeiling: view.showCeiling, hvacElements: [],
      selectedIds: new Set(view.selectedPartKey ? view.selectedPartKey.split("|") : []),
    }) : null));
  }, [rebuildBuildingGroup]);
  const rebuildBuildingCeilings = useCallback((parts: readonly BuildingPart[] | undefined) => {
    const view = buildingViewRef.current;
    rebuildBuildingGroup("hybrid-building-ceilings", () => (parts?.length ? buildBuildingCeilings(resolveBuilding(parts, view.walls, view.rooms), {
      showRoof: view.showRoof, roofLook: view.look, showCeiling: view.showCeiling, hvacElements: view.hvac,
      selectedIds: new Set(view.selectedPartKey ? view.selectedPartKey.split("|") : []), controlSide: drainControlSide,
    }) : null));
  }, [rebuildBuildingGroup]);
  rebuildBuildingCoverRef.current = rebuildBuildingCover;
  rebuildBuildingCeilingsRef.current = rebuildBuildingCeilings;
  useEffect(() => {
    rebuildBuildingCover(buildingParts);
  }, [interactionElement, rendererRevision, rebuildBuildingCover, buildingParts, showRoof, showCeiling, walls, rooms, selectedPartKey]);
  useEffect(() => {
    rebuildBuildingCeilings(buildingParts);
  }, [interactionElement, rendererRevision, rebuildBuildingCeilings, buildingParts, buildingHvac, showRoof, showCeiling, walls, rooms, selectedPartKey]);
  // The stands under the runs on roofs and the ground, and the portals where lines go down through a roof
  // (stands/pipeStandLayout.ts): derived from the runs, rebuilt with them.
  useEffect(() => {
    rebuildBuildingGroup("hybrid-pipe-stands", () => buildPipeStandGroup(hvacElements));
  }, [interactionElement, rendererRevision, rebuildBuildingGroup, hvacElements]);
  // A new look switches the built roofs and slabs in place.
  useEffect(() => {
    const sceneState = sceneStateRef.current;
    const cover = sceneState?.buildingLayer.getObjectByName("hybrid-building-cover");
    if (!sceneState || !cover) return;
    sceneState.planTone.undress();
    applyBuildingLook(cover, effectiveRoofLook);
    sceneState.contentVersion += 1;
    schedulePlanTonePrepare();
    requestFrameRef.current?.();
  }, [effectiveRoofLook, schedulePlanTonePrepare]);

  useEffect(() => {
    const sceneState = sceneStateRef.current;
    if (!sceneState) return;
    const sceneContext = {
      ...buildPreviewRenderContext(hvacElements),
      pipeTargets: hvacElements.some(element => element.type === "refrigerant-branch-kit"
        && element.properties.branchKitPlacementMode === "inline-pipe-run")
        ? getVisibleRefrigerantPipeStraightSegmentTargets(hvacElements) : [],
      ductSettings,
    };
    // The handover's copies step aside before meshes are rebuilt and disposed (their own materials go with them).
    sceneState.planTone.undress();
    sceneState.hvacScene.update(sceneContext, glbLoadRevision);
    schedulePlanTonePrepare();
    if (movePreviewRef.current?.held) movePreviewRef.current = null;
    // Rebuilt runs are new meshes: their outlines follow.
    refreshOutlinesRef.current();
    refreshSceneContentBounds(sceneState, true);
    controllerRef.current?.setContentBounds(sceneState.contentBounds);
    requestFrameRef.current?.();
    schedulePreviewRebuild();
  }, [interactionElement, rendererRevision, glbLoadRevision, routingSettings, ductSettings, ductBuilding,
    hvacElements, buildPreviewRenderContext, schedulePreviewRebuild, schedulePlanTonePrepare]);

  // Hover / selection → outline proxies (reference refreshProxies wiring).
  useEffect(() => {
    refreshOutlinesRef.current();
  }, [selectedIds, hoveredElementId, walls]);
  // A duct segment hovered, its card pinned or pieces picked, in either view: their outlines here.
  useEffect(() => useDuctSegmentUiStore.subscribe((state, previous) => {
    if (state.hovered !== previous.hovered || state.pinned !== previous.pinned || state.picked !== previous.picked
      || Boolean(state.preview) !== Boolean(previous.preview)) refreshOutlinesRef.current();
  }), []);
  // A stretch the unit panel's network points at: its wash here.
  useEffect(() => useDuctNetworkFocusStore.subscribe((state, previous) => {
    if (state.hovered !== previous.hovered || state.pinned !== previous.pinned) refreshOutlinesRef.current();
  }), []);

  // Selection → micro-edit handle definitions (square corners + diamond mid).
  useEffect(() => {
    const sceneState = sceneStateRef.current;
    if (!sceneState) return;
    const defs: HandleDef3D[] = [];
    const seenNodes = new Set<string>();
    for (const id of selectedIds ?? []) {
      const pipe = hvacElements.find(
        (candidate) => candidate.id === id && isRefrigerantPipeElementType(candidate.type),
      );
      if (pipe) {
        // One editor owns pipe grips. Hidden mesh grips must also be absent
        // from hit testing, while the architectural handles remain available.
        if (!showPipeEditHandles) continue;
        const routeNodes = editablePipeNodes(pipe);
        const protection = resolvePipeEndpointProtection(pipe, hvacElements);
        const protectedIndexes = getProtectedPipeNodeIndexes(
          routeNodes.length,
          protection.start,
          protection.end,
        );
        pipeEditControlIndices(pipe).nodes.forEach((nodeIndex) => {
          const node = routeNodes[nodeIndex];
          if (!node) return;
          if (protectedIndexes.has(nodeIndex)) return;
          defs.push({
            id: `pipe:${pipe.id}:${nodeIndex}`,
            kind: "pipeVertex",
            p: [node.x, node.y, node.z],
            entityId: pipe.id,
            editTarget: { kind: "pipeVertex", nodeIndex },
          });
        });
        continue;
      }
      const wall = walls.find((candidate) => candidate.id === id);
      if (!wall?.graph) continue;
      if (!seenNodes.has(wall.graph.a)) {
        seenNodes.add(wall.graph.a);
        defs.push({
          id: `ep:${wall.graph.a}`,
          kind: "endpoint",
          p: [wall.startPoint.x, wall.startPoint.y, 5],
          entityId: wall.graph.a,
          editTarget: { kind: "wallNode" },
        });
      }
      if (!seenNodes.has(wall.graph.b)) {
        seenNodes.add(wall.graph.b);
        defs.push({
          id: `ep:${wall.graph.b}`,
          kind: "endpoint",
          p: [wall.endPoint.x, wall.endPoint.y, 5],
          entityId: wall.graph.b,
          editTarget: { kind: "wallNode" },
        });
      }
      defs.push({
        id: `mi:${id}`,
        kind: "midpointInsert",
        p: [
          (wall.startPoint.x + wall.endPoint.x) / 2,
          (wall.startPoint.y + wall.endPoint.y) / 2,
          5,
        ],
        entityId: id,
        editTarget: { kind: "wallEdge" },
      });
    }
    // A selected slab, roof or ceiling: its handles at its real height (level, pitch, overhang; corners, edges and move
    // when drawn).
    defs.push(...(buildingHandleDefsRef.current?.(building?.parts ?? [], selectedIds ?? []) ?? []));
    sceneState.handleLayer.setDefs(defs);
    requestFrameRef.current?.();
  }, [hvacElements, selectedIds, walls, rooms, building?.parts, showPipeEditHandles, interactionElement, rendererRevision]);

  // View style: Solid → X-ray → Wire (reference applyStyles).
  useEffect(() => {
    const sceneState = sceneStateRef.current;
    if (!sceneState) return;
    applyViewStyle(sceneState, viewStyle ?? "solid");
    requestFrameRef.current?.();
  }, [viewStyle]);

  // The grid lives outside the scene content that is rebuilt for wall edits.
  // Keep its mesh and material alive so toggling it only changes visibility.
  useEffect(() => {
    const grid = sceneStateRef.current?.viewBasis.getObjectByName("hybrid-ground-grid");
    if (!grid || grid.visible === showGrid) return;
    grid.visible = showGrid;
    requestFrameRef.current?.();
  }, [showGrid, rendererRevision, interactionElement]);

  // Any prop change (size / zoom / pan / blend / content) requests a fresh frame
  // from the camera-controls render pump.
  useEffect(() => {
    requestFrameRef.current?.();
  }, [
    width,
    height,
    viewportZoom,
    panOffset.x,
    panOffset.y,
    view.blend,
    rooms,
    walls,
    symbols,
    hvacElements,
    activePipeWorkplane,
    pipeToolActive,
  ]);

  // At the BOTTOM (z-0), the shader grid rotates with the plane when shown.
  // The DOM content plane sits above it (z-1) and fades on tilt to reveal the 3D content (root.visible toggles
  // the content in the pump so only the grid shows while flat).
  return (
    <>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 z-0 block pointer-events-none"
        style={{
          width: "100%",
          height: "100%",
          opacity: width <= 0 || height <= 0 ? 0 : 1,
        }}
      />
      <pre
        ref={pipeDiagnosticRef}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-3 left-3 z-[25] hidden rounded bg-slate-950/90 p-2 text-[10px] leading-4 text-emerald-300 shadow-lg"
      />
      <svg
        ref={workplaneGuideRef}
        className="pointer-events-none absolute inset-0 z-[20] hidden h-full w-full overflow-visible"
        role="img"
        aria-label="Active workplane: U and V in the plane, N normal to the plane"
      >
        <polygon fill="#0891b2" fillOpacity="0.06" stroke="#0891b2" strokeOpacity="0.45" strokeDasharray="4 4" />
        <line data-guide-axis="u" stroke="#dc2626" strokeWidth="1.5" />
        <line data-guide-axis="v" stroke="#059669" strokeWidth="1.5" />
        <line data-guide-axis="n" stroke="#2563eb" strokeWidth="1.5" strokeDasharray="3 3" />
        <text data-guide-label="u" fill="#dc2626" fontSize="11" fontWeight="600">U</text>
        <text data-guide-label="v" fill="#059669" fontSize="11" fontWeight="600">V</text>
        <text data-guide-label="n" fill="#2563eb" fontSize="11" fontWeight="600">N</text>
      </svg>
      <div
        ref={buildingReadoutRef}
        aria-hidden="true"
        data-testid="building-drag-readout"
        className="pointer-events-none absolute z-[26] hidden whitespace-nowrap rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-[11.5px] font-semibold text-slate-800 shadow"
      />
      <div
        ref={smartDraftingHudRef}
        aria-hidden="true"
        className="pointer-events-none absolute z-[25] hidden rounded-md border border-slate-500/60 bg-slate-950/90 px-2.5 py-2 text-slate-100 shadow-lg backdrop-blur-sm"
        style={{ maxWidth: "min(18rem, calc(100% - 1.5rem))" }}
      >
        <div
          ref={smartDraftingLabelRef}
          className="truncate text-[11px] font-semibold leading-4 text-cyan-200"
        />
        <div
          ref={smartDraftingMetricsRef}
          className="truncate whitespace-nowrap text-xs font-medium leading-4 tabular-nums"
        />
        <div
          ref={smartDraftingHintRef}
          className="truncate text-[10px] leading-4 text-slate-400"
        />
      </div>
      <div
        ref={smartDraftingStatusRef}
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      />
    </>
  );
}
