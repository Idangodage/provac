/**
 * A ceiling's level being dragged, typed or set (plans/unit-height-and-ceiling-move.md, plans/ceiling-height-typed.md),
 * from wherever: its handle in 3D, its level tag on the plan, the Building panel's section picture, a level box. The
 * canvas takes these (DrawingCanvas: the units the ceiling carries and their services previewed live, settled with the
 * drains when the pointer rests, the whole stored as one undo step), and while a drag is on, a number typed sets it
 * exactly ("2450", "+50"; Enter). It tells the drag's origin the level it has come to (`subscribeCeilingDrag`), so a
 * typed level is drawn there too, and when it is finished (Enter stored it: the pointer's release then does nothing).
 */
export interface CeilingDragEvent {
  /**
   * begin: a drag (or a box's preview) starts; move: the level as dragged (preview); end: let go there (store it);
   * cancel: drop it; set: a level to store (a box's Enter).
   */
  phase: 'begin' | 'move' | 'end' | 'cancel' | 'set';
  partId: string;
  levelMm: number;
  /** The pointer (client pixels), for the readout; a box's preview has none (it shows its own line). */
  client?: { x: number; y: number };
  /** begin: a pointer drag (a number may be typed while it is on) or a level box (it types its own). */
  source?: 'drag' | 'field';
  /** The room to give its own ceiling at this level (a copy of `partId`'s), only what is in it moving. */
  ownRoomId?: string;
}

export interface CeilingDragOutcome {
  /** The level it goes to (as asked, or stopped short), and why short. */
  levelMm: number;
  limitedBy: string | null;
  readout: string;
  /** Stored already (Enter while dragging): the drag's origin stops. */
  finished?: boolean;
}

/** A drag as the canvas has it: what its origin draws. */
export interface CeilingDragState {
  partId: string;
  levelMm: number;
  /** A number being typed ("2450", "+50"), or null. */
  typed: string | null;
  finished: boolean;
}

type CeilingDragHandler = (event: CeilingDragEvent) => CeilingDragOutcome | null;
let handler: CeilingDragHandler | null = null;
const listeners = new Set<(state: CeilingDragState | null) => void>();

/** The canvas takes (or, with null, gives up) ceiling drags. */
export function setCeilingDragHandler(next: CeilingDragHandler | null): void {
  handler = next;
}

/** Send a ceiling drag event; what the level comes to (null: no canvas took it, or the drag ended). */
export function ceilingDrag(event: CeilingDragEvent): CeilingDragOutcome | null {
  return handler ? handler(event) : null;
}

/** Hear the drag as the canvas has it (a typed level, finished); null when it is over. Gives back the unsubscribe. */
export function subscribeCeilingDrag(listener: (state: CeilingDragState | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** (The canvas) tell the drag's origin where the drag is. */
export function publishCeilingDrag(state: CeilingDragState | null): void {
  for (const listener of [...listeners]) listener(state);
}
