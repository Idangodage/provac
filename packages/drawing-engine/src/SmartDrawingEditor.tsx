/**
 * Smart Drawing Editor
 * 
 * Main editor component that combines all smart drawing features
 * into a complete HVAC CAD application.
 */

'use client';

import * as fabric from 'fabric';
import {
  PanelLeftClose,
  PanelRightClose,
  Settings,
  Download,
  Upload,
  Save,
  Grid3X3,
  Ruler,
  Move,
  Minus,
  BoxSelect,
  Type,
  ZoomIn,
  ZoomOut,
  Home,
  RotateCcw,
  RotateCw,
  Layers,
  Fan,
  Gauge,
} from 'lucide-react';
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { shallow } from 'zustand/shallow';

import {
  DrawingCanvas,
  Toolbar,
  AttributeQuickToolbar,
  PropertiesPanel,
  ObjectLibraryPanel,
  SymbolPalette,
  ZoomIndicator,
  CoordinatesDisplay,
  AcEquipmentPanel,
} from './components';
import { BuildingPanel } from './components/canvas/building/BuildingPanel';
import { AutoRouteReview, OPEN_AUTO_ROUTE_REVIEW_EVENT, useAutoRouteReviewHostStore, useAutoRouteReviewOpen } from './components/canvas/hvac/AutoRouteReviewPanel';
import { useAirSystemUiStore } from './components/canvas/hvac/duct/airSystemUiStore';
import { isAirSystemUnit } from './components/canvas/hvac/duct/airSystemUnits';
import { UnitDesignPanel } from './components/canvas/hvac/unit/UnitDesignPanel';
import {
  boardSettingsToCanvasProps,
  boardValueFromMm,
  boardValueToMm,
  type BoardMeasurementMode,
  type BoardSettings,
} from './components/canvas/measurement';
import { PX_TO_MM, fromMillimeters, getUnitLabel } from './components/canvas/scale';
import {
  DEFAULT_AC_EQUIPMENT_LIBRARY,
  DEFAULT_ARCHITECTURAL_OBJECT_LIBRARY,
  type AcEquipmentDefinition,
  type ArchitecturalObjectDefinition,
} from './data';
import type { SymbolDefinition } from './data/symbol-library';
import { useSmartDrawingStore } from './store';
import { useDrawingInteractionStore } from './store/interactionStore';
import type { DisplayUnit, DrawingTool, PageLayout } from './types';
import { useRightPanelWidth } from './useRightPanelWidth';
import { safeSetLocalStorageJson } from './utils/safeBrowserStorage';
import type { ManufacturerRuleProfile } from './vrf/rules';


// =============================================================================
// Types
// =============================================================================

export interface SmartDrawingEditorProps {
  /** Unique identifier for the project/drawing */
  projectId?: string;
  /** Initial drawing data to load */
  initialData?: unknown;
  /** Callback when drawing data changes */
  onDataChange?: (data: unknown) => void;
  /** Callback when saving is requested */
  onSave?: (data: unknown) => Promise<void>;
  /** Whether the editor is in read-only mode */
  readOnly?: boolean;
  /** Custom class name */
  className?: string;
  /** Verified manufacturer engineering profile used for VRF routing and validation. */
  vrfRuleProfile?: ManufacturerRuleProfile;
}

/** The toolbox's own modes, and the unit panel that takes their place while an AC unit is selected. */
type ToolboxMode = 'building' | 'ac-equipment';
type LeftPanelMode = ToolboxMode | 'unit';

// (A packaged or rooftop unit and a split system's air handler too: their ducts are sized here as a ducted unit's are.)
const AC_UNIT_TYPES: ReadonlySet<string> = new Set(['ducted-ac', 'ceiling-cassette-ac', 'wall-mounted-ac', 'ceiling-suspended-ac', 'split-ac', 'outdoor-unit', 'packaged-ac', 'air-handler']);

/** An AC unit (indoor or outdoor), as the unit panel takes it. */
function isAcUnit(element: { type: string; category?: string }): boolean {
  return AC_UNIT_TYPES.has(element.type) || element.category === 'indoor-unit' || element.category === 'outdoor-unit';
}

// =============================================================================
// Ribbon Controls
// =============================================================================

type RibbonTone = 'default' | 'accent' | 'ghost';
const PX_PER_INCH = 96;
const MM_PER_INCH = 25.4;
const mmToPx = (mm: number) => (mm / MM_PER_INCH) * PX_PER_INCH;

const SCALE_PRESETS = [
  '1:1',
  '1:2',
  '1:5',
  '1:10',
  '1:20',
  '1:25',
  '1:50',
  '1:100',
  '1:200',
  '1:500',
  '1:1000',
  '2:1',
  '5:1',
  '10:1',
] as const;

function parseScaleRatio(input: string): { drawing: number; real: number } | null {
  const parts = input.split(':');
  if (parts.length !== 2) return null;
  const drawingRaw = parts[0];
  const realRaw = parts[1];
  if (!drawingRaw || !realRaw) return null;
  const drawing = Number.parseInt(drawingRaw, 10);
  const real = Number.parseInt(realRaw, 10);
  if (!Number.isFinite(drawing) || !Number.isFinite(real) || drawing <= 0 || real <= 0) return null;
  return { drawing, real };
}

