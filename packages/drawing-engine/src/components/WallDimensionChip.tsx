"use client";

import type { Canvas } from "fabric";
import { Check, Pencil } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { Wall } from "../types";

import type { HybridViewportController } from "./canvas/hybrid/hybridViewportController";
import { worldToScreen } from "./canvas/hybrid/hybridViewportMath";
import { modelPointToWorld } from "./canvas/modelSpace";
import { MM_TO_PX } from "./canvas/scale";
import { wallLengthChipPosition } from "./canvas/wall/wallLengthChipPosition";

export interface WallDimensionChipProps {
  wall: Wall;
  canvas: Canvas | null;
  projected: boolean;
  controllerRef: RefObject<HybridViewportController | null>;
  viewportWidth: number;
  viewportHeight: number;
  onCommitLength: (edgeId: string, lengthMm: number, anchor: "a" | "b") => void;
}

export function WallDimensionChip({
  wall,
  canvas,
  projected,
  controllerRef,
  viewportWidth,
  viewportHeight,
  onCommitLength,
}: WallDimensionChipProps) {
  const chipRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const editingRef = useRef(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [anchor, setAnchor] = useState<"a" | "b">("a");
  const length = Math.hypot(wall.endPoint.x - wall.startPoint.x, wall.endPoint.y - wall.startPoint.y);
  const initialDraft = String(Number(length.toFixed(3)));

  useLayoutEffect(() => {
    const el = chipRef.current;
    if (!el) return;
    const viewport = { width: viewportWidth, height: viewportHeight };
    const place = (): void => {
      const controller = controllerRef.current;
      if (projected && controller) controller.camera.updateMatrixWorld();
      const screen = (point: Wall["startPoint"]) => {
        if (projected && controller) return worldToScreen(modelPointToWorld(point), controller.camera, viewport);
        const view = canvas?.viewportTransform;
        if (!view) return null;
        return { x: point.x * MM_TO_PX * view[0] + view[4], y: point.y * MM_TO_PX * view[3] + view[5] };
      };
      const start = screen(wall.startPoint);
      const end = screen(wall.endPoint);
      if (!start || !end) return;
      const scale = length > 0 ? Math.hypot(end.x - start.x, end.y - start.y) / length : 0;
      const position = wallLengthChipPosition(start, end, wall.thickness * scale,
        (wall.centerlineOffset ?? 0) * scale, { width: el.offsetWidth, height: el.offsetHeight }, viewport);
      el.style.visibility = position ? "visible" : "hidden";
      if (position) el.style.transform = `translate(${Math.round(position.x)}px, ${Math.round(position.y)}px)`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    const unsubscribe = canvas?.on("after:render", place);
    let frame = 0;
    if (projected) {
      const followCamera = () => { place(); frame = requestAnimationFrame(followCamera); };
      frame = requestAnimationFrame(followCamera);
    }
    return () => {
      unsubscribe?.();
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [canvas, controllerRef, length, projected, viewportWidth, viewportHeight, wall]);

  const value = Number(draft);
  const valid = draft.trim() !== "" && Number.isFinite(value) && value > 0;
  const finish = (save: boolean, returnFocus = false): void => {
    if (!editingRef.current) return;
    editingRef.current = false;
    if (save && valid && value !== Number(initialDraft)) {
      onCommitLength(wall.id, value, anchor);
    }
    setEditing(false);
    if (returnFocus) requestAnimationFrame(() => buttonRef.current?.focus());
  };

  return (
    <div
      ref={chipRef}
      className="absolute left-0 top-0 z-[24] select-none"
      style={{ visibility: "hidden" }}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {editing ? (
        <form
          aria-label="Edit wall length"
          className="flex items-center gap-1 rounded-lg border border-blue-500 bg-white p-1 text-[11px] text-slate-800 shadow-md"
          onSubmit={(event) => { event.preventDefault(); if (valid) finish(true, true); }}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) finish(true); }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") { event.preventDefault(); finish(false, true); }
          }}
        >
          <input autoFocus aria-label="Wall length in millimetres" aria-invalid={!valid}
            className="h-7 w-[64px] rounded px-1 text-right text-xs font-semibold tabular-nums outline-none focus:ring-1 focus:ring-blue-400"
            inputMode="decimal" value={draft} onFocus={(event) => event.target.select()}
            onChange={(event) => setDraft(event.target.value)} />
          <span className="mr-1 text-slate-500">mm</span>
          <button type="button" className="h-7 rounded border-l border-slate-200 px-2 hover:bg-blue-50 focus-visible:outline-blue-600"
            title="Switch the fixed end" onClick={() => setAnchor(anchor === "a" ? "b" : "a")}>
            Fix {anchor === "a" ? "start" : "end"}
          </button>
          <button type="submit" disabled={!valid} aria-label="Apply wall length"
            className="grid size-7 place-items-center rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40">
            <Check size={14} aria-hidden />
          </button>
        </form>
      ) : (
        <button
          type="button"
          ref={buttonRef}
          onClick={() => {
            setDraft(initialDraft);
            editingRef.current = true;
            setEditing(true);
          }}
          aria-label={`Edit wall length, ${Math.round(length)} millimetres`}
          className="group inline-flex min-h-6 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-semibold tabular-nums text-slate-800 shadow-sm transition-colors hover:border-blue-500 hover:text-blue-700 focus-visible:outline-blue-600"
          title="Wall length (mm) — click to edit"
        >
          <span>{Math.round(length).toLocaleString()}</span>
          <span className="font-normal text-slate-500">mm</span>
          <Pencil size={10} aria-hidden className="ml-1 text-blue-600" />
        </button>
      )}
    </div>
  );
}
