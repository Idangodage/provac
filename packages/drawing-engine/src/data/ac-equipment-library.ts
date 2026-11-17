/**
 * AC equipment library definitions for room-aware placement.
 *
 * The placeable UNITS are the real MEPcontent MACO VRF models, converted from
 * the manufacturer IFC4 files to GLB (millimetres, Z-up) via IfcOpenShell.
 * widthMm/depthMm/heightMm are the TRUE axis-aligned extents measured off each
 * GLB, so the 2D-plan footprint and the 3D model occupy the identical envelope;
 * `defaultProperties.modelUrl` is loaded by the 3D layer (GLTFLoader) and served
 * from apps/web/public. The two DIS-22-1G branch kits are retained because the
 * refrigerant pipe tool references them (branchKitProposal / refrigerantBranchKitModel).
 */

import {
  terminalLabel,
  typicalTerminalSpec,
  type DuctTerminalKind,
  type TypicalTerminalOptions,
} from "../components/canvas/hvac/duct/ductTerminalCatalog";
import type {
  HvacElementCategory,
  HvacElementType,
  HvacMountType,
} from "../types";

import { availableStaticPa, PACKAGED_UNIT_SPECIFICATIONS } from "./packagedUnitSpecifications";
import { SPLIT_AIR_HANDLERS, SPLIT_CONDENSING_UNITS, SPLIT_SYSTEM_PAIRS } from "./splitSystemSpecifications";
import { UNIT_SPECIFICATIONS } from "./unitSpecifications";

export type AcEquipmentLibraryCategory =
  | "indoor-units"
  | "outdoor-units"
  | "packaged-units"
  | "split-systems"
  | "controls"
  | "accessories"
  | "drainage"
  | "air-terminals"
  | "return-air-terminals";

/** `packaged`: on a flat roof where one covers the point (a down-flow unit on its curb), else on the ground outside. */
/** Where a definition is placed: in a room, on a wall, outdoors, as a packaged unit stands, or on a flat roof's top. */
export type AcEquipmentPlacementMode = "room" | "wall" | "outdoor" | "packaged" | "roof";

export interface AcEquipmentDefinition {
  id: string;
  name: string;
  category: AcEquipmentLibraryCategory;
  equipmentCategory: HvacElementCategory;
  type: HvacElementType;
  subtype: string;
  modelLabel: string;
  placementMode: AcEquipmentPlacementMode;
  mountType: HvacMountType;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  elevationMm: number;
  defaultRotationDeg?: number;
  supplyZoneRatio?: number;
  description: string;
  tags: string[];
  defaultProperties?: Record<string, unknown>;
}

const DEFAULT_CEILING_ELEVATION_MM = 2400;
const DEFAULT_REFRIGERANT_ACCESSORY_ELEVATION_MM = 2600;

function equipment(definition: AcEquipmentDefinition): AcEquipmentDefinition {
  return definition;
}

export const AC_EQUIPMENT_CATEGORY_LABELS: Record<
  AcEquipmentLibraryCategory,
  string
> = {
  "indoor-units": "Indoor Units",
  "outdoor-units": "Outdoor Units",
  "packaged-units": "Packaged & Rooftop Units",
  "split-systems": "Split Systems (Air-Cooled)",
  controls: "Controls",
  accessories: "Accessories",
  drainage: "Condensate Drainage",
  "air-terminals": "Supply Air Terminals",
  "return-air-terminals": "Return Air Terminals",
};

/**
 * A ceiling air terminal at a typical catalog size (practice-flagged; SMACNA
 * gives none): face flush with the ceiling plane, its plenum box and side
 * spigot above it (duct/ductTerminalCatalog.ts). The service decides the
 * element type and the toolbox section: supply terminals are `diffuser`
 * elements, return terminals `return-grille` elements, whatever their face.
 */
