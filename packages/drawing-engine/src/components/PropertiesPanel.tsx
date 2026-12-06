/**
 * Properties panel for wall + room 3D attributes and drawing defaults.
 */

"use client";

import { AlignHorizontalJustifyCenter, Box, BrickWall, ChevronDown, Droplets, Fan, Grid3x3, Home, Layers, LayoutGrid, Move, MousePointer2, Network, RotateCw, Route, Ruler, SlidersHorizontal, Thermometer, Wind, X, type LucideIcon } from "lucide-react";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { shallow } from "zustand/shallow";

import {
  DEFAULT_HVAC_DESIGN_CONDITIONS,
  DEFAULT_ARCHITECTURAL_MATERIALS,
  DEFAULT_ROOM_HVAC_TEMPLATES,
  calculateMaterialResistance,
  getDefaultMaterialIdForWallMaterial,
  getArchitecturalMaterial,
  resolveWallMaterialFromLibrary,
} from "../attributes";
import { unitSpecificationFor } from "../data/unitSpecifications";
import { useSmartDrawingStore } from "../store";
import type {
  CompassDirection,
  DimensionDisplayFormat,
  DimensionPlacementType,
  DisplayUnit,
  PartitionWallMode,
  Room,
  RoomType,
  RoomOccupancySchedule,
  Wall,
  WallMaterial,
} from "../types";
import {
  MAX_U_VALUE,
  MAX_WALL_HEIGHT,
  MAX_WALL_THICKNESS,
  MIN_U_VALUE,
  MIN_WALL_HEIGHT,
  MIN_WALL_THICKNESS,
} from "../types/wall";
import type { ManufacturerRuleProfile } from "../vrf/rules";

import { BuildingPartEditor } from "./canvas/building/BuildingPartEditor";
import { RoomCeilingSection } from "./canvas/building/RoomCeilingSection";
import { RoomHeightField } from "./canvas/building/RoomHeightField";
import { AutoTurnNote } from "./canvas/hvac/AutoTurnNote";
import { NetworkRiserUpgradeAction } from "./canvas/hvac/NetworkRiserUpgradeAction";
import { CondensateDrainageSection } from "./canvas/hvac/condensate/CondensateDrainageSection";
import {
  CondensateGullyInspector,
  CondensatePipeInspector,
  UnitDrainageRows,
} from "./canvas/hvac/condensate/CondensateInspector";
import { AirSystemCard } from "./canvas/hvac/duct/AirSystemCard";
import { AirSystemsSection } from "./canvas/hvac/duct/AirSystemsSection";
import { DuctAutoCard } from "./canvas/hvac/duct/DuctAutoCard";
import { DuctRunInspector, DuctSystemsSection, DuctTerminalInspector, DuctToolSection } from "./canvas/hvac/duct/DuctPanels";
import { isAirSystemUnit } from "./canvas/hvac/duct/airSystemUnits";
import { applyDesignCriteriaToRoom } from "./canvas/hvac/duct/ductAutoController";
import {
  DESIGN_ROOM_TYPES,
  DUCT_MAIN_LOCATION_LABELS,
  DUCT_MAIN_LOCATIONS,
  RECOMMENDED_DESIGN_CRITERIA,
  criteriaStillApply,
  designRoomType,
  suggestDesignRoom,
  type DesignCriteria,
  type DesignRoomId,
  type DuctMainLocation,
} from "./canvas/hvac/duct/ductDesignCriteria";
import { readRoomCriteria } from "./canvas/hvac/duct/unitCriteria";
import { HVAC_SERVICE_COLORS } from "./canvas/hvac/hvacServiceColors";
import { HvacHeightField, HvacHeightPicture } from "./canvas/hvac/move/HvacHeightField";
import { HvacMoveSection } from "./canvas/hvac/move/HvacMoveSection";
import { HvacRotateSection, HvacRotationField } from "./canvas/hvac/move/HvacRotateSection";
import { isTurnableElement } from "./canvas/hvac/move/hvacMoveModel";
import { PackagedUnitCard } from "./canvas/hvac/packaged/PackagedUnitCard";
import { editablePipeMaterials, editablePipeNodes } from "./canvas/hvac/pipeEditModel";
import { buildPipePropertyEdit, type PipePropertyEdit } from "./canvas/hvac/pipePropertyEdits";
import {
  DEFAULT_PIPE_ROUTING_SETTINGS,
  type PipeRoutingSettings,
} from "./canvas/hvac/pipeRoutingSettings";
import { RefrigerantCopperBomSection } from "./canvas/hvac/refrigerant/RefrigerantCopperBomSection";
import { refrigerantPieceRows } from "./canvas/hvac/refrigerant/RefrigerantSegmentCard";
import { copperInchLabel } from "./canvas/hvac/refrigerant/refrigerantPieceFigures";
import {
  buildRefrigerantPipeVisual,
  resolveRefrigerantPipeSpec,
  type RefrigerantPipeLineMode,
  type RefrigerantPipeMaterial,
} from "./canvas/hvac/refrigerantPipePairModel";
import { SegmentPieceList } from "./canvas/hvac/segments/SegmentPieceList";
import { SplitUnitCard } from "./canvas/hvac/split/SplitUnitCard";
import { slopeText, storedFieldText, storedFieldValue, toDisplay, toDisplayText, unitLabel, type HvacQuantity, type HvacUnitSystem } from "./canvas/hvac/units/hvacUnits";
import { useHvacUnitSystem } from "./canvas/hvac/units/useHvacUnits";
import { getProtectedPipeNodeIndexes } from "./canvas/hybrid/hybridPipeEditing";
import {
  circularMeetingFootprintMm,
  squareMeetingFootprintMm,
} from "./canvas/object/three3d/geometry/meeting-tables";
import { fromMillimeters, toMillimeters } from "./canvas/scale";
import { InspectorEmptyState, InspectorTabs, InspectorTiles, type InspectorTab } from "./properties/InspectorNavigation";

type PropertyUnit = "mm" | "in" | "ft";
const COMPASS_DIRECTIONS: CompassDirection[] = [
  "N",
  "NE",
  "E",
  "SE",
  "S",
  "SW",
  "W",
  "NW",
];
const OPENING_EDGE_MARGIN_MM = 50;
const MIN_DOOR_WIDTH_MM = 500;
const MAX_DOOR_WIDTH_MM = 4000;
const MIN_WINDOW_WIDTH_MM = 400;
const MAX_WINDOW_WIDTH_MM = 4000;
const MIN_DOOR_HEIGHT_MM = 1800;
const MIN_WINDOW_HEIGHT_MM = 300;

export interface PropertiesPanelProps {
  className?: string;
  onClose?: () => void;
  vrfRuleProfile?: ManufacturerRuleProfile;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fromMm(mm: number, unit: PropertyUnit): number {
  return fromMillimeters(mm, unit);
}

function toMm(value: number, unit: PropertyUnit): number {
  return toMillimeters(value, unit);
}

function formatUnit(unit: PropertyUnit): string {
  switch (unit) {
    case "ft":
      return "ft";
    case "in":
      return "in";
    case "mm":
    default:
      return "mm";
  }
}

function propertyAsString(
  record: Record<string, unknown>,
  key: string,
  fallback = "",
): string {
  const value = record[key];
  return typeof value === "string" ? value : fallback;
}

function propertyAsNumber(
  record: Record<string, unknown>,
  key: string,
  fallback = 0,
): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function PropertyRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-slate-100 py-2 last:border-0">
      <span className="text-xs text-slate-600">{label}</span>
      <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2 [&_input]:max-w-full [&_select]:max-w-full [&_textarea]:max-w-full">{children}</div>
    </div>
  );
}

/**
 * A stored SI figure typed in the display system (kW or kBtu/h, Pa or
 * in. wg; `scale` takes the stored unit to the quantity's SI one, L/s to
 * m³/h). Each change commits; what is typed stays as typed while the field
 * has focus (not re-formatted under the cursor). Empty commits null.
 */
function SystemNumberInput({ value, quantity, system, digits, scale = 1, placeholder, title, ariaLabel, onCommit }: {
  value: number | null; quantity: HvacQuantity; system: HvacUnitSystem; digits: number; scale?: number;
  placeholder?: string; title?: string; ariaLabel: string; onCommit: (next: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      step={digits > 0 ? 1 / 10 ** Math.min(digits, 2) : 1}
      value={draft ?? storedFieldText(value, quantity, system, digits, scale)}
      placeholder={placeholder}
      title={title}
      aria-label={ariaLabel}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = storedFieldValue(event.target.value, quantity, system, scale);
        if (next !== undefined) onCommit(next);
      }}
      onBlur={() => setDraft(null)}
      className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
    />
  );
}

function computeOpeningWidthLimits(
  wall: Wall,
  openingId: string,
  openingPositionMm: number,
  minWidthMm: number,
  maxWidthMm: number,
): { min: number; max: number } {
  const wallLength = Math.hypot(
    wall.endPoint.x - wall.startPoint.x,
    wall.endPoint.y - wall.startPoint.y,
  );
  const distanceToNearestEnd = Math.min(
    openingPositionMm - OPENING_EDGE_MARGIN_MM,
    wallLength - openingPositionMm - OPENING_EDGE_MARGIN_MM,
  );
  let maxWidth = Math.max(0, distanceToNearestEnd * 2);

  for (const existing of wall.openings) {
    if (existing.id === openingId) continue;
    const centerDistance = Math.abs(existing.position - openingPositionMm);
    const neighborLimit =
      2 * (centerDistance - OPENING_EDGE_MARGIN_MM - existing.width / 2);
    maxWidth = Math.min(maxWidth, neighborLimit);
  }

  const normalizedMax = Math.max(0, Math.floor(maxWidth / 10) * 10);
  return {
    min: minWidthMm,
    max: Math.min(maxWidthMm, normalizedMax),
  };
}

function TabButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-8 rounded-md border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${
        active
          ? "border-teal-200 bg-teal-50 font-medium text-teal-800"
          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
      }`}
    >
      {label}
    </button>
  );
}

// On-canvas pipe colors, mirrored here so the selector reads like the drawing:
// gas = orange, liquid = blue (see the snap-marker theme in useRefrigerantPipeTool).
// The plan colours of the lines (hvacServiceColors.ts): gas blue, liquid copper.
const REFRIGERANT_GAS_DOT_COLOR = HVAC_SERVICE_COLORS.gas.dot;
const REFRIGERANT_LIQUID_DOT_COLOR = HVAC_SERVICE_COLORS.liquid.dot;

function LineDot({ color }: { color: string }) {
  return (
    <span
      className="inline-block h-2 w-2 rounded-full ring-1 ring-white"
      style={{ backgroundColor: color }}
    />
  );
}

/**
 * Segmented pill selector for which line(s) the pipe tool lays: the coordinated
 * gas+liquid pair, or a single gas / liquid line. Each segment shows the
 * on-canvas color dot(s) so the choice reads like the drawing it produces.
 */
function LineModeSegmented({
  value,
  onChange,
}: {
  value: RefrigerantPipeLineMode;
  onChange: (mode: RefrigerantPipeLineMode) => void;
}) {
  const segments: Array<{
    mode: RefrigerantPipeLineMode;
    label: string;
    dots: string[];
    title: string;
  }> = [
    {
      mode: "pair",
      label: "Gas + Liquid",
      dots: [REFRIGERANT_GAS_DOT_COLOR, REFRIGERANT_LIQUID_DOT_COLOR],
      title: "Draw the coordinated gas + liquid pair",
    },
    {
      mode: "gas",
      label: "Gas",
      dots: [REFRIGERANT_GAS_DOT_COLOR],
      title: "Draw a single gas line",
    },
    {
      mode: "liquid",
      label: "Liquid",
      dots: [REFRIGERANT_LIQUID_DOT_COLOR],
      title: "Draw a single liquid line",
    },
  ];
  return (
    <div className="inline-flex items-center gap-0.5 rounded-full border border-slate-200 bg-slate-100 p-0.5">
      {segments.map((segment) => {
        const active = value === segment.mode;
        return (
          <button
            key={segment.mode}
            type="button"
            title={segment.title}
            aria-pressed={active}
            onClick={() => onChange(segment.mode)}
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
              active
                ? "bg-white text-teal-800 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span className="flex items-center -space-x-1">
              {segment.dots.map((color, index) => (
                <LineDot key={index} color={color} />
              ))}
            </span>
            {segment.label}
          </button>
        );
      })}
    </div>
  );
}

function CollapsibleSection({
  title,
  icon: Icon = SlidersHorizontal,
  defaultOpen = true,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <h4>
      <button
        type="button"
        id={`${id}-heading`}
        aria-expanded={open}
        aria-controls={`${id}-content`}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500"
      >
        <Icon size={16} className="shrink-0 text-teal-700" aria-hidden="true" />
        <span className="flex-1 text-xs font-semibold text-slate-700">
          {title}
        </span>
        <ChevronDown size={14} aria-hidden="true" className={`shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      </h4>
      <div id={`${id}-content`} aria-labelledby={`${id}-heading`} hidden={!open}>
        {open && <div className="border-t border-slate-100 px-3 pb-3 pt-2">{children}</div>}
      </div>
    </section>
  );
}

/** Mount settings on first visit, then preserve form state between tabs. */
function InspectorContent({ active, children }: { active: boolean; children: React.ReactNode }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  return <div hidden={!active} className="space-y-3">{(active || visited) && children}</div>;
}

function UnitSelector({
  propertyUnit,
  onPropertyUnitChange,
}: {
  propertyUnit: PropertyUnit;
  onPropertyUnitChange: (unit: PropertyUnit) => void;
}) {
  const { displayUnit, setDisplayUnit } = useSmartDrawingStore(
    (state) => ({
      displayUnit: state.displayUnit,
      setDisplayUnit: state.setDisplayUnit,
    }),
    shallow,
  );
  return (
    <div className="grid grid-cols-2 gap-3 border-t border-slate-200 bg-white px-3 py-2.5">
      <label className="flex min-w-0 items-center gap-2 text-[11px] text-slate-500" title="Units shown on the drawing">
        <Ruler size={13} className="shrink-0" aria-hidden="true" />
        <span>Display</span>
        <select
          aria-label="Display unit"
          value={displayUnit}
          onChange={(e) => setDisplayUnit(e.target.value as DisplayUnit)}
          className="ml-auto min-h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-1 py-1 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500"
        >
          <option value="mm">mm</option>
          <option value="cm">cm</option>
          <option value="m">m</option>
          <option value="ft-in">ft/in</option>
        </select>
      </label>
      <label className="flex min-w-0 items-center gap-2 text-[11px] text-slate-500" title="Units used when editing property values">
        <span>Input</span>
        <select
          aria-label="Property unit"
          value={propertyUnit}
          onChange={(e) => onPropertyUnitChange(e.target.value as PropertyUnit)}
          className="ml-auto min-h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-1 py-1 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500"
        >
          <option value="mm">mm</option>
          <option value="in">in</option>
          <option value="ft">ft</option>
        </select>
      </label>
    </div>
  );
}

