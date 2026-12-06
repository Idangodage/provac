import type { Point2D } from '../../../types';

/**
 * Places the controls in wall-local tangent/normal coordinates. The same
 * function serves the Fabric scene (millimetres) and screen-space overlays.
 */
export function getWallGripLayout(
  start: Point2D,
  end: Point2D,
  thickness: number,
  centerlineOffset: number,
  unitsPerPixel = 1,
) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const tangent = length > 0 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 };
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  const point = (along: number, across: number): Point2D => ({
    x: mid.x + tangent.x * along - tangent.y * across,
    y: mid.y + tangent.y * along + tangent.x * across,
  });

  // Fabric picks the bounds of each 24px hit circle. Keep centres at least
  // a hit square's diagonal apart, including when a wall is only a few pixels long.
  const clearance = 34 * unitsPerPixel;
  const normalClearance = (alongGap: number) =>
    Math.sqrt(Math.max(0, clearance * clearance - alongGap * alongGap));
  const endpointAlong = Math.max(length / 2, clearance / 2);
  const anchorAlong = Math.min(length / 4, 80 * unitsPerPixel);
  const handleAlong = Math.max(anchorAlong, clearance);
  const faceGap = Math.max(clearance / 2, normalClearance(endpointAlong - handleAlong));
  const innerFace = centerlineOffset + thickness / 2;
  const outerFace = centerlineOffset - thickness / 2;

  return {
    tangentAngle: Math.atan2(tangent.y, tangent.x) * 180 / Math.PI,
    mid,
    start: point(-endpointAlong, 0),
    end: point(endpointAlong, 0),
    center: point(0, -normalClearance(endpointAlong)),
    interiorAnchor: point(-anchorAlong, innerFace),
    interior: point(-handleAlong, Math.max(innerFace + 8 * unitsPerPixel, faceGap)),
    exteriorAnchor: point(-anchorAlong, outerFace),
    exterior: point(-handleAlong, Math.min(outerFace - 8 * unitsPerPixel, -faceGap)),
    rotationAnchor: point(anchorAlong, outerFace),
    rotation: point(handleAlong, Math.min(outerFace - 32 * unitsPerPixel, -faceGap)),
  };
}
