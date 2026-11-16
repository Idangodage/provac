/**
 * An air handler set upright or on its side (the 40RUM's multi-position arrangements): its footprint turned about its
 * centre (on its side its height lies along its width), and its level. Upright it stands on its floor's pad and
 * isolators; on its side it hangs from the structure, its top this far under the soffit (the rods' spring hangers,
 * nuts and plates between). The floor is kept with it, so set upright again it stands where it stood.
 *
 * PURE.
 */
import type { SplitArrangement } from '../../../../data/splitSystemSpecifications';
import type { HvacElement } from '../../../../types';

import { airHandlerArrangement, airHandlerElementSize, airHandlerModel, splitAirHandlerSpecFor } from './splitUnitModel';

/** A hung air handler's top under the soffit: its spring hangers (130 mm) on rods, nuts, washers and plates (mm). */
export const HUNG_TOP_UNDER_SOFFIT_MM = 300;

type Unit = Pick<HvacElement, 'position' | 'width' | 'depth' | 'height' | 'elevation' | 'properties'>;

/** The floor an air handler stands on, or stood on before it was hung (mm). */
export function airHandlerFloorMm(element: Unit): number {
  if (airHandlerArrangement(element) === 'vertical') return element.elevation - (airHandlerModel(element).support?.heightMm ?? 0);
  const recorded = element.properties.packagedBaseTopMm;
  return typeof recorded === 'number' && Number.isFinite(recorded) ? recorded : 0;
}

/**
 * The air handler set the other way: its size, its position (the same centre), its level and its properties. Null
 * when it is already set so. `soffitMm`: the structure above it, that it hangs from.
 */
export function airHandlerArrangementChange(element: Unit, arrangement: SplitArrangement, soffitMm: number): Pick<HvacElement, 'position' | 'width' | 'depth' | 'height' | 'elevation' | 'properties'> | null {
  if (airHandlerArrangement(element) === arrangement) return null;
  const spec = splitAirHandlerSpecFor(element);
  const size = spec ? airHandlerElementSize(spec, arrangement) : { width: element.height, depth: element.depth, height: element.width };
  const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const position = { x: centre.x - size.width / 2, y: centre.y - size.depth / 2 };
  const floorMm = airHandlerFloorMm(element);
  const properties = { ...element.properties, splitArrangement: arrangement, packagedBaseTopMm: floorMm };
  if (arrangement === 'horizontal') {
    // (The structure it hangs from recorded with it: its rods reach it whatever its level after.)
    return { ...size, position, elevation: Math.max(floorMm, soffitMm - size.height - HUNG_TOP_UNDER_SOFFIT_MM), properties: { ...properties, splitHangSoffitMm: soffitMm } };
  }
  const support = airHandlerModel({ ...size, properties }).support;
  return { ...size, position, elevation: floorMm + (support?.heightMm ?? 0), properties };
}
