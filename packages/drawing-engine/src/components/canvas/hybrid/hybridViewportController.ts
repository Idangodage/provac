'use client';

/**
 * THE one camera owner for the board — camera-controls wrapper following the
 * reference app's ViewportController (D:\myWorks\Advance canvas board,
 * docs/SPEC.md §10) practice:
 *
 *  - The CAMERA owns all navigation: wheel = zoom-to-cursor, MMB = truck (pan),
 *    RMB = rotate (plan⇄tilt magnetics), Shift+RMB = pan, two-finger touch =
 *    pinch-zoom+pan. LMB is NEVER the camera's — tools own it (reference LAW 6).
 *  - Everything else DERIVES from the camera: each frame the host reads
 *    `deriveBoardView()` (the flat-equivalent Fabric viewport of the current
 *    camera pose) and applies it to the Fabric canvas, refs, and store.
 *    The old direction (Fabric wheel/pan → camera `syncBoard`) is gone.
 *  - Ortho / parallel projection, Z-up, frustum in pixels with
 *    `zoom = px-per-mm`, so polar 0 (top-down) reads 1:1 with the 2D board.
 *  - RMB opens PLAN→TILT (max polar 58°) pivoting under the cursor; releasing
 *    near flat (polar < 5°) snaps back to exact plan.
 */
import CameraControls from 'camera-controls';
import * as THREE from 'three';

import {
  HYBRID_VIEW_TRANSITION_SECONDS,
  nearestEquivalentAzimuth,
  sampleHybridViewTransition,
  type HybridViewTransitionPose,
} from './hybridViewTransition';
import {
  resolveOrthographicFit,
  resolveOrthographicFitForPose,
} from './hybridViewportFit';
import {
  clampOrthoZoom,
  deriveBoardViewFromCamera,
  resolveHybridCameraViewFromPose,
  resolveHybridCameraViewPose,
  screenToWorldOnPlaneZ,
  type DerivedBoardView,
  type HybridCameraView,
} from './hybridViewportMath';
import { PLAN_SQUARE_UP_AZIMUTH_RAD } from './planSheetTransform';

CameraControls.install({ THREE });

// All numeric pose/projection math lives in hybridViewportMath.ts (pure,
// property-tested — the reference-app practice). This class only owns the
// camera-controls wiring and input mapping.
export type { DerivedBoardView } from './hybridViewportMath';
export type { HybridCameraView } from './hybridViewportMath';

const TILT_MAX_POLAR = THREE.MathUtils.degToRad(58);
const PLAN_SNAP_POLAR = THREE.MathUtils.degToRad(5);
/** Magnetic azimuth squaring: releasing within this of square snaps to 0 (the plan's tools key off the same band). */
const PLAN_SNAP_AZIMUTH = PLAN_SQUARE_UP_AZIMUTH_RAD;
const FLAT_POLAR_EPSILON = THREE.MathUtils.degToRad(0.02);

export class HybridViewportController {
  readonly camera: THREE.OrthographicCamera;
  private controls: CameraControls | null = null;
  private el: HTMLElement | null = null;
  private capHandlers: Array<[string, EventListener]> = [];
  private windowHandlers: Array<[string, EventListener]> = [];
  private documentHandlers: Array<[string, EventListener]> = [];
  private readonly navigationPointers = new Set<number>();
  private rotatePointerId: number | null = null;
  private planeZ = 0;
  private viewport = { width: 2, height: 2 };
  private readonly contentBounds = new THREE.Box3();
  private viewTransition: {
    from: HybridViewTransitionPose;
    to: HybridViewTransitionPose;
    elapsed: number;
    requestedView: HybridCameraView;
    lockPlan: boolean;
  } | null = null;
  private lastPlanFraming: { target: THREE.Vector3; zoom: number } | null = null;
  /** Explicit Fit follows the model across views until manual navigation. */
  private followFit = false;
  /**
   * True while the RMB tilt gesture is physically held. camera-controls fires
   * `rest` whenever damping settles — INCLUDING mid-drag when the pointer
   * pauses — and back-snapping then would gradually pull a held gesture back
   * to 2D. The plan back-snap must only ever run after release.
   */
  private rotateGestureActive = false;
  /** Called on any camera change (input or damping tween) so the host can pump a frame. */
  onChange: (() => void) | null = null;

