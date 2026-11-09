/**
 * Moves and turns asked for outside the canvas (the Properties panel's "Move
 * by" and "Rotate"): the canvas registers the handlers that run them through
 * the move model with its placement rules, exactly as the arrow keys and `R` do.
 */
import type { Vec3 } from './ductElasticMove';
import type { HvacRotation } from './hvacMoveModel';

/** `seat`: the ceiling's own units (cassettes, terminals) move up or down too (otherwise they keep their level). */
type HvacMoveOptions = { seat?: boolean };
type HvacMoveHandler = (delta: Vec3, options?: HvacMoveOptions) => boolean;
type HvacRotateHandler = (rotation: HvacRotation) => boolean;

let handler: HvacMoveHandler | null = null;
let rotateHandler: HvacRotateHandler | null = null;

/** The canvas takes (or, with null, gives up) the moves asked for elsewhere. */
export function setHvacMoveHandler(next: HvacMoveHandler | null): void {
  handler = next;
}

/** Move the selection by `delta` (mm); false when no canvas took it or nothing moved. */
export function requestHvacMove(delta: Vec3, options?: HvacMoveOptions): boolean {
  return handler ? handler(delta, options) : false;
}

/** The canvas takes (or, with null, gives up) the turns asked for elsewhere. */
export function setHvacRotateHandler(next: HvacRotateHandler | null): void {
  rotateHandler = next;
}

/** Turn the selected units and terminals; false when no canvas took it or nothing turned. */
export function requestHvacRotate(rotation: HvacRotation): boolean {
  return rotateHandler ? rotateHandler(rotation) : false;
}

/** A height drag begun outside the canvas (the Properties panel's height picture): the unit, the press, and its scale. */
export interface HeightDragRequest {
  unitId: string;
  clientX: number;
  clientY: number;
  /** How far the unit moves per screen pixel dragged (mm). */
  mmPerPx: number;
}
type HeightDragHandler = (request: HeightDragRequest) => boolean;
let heightDragHandler: HeightDragHandler | null = null;

/** The canvas takes (or, with null, gives up) height drags begun elsewhere. */
export function setHeightDragHandler(next: HeightDragHandler | null): void {
  heightDragHandler = next;
}

/** Raise or lower a unit by dragging (the move session: live preview, ruler, stops, one undo); false when no canvas took it. */
export function requestHeightDrag(request: HeightDragRequest): boolean {
  return heightDragHandler ? heightDragHandler(request) : false;
}

/** What seating did: the units moved, and why any could not be. */
export interface SeatUnitsOutcome {
  seated: number;
  messages: string[];
}
type SeatUnitsHandler = (unitIds?: readonly string[]) => SeatUnitsOutcome;
let seatHandler: SeatUnitsHandler | null = null;

/** The canvas takes (or, with null, gives up) "Seat units in the ceiling" (building/unitFit.ts). */
export function setSeatUnitsHandler(next: SeatUnitsHandler | null): void {
  seatHandler = next;
}

/** Seat the units off their place in the ceiling (these only, when given), as one undo step. */
export function requestSeatUnits(unitIds?: readonly string[]): SeatUnitsOutcome {
  return seatHandler ? seatHandler(unitIds) : { seated: 0, messages: [] };
}
