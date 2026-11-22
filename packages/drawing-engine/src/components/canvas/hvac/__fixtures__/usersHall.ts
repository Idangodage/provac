/**
 * The user's hall of 22 November 2026, read back from their screenshot (positions within about 25 mm): 30 diffusers
 * across the southern two thirds of a 43.4 × 29.5 m hall under a rooftop unit on the roof slab (its top at 3500 mm, as
 * accepted from Auto route's fix). The unit is inferred from the sizes it was given (50TJM-18, 9,006 m³/h). Auto route
 * reproduced their route here (the main at x 17,243 against about 17,300 in the picture, the same sizes), so this is
 * the drawing on which an honest result and a better route are judged.
 *
 * Everything the screenshot could not give (the walls, the slab, the unit's stand, the duct settings) is their room of
 * 19 November's (users-rooftop-room.json), moved to this hall's walls.
 */
import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import { useSmartDrawingStore } from '../../../../store';
import type { HvacElement } from '../../../../types';
import { resolveDuctSettings } from '../duct/ductSettings';

import roomOf19November from './users-rooftop-room.json';

const SLAB_TOP_MM = 3500;
/** The unit's stand on the roof: plinths, frame and springs, as their unit of 19 November stands. */
const STAND_MM = 4269 - 3050;
const UNIT = { definitionId: 'packaged-50tjm-18', id: 'hall-unit', minX: 20288, minY: 10091 };
/** Each diffuser's centre. */
const DIFFUSERS: ReadonlyArray<readonly [number, number]> = [
  [35966, 17486], [29789, 18216], [22568, 19416], [39954, 19807], [19102, 20120], [6694, 20198], [12377, 20459],
  [32812, 20668], [3123, 21189], [27260, 22285], [43160, 22885], [13497, 23745], [35315, 24085], [21474, 24345],
  [2863, 24867], [16704, 25519], [28850, 25545], [40085, 25676], [7815, 25936], [31900, 26510], [24497, 27371],
  [38573, 28310], [4453, 28492], [13133, 28519], [19884, 28649], [9144, 29431], [26478, 29431], [30962, 29431],
  [34924, 29431], [43108, 29431],
];
/** The unit's properties that say how it stands and which system it is (the fixture's own). */
const KEPT_UNIT_PROPERTIES = ['packagedStand', 'packagedSupport', 'packagedIsolation', 'packagedIsolationDeflectionMm', 'packagedRoofPartId', 'packagedConfiguration', 'airSystemTag'];

// The room of 19 November (walls on x 1250..48900, y 1050..28200) moved side by side to this hall's walls.
const HALL = { minX: 699, maxX: 44047, minY: 30657 - 29500, maxY: 30657 };
const movedX = (x: number) => (x < 25000 ? x - 1250 + HALL.minX : x - 48900 + HALL.maxX);
const movedY = (y: number) => (y < 14600 ? y - 1050 + HALL.minY : y - 28200 + HALL.maxY);

function moved(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(moved);
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const isPoint = typeof record.x === 'number' && typeof record.y === 'number';
  return Object.fromEntries(Object.entries(record).map(([key, entry]) => [key,
    isPoint && key === 'x' ? movedX(entry as number)
      : isPoint && key === 'y' ? movedY(entry as number)
        : key === 'offset' || key === 'position2D' ? entry : moved(entry)]));
}

interface RoomFixture {
  hvacElements: HvacElement[];
  walls: Array<{ properties3D: Record<string, unknown> }>;
  rooms: unknown[];
  buildingParts: Array<{ kind: string; topMm?: number; thicknessMm?: number }>;
  ductSettings: Parameters<typeof resolveDuctSettings>[0];
}

/** The hall as a drawing's state. */
export function usersHall(): Record<string, unknown> {
  const base = JSON.parse(JSON.stringify(roomOf19November)) as RoomFixture;
  const slab = base.buildingParts.find((part) => part.kind === 'slab')!;
  slab.topMm = SLAB_TOP_MM;
  const placed = base.hvacElements.find((element) => element.type === 'packaged-ac')!;
  const pattern = base.hvacElements.find((element) => element.type === 'diffuser')!;
  const model = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === UNIT.definitionId)!;
  const unit = {
    ...placed, id: UNIT.id, type: model.type, category: model.equipmentCategory, subtype: model.subtype, modelLabel: model.modelLabel,
    label: model.name, position: { x: UNIT.minX, y: UNIT.minY }, width: model.widthMm, depth: model.depthMm, height: model.heightMm,
    elevation: SLAB_TOP_MM + STAND_MM, rotation: 0,
    properties: {
      definitionId: model.id, ...(model.defaultProperties ?? {}),
      ...Object.fromEntries(KEPT_UNIT_PROPERTIES.map((key) => [key, placed.properties[key]])),
      packagedBaseTopMm: SLAB_TOP_MM,
    },
  } as HvacElement;
  const diffusers = DIFFUSERS.map(([x, y], index): HvacElement => ({
    ...pattern, id: `SAD-${index + 1}`, label: `SAD-${index + 1}`, position: { x: x - pattern.width / 2, y: y - pattern.depth / 2 }, elevation: 2600,
    properties: { ...pattern.properties, airSystem: { unitId: UNIT.id } },
  }));
  const walls = (moved(base.walls) as RoomFixture['walls']).map((wall) => ({
    ...wall, properties3D: { ...wall.properties3D, height: SLAB_TOP_MM - (slab.thicknessMm ?? 0) },
  }));
  return { ...base, walls, rooms: moved(base.rooms), hvacElements: [unit, ...diffusers], ductSettings: resolveDuctSettings(base.ductSettings), selectedIds: [] };
}

/** The hall drawn in an empty store. */
export function drawUsersHall(): void {
  useSmartDrawingStore.setState(useSmartDrawingStore.getInitialState(), true);
  useSmartDrawingStore.setState(usersHall() as never);
  useSmartDrawingStore.getState().saveToHistory('Draw the hall');
}