function airTerminal(
  id: string,
  name: string,
  kind: DuctTerminalKind,
  neckDiameterMm: number,
  options: TypicalTerminalOptions = {},
): AcEquipmentDefinition {
  const spec = typicalTerminalSpec(kind, neckDiameterMm, options);
  const isReturn = spec.service === "return";
  const label = terminalLabel(spec);
  const filterNote = spec.filter
    ? ` A ${spec.filter} filter panel sits behind the hinged face, changed from the room; its drop is added to the return path.`
    : "";
  return {
    id,
    name,
    category: isReturn ? "return-air-terminals" : "air-terminals",
    equipmentCategory: "air-terminal",
    type: isReturn ? "return-grille" : "diffuser",
    subtype: kind,
    modelLabel: `${label} Ø${neckDiameterMm}`,
    placementMode: "room",
    mountType: "ceiling",
    widthMm: spec.faceWidthMm,
    depthMm: spec.faceDepthMm,
    heightMm: spec.faceHeightMm + spec.plenumHeightMm,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description: `${label} (${isReturn ? "return air, back to its unit's return collar" : "supply air, from its unit's supply collar"}) with a plenum box and a Ø${neckDiameterMm} side spigot for a flexible runout (SMACNA Fig. 2-15).${filterNote} Typical catalog size, flagged practice until the supplier's data replaces it.`,
    tags: ["air-terminal", isReturn ? "return" : "supply", kind, "ceiling", "duct", ...(spec.filter ? ["filter"] : [])],
    defaultProperties: { terminal: spec, source: "terminal-catalog-typical" },
  };
}

/**
 * A packaged or rooftop unit from its specification (data/packagedUnitSpecifications.ts): drawn to its casing, placed
 * on a roof or the ground, and read by duct design as a ducted unit is: its design airflow at every fan speed (it runs
 * at one) and the most external static its fan has there (the standard drive's, else the published range's).
 */
function packagedUnit(modelCode: string): AcEquipmentDefinition {
  const spec = PACKAGED_UNIT_SPECIFICATIONS[modelCode]!;
  const flowM3min = Math.round(spec.airflow.nominalLs * 0.06 * 10) / 10;
  const staticPa = availableStaticPa(spec, spec.airflow.nominalLs)?.maxPa ?? spec.esp.rangePa?.[1] ?? null;
  const kind = spec.configuration === "downflow" ? "rooftop, down-flow on a curb" : "packaged, side by side";
  return {
    id: `packaged-${modelCode.toLowerCase()}`,
    name: `${spec.manufacturer} ${modelCode} — ${spec.nominalTons} TR ${kind}`,
    category: "packaged-units",
    equipmentCategory: "packaged-unit",
    type: "packaged-ac",
    subtype: "packaged-procedural",
    modelLabel: `${spec.manufacturer} ${modelCode}`,
    placementMode: "packaged",
    mountType: "floor",
    widthMm: spec.casingMm.width,
    depthMm: spec.casingMm.depth,
    heightMm: spec.casingMm.height,
    elevationMm: 0,
    supplyZoneRatio: 0.5,
    description: `${spec.range}: ${spec.coolingKw} kW (${spec.nominalTons} TR), ${Math.round(spec.airflow.nominalLs)} L/s, ${spec.refrigerant}, ${spec.power}. Self-contained: ducted supply and return, a trapped drain, no refrigerant pipes.`,
    tags: ["packaged", spec.configuration === "downflow" ? "rooftop" : "horizontal", spec.manufacturer.toLowerCase(), modelCode.toLowerCase(), "high-capacity"],
    defaultProperties: {
      source: "packaged-spec",
      modelCode,
      manufacturer: spec.manufacturer,
      model: modelCode,
      capacityKw: spec.coolingKw,
      mountingType: "packaged",
      packagedConfiguration: spec.configuration,
      airflowM3min: { "p-hi": flowM3min, hi: flowM3min, me: flowM3min, lo: flowM3min },
      ...(staticPa !== null ? { maxEspPa: Math.round(staticPa) } : {}),
      airDataSource: spec.sources[0]!.id,
    },
  };
}

/** An air handler standing on a plant-room floor: its 150 mm pad and the neoprene pads on it (packagedSupport.ts). */
const AIR_HANDLER_ON_PAD_MM = 150 + 32;

/**
 * A split system's packaged air handler (data/splitSystemSpecifications.ts): placed in a room, upright on a pad and
 * isolators by default (turned on its side and hung on its card); read by duct design as a ducted unit is, its airflow
 * at every fan speed (it runs at one) and the most external static its factory drives give there.
 */
