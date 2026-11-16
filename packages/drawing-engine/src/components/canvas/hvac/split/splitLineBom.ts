/**
 * What a split system's lines take besides their copper (the copper and its insulation are the refrigerant bill's,
 * refrigerantCopperBom.ts): per circuit, as the maker's installation instructions ask, a filter drier and a sight glass
 * with its moisture indicator in the liquid line at the coil, a liquid-line solenoid valve where the line is longer
 * than the maker's length for one, and an oil trap at the foot of a suction riser 3 m or more (the condensing unit
 * above its air handler). Read from the lines as drawn. PURE.
 */
import type { HvacElement } from '../../../../types';
import type { DuctBomRow } from '../duct/ductBom';
import { normalizePipeRouteNodes3d } from '../pipeRoute3d';
import { copperSizeLabel } from '../refrigerant/refrigerantCopperBom';
import { resolveRefrigerantPipeSpec } from '../refrigerantPipePairModel';

import { isSplitLineElement } from './splitLineMark';
import { splitCondensingUnitSpecFor, splitUnitPipeSockets } from './splitUnitModel';

/** A suction riser this tall or more is trapped at its foot (m, as the planner says it). */
const OIL_TRAP_RISE_M = 3;

interface Mark { tag: string; circuit: 1 | 2; line: 'suction' | 'liquid'; condensingUnitId: string; airHandlerId: string }

const lengthM = (element: HvacElement) => {
  const nodes = normalizePipeRouteNodes3d(element.properties.routeNodes3d);
  return nodes.slice(1).reduce((sum, node, index) => sum + Math.hypot(node.x - nodes[index]!.x, node.y - nodes[index]!.y, node.z - nodes[index]!.z), 0) / 1000;
};

/** The split lines' accessories, counted by kind and size over every circuit in the drawing. */
export function splitLineAccessoryRows(scene: readonly HvacElement[]): DuctBomRow[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  const circuits = new Map<string, { mark: Mark; suction?: HvacElement; liquid?: HvacElement }>();
  for (const line of scene.filter(isSplitLineElement)) {
    const mark = line.properties.splitLine as Mark;
    const key = `${mark.tag}|${mark.circuit}`;
    const entry = circuits.get(key) ?? { mark };
    entry[mark.line] = line;
    circuits.set(key, entry);
  }
  const counts = new Map<string, { row: Omit<DuctBomRow, 'quantity'>; quantity: number }>();
  const add = (description: string, size: string, basis: string) => {
    const key = `${description}|${size}`;
    const entry = counts.get(key) ?? { row: { category: 'Accessories', description, size, unit: 'no.', basis }, quantity: 0 };
    entry.quantity += 1;
    counts.set(key, entry);
  };
  for (const { mark, suction, liquid } of circuits.values()) {
    if (!liquid) continue;
    const liquidSize = copperSizeLabel(resolveRefrigerantPipeSpec(liquid.properties).pipeDiameterMm);
    add('Filter drier in the liquid line, at the coil', liquidSize, 'One per circuit (the maker\'s installation instructions)');
    add('Sight glass with moisture indicator in the liquid line, at the coil', liquidSize, 'One per circuit (the maker\'s installation instructions)');
    const cu = byId.get(mark.condensingUnitId);
    const spec = cu ? splitCondensingUnitSpecFor(cu) : null;
    if (spec?.piping.solenoidOverM != null && lengthM(liquid) > spec.piping.solenoidOverM) {
      add('Liquid-line solenoid valve, at the air handler', liquidSize, `A liquid line over ${spec.piping.solenoidOverM} m (the maker's)`);
    }
    const ahu = byId.get(mark.airHandlerId);
    if (suction && cu && ahu) {
      const height = (unit: HvacElement) => {
        const sockets = splitUnitPipeSockets(unit).filter((socket) => socket.circuit === mark.circuit);
        return sockets.reduce((sum, socket) => sum + socket.point.z, 0) / Math.max(1, sockets.length);
      };
      if ((height(cu) - height(ahu)) / 1000 >= OIL_TRAP_RISE_M) {
        add('Oil trap at the foot of the suction riser (two long-radius elbows)', copperSizeLabel(resolveRefrigerantPipeSpec(suction.properties).pipeDiameterMm), `A suction riser of ${OIL_TRAP_RISE_M} m or more`);
      }
    }
  }
  return [...counts.values()].map(({ row, quantity }) => ({ ...row, quantity }))
    .sort((a, b) => a.description.localeCompare(b.description) || a.size.localeCompare(b.size));
}
