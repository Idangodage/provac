/**
 * Duct runs in the 3D views: the run and the point on it under the pointer,
 * the segment there (the plan's own keys, so a segment has one card whichever
 * view points at it), outline proxies of a segment, and a segment's box as
 * the camera sees it (where its card goes).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import type { HvacElement } from '../../../types';
import { getDuctRunPlan } from '../hvac/duct/ductFabricationPlanner';
import type { DuctSegmentFocus } from '../hvac/duct/ductSegmentUiStore';
import { ductSegmentOf, pieceHotspot3D, segmentAtModelPoint, segmentBounds3D, segmentEnds, stretchPieceIndices, type DuctSegmentEnd } from '../hvac/duct/ductSegments';
import type { DuctDesignSettings } from '../hvac/duct/ductSettings';
import { ductTeeFigures, teeJointPoints } from '../hvac/duct/ductTee';
import type { ScreenRect } from '../hvac/duct/popoverPlacement';
import { ductPiecesOuterGeometry } from '../hvac/three3d/ductMeshes';
import { modelPointToWorld } from '../modelSpace';

import { FOCUS_RING_MATERIAL, OUTLINE_PROXY_MATERIAL } from './postfx';

export interface DuctHit3D {
  runId: string;
  /** The picked point on the run's surface (model mm, z up). */
  model: { x: number; y: number; z: number };
  /** Along the ray (world units), to compare with other picks. */
  distance: number;
}

/** A pick up to this far off a piece (beyond its insulation) still finds it: flanges, hangers, rounding (mm). */
const PICK_TOLERANCE_MM = 60;

/** The duct run nearest along the ray and where on it, among the visible runs under `root` (whose frame is the model's). */
export function raycastDuctRun(raycaster: THREE.Raycaster, root: THREE.Object3D): DuctHit3D | null {
  const runs = root.children.filter((object) => object.visible && object.userData.hvacElementType === 'duct');
  if (runs.length === 0) return null;
  for (const hit of raycaster.intersectObjects(runs, true)) {
    let node: THREE.Object3D | null = hit.object;
    while (node && node.parent !== root) node = node.parent;
    const runId = node?.userData.hvacElementId as string | undefined;
    if (!runId) continue;
    const local = root.worldToLocal(hit.point.clone());
    return { runId, model: { x: local.x, y: local.y, z: local.z }, distance: hit.distance };
  }
  return null;
}

/** The segment of `runId` at a picked model point, as a 3D focus, or null. */
export function ductSegmentFocusAt(
  scene: readonly HvacElement[],
  settings: DuctDesignSettings,
  runId: string,
  model: { x: number; y: number; z: number },
): DuctSegmentFocus | null {
  const element = scene.find((candidate) => candidate.id === runId);
  const plan = element ? getDuctRunPlan(element, scene, settings) : null;
  const found = plan ? segmentAtModelPoint(plan, model, plan.insulationMm + PICK_TOLERANCE_MM) : null;
  return found ? { runId, key: found.segment.key, anchorMark: found.mark, view: '3d' } : null;
}

/** A segment's outline proxy (its pieces' outer surface, drawing nothing itself), or null. */
export function ductSegmentProxy(scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string, key: string): THREE.Mesh | null {
  const element = scene.find((candidate) => candidate.id === runId);
  const plan = element ? getDuctRunPlan(element, scene, settings) : null;
  const segment = plan ? ductSegmentOf(plan, key) : null;
  const geometry = plan && segment ? ductPiecesOuterGeometry(plan, segment.pieceIndices) : null;
  if (!geometry) return null;
  const mesh = new THREE.Mesh(geometry, OUTLINE_PROXY_MATERIAL);
  mesh.name = `duct-segment-proxy-${runId}-${key}`;
  return mesh;
}