function splitAirHandler(modelCode: string): AcEquipmentDefinition {
  const spec = SPLIT_AIR_HANDLERS[modelCode]!;
  const pair = SPLIT_SYSTEM_PAIRS.find((candidate) => candidate.indoor === modelCode)!;
  const flowM3min = Math.round(spec.airflow.nominalLs * 0.06 * 10) / 10;
  return {
    id: `split-ahu-${modelCode.toLowerCase()}`,
    name: `${spec.manufacturer} ${modelCode} — ${spec.nominalTons} TR air handler`,
    category: "split-systems",
    equipmentCategory: "split-system",
    type: "air-handler",
    subtype: "split-procedural",
    modelLabel: `${spec.manufacturer} ${modelCode}`,
    placementMode: "room",
    mountType: "floor",
    widthMm: spec.casingMm.width,
    depthMm: spec.casingMm.depth,
    heightMm: spec.casingMm.height,
    elevationMm: AIR_HANDLER_ON_PAD_MM,
    supplyZoneRatio: 0.5,
    description: `${spec.range}: ${spec.nominalTons} TR, ${spec.airflow.nominalLs} L/s, up to ${spec.maxEspPa.value} Pa, ${spec.circuits === 2 ? "two circuits (face-split coil)" : "one circuit"}. Paired with the ${pair.outdoor} condensing unit (${pair.label}); upright on a pad, or on its side hung.`,
    tags: ["split", "air-handler", "ducted", "indoor", spec.manufacturer.toLowerCase(), modelCode.toLowerCase(), "high-capacity"],
    defaultProperties: {
      source: "split-spec",
      modelCode,
      manufacturer: spec.manufacturer,
      model: modelCode,
      capacityKw: pair.coolingKw,
      mountingType: "split-air-handler",
      splitArrangement: "vertical",
      splitPairId: pair.id,
      airflowM3min: { "p-hi": flowM3min, hi: flowM3min, me: flowM3min, lo: flowM3min },
      maxEspPa: spec.maxEspPa.value,
      airDataSource: spec.sources[0]!.id,
      packagedSupport: "pad",
      packagedIsolation: "neoprene-pad",
    },
  };
}

/** A split system's air-cooled condensing unit: placed as a packaged unit is (on a flat roof or the ground, on its support). */
function splitCondensingUnit(modelCode: string): AcEquipmentDefinition {
  const spec = SPLIT_CONDENSING_UNITS[modelCode]!;
  const pair = SPLIT_SYSTEM_PAIRS.find((candidate) => candidate.outdoor === modelCode)!;
  return {
    id: `split-cu-${modelCode.toLowerCase()}`,
    name: `${spec.manufacturer} ${modelCode} — ${spec.nominalTons} TR condensing unit`,
    category: "split-systems",
    equipmentCategory: "split-system",
    type: "condensing-unit",
    subtype: "split-procedural",
    modelLabel: `${spec.manufacturer} ${modelCode}`,
    placementMode: "packaged",
    mountType: "floor",
    widthMm: spec.casingMm.width,
    depthMm: spec.casingMm.depth,
    heightMm: spec.casingMm.height,
    elevationMm: 0,
    supplyZoneRatio: 0.5,
    description: `${spec.range}: ${spec.nominalTons} TR, ${spec.circuits === 2 ? "two circuits (two line sets)" : "one circuit"}, ${spec.weightKg.value} kg. Paired with the ${pair.indoor} air handler; on a flat roof or the ground, on its support.`,
    tags: ["split", "condensing-unit", "outdoor", spec.manufacturer.toLowerCase(), modelCode.toLowerCase(), "high-capacity"],
    defaultProperties: {
      source: "split-spec",
      modelCode,
      manufacturer: spec.manufacturer,
      model: modelCode,
      capacityKw: pair.coolingKw,
      mountingType: "split-condensing-unit",
      splitPairId: pair.id,
    },
  };
}

/**
 * A ducted unit's properties from its specification (data/unitSpecifications.ts):
 * the air data duct design reads (airflow per fan speed, the fan's maximum
 * ESP), the capacity and refrigerant connections. No drain pump flag: every
 * ducted unit has a built-in pump unless its own setting says otherwise.
 */
