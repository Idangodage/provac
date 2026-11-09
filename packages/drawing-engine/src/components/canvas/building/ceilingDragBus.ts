/**
 * A ceiling's level being dragged or set (plans/unit-height-and-ceiling-move.md), from wherever: its handle in 3D,
 * its level tag on the plan, the Building panel's section picture, or a typed level. The canvas takes these
 * (DrawingCanvas: the units the ceiling carries and their services previewed live, settled with the drains when the
 * pointer rests, and the whole stored as one undo step on release); each origin draws its own level as it goes.
 */
export interface CeilingDragEvent {
  /** move: the level as dragged (preview); end: let go there (store it); cancel: drop it; set: a typed level (store it). */
  phase: 'move' | 'end' | 'cancel' | 'set';
  partId: string;
  levelMm: number;
  /** The pointer (client pixels), for the readout. */
  client?: { x: number; y: number };
}

export interface CeilingDragOutcome {
  /** The level it goes to (as asked, or stopped short), and why short. */
  levelMm: number;
  limitedBy: string | null;
  readout: string;
}

type CeilingDragHandler = (event: CeilingDragEvent) => CeilingDragOutcome | null;
let handler: CeilingDragHandler | null = null;

/** The canvas takes (or, with null, gives up) ceiling drags. */
export function setCeilingDragHandler(next: CeilingDragHandler | null): void {
  handler = next;
}

/** Send a ceiling drag event; what the level comes to (null: no canvas took it, or the drag ended). */
export function ceilingDrag(event: CeilingDragEvent): CeilingDragOutcome | null {
  return handler ? handler(event) : null;
}
