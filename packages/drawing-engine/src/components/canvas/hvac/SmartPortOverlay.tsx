'use client';

/**
 * Smart contextual port grips on HVAC units, air terminals, and gullies.
 *
 * Calm by design:
 *  - When idle (no selection), hovering a bare unit or bare diffuser reveals only
 *    its *unconnected* port grips (`+ SA`, `+ RA`, `+ G+L`, `+ CD`) so starting a
 *    run from bare equipment takes a single click with zero menu hunting.
 *  - Once Auto-Route has connected everything, hovering across the drawing shows
 *    nothing at all — zero clutter.
 *  - Selecting a single unit/terminal shows both its unconnected `+` launch pills
 *    and subtle `✓` connected pills (clicking a `✓` pill selects the connected run).
 */
import { Check, Plus } from 'lucide-react';
import { useMemo } from 'react';

import type { HvacElement, Point2D } from '../../../types';
import { MM_TO_PX } from '../scale';

import type { CondensateDesignSettings } from './condensate/condensateSettings';
import {
  layoutSmartPortPills,
  resolveElementConnectionPorts,
  type ScreenAvoidDisc,
  type SmartPortLaunch,
} from './equipmentConnectionState';
import { isTurnableElement } from './move/hvacMoveModel';
import type { HvacUnitSystem } from './units/hvacUnits';

const ROTATE_STEM_PX = 34;
const ROTATE_KNOB_PX = 26;
const HEIGHT_GAP_PX = 14;
const HEIGHT_PILL_W = 22;

function elementCorners(element: HvacElement): Point2D[] {
  const centre = {
    x: element.position.x + element.width / 2,
    y: element.position.y + element.depth / 2,
  };
  const angle = ((element.rotation ?? 0) * Math.PI) / 180;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const x = (sx! * element.width) / 2;
    const y = (sy! * element.depth) / 2;
    return {
      x: centre.x + x * Math.cos(angle) - y * Math.sin(angle),
      y: centre.y + x * Math.sin(angle) + y * Math.cos(angle),
    };
  });
}

function selectionGripAvoidDiscs(
  element: HvacElement,
  width: number,
  toScreenPx: (worldMm: Point2D) => Point2D,
): ScreenAvoidDisc[] {
  const discs: ScreenAvoidDisc[] = [];
  const pts = elementCorners(element).map(toScreenPx);
  const box = {
    minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minY: Math.min(...pts.map((p) => p.y)),
    maxY: Math.max(...pts.map((p) => p.y)),
  };
  if (isTurnableElement(element)) {
    const above = box.minY - ROTATE_STEM_PX - ROTATE_KNOB_PX > 4;
    discs.push({
      x: (box.minX + box.maxX) / 2,
      y: above
        ? box.minY - ROTATE_STEM_PX - ROTATE_KNOB_PX / 2
        : box.maxY + ROTATE_STEM_PX + ROTATE_KNOB_PX / 2,
      radiusPx: 28,
    });
  }
  if (element.type === 'ducted-ac') {
    const right = box.maxX + HEIGHT_GAP_PX + HEIGHT_PILL_W + 70 < width;
    const pillX = right
      ? box.maxX + HEIGHT_GAP_PX + HEIGHT_PILL_W / 2
      : box.minX - HEIGHT_GAP_PX - HEIGHT_PILL_W / 2;
    const pillY = (box.minY + box.maxY) / 2;
    discs.push({ x: pillX, y: pillY, radiusPx: 28 });
    discs.push({ x: pillX + (right ? 34 : -34), y: pillY, radiusPx: 24 });
  }
  return discs;
}

export interface SmartPortOverlayProps {
  enabled: boolean;
  width: number;
  height: number;
  viewportZoom: number;
  panOffset: Point2D;
  hvacElements: readonly HvacElement[];
  selectedIds: readonly string[];
  hoveredElementId: string | null;
  condensateSettings: CondensateDesignSettings;
  unitSystem: HvacUnitSystem;
  onLaunchPort: (launch: SmartPortLaunch) => void;
  onSelectConnected: (ids: string[]) => void;
}