function ductedUnitProperties(modelCode: string, extra: Record<string, unknown>): Record<string, unknown> {
  const spec = UNIT_SPECIFICATIONS[modelCode]!;
  return {
    modelCode,
    manufacturer: spec.manufacturer,
    model: modelCode,
    capacityKw: spec.coolingKw,
    ...(spec.heatingKw ? { heatingCapacityKw: spec.heatingKw } : {}),
    mountingType: "ducted",
    ...(spec.airflowM3min ? { airflowM3min: { ...spec.airflowM3min } } : {}),
    ...(spec.esp ? { maxEspPa: spec.esp.maxPa } : {}),
    airDataSource: spec.sources[0]!.id,
    refrigerantType: spec.refrigerant,
    refrigerantGasPipeDiameterMm: spec.gasMm,
    refrigerantLiquidPipeDiameterMm: spec.liquidMm,
    ...extra,
  };
}

/** FDU224/280KXZE1: the control box on the connection end (MHI drawing PJG000Z287: 85 mm out, near the return face). */
const FDU_CONTROL_BOX_MM = { protrusionMm: 85, lengthMm: 265, heightMm: 200, centreYMm: -239 };

export const DEFAULT_AC_EQUIPMENT_LIBRARY: AcEquipmentDefinition[] = [
  // --- Indoor units (real GLB) ---
  equipment({
    id: "vrf-fdt28kxze1",
    name: "MHI 4-Way Cassette — FDT28KXZE1 (3D)",
    category: "indoor-units",
    equipmentCategory: "indoor-unit",
    type: "ceiling-cassette-ac",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDT28KXZE1",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 1043,
    depthMm: 950,
    heightMm: 272,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDT28KXZE1 4-way ceiling cassette (950×950 panel; footprint spans the pipe/drain connections) — real 3D geometry from the MEPcontent MACO VRF IFC.",
    tags: ["cassette", "ceiling", "indoor", "vrf", "mhi", "maco", "glb", "fdt28kxze1"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdt28kxze1.glb",
      modelCode: "FDT28KXZE1",
      manufacturer: "Mitsubishi Heavy Industries",
      model: "FDT28KXZE1",
      capacityKw: 2.8,
      mountingType: "ceiling-cassette",
    },
  }),
  equipment({
    id: "vrf-fdum22kxe6f-w",
    name: "MHI Ducted Indoor — FDUM22KXE6F-W (3D)",
    category: "indoor-units",
    equipmentCategory: "indoor-unit",
    type: "ducted-ac",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDUM22KXE6F-W",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 1084,
    depthMm: 697,
    heightMm: 300,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDUM22KXE6F-W concealed ducted indoor unit — real 3D geometry from the MEPcontent MACO VRF IFC.",
    tags: ["ducted", "ceiling", "indoor", "vrf", "mhi", "maco", "glb", "fdum22kxe6f-w"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdum22kxe6f-w.glb",
      modelCode: "FDUM22KXE6F-W",
      manufacturer: "Mitsubishi Heavy Industries",
      model: "FDUM22KXE6F-W",
      capacityKw: 2.2,
      mountingType: "ducted",
      // Manufacturer data (cooling), for duct sizing: see duct/ductSizing.ts.
      airflowM3min: { "p-hi": 13, hi: 10, me: 9, lo: 8 },
      maxEspPa: 100,
      airDataSource: "mhi-fdum22-data",
    },
  }),
  // --- High-capacity ducted indoor units ---
  equipment({
    id: "vrf-fdum140kxe6f",
    name: "MHI Ducted Indoor — FDUM140KXE6F (3D)",
    category: "indoor-units",
    equipmentCategory: "indoor-unit",
    type: "ducted-ac",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDUM140KXE6F",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 1684,
    depthMm: 802,
    heightMm: 300,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDUM140KXE6F concealed ducted indoor unit, 14.0 kW (low/middle static pressure, up to 100 Pa; 1920 m³/h at Hi) — real 3D geometry from the MEPcontent MACO VRF IFC. Duct collars 1200 × 170 supply, 1280 × 235 return.",
    tags: ["ducted", "ceiling", "indoor", "vrf", "mhi", "maco", "glb", "fdum140kxe6f", "high-capacity"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdum140kxe6f.glb",
      ...ductedUnitProperties("FDUM140KXE6F", { drainPipeDiameter1Mm: 32 }),
    },
  }),
  equipment({
    id: "vrf-fdum160kxe6f",
    name: "MHI Ducted Indoor — FDUM160KXE6F (3D)",
    category: "indoor-units",
    equipmentCategory: "indoor-unit",
    type: "ducted-ac",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDUM160KXE6F",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 1684,
    depthMm: 802,
    heightMm: 300,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDUM160KXE6F concealed ducted indoor unit, 16.0 kW (low/middle static pressure, up to 100 Pa; 2100 m³/h at Hi) — the FDUM140KXE6F's cabinet (same 3D geometry, MHI spec sheet). Duct collars 1200 × 170 supply, 1280 × 235 return.",
    tags: ["ducted", "ceiling", "indoor", "vrf", "mhi", "maco", "glb", "fdum160kxe6f", "high-capacity"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdum140kxe6f.glb",
      ...ductedUnitProperties("FDUM160KXE6F", { drainPipeDiameter1Mm: 32 }),
    },
  }),
  equipment({
    id: "vrf-fdu224kxze1",
    name: "MHI Ducted High Static — FDU224KXZE1",
    category: "indoor-units",
    equipmentCategory: "indoor-unit",
    type: "ducted-ac",
    subtype: "mhi-drawing-procedural",
    modelLabel: "MHI FDU224KXZE1",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 1600,
    depthMm: 893,
    heightMm: 379,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDU224KXZE1 high static pressure ducted indoor unit, 22.4 kW (ESP 10–200 Pa; 4320 m³/h at Hi). Body drawn to the MHI dimension drawing PJG000Z287 (no maker 3D file yet); duct collars 1450 × 250 supply and return.",
    tags: ["ducted", "ceiling", "indoor", "vrf", "mhi", "high-static", "fdu224kxze1", "high-capacity"],
    defaultProperties: {
      source: "mhi-drawing",
      drawingReference: "MHI '14•KX-T-222 §2.1, PJG000Z287",
      ...ductedUnitProperties("FDU224KXZE1", { drainPipeDiameter1Mm: 32, controlBoxMm: FDU_CONTROL_BOX_MM }),
    },
  }),
  equipment({
    id: "vrf-fdu280kxze1",
    name: "MHI Ducted High Static — FDU280KXZE1",
    category: "indoor-units",
    equipmentCategory: "indoor-unit",
    type: "ducted-ac",
    subtype: "mhi-drawing-procedural",
    modelLabel: "MHI FDU280KXZE1",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 1600,
    depthMm: 893,
    heightMm: 379,
    elevationMm: DEFAULT_CEILING_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDU280KXZE1 high static pressure ducted indoor unit, 28.0 kW (ESP 10–200 Pa; 4320 m³/h at Hi) — pairs with the FDC280KXZE1 outdoor unit. Body drawn to the MHI dimension drawing PJG000Z287 (no maker 3D file yet); duct collars 1450 × 250 supply and return.",
    tags: ["ducted", "ceiling", "indoor", "vrf", "mhi", "high-static", "fdu280kxze1", "high-capacity"],
    defaultProperties: {
      source: "mhi-drawing",
      drawingReference: "MHI '14•KX-T-222 §2.1, PJG000Z287",
      ...ductedUnitProperties("FDU280KXZE1", { drainPipeDiameter1Mm: 32, controlBoxMm: FDU_CONTROL_BOX_MM }),
    },
  }),

  // --- Outdoor condensing units (real GLB) ---
  equipment({
    id: "vrf-fdc280kxze1",
    name: "MHI Outdoor VRF — FDC280KXZE1 (3D)",
    category: "outdoor-units",
    equipmentCategory: "outdoor-unit",
    type: "outdoor-unit",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDC280KXZE1",
    placementMode: "outdoor",
    mountType: "floor",
    widthMm: 1350,
    depthMm: 764,
    heightMm: 1690,
    elevationMm: 0,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDC280KXZE1 outdoor condensing unit — real 3D geometry from the MEPcontent MACO VRF IFC.",
    tags: ["outdoor", "condensing", "vrf", "mhi", "maco", "glb", "fdc280kxze1"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdc280kxze1.glb",
      modelCode: "FDC280KXZE1",
      manufacturer: "Mitsubishi Heavy Industries",
      model: "FDC280KXZE1",
      capacityKw: 28,
      mountingType: "outdoor",
    },
  }),
  equipment({
    id: "vrf-fdc280kxzpe1",
    name: "MHI Outdoor VRF — FDC280KXZPE1 (3D)",
    category: "outdoor-units",
    equipmentCategory: "outdoor-unit",
    type: "outdoor-unit",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDC280KXZPE1",
    placementMode: "outdoor",
    mountType: "floor",
    widthMm: 970,
    depthMm: 450,
    heightMm: 1505,
    elevationMm: 0,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDC280KXZPE1 slim outdoor unit — real 3D geometry from the MEPcontent MACO VRF IFC.",
    tags: ["outdoor", "condensing", "vrf", "mhi", "maco", "glb", "fdc280kxzpe1"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdc280kxzpe1.glb",
      modelCode: "FDC280KXZPE1",
      manufacturer: "Mitsubishi Heavy Industries",
      model: "FDC280KXZPE1",
      capacityKw: 28,
      mountingType: "outdoor",
    },
  }),
  equipment({
    id: "vrf-fdc140kxzes1-w",
    name: "MHI Outdoor VRF — FDC140KXZES1-W (3D)",
    category: "outdoor-units",
    equipmentCategory: "outdoor-unit",
    type: "outdoor-unit",
    subtype: "maco-vrf-glb",
    modelLabel: "MHI FDC140KXZES1-W",
    placementMode: "outdoor",
    mountType: "floor",
    widthMm: 970,
    depthMm: 450,
    heightMm: 845,
    elevationMm: 0,
    supplyZoneRatio: 0.5,
    description:
      "Mitsubishi Heavy Industries FDC140KXZES1-W single-fan outdoor unit — real 3D geometry from the MEPcontent MACO VRF IFC.",
    tags: ["outdoor", "condensing", "vrf", "mhi", "maco", "glb", "fdc140kxzes1-w"],
    defaultProperties: {
      source: "ifc-glb",
      modelUrl: "/models/vrf/maco-vrf-fdc140kxzes1-w.glb",
      modelCode: "FDC140KXZES1-W",
      manufacturer: "Mitsubishi Heavy Industries",
      model: "FDC140KXZES1-W",
      capacityKw: 14,
      mountingType: "outdoor",
    },
  }),

  // --- Refrigerant branch kits (retained: used by the pipe tool) ---
  equipment({
    id: "ac-branch-kit-dis-22-1g",
    name: "Copper Branch Kit (Gas)",
    category: "accessories",
    equipmentCategory: "accessory",
    type: "refrigerant-branch-kit",
    subtype: "dis-22-1g-gas",
    modelLabel: "DIS-22-1G Gas",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 442,
    depthMm: 180,
    heightMm: 90,
    elevationMm: DEFAULT_REFRIGERANT_ACCESSORY_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Gas-side VRF branching kit based on DIS-22-1G dimensional data.",
    tags: ["branch-kit", "gas", "refnet", "refrigerant", "vrf"],
    defaultProperties: {
      branchKitType: "dis-22-1g",
      branchKitLineKind: "gas",
      branchKitWallAllowanceMm: 0.9,
      gasInletDiameterMm: 15.88,
      gasRunOutletDiameterMm: 15.88,
      gasBranchOutletDiameterMm: 15.88,
      liquidInletDiameterMm: 9.52,
      liquidRunOutletDiameterMm: 9.52,
      liquidBranchOutletDiameterMm: 9.52,
    },
  }),
  equipment({
    id: "ac-branch-kit-dis-22-1g-liquid",
    name: "Copper Branch Kit (Liquid)",
    category: "accessories",
    equipmentCategory: "accessory",
    type: "refrigerant-branch-kit",
    subtype: "dis-22-1g-liquid",
    modelLabel: "DIS-22-1G Liquid",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 370,
    depthMm: 180,
    heightMm: 90,
    elevationMm: DEFAULT_REFRIGERANT_ACCESSORY_ELEVATION_MM,
    supplyZoneRatio: 0.5,
    description:
      "Liquid-side VRF branching kit based on DIS-22-1G dimensional data.",
    tags: ["branch-kit", "liquid", "refnet", "refrigerant", "vrf"],
    defaultProperties: {
      branchKitType: "dis-22-1g",
      branchKitLineKind: "liquid",
      branchKitWallAllowanceMm: 0.9,
      gasInletDiameterMm: 15.88,
      gasRunOutletDiameterMm: 15.88,
      gasBranchOutletDiameterMm: 15.88,
      liquidInletDiameterMm: 9.52,
      liquidRunOutletDiameterMm: 9.52,
      liquidBranchOutletDiameterMm: 9.52,
    },
  }),

  // --- Condensate drainage terminations (targets for the condensate generator) ---
  equipment({
    id: "condensate-floor-gully",
    name: "Floor Gully / Floor Drain",
    category: "drainage",
    equipmentCategory: "accessory",
    type: "condensate-gully",
    subtype: "floor-gully",
    modelLabel: "Floor gully + tundish",
    placementMode: "room",
    mountType: "floor",
    widthMm: 200,
    depthMm: 200,
    heightMm: 60,
    elevationMm: 0,
    description:
      "Floor gully the condensate network drops into through a tundish air break (indirect discharge). Place it where the vertical drop will run down a wall or column.",
    tags: ["condensate", "drain", "gully", "floor", "tundish"],
    defaultProperties: {
      terminationKind: "floor-gully",
      inletElevationMm: 50,
      airBreakMm: 25,
      terminalTrap: "tundish",
    },
  }),
  equipment({
    id: "condensate-stack-connection",
    name: "Waste Stack Connection",
    category: "drainage",
    equipmentCategory: "accessory",
    type: "condensate-gully",
    subtype: "stack-connection",
    modelLabel: "Stack branch + HepVO",
    placementMode: "room",
    mountType: "ceiling",
    widthMm: 160,
    depthMm: 160,
    heightMm: 1200,
    elevationMm: 1700,
    description:
      "Branch connection into a soil/waste stack at a set level. Condensate enters from the top through a waterless (HepVO) valve so an intermittent flow never dries a trap.",
    tags: ["condensate", "drain", "stack", "riser", "hepvo"],
    defaultProperties: {
      terminationKind: "stack-connection",
      inletElevationMm: 2300,
      airBreakMm: 25,
      terminalTrap: "hepvo",
    },
  }),
  equipment({
    id: "condensate-external-discharge",
    name: "External Wall Discharge",
    category: "drainage",
    equipmentCategory: "accessory",
    type: "condensate-gully",
    subtype: "external-discharge",
    modelLabel: "Wall sleeve + external terminal",
    placementMode: "wall",
    mountType: "wall",
    widthMm: 150,
    depthMm: 80,
    heightMm: 150,
    elevationMm: 2275,
    description:
      "Condensate discharge through an external wall (sleeved penetration) to an external hopper or gully.",
    tags: ["condensate", "drain", "external", "wall", "penetration"],
    defaultProperties: {
      terminationKind: "external-discharge",
      inletElevationMm: 2350,
      airBreakMm: 25,
      terminalTrap: "none",
    },
  }),
  equipment({
    id: "condensate-roof-drain",
    name: "Roof Drain",
    category: "drainage",
    equipmentCategory: "accessory",
    type: "condensate-gully",
    subtype: "roof-drain",
    modelLabel: "Roof drain + dome strainer",
    placementMode: "roof",
    mountType: "floor",
    widthMm: 300,
    depthMm: 300,
    heightMm: 100,
    elevationMm: 0,
    description:
      "A roof drain on a flat roof (its body flashed into the roofing, a dome strainer over its outlet): rooftop units' drains run on stands to it and end an air break above the strainer (IMC 307.2).",
    tags: ["condensate", "drain", "roof", "rooftop", "strainer"],
    defaultProperties: {
      terminationKind: "roof-drain",
      inletElevationMm: 0,
      airBreakMm: 25,
      terminalTrap: "none",
    },
  }),
  equipment({
    id: "condensate-yard-gully",
    name: "Yard Gully (Outside)",
    category: "drainage",
    equipmentCategory: "accessory",
    type: "condensate-gully",
    subtype: "yard-gully",
    modelLabel: "Trapped yard gully, open grate",
    placementMode: "outdoor",
    mountType: "floor",
    widthMm: 300,
    depthMm: 300,
    heightMm: 60,
    elevationMm: 0,
    description:
      "A trapped gully outside the building with an open grate: a unit on the ground drains to it, ending an air break above the grate.",
    tags: ["condensate", "drain", "gully", "outside", "ground"],
    defaultProperties: {
      terminationKind: "floor-gully",
      inletElevationMm: 50,
      airBreakMm: 25,
      terminalTrap: "none",
    },
  }),

  // --- Supply air terminals (typical sizes, practice-flagged; see duct/ductTerminalCatalog.ts) ---
  airTerminal("terminal-square-595-200", "Square Ceiling Diffuser 595 — Ø200", "square-4way", 200),
  airTerminal("terminal-square-595-250", "Square Ceiling Diffuser 595 — Ø250", "square-4way", 250),
  airTerminal("terminal-square-595-300", "Square Ceiling Diffuser 595 — Ø300", "square-4way", 300),
  // The makers' 24 × 24 range goes to 16 in.: Ø400 passes about 1,360 m³/h at 3 m/s, so a large unit needs fewer.
  airTerminal("terminal-square-595-350", "Square Ceiling Diffuser 595 — Ø350", "square-4way", 350),
  airTerminal("terminal-square-595-400", "Square Ceiling Diffuser 595 — Ø400", "square-4way", 400),
  airTerminal("terminal-round-200", "Round Ceiling Diffuser — Ø200", "round", 200),
  airTerminal("terminal-linear-2slot-1200-150", "Linear Slot Diffuser 2-slot 1200 — Ø150", "linear-slot", 150, { slots: 2, lengthMm: 1200 }),

  // --- Return air terminals (each ducted back to its unit's return collar) ---
  airTerminal("terminal-return-eggcrate-595-250", "Egg-crate Return Grille 595 — Ø250", "return-egg-crate", 250),
  airTerminal("terminal-return-eggcrate-595-300", "Egg-crate Return Grille 595 — Ø300", "return-egg-crate", 300),
  airTerminal("terminal-return-eggcrate-595-350", "Egg-crate Return Grille 595 — Ø350", "return-egg-crate", 350),
  airTerminal("terminal-return-eggcrate-595-400", "Egg-crate Return Grille 595 — Ø400", "return-egg-crate", 400),
  // Two tiles long, its Ø500 spigot on the box's long side: about 2,470 m³/h at 3.5 m/s (a large unit's few returns).
  airTerminal("terminal-return-eggcrate-1195-500", "Egg-crate Return Grille 1200 × 600 — Ø500", "return-egg-crate", 500, { lengthMm: 1200 }),
  airTerminal("terminal-return-louvred-595-250", "Louvred Return Grille 595 — Ø250", "louvred", 250, { service: "return" }),
  airTerminal("terminal-return-perforated-595-250", "Perforated Return Diffuser 595 — Ø250", "perforated", 250, { service: "return" }),
  airTerminal("terminal-return-square-595-250", "Square Return Diffuser 595 — Ø250", "square-4way", 250, { service: "return" }),
  airTerminal("terminal-return-linear-2slot-1200-200", "Linear Slot Return 2-slot 1200 — Ø200", "linear-slot", 200, { service: "return", slots: 2, lengthMm: 1200 }),
  airTerminal("terminal-return-filter-595-250", "Filter Return Grille 595 — Ø250 · G4", "return-egg-crate", 250, { service: "return", filter: "G4" }),

  // --- Air-cooled packaged and rooftop units (data/packagedUnitSpecifications.ts) ---
  ...Object.keys(PACKAGED_UNIT_SPECIFICATIONS).map(packagedUnit),

  // --- Split systems: each pair's air handler and condensing unit (data/splitSystemSpecifications.ts) ---
  ...SPLIT_SYSTEM_PAIRS.flatMap((pair) => [splitAirHandler(pair.indoor), splitCondensingUnit(pair.outdoor)]),
];


export function groupAcEquipmentByCategory(
  definitions: AcEquipmentDefinition[],
): Record<AcEquipmentLibraryCategory, AcEquipmentDefinition[]> {
  return definitions.reduce<
    Record<AcEquipmentLibraryCategory, AcEquipmentDefinition[]>
  >(
    (acc, definition) => {
      acc[definition.category].push(definition);
      return acc;
    },
    {
      "indoor-units": [],
      "outdoor-units": [],
      "packaged-units": [],
      "split-systems": [],
      controls: [],
      accessories: [],
      drainage: [],
      "air-terminals": [],
      "return-air-terminals": [],
    },
  );
}