  constructor() {
    // The render pump tightens this around live scene bounds. Keep the
    // pre-content fallback finite too: an orthographic 1..1e9 range has only
    // ~60 mm depth precision and makes nested pipe surfaces bleed through.
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2_000_000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(0, 0, 1_000_000);
  }

  attach(el: HTMLElement, width: number, height: number): void {
    this.el = el;
    const controls = new CameraControls(this.camera, el);
    this.controls = controls;
    controls.dollyToCursor = true;
    controls.smoothTime = 0.08;
    controls.draggingSmoothTime = 0.045;
    controls.minZoom = clampOrthoZoom(0);
    controls.maxZoom = clampOrthoZoom(Number.POSITIVE_INFINITY);

    const A = CameraControls.ACTION;
    // Reference §10 input map: camera owns navigation, tools own LMB.
    controls.mouseButtons.left = A.NONE;
    controls.mouseButtons.middle = A.TRUCK;
    controls.mouseButtons.wheel = A.ZOOM; // ortho zoom-to-cursor
    controls.mouseButtons.right = A.ROTATE;
    controls.touches.one = A.NONE;
    controls.touches.two = A.TOUCH_ZOOM_TRUCK;
    controls.touches.three = A.TOUCH_ROTATE;

    // Start in PLAN: polar locked to 0 (top-down == the 2D board).
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = 0;
    void controls.setLookAt(0, 0, 1_000_000, 0, 0, 0, false);

    const kick = (): void => this.onChange?.();
    controls.addEventListener('update', kick);
    controls.addEventListener('controlstart', () => {
      this.interruptViewTransition();
      kick();
    });
    controls.addEventListener('control', kick);
    controls.addEventListener('wake', kick);
    controls.addEventListener('transitionstart', kick);
    controls.addEventListener('controlend', () => this.planBackSnap());
    controls.addEventListener('rest', () => this.planBackSnap());

    // Capture-phase adjustments BEFORE camera-controls sees the event
    // (reference practice): RMB opens the tilt band + pivots under the cursor;
    // Shift+RMB pans instead; Shift+wheel is precision zoom; trackpad
    // horizontal two-finger scroll trucks.
    this.cap(el, 'pointerdown', (ev) => {
      const e = ev as PointerEvent;
      if (e.pointerType === 'touch' || e.button === 1 || e.button === 2) {
        this.navigationPointers.add(e.pointerId);
      }
      if (e.button === 1 || e.button === 2) this.interruptViewTransition();
      if (e.button !== 2) return;
      if (e.shiftKey) {
        controls.mouseButtons.right = A.TRUCK;
        return;
      }
      this.rotateGestureActive = true;
      this.rotatePointerId = e.pointerId;
      controls.mouseButtons.right = A.ROTATE;
      // Preserve the established PLAN->TILT limit, but do not clamp an
      // explicit front/side elevation the instant RMB orbit begins.
      controls.maxPolarAngle = Math.max(TILT_MAX_POLAR, controls.polarAngle);
      const rect = el.getBoundingClientRect();
      const hit = this.screenToPlane(e.clientX - rect.left, e.clientY - rect.top);
      if (hit) controls.setOrbitPoint(hit.x, hit.y, hit.z);
    });
    // Release ends the gesture wherever the pointer is (window, capture phase:
    // camera-controls may have pointer capture) — only THEN may plan back-snap.
    const endRotateGesture = (ev: Event): void => {
      const e = ev as PointerEvent;
      // Mouse buttons share a pointer ID. Releasing another button must not
      // discard the orbit/pan owner while a navigation button remains held.
      if (e.pointerType !== 'touch' && (e.buttons & 6) !== 0) return;
      if (!this.navigationPointers.delete(e.pointerId)) return;
      if (this.rotatePointerId === e.pointerId) {
        this.rotateGestureActive = false;
        this.rotatePointerId = null;
      }
      // Document-level pointerup can be intercepted by a tool. Finish the
      // final navigation pointer in capture phase, retaining normal damping.
      if (this.navigationPointers.size === 0) controls.cancel();
      this.planBackSnap();
    };
    this.capWindow('pointerup', endRotateGesture);
    const cancelPointer = (ev: Event): void => {
      if (this.navigationPointers.has((ev as PointerEvent).pointerId)) this.cancelNavigation();
    };
    this.capWindow('pointercancel', cancelPointer);
    this.cap(el, 'lostpointercapture', cancelPointer);
    this.capWindow('blur', () => this.cancelNavigation());
    this.capWindow('pointermove', (ev) => {
      const e = ev as PointerEvent;
      // A release outside the window may have no pointerup here. Recover
      // before camera-controls sees a buttons=0 move and forgets its action.
      if (e.pointerType !== 'touch' && (e.buttons & 6) === 0
        && this.navigationPointers.has(e.pointerId)) this.cancelNavigation();
    });
    const cancelHiddenNavigation = (): void => {
      if (el.ownerDocument.hidden) this.cancelNavigation();
    };
    el.ownerDocument.addEventListener('visibilitychange', cancelHiddenNavigation);
    this.documentHandlers.push(['visibilitychange', cancelHiddenNavigation]);
    this.cap(el, 'wheel', (ev) => {
      const e = ev as WheelEvent;
      this.interruptViewTransition();
      controls.dollySpeed = e.shiftKey ? 0.2 : 1.0;
      if (!e.ctrlKey && e.deltaX !== 0) {
        e.preventDefault();
        e.stopPropagation();
        this.truckPixels(e.deltaX, e.deltaY);
      }
    });
    // RMB is reserved for the tilt gesture — no browser menu.
    this.cap(el, 'contextmenu', (ev) => ev.preventDefault());

    this.setSize(width, height);
  }

