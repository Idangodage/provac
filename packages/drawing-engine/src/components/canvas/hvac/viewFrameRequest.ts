/**
 * Asks the plan to show an area: DrawingCanvas frames it (centred, with a margin, zoomed no closer than a readable
 * close-up) through the same view path as the toolbar's zoom buttons. Used by the design-check markers and lists to
 * take the user to what they name.
 */
export const FRAME_MODEL_EVENT = 'smart-drawing:frame-model';

export interface FrameModelRequest {
  /** Model millimetres. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function requestFrameModel(bounds: FrameModelRequest): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<FrameModelRequest>(FRAME_MODEL_EVENT, { detail: bounds }));
}

/**
 * The view that shows `bounds` in a host `width` × `height` px with `marginPx` round it: the screen pixels per model
 * pixel (`viewportZoom`, at most `maxPxPerMm` / MM_TO_PX: no closer than a readable close-up) and the pan that puts
 * the area's centre at the host's centre (screen = (model px − pan) × viewportZoom).
 */
export function frameView(bounds: FrameModelRequest, width: number, height: number, mmToPx: number,
  options: { marginPx?: number; maxPxPerMm?: number; minPxPerMm?: number } = {}): { viewportZoom: number; pan: { x: number; y: number } } {
  const margin = options.marginPx ?? 90;
  const spanX = Math.max(bounds.maxX - bounds.minX, 1);
  const spanY = Math.max(bounds.maxY - bounds.minY, 1);
  const fit = Math.min(Math.max(width - 2 * margin, 80) / spanX, Math.max(height - 2 * margin, 80) / spanY);
  const pxPerMm = Math.max(options.minPxPerMm ?? 0.008, Math.min(options.maxPxPerMm ?? 0.25, fit));
  const viewportZoom = pxPerMm / mmToPx;
  const centre = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  return { viewportZoom, pan: { x: centre.x * mmToPx - width / 2 / viewportZoom, y: centre.y * mmToPx - height / 2 / viewportZoom } };
}