export function SmartPortOverlay({
  enabled,
  width,
  height,
  viewportZoom,
  panOffset,
  hvacElements,
  selectedIds,
  hoveredElementId,
  condensateSettings,
  unitSystem,
  onLaunchPort,
  onSelectConnected,
}: SmartPortOverlayProps) {
  const targetId = selectedIds.length === 1
    ? selectedIds[0]!
    : selectedIds.length === 0
      ? hoveredElementId
      : null;
  const isSelected = selectedIds.length === 1 && targetId === selectedIds[0];

  const ports = useMemo(() => {
    if (!enabled || !targetId) return [];
    const resolved = resolveElementConnectionPorts(
      targetId,
      hvacElements,
      condensateSettings,
      unitSystem,
    );
    // On hover alone, stay completely silent on already-connected ports.
    return isSelected
      ? resolved.filter((port) => port.launch !== null || port.connectedIds.length > 0)
      : resolved.filter((port) => port.launch !== null);
  }, [enabled, targetId, hvacElements, condensateSettings, unitSystem, isSelected]);

  if (!enabled || !targetId || ports.length === 0) return null;

  const targetElement = hvacElements.find((candidate) => candidate.id === targetId);
  const toScreenPx = (worldMm: Point2D): Point2D => ({
    x: -panOffset.x * viewportZoom + worldMm.x * MM_TO_PX * viewportZoom,
    y: -panOffset.y * viewportZoom + worldMm.y * MM_TO_PX * viewportZoom,
  });

  const avoidDiscsPx = isSelected && targetElement
    ? selectionGripAvoidDiscs(targetElement, width, toScreenPx)
    : [];

  const placements = layoutSmartPortPills(ports, toScreenPx, {
    offsetPx: 26,
    minSeparationPx: 32,
    avoidDiscsPx,
  }).filter(
    ({ pillPx }) =>
      pillPx.x >= -48 && pillPx.x <= width + 48 && pillPx.y >= -32 && pillPx.y <= height + 32,
  );

  if (placements.length === 0) return null;

  // (Above the drain layer's markers, z-16: shown only on a hover or a selection, the pills are what is being pointed at.)
  return (
    <div
      className="pointer-events-none absolute left-0 top-0 z-[17] overflow-hidden"
      style={{ width, height }}
      data-testid="smart-port-overlay"
    >
      <svg
        width={width}
        height={height}
        className="pointer-events-none absolute left-0 top-0"
        aria-hidden="true"
      >
        {placements.map(({ port, anchorPx, pillPx }) => (
          <g key={`leader:${port.id}`}>
            <line
              x1={anchorPx.x}
              y1={anchorPx.y}
              x2={pillPx.x}
              y2={pillPx.y}
              stroke={port.color}
              strokeWidth={port.launch ? 1.4 : 1}
              strokeDasharray={port.launch ? undefined : '2.5 2'}
              opacity={port.launch ? 0.85 : 0.45}
            />
            <circle
              cx={anchorPx.x}
              cy={anchorPx.y}
              r={port.launch ? 3.5 : 2.5}
              fill="#ffffff"
              stroke={port.color}
              strokeWidth={1.8}
            />
          </g>
        ))}
      </svg>

      {placements.map(({ port, pillPx }) => {
        const actionable = port.launch !== null;
        return (
          <button
            key={port.id}
            type="button"
            data-smart-port-id={port.id}
            data-smart-port-state={actionable ? 'open' : 'connected'}
            aria-label={port.tooltip}
            title={port.tooltip}
            style={{
              left: pillPx.x,
              top: pillPx.y,
              borderColor: actionable ? port.color : 'rgba(148, 163, 184, 0.7)',
            }}
            className={`pointer-events-auto absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border bg-white/95 px-2 py-0.5 text-[10px] font-semibold tracking-tight shadow-sm backdrop-blur-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${
              actionable
                ? 'cursor-crosshair text-slate-800 hover:scale-105 hover:bg-white hover:shadow-md'
                : 'cursor-pointer text-slate-500 opacity-80 hover:border-slate-400 hover:text-slate-800 hover:opacity-100'
            }`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (port.launch) {
                onLaunchPort(port.launch);
              } else if (port.connectedIds.length > 0) {
                onSelectConnected(port.connectedIds);
              }
            }}
          >
            <span
              className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-white"
              style={{ backgroundColor: actionable ? port.color : '#94a3b8' }}
            >
              {actionable ? (
                <Plus size={9} strokeWidth={3} aria-hidden="true" />
              ) : (
                <Check size={9} strokeWidth={3} aria-hidden="true" />
              )}
            </span>
            <span>{port.badge}</span>
          </button>
        );
      })}
    </div>
  );
}