  /**
   * Programmatic view set (store→camera bridge: initial pose, toolbar zoom
   * buttons, fit). NOT called per frame — the camera is the owner; per-frame
   * flow is the other way (`deriveBoardView`).
   */
  setBoardView(pxPerMm: number, centerWorldX: number, centerWorldY: number, planeZ = 0): void {
    if (!this.controls) return;
    if (
      !Number.isFinite(pxPerMm) ||
      pxPerMm <= 0 ||
      !Number.isFinite(centerWorldX) ||
      !Number.isFinite(centerWorldY) ||
      !Number.isFinite(planeZ)
    ) {
      return;
    }
    this.planeZ = planeZ;
    this.interruptViewTransition();
    // Clear any RMB-pivot focal offset first: with an offset, the TARGET does
    // not project to the screen centre, so a target-based set would disagree
    // with the pose-based derivation forever (the derive→store→bridge loop
    // would never converge and the board would drift/rubber-band).
    this.controls.setFocalOffset(0, 0, 0, false);
    void this.controls.zoomTo(clampOrthoZoom(pxPerMm), false);
    void this.controls.moveTo(centerWorldX, centerWorldY, planeZ, false);
    this.onChange?.();
  }

  /**
   * The flat-equivalent Fabric viewport of the CURRENT camera pose — the
   * single source every DOM layer derives from each frame. Valid at any tilt:
   * the plan sheet transform composes the tilt on top of this flat mapping.
   *
   * POSE-based, never target-based: `setOrbitPoint` (RMB pivot-under-cursor)
   * moves camera-controls' target to the CURSOR point while keeping the view
   * via a focal offset — so the target does NOT project to the screen centre.
   * Deriving from the target made the whole board jump to re-centre on the
   * cursor the moment RMB went down. Unprojecting the actual screen centre
   * onto the board plane is correct for any target/focal-offset state.
   */
  deriveBoardView(): DerivedBoardView {
    this.camera.updateMatrixWorld();
    return deriveBoardViewFromCamera(
      this.camera,
      this.viewport,
      this.planeZ,
      this.controls?.getTarget(new THREE.Vector3(), false),
    );
  }

  /** Pan by screen pixels (trackpad horizontal scroll / external pan calls). */
  truckPixels(dxPx: number, dyPx: number): void {
    if (!this.controls) return;
    if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return;
    this.interruptViewTransition();
    const mmPerPx = 1 / Math.max(this.camera.zoom, 1e-9);
    // Sign matches the reference app: scroll right/down moves content left/up.
    void this.controls.truck(-dxPx * mmPerPx, -dyPx * mmPerPx, false);
    this.onChange?.();
  }

  setSize(width: number, height: number): void {
    const w = Number.isFinite(width) ? Math.max(1, width) : this.viewport.width;
    const h = Number.isFinite(height) ? Math.max(1, height) : this.viewport.height;
    this.viewport = { width: w, height: h };
    this.camera.left = -w / 2;
    this.camera.right = w / 2;
    this.camera.top = h / 2;
    this.camera.bottom = -h / 2;
    this.camera.updateProjectionMatrix();
  }

