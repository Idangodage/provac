/**
 * What the building parts read from the HVAC: the side of a ducted unit its
 * control box is on, for its access panel. Makers put the control box with the
 * piping and drain connections, so it is the side the drain outlet leaves from.
 * Pure.
 */
import { getIndoorUnitDrainPort } from '../components/canvas/hvac/condensate/condensatePorts';
import type { HvacElement, Point2D } from '../types';

import type { ControlSide } from './ceilingLayout';

/** The unit's control-box side in its own frame (+x, −x, +y or −y), from its drain outlet. */
export const drainControlSide: ControlSide = (element: HvacElement): Point2D | null => {
  const port = getIndoorUnitDrainPort(element);
  if (!port) return null;
  const center = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
  const a = (-(element.rotation ?? 0) * Math.PI) / 180;
  const dx = port.point.x - center.x;
  const dy = port.point.y - center.y;
  const local = { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
  const nx = local.x / Math.max(1, element.width / 2);
  const ny = local.y / Math.max(1, element.depth / 2);
  if (Math.abs(nx) < 1e-6 && Math.abs(ny) < 1e-6) return null;
  return Math.abs(nx) >= Math.abs(ny) ? { x: Math.sign(nx), y: 0 } : { x: 0, y: Math.sign(ny) };
};