/** A stretch of a run's outline proxy (mm from its start; `toEnd`: to the run's end, its runout too), or null. */
export function ductStretchProxy(
  scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string, fromMm: number, toMm: number, toEnd: boolean,
): THREE.Mesh | null {
  const element = scene.find((candidate) => candidate.id === runId);
  const plan = element ? getDuctRunPlan(element, scene, settings) : null;
  const indices = plan ? stretchPieceIndices(plan, fromMm, toMm, toEnd) : [];
  const geometry = plan && indices.length ? ductPiecesOuterGeometry(plan, indices) : null;
  if (!geometry) return null;
  const mesh = new THREE.Mesh(geometry, OUTLINE_PROXY_MATERIAL);
  mesh.name = `duct-stretch-proxy-${runId}-${Math.round(fromMm)}`;
  return mesh;
}

/** The stretches the 3D views last showed for the unit panel's network (proxy names), for scripted checks. */
let networkOutlined: readonly string[] = [];
export function noteNetworkOutlined(names: readonly string[]): void {
  networkOutlined = names;
}
export function lastNetworkOutlined(): readonly string[] {
  return networkOutlined;
}

/** A ring stands this far clear of the duct's outer face, its tube this thick (radius), mm. */
const END_RING_GAP_MM = 25;
const END_RING_TUBE_MM = 10;

/** A ring round the duct at one end of a segment, in its cross-section: a circle round a round duct, a rounded rectangle round a rectangular one. */
function endRingGeometry(end: DuctSegmentEnd): THREE.BufferGeometry {
  const a = end.halfWidthMm + END_RING_GAP_MM + END_RING_TUBE_MM;
  const b = end.halfHeightMm + END_RING_GAP_MM + END_RING_TUBE_MM;
  const loop: Array<[number, number]> = [];
  if (end.round) {
    for (let index = 0; index < 48; index += 1) {
      const angle = (index / 48) * Math.PI * 2;
      loop.push([Math.cos(angle) * a, Math.sin(angle) * a]);
    }
  } else {
    const r = Math.min(40, a / 2, b / 2);
    for (const [cx, cy, from] of [[a - r, b - r, 0], [r - a, b - r, 0.5], [r - a, r - b, 1], [a - r, r - b, 1.5]] as const) {
      for (let index = 0; index <= 6; index += 1) {
        const angle = (from + index / 12) * Math.PI;
        loop.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
      }
    }
  }
  // Across the run (level) and up: the plane square to the run's heading.
  const across = new THREE.Vector3(-end.direction.y, end.direction.x, 0);
  const up = new THREE.Vector3(0, 0, 1);
  const centre = new THREE.Vector3(end.point.x, end.point.y, end.z);
  const curve = new THREE.CatmullRomCurve3(loop.map(([u, v]) => centre.clone().addScaledVector(across, u).addScaledVector(up, v)), true, 'centripetal');
  return new THREE.TubeGeometry(curve, end.round ? 96 : 128, END_RING_TUBE_MM, 6, true);
}

/** Rings round a segment's two ends, standing clear of it: where it starts and stops, as the plan's brackets show; null for none (a riser). */
export function ductSegmentEndRings(scene: readonly HvacElement[], settings: DuctDesignSettings, runId: string, key: string): THREE.Mesh | null {
  const element = scene.find((candidate) => candidate.id === runId);
  const plan = element ? getDuctRunPlan(element, scene, settings) : null;
  const parts = (plan ? segmentEnds(plan, key) : []).map(endRingGeometry);
  if (parts.length === 0) return null;
  const geometry = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
  if (parts.length > 1) parts.forEach((part) => part.dispose());
  if (!geometry) return null;
  const mesh = new THREE.Mesh(geometry, FOCUS_RING_MATERIAL);
  mesh.name = `duct-segment-ends-${runId}-${key}`;
  return mesh;
}

/** The meshes a duct run is drawn with (visible ones, not its supports or their inserts), for an outline of the whole run. */
export function ductRunMeshes(root: THREE.Object3D, runId: string): THREE.Mesh[] {
  const group = root.children.find((object) => object.userData.hvacElementId === runId && object.userData.hvacElementType === 'duct' && object.visible);
  const meshes: THREE.Mesh[] = [];
  group?.traverse((object) => {
    if (object instanceof THREE.Mesh && object.visible && !object.name.startsWith('duct-supports')) meshes.push(object);
  });
  return meshes;
}