  /** Store render-world bounds for canonical-view and explicit Fit commands. */
  setContentBounds(bounds: THREE.Box3): void {
    const values = [
      bounds.min.x,
      bounds.min.y,
      bounds.min.z,
      bounds.max.x,
      bounds.max.y,
      bounds.max.z,
    ];
    if (bounds.isEmpty() || values.every(Number.isFinite)) {
      this.contentBounds.copy(bounds);
    }
  }

  /**
   * Fit visible content while preserving the exact requested camera pose.
   * camera-controls' built-in fit rounds isometric cameras to the nearest
   * principal axis, so ProvacX uses the eight-corner projection solver.
   */
  fitContent(
    view?: HybridCameraView,
    animate = true,
    paddingPx = 24,
  ): boolean {
    if (!this.controls) return false;
    const live = this.capturePose();
    // Fit during a view change continues toward that requested orientation.
    const destination = this.viewTransition?.to ?? live;
    const fit = view
      ? resolveOrthographicFit(
          this.contentBounds,
          this.viewport,
          view,
          paddingPx,
        )
      : resolveOrthographicFitForPose(
          this.contentBounds,
          this.viewport,
          {
            polar: destination.polar,
            azimuth: destination.azimuth,
          },
          paddingPx,
        );
    if (!fit) return false;
    this.followFit = true;
    this.beginViewTransition({
      ...destination,
      ...(view ? resolveHybridCameraViewPose(view) : {}),
      target: fit.target,
      focalOffset: new THREE.Vector3(),
      zoom: fit.zoom,
    }, view ?? this.cameraView, animate, view ? view === 'plan' : destination.polar <= FLAT_POLAR_EPSILON);
    return true;
  }

  /** Per-frame pump — returns true while camera-controls is still animating. */
  update(delta: number, elapsedDelta = delta): boolean {
    if (!this.controls) return false;
    const transition = this.viewTransition;
    if (transition) {
      transition.elapsed += Number.isFinite(elapsedDelta) ? Math.max(0, elapsedDelta) : 0;
      const progress = transition.elapsed >= HYBRID_VIEW_TRANSITION_SECONDS - 1e-9
        ? 1
        : transition.elapsed / HYBRID_VIEW_TRANSITION_SECONDS;
      this.applyPose(sampleHybridViewTransition(transition.from, transition.to, progress));
      // Keep the transition guard through update: camera-controls can emit
      // `rest` on every sampled frame, including just after leaving plan.
      this.controls.update(delta);
      this.camera.updateMatrixWorld();
      if (progress >= 1) {
        if (transition.lockPlan) this.controls.maxPolarAngle = 0;
        this.viewTransition = null;
      }
      return true;
    }
    return this.controls.update(delta);
  }

  /**
   * Programmatic return to flat plan (double-click / reset / 2D button).
   * Returns azimuth to 0 as well: the flat Fabric board cannot represent a
   * rotated view, so PLAN means polar 0 AND azimuth 0 — otherwise the grid
   * renders rotated/offset under the unrotated plan (the "plane jumped" bug).
   */
  resetToPlan(animate = true): void {
    this.setCameraView('plan', animate);
  }

  /** Set one of the canonical manipulation views without moving the model. */
  setCameraView(view: HybridCameraView, animate = true): void {
    if (!this.controls) return;
    const live = this.capturePose();
    const previousView = this.cameraView;
    const center = this.screenToPlane(this.viewport.width / 2, this.viewport.height / 2);
    if (this.isFlatView(FLAT_POLAR_EPSILON) && center) {
      this.lastPlanFraming = { target: center.clone(), zoom: live.zoom };
    }
    const pose = resolveHybridCameraViewPose(view);
    const fromElevation = previousView === 'front' || previousView === 'side';
    const restore = view === 'plan' && fromElevation ? this.lastPlanFraming : null;
    const fit = this.followFit || view === 'front' || view === 'side'
      ? resolveOrthographicFit(this.contentBounds, this.viewport, view, 24)
      : null;
    this.beginViewTransition({
      ...live,
      ...pose,
      // Floor projection is undefined in elevation; retain a finite target.
      target: fit?.target ?? restore?.target ?? (!fromElevation ? center : null) ?? live.target,
      zoom: fit?.zoom ?? restore?.zoom ?? live.zoom,
      focalOffset: new THREE.Vector3(),
    }, view, animate, view === 'plan');
  }

