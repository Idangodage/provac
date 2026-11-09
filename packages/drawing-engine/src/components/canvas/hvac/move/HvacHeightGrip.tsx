'use client';

/**
 * The height grip of the plan (plans/unit-height-and-ceiling-move.md): a small ↕ pill beside a selected ducted unit,
 * with its bottom's elevation. Dragging it up or down the screen raises or lowers the unit through the move session
 * (the same model, live preview of its ducts, pipes and drains, the height ruler, the stops — seated, the highest
 * that fits, where it was — typed height and one undo step as PageUp/PageDown and the 3D gizmo's Z arrow).
 * Screen-sized; it waits while a drag is in progress.
 */
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useMemo } from 'react';

import type { HvacElement, Point2D } from '../../../../types';
import { MM_TO_PX } from '../../scale';

import type { HvacMoveBegin } from './hvacMoveSession';

/** How far the unit moves for each screen pixel the grip is dragged (mm). */
export const HEIGHT_GRIP_MM_PER_PX = 2;
const GAP_PX = 14;
const PILL_W = 22;
const PILL_H = 40;

function corners(element: HvacElement): Point2D[] {
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = (sx! * element.width) / 2;
    const y = (sy! * element.depth) / 2;
    return { x: centre.x + x * Math.cos(angle) - y * Math.sin(angle), y: centre.y + x * Math.sin(angle) + y * Math.cos(angle) };
  });
}

export function HvacHeightGrip(props: {
  enabled: boolean;
  hidden: boolean;
  width: number;
  height: number;
  viewportZoom: number;
  panOffset: Point2D;
  hvacElements: readonly HvacElement[];
  selectedIds: readonly string[];
  onBeginMove: (request: HvacMoveBegin) => boolean;
}) {
  const { enabled, hidden, width, height, viewportZoom, panOffset, hvacElements, selectedIds, onBeginMove } = props;
  const unit = useMemo(() => {
    if (!enabled || selectedIds.length !== 1) return null;
    const element = hvacElements.find((candidate) => candidate.id === selectedIds[0]);
    return element && element.type === 'ducted-ac' ? element : null;
  }, [enabled, hvacElements, selectedIds]);
  if (!enabled || hidden || !unit) return null;

  const toScreen = (point: Point2D) => ({
    x: -panOffset.x * viewportZoom + point.x * MM_TO_PX * viewportZoom,
    y: -panOffset.y * viewportZoom + point.y * MM_TO_PX * viewportZoom,
  });
  const points = corners(unit).map(toScreen);
  const box = {
    minX: Math.min(...points.map((point) => point.x)), maxX: Math.max(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)), maxY: Math.max(...points.map((point) => point.y)),
  };
  // To the right of the unit, or its left near the view's edge.
  const right = box.maxX + GAP_PX + PILL_W + 70 < width;
  const pill = { x: right ? box.maxX + GAP_PX + PILL_W / 2 : box.minX - GAP_PX - PILL_W / 2, y: (box.minY + box.maxY) / 2 };
  if (pill.x < -PILL_W || pill.x > width + PILL_W || pill.y < -PILL_H || pill.y > height + PILL_H) return null;
  const label = unit.label || 'the unit';
  const centre = { x: unit.position.x + unit.width / 2, y: unit.position.y + unit.depth / 2 };

  return (
    <div className="pointer-events-none absolute left-0 top-0 z-[13] overflow-hidden" style={{ width, height }} data-testid="hvac-height-grip">
      <button
        type="button"
        aria-label={`Raise or lower ${label}`}
        title={`Drag up or down to raise or lower ${label}: it stops seated in the ceiling and at the highest that fits (Alt: free; type a height and Enter). PageUp / PageDown: one step.`}
        className="pointer-events-auto absolute flex -translate-x-1/2 -translate-y-1/2 cursor-ns-resize flex-col items-center justify-center rounded-full bg-white text-teal-700 shadow-md ring-2 ring-teal-600 transition-colors hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-500/50"
        style={{ left: pill.x, top: pill.y, width: PILL_W, height: PILL_H }}
        data-height-grip={unit.id}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const startY = event.clientY;
          // Up the screen raises the unit; its plan place stays exactly.
          const begun = onBeginMove({
            pressedId: unit.id, clientX: event.clientX, clientY: event.clientY,
            resolve: (_clientX, clientY) => ({ x: centre.x, y: centre.y, z: unit.elevation + (startY - clientY) * HEIGHT_GRIP_MM_PER_PX }),
            axes: { x: false, y: false, z: true },
          });
          if (begun) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <ChevronUp size={12} strokeWidth={2.6} aria-hidden="true" />
        <ChevronDown size={12} strokeWidth={2.6} aria-hidden="true" />
      </button>
      <span className="pointer-events-none absolute -translate-y-1/2 whitespace-nowrap rounded bg-white/90 px-1 text-[10px] font-medium tabular-nums text-teal-800 shadow-sm"
        style={right ? { left: pill.x + PILL_W / 2 + 4, top: pill.y } : { left: pill.x - PILL_W / 2 - 4, top: pill.y, transform: 'translate(-100%, -50%)' }}>
        {Math.round(unit.elevation).toLocaleString('en-GB')}
      </span>
    </div>
  );
}