/** How far a card keeps clear of a tee's grips (px), as of a straight's on the plan. */
const TEE_GRIP_CLEARANCE_PX = 18;

/**
 * A segment's box (its anchor piece's, when the focus has one) as `camera`
 * sees it, in client pixels of a canvas whose client rect is `host`; null when
 * it is wholly behind the camera or off the drawing. `revealScale` is the
 * view's height reveal (planSheetTransform.modelRevealScaleForPolar): through
 * the 2D -> 3D handover the duct is drawn flatter than it is.
 */
export function segmentClientRect3D(
  scene: readonly HvacElement[],
  settings: DuctDesignSettings,
  focus: Pick<DuctSegmentFocus, 'runId' | 'key' | 'anchorMark'>,
  camera: THREE.Camera,
  host: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  revealScale = 1,
): ScreenRect | null {
  const element = scene.find((candidate) => candidate.id === focus.runId);
  const plan = element ? getDuctRunPlan(element, scene, settings) : null;
  const bounds = plan ? segmentBounds3D(plan, focus.key, focus.anchorMark) : null;
  if (!bounds || host.width <= 0 || host.height <= 0) return null;
  camera.updateMatrixWorld();
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const clip = modelPointToWorld({ x, y }, z * revealScale).project(camera);
        if (!Number.isFinite(clip.x) || !Number.isFinite(clip.y) || clip.z < -1 || clip.z > 1) continue;
        xs.push(host.left + ((clip.x + 1) / 2) * host.width);
        ys.push(host.top + ((1 - clip.y) / 2) * host.height);
      }
    }
  }
  if (xs.length === 0) return null;
  const rect: ScreenRect = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  // Wholly off the drawing: no card.
  if (rect.right < host.left || rect.left > host.left + host.width || rect.bottom < host.top || rect.top > host.top + host.height) return null;
  // A radius take-off's tee grips sit on its three joints: its card keeps clear of them.
  const tee = focus.key === 'start:takeoff' ? ductTeeFigures(scene, settings, focus.runId) : null;
  if (tee) {
    const around = teeJointPoints(tee).flatMap((point) => {
      const clipped = modelPointToWorld({ x: point.x, y: point.y }, point.z * revealScale).project(camera);
      return Number.isFinite(clipped.x) && Number.isFinite(clipped.y) && clipped.z >= -1 && clipped.z <= 1
        ? [{ x: host.left + ((clipped.x + 1) / 2) * host.width, y: host.top + ((1 - clipped.y) / 2) * host.height }] : [];
    });
    if (around.length) {
      rect.avoid = {
        left: Math.min(rect.left, ...around.map((point) => point.x)) - TEE_GRIP_CLEARANCE_PX, top: Math.min(rect.top, ...around.map((point) => point.y)) - TEE_GRIP_CLEARANCE_PX,
        right: Math.max(rect.right, ...around.map((point) => point.x)) + TEE_GRIP_CLEARANCE_PX, bottom: Math.max(rect.bottom, ...around.map((point) => point.y)) + TEE_GRIP_CLEARANCE_PX,
      };
    }
  }
  // The leader line ends on the piece itself: inside its outline, half way up it.
  const mark = focus.anchorMark ?? (plan ? ductSegmentOf(plan, focus.key)?.marks[0] ?? null : null);
  const point = plan && mark ? pieceHotspot3D(plan, mark) : null;
  const clip = point ? modelPointToWorld({ x: point.x, y: point.y }, point.z * revealScale).project(camera) : null;
  if (clip && Number.isFinite(clip.x) && Number.isFinite(clip.y) && clip.z >= -1 && clip.z <= 1) {
    rect.pinX = host.left + ((clip.x + 1) / 2) * host.width;
    rect.pinY = host.top + ((1 - clip.y) / 2) * host.height;
  }
  return rect;
}