  setFrontView(animate = true): void {
    this.setCameraView('front', animate);
  }

  setSideView(animate = true): void {
    this.setCameraView('side', animate);
  }

  setIsometricView(animate = true): void {
    this.setCameraView('iso', animate);
  }

  /**
   * SketchUp-style explicit 2D↔3D toggle: SmoothDamp the camera to the given
   * polar tilt (camera-only — the model never moves). Pivots on the current
   * target, exactly like the RMB gesture.
   */
  tiltTo(polarRad: number, animate = true): void {
    if (!this.controls) return;
    if (!Number.isFinite(polarRad)) return;
    if (polarRad <= PLAN_SNAP_POLAR) {
      this.resetToPlan(animate);
      return;
    }
    this.beginViewTransition({
      ...this.capturePose(),
      polar: Math.min(polarRad, TILT_MAX_POLAR),
    }, 'iso', animate, false);
  }

  /**
   * Turn the camera to a polar / azimuth pose about its current target
   * (camera-only, like the RMB orbit): looking at a fitting from a chosen side.
   */
  orbitTo(polarRad: number, azimuthRad: number, animate = true): void {
    if (!this.controls || !Number.isFinite(polarRad) || !Number.isFinite(azimuthRad)) return;
    this.beginViewTransition({
      ...this.capturePose(),
      polar: Math.min(Math.max(polarRad, 0), Math.PI / 2),
      azimuth: azimuthRad,
    }, 'iso', animate, false);
  }

  get isTilted(): boolean {
    return (this.controls?.polarAngle ?? 0) > FLAT_POLAR_EPSILON;
  }

  get polar(): number {
    return this.controls?.polarAngle ?? 0;
  }
  get azimuth(): number {
    return this.controls?.azimuthAngle ?? 0;
  }
  get cameraView(): HybridCameraView {
    return this.viewTransition?.requestedView ?? resolveHybridCameraViewFromPose(this.polar, this.azimuthWrapped);
  }
  get isTransitioning(): boolean {
    return this.viewTransition !== null;
  }
  /** Azimuth wrapped to (−π, π] — camera-controls accumulates full turns. */
  get azimuthWrapped(): number {
    const az = this.controls?.azimuthAngle ?? 0;
    return THREE.MathUtils.euclideanModulo(az + Math.PI, Math.PI * 2) - Math.PI;
  }

  /**
   * True only when the view is the exact flat plan: polar AND azimuth at 0.
   * The DOM sheet may only drop its CSS matrix (for crisp text) in this state
   * — with any residual rotation the matrix must stay applied or the plan
   * visibly mismatches the grid.
   */
  isFlatView(epsilonRad: number): boolean {
    return this.polar <= epsilonRad && Math.abs(this.azimuthWrapped) <= epsilonRad;
  }

  dispose(): void {
    this.viewTransition = null;
    this.navigationPointers.clear();
    this.rotatePointerId = null;
    this.rotateGestureActive = false;
    for (const [name, fn] of this.capHandlers) this.el?.removeEventListener(name, fn, true);
    this.capHandlers = [];
    if (typeof window !== 'undefined') {
      for (const [name, fn] of this.windowHandlers) window.removeEventListener(name, fn, true);
    }
    this.windowHandlers = [];
    for (const [name, fn] of this.documentHandlers) this.el?.ownerDocument.removeEventListener(name, fn);
    this.documentHandlers = [];
    this.controls?.dispose();
    this.controls = null;
    this.el = null;
  }

  private capturePose(): HybridViewTransitionPose {
    const spherical = this.controls!.getSpherical(new THREE.Spherical(), false);
    return {
      azimuth: spherical.theta,
      polar: spherical.phi,
      distance: spherical.radius,
      zoom: this.camera.zoom,
      target: this.controls!.getTarget(new THREE.Vector3(), false),
      focalOffset: this.controls!.getFocalOffset(new THREE.Vector3(), false),
    };
  }