function RibbonButton({
  icon,
  label,
  onClick,
  disabled,
  tone = 'default',
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: RibbonTone;
}) {
  const toneClasses: Record<RibbonTone, string> = {
    default: 'bg-white border-slate-200/90 text-slate-700 hover:border-slate-300 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
    accent: 'bg-teal-700 border-teal-700 text-white hover:bg-teal-800 hover:border-teal-800 shadow-sm',
    ghost: 'bg-transparent border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        `inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ` +
        `${toneClasses[tone]} ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`
      }
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function ToggleChip({
  icon,
  label,
  active,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={
        `inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ` +
        `${active ? 'bg-white text-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_0_0_1px_rgba(13,148,136,0.22)] font-semibold' : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'} ` +
        `${disabled ? 'opacity-50 cursor-not-allowed' : ''}`
      }
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function RibbonIconButton({
  icon,
  label,
  shortBadge,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  shortBadge?: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`inline-flex h-6 ${shortBadge ? 'px-1.5 gap-1' : 'w-6'} shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-white hover:text-slate-900 hover:shadow-[0_1px_2px_rgba(15,23,42,0.06)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
        disabled ? 'opacity-40 cursor-not-allowed hover:bg-transparent hover:shadow-none' : ''
      }`}
    >
      {icon}
      {shortBadge ? <span aria-hidden="true" className="text-[10px] font-semibold tracking-tight">{shortBadge}</span> : null}
      <span className="sr-only">{label}</span>
    </button>
  );
}

function QuickActionButton({
  icon,
  label,
  active,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        `flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ` +
        `${active ? 'bg-teal-700 text-white border-teal-700 shadow-sm' : 'bg-white text-slate-700 border-slate-200/90 hover:border-slate-300 hover:bg-slate-50'} ` +
        `${disabled ? 'opacity-50 cursor-not-allowed' : ''}`
      }
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

/**
 * Compact "Grid" popover: mode (paper/real), major step in the active unit,
 * sub-divisions, and ruler mode. Writes straight to the persisted board
 * settings so the visible grid AND the snap step change together.
 */
function BoardGridSettings({
  boardSettings,
  displayUnit,
  onChange,
  disabled,
}: {
  boardSettings: BoardSettings;
  displayUnit: DisplayUnit;
  onChange: (settings: Partial<BoardSettings>) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  const gridUnit = boardSettings.gridMode === 'real' ? displayUnit : boardSettings.paperUnit;
  const majorMm = boardSettings.gridMode === 'real'
    ? boardSettings.majorGridRealMm
    : boardSettings.majorGridPaperMm;
  const majorValue = boardValueFromMm(majorMm, gridUnit);
  const minorValue = majorValue / boardSettings.gridSubdivisions;

  const applyMajorValue = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const mm = boardValueToMm(parsed, gridUnit);
    onChange(
      boardSettings.gridMode === 'real'
        ? { majorGridRealMm: mm }
        : { majorGridPaperMm: mm },
    );
  };

  const selectClass =
    'h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
          open
            ? 'border-teal-500 bg-teal-50 text-teal-800'
            : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
        }`}
        title="Grid & ruler settings"
      >
        <Grid3X3 size={13} />
        Grid
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-64 rounded-xl border border-slate-200/90 bg-white/98 p-3.5 shadow-[0_16px_40px_-10px_rgba(15,23,42,0.2)] backdrop-blur-md">
          <p className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Grid &amp; Ruler Calibration</p>
          <div className="space-y-2.5 text-[11.5px] text-slate-600">
            <div className="flex items-center justify-between gap-2">
              <span>Grid mode</span>
              <select
                value={boardSettings.gridMode}
                onChange={(e) => onChange({ gridMode: e.target.value as BoardMeasurementMode })}
                className={selectClass}
              >
                <option value="paper">Paper sheet</option>
                <option value="real">Real world</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Major step ({getUnitLabel(gridUnit)})</span>
              <input
                type="number"
                min={0.1}
                step={boardSettings.gridMode === 'real' ? 100 : 1}
                value={Number.isFinite(majorValue) ? Number(majorValue.toFixed(3)) : 0}
                onChange={(e) => applyMajorValue(e.target.value)}
                className="h-7 w-20 rounded-md border border-slate-200 bg-white px-2 text-right text-[11px] font-medium tabular-nums text-slate-700 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Sub-divisions</span>
              <select
                value={boardSettings.gridSubdivisions}
                onChange={(e) => onChange({ gridSubdivisions: Number.parseInt(e.target.value, 10) })}
                className={selectClass}
              >
                {[1, 2, 4, 5, 8, 10].map((count) => (
                  <option key={count} value={count}>{count}</option>
                ))}
              </select>
            </div>
            <div className="rounded-lg border border-teal-100 bg-teal-50/70 px-2.5 py-1.5 text-[10.5px] font-medium tabular-nums text-teal-900">
              Snap step: {Number(minorValue.toFixed(3))} {getUnitLabel(gridUnit)}
              {boardSettings.gridMode === 'paper' &&
                ` (paper) = ${Number(
                  boardValueFromMm(
                    (majorMm / boardSettings.gridSubdivisions) *
                      (boardSettings.scaleReal / boardSettings.scaleDrawing),
                    displayUnit,
                  ).toFixed(3),
                )} ${getUnitLabel(displayUnit)} real`}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
              <span>Rulers read</span>
              <select
                value={boardSettings.rulerMode}
                onChange={(e) => onChange({ rulerMode: e.target.value as BoardMeasurementMode })}
                className={selectClass}
              >
                <option value="real">Real world ({getUnitLabel(displayUnit)})</option>
                <option value="paper">Paper sheet ({getUnitLabel(boardSettings.paperUnit)})</option>
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EditorRibbon({
  onExportJSON,
  onExportSVG,
  onExportPNG,
  onImport,
  onSave,
  zoomLevel,
  canUndo,
  canRedo,
  onZoomIn,
  onZoomOut,
  onResetView,
  onUndo,
  onRedo,
  saveState,
  lastSavedAt,
  showGrid,
  showRulers,
  snapToGrid,
  onToggleGrid,
  onToggleRulers,
  onToggleSnap,
  pageConfig,
  pageLayouts,
  onPageChange,
  scalePreset,
  onScaleChange,
  boardSettings,
  displayUnit,
  onBoardSettingsChange,
  onDisplayUnitChange,
  readOnly,
}: {
  onExportJSON: () => void;
  onExportSVG: () => void;
  onExportPNG: () => void;
  onImport: () => void;
  onSave?: () => void;
  zoomLevel: number;
  canUndo: boolean;
  canRedo: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onUndo: () => void;
  onRedo: () => void;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  lastSavedAt: string | null;
  showGrid: boolean;
  showRulers: boolean;
  snapToGrid: boolean;
  onToggleGrid: () => void;
  onToggleRulers: () => void;
  onToggleSnap: () => void;
  pageConfig: { width: number; height: number; orientation: 'portrait' | 'landscape' };
  pageLayouts: PageLayout[];
  onPageChange: (layoutId: string) => void;
  scalePreset: string;
  onScaleChange: (value: string) => void;
  boardSettings: BoardSettings;
  displayUnit: DisplayUnit;
  onBoardSettingsChange: (settings: Partial<BoardSettings>) => void;
  onDisplayUnitChange: (unit: DisplayUnit) => void;
  readOnly: boolean;
}) {
  const currentLayoutId =
    pageLayouts.find(
      (layout) =>
        layout.width === pageConfig.width &&
        layout.height === pageConfig.height &&
        layout.orientation === pageConfig.orientation
    )?.id ?? 'custom';
  const pageWidthMm = Math.round((pageConfig.width / PX_PER_INCH) * MM_PER_INCH);
  const pageHeightMm = Math.round((pageConfig.height / PX_PER_INCH) * MM_PER_INCH);

  return (
    <div aria-label="Drawing controls" className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-slate-200/90 bg-white px-3 py-1.5">
      <div className="flex items-center gap-1">
        <RibbonButton icon={<Upload size={13} />} label="Import" onClick={onImport} />
        <div className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-slate-200/90 bg-slate-50/80 p-0.5">
          <RibbonIconButton icon={<Download size={12} />} label="JSON" shortBadge="JSON" onClick={onExportJSON} />
          <RibbonIconButton icon={<Download size={12} />} label="Export SVG" shortBadge="SVG" onClick={onExportSVG} />
          <RibbonIconButton icon={<Download size={12} />} label="Export PNG" shortBadge="PNG" onClick={onExportPNG} />
        </div>
        {onSave && (
          <RibbonButton
            icon={<Save size={13} />}
            label={saveState === 'saving' ? 'Saving…' : 'Save'}
            onClick={onSave}
            disabled={readOnly || saveState === 'saving'}
            tone="accent"
          />
        )}
        {saveState === 'saved' && lastSavedAt && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700" title={`Saved ${lastSavedAt}`}>Saved</span>}
        {saveState === 'error' && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700">Save failed</span>}
      </div>

      <div className="flex items-center gap-1.5 border-l border-slate-200/90 pl-2.5">
        <div className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-slate-200/90 bg-slate-50/80 p-0.5">
          <RibbonIconButton icon={<RotateCcw size={13} />} label="Undo" onClick={onUndo} disabled={!canUndo} />
          <RibbonIconButton icon={<RotateCw size={13} />} label="Redo" onClick={onRedo} disabled={!canRedo} />
        </div>
        <div className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-slate-200/90 bg-slate-50/80 p-0.5">
          <RibbonIconButton icon={<ZoomOut size={13} />} label="Zoom out" onClick={onZoomOut} />
          <span className="min-w-[42px] px-1 text-center text-[11px] font-semibold tabular-nums text-slate-700">{Math.round(zoomLevel * 100)}%</span>
          <RibbonIconButton icon={<ZoomIn size={13} />} label="Zoom in" onClick={onZoomIn} />
          <span className="mx-0.5 h-3.5 w-px bg-slate-200" aria-hidden="true" />
          <RibbonIconButton icon={<Home size={13} />} label="Reset view" onClick={onResetView} />
        </div>
      </div>

      <div className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-slate-200/90 bg-slate-100/80 p-0.5">
        <ToggleChip icon={<Grid3X3 size={13} />} label="Grid" active={showGrid} onClick={onToggleGrid} />
        <ToggleChip icon={<Move size={13} />} label="Snap" active={snapToGrid} onClick={onToggleSnap} />
        <ToggleChip icon={<Ruler size={13} />} label="Rulers" active={showRulers} onClick={onToggleRulers} />
      </div>

      <div className="ml-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <label className="flex min-w-0 items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Sheet</span>
          <select
            value={currentLayoutId}
            onChange={(e) => onPageChange(e.target.value)}
            aria-label="Page"
            className="h-7 w-44 min-w-0 max-w-full rounded-lg border border-slate-200/90 bg-white px-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          >
            {pageLayouts.map((layout) => (
              <option key={layout.id} value={layout.id}>
                {layout.label}
              </option>
            ))}
            <option value="custom">Custom ({pageWidthMm}x{pageHeightMm} mm)</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Scale</span>
          <select
            value={scalePreset}
            onChange={(e) => onScaleChange(e.target.value)}
            className="h-7 rounded-lg border border-slate-200/90 bg-white px-2 text-[11px] font-medium tabular-nums text-slate-700 transition-colors hover:border-slate-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          >
            {SCALE_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {preset}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Unit</span>
          <select
            value={displayUnit}
            onChange={(e) => onDisplayUnitChange(e.target.value as DisplayUnit)}
            className="h-7 rounded-lg border border-slate-200/90 bg-white px-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-slate-300 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          >
            <option value="mm">mm</option>
            <option value="cm">cm</option>
            <option value="m">m</option>
            <option value="ft-in">ft-in</option>
          </select>
        </label>
        <div>
          <BoardGridSettings
            boardSettings={boardSettings}
            displayUnit={displayUnit}
            onChange={onBoardSettingsChange}
            disabled={readOnly}
          />
        </div>
      </div>

    </div>
  );
}

// =============================================================================
// Editor Footer
// =============================================================================

function EditorFooter({
  elementCount,
  areaSummary,
}: {
  elementCount: number;
  areaSummary: {
    totalFloorArea: number;
    usableArea: number;
    circulationArea: number;
  };
}) {
  const mousePosition = useDrawingInteractionStore((state) => state.mousePosition);
  const statusMessage = useSmartDrawingStore((state) => state.processingStatus);
  const displayUnit = useSmartDrawingStore((state) => state.displayUnit);
  // mousePosition is in fabric scene pixels (real mm × MM_TO_PX): convert to
  // the assigned display unit so the readout tracks the board settings.
  const cursorX = fromMillimeters(mousePosition.x * PX_TO_MM, displayUnit);
  const cursorY = fromMillimeters(mousePosition.y * PX_TO_MM, displayUnit);

  return (
    <div className="flex h-7 shrink-0 items-center justify-between border-t border-slate-200/90 bg-white px-3 text-[11px] text-slate-600">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex items-center gap-1.5 font-medium tabular-nums text-slate-700">
          <span className="h-1.5 w-1.5 rounded-full bg-teal-600" aria-hidden="true" />
          {elementCount} {elementCount === 1 ? 'element' : 'elements'}
        </span>
        <span className="hidden h-3.5 w-px bg-slate-200 xl:inline-block" aria-hidden="true" />
        <span className="hidden tabular-nums text-slate-500 xl:inline">
          Floor <span className="font-medium text-slate-700">{areaSummary.totalFloorArea.toFixed(1)} m²</span>
          <span className="mx-1.5 text-slate-300">·</span>
          Usable <span className="font-medium text-slate-700">{areaSummary.usableArea.toFixed(1)} m²</span>
        </span>
        <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />
        <CoordinatesDisplay
          x={cursorX}
          y={cursorY}
          unit={getUnitLabel(displayUnit)}
          className="!px-0 !py-0 !border-0 !shadow-none !bg-transparent text-[11px] tabular-nums"
        />
        {statusMessage && (
          <>
            <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />
            <span className="truncate rounded-md bg-teal-50 px-2 py-0.5 text-[10.5px] font-medium text-teal-800">{statusMessage}</span>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <ZoomIndicator className="!rounded-md !border-slate-200/80 !bg-slate-50 !px-2 !py-0.5 !text-[11px] !font-semibold !tabular-nums !shadow-none" />
      </div>
    </div>
  );
}

// =============================================================================
// Main Editor Component
// =============================================================================

export function SmartDrawingEditor({
  projectId,
  initialData,
  onDataChange,
  onSave,
  readOnly = false,
  className = '',
  vrfRuleProfile,
}: SmartDrawingEditorProps) {
  const PAGE_LAYOUTS: PageLayout[] = [
    { id: 'a4-portrait', label: 'A4 Portrait (210 x 297 mm)', width: mmToPx(210), height: mmToPx(297), orientation: 'portrait' },
    { id: 'a4-landscape', label: 'A4 Landscape (297 x 210 mm)', width: mmToPx(297), height: mmToPx(210), orientation: 'landscape' },
    { id: 'a3-portrait', label: 'A3 Portrait (297 x 420 mm)', width: mmToPx(297), height: mmToPx(420), orientation: 'portrait' },
    { id: 'a3-landscape', label: 'A3 Landscape (420 x 297 mm)', width: mmToPx(420), height: mmToPx(297), orientation: 'landscape' },
    { id: 'a2-portrait', label: 'A2 Portrait (420 x 594 mm)', width: mmToPx(420), height: mmToPx(594), orientation: 'portrait' },
    { id: 'a2-landscape', label: 'A2 Landscape (594 x 420 mm)', width: mmToPx(594), height: mmToPx(420), orientation: 'landscape' },
  ];
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  // While an Auto route preview is open the right panel shows its review, a tab beside Properties: the panel opens for
  // it (the drawing keeps its place) and goes back as it was when the preview closes.
  const autoRouteReviewOpen = useAutoRouteReviewOpen();
  const [rightTab, setRightTab] = useState<'properties' | 'auto-route'>('properties');
  // Its width: resizable by its left edge, one for Properties and one, wider, for the review (useRightPanelWidth.ts).
  const rightPanel = useRightPanelWidth(autoRouteReviewOpen ? 'review' : 'properties');
  const panelBeforeReview = useRef<boolean | null>(null);
  useEffect(() => {
    if (autoRouteReviewOpen) {
      setShowRightPanel((current) => {
        if (panelBeforeReview.current === null) panelBeforeReview.current = current;
        return true;
      });
      setRightTab('auto-route');
      return;
    }
    setRightTab('properties');
    if (panelBeforeReview.current === false) setShowRightPanel(false);
    panelBeforeReview.current = null;
  }, [autoRouteReviewOpen]);
  // This editor shows the review in its side panel: the Auto route toolbar keeps to one row.
  useEffect(() => {
    useAutoRouteReviewHostStore.getState().setHosted(true);
    return () => useAutoRouteReviewHostStore.getState().setHosted(false);
  }, []);
  useEffect(() => {
    const openReview = () => {
      setShowRightPanel(true);
      setRightTab('auto-route');
    };
    window.addEventListener(OPEN_AUTO_ROUTE_REVIEW_EVENT, openReview);
    return () => window.removeEventListener(OPEN_AUTO_ROUTE_REVIEW_EVENT, openReview);
  }, []);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [fabricCanvas, setFabricCanvas] = useState<fabric.Canvas | null>(null);
  const leftPanelRef = useRef<HTMLDivElement>(null);
  const minLeftWidth = 84;
  const [maxLeftWidth, setMaxLeftWidth] = useState(320);
  const [leftPanelWidth, setLeftPanelWidth] = useState(248);
  const [isResizingLeft, setIsResizingLeft] = useState(false);
  const [leftPanelMode, setLeftPanelMode] = useState<LeftPanelMode>('building');
  /** The unit panel opens by itself when one AC unit is selected (remembered with the layout). */
  const [unitPanelAutoOpen, setUnitPanelAutoOpen] = useState(true);
  /** The toolbox mode the unit panel replaced, so deselecting returns to it. */
  const unitPanelReturnMode = useRef<ToolboxMode | null>(null);
  const [leftPanelTab, setLeftPanelTab] = useState<'symbols' | 'objects'>('symbols');
  const [layoutReady, setLayoutReady] = useState(false);
  const [pendingPlacementObjectId, setPendingPlacementObjectId] = useState<string | null>(null);
  const [pendingPlacementEquipmentId, setPendingPlacementEquipmentId] = useState<string | null>(null);
  const [customLibraryObjects, setCustomLibraryObjects] = useState<ArchitecturalObjectDefinition[]>([]);
  const [recentObjectUsage, setRecentObjectUsage] = useState<Record<string, number>>({});
  const compactThreshold = Math.max(minLeftWidth + 28, Math.min(168, maxLeftWidth - 32));
  const isLeftCompact = leftPanelWidth <= compactThreshold;
  const {
    sketches,
    annotations,
    dimensions,
    symbols,
    walls,
    rooms,
    activeTool,
    canUndo,
    canRedo,
    showGrid,
    showRulers,
    snapToGrid,
    pageConfig,
    displayUnit,
    boardSettings,
    hvacElements,
  } = useSmartDrawingStore((state) => ({
    sketches: state.sketches,
    annotations: state.annotations,
    dimensions: state.dimensions,
    dimensionSettings: state.dimensionSettings,
    symbols: state.symbols,
    walls: state.walls,
    rooms: state.rooms,
    activeTool: state.activeTool,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    showGrid: state.showGrid,
    showRulers: state.showRulers,
    snapToGrid: state.snapToGrid,
    pageConfig: state.pageConfig,
    displayUnit: state.displayUnit,
    boardSettings: state.boardSettings,
    hvacElements: state.hvacElements,
  }), shallow);
  const selectedElementIds = useSmartDrawingStore((state) => state.selectedElementIds);
  /** The one AC unit the selection holds (a unit selected with its terminals counts), else null. */
  const selectedAcUnitId = useMemo(() => {
    const selected = new Set(selectedElementIds);
    const units = hvacElements.filter((element) => selected.has(element.id) && isAcUnit(element));
    return units.length === 1 ? units[0]!.id : null;
  }, [hvacElements, selectedElementIds]);
  const {
    loadData,
    exportData,
    setTool,
    undo,
    redo,
    resetView,
    setShowGrid,
    setShowRulers,
    setSnapToGrid,
    setPageConfig,
    setBoardSettings,
    setDisplayUnit,
    setZoom,
    setPanOffset,
  } = useSmartDrawingStore((state) => ({
    loadData: state.loadData,
    exportData: state.exportData,
    setTool: state.setTool,
    undo: state.undo,
    redo: state.redo,
    resetView: state.resetView,
    setShowGrid: state.setShowGrid,
    setShowRulers: state.setShowRulers,
    setSnapToGrid: state.setSnapToGrid,
    setPageConfig: state.setPageConfig,
    setBoardSettings: state.setBoardSettings,
    setDisplayUnit: state.setDisplayUnit,
    setZoom: state.setZoom,
    setPanOffset: state.setPanOffset,
  }), shallow);
  const {
    zoom,
    panOffset,
    setViewTransform: setInteractionViewTransform,
  } = useDrawingInteractionStore((state) => ({
    zoom: state.zoom,
    panOffset: state.panOffset,
    setViewTransform: state.setViewTransform,
  }), shallow);

  const quickActions: { id: DrawingTool; label: string; icon: React.ReactNode }[] = [
    { id: 'wall', label: 'Add Wall', icon: <Minus size={14} /> },
    { id: 'partition-wall', label: 'Partition Wall', icon: <Minus size={14} /> },
    { id: 'room', label: 'Add Room', icon: <BoxSelect size={14} /> },
    { id: 'dimension', label: 'Dimension', icon: <Ruler size={14} /> },
    { id: 'text', label: 'Text', icon: <Type size={14} /> },
  ];
  // All board/sheet context (scale, units, grid, rulers) is store state so it
  // persists with the document and every consumer derives from one source.
  const boardCanvasProps = useMemo(
    () => boardSettingsToCanvasProps(boardSettings, displayUnit),
    [boardSettings, displayUnit],
  );
  const currentScaleRatio = `${boardSettings.scaleDrawing}:${boardSettings.scaleReal}`;
  const currentScalePreset = SCALE_PRESETS.includes(currentScaleRatio as (typeof SCALE_PRESETS)[number])
    ? currentScaleRatio
    : '1:50';
  const applyScaleRatio = useCallback((ratio: string) => {
    const parsed = parseScaleRatio(ratio);
    if (!parsed) return;
    setBoardSettings({ scaleDrawing: parsed.drawing, scaleReal: parsed.real });
  }, [setBoardSettings]);
  const architecturalObjects = useMemo(
    () => [...DEFAULT_ARCHITECTURAL_OBJECT_LIBRARY, ...customLibraryObjects],
    [customLibraryObjects]
  );
  // Calculate total element count
  const elementCount = sketches.length + annotations.length + dimensions.length + symbols.length + walls.length + rooms.length + hvacElements.length;
  const placedEquipmentCountByType = useMemo(() => {
    return hvacElements.reduce<Record<string, number>>((acc, element) => {
      acc[element.type] = (acc[element.type] ?? 0) + 1;
      return acc;
    }, {});
  }, [hvacElements]);
  const placedEquipmentCountByDefinition = useMemo(() => {
    return hvacElements.reduce<Record<string, number>>((acc, element) => {
      const definitionId = element.properties?.definitionId;
      if (typeof definitionId === 'string') acc[definitionId] = (acc[definitionId] ?? 0) + 1;
      return acc;
    }, {});
  }, [hvacElements]);
  const roomEquipmentCounts = useMemo(() => {
    return rooms
      .map((room) => ({
        roomId: room.id,
        roomName: room.name,
        count: hvacElements.filter((element) => element.roomId === room.id).length,
      }))
      .filter((entry) => entry.count > 0)
      .sort((left, right) => right.count - left.count || left.roomName.localeCompare(right.roomName));
  }, [hvacElements, rooms]);

  const areaSummary = useMemo(() => {
    return { totalFloorArea: 0, usableArea: 0, circulationArea: 0 };
  }, []);

  const hydratedDocumentRef = useRef<string | null>(null);

  // The module store is shared, so establish a clean session exactly once per
  // explicit document key. Query refetch identities must never replace live edits.
  useEffect(() => {
    const documentKey = projectId ?? '__standalone-drawing__';
    if (hydratedDocumentRef.current === documentKey) return;
    hydratedDocumentRef.current = documentKey;
    useDrawingInteractionStore.getState().resetInteractionState();
    loadData({ version: '1.0' });
    if (initialData !== undefined && initialData !== null) {
      loadData(initialData as Parameters<typeof loadData>[0]);
    }
  }, [initialData, loadData, projectId]);

  // Notify parent of data changes
  useEffect(() => {
    if (!onDataChange) return;
    if (typeof window === 'undefined') {
      onDataChange(exportData());
      return;
    }

    const timeoutId = window.setTimeout(() => {
      onDataChange(exportData());
    }, 300);

    return () => window.clearTimeout(timeoutId);
  }, [sketches, dimensions, symbols, walls, rooms, hvacElements, exportData, onDataChange]);

  useEffect(() => {
    if (!onSave || saveState === 'saving' || saveState === 'idle') return;
    setSaveState('idle');
  }, [sketches, dimensions, walls, rooms, hvacElements, onSave, saveState]);

  useEffect(() => {
    if (activeTool !== 'select' && pendingPlacementObjectId) {
      setPendingPlacementObjectId(null);
    }
    if (activeTool !== 'select' && pendingPlacementEquipmentId) {
      setPendingPlacementEquipmentId(null);
    }
  }, [activeTool, pendingPlacementEquipmentId, pendingPlacementObjectId]);

  useEffect(() => {
    if (leftPanelMode === 'ac-equipment' && leftPanelWidth < 220) {
      setLeftPanelWidth(Math.min(Math.max(248, minLeftWidth), maxLeftWidth));
    }
    // The unit panel's two-line rows need about 300 px.
    if (leftPanelMode === 'unit' && leftPanelWidth < 300) {
      setLeftPanelWidth(Math.min(312, maxLeftWidth));
    }
  }, [leftPanelMode, leftPanelWidth, maxLeftWidth, minLeftWidth]);

  // One AC unit selected: the left panel becomes its unit panel; deselected, the toolbox it replaced comes back.
  // Not while something is being placed (the toolbox shows what is placed).
  const lastSelectedUnitId = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastSelectedUnitId.current;
    lastSelectedUnitId.current = selectedAcUnitId;
    if (selectedAcUnitId && selectedAcUnitId !== previous) {
      if (!unitPanelAutoOpen || pendingPlacementEquipmentId || pendingPlacementObjectId) return;
      setLeftPanelMode((mode) => {
        if (mode !== 'unit') unitPanelReturnMode.current = mode;
        return 'unit';
      });
    } else if (!selectedAcUnitId && previous) {
      const back = unitPanelReturnMode.current;
      if (!back) return;
      unitPanelReturnMode.current = null;
      setLeftPanelMode((mode) => (mode === 'unit' ? back : mode));
    }
  }, [selectedAcUnitId, unitPanelAutoOpen, pendingPlacementEquipmentId, pendingPlacementObjectId]);

  // A panel asked for the unit panel (the Auto duct card's "Size it in the unit panel", the run inspector).
  useEffect(() => {
    const open = () => {
      setShowLeftPanel(true);
      setLeftPanelMode((mode) => {
        if (mode !== 'unit') unitPanelReturnMode.current = mode;
        return 'unit';
      });
    };
    window.addEventListener('smart-drawing:open-unit-panel', open);
    return () => window.removeEventListener('smart-drawing:open-unit-panel', open);
  }, []);

  // A panel asked for the building's roof, slab and ceiling (Auto route's Building row, a check's fix).
  useEffect(() => {
    const open = () => {
      setShowLeftPanel(true);
      unitPanelReturnMode.current = null;
      setLeftPanelMode('building');
      // (Once the tab is drawn: the section brought into view.)
      window.setTimeout(() => document.querySelector('[data-testid="building-panel"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
    };
    window.addEventListener('smart-drawing:open-building-panel', open);
    return () => window.removeEventListener('smart-drawing:open-building-panel', open);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const rawCustom = window.localStorage.getItem('drawing-library-custom');
      if (rawCustom) {
        const parsed = JSON.parse(rawCustom);
        if (Array.isArray(parsed)) {
          setCustomLibraryObjects(
            parsed.filter((entry): entry is ArchitecturalObjectDefinition => Boolean(entry) && typeof entry === 'object')
          );
        }
      }
      const rawRecent = window.localStorage.getItem('drawing-library-recent');
      if (rawRecent) {
        const parsedRecent = JSON.parse(rawRecent);
        if (parsedRecent && typeof parsedRecent === 'object') {
          setRecentObjectUsage(parsedRecent as Record<string, number>);
        }
      }
    } catch {
      // Ignore malformed persisted values.
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    safeSetLocalStorageJson('drawing-library-custom', customLibraryObjects);
  }, [customLibraryObjects]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    safeSetLocalStorageJson('drawing-library-recent', recentObjectUsage);
  }, [recentObjectUsage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const viewport = window.innerWidth;
    const fallbackLeftOpen = viewport >= 1080;
    const fallbackRightOpen = viewport >= 1320;

    try {
      const raw = window.localStorage.getItem('smart-drawing-layout-v1');
      if (!raw) {
        setShowLeftPanel(fallbackLeftOpen);
        setShowRightPanel(fallbackRightOpen);
        setLayoutReady(true);
        return;
      }
      const parsed = JSON.parse(raw) as {
        showLeftPanel?: boolean;
        showRightPanel?: boolean;
        leftPanelWidth?: number;
        leftPanelMode?: ToolboxMode;
        leftPanelTab?: 'symbols' | 'objects';
        unitPanelAutoOpen?: boolean;
      };

      setShowLeftPanel(typeof parsed.showLeftPanel === 'boolean' ? parsed.showLeftPanel : fallbackLeftOpen);
      setShowRightPanel(typeof parsed.showRightPanel === 'boolean' ? parsed.showRightPanel : fallbackRightOpen);
      if (typeof parsed.leftPanelWidth === 'number' && Number.isFinite(parsed.leftPanelWidth)) {
        setLeftPanelWidth(parsed.leftPanelWidth);
      }
      if (parsed.leftPanelMode === 'building' || parsed.leftPanelMode === 'ac-equipment') {
        setLeftPanelMode(parsed.leftPanelMode);
      }
      if (parsed.leftPanelTab === 'symbols' || parsed.leftPanelTab === 'objects') {
        setLeftPanelTab(parsed.leftPanelTab);
      }
      if (typeof parsed.unitPanelAutoOpen === 'boolean') {
        setUnitPanelAutoOpen(parsed.unitPanelAutoOpen);
      }
    } catch {
      setShowLeftPanel(fallbackLeftOpen);
      setShowRightPanel(fallbackRightOpen);
    } finally {
      setLayoutReady(true);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !layoutReady) return;
    safeSetLocalStorageJson('smart-drawing-layout-v1', {
      showLeftPanel,
      showRightPanel,
      leftPanelWidth,
      // The unit panel belongs to a selection: a reload opens the toolbox it stands in for.
      leftPanelMode: leftPanelMode === 'unit' ? unitPanelReturnMode.current ?? 'ac-equipment' : leftPanelMode,
      leftPanelTab,
      unitPanelAutoOpen,
    });
  }, [layoutReady, showLeftPanel, showRightPanel, leftPanelWidth, leftPanelMode, leftPanelTab, unitPanelAutoOpen]);

  useEffect(() => {
    const handleOpenRoomProperties = () => {
      setShowRightPanel(true);
    };
    const handleOpenPropertiesPanel = () => {
      setShowRightPanel(true);
      setRightTab('properties');
    };

    window.addEventListener(
      'smart-drawing:open-room-properties',
      handleOpenRoomProperties as EventListener
    );
    window.addEventListener(
      'smart-drawing:open-properties-panel',
      handleOpenPropertiesPanel as EventListener
    );
    return () => {
      window.removeEventListener(
        'smart-drawing:open-room-properties',
        handleOpenRoomProperties as EventListener
      );
      window.removeEventListener(
        'smart-drawing:open-properties-panel',
        handleOpenPropertiesPanel as EventListener
      );
    };
  }, []);

  useEffect(() => {
    const updateBounds = () => {
      const viewport = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const nextMax = Math.max(minLeftWidth, Math.min(360, Math.floor(viewport * 0.28)));
      setMaxLeftWidth(nextMax);
      setLeftPanelWidth((current) => Math.min(Math.max(current, minLeftWidth), nextMax));
    };

    updateBounds();
    window.addEventListener('resize', updateBounds);

    return () => {
      window.removeEventListener('resize', updateBounds);
    };
  }, [minLeftWidth]);

  useEffect(() => {
    if (!isResizingLeft || !showLeftPanel) return;

    const handleMove = (event: PointerEvent) => {
      const rect = leftPanelRef.current?.getBoundingClientRect();
      if (!rect) return;
      const next = Math.min(Math.max(event.clientX - rect.left, minLeftWidth), maxLeftWidth);
      setLeftPanelWidth(next);
    };

    const handleUp = () => {
      setIsResizingLeft(false);
    };

    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      document.body.style.userSelect = previousUserSelect;
    };
  }, [isResizingLeft, showLeftPanel, minLeftWidth, maxLeftWidth]);

  const handleSave = useCallback(async () => {
    if (!onSave || readOnly) return;
    try {
      setSaveState('saving');
      await onSave(exportData());
      setLastSavedAt(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      );
      setSaveState('saved');
    } catch (err) {
      console.error('Failed to save drawing:', err);
      setSaveState('error');
    }
  }, [onSave, exportData, readOnly]);

  // Handle canvas ready
  const handleCanvasReady = useCallback((canvas: fabric.Canvas) => {
    setFabricCanvas(canvas);
  }, []);

  // Handle symbol selection from palette
  const handleSymbolSelect = useCallback(
    (symbol: SymbolDefinition) => {
      if (!fabricCanvas || readOnly) return;

      // Add symbol to canvas at center
      const center = fabricCanvas.getCenterPoint();
      const path = new fabric.Path(symbol.svgPath, {
        left: center.x,
        top: center.y,
        fill: 'transparent',
        stroke: '#333',
        strokeWidth: 1,
        scaleX: symbol.defaultWidth * 50,
        scaleY: symbol.defaultHeight * 50,
        originX: 'center',
        originY: 'center',
      });

      fabricCanvas.add(path);
      fabricCanvas.setActiveObject(path);
      fabricCanvas.renderAll();
    },
    [fabricCanvas, readOnly]
  );

  const handleStartObjectPlacement = useCallback((definition: ArchitecturalObjectDefinition) => {
    if (readOnly) return;
    setLeftPanelMode('building');
    setPendingPlacementEquipmentId(null);
    setPendingPlacementObjectId(definition.id);
    setTool('select');
  }, [readOnly, setTool]);

  const handleCancelObjectPlacement = useCallback(() => {
    setPendingPlacementObjectId(null);
  }, []);

  const handleShowBuildingPanel = useCallback(() => {
    unitPanelReturnMode.current = null;
    setLeftPanelMode('building');
    setPendingPlacementEquipmentId(null);
  }, []);

  const handleShowEquipmentPanel = useCallback(() => {
    unitPanelReturnMode.current = null;
    setLeftPanelMode('ac-equipment');
    setPendingPlacementObjectId(null);
  }, []);

  const handleShowUnitPanel = useCallback(() => {
    setLeftPanelMode((mode) => {
      if (mode !== 'unit') unitPanelReturnMode.current = mode;
      return 'unit';
    });
  }, []);

  /** "◂ Toolbox" in the unit panel: the toolbox it replaced; the unit stays selected. */
  const handleUnitPanelBack = useCallback(() => {
    const back = unitPanelReturnMode.current ?? 'ac-equipment';
    unitPanelReturnMode.current = null;
    setLeftPanelMode(back);
  }, []);

  const handleStartEquipmentPlacement = useCallback((definition: AcEquipmentDefinition, options: { forUnitId?: string } = {}) => {
    if (readOnly) return;
    setLeftPanelMode('ac-equipment');
    setPendingPlacementObjectId(null);
    setPendingPlacementEquipmentId(definition.id);
    setTool('select');
    // Air terminals placed while one ducted unit is selected join its air system.
    const isAirTerminal = definition.category === 'air-terminals' || definition.category === 'return-air-terminals';
    let target = options.forUnitId ?? null;
    if (!target && isAirTerminal) {
      const { hvacElements: elements, selectedElementIds } = useSmartDrawingStore.getState();
      const selected = new Set(selectedElementIds);
      const units = elements.filter((element) => selected.has(element.id) && isAirSystemUnit(element));
      target = units.length === 1 ? units[0]!.id : null;
    }
    useAirSystemUiStore.getState().setPlacementTarget(isAirTerminal ? target : null);
  }, [readOnly, setTool]);

  const handleCancelEquipmentPlacement = useCallback(() => {
    setPendingPlacementEquipmentId(null);
    useAirSystemUiStore.getState().setPlacementTarget(null);
  }, []);

  // A panel asked to place a terminal for a unit (the Air system card).
  const placementRequest = useAirSystemUiStore((state) => state.placementRequest);
  const handledPlacementRequest = useRef(0);
  useEffect(() => {
    if (!placementRequest || placementRequest.nonce === handledPlacementRequest.current) return;
    handledPlacementRequest.current = placementRequest.nonce;
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === placementRequest.definitionId);
    if (definition) handleStartEquipmentPlacement(definition, { forUnitId: placementRequest.unitId });
  }, [placementRequest, handleStartEquipmentPlacement]);

  // Placing stopped (tool change, Esc, another entry): the target goes with it.
  useEffect(() => {
    if (!pendingPlacementEquipmentId) useAirSystemUiStore.getState().setPlacementTarget(null);
  }, [pendingPlacementEquipmentId]);

  const handleObjectPlaced = useCallback((definitionId: string) => {
    setRecentObjectUsage((prev) => ({
      ...prev,
      [definitionId]: Date.now(),
    }));
  }, []);

  const handleAddCustomObject = useCallback((definition: ArchitecturalObjectDefinition) => {
    setCustomLibraryObjects((prev) => {
      if (prev.some((entry) => entry.id === definition.id)) {
        return prev.map((entry) => (entry.id === definition.id ? definition : entry));
      }
      return [...prev, definition];
    });
  }, []);

  const handleImportCustomObjects = useCallback((definitions: ArchitecturalObjectDefinition[]) => {
    setCustomLibraryObjects((prev) => {
      const merged = new Map(prev.map((entry) => [entry.id, entry]));
      definitions.forEach((definition) => {
        const normalized = {
          ...definition,
          category: 'my-library' as const,
        };
        merged.set(normalized.id, normalized);
      });
      return Array.from(merged.values());
    });
  }, []);

  // Export handlers
  const handleExportJSON = useCallback(() => {
    const data = exportData();
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drawing-${projectId || 'export'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [exportData, projectId]);

  const handleExportSVG = useCallback(() => {
    if (!fabricCanvas) return;

    const svg = fabricCanvas.toSVG();
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drawing-${projectId || 'export'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }, [fabricCanvas, projectId]);

  const handleExportPNG = useCallback(() => {
    if (!fabricCanvas) return;

    const dataURL = fabricCanvas.toDataURL({
      format: 'png',
      quality: 1,
      multiplier: 2,
    });
    const a = document.createElement('a');
    a.href = dataURL;
    a.download = `drawing-${projectId || 'export'}.png`;
    a.click();
  }, [fabricCanvas, projectId]);

  // Import handler
  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const text = await file.text();
      try {
        const data = JSON.parse(text);
        loadData(data);
      } catch (err) {
        console.error('Failed to parse imported file:', err);
        alert('Failed to import file. Please ensure it is a valid JSON file.');
      }
    };
    input.click();
  }, [loadData]);

  return (
    <div className={`flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-slate-100 ${className}`}>
      <EditorRibbon
        onExportJSON={handleExportJSON}
        onExportSVG={handleExportSVG}
        onExportPNG={handleExportPNG}
        onImport={handleImport}
        onSave={onSave ? handleSave : undefined}
        zoomLevel={zoom}
        canUndo={canUndo}
        canRedo={canRedo}
        onZoomIn={() => {
          const nextZoom = Math.min(zoom * 1.2, 5);
          setInteractionViewTransform(nextZoom, panOffset);
          setZoom(nextZoom);
        }}
        onZoomOut={() => {
          const nextZoom = Math.max(zoom / 1.2, 0.1);
          setInteractionViewTransform(nextZoom, panOffset);
          setZoom(nextZoom);
        }}
        onResetView={() => {
          setInteractionViewTransform(1, { x: 0, y: 0 });
          resetView();
        }}
        onUndo={undo}
        onRedo={redo}
        saveState={saveState}
        lastSavedAt={lastSavedAt}
        showGrid={showGrid}
        showRulers={showRulers}
        snapToGrid={snapToGrid}
        onToggleGrid={() => setShowGrid(!showGrid)}
        onToggleRulers={() => setShowRulers(!showRulers)}
        onToggleSnap={() => setSnapToGrid(!snapToGrid)}
        pageConfig={pageConfig}
        pageLayouts={PAGE_LAYOUTS}
        onPageChange={(layoutId) => {
          const layout = PAGE_LAYOUTS.find((item) => item.id === layoutId);
          if (!layout) return;
          setPageConfig({
            width: layout.width,
            height: layout.height,
            orientation: layout.orientation,
          });
          setInteractionViewTransform(1, { x: 0, y: 0 });
          setZoom(1);
          setPanOffset({ x: 0, y: 0 });
        }}
        scalePreset={currentScalePreset}
        onScaleChange={applyScaleRatio}
        boardSettings={boardSettings}
        displayUnit={displayUnit}
        onBoardSettingsChange={setBoardSettings}
        onDisplayUnitChange={setDisplayUnit}
        readOnly={readOnly}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {showLeftPanel && (
          <aside
            ref={leftPanelRef}
            data-testid="left-panel"
            className={`relative shrink-0 bg-slate-50/95 border-r border-slate-200/90 ${
              isResizingLeft ? 'transition-none' : 'transition-[width] duration-200'
            }`}
            style={{ width: leftPanelWidth }}
          >
            {isLeftCompact ? (
              <div className="flex h-full flex-col items-center justify-between py-3">
                <div className="flex flex-col items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-800 text-[10px] font-bold tracking-wider text-white shadow-sm">
                    PX
                  </div>
                  <div className="flex flex-col items-center gap-2 text-slate-600">
                    <button
                      type="button"
                      onClick={handleShowBuildingPanel}
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-all ${leftPanelMode === 'building' ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      title="Building tools"
                    >
                      <Layers size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={handleShowEquipmentPanel}
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-all ${leftPanelMode === 'ac-equipment' ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      title="AC equipment tools"
                    >
                      <Fan size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={handleShowUnitPanel}
                      className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition-all ${leftPanelMode === 'unit' ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      title="Unit design (specification and duct sizing of the selected unit)"
                    >
                      <Gauge size={18} />
                      {selectedAcUnitId ? <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-teal-600 ring-2 ring-white" aria-hidden="true" /> : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowGrid(!showGrid)}
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-all ${showGrid ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      title="Toggle grid"
                    >
                      <Grid3X3 size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRulers(!showRulers)}
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-all ${showRulers ? 'border-teal-500 bg-teal-50 text-teal-800 shadow-sm' : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
                      title="Toggle rulers"
                    >
                      <Ruler size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeftPanelTab((prev) => (prev === 'symbols' ? 'objects' : 'symbols'))}
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:opacity-40"
                      title={leftPanelMode === 'building' ? 'Toggle library tab' : 'Building libraries'}
                      disabled={leftPanelMode !== 'building'}
                    >
                      <BoxSelect size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRightPanel(true)}
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50"
                      title="Open properties"
                    >
                      <Settings size={18} />
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLeftPanel(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/90 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
                  title="Hide toolbox"
                >
                  <PanelLeftClose size={16} />
                </button>
              </div>
            ) : (
              <div className="flex h-full flex-col overflow-hidden">
                <div className="shrink-0 border-b border-slate-200/90 bg-white px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Toolbox</p>
                      <h2 className="text-xs font-semibold text-slate-900">
                        {leftPanelMode === 'ac-equipment' ? 'AC Planning Tools' : leftPanelMode === 'unit' ? 'Unit Design' : 'Drawing Tools'}
                      </h2>
                    </div>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-slate-600">{elementCount}</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-0.5 rounded-lg bg-slate-100 p-0.5">
                    <button
                      type="button"
                      onClick={handleShowBuildingPanel}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-all ${
                        leftPanelMode === 'building'
                          ? 'bg-white text-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.08)] font-semibold'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Building
                    </button>
                    <button
                      type="button"
                      onClick={handleShowEquipmentPanel}
                      className={`truncate rounded-md px-1.5 py-1 text-[11px] font-medium transition-all ${
                        leftPanelMode === 'ac-equipment'
                          ? 'bg-white text-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.08)] font-semibold'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      AC Equip
                    </button>
                    <button
                      type="button"
                      onClick={handleShowUnitPanel}
                      title="Specification and duct sizing of the selected unit"
                      className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-all ${
                        leftPanelMode === 'unit'
                          ? 'bg-white text-teal-800 shadow-[0_1px_2px_rgba(15,23,42,0.08)] font-semibold'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Unit
                      {selectedAcUnitId ? <span className="h-1.5 w-1.5 rounded-full bg-teal-600" aria-hidden="true" /> : null}
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain scrollbar-thin scrollbar-thumb-slate-300">
                  {leftPanelMode === 'building' ? (
                    <div className="space-y-2.5 p-2.5">
                      <div className="rounded-xl border border-slate-200/90 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-400">Core Tools</p>
                        <div className="mt-2">
                          <Toolbar
                            orientation="vertical"
                            layout="grid"
                            variant="toolbox"
                            showLabels
                            showZoomControls={false}
                            showUndoRedo={false}
                            showLayerControls={false}
                          />
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/90 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-400">Quick Actions</p>
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                          {quickActions.map((action) => (
                            <QuickActionButton
                              key={action.id}
                              icon={action.icon}
                              label={action.label}
                              active={activeTool === action.id}
                              onClick={() => {
                                setTool(action.id);
                                if (action.id === 'room' && typeof window !== 'undefined') {
                                  window.dispatchEvent(
                                    new CustomEvent('smart-drawing:room-tool-activate')
                                  );
                                }
                              }}
                              disabled={readOnly}
                            />
                          ))}
                        </div>
                      </div>

                      <BuildingPanel readOnly={readOnly} />

                      <div className="rounded-xl border border-slate-200/90 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                        <div className="mb-2 flex items-center justify-between">
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-slate-400">Libraries</p>
                          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                            <button
                              type="button"
                              onClick={() => setLeftPanelTab('symbols')}
                              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${
                                leftPanelTab === 'symbols'
                                  ? 'bg-white text-teal-800 shadow-sm font-semibold'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              Symbols
                            </button>
                            <button
                              type="button"
                              onClick={() => setLeftPanelTab('objects')}
                              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${
                                leftPanelTab === 'objects'
                                  ? 'bg-white text-teal-800 shadow-sm font-semibold'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              Objects
                            </button>
                          </div>
                        </div>
                        <div className="h-[420px] overflow-hidden rounded-lg border border-slate-200/80 bg-white">
                          {leftPanelTab === 'symbols' ? (
                            <SymbolPalette
                              variant="embedded"
                              onSymbolSelect={handleSymbolSelect}
                              className="h-full"
                            />
                          ) : (
                            <ObjectLibraryPanel
                              className="h-full"
                              objects={architecturalObjects}
                              recentUsage={recentObjectUsage}
                              pendingObjectId={pendingPlacementObjectId}
                              onStartPlacement={handleStartObjectPlacement}
                              onCancelPlacement={handleCancelObjectPlacement}
                              onAddCustomObject={handleAddCustomObject}
                              onImportCustomObjects={handleImportCustomObjects}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  ) : leftPanelMode === 'unit' ? (
                    <UnitDesignPanel
                      unitId={selectedAcUnitId}
                      onShowToolbox={handleUnitPanelBack}
                      autoOpen={unitPanelAutoOpen}
                      onAutoOpenChange={setUnitPanelAutoOpen}
                    />
                  ) : (
                    <AcEquipmentPanel
                      className="h-full"
                      equipment={DEFAULT_AC_EQUIPMENT_LIBRARY}
                      pendingEquipmentId={pendingPlacementEquipmentId}
                      placedCountByType={placedEquipmentCountByType}
                      placedCountByDefinition={placedEquipmentCountByDefinition}
                      roomEquipmentCounts={roomEquipmentCounts}
                      onStartPlacement={handleStartEquipmentPlacement}
                      onCancelPlacement={handleCancelEquipmentPlacement}
                    />
                  )}
                </div>

                <div className="shrink-0 border-t border-slate-200/90 bg-white p-2">
                  <button
                    type="button"
                    onClick={() => setShowLeftPanel(false)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200/90 bg-slate-50/70 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                    title="Hide toolbox"
                  >
                    <PanelLeftClose size={15} />
                    Hide toolbox
                  </button>
                </div>
              </div>
            )}

            <div
              className="absolute right-0 top-0 z-20 h-full w-1.5 cursor-col-resize transition-colors hover:bg-teal-500/35"
              onPointerDown={(event) => {
                event.preventDefault();
                setIsResizingLeft(true);
              }}
              title="Resize toolbox"
            />
          </aside>
        )}

        {!showLeftPanel && (
          <button
            onClick={() => setShowLeftPanel(true)}
            className="flex w-6 shrink-0 items-center justify-center border-r border-slate-200 bg-slate-100 transition-colors hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500"
            title="Show toolbox"
          >
            <PanelLeftClose size={16} className="rotate-180 text-slate-700" />
          </button>
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-slate-200/90 bg-slate-50/90 px-2 empty:hidden" data-testid="drawing-context-toolbar">
            <AttributeQuickToolbar className="!h-8 w-full !px-0" />
          </div>

          <DrawingCanvas
            className="flex-1 bg-white"
            onCanvasReady={handleCanvasReady}
            showGrid={showGrid}
            showRulers={showRulers}
            snapToGrid={snapToGrid}
            paperUnit={boardCanvasProps.paperUnit}
            realWorldUnit={displayUnit}
            scaleDrawing={boardCanvasProps.scaleDrawing}
            scaleReal={boardCanvasProps.scaleReal}
            rulerMode={boardCanvasProps.rulerMode}
            majorTickInterval={boardCanvasProps.majorTickInterval}
            tickSubdivisions={boardCanvasProps.tickSubdivisions}
            showRulerLabels={boardCanvasProps.showRulerLabels}
            gridMode={boardCanvasProps.gridMode}
            majorGridSize={boardCanvasProps.majorGridSize}
            gridSubdivisions={boardCanvasProps.gridSubdivisions}
            objectDefinitions={architecturalObjects}
            equipmentDefinitions={DEFAULT_AC_EQUIPMENT_LIBRARY}
            pendingPlacementObjectId={pendingPlacementObjectId}
            pendingPlacementEquipmentId={pendingPlacementEquipmentId}
            onObjectPlaced={handleObjectPlaced}
            onCancelObjectPlacement={handleCancelObjectPlacement}
            onCancelEquipmentPlacement={handleCancelEquipmentPlacement}
            vrfRuleProfile={vrfRuleProfile}
          />

        </div>

        <button
          type="button"
          onClick={() => setShowRightPanel(!showRightPanel)}
          aria-label={showRightPanel ? 'Hide properties' : 'Show properties'}
          aria-expanded={showRightPanel}
          className="flex w-6 shrink-0 items-center justify-center border-l border-slate-200 bg-slate-100 transition-colors hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500"
          title={showRightPanel ? 'Hide properties' : 'Show properties'}
        >
          <PanelRightClose
            size={16}
            className={`text-slate-700 transition-transform ${showRightPanel ? '' : 'rotate-180'}`}
          />
        </button>

        {showRightPanel && (
          <aside aria-label="Drawing properties" className="relative flex min-h-0 shrink-0 flex-col overflow-hidden border-l border-slate-200 bg-slate-50"
            style={{ width: rightPanel.width }} data-testid="right-panel">
            <div role="separator" aria-orientation="vertical" aria-label="Resize the panel" aria-valuenow={rightPanel.width} tabIndex={0}
              title="Drag to resize · double-click for the default width" data-testid="right-panel-resizer"
              onPointerDown={rightPanel.startResize} onDoubleClick={rightPanel.reset} onKeyDown={rightPanel.onKeyDown}
              className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-sky-400/40 focus-visible:bg-sky-500/50 focus-visible:outline-none" />
            {autoRouteReviewOpen ? (
              <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-white p-1.5" role="tablist" aria-label="Right panel">
                {(['auto-route', 'properties'] as const).map((tab) => (
                  <button key={tab} type="button" role="tab" aria-selected={rightTab === tab} onClick={() => setRightTab(tab)}
                    data-testid={`right-panel-tab-${tab}`}
                    className={`inline-flex h-7 flex-1 items-center justify-center rounded-md text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${rightTab === tab
                      ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    {tab === 'auto-route' ? 'Auto route review' : 'Properties'}
                  </button>
                ))}
              </div>
            ) : null}
            {autoRouteReviewOpen && rightTab === 'auto-route'
              ? <AutoRouteReview />
              : <PropertiesPanel className="w-full" onClose={() => setShowRightPanel(false)} vrfRuleProfile={vrfRuleProfile} />}
          </aside>
        )}
      </div>

      <EditorFooter
        elementCount={elementCount}
        areaSummary={areaSummary}
      />
    </div>
  );
}

export default SmartDrawingEditor;