function WallSection({ propertyUnit }: { propertyUnit: PropertyUnit }) {
  const {
    selectedElementIds,
    walls,
    materialLibrary,
    wallSettings,
    setWallSettings,
    updateWall,
    updateWall3DAttributes,
  } = useSmartDrawingStore(
    (state) => ({
      selectedElementIds: state.selectedElementIds,
      walls: state.walls,
      materialLibrary: state.materialLibrary,
      wallSettings: state.wallSettings,
      setWallSettings: state.setWallSettings,
      updateWall: state.updateWall,
      updateWall3DAttributes: state.updateWall3DAttributes,
    }),
    shallow,
  );
  const [tab, setTab] = useState<"general" | "thermal" | "openings">("general");
  const [dragLayerIndex, setDragLayerIndex] = useState<number | null>(null);
  const [dragMaterialId, setDragMaterialId] = useState<string | null>(null);

  const selectedWall = useMemo(() => {
    const selectedFromCanvas = walls.find((wall) =>
      selectedElementIds.includes(wall.id),
    );
    return selectedFromCanvas ?? walls[0] ?? null;
  }, [selectedElementIds, walls]);

  if (!selectedWall) {
    return <p className="text-sm text-slate-400">No wall available</p>;
  }

  const length = Math.hypot(
    selectedWall.endPoint.x - selectedWall.startPoint.x,
    selectedWall.endPoint.y - selectedWall.startPoint.y,
  );
  const angle =
    ((Math.atan2(
      selectedWall.endPoint.y - selectedWall.startPoint.y,
      selectedWall.endPoint.x - selectedWall.startPoint.x,
    ) *
      180) /
      Math.PI +
      360) %
    360;
  const selectedMaterial = getArchitecturalMaterial(
    selectedWall.properties3D.materialId,
  );
  const thermalAssembly = selectedWall.properties3D.thermalAssembly ?? [];
  const thermalBreakdown = selectedWall.properties3D.thermalBreakdown ?? [];

  const updateThermalAssembly = (nextAssembly: typeof thermalAssembly) => {
    updateWall3DAttributes(selectedWall.id, {
      thermalAssembly: nextAssembly.map((layer, index) => ({
        ...layer,
        order: index,
      })),
    });
  };

  const addThermalLayer = () => {
    const fallback = materialLibrary[0];
    if (!fallback) return;
    updateThermalAssembly([
      ...thermalAssembly,
      {
        id: `layer-${Date.now()}`,
        materialId: fallback.id,
        thicknessMm: fallback.defaultThicknessMm,
        order: thermalAssembly.length,
      },
    ]);
  };

  const removeThermalLayer = (index: number) => {
    const next = thermalAssembly.filter(
      (_, layerIndex) => layerIndex !== index,
    );
    updateThermalAssembly(next);
  };

  const updateThermalLayer = (
    index: number,
    updates: Partial<(typeof thermalAssembly)[number]>,
  ) => {
    const next = thermalAssembly.map((layer, layerIndex) =>
      layerIndex === index ? { ...layer, ...updates } : layer,
    );
    updateThermalAssembly(next);
  };

  const reorderThermalLayer = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    const next = [...thermalAssembly];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(toIndex, 0, moved);
    updateThermalAssembly(next);
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-1 pb-2 border-b border-slate-100">
        <TabButton
          active={tab === "general"}
          label="General"
          onClick={() => setTab("general")}
        />
        <TabButton
          active={tab === "thermal"}
          label="Thermal"
          onClick={() => setTab("thermal")}
        />
        <TabButton
          active={tab === "openings"}
          label="Openings"
          onClick={() => setTab("openings")}
        />
      </div>

      {tab === "general" && (
        <div className="space-y-1">
          <PropertyRow label="ID">
            <span className="text-xs text-slate-500">
              {selectedWall.id.slice(0, 10)}
            </span>
          </PropertyRow>
          <PropertyRow label="Length">
            <span className="text-sm text-slate-700">
              {fromMm(length, propertyUnit).toFixed(2)}{" "}
              {formatUnit(propertyUnit)}
            </span>
          </PropertyRow>
          <PropertyRow label="Angle">
            <span className="text-sm text-slate-700">
              {angle.toFixed(1)}&deg;
            </span>
          </PropertyRow>
          <PropertyRow label="Thickness">
            <input
              type="number"
              min={fromMm(MIN_WALL_THICKNESS, propertyUnit)}
              max={fromMm(MAX_WALL_THICKNESS, propertyUnit)}
              step={propertyUnit === "mm" ? 1 : 0.01}
              value={fromMm(selectedWall.thickness, propertyUnit).toFixed(2)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                const nextThicknessMm = clamp(
                  toMm(parsed, propertyUnit),
                  MIN_WALL_THICKNESS,
                  MAX_WALL_THICKNESS,
                );
                updateWall(selectedWall.id, { thickness: nextThicknessMm });
              }}
              className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Height">
            <input
              type="number"
              min={fromMm(MIN_WALL_HEIGHT, propertyUnit)}
              max={fromMm(MAX_WALL_HEIGHT, propertyUnit)}
              step={propertyUnit === "mm" ? 1 : 0.01}
              value={fromMm(
                selectedWall.properties3D.height,
                propertyUnit,
              ).toFixed(2)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                const nextHeightMm = clamp(
                  toMm(parsed, propertyUnit),
                  MIN_WALL_HEIGHT,
                  MAX_WALL_HEIGHT,
                );
                updateWall3DAttributes(selectedWall.id, {
                  height: nextHeightMm,
                });
              }}
              className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Layer Count">
            <input
              type="number"
              min={1}
              step={1}
              value={Math.max(
                1,
                Math.round(selectedWall.properties3D.layerCount),
              )}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (!Number.isFinite(parsed)) return;
                updateWall3DAttributes(selectedWall.id, {
                  layerCount: Math.max(1, parsed),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Connections">
            <span className="text-xs text-slate-500">
              {selectedWall.connectedWalls.length} linked
            </span>
          </PropertyRow>
          {selectedMaterial && (
            <PropertyRow label="Material Color">
              <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                <span
                  className="inline-block h-3 w-3 rounded-full border border-slate-300"
                  style={{ backgroundColor: selectedMaterial.color }}
                />
                {selectedMaterial.color}
              </span>
            </PropertyRow>
          )}
        </div>
      )}

      {tab === "thermal" && (
        <div className="space-y-2">
          <PropertyRow label="Base Material">
            <select
              value={selectedWall.properties3D.materialId}
              onChange={(e) => {
                const materialId = e.target.value;
                const material = getArchitecturalMaterial(materialId);
                updateWall3DAttributes(selectedWall.id, {
                  materialId,
                  thermalResistance:
                    material?.thermalResistance ??
                    selectedWall.properties3D.thermalResistance,
                });
                updateWall(selectedWall.id, {
                  material: resolveWallMaterialFromLibrary(
                    materialId,
                  ) as WallMaterial,
                });
              }}
              className="w-44 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              {materialLibrary.map((material) => (
                <option key={material.id} value={material.id}>
                  {material.name} ({material.family}, R-
                  {material.thermalResistance.toFixed(2)}, U-
                  {material.uValue.toFixed(2)})
                </option>
              ))}
            </select>
          </PropertyRow>
          <PropertyRow label="Overall R-Value">
            <span className="text-sm text-slate-700">
              {selectedWall.properties3D.thermalResistance.toFixed(2)} m²K/W
            </span>
          </PropertyRow>
          <PropertyRow label="Overall U-Value">
            <span
              className={`text-sm ${
                selectedWall.properties3D.overallUValue < MIN_U_VALUE ||
                selectedWall.properties3D.overallUValue > MAX_U_VALUE
                  ? "text-rose-600"
                  : "text-slate-700"
              }`}
            >
              {selectedWall.properties3D.overallUValue.toFixed(2)} W/(m².K)
            </span>
          </PropertyRow>
          <PropertyRow label="Exposure Angle">
            <span className="text-sm text-slate-700">
              {selectedWall.properties3D.exposureAngleFromNorth.toFixed(1)}&deg;
              from North
            </span>
          </PropertyRow>
          <PropertyRow label="Exposure">
            <span className="text-sm text-slate-700">
              {selectedWall.properties3D.exposureDirection}
            </span>
            <select
              value={selectedWall.properties3D.exposureOverride ?? "auto"}
              onChange={(e) =>
                updateWall3DAttributes(selectedWall.id, {
                  exposureOverride:
                    e.target.value === "auto"
                      ? null
                      : (e.target.value as CompassDirection),
                })
              }
              className="w-24 px-2 py-1 text-xs border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              <option value="auto">Auto</option>
              {COMPASS_DIRECTIONS.map((direction) => (
                <option key={direction} value={direction}>
                  {direction}
                </option>
              ))}
            </select>
          </PropertyRow>
          <PropertyRow label="Shading">
            <input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={selectedWall.properties3D.shadingFactor.toFixed(2)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateWall3DAttributes(selectedWall.id, {
                  shadingFactor: clamp(parsed, 0, 1),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Wall Heat Map">
            <select
              value={wallSettings.wallColorMode}
              onChange={(e) => {
                const nextMode = e.target
                  .value as typeof wallSettings.wallColorMode;
                setWallSettings({
                  wallColorMode: nextMode,
                  colorCodeByMaterial: nextMode === "material",
                });
              }}
              className="w-32 px-2 py-1 text-xs border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              <option value="material">Material</option>
              <option value="u-value">U-Value</option>
              <option value="exposure">Exposure</option>
            </select>
          </PropertyRow>

          <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 p-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                Wall Assembly (Exterior to Interior)
              </span>
              <button
                type="button"
                onClick={addThermalLayer}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
              >
                Add Layer
              </button>
            </div>
            <div className="text-[11px] text-slate-500">
              Drag rows to reorder layer sequence.
            </div>
            <div className="flex flex-wrap gap-1">
              {materialLibrary.map((material) => (
                <div
                  key={material.id}
                  draggable
                  onDragStart={() => {
                    setDragMaterialId(material.id);
                    setDragLayerIndex(null);
                  }}
                  onDragEnd={() => setDragMaterialId(null)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 cursor-grab active:cursor-grabbing"
                  title={`Drag to assign ${material.name} to a layer`}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-full border border-slate-300"
                    style={{ backgroundColor: material.color }}
                  />
                  {material.name}
                </div>
              ))}
            </div>
            {thermalAssembly.map((layer, index) => (
              <div
                key={layer.id}
                draggable
                onDragStart={() => setDragLayerIndex(index)}
                onDragEnd={() => {
                  setDragLayerIndex(null);
                  setDragMaterialId(null);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (dragMaterialId) {
                    updateThermalLayer(index, { materialId: dragMaterialId });
                    setDragMaterialId(null);
                    return;
                  }
                  if (dragLayerIndex === null) return;
                  reorderThermalLayer(dragLayerIndex, index);
                  setDragLayerIndex(null);
                }}
                className={`grid grid-cols-[1fr_auto_auto] gap-1 items-center rounded px-1 ${
                  dragLayerIndex === index ? "bg-teal-50/80" : ""
                }`}
              >
                <select
                  value={layer.materialId}
                  onChange={(e) =>
                    updateThermalLayer(index, { materialId: e.target.value })
                  }
                  className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                >
                  {materialLibrary.map((material) => (
                    <option key={material.id} value={material.id}>
                      {material.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={Math.round(layer.thicknessMm)}
                  onChange={(e) => {
                    const parsed = Number.parseFloat(e.target.value);
                    if (!Number.isFinite(parsed)) return;
                    updateThermalLayer(index, {
                      thicknessMm: Math.max(1, parsed),
                    });
                  }}
                  className="w-20 px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                  title="Layer thickness (mm)"
                />
                <button
                  type="button"
                  onClick={() => removeThermalLayer(index)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-rose-700 hover:bg-rose-50"
                >
                  Remove
                </button>
              </div>
            ))}
            {thermalAssembly.length < 2 && (
              <div className="text-xs text-rose-600">
                Assembly must have at least 2 layers.
              </div>
            )}
            {thermalBreakdown.length > 0 && (
              <div className="space-y-1">
                {thermalBreakdown.map((item) => {
                  const layer = thermalAssembly.find(
                    (entry) => entry.id === item.layerId,
                  );
                  const material = getArchitecturalMaterial(item.materialId);
                  const computedResistance = layer
                    ? calculateMaterialResistance(
                        layer.materialId,
                        layer.thicknessMm,
                      )
                    : item.resistance;
                  return (
                    <div key={item.layerId} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span>{material?.name ?? item.materialId}</span>
                        <span>R {computedResistance.toFixed(2)}</span>
                      </div>
                      <div className="h-1.5 rounded bg-slate-200">
                        <div
                          className="h-1.5 rounded-full bg-teal-600"
                          style={{
                            width: `${Math.max(2, Math.min(100, item.percentage))}%`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "openings" && (
        <div className="space-y-1">
          <PropertyRow label="Openings">
            <span className="text-sm text-slate-700">
              {selectedWall.openings.length}
            </span>
          </PropertyRow>
          {selectedWall.openings.length === 0 && (
            <p className="text-xs text-slate-500">
              No door/window openings on this wall.
            </p>
          )}
          {selectedWall.openings.map((opening) => (
            <div
              key={opening.id}
              className="rounded-lg border border-slate-200/90 bg-white px-2 py-1 text-xs text-slate-600"
            >
              {opening.type.toUpperCase()} | W {Math.round(opening.width)} mm |
              H {Math.round(opening.height)} mm | Pos{" "}
              {Math.round(opening.position)} mm
            </div>
          ))}
          <PropertyRow label="Volume">
            <span className="text-sm text-slate-700">
              {selectedWall.properties3D.computedVolumeM3.toFixed(3)} m&sup3;
            </span>
          </PropertyRow>
        </div>
      )}
    </div>
  );
}

function ObjectSection({ propertyUnit }: { propertyUnit: PropertyUnit }) {
  const {
    selectedElementIds,
    symbols,
    walls,
    updateSymbol,
    updateWall,
    setProcessingStatus,
  } = useSmartDrawingStore(
    (state) => ({
      selectedElementIds: state.selectedElementIds,
      symbols: state.symbols,
      walls: state.walls,
      updateSymbol: state.updateSymbol,
      updateWall: state.updateWall,
      setProcessingStatus: state.setProcessingStatus,
    }),
    shallow,
  );

  const selectedObject = useMemo(() => {
    const selectedFromCanvas = symbols.find((symbol) =>
      selectedElementIds.includes(symbol.id),
    );
    return selectedFromCanvas ?? symbols[0] ?? null;
  }, [selectedElementIds, symbols]);

  if (!selectedObject) {
    return <p className="text-sm text-slate-400">No library object selected</p>;
  }

  const category = propertyAsString(
    selectedObject.properties,
    "category",
    "object",
  );
  const type = propertyAsString(selectedObject.properties, "type", "custom");
  const material = propertyAsString(selectedObject.properties, "material", "");
  const widthMm = propertyAsNumber(selectedObject.properties, "widthMm", 0);
  const depthMm = propertyAsNumber(selectedObject.properties, "depthMm", 0);
  const heightMm = propertyAsNumber(selectedObject.properties, "heightMm", 0);
  const sillHeightMm = propertyAsNumber(
    selectedObject.properties,
    "sillHeightMm",
    900,
  );
  const swingDirection = propertyAsString(
    selectedObject.properties,
    "swingDirection",
    "left",
  );
  const doorHingeMode = propertyAsString(
    selectedObject.properties,
    "doorHingeMode",
    "manual",
  );
  const doorSwingBehavior = propertyAsString(
    selectedObject.properties,
    "doorSwingBehavior",
    "inward",
  );
  const hostWallId = propertyAsString(
    selectedObject.properties,
    "hostWallId",
    "",
  );
  const positionAlongWallMm = propertyAsNumber(
    selectedObject.properties,
    "positionAlongWallMm",
    NaN,
  );
  const isDoor = category === "doors";
  const isWindow = category === "windows";
  const isOpening = isDoor || isWindow;
  const hostWall = hostWallId
    ? (walls.find((wall) => wall.id === hostWallId) ?? null)
    : null;
  const hostOpening =
    hostWall?.openings.find((opening) => opening.id === selectedObject.id) ??
    null;
  const hostWallBaseElevationMm = hostWall?.properties3D.baseElevation ?? 0;
  const openingMinWidthMm = isDoor ? MIN_DOOR_WIDTH_MM : MIN_WINDOW_WIDTH_MM;
  const openingMaxWidthMm = isDoor ? MAX_DOOR_WIDTH_MM : MAX_WINDOW_WIDTH_MM;
  const openingMinHeightMm = isDoor ? MIN_DOOR_HEIGHT_MM : MIN_WINDOW_HEIGHT_MM;
  const openingWidthBaseMm =
    widthMm > 0
      ? widthMm
      : hostOpening
        ? Math.max(1, hostOpening.width - 50)
        : isDoor
          ? 900
          : 1200;
  const openingHeightBaseMm =
    heightMm > 0
      ? heightMm
      : hostOpening
        ? Math.max(1, hostOpening.height)
        : isDoor
          ? 2100
          : 1200;
  const windowSillBaseMm = hostOpening?.sillHeight ?? sillHeightMm;
  const openingWidthLimits = (() => {
    if (!isOpening || !hostWall) return null;
    const openingPosition = hostOpening?.position ?? positionAlongWallMm;
    if (!Number.isFinite(openingPosition)) return null;
    return computeOpeningWidthLimits(
      hostWall,
      selectedObject.id,
      openingPosition,
      openingMinWidthMm,
      openingMaxWidthMm,
    );
  })();
  const canResizeOpening =
    !openingWidthLimits || openingWidthLimits.max >= openingWidthLimits.min;
  const effectiveOpeningWidthMm = Math.max(1, openingWidthBaseMm);
  const sliderMin = openingWidthLimits?.min ?? openingMinWidthMm;
  const sliderMax = Math.max(
    sliderMin,
    openingWidthLimits?.max ?? openingMaxWidthMm,
  );
  const sliderValue = clamp(
    Math.round(effectiveOpeningWidthMm),
    sliderMin,
    sliderMax,
  );
  const openingWidthPresets = isDoor
    ? type === "double-swing"
      ? [1200, 1400, 1600, 1800]
      : [700, 800, 900, 1000, 1100]
    : [600, 900, 1200, 1500, 1800];

  const updateProperty = (key: string, value: unknown) => {
    updateSymbol(selectedObject.id, {
      properties: {
        ...selectedObject.properties,
        [key]: value,
      },
    });
  };

  const updateDimensionProperty = (key: string, value: number) => {
    if (!Number.isFinite(value)) return;
    updateProperty(key, Math.max(1, value));
  };

  const updateHostedOpening = (
    updates: Partial<{ width: number; height: number; sillHeight: number }>,
  ) => {
    if (!hostWall || !hostOpening) return;
    const nextOpenings = hostWall.openings.map((opening) =>
      opening.id === selectedObject.id
        ? {
            ...opening,
            ...updates,
          }
        : opening,
    );
    updateWall(
      hostWall.id,
      { openings: nextOpenings },
      { source: "ui", skipHistory: true },
    );
  };

  const applyOpeningWidth = (requestedWidthMm: number) => {
    if (!Number.isFinite(requestedWidthMm)) return;

    let nextWidthMm = Math.max(openingMinWidthMm, Math.round(requestedWidthMm));
    if (openingWidthLimits) {
      if (openingWidthLimits.max < openingWidthLimits.min) {
        setProcessingStatus(
          `${isDoor ? "Door" : "Window"} cannot be resized at this position. Move it away from wall ends/openings first.`,
          false,
        );
        return;
      }
      const clampedWidthMm = clamp(
        nextWidthMm,
        openingWidthLimits.min,
        openingWidthLimits.max,
      );
      if (Math.abs(clampedWidthMm - nextWidthMm) > 0.01) {
        setProcessingStatus(
          `${isDoor ? "Door" : "Window"} width limited to ${Math.round(clampedWidthMm)} mm to keep valid clearances.`,
          false,
        );
      }
      nextWidthMm = clampedWidthMm;
    }

    if (Math.abs(openingWidthBaseMm - nextWidthMm) > 0.01) {
      updateProperty("widthMm", nextWidthMm);
    }

    if (hostOpening) {
      const targetOpeningWidthMm = nextWidthMm + 50;
      if (Math.abs(hostOpening.width - targetOpeningWidthMm) > 0.01) {
        updateHostedOpening({ width: targetOpeningWidthMm });
      }
    }
  };

  const applyOpeningHeight = (requestedHeightMm: number) => {
    if (!Number.isFinite(requestedHeightMm)) return;
    const nextHeightMm = Math.max(
      openingMinHeightMm,
      Math.round(requestedHeightMm),
    );
    if (Math.abs(openingHeightBaseMm - nextHeightMm) > 0.01) {
      updateProperty("heightMm", nextHeightMm);
    }
    if (hostOpening && Math.abs(hostOpening.height - nextHeightMm) > 0.01) {
      updateHostedOpening({ height: nextHeightMm });
    }
  };

  const applyWindowSillHeight = (requestedSillHeightMm: number) => {
    if (!isWindow || !Number.isFinite(requestedSillHeightMm)) return;
    const nextSillHeightMm = Math.max(0, Math.round(requestedSillHeightMm));
    updateSymbol(selectedObject.id, {
      properties: {
        ...selectedObject.properties,
        sillHeightMm: nextSillHeightMm,
        baseElevationMm: hostWallBaseElevationMm + nextSillHeightMm,
      },
    });
    if (
      hostOpening &&
      Math.abs((hostOpening.sillHeight ?? 0) - nextSillHeightMm) > 0.01
    ) {
      updateHostedOpening({ sillHeight: nextSillHeightMm });
    }
  };

  return (
    <div className="space-y-1">
      <PropertyRow label="ID">
        <span className="text-xs text-slate-500">
          {selectedObject.id.slice(0, 10)}
        </span>
      </PropertyRow>
      <PropertyRow label="Symbol">
        <span className="text-xs text-slate-600">
          {selectedObject.symbolId}
        </span>
      </PropertyRow>
      <PropertyRow label="Category">
        <span className="text-sm text-slate-700">{category}</span>
      </PropertyRow>
      <PropertyRow label="Type">
        <input
          type="text"
          value={type}
          onChange={(e) => updateProperty("type", e.target.value)}
          className="w-36 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Material">
        <input
          type="text"
          value={material}
          onChange={(e) => updateProperty("material", e.target.value)}
          className="w-36 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Width">
        <input
          type="number"
          min={fromMm(isOpening ? sliderMin : 1, propertyUnit)}
          max={isOpening ? fromMm(sliderMax, propertyUnit) : undefined}
          step={propertyUnit === "mm" ? 1 : 0.01}
          value={fromMm(
            isOpening ? effectiveOpeningWidthMm : widthMm,
            propertyUnit,
          ).toFixed(2)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            const nextWidthMm = toMm(parsed, propertyUnit);
            if (isOpening) {
              applyOpeningWidth(nextWidthMm);
              return;
            }
            updateDimensionProperty("widthMm", nextWidthMm);
          }}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      {isOpening && (
        <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 p-2 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              Smart {isDoor ? "Door" : "Window"} Width
            </span>
            <span className="text-xs text-slate-700">
              {Math.round(effectiveOpeningWidthMm)} mm
            </span>
          </div>
          <input
            type="range"
            min={sliderMin}
            max={sliderMax}
            step={10}
            value={sliderValue}
            disabled={!canResizeOpening}
            onChange={(e) => {
              const parsed = Number.parseFloat(e.target.value);
              if (!Number.isFinite(parsed)) return;
              applyOpeningWidth(parsed);
            }}
            className="w-full accent-teal-700 disabled:opacity-50"
          />
          <div className="flex flex-wrap gap-1">
            {openingWidthPresets.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={!canResizeOpening}
                onClick={() => applyOpeningWidth(preset)}
                className={`rounded border px-2 py-1 text-[11px] ${
                  Math.abs(openingWidthBaseMm - preset) < 0.5
                    ? "border-teal-600 bg-teal-50 font-medium text-teal-900"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {preset}
              </button>
            ))}
            {openingWidthLimits && (
              <button
                type="button"
                disabled={!canResizeOpening}
                onClick={() => applyOpeningWidth(openingWidthLimits.max)}
                className="rounded-md border border-teal-300 bg-teal-50/60 px-2 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Fit Max
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            {openingWidthLimits
              ? canResizeOpening
                ? `Allowed width: ${openingWidthLimits.min}-${openingWidthLimits.max} mm (auto-clamped for edges/openings)`
                : `No valid ${isDoor ? "door" : "window"} width at this position. Move it before resizing.`
              : `${isDoor ? "Door" : "Window"} is not currently hosted on a wall. Width updates the symbol only.`}
          </p>
        </div>
      )}
      <PropertyRow label="Depth">
        <input
          type="number"
          min={fromMm(1, propertyUnit)}
          step={propertyUnit === "mm" ? 1 : 0.01}
          value={fromMm(depthMm, propertyUnit).toFixed(2)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            updateDimensionProperty("depthMm", toMm(parsed, propertyUnit));
          }}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Height">
        <input
          type="number"
          min={fromMm(isOpening ? openingMinHeightMm : 1, propertyUnit)}
          step={propertyUnit === "mm" ? 1 : 0.01}
          value={fromMm(
            isOpening ? openingHeightBaseMm : heightMm,
            propertyUnit,
          ).toFixed(2)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            const nextHeightMm = toMm(parsed, propertyUnit);
            if (isOpening) {
              applyOpeningHeight(nextHeightMm);
              return;
            }
            updateDimensionProperty("heightMm", nextHeightMm);
          }}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      {(selectedObject.symbolId === "furn-circular-table-chairs" ||
        selectedObject.symbolId === "furn-square-table-chairs") && (
        <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 p-2 space-y-2">
          <PropertyRow label="Chairs">
            <input
              type="number"
              min={2}
              max={20}
              step={1}
              value={propertyAsNumber(
                selectedObject.properties,
                "chairCount",
                4,
              )}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (!Number.isFinite(parsed)) return;
                const nextCount = Math.max(2, Math.min(20, parsed));
                const footprint =
                  selectedObject.symbolId === "furn-circular-table-chairs"
                    ? circularMeetingFootprintMm(nextCount)
                    : squareMeetingFootprintMm(nextCount);
                updateSymbol(selectedObject.id, {
                  properties: {
                    ...selectedObject.properties,
                    chairCount: nextCount,
                    widthMm: footprint.widthMm,
                    depthMm: footprint.depthMm,
                  },
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <div className="flex flex-wrap gap-1">
            {[4, 6, 8, 10, 12].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  const footprint =
                    selectedObject.symbolId === "furn-circular-table-chairs"
                      ? circularMeetingFootprintMm(preset)
                      : squareMeetingFootprintMm(preset);
                  updateSymbol(selectedObject.id, {
                    properties: {
                      ...selectedObject.properties,
                      chairCount: preset,
                      widthMm: footprint.widthMm,
                      depthMm: footprint.depthMm,
                    },
                  });
                }}
                className={`rounded border px-2 py-1 text-[11px] ${
                  propertyAsNumber(
                    selectedObject.properties,
                    "chairCount",
                    4,
                  ) === preset
                    ? "border-teal-600 bg-teal-50 font-medium text-teal-900"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {preset} chairs
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            Table and footprint auto-resize to fit selected chair count.
          </p>
        </div>
      )}
      {isWindow && (
        <PropertyRow label="Sill">
          <input
            type="number"
            min={fromMm(0, propertyUnit)}
            step={propertyUnit === "mm" ? 1 : 0.01}
            value={fromMm(windowSillBaseMm, propertyUnit).toFixed(2)}
            onChange={(e) => {
              const parsed = Number.parseFloat(e.target.value);
              if (!Number.isFinite(parsed)) return;
              applyWindowSillHeight(toMm(parsed, propertyUnit));
            }}
            className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
          />
        </PropertyRow>
      )}
      <PropertyRow label="Rotation">
        <input
          type="number"
          step={1}
          value={selectedObject.rotation.toFixed(1)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            updateSymbol(selectedObject.id, { rotation: parsed });
          }}
          className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
        <span className="text-xs text-slate-500">&deg;</span>
      </PropertyRow>
      {category === "doors" && (
        <PropertyRow label="Opening">
          <button
            type="button"
            onClick={() =>
              updateProperty(
                "doorSwingBehavior",
                doorSwingBehavior === "outward" ? "inward" : "outward",
              )
            }
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
          >
            {doorSwingBehavior === "outward" ? "Outward" : "Inward"}
          </button>
        </PropertyRow>
      )}
      {category === "doors" && (
        <PropertyRow label="Hinge Mode">
          <button
            type="button"
            onClick={() =>
              updateProperty(
                "doorHingeMode",
                doorHingeMode === "auto-corner" ? "manual" : "auto-corner",
              )
            }
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
          >
            {doorHingeMode === "auto-corner" ? "Auto Corner" : "Manual"}
          </button>
        </PropertyRow>
      )}
      {category === "doors" && (
        <PropertyRow label="Swing">
          <button
            type="button"
            onClick={() =>
              updateSymbol(selectedObject.id, {
                properties: {
                  ...selectedObject.properties,
                  doorHingeMode: "manual",
                  swingDirection: swingDirection === "right" ? "left" : "right",
                },
              })
            }
            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
          >
            {swingDirection === "right" ? "Right-Hand" : "Left-Hand"}
          </button>
        </PropertyRow>
      )}
      {category === "doors" && (
        <p className="text-[11px] text-slate-500">
          Inward opening plus Auto Corner hinge is the recommended setup. Auto
          Corner places the hinge near the nearest wall corner for typical
          room-entry layout; manual hand override is still available.
        </p>
      )}
    </div>
  );
}

function PipeCoordinateInput({ valueMm, unit, disabled, label, onCommit }: {
  valueMm: number;
  unit: PropertyUnit;
  disabled: boolean;
  label: string;
  onCommit: (valueMm: number) => void;
}) {
  const formatted = fromMm(valueMm, unit).toFixed(2);
  const [draft, setDraft] = useState(formatted);
  useEffect(() => setDraft(formatted), [formatted]);
  return <input type="number" step={unit === "mm" ? 1 : 0.01} value={draft} disabled={disabled} aria-label={label}
    onChange={event => setDraft(event.target.value)}
    onBlur={() => {
      if (draft !== formatted) onCommit(toMm(draft.trim() ? Number(draft) : Number.NaN, unit));
    }}
    onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); event.currentTarget.blur(); }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDraft(formatted); }
    }}
    className="w-20 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" />;
}

function AcEquipmentSection({ propertyUnit }: { propertyUnit: PropertyUnit }) {
  const {
    selectedElementIds,
    hvacElements,
    rooms,
    commitHvacElementCommand,
    updateHvacElement,
    setProcessingStatus,
    condensateSettings,
  } =
    useSmartDrawingStore(
      (state) => ({
        selectedElementIds: state.selectedElementIds,
        hvacElements: state.hvacElements,
        rooms: state.rooms,
        commitHvacElementCommand: state.commitHvacElementCommand,
        updateHvacElement: state.updateHvacElement,
        setProcessingStatus: state.setProcessingStatus,
        condensateSettings: state.condensateSettings,
      }),
      shallow,
    );
  const unitSystem = useHvacUnitSystem();

  const selectedEquipment = useMemo(() => {
    return (
      hvacElements.find((element) => selectedElementIds.includes(element.id)) ??
      null
    );
  }, [hvacElements, selectedElementIds]);

  if (!selectedEquipment) {
    return <p className="text-sm text-slate-400">No AC equipment selected</p>;
  }

  const roomName = selectedEquipment.roomId
    ? (rooms.find((room) => room.id === selectedEquipment.roomId)?.name ??
      selectedEquipment.roomId)
    : "Unassigned";
  const capacityKw = propertyAsNumber(
    selectedEquipment.properties,
    "capacityKw",
  );
  const capacityIndex = propertyAsNumber(
    selectedEquipment.properties,
    "capacityIndex",
    Number.NaN,
  );
  const isVrfCapacityEquipment = selectedEquipment.type === "outdoor-unit"
    || selectedEquipment.category === "indoor-unit"
    || selectedEquipment.category === "outdoor-unit";
  const heatingCapacityKw = propertyAsNumber(
    selectedEquipment.properties,
    "heatingCapacityKw",
  );
  const airflowLps = propertyAsNumber(
    selectedEquipment.properties,
    "airflowLps",
  );
  const staticPressurePa = propertyAsNumber(
    selectedEquipment.properties,
    "staticPressurePa",
  );
  const voltage = propertyAsNumber(selectedEquipment.properties, "voltage");
  const refrigerantType = propertyAsString(
    selectedEquipment.properties,
    "refrigerantType",
    "",
  );
  // The maker's figures stand in (as placeholders) until a value is typed; a typed value overrides them.
  const makerSpec = unitSpecificationFor(selectedEquipment);
  const makerAirflowLps = makerSpec?.airflowM3min ? Math.round((makerSpec.airflowM3min.hi * 60) / 3.6) : null;
  const makerVoltage = makerSpec ? /(\d{3})\D(\d{3}) V/.exec(makerSpec.power.supply) : null;

  const updateProperties = (properties: Record<string, unknown>) => {
    updateHvacElement(selectedEquipment.id, { properties });
  };

  if (selectedEquipment.type === "condensate-pipe") {
    return (
      <CondensatePipeInspector
        element={selectedEquipment}
        onUpdate={(updates) => updateHvacElement(selectedEquipment.id, updates)}
      />
    );
  }

  if (selectedEquipment.type === "condensate-gully") {
    return (
      <div className="space-y-1">
        <PropertyRow label="Label">
          <input
            type="text"
            value={selectedEquipment.label}
            onChange={(e) =>
              updateHvacElement(selectedEquipment.id, { label: e.target.value })
            }
            className="w-36 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          />
        </PropertyRow>
        <PropertyRow label="Room">
          <span className="text-sm text-slate-700">{roomName}</span>
        </PropertyRow>
        <CondensateGullyInspector
          element={selectedEquipment}
          onUpdate={(updates) => updateHvacElement(selectedEquipment.id, updates)}
        />
      </div>
    );
  }

  if (selectedEquipment.type === "refrigerant-pipe") {
    const pipeSpec = resolveRefrigerantPipeSpec(selectedEquipment.properties);
    const pipeVisual = buildRefrigerantPipeVisual({
      position: selectedEquipment.position,
      width: selectedEquipment.width,
      depth: selectedEquipment.depth,
      elevation: selectedEquipment.elevation,
      properties: selectedEquipment.properties,
    });
    const routeLengthMm = pipeVisual.segmentVisuals.reduce(
      (total, segment) => total + segment.lengthMm,
      0,
    );
    const routeNodes3d = editablePipeNodes(selectedEquipment);
    const segmentMaterials = editablePipeMaterials(selectedEquipment, routeNodes3d);
    const geometryLocked = ["routeLocked", "routingLocked", "locked", "isLocked", "reviewed", "installationReviewed"]
      .some(key => selectedEquipment.properties[key] === true);
    const horizontalLengthMm = routeNodes3d.slice(1).reduce(
      (total, node, index) => total + Math.hypot(
        node.x - routeNodes3d[index]!.x,
        node.y - routeNodes3d[index]!.y,
      ),
      0,
    );
    const routeSlopePercent = routeNodes3d.length >= 2 && horizontalLengthMm > 1e-6
      ? ((routeNodes3d[routeNodes3d.length - 1]!.z - routeNodes3d[0]!.z)
        / horizontalLengthMm) * 100
      : null;
    const downstreamCapacityIndex = propertyAsNumber(
      selectedEquipment.properties,
      "downstreamCapacityIndex",
    );
    const endpointProtection = {
      start: {
        connected: Boolean(pipeSpec.startConnection),
        unitPort: pipeSpec.startConnection?.connectionKind === "unit-port",
      },
      end: {
        connected: Boolean(pipeSpec.endConnection),
        unitPort: pipeSpec.endConnection?.connectionKind === "unit-port",
      },
    };
    const protectedPlanNodeIndexes = getProtectedPipeNodeIndexes(
      routeNodes3d.length,
      endpointProtection.start,
      endpointProtection.end,
    );
    const protectedElevationNodeIndexes = getProtectedPipeNodeIndexes(
      routeNodes3d.length,
      endpointProtection.start,
      endpointProtection.end,
    );

    const commitPipePropertyEdit = (edit: PipePropertyEdit) => {
      const current = useSmartDrawingStore.getState();
      const result = buildPipePropertyEdit(current.hvacElements, selectedEquipment.id, edit);
      if (!result.ok) {
        setProcessingStatus(result.message, false);
        return;
      }
      commitHvacElementCommand("Edit refrigerant pipe properties", {
        updates: result.elements.map(element => ({ id: element.id, updates: element })),
      });
      setProcessingStatus('', false);
    };

    const updateSegmentMaterial = (index: number, material: RefrigerantPipeMaterial) =>
      commitPipePropertyEdit({ kind: "material", index, material });
    const insertVertexAtSegment = (index: number) => commitPipePropertyEdit({ kind: "insert", index });
    const removeVertex = (index: number) => commitPipePropertyEdit({ kind: "remove", index });
    const updateVertexCoordinate = (index: number, axis: "x" | "y", valueMm: number) =>
      commitPipePropertyEdit({ kind: "coordinate", index, axis, valueMm });
    const updateRouteNodeElevation = (index: number, valueMm: number) =>
      commitPipePropertyEdit({ kind: "coordinate", index, axis: "z", valueMm });

    return (
      <div className="space-y-2">
        <NetworkRiserUpgradeAction selectedId={selectedEquipment.id} />
        <PropertyRow label="Label">
          <input
            type="text"
            value={selectedEquipment.label}
            onChange={(e) =>
              updateHvacElement(selectedEquipment.id, { label: e.target.value })
            }
            className="w-36 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
          />
        </PropertyRow>
        <PropertyRow label="Line">
          <span className="text-sm capitalize text-slate-700">
            {pipeSpec.lineKind}
          </span>
        </PropertyRow>
        <PropertyRow label="Length">
          <span className="text-sm text-slate-700">
            {fromMm(routeLengthMm, propertyUnit).toFixed(2)}{" "}
            {formatUnit(propertyUnit)}
          </span>
        </PropertyRow>
        <PropertyRow label="Size">
          <span className="text-sm text-slate-700">
            {unitSystem === "ip"
              ? `${copperInchLabel(pipeSpec.pipeDiameterMm) ?? `${(pipeSpec.pipeDiameterMm / 25.4).toFixed(2)} in`} OD (${pipeSpec.pipeDiameterMm.toFixed(2)} mm)`
              : `${pipeSpec.pipeDiameterMm.toFixed(2)} mm OD`}
          </span>
        </PropertyRow>
        <PropertyRow label="Slope">
          <span className="text-sm text-slate-700">
            {routeSlopePercent === null ? "Planar / unset"
              : unitSystem === "ip" ? `${routeSlopePercent < 0 ? "−" : ""}${slopeText(routeSlopePercent)}` : `${routeSlopePercent.toFixed(2)}%`}
          </span>
        </PropertyRow>
        <PropertyRow label="Downstream load">
          <span className="text-sm text-slate-700">
            {downstreamCapacityIndex > 0 ? downstreamCapacityIndex.toFixed(2) : "Unassigned"}
          </span>
        </PropertyRow>
        <PropertyRow label="Ports">
          <span className="text-xs text-slate-600">
            {pipeSpec.startConnection?.connectionKind ?? "none"} →{" "}
            {pipeSpec.endConnection?.connectionKind ?? "none"}
          </span>
        </PropertyRow>
        <PropertyRow label="Invalid hard segments">
          <span className="text-sm text-slate-700">
            {pipeVisual.invalidHardSegmentCount}
          </span>
        </PropertyRow>
        {geometryLocked && <p role="status" className="rounded bg-amber-50 p-2 text-xs text-amber-800">
          This route is locked. Release its geometry lock before changing points or materials.
        </p>}

        <SegmentPieceList domain="refrigerant" runId={selectedEquipment.id} rows={refrigerantPieceRows(selectedEquipment, hvacElements)} testId="refrigerant-piece-list" />

        <div className="rounded-md border border-slate-200 bg-white/90 p-2">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Segment Materials
          </div>
          {segmentMaterials.length === 0 ? (
            <p className="text-xs text-slate-500">No editable segments.</p>
          ) : (
            <div className="space-y-2">
              {segmentMaterials.map((material, index) => (
                <div
                  key={`pipe-segment-${index}`}
                  className="flex items-center gap-2"
                >
                  <span className="w-14 text-xs text-slate-500">
                    S{index + 1}
                  </span>
                  <select
                    value={material}
                    disabled={geometryLocked}
                    onChange={(e) =>
                      updateSegmentMaterial(
                        index,
                        e.target.value as RefrigerantPipeMaterial,
                      )
                    }
                    className="w-32 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  >
                    <option value="hard">Hard copper</option>
                    <option value="flexible">Flexible copper</option>
                  </select>
                  <button
                    type="button"
                    disabled={geometryLocked}
                    onClick={() => insertVertexAtSegment(index)}
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    Split
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-md border border-slate-200 bg-white/90 p-2">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Route points · world X / Y
          </div>
          <div className="space-y-2">
            {routeNodes3d.map((point, index) => {
              const endpoint =
                index === 0 || index === routeNodes3d.length - 1;
              const protectedNode = geometryLocked || protectedPlanNodeIndexes.has(index);
              return (
                <div
                  key={`pipe-vertex-${index}`}
                  className="flex items-center gap-1"
                >
                  <span className="w-10 text-xs text-slate-500">
                    V{index + 1}
                  </span>
                  <PipeCoordinateInput
                    valueMm={point.x}
                    unit={propertyUnit}
                    disabled={protectedNode}
                    label={`Route point ${index + 1} world X`}
                    onCommit={value => updateVertexCoordinate(index, "x", value)}
                  />
                  <PipeCoordinateInput
                    valueMm={point.y}
                    unit={propertyUnit}
                    disabled={protectedNode}
                    label={`Route point ${index + 1} world Y`}
                    onCommit={value => updateVertexCoordinate(index, "y", value)}
                  />
                  <button
                    type="button"
                    disabled={endpoint || protectedNode}
                    onClick={() => removeVertex(index)}
                    className={`rounded px-2 py-1 text-xs ${
                      endpoint || protectedNode
                        ? "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400"
                        : "border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                    }`}
                  >
                    Delete
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        {routeNodes3d.length >= 2 && (
          <div className="rounded border border-sky-200/80 bg-sky-50/60 p-2">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Elevation nodes
            </div>
            <p className="mb-2 text-[11px] leading-4 text-slate-500">
              World Z is independent of the camera. Enter commits a value; Escape restores it. Connections and bend space remain constrained.
            </p>
            <div className="space-y-1.5">
              {routeNodes3d.map((node, index) => (
                <div key={`pipe-node-z-${index}`} className="flex items-center gap-2">
                  <span className="w-10 text-xs text-slate-500">N{index + 1}</span>
                  <span className="text-[11px] text-slate-400">Z</span>
                  <PipeCoordinateInput
                    valueMm={node.z}
                    unit={propertyUnit}
                    disabled={geometryLocked || protectedElevationNodeIndexes.has(index)}
                    label={`Route node ${index + 1} world Z`}
                    onCommit={value => updateRouteNodeElevation(index, value)}
                  />
                  <span className="text-[11px] text-slate-400">{formatUnit(propertyUnit)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (selectedEquipment.type === "duct") {
    return <DuctRunInspector element={selectedEquipment} />;
  }

  if (selectedEquipment.type === "diffuser" || selectedEquipment.type === "return-grille") {
    return <DuctTerminalInspector element={selectedEquipment} />;
  }

  return (
    <div className="space-y-1">
      <PropertyRow label="Label">
        <input
          type="text"
          value={selectedEquipment.label}
          onChange={(e) =>
            updateHvacElement(selectedEquipment.id, { label: e.target.value })
          }
          className="w-36 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
        />
      </PropertyRow>
      <PropertyRow label="Type">
        <span className="text-sm text-slate-700">
          {selectedEquipment.modelLabel ?? selectedEquipment.type}
        </span>
      </PropertyRow>
      <PropertyRow label="Room">
        <span className="text-sm text-slate-700">{roomName}</span>
      </PropertyRow>
      <PropertyRow label="Wall Ref">
        <span className="text-xs text-slate-500">
          {selectedEquipment.wallId ?? "Free placement"}
        </span>
      </PropertyRow>
      <PropertyRow label="Rotation">
        {/* Turned through the move model: its ducts, pipes and drains follow, its rules hold, one undo step. */}
        <HvacRotationField
          element={selectedEquipment}
          className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-right text-sm tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
        />
        <span className="text-xs text-slate-500">°</span>
      </PropertyRow>
      <AutoTurnNote element={selectedEquipment} />
      <PropertyRow label="Elevation">
        {/* Through the move model: a ducted unit's ducts, pipes and drains follow; a cassette goes with its ceiling. */}
        <HvacHeightField
          element={selectedEquipment}
          toDisplay={(mm) => fromMm(mm, propertyUnit)}
          fromDisplay={(value) => toMm(value, propertyUnit)}
          step={propertyUnit === "mm" ? 1 : 0.01}
          unitLabel={formatUnit(propertyUnit)}
          onDirect={(elevationMm) => updateHvacElement(selectedEquipment.id, { elevation: elevationMm })}
        />
      </PropertyRow>
      <HvacHeightPicture element={selectedEquipment} />
      <PropertyRow label="Plan Size">
        <span className="text-sm text-slate-700">
          {fromMm(selectedEquipment.width, propertyUnit).toFixed(2)} x{" "}
          {fromMm(selectedEquipment.depth, propertyUnit).toFixed(2)}{" "}
          {formatUnit(propertyUnit)}
        </span>
      </PropertyRow>
      {selectedEquipment.type === "packaged-ac" ? <PackagedUnitCard element={selectedEquipment} /> : null}
      {selectedEquipment.type === "air-handler" || selectedEquipment.type === "condensing-unit" ? <SplitUnitCard element={selectedEquipment} /> : null}
      <PropertyRow label="Capacity">
        <SystemNumberInput value={capacityKw} quantity="capacity" system={unitSystem} digits={1} ariaLabel="Capacity"
          onCommit={(next) => { if (next !== null) updateProperties({ capacityKw: next }); }} />
        <span className="text-xs text-slate-500">{unitLabel("capacity", unitSystem)}</span>
      </PropertyRow>
      {isVrfCapacityEquipment && (
        <PropertyRow label="Capacity index">
          <input
            type="number"
            step={0.1}
            value={Number.isFinite(capacityIndex) ? capacityIndex : ""}
            placeholder="Profile value"
            onChange={(event) => {
              if (event.target.value.trim() === "") {
                updateProperties({ capacityIndex: undefined });
                return;
              }
              const parsed = Number.parseFloat(event.target.value);
              if (!Number.isFinite(parsed)) return;
              updateProperties({ capacityIndex: Math.max(0, parsed) });
            }}
            className="w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            aria-label="Manufacturer capacity index"
            title="Use the capacity index from the active manufacturer engineering table."
          />
        </PropertyRow>
      )}
      <PropertyRow label="Airflow">
        {/* Stored in L/s (SI reads it so); in IP in CFM (through m³/h). */}
        <SystemNumberInput value={airflowLps > 0 ? airflowLps : null} quantity="airflow" scale={3.6} system={unitSystem} digits={0} ariaLabel="Airflow"
          placeholder={makerAirflowLps ? `${unitSystem === "ip" ? Math.round(toDisplay("airflow", makerAirflowLps * 3.6, "ip")) : makerAirflowLps} (Hi)` : undefined}
          title={makerAirflowLps ? "Empty: the maker's airflow at the fan speed. A value here overrides it in duct sizing." : undefined}
          onCommit={(next) => updateProperties({ airflowLps: next ?? undefined })} />
        <span className="text-xs text-slate-500">{unitSystem === "ip" ? unitLabel("airflow", "ip") : "L/s"}</span>
      </PropertyRow>
      <PropertyRow label="Heating">
        <SystemNumberInput value={heatingCapacityKw > 0 ? heatingCapacityKw : null} quantity="capacity" system={unitSystem} digits={1} ariaLabel="Heating capacity"
          placeholder={makerSpec?.heatingKw ? toDisplay("capacity", makerSpec.heatingKw, unitSystem).toFixed(1) : undefined}
          onCommit={(next) => updateProperties({ heatingCapacityKw: next ?? undefined })} />
        <span className="text-xs text-slate-500">{unitLabel("capacity", unitSystem)}</span>
      </PropertyRow>
      <PropertyRow label="External Static Pressure">
        <SystemNumberInput value={staticPressurePa > 0 ? staticPressurePa : null} quantity="pressure" system={unitSystem} digits={unitSystem === "ip" ? 2 : 0} ariaLabel="External static pressure"
          placeholder={makerSpec?.esp ? `max ${unitSystem === "ip" ? toDisplay("pressure", makerSpec.esp.maxPa, "ip").toFixed(2) : makerSpec.esp.maxPa}` : undefined}
          title={makerSpec?.esp ? toDisplayText(`The maker's fan gives up to ${makerSpec.esp.maxPa} Pa; the unit panel (left) checks the ducts against it.`, unitSystem) : undefined}
          onCommit={(next) => updateProperties({ staticPressurePa: next ?? undefined, espPa: next ?? undefined })} />
        <span className="text-xs text-slate-500">{unitLabel("pressure", unitSystem)}</span>
      </PropertyRow>
      <PropertyRow label="Voltage">
        <input
          type="number"
          step={1}
          value={voltage > 0 ? voltage.toFixed(0) : ""}
          placeholder={makerVoltage ? `${makerVoltage[1]}–${makerVoltage[2]}` : undefined}
          onChange={(e) => {
            if (e.target.value.trim() === "") {
              updateProperties({ voltage: undefined });
              return;
            }
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            updateProperties({ voltage: parsed });
          }}
          className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
        />
        <span className="text-xs text-slate-500">V</span>
      </PropertyRow>
      <PropertyRow label="Refrigerant">
        <input
          type="text"
          value={refrigerantType}
          placeholder={makerSpec?.refrigerant ?? "-"}
          onChange={(e) =>
            updateProperties({ refrigerantType: e.target.value })
          }
          className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
        />
      </PropertyRow>
      <UnitDrainageRows
        element={selectedEquipment}
        settings={condensateSettings}
        onUpdateProperties={updateProperties}
      />
    </div>
  );
}

const MAINS_RUN_LABELS: Record<DuctMainLocation, string> = {
  shaft: "Shaft or drywall",
  suspended: "Suspended ceiling",
  occupied: "Exposed in the room",
};

/**
 * A room's duct design criteria (ASHRAE ch. 49): the project's, or a room type
 * with its RC and where the mains run; what its name suggests while it has
 * none. A change re-sizes the ducts of the units serving it (one undo).
 */
function RoomDuctCriteriaRows({ room }: { room: Room }) {
  const settings = useSmartDrawingStore((state) => state.ductSettings);
  const own = readRoomCriteria(room);
  const suggested = suggestDesignRoom(room);
  const location = own?.location ?? settings.designCriteria?.location ?? RECOMMENDED_DESIGN_CRITERIA.location;
  const project = criteriaStillApply(settings) && settings.designCriteria ? designRoomType(settings.designCriteria.room) : null;
  const apply = (criteria: DesignCriteria | null) => {
    const type = criteria ? designRoomType(criteria.room) : null;
    applyDesignCriteriaToRoom(room.id, criteria, type ? `Design criteria: ${type.label} RC ${type.rc} → ${room.name}` : `Design criteria: ${room.name} → the project's`);
  };
  const select = "w-44 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white";
  return (
    <>
      <PropertyRow label="Duct criteria">
        <select value={own?.room ?? ""} aria-label="Room duct design criteria" data-testid="room-duct-criteria" className={select}
          onChange={(event) => apply(event.target.value ? { room: event.target.value as DesignRoomId, location } : null)}>
          <option value="">Project&apos;s{project ? ` (${project.label} · RC ${project.rc})` : " (custom limits)"}</option>
          {DESIGN_ROOM_TYPES.map((type) => <option key={type.id} value={type.id}>{type.label} · RC {type.rc}</option>)}
        </select>
      </PropertyRow>
      {own ? (
        <PropertyRow label="Mains run">
          <select value={own.location} aria-label="Room duct mains location" data-testid="room-duct-criteria-location" className={select}
            onChange={(event) => apply({ room: own.room, location: event.target.value as DuctMainLocation })}>
            {DUCT_MAIN_LOCATIONS.map((value) => <option key={value} value={value} title={DUCT_MAIN_LOCATION_LABELS[value]}>{MAINS_RUN_LABELS[value]}</option>)}
          </select>
        </PropertyRow>
      ) : suggested ? (
        <div className="flex items-center justify-between gap-2 py-1 text-[11px] text-slate-500" data-testid="room-duct-criteria-suggested">
          <span>Its name suggests {designRoomType(suggested).label} (RC {designRoomType(suggested).rc}).</span>
          <button type="button" onClick={() => apply({ room: suggested, location })}
            className="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50">Use</button>
        </div>
      ) : null}
    </>
  );
}

function RoomSection({ propertyUnit }: { propertyUnit: PropertyUnit }) {
  const {
    rooms,
    selectedElementIds,
    setSelectedIds,
    materialLibrary,
    updateRoom,
    updateRoom3DAttributes,
    applyRoomTemplateToSelectedRooms,
  } = useSmartDrawingStore(
    (state) => ({
      rooms: state.rooms,
      selectedElementIds: state.selectedElementIds,
      setSelectedIds: state.setSelectedIds,
      materialLibrary: state.materialLibrary,
      updateRoom: state.updateRoom,
      updateRoom3DAttributes: state.updateRoom3DAttributes,
      applyRoomTemplateToSelectedRooms: state.applyRoomTemplateToSelectedRooms,
    }),
    shallow,
  );
  const [selectedRoomId, setSelectedRoomId] = useState<string>("");
  const [tab, setTab] = useState<
    "general" | "thermal" | "ventilation" | "calculated"
  >("general");
  const roomTypeOptions: RoomType[] = [
    "Bathroom/Closet",
    "Bedroom",
    "Living Room",
    "Open Space",
    "Corridor",
    "Passage",
    "Balcony",
    "Custom",
  ];
  const scheduleOptions: RoomOccupancySchedule[] = [
    "daytime",
    "evening",
    "24-hour",
  ];

  const selectedFromCanvas = rooms.find((room) =>
    selectedElementIds.includes(room.id),
  );
  const resolvedRoomId =
    selectedFromCanvas?.id || selectedRoomId || rooms[0]?.id || "";
  const selectedRoom = rooms.find((room) => room.id === resolvedRoomId) ?? null;
  const roomAreaM2 = selectedRoom ? selectedRoom.area / 1_000_000 : 0;
  const template = selectedRoom
    ? (DEFAULT_ROOM_HVAC_TEMPLATES.find(
        (entry) => entry.id === selectedRoom.properties3D.hvacTemplateId,
      ) ?? null)
    : null;

  if (!selectedRoom) {
    return <p className="text-sm text-slate-400">No room available</p>;
  }

  const applyTemplateToRoom = (templateId: string) => {
    const next = DEFAULT_ROOM_HVAC_TEMPLATES.find(
      (entry) => entry.id === templateId,
    );
    if (!next) return;
    const occupancyFromDensity =
      next.occupantsPer10m2 > 0 ? (roomAreaM2 / 10) * next.occupantsPer10m2 : 0;
    const occupantCount = Math.max(
      1,
      Math.round(Math.max(next.occupantsBase, occupancyFromDensity) * 10) / 10,
    );
    updateRoom3DAttributes(selectedRoom.id, {
      hvacTemplateId: next.id,
      occupantCount,
      occupancySchedule: next.schedule,
      lightingLoadWm2: next.lightingWm2,
      equipmentLoadWm2: next.equipmentWm2,
      requiresExhaust: next.requiresExhaust,
    });
  };

  const loadBreakdown = selectedRoom.properties3D.loadBreakdown;
  const loadTotal =
    loadBreakdown.occupancyW +
    loadBreakdown.lightingW +
    loadBreakdown.equipmentW;
  const occPct =
    loadTotal > 0 ? (loadBreakdown.occupancyW / loadTotal) * 100 : 0;
  const lightPct =
    loadTotal > 0 ? (loadBreakdown.lightingW / loadTotal) * 100 : 0;
  const equipPct = Math.max(0, 100 - occPct - lightPct);

  return (
    <div className="space-y-1">
      <PropertyRow label="Room">
        <select
          value={resolvedRoomId}
          onChange={(e) => {
            setSelectedRoomId(e.target.value);
            setSelectedIds([e.target.value]);
          }}
          className="w-40 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.name}
            </option>
          ))}
        </select>
      </PropertyRow>
      <div className="flex flex-wrap gap-1 pb-2 border-b border-slate-100">
        <TabButton
          active={tab === "general"}
          label="General"
          onClick={() => setTab("general")}
        />
        <TabButton
          active={tab === "thermal"}
          label="Thermal"
          onClick={() => setTab("thermal")}
        />
        <TabButton
          active={tab === "ventilation"}
          label="Ventilation"
          onClick={() => setTab("ventilation")}
        />
        <TabButton
          active={tab === "calculated"}
          label="Calculated"
          onClick={() => setTab("calculated")}
        />
      </div>

      {tab === "general" && (
        <div className="space-y-1">
          <PropertyRow label="Name">
            <input
              type="text"
              value={selectedRoom.name}
              onChange={(e) =>
                updateRoom(selectedRoom.id, { name: e.target.value })
              }
              className="w-40 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Type">
            <select
              value={selectedRoom.roomType}
              onChange={(e) =>
                updateRoom(selectedRoom.id, {
                  roomType: e.target.value as RoomType,
                })
              }
              className="w-40 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              {roomTypeOptions.map((roomType) => (
                <option key={roomType} value={roomType}>
                  {roomType}
                </option>
              ))}
            </select>
          </PropertyRow>
          <PropertyRow label="Area">
            <span className="text-sm text-slate-700">
              {roomAreaM2.toFixed(2)} m2
            </span>
          </PropertyRow>
          <PropertyRow label="Perimeter">
            <span className="text-sm text-slate-700">
              {selectedRoom.perimeter.toFixed(0)} mm
            </span>
          </PropertyRow>
          <PropertyRow label="Height">
            {/* Under a ceiling: that ceiling's level (what sits on it follows); else the room's own height. */}
            <RoomHeightField room={selectedRoom} unit={propertyUnit} minMm={MIN_WALL_HEIGHT}
              onPlainHeight={(ceilingHeight) => updateRoom3DAttributes(selectedRoom.id, { ceilingHeight })} />
          </PropertyRow>
          <PropertyRow label="Floor Elevation">
            <input
              type="number"
              step={propertyUnit === "mm" ? 1 : 0.01}
              value={fromMm(
                selectedRoom.properties3D.floorElevation,
                propertyUnit,
              ).toFixed(2)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  floorElevation: toMm(parsed, propertyUnit),
                });
              }}
              className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Material">
            <select
              value={selectedRoom.properties3D.materialId}
              onChange={(e) =>
                updateRoom3DAttributes(selectedRoom.id, {
                  materialId: e.target.value,
                })
              }
              className="w-44 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              {materialLibrary.map((material) => (
                <option key={material.id} value={material.id}>
                  {material.name} ({material.family})
                </option>
              ))}
            </select>
          </PropertyRow>
          <PropertyRow label="Finishes">
            <input
              type="text"
              value={selectedRoom.finishes}
              onChange={(e) =>
                updateRoom(selectedRoom.id, { finishes: e.target.value })
              }
              className="w-44 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Notes">
            <textarea
              value={selectedRoom.notes}
              onChange={(e) =>
                updateRoom(selectedRoom.id, { notes: e.target.value })
              }
              rows={2}
              className="w-44 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white resize-none"
            />
          </PropertyRow>
          <PropertyRow label="Fill Color">
            <input
              type="color"
              value={selectedRoom.fillColor}
              onChange={(e) =>
                updateRoom(selectedRoom.id, { fillColor: e.target.value })
              }
              className="h-8 w-12 rounded-md border border-slate-200 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Show Label">
            <input
              type="checkbox"
              checked={selectedRoom.showLabel}
              onChange={(e) =>
                updateRoom(selectedRoom.id, { showLabel: e.target.checked })
              }
            />
          </PropertyRow>
        </div>
      )}

      {tab === "thermal" && (
        <div className="space-y-1">
          <RoomDuctCriteriaRows room={selectedRoom} />
          <PropertyRow label="HVAC Template">
            <select
              value={selectedRoom.properties3D.hvacTemplateId}
              onChange={(e) => applyTemplateToRoom(e.target.value)}
              className="w-40 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              {DEFAULT_ROOM_HVAC_TEMPLATES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.roomType}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                applyRoomTemplateToSelectedRooms(
                  selectedRoom.properties3D.hvacTemplateId,
                )
              }
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
            >
              Bulk Apply
            </button>
          </PropertyRow>
          {template && (
            <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 px-2 py-1 text-[11px] text-slate-600">
              Defaults: {template.occupantsBase} occupants,{" "}
              {template.lightingWm2} W/m2 lighting, {template.equipmentWm2} W/m2
              equipment.
            </div>
          )}
          <PropertyRow label="Occupancy">
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={selectedRoom.properties3D.occupantCount.toFixed(1)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  occupantCount: Math.max(0.1, parsed),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
          </PropertyRow>
          <PropertyRow label="Schedule">
            <select
              value={selectedRoom.properties3D.occupancySchedule}
              onChange={(e) =>
                updateRoom3DAttributes(selectedRoom.id, {
                  occupancySchedule: e.target.value as RoomOccupancySchedule,
                })
              }
              className="w-28 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            >
              {scheduleOptions.map((schedule) => (
                <option key={schedule} value={schedule}>
                  {schedule}
                </option>
              ))}
            </select>
          </PropertyRow>
          <PropertyRow label="Lighting">
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              title="Recommended range 5-20 W/m2."
              value={selectedRoom.properties3D.lightingLoadWm2.toFixed(1)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  lightingLoadWm2: clamp(parsed, 0, 100),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
            <span className="text-xs text-slate-500">W/m2</span>
          </PropertyRow>
          <PropertyRow label="Equipment">
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              title="Recommended range 5-30 W/m2."
              value={selectedRoom.properties3D.equipmentLoadWm2.toFixed(1)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  equipmentLoadWm2: clamp(parsed, 0, 100),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
            <span className="text-xs text-slate-500">W/m2</span>
          </PropertyRow>
          <PropertyRow label="Setpoints">
            <div className="flex items-center gap-1">
              <input
                type="number"
                step={0.5}
                value={selectedRoom.properties3D.heatingSetpointC.toFixed(1)}
                onChange={(e) => {
                  const parsed = Number.parseFloat(e.target.value);
                  if (!Number.isFinite(parsed)) return;
                  updateRoom3DAttributes(selectedRoom.id, {
                    heatingSetpointC: parsed,
                  });
                }}
                className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
              />
              <input
                type="number"
                step={0.5}
                value={selectedRoom.properties3D.coolingSetpointC.toFixed(1)}
                onChange={(e) => {
                  const parsed = Number.parseFloat(e.target.value);
                  if (!Number.isFinite(parsed)) return;
                  updateRoom3DAttributes(selectedRoom.id, {
                    coolingSetpointC: parsed,
                  });
                }}
                className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
              />
            </div>
          </PropertyRow>
          <PropertyRow label="Window SHGC">
            <input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={selectedRoom.properties3D.windowShgc.toFixed(2)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  windowShgc: clamp(parsed, 0, 1),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
            />
          </PropertyRow>
        </div>
      )}

      {tab === "ventilation" && (
        <div className="space-y-1">
          <PropertyRow label="OA / Person">
            <input
              type="number"
              min={0}
              step={0.1}
              value={selectedRoom.properties3D.outdoorAirPerPersonLps.toFixed(
                1,
              )}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  outdoorAirPerPersonLps: Math.max(0, parsed),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
            />
            <span className="text-xs text-slate-500">L/s-person</span>
          </PropertyRow>
          <PropertyRow label="OA / Area">
            <input
              type="number"
              min={0}
              step={0.05}
              value={selectedRoom.properties3D.outdoorAirPerAreaLpsm2.toFixed(
                2,
              )}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateRoom3DAttributes(selectedRoom.id, {
                  outdoorAirPerAreaLpsm2: Math.max(0, parsed),
                });
              }}
              className="w-20 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
            />
            <span className="text-xs text-slate-500">L/s-m2</span>
          </PropertyRow>
          <PropertyRow label="Minimum OA">
            <span className="text-sm text-slate-700">
              {selectedRoom.properties3D.ventilationOutdoorAirLps.toFixed(1)}{" "}
              L/s
            </span>
          </PropertyRow>
          <PropertyRow label="Exhaust Required">
            <input
              type="checkbox"
              checked={selectedRoom.properties3D.requiresExhaust}
              onChange={(e) =>
                updateRoom3DAttributes(selectedRoom.id, {
                  requiresExhaust: e.target.checked,
                })
              }
            />
          </PropertyRow>
          <PropertyRow label="Windows">
            <span className="text-xs text-slate-500">
              {selectedRoom.hasWindows ? "Detected" : "None detected"}
            </span>
          </PropertyRow>
        </div>
      )}

      {tab === "calculated" && (
        <div className="space-y-1">
          <PropertyRow label="Cooling Load">
            <span className="text-sm text-slate-700">
              {selectedRoom.properties3D.calculatedCoolingLoadW.toFixed(0)} W
            </span>
          </PropertyRow>
          <PropertyRow label="Heating Load">
            <span className="text-sm text-slate-700">
              {selectedRoom.properties3D.calculatedHeatingLoadW.toFixed(0)} W
            </span>
          </PropertyRow>
          <PropertyRow label="Volume">
            <span className="text-sm text-slate-700">
              {selectedRoom.properties3D.computedVolumeM3.toFixed(3)} m3
            </span>
          </PropertyRow>
          <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 p-2 space-y-1">
            <div className="text-xs text-slate-600">Load Distribution</div>
            <div className="flex items-center gap-2">
              <div
                className="h-10 w-10 rounded-full border border-slate-300"
                style={{
                  background: `conic-gradient(#3B82F6 0 ${occPct}%, #F59E0B ${occPct}% ${occPct + lightPct}%, #10B981 ${occPct + lightPct}% ${occPct + lightPct + equipPct}%)`,
                }}
              />
              <div className="text-[11px] text-slate-600">
                <div>Occ: {loadBreakdown.occupancyW.toFixed(0)} W</div>
                <div>Light: {loadBreakdown.lightingW.toFixed(0)} W</div>
                <div>Equip: {loadBreakdown.equipmentW.toFixed(0)} W</div>
              </div>
            </div>
          </div>
          {selectedRoom.validationWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-800 space-y-1">
              {selectedRoom.validationWarnings.map((warning) => (
                <div key={warning}>{warning}</div>
              ))}
            </div>
          )}
          <PropertyRow label="Library Entries">
            <span className="text-xs text-slate-500">
              {DEFAULT_ARCHITECTURAL_MATERIALS.length} materials
            </span>
          </PropertyRow>
        </div>
      )}
    </div>
  );
}

function HvacDesignSection() {
  const { hvacDesignConditions, setHvacDesignConditions } =
    useSmartDrawingStore(
      (state) => ({
        hvacDesignConditions: state.hvacDesignConditions,
        setHvacDesignConditions: state.setHvacDesignConditions,
      }),
      shallow,
    );

  const parseAndApply = (value: string, setter: (next: number) => void) => {
    const parsed = Number.parseFloat(value);
    if (!Number.isFinite(parsed)) return;
    setter(parsed);
  };

  return (
    <div className="space-y-1">
      <PropertyRow label="Location">
        <input
          type="text"
          value={hvacDesignConditions.location}
          onChange={(e) =>
            setHvacDesignConditions({ location: e.target.value })
          }
          className="w-36 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Country">
        <input
          type="text"
          value={hvacDesignConditions.country}
          onChange={(e) => setHvacDesignConditions({ country: e.target.value })}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Summer DB/WB">
        <div className="flex items-center gap-1">
          <input
            type="number"
            step={0.5}
            value={hvacDesignConditions.summerDryBulbC.toFixed(1)}
            onChange={(e) =>
              parseAndApply(e.target.value, (next) =>
                setHvacDesignConditions({ summerDryBulbC: next }),
              )
            }
            className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
          />
          <input
            type="number"
            step={0.5}
            value={hvacDesignConditions.summerWetBulbC.toFixed(1)}
            onChange={(e) =>
              parseAndApply(e.target.value, (next) =>
                setHvacDesignConditions({ summerWetBulbC: next }),
              )
            }
            className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
          />
          <span className="text-xs text-slate-500">C</span>
        </div>
      </PropertyRow>
      <PropertyRow label="Winter DB">
        <input
          type="number"
          step={0.5}
          value={hvacDesignConditions.winterDryBulbC.toFixed(1)}
          onChange={(e) =>
            parseAndApply(e.target.value, (next) =>
              setHvacDesignConditions({ winterDryBulbC: next }),
            )
          }
          className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Ground Temp">
        <input
          type="number"
          step={0.5}
          value={hvacDesignConditions.groundTemperatureC.toFixed(1)}
          onChange={(e) =>
            parseAndApply(e.target.value, (next) =>
              setHvacDesignConditions({ groundTemperatureC: next }),
            )
          }
          className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Altitude">
        <input
          type="number"
          step={1}
          value={hvacDesignConditions.altitudeM.toFixed(0)}
          onChange={(e) =>
            parseAndApply(e.target.value, (next) =>
              setHvacDesignConditions({ altitudeM: next }),
            )
          }
          className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
        <span className="text-xs text-slate-500">m</span>
      </PropertyRow>
      <PropertyRow label="Peak Cooling">
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={hvacDesignConditions.peakCoolingMonth}
            onChange={(e) =>
              setHvacDesignConditions({ peakCoolingMonth: e.target.value })
            }
            className="w-20 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
          />
          <input
            type="number"
            min={0}
            max={23}
            step={1}
            value={hvacDesignConditions.peakCoolingHour}
            onChange={(e) =>
              parseAndApply(e.target.value, (next) =>
                setHvacDesignConditions({ peakCoolingHour: next }),
              )
            }
            className="w-14 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
          />
        </div>
      </PropertyRow>
      <PropertyRow label="Default Diversity">
        <input
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={hvacDesignConditions.internalGainDiversityFactor.toFixed(2)}
          onChange={(e) =>
            parseAndApply(e.target.value, (next) =>
              setHvacDesignConditions({
                internalGainDiversityFactor: clamp(next, 0, 1),
              }),
            )
          }
          className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Default SHGC">
        <input
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={hvacDesignConditions.defaultWindowShgc.toFixed(2)}
          onChange={(e) =>
            parseAndApply(e.target.value, (next) =>
              setHvacDesignConditions({ defaultWindowShgc: clamp(next, 0, 1) }),
            )
          }
          className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Seasonal Adj">
        <div className="flex items-center gap-1">
          <input
            type="number"
            step={0.05}
            value={hvacDesignConditions.seasonalVariation.summerAdjustment.toFixed(
              2,
            )}
            onChange={(e) =>
              parseAndApply(e.target.value, (next) =>
                setHvacDesignConditions({
                  seasonalVariation: {
                    ...hvacDesignConditions.seasonalVariation,
                    summerAdjustment: next,
                  },
                }),
              )
            }
            className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
          />
          <input
            type="number"
            step={0.05}
            value={hvacDesignConditions.seasonalVariation.winterAdjustment.toFixed(
              2,
            )}
            onChange={(e) =>
              parseAndApply(e.target.value, (next) =>
                setHvacDesignConditions({
                  seasonalVariation: {
                    ...hvacDesignConditions.seasonalVariation,
                    winterAdjustment: next,
                  },
                }),
              )
            }
            className="w-16 px-2 py-1 text-sm border border-slate-200 rounded bg-white"
          />
        </div>
      </PropertyRow>
      <button
        type="button"
        onClick={() =>
          setHvacDesignConditions({ ...DEFAULT_HVAC_DESIGN_CONDITIONS })
        }
        className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
      >
        Reset HVAC Defaults
      </button>
    </div>
  );
}

function WallToolSection() {
  const {
    activeTool,
    wallSettings,
    setWallSettings,
    setWallPreviewMaterial,
    setWallPreviewThickness,
    snapToGrid,
    setSnapToGrid,
    boardSettings,
    setBoardSettings,
  } = useSmartDrawingStore(
    (state) => ({
      activeTool: state.activeTool,
      wallSettings: state.wallSettings,
      setWallSettings: state.setWallSettings,
      setWallPreviewMaterial: state.setWallPreviewMaterial,
      setWallPreviewThickness: state.setWallPreviewThickness,
      snapToGrid: state.snapToGrid,
      setSnapToGrid: state.setSnapToGrid,
      boardSettings: state.boardSettings,
      setBoardSettings: state.setBoardSettings,
    }),
    shallow,
  );

  const partitionToolActive = activeTool === "partition-wall";
  const activeDefaultThickness = partitionToolActive
    ? wallSettings.defaultPartitionThickness
    : wallSettings.defaultThickness;

  // Snapping follows the board's sub-grid (one source of truth). The step
  // shown here is the real-world snap step derived from the grid settings.
  const snapStepRealMm =
    (boardSettings.gridMode === "real"
      ? boardSettings.majorGridRealMm
      : boardSettings.majorGridPaperMm *
        (boardSettings.scaleReal / boardSettings.scaleDrawing)) /
    boardSettings.gridSubdivisions;

  return (
    <div className="space-y-1">
      <PropertyRow label="Snap to Grid">
        <input
          type="checkbox"
          checked={snapToGrid}
          onChange={(e) => setSnapToGrid(e.target.checked)}
        />
      </PropertyRow>
      <PropertyRow label="Snap Step">
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-600">
            {Math.round(snapStepRealMm * 10) / 10} mm
          </span>
          <select
            value={boardSettings.gridSubdivisions}
            onChange={(e) =>
              setBoardSettings({
                gridSubdivisions: Number.parseInt(e.target.value, 10),
              })
            }
            title="Sub-grid divisions per major grid cell (from board grid settings)"
            className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
          >
            {[1, 2, 4, 5, 8, 10].map((count) => (
              <option key={count} value={count}>
                1/{count}
              </option>
            ))}
          </select>
        </div>
      </PropertyRow>
      {partitionToolActive && (
        <PropertyRow label="Partition Mode">
          <select
            value={wallSettings.partitionMode}
            onChange={(e) =>
              setWallSettings({
                partitionMode: e.target.value as PartitionWallMode,
              })
            }
            className="w-28 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
          >
            <option value="full">Full</option>
            <option value="half">Half (4 ft)</option>
            <option value="top">Top (&lt; 1 ft below)</option>
          </select>
        </PropertyRow>
      )}
      <PropertyRow
        label={
          partitionToolActive ? "Partition Thickness" : "Default Thickness"
        }
      >
        <input
          type="number"
          min={MIN_WALL_THICKNESS}
          max={MAX_WALL_THICKNESS}
          step={10}
          value={Math.round(activeDefaultThickness)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            const next = clamp(parsed, MIN_WALL_THICKNESS, MAX_WALL_THICKNESS);
            setWallSettings(
              partitionToolActive
                ? { defaultPartitionThickness: next }
                : { defaultThickness: next },
            );
            setWallPreviewThickness(next);
          }}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Default Height">
        <input
          type="number"
          min={MIN_WALL_HEIGHT}
          max={MAX_WALL_HEIGHT}
          step={100}
          value={Math.round(wallSettings.defaultHeight)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            setWallSettings({
              defaultHeight: clamp(parsed, MIN_WALL_HEIGHT, MAX_WALL_HEIGHT),
            });
          }}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      <PropertyRow
        label={partitionToolActive ? "Partition Material" : "Default Material"}
      >
        <select
          value={
            partitionToolActive ? "partition" : wallSettings.defaultMaterial
          }
          onChange={(e) => {
            const material = e.target.value as WallMaterial;
            setWallSettings({
              defaultMaterial: material,
              defaultMaterialId: getDefaultMaterialIdForWallMaterial(material),
            });
            setWallPreviewMaterial(material);
          }}
          disabled={partitionToolActive}
          className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value="brick">Brick</option>
          <option value="concrete">Concrete</option>
          <option value="partition">Partition</option>
        </select>
      </PropertyRow>
      <PropertyRow label="Show Height Tag">
        <input
          type="checkbox"
          checked={wallSettings.showHeightTags}
          onChange={(e) =>
            setWallSettings({ showHeightTags: e.target.checked })
          }
        />
      </PropertyRow>
      <PropertyRow label="Color by Material">
        <input
          type="checkbox"
          checked={wallSettings.wallColorMode === "material"}
          onChange={(e) =>
            setWallSettings({
              colorCodeByMaterial: e.target.checked,
              wallColorMode: e.target.checked ? "material" : "u-value",
            })
          }
        />
      </PropertyRow>
      <PropertyRow label="Show Layer Count">
        <input
          type="checkbox"
          checked={wallSettings.showLayerCountIndicators}
          onChange={(e) =>
            setWallSettings({ showLayerCountIndicators: e.target.checked })
          }
        />
      </PropertyRow>
      <PropertyRow label="Room Temp Icons">
        <input
          type="checkbox"
          checked={wallSettings.showRoomTemperatureIcons}
          onChange={(e) =>
            setWallSettings({ showRoomTemperatureIcons: e.target.checked })
          }
        />
      </PropertyRow>
      <PropertyRow label="Ventilation Badges">
        <input
          type="checkbox"
          checked={wallSettings.showRoomVentilationBadges}
          onChange={(e) =>
            setWallSettings({ showRoomVentilationBadges: e.target.checked })
          }
        />
      </PropertyRow>
    </div>
  );
}

function RoutingSettingRow({
  label,
  value,
  min,
  max,
  step,
  suffix,
  isDefault,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  isDefault: boolean;
  onCommit: (value: number) => void;
}) {
  return (
    <PropertyRow label={label}>
      <div className="flex items-center gap-1">
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (Number.isFinite(parsed)) {
              onCommit(Math.min(max, Math.max(min, parsed)));
            }
          }}
          className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
        <span className="w-7 text-[11px] text-slate-500">{suffix}</span>
        {!isDefault && (
          <span
            className="text-[10px] font-medium uppercase text-amber-600"
            title="Changed from default"
          >
            ●
          </span>
        )}
      </div>
    </PropertyRow>
  );
}

function RefrigerantPipeToolSection() {
  const {
    refrigerantPipeLineMode,
    setRefrigerantPipeLineMode,
    refrigerantPipeDrawMode,
    setRefrigerantPipeDrawMode,
    refrigerantPipeAngleMode,
    setRefrigerantPipeAngleMode,
    pipeRoutingSettings,
    setPipeRoutingSettings,
  } = useSmartDrawingStore(
    (state) => ({
      refrigerantPipeLineMode: state.refrigerantPipeLineMode,
      setRefrigerantPipeLineMode: state.setRefrigerantPipeLineMode,
      refrigerantPipeDrawMode: state.refrigerantPipeDrawMode,
      setRefrigerantPipeDrawMode: state.setRefrigerantPipeDrawMode,
      refrigerantPipeAngleMode: state.refrigerantPipeAngleMode,
      setRefrigerantPipeAngleMode: state.setRefrigerantPipeAngleMode,
      pipeRoutingSettings: state.pipeRoutingSettings,
      setPipeRoutingSettings: state.setPipeRoutingSettings,
    }),
    shallow,
  );

  type NumericPipeRoutingSettingKey = {
    [K in keyof PipeRoutingSettings]: PipeRoutingSettings[K] extends number ? K : never;
  }[keyof PipeRoutingSettings];
  const settingFields: Array<{
    key: NumericPipeRoutingSettingKey;
    label: string;
    min: number;
    max: number;
    step: number;
    suffix: string;
  }> = [
    {
      key: "defaultPipeGapMm",
      label: "Gas/Liquid Gap",
      min: 0,
      max: 300,
      step: 1,
      suffix: "mm",
    },
    {
      key: "minimumPortStubMm",
      label: "Port Straight",
      min: 0,
      max: 1000,
      step: 10,
      suffix: "mm",
    },
    {
      key: "defaultBranchKitClearanceMm",
      label: "Branch Straight",
      min: 0,
      max: 2000,
      step: 10,
      suffix: "mm",
    },
    {
      key: "minBranchKitSpacingMm",
      label: "Branch Spacing",
      min: 0,
      max: 3000,
      step: 10,
      suffix: "mm",
    },
    {
      key: "connectionRatioMinPercent",
      label: "Connection Min",
      min: 0,
      max: 200,
      step: 5,
      suffix: "%",
    },
    {
      key: "connectionRatioMaxPercent",
      label: "Connection Max",
      min: 50,
      max: 300,
      step: 5,
      suffix: "%",
    },
    {
      key: "zOffsetClearanceMm",
      label: "Clash Clearance",
      min: 0,
      max: 300,
      step: 1,
      suffix: "mm",
    },
    {
      key: "zOffsetStartDistanceMm",
      label: "Offset Lead-in",
      min: 0,
      max: 400,
      step: 5,
      suffix: "mm",
    },
    {
      key: "snapRadiusPx",
      label: "Snap Radius",
      min: 4,
      max: 60,
      step: 1,
      suffix: "px",
    },
  ];

  const isModified = settingFields.some(
    (field) =>
      pipeRoutingSettings[field.key] !== DEFAULT_PIPE_ROUTING_SETTINGS[field.key],
  );

  return (
    <div className="space-y-2">
      <PropertyRow label="Lines">
        <LineModeSegmented
          value={refrigerantPipeLineMode}
          onChange={setRefrigerantPipeLineMode}
        />
      </PropertyRow>
      <p className="text-[11px] leading-5 text-slate-500">
        {refrigerantPipeLineMode === "pair"
          ? "Draws the coordinated gas + liquid pair together with the correct spacing baked in."
          : refrigerantPipeLineMode === "gas"
            ? "Draws a single gas line on its own — the route you draw is its centerline."
            : "Draws a single liquid line on its own — the route you draw is its centerline."}
      </p>

      <PropertyRow label="Pipe Type">
        <div className="flex items-center gap-1">
          <TabButton
            active={refrigerantPipeDrawMode === "flexible"}
            label="Flexible copper"
            onClick={() => setRefrigerantPipeDrawMode("flexible")}
          />
          <TabButton
            active={refrigerantPipeDrawMode === "hard"}
            label="Hard copper"
            onClick={() => setRefrigerantPipeDrawMode("hard")}
          />
        </div>
      </PropertyRow>
      <p className="text-[11px] leading-5 text-slate-500">
        {refrigerantPipeDrawMode === "hard"
          ? "Hard mode constrains routing to straight, 45°, and 90° style runs with rigid fitting geometry."
          : "Flexible mode keeps click-to-place routing with a smooth cursor-following preview and rounded bends as you change direction."}
      </p>

      <PropertyRow label="Angle">
        <div className="flex items-center gap-1">
          <TabButton
            active={refrigerantPipeAngleMode === "auto"}
            label="Auto"
            onClick={() => setRefrigerantPipeAngleMode("auto")}
          />
          <TabButton
            active={refrigerantPipeAngleMode === "free"}
            label="Free"
            onClick={() => setRefrigerantPipeAngleMode("free")}
          />
          <TabButton
            active={refrigerantPipeAngleMode === "ortho"}
            label="90°"
            onClick={() => setRefrigerantPipeAngleMode("ortho")}
          />
          <TabButton
            active={refrigerantPipeAngleMode === "diagonal"}
            label="45°"
            onClick={() => setRefrigerantPipeAngleMode("diagonal")}
          />
        </div>
      </PropertyRow>
      <p className="text-[11px] leading-5 text-slate-500">
        Angle each segment snaps to while drawing. Use 90° for clean L-shaped
        runs, Free for unconstrained laying. Hold Shift for right-angles anytime.
      </p>

      <PropertyRow label="Auto clash bypass">
        <div className="flex items-center gap-1">
          <TabButton
            active={!pipeRoutingSettings.autoBypassOnCommit}
            label="Off"
            onClick={() => setPipeRoutingSettings({ autoBypassOnCommit: false })}
          />
          <TabButton
            active={pipeRoutingSettings.autoBypassOnCommit}
            label="On"
            onClick={() => setPipeRoutingSettings({ autoBypassOnCommit: true })}
          />
        </div>
      </PropertyRow>
      <p className="text-[11px] leading-5 text-slate-500">
        Off: routes commit exactly as drawn — select a crossing pipe to add an
        offset hop from the card. On: hops are added automatically at every
        crossing.
      </p>

      <div className="mt-2 border-t border-slate-100 pt-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Routing Engineering
          </span>
          <button
            type="button"
            disabled={!isModified}
            onClick={() =>
              setPipeRoutingSettings({ ...DEFAULT_PIPE_ROUTING_SETTINGS })
            }
            className={`text-[11px] font-medium ${
              isModified
                ? "text-teal-700 hover:text-teal-800"
                : "cursor-default text-slate-300"
            }`}
          >
            Reset
          </button>
        </div>
        {settingFields.map((field) => (
          <RoutingSettingRow
            key={field.key}
            label={field.label}
            value={pipeRoutingSettings[field.key]}
            min={field.min}
            max={field.max}
            step={field.step}
            suffix={field.suffix}
            isDefault={
              pipeRoutingSettings[field.key] ===
              DEFAULT_PIPE_ROUTING_SETTINGS[field.key]
            }
            onCommit={(value) => setPipeRoutingSettings({ [field.key]: value })}
          />
        ))}
        <p className="mt-1 text-[11px] leading-5 text-slate-500">
          Gap sets the clear spacing between paired gas and liquid pipes. Clash
          clearance is the gap kept where a run crosses another pipe (drives the
          Z-offset rise in 3D).
        </p>
      </div>
    </div>
  );
}

function DimensionSection() {
  const {
    dimensions,
    selectedElementIds,
    dimensionSettings,
    setDimensionSettings,
    updateDimension,
    autoDimensionExteriorWalls,
    addAreaDimensions,
  } = useSmartDrawingStore(
    (state) => ({
      dimensions: state.dimensions,
      selectedElementIds: state.selectedElementIds,
      dimensionSettings: state.dimensionSettings,
      setDimensionSettings: state.setDimensionSettings,
      updateDimension: state.updateDimension,
      autoDimensionExteriorWalls: state.autoDimensionExteriorWalls,
      addAreaDimensions: state.addAreaDimensions,
    }),
    shallow,
  );

  const selectedDimension = useMemo(
    () =>
      dimensions.find((dimension) =>
        selectedElementIds.includes(dimension.id),
      ) ?? null,
    [dimensions, selectedElementIds],
  );

  const placementOptions: { value: DimensionPlacementType; label: string }[] = [
    { value: "linear", label: "Linear" },
    { value: "angular", label: "Angular" },
    { value: "area", label: "Area" },
  ];

  const displayFormatOptions: {
    value: DimensionDisplayFormat;
    label: string;
  }[] = [
    { value: "auto", label: "Auto" },
    { value: "mm", label: "mm" },
    { value: "m", label: "m" },
    { value: "ft-in", label: "ft-in" },
    { value: "in", label: "in" },
  ];

  return (
    <div className="space-y-1">
      <PropertyRow label="Placement">
        <select
          value={dimensionSettings.placementType}
          onChange={(e) =>
            setDimensionSettings({
              placementType: e.target.value as DimensionPlacementType,
            })
          }
          className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          {placementOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </PropertyRow>
      <PropertyRow label="Style">
        <select
          value={dimensionSettings.style}
          onChange={(e) =>
            setDimensionSettings({
              style: e.target.value as typeof dimensionSettings.style,
            })
          }
          className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value="architectural">Architectural</option>
          <option value="engineering">Engineering</option>
          <option value="minimal">Minimal</option>
        </select>
      </PropertyRow>
      <PropertyRow label="Terminator">
        <select
          value={dimensionSettings.terminator}
          onChange={(e) =>
            setDimensionSettings({
              terminator: e.target.value as typeof dimensionSettings.terminator,
            })
          }
          className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value="tick">Tick</option>
          <option value="arrow">Arrow</option>
        </select>
      </PropertyRow>
      <PropertyRow label="Unit System">
        <select
          value={dimensionSettings.unitSystem}
          onChange={(e) =>
            setDimensionSettings({
              unitSystem: e.target.value as typeof dimensionSettings.unitSystem,
            })
          }
          className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value="metric">Metric</option>
          <option value="imperial">Imperial</option>
        </select>
      </PropertyRow>
      <PropertyRow label="Display Format">
        <select
          value={dimensionSettings.displayFormat}
          onChange={(e) =>
            setDimensionSettings({
              displayFormat: e.target.value as DimensionDisplayFormat,
            })
          }
          className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          {displayFormatOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </PropertyRow>
      <PropertyRow label="Precision">
        <select
          value={dimensionSettings.precision}
          onChange={(e) =>
            setDimensionSettings({
              precision: Number.parseInt(e.target.value, 10) as 0 | 1 | 2,
            })
          }
          className="w-20 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value={0}>0</option>
          <option value={1}>1</option>
          <option value={2}>2</option>
        </select>
      </PropertyRow>
      <PropertyRow label="Default Offset">
        <input
          type="number"
          min={20}
          step={10}
          value={Math.round(dimensionSettings.defaultOffset)}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            if (!Number.isFinite(parsed)) return;
            setDimensionSettings({ defaultOffset: Math.max(20, parsed) });
          }}
          className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        />
      </PropertyRow>
      <PropertyRow label="Show Area Perimeter">
        <input
          type="checkbox"
          checked={dimensionSettings.showAreaPerimeter}
          onChange={(e) =>
            setDimensionSettings({ showAreaPerimeter: e.target.checked })
          }
        />
      </PropertyRow>
      <PropertyRow label="Show Layer">
        <input
          type="checkbox"
          checked={dimensionSettings.showLayer}
          onChange={(e) =>
            setDimensionSettings({ showLayer: e.target.checked })
          }
        />
      </PropertyRow>

      {selectedDimension && (
        <PropertyRow label="Selected Dim">
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-600">
              {selectedDimension.type}
            </span>
            <input
              type="checkbox"
              checked={selectedDimension.visible}
              onChange={(e) =>
                updateDimension(selectedDimension.id, {
                  visible: e.target.checked,
                })
              }
              title="Visible"
            />
          </div>
        </PropertyRow>
      )}

      <div className="grid grid-cols-1 gap-2 pt-2">
        <button
          type="button"
          onClick={autoDimensionExteriorWalls}
          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
        >
          Dimension All Walls
        </button>
        <button
          type="button"
          onClick={addAreaDimensions}
          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
        >
          Add Room Area Labels
        </button>
      </div>
    </div>
  );
}

function RoomListSection() {
  const { rooms, setSelectedIds } = useSmartDrawingStore(
    (state) => ({
      rooms: state.rooms,
      setSelectedIds: state.setSelectedIds,
    }),
    shallow,
  );
  const [typeFilter, setTypeFilter] = useState<"all" | RoomType>("all");
  const [sortBy, setSortBy] = useState<"name" | "area" | "type">("name");

  const filteredRooms = useMemo(() => {
    const next = rooms.filter((room) =>
      typeFilter === "all" ? true : room.roomType === typeFilter,
    );
    next.sort((a, b) => {
      if (sortBy === "area") {
        return b.area - a.area;
      }
      if (sortBy === "type") {
        return a.roomType.localeCompare(b.roomType);
      }
      return a.name.localeCompare(b.name);
    });
    return next;
  }, [rooms, sortBy, typeFilter]);

  const exportSchedule = () => {
    if (filteredRooms.length === 0) return;
    const header = "Name,Type,Area(m2),Perimeter(mm),AdjacencyCount,Warnings";
    const rows = filteredRooms.map((room) =>
      [
        `"${room.name.replace(/"/g, '""')}"`,
        `"${room.roomType}"`,
        (room.area / 1_000_000).toFixed(2),
        room.perimeter.toFixed(0),
        room.adjacentRoomIds.length.toString(),
        `"${room.validationWarnings.join("; ").replace(/"/g, '""')}"`,
      ].join(","),
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "room-schedule.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as "all" | RoomType)}
          className="flex-1 px-2 py-1 text-xs border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value="all">All Types</option>
          <option value="Bathroom/Closet">Bathroom/Closet</option>
          <option value="Bedroom">Bedroom</option>
          <option value="Living Room">Living Room</option>
          <option value="Open Space">Open Space</option>
          <option value="Corridor">Corridor</option>
          <option value="Passage">Passage</option>
          <option value="Balcony">Balcony</option>
          <option value="Custom">Custom</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) =>
            setSortBy(e.target.value as "name" | "area" | "type")
          }
          className="flex-1 px-2 py-1 text-xs border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
        >
          <option value="name">Sort: Name</option>
          <option value="area">Sort: Area</option>
          <option value="type">Sort: Type</option>
        </select>
      </div>

      <div className="max-h-48 overflow-y-auto rounded-md border border-slate-200 bg-white/80">
        {filteredRooms.length === 0 && (
          <div className="px-2 py-2 text-xs text-slate-400">
            No rooms detected
          </div>
        )}
        {filteredRooms.map((room) => (
          <button
            key={room.id}
            type="button"
            onClick={() => setSelectedIds([room.id])}
            className="w-full text-left px-2 py-2 border-b border-slate-100 last:border-b-0 hover:bg-slate-50"
          >
            <div className="text-xs font-medium text-slate-700">
              {room.name}
            </div>
            <div className="text-[11px] text-slate-500">
              {room.roomType} | {(room.area / 1_000_000).toFixed(1)}m²
            </div>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={exportSchedule}
        className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
      >
        Export Room Schedule
      </button>
    </div>
  );
}

function ElevationSection() {
  const {
    setTool,
    setWallSettings,
    wallSettings,
    sectionLines,
    elevationViews,
    activeElevationViewId,
    elevationSettings,
    setActiveElevationView,
    setElevationSettings,
    regenerateElevations,
    generateElevationForSection,
    flipSectionLineDirection,
    updateSectionLine,
    deleteSectionLine,
  } = useSmartDrawingStore(
    (state) => ({
      setTool: state.setTool,
      setWallSettings: state.setWallSettings,
      wallSettings: state.wallSettings,
      sectionLines: state.sectionLines,
      elevationViews: state.elevationViews,
      activeElevationViewId: state.activeElevationViewId,
      elevationSettings: state.elevationSettings,
      setActiveElevationView: state.setActiveElevationView,
      setElevationSettings: state.setElevationSettings,
      regenerateElevations: state.regenerateElevations,
      generateElevationForSection: state.generateElevationForSection,
      flipSectionLineDirection: state.flipSectionLineDirection,
      updateSectionLine: state.updateSectionLine,
      deleteSectionLine: state.deleteSectionLine,
    }),
    shallow,
  );

  const activeView =
    elevationViews.find((view) => view.id === activeElevationViewId) ??
    elevationViews[0] ??
    null;
  const linkedSectionLine = activeView?.sectionLineId
    ? (sectionLines.find((line) => line.id === activeView.sectionLineId) ??
      null)
    : null;
  const previewWidth = 340;
  const previewHeight = 180;
  const spanX = activeView ? Math.max(1, activeView.maxX - activeView.minX) : 1;
  const spanY = activeView ? Math.max(1000, activeView.maxHeightMm) : 1000;
  const scaleX = (previewWidth - 20) / spanX;
  const scaleY = (previewHeight - 20) / spanY;
  const toPreviewX = (value: number) =>
    10 + (value - (activeView?.minX ?? 0)) * scaleX;
  const toPreviewY = (value: number) => previewHeight - 10 - value * scaleY;

  const formatViewLabel = (name: string, kind: string) => {
    if (kind === "custom") return name;
    return name.replace(" Elevation", "");
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTool("section-line")}
          className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
        >
          Section Line Tool
        </button>
        <button
          type="button"
          onClick={() => regenerateElevations()}
          className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
        >
          Generate Elevations
        </button>
      </div>

      <div className="flex flex-wrap gap-1">
        {elevationViews.map((view) => (
          <TabButton
            key={view.id}
            active={activeView?.id === view.id}
            label={formatViewLabel(view.name, view.kind)}
            onClick={() => setActiveElevationView(view.id)}
          />
        ))}
      </div>

      {activeView ? (
        <div className="rounded-md border border-slate-200 bg-white/80 p-2 space-y-1">
          <PropertyRow label="View">
            <span className="text-xs text-slate-600">{activeView.name}</span>
          </PropertyRow>
          <PropertyRow label="Projected Walls">
            <span className="text-sm text-slate-700">
              {activeView.walls.length}
            </span>
          </PropertyRow>
          <PropertyRow label="Max Height">
            <span className="text-sm text-slate-700">
              {(activeView.maxHeightMm / 1000).toFixed(2)} m
            </span>
          </PropertyRow>
          <PropertyRow label="Scale">
            <span className="text-sm text-slate-700">
              1:{Math.round(activeView.scale)}
            </span>
          </PropertyRow>
          <PropertyRow label="Grid Increment">
            <span className="text-sm text-slate-700">
              {Math.round(activeView.gridIncrementMm)} mm
            </span>
          </PropertyRow>
          <div className="rounded-lg border border-slate-200/90 bg-white p-1">
            <svg
              viewBox={`0 0 ${previewWidth} ${previewHeight}`}
              className="w-full h-40"
              role="img"
              aria-label="Elevation preview"
            >
              <line
                x1={8}
                y1={toPreviewY(0)}
                x2={previewWidth - 8}
                y2={toPreviewY(0)}
                stroke="#1f2937"
                strokeWidth={1.2}
              />
              {activeView.walls.map((wall) => {
                const x = Math.min(
                  toPreviewX(wall.xStart),
                  toPreviewX(wall.xEnd),
                );
                const width = Math.max(
                  1.5,
                  Math.abs(toPreviewX(wall.xEnd) - toPreviewX(wall.xStart)),
                );
                const yTop = toPreviewY(wall.yTop);
                const yBottom = toPreviewY(wall.yBottom);
                return (
                  <g key={wall.id}>
                    <rect
                      x={x}
                      y={yTop}
                      width={width}
                      height={Math.max(1.5, yBottom - yTop)}
                      fill="#d1d5db"
                      fillOpacity={Math.max(0.2, wall.depthAlpha)}
                      stroke="#111827"
                      strokeWidth={1}
                    />
                    {wall.openings.map((opening) => {
                      const ox = Math.min(
                        toPreviewX(opening.xStart),
                        toPreviewX(opening.xEnd),
                      );
                      const ow = Math.max(
                        1,
                        Math.abs(
                          toPreviewX(opening.xEnd) - toPreviewX(opening.xStart),
                        ),
                      );
                      const oyTop = toPreviewY(opening.yTop);
                      const oyBottom = toPreviewY(opening.yBottom);
                      return (
                        <rect
                          key={opening.id}
                          x={ox}
                          y={oyTop}
                          width={ow}
                          height={Math.max(1, oyBottom - oyTop)}
                          fill="#ffffff"
                          stroke="#6b7280"
                          strokeWidth={0.7}
                        />
                      );
                    })}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-400">No elevation views available</p>
      )}

      {linkedSectionLine && (
        <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 p-2 space-y-1">
          <PropertyRow label="Section">
            <span className="text-xs text-slate-600">
              {linkedSectionLine.label}
            </span>
          </PropertyRow>
          <PropertyRow label="Direction">
            <span className="text-sm text-slate-700">
              {linkedSectionLine.direction === 1 ? "Forward" : "Reverse"}
            </span>
            <button
              type="button"
              onClick={() => flipSectionLineDirection(linkedSectionLine.id)}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
            >
              Flip
            </button>
          </PropertyRow>
          <PropertyRow label="Depth">
            <input
              type="number"
              min={100}
              step={100}
              value={Math.round(linkedSectionLine.depthMm)}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                updateSectionLine(linkedSectionLine.id, {
                  depthMm: Math.max(100, parsed),
                });
              }}
              className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
            />
            <span className="text-xs text-slate-500">mm</span>
          </PropertyRow>
          <PropertyRow label="Locked">
            <input
              type="checkbox"
              checked={linkedSectionLine.locked}
              onChange={(e) =>
                updateSectionLine(linkedSectionLine.id, {
                  locked: e.target.checked,
                })
              }
            />
          </PropertyRow>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => generateElevationForSection(linkedSectionLine.id)}
              className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
            >
              Regenerate
            </button>
            <button
              type="button"
              onClick={() => deleteSectionLine(linkedSectionLine.id)}
              className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      <div className="rounded-md border border-slate-200 bg-white/80 p-2 space-y-1">
        <PropertyRow label="Default Grid">
          <input
            type="number"
            min={100}
            step={100}
            value={Math.round(elevationSettings.defaultGridIncrementMm)}
            onChange={(e) => {
              const parsed = Number.parseFloat(e.target.value);
              if (!Number.isFinite(parsed)) return;
              setElevationSettings({
                defaultGridIncrementMm: Math.max(100, parsed),
              });
            }}
            className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
          />
          <span className="text-xs text-slate-500">mm</span>
        </PropertyRow>
        <PropertyRow label="Default Scale">
          <select
            value={Math.round(elevationSettings.defaultScale)}
            onChange={(e) => {
              const parsed = Number.parseFloat(e.target.value);
              if (!Number.isFinite(parsed)) return;
              setElevationSettings({ defaultScale: Math.max(1, parsed) });
            }}
            className="w-24 px-2 py-1 text-sm border border-slate-200 rounded-md focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 bg-white"
          >
            <option value={20}>1:20</option>
            <option value={50}>1:50</option>
            <option value={100}>1:100</option>
            <option value={200}>1:200</option>
          </select>
        </PropertyRow>
        <PropertyRow label="Depth Cueing">
          <input
            type="checkbox"
            checked={elevationSettings.showDepthCueing}
            onChange={(e) =>
              setElevationSettings({ showDepthCueing: e.target.checked })
            }
          />
        </PropertyRow>
        <PropertyRow label="Reference Lines">
          <input
            type="checkbox"
            checked={wallSettings.showSectionReferenceLines}
            onChange={(e) =>
              setWallSettings({ showSectionReferenceLines: e.target.checked })
            }
          />
        </PropertyRow>
      </div>
    </div>
  );
}

function wallBounds(wall: Wall): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const points = [
    wall.interiorLine.start,
    wall.interiorLine.end,
    wall.exteriorLine.start,
    wall.exteriorLine.end,
  ];
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

function SelectionAlignSection() {
  const { selectedElementIds, walls, updateWall, saveToHistory } =
    useSmartDrawingStore(
      (state) => ({
        selectedElementIds: state.selectedElementIds,
        walls: state.walls,
        updateWall: state.updateWall,
        saveToHistory: state.saveToHistory,
      }),
      shallow,
    );
  const selectedWalls = walls.filter((wall) =>
    selectedElementIds.includes(wall.id),
  );

  const translateWall = (wall: Wall, dx: number, dy: number) => {
    updateWall(
      wall.id,
      {
        startPoint: { x: wall.startPoint.x + dx, y: wall.startPoint.y + dy },
        endPoint: { x: wall.endPoint.x + dx, y: wall.endPoint.y + dy },
      },
      { skipHistory: true, source: "ui" },
    );
  };

  const runAlignment = (
    action: string,
    updater: (wallsToAlign: Wall[]) => void,
  ) => {
    if (selectedWalls.length < 2) return;
    updater(selectedWalls);
    saveToHistory(action);
  };

  if (selectedWalls.length < 2) {
    return <p className="text-sm text-slate-400">Select at least 2 walls</p>;
  }

  const alignTop = () =>
    runAlignment("Align walls top", (wallsToAlign) => {
      const target = Math.min(
        ...wallsToAlign.map((wall) => wallBounds(wall).minY),
      );
      wallsToAlign.forEach((wall) => {
        const current = wallBounds(wall).minY;
        translateWall(wall, 0, target - current);
      });
    });

  const alignBottom = () =>
    runAlignment("Align walls bottom", (wallsToAlign) => {
      const target = Math.max(
        ...wallsToAlign.map((wall) => wallBounds(wall).maxY),
      );
      wallsToAlign.forEach((wall) => {
        const current = wallBounds(wall).maxY;
        translateWall(wall, 0, target - current);
      });
    });

  const alignLeft = () =>
    runAlignment("Align walls left", (wallsToAlign) => {
      const target = Math.min(
        ...wallsToAlign.map((wall) => wallBounds(wall).minX),
      );
      wallsToAlign.forEach((wall) => {
        const current = wallBounds(wall).minX;
        translateWall(wall, target - current, 0);
      });
    });

  const alignRight = () =>
    runAlignment("Align walls right", (wallsToAlign) => {
      const target = Math.max(
        ...wallsToAlign.map((wall) => wallBounds(wall).maxX),
      );
      wallsToAlign.forEach((wall) => {
        const current = wallBounds(wall).maxX;
        translateWall(wall, target - current, 0);
      });
    });

  const distributeHorizontal = () =>
    runAlignment("Distribute walls horizontally", (wallsToAlign) => {
      if (wallsToAlign.length < 3) return;
      const sorted = [...wallsToAlign].sort(
        (a, b) =>
          (a.startPoint.x + a.endPoint.x) / 2 -
          (b.startPoint.x + b.endPoint.x) / 2,
      );
      const firstCenter = (sorted[0].startPoint.x + sorted[0].endPoint.x) / 2;
      const lastCenter =
        (sorted[sorted.length - 1].startPoint.x +
          sorted[sorted.length - 1].endPoint.x) /
        2;
      const step = (lastCenter - firstCenter) / (sorted.length - 1);
      for (let i = 1; i < sorted.length - 1; i++) {
        const wall = sorted[i];
        const currentCenter = (wall.startPoint.x + wall.endPoint.x) / 2;
        const targetCenter = firstCenter + step * i;
        translateWall(wall, targetCenter - currentCenter, 0);
      }
    });

  const distributeVertical = () =>
    runAlignment("Distribute walls vertically", (wallsToAlign) => {
      if (wallsToAlign.length < 3) return;
      const sorted = [...wallsToAlign].sort(
        (a, b) =>
          (a.startPoint.y + a.endPoint.y) / 2 -
          (b.startPoint.y + b.endPoint.y) / 2,
      );
      const firstCenter = (sorted[0].startPoint.y + sorted[0].endPoint.y) / 2;
      const lastCenter =
        (sorted[sorted.length - 1].startPoint.y +
          sorted[sorted.length - 1].endPoint.y) /
        2;
      const step = (lastCenter - firstCenter) / (sorted.length - 1);
      for (let i = 1; i < sorted.length - 1; i++) {
        const wall = sorted[i];
        const currentCenter = (wall.startPoint.y + wall.endPoint.y) / 2;
        const targetCenter = firstCenter + step * i;
        translateWall(wall, 0, targetCenter - currentCenter);
      }
    });

  const buttonClass =
    "rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50";

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={alignTop} className={buttonClass}>
          Top
        </button>
        <button type="button" onClick={alignBottom} className={buttonClass}>
          Bottom
        </button>
        <button type="button" onClick={alignLeft} className={buttonClass}>
          Left
        </button>
        <button type="button" onClick={alignRight} className={buttonClass}>
          Right
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={distributeHorizontal}
          className={buttonClass}
        >
          Distribute X
        </button>
        <button
          type="button"
          onClick={distributeVertical}
          className={buttonClass}
        >
          Distribute Y
        </button>
      </div>
    </div>
  );
}

export function PropertiesPanel({
  className = "",
  onClose,
  vrfRuleProfile,
}: PropertiesPanelProps) {
  const {
    selectedElementIds,
    clearSelection,
    walls,
    rooms,
    symbols,
    hvacElements,
    dimensions,
    activeTool,
    buildingParts,
  } = useSmartDrawingStore(
    (state) => ({
      selectedElementIds: state.selectedElementIds,
      clearSelection: state.clearSelection,
      walls: state.walls,
      rooms: state.rooms,
      symbols: state.symbols,
      hvacElements: state.hvacElements,
      dimensions: state.dimensions,
      activeTool: state.activeTool,
      buildingParts: state.buildingParts,
    }),
    shallow,
  );
  const [propertyUnit, setPropertyUnit] = useState<PropertyUnit>("mm");
  const [tab, setTab] = useState<InspectorTab>("inspect");
  const [systemPage, setSystemPage] = useState("ducts");
  const [drawingPage, setDrawingPage] = useState("rooms");
  const idPrefix = useId();
  const scrollArea = useRef<HTMLDivElement>(null);
  const selectionKey = JSON.stringify(selectedElementIds);

  // A new canvas selection or drawing tool brings its controls into view.
  // Editing properties leaves the user's current navigation in place.
  useEffect(() => { setTab("inspect"); }, [selectionKey, activeTool]);
  useEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
  }, [tab, systemPage, drawingPage, selectionKey, activeTool]);
  useEffect(() => {
    const inspect = () => setTab("inspect");
    window.addEventListener("smart-drawing:open-room-properties", inspect);
    window.addEventListener("smart-drawing:open-properties-panel", inspect);
    return () => {
      window.removeEventListener("smart-drawing:open-room-properties", inspect);
      window.removeEventListener("smart-drawing:open-properties-panel", inspect);
    };
  }, []);
  const selectedLookup = useMemo(
    () => new Set(selectedElementIds),
    [selectedElementIds],
  );
  const hasSelectedWall = useMemo(
    () => walls.some((wall) => selectedLookup.has(wall.id)),
    [walls, selectedLookup],
  );
  const hasSelectedRoom = useMemo(
    () => rooms.some((room) => selectedLookup.has(room.id)),
    [rooms, selectedLookup],
  );
  const hasSelectedObject = useMemo(
    () => symbols.some((symbol) => selectedLookup.has(symbol.id)),
    [symbols, selectedLookup],
  );
  const hasSelectedHvac = useMemo(
    () => hvacElements.some((element) => selectedLookup.has(element.id)),
    [hvacElements, selectedLookup],
  );
  const hasTurnableHvac = useMemo(
    () => hvacElements.some((element) => selectedLookup.has(element.id) && isTurnableElement(element)),
    [hvacElements, selectedLookup],
  );
  const hasSelectedDimension = useMemo(
    () => dimensions.some((dimension) => selectedLookup.has(dimension.id)),
    [dimensions, selectedLookup],
  );

  const selectedHvac = hvacElements.find((element) => selectedLookup.has(element.id));
  const selectedRoom = rooms.find((room) => selectedLookup.has(room.id));
  const selectedBuildingPart = buildingParts.find((part) => selectedLookup.has(part.id)) ?? null;
  const buildingTitle = selectedBuildingPart?.kind === "slab" ? "Concrete slab" : selectedBuildingPart?.kind === "roof" ? "Roof" : "Ceiling";
  const selectedWallCount = walls.filter((wall) => selectedLookup.has(wall.id)).length;
  const hvacTitle = selectedHvac?.type === "duct" ? "Duct"
    : selectedHvac?.type === "diffuser" ? "Supply terminal"
      : selectedHvac?.type === "return-grille" ? "Return terminal"
        : selectedHvac?.type === "refrigerant-pipe" ? "Refrigerant pipe"
          : selectedHvac?.type === "condensate-pipe" ? "Drain pipe"
            : selectedHvac?.type === "condensate-gully" ? "Drain outlet" : "Equipment";
  const HvacIcon = selectedHvac?.type.startsWith("condensate-") ? Droplets
    : selectedHvac?.type === "refrigerant-pipe" ? Route
      : selectedHvac && ["duct", "diffuser", "return-grille"].includes(selectedHvac.type) ? Wind : Fan;
  const SelectionIcon = hasSelectedHvac ? HvacIcon
    : hasSelectedWall ? BrickWall : hasSelectedRoom ? LayoutGrid : hasSelectedObject ? Box
      : hasSelectedDimension ? Ruler : selectedBuildingPart ? (selectedBuildingPart.kind === "ceiling" ? Grid3x3 : Home) : MousePointer2;
  const selectionTitle = selectedElementIds.length > 1 ? `${selectedElementIds.length} elements selected`
    : hasSelectedHvac ? hvacTitle : hasSelectedWall ? "Wall" : hasSelectedRoom ? "Room"
      : hasSelectedObject ? "Object" : hasSelectedDimension ? "Dimension" : selectedBuildingPart ? buildingTitle : "Drawing overview";
  const hasInspector = hasSelectedWall || hasSelectedRoom || hasSelectedObject || hasSelectedHvac || hasSelectedDimension || Boolean(selectedBuildingPart);
  const hasTool = ["wall", "partition-wall", "refrigerant-pipe", "duct", "dimension"].includes(activeTool);
  const systemItems = [
    { id: "ducts", label: "Ducts", icon: Wind, count: hvacElements.filter((element) => element.type === "duct").length, description: "Duct defaults, sizing and quantities" },
    { id: "air-systems", label: "Air systems", icon: Network, count: hvacElements.filter(isAirSystemUnit).length, description: "Supply and return terminals per unit" },
    { id: "pipes", label: "Pipes", icon: Route, count: hvacElements.filter((element) => element.type === "refrigerant-pipe").length, description: "Refrigerant routing and clearances" },
    { id: "drainage", label: "Drainage", icon: Droplets, count: hvacElements.filter((element) => element.type === "condensate-pipe" || element.type === "condensate-gully").length, description: "Drainage settings and route review" },
    { id: "design", label: "HVAC design", icon: Thermometer, description: "Design conditions and room loads" },
  ];
  const drawingItems = [
    { id: "rooms", label: "Rooms", icon: LayoutGrid, count: rooms.length, description: "Find a room or export its schedule" },
    { id: "walls", label: "Walls", icon: BrickWall, count: walls.length, description: "Wall drawing defaults" },
    { id: "elevations", label: "Elevations", icon: Layers, description: "Wall heights and levels" },
    { id: "dimensions", label: "Dimensions", icon: Ruler, count: dimensions.length, description: "Dimension style and placement" },
  ];

  return (
    <div className={`flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-slate-50 text-slate-700 ${className}`}>
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3 py-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal size={16} className="text-teal-700" aria-hidden="true" />Properties</h3>
        {onClose && <button type="button" onClick={onClose} aria-label="Close properties" title="Close properties"
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"><X size={16} aria-hidden="true" /></button>}
      </div>

      <div className="flex shrink-0 items-center gap-3 bg-white px-3 py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700"><SelectionIcon size={18} aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold" title={selectionTitle}>{selectionTitle}</p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">{selectedElementIds.length ? selectedHvac?.label || selectedRoom?.name || selectedBuildingPart?.name || "Canvas selection" : "No element selected"}</p>
        </div>
        {selectedElementIds.length > 0 && <button type="button" onClick={clearSelection} aria-label="Clear selection" title="Clear selection"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"><X size={14} aria-hidden="true" /></button>}
      </div>

      <div className="shrink-0 border-b border-slate-200 bg-white px-3 pb-3">
        <InspectorTabs value={tab} onChange={setTab} idPrefix={idPrefix} />
      </div>

      <div ref={scrollArea} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3">
        <div id={`${idPrefix}-inspect-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-inspect-tab`} hidden={tab !== "inspect"} tabIndex={0}
          className="space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
          <React.Fragment key={selectionKey}>
            {!hasInspector && !hasTool && <InspectorEmptyState counts={{ walls: walls.length, rooms: rooms.length, equipment: hvacElements.length }} onNavigate={(next) => {
              setTab(next);
              document.getElementById(`${idPrefix}-${next}-tab`)?.focus();
            }} />}
            {hasSelectedWall && <CollapsibleSection title="Wall properties" icon={BrickWall}><WallSection propertyUnit={propertyUnit} /></CollapsibleSection>}
            {hasSelectedObject && <CollapsibleSection title="Object properties" icon={Box}><ObjectSection propertyUnit={propertyUnit} /></CollapsibleSection>}
            {hasSelectedHvac && <CollapsibleSection title={`${hvacTitle} properties`} icon={SelectionIcon}><AirSystemCard /><DuctAutoCard /><AcEquipmentSection propertyUnit={propertyUnit} /></CollapsibleSection>}
            {hasSelectedHvac && <CollapsibleSection title="Move by" icon={Move} defaultOpen={false}><HvacMoveSection unit={propertyUnit} /></CollapsibleSection>}
            {hasTurnableHvac && <CollapsibleSection title="Rotate" icon={RotateCw} defaultOpen={false}><HvacRotateSection /></CollapsibleSection>}
            {hasSelectedRoom && <CollapsibleSection title="Room properties" icon={LayoutGrid}><RoomSection propertyUnit={propertyUnit} /></CollapsibleSection>}
            {selectedRoom && selectedElementIds.length === 1 && <CollapsibleSection title="Ceiling" icon={Grid3x3}><RoomCeilingSection roomId={selectedRoom.id} /></CollapsibleSection>}
            {selectedBuildingPart && <CollapsibleSection title={`${buildingTitle} properties`} icon={selectedBuildingPart.kind === "ceiling" ? Grid3x3 : Home}><BuildingPartEditor part={selectedBuildingPart} showHeader={false} /></CollapsibleSection>}
            {(hasSelectedDimension || activeTool === "dimension") && <CollapsibleSection title={hasSelectedDimension ? "Dimension properties" : "Dimension tool"} icon={Ruler}><DimensionSection /></CollapsibleSection>}
            {selectedWallCount > 1 && <CollapsibleSection title="Align selected walls" icon={AlignHorizontalJustifyCenter}><SelectionAlignSection /></CollapsibleSection>}
            {(activeTool === "wall" || activeTool === "partition-wall") && <CollapsibleSection title="Wall tool" icon={BrickWall}><WallToolSection /></CollapsibleSection>}
            {activeTool === "refrigerant-pipe" && <CollapsibleSection title="Pipe tool" icon={Route}><RefrigerantPipeToolSection /></CollapsibleSection>}
            {activeTool === "duct" && <CollapsibleSection title="Duct tool" icon={Wind}><DuctToolSection /></CollapsibleSection>}
          </React.Fragment>
        </div>

        <div id={`${idPrefix}-systems-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-systems-tab`} hidden={tab !== "systems"} tabIndex={0}
          className="space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
          <InspectorContent active={tab === "systems"}>
            <InspectorTiles items={systemItems} value={systemPage} onChange={setSystemPage} label="System settings" />
            <CollapsibleSection key={systemPage} title={systemItems.find((item) => item.id === systemPage)!.label} icon={systemItems.find((item) => item.id === systemPage)!.icon}>
              {systemPage === "ducts" && <DuctSystemsSection />}
              {systemPage === "air-systems" && <AirSystemsSection />}
              {systemPage === "pipes" && <><RefrigerantPipeToolSection /><RefrigerantCopperBomSection /></>}
              {systemPage === "drainage" && <CondensateDrainageSection profile={vrfRuleProfile} />}
              {systemPage === "design" && <HvacDesignSection />}
            </CollapsibleSection>
          </InspectorContent>
        </div>

        <div id={`${idPrefix}-drawing-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-drawing-tab`} hidden={tab !== "drawing"} tabIndex={0}
          className="space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
          <InspectorContent active={tab === "drawing"}>
            <InspectorTiles items={drawingItems} value={drawingPage} onChange={setDrawingPage} label="Drawing settings" />
            <CollapsibleSection key={drawingPage} title={drawingItems.find((item) => item.id === drawingPage)!.label} icon={drawingItems.find((item) => item.id === drawingPage)!.icon}>
              {drawingPage === "rooms" && <RoomListSection />}
              {drawingPage === "walls" && <WallToolSection />}
              {drawingPage === "elevations" && (walls.length ? <ElevationSection /> : <p className="py-3 text-xs text-slate-500">Add walls to configure elevations.</p>)}
              {drawingPage === "dimensions" && <DimensionSection />}
            </CollapsibleSection>
          </InspectorContent>
        </div>
      </div>

      <UnitSelector propertyUnit={propertyUnit} onPropertyUnitChange={setPropertyUnit} />
    </div>
  );
}