  private cancelNavigation(): void {
    if (!this.controls || this.navigationPointers.size === 0) return;
    const pose = this.capturePose();
    this.navigationPointers.clear();
    this.rotatePointerId = null;
    // Suppress plan magnetics while cancel() emits controlend. An interrupted
    // gesture must stay at the visible pose, without jumping to its old target.
    this.rotateGestureActive = true;
    this.controls.cancel();
    this.applyPose(pose);
    this.rotateGestureActive = false;
    this.onChange?.();
  }

  private applyPose(pose: HybridViewTransitionPose): void {
    const controls = this.controls!;
    void controls.rotateTo(pose.azimuth, pose.polar, false);
    void controls.dollyTo(pose.distance, false);
    void controls.moveTo(pose.target.x, pose.target.y, pose.target.z, false);
    void controls.setFocalOffset(pose.focalOffset.x, pose.focalOffset.y, pose.focalOffset.z, false);
    void controls.zoomTo(pose.zoom, false);
  }

  private beginViewTransition(
    to: HybridViewTransitionPose,
    requestedView: HybridCameraView,
    animate: boolean,
    lockPlan: boolean,
  ): void {
    const controls = this.controls!;
    const from = this.capturePose();
    this.rotateGestureActive = false;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.max(TILT_MAX_POLAR, from.polar, to.polar);
    this.viewTransition = { from, to, elapsed: 0, requestedView, lockPlan };
    const reducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const unchanged = Math.abs(nearestEquivalentAzimuth(from.azimuth, to.azimuth) - from.azimuth) < 1e-7
      && Math.abs(from.polar - to.polar) < 1e-5
      && Math.abs(from.distance - to.distance) < 1e-6
      && Math.abs(Math.log(from.zoom / to.zoom)) < 1e-9
      && from.target.distanceToSquared(to.target) < 1e-10
      && from.focalOffset.distanceToSquared(to.focalOffset) < 1e-10;
    const animateMotion = animate && !reducedMotion && !unchanged;
    // Freeze pending native damping at the displayed pose. stop() cannot be
    // used here: camera-controls implements it by jumping to the old endpoint.
    this.applyPose(animateMotion ? from : sampleHybridViewTransition(from, to, 1));
    controls.update(0);
    this.camera.updateMatrixWorld();
    if (!animateMotion) {
      if (lockPlan) controls.maxPolarAngle = 0;
      this.viewTransition = null;
    }
    this.onChange?.();
  }

  private interruptViewTransition(): void {
    this.followFit = false;
    if (!this.viewTransition) return;
    // Every tween sample already wrote both the live and destination values
    // in camera-controls, so handing back to input cannot resume an old tween.
    this.viewTransition = null;
    this.onChange?.();
  }

  private planBackSnap(): void {
    if (!this.controls) return;
    // Never snap while the tilt gesture is still held (see rotateGestureActive).
    if (this.rotateGestureActive || this.viewTransition) return;
    if (this.controls.polarAngle < PLAN_SNAP_POLAR && this.controls.maxPolarAngle > 0) {
      // Settle FLAT at the CURRENT orientation (reference SPEC §10: "plan may
      // be rotated in azimuth deliberately") — never spin the scene back to
      // square automatically; the rotated plan renders through the sheet
      // matrix and squaring up is the user's explicit 2D-button action.
      // Only a small magnetic band snaps azimuth home, mirroring the polar
      // back-snap feel.
      this.controls.normalizeRotations();
      void this.controls.rotatePolarTo(0, true);
      if (Math.abs(this.azimuthWrapped) < PLAN_SNAP_AZIMUTH) {
        void this.controls.rotateAzimuthTo(0, true);
      }
      this.controls.maxPolarAngle = 0;
    }
  }

  /** Screen px → world point on the board plane (public conversion API,
   * mirroring the reference ViewportController.screenToWorldOnPlane). */
  screenToPlane(x: number, y: number): THREE.Vector3 | null {
    this.camera.updateMatrixWorld();
    return screenToWorldOnPlaneZ(x, y, this.camera, this.viewport, this.planeZ);
  }

  private cap(el: HTMLElement, name: string, fn: EventListener): void {
    el.addEventListener(name, fn, true);
    this.capHandlers.push([name, fn]);
  }

  private capWindow(name: string, fn: EventListener): void {
    if (typeof window === 'undefined') return;
    window.addEventListener(name, fn, true);
    this.windowHandlers.push([name, fn]);
  }
}
