import * as fabric from 'fabric';

import type { Point2D } from '../../types';

type GripKind = 'move' | 'rotate' | 'scale' | 'corner' | 'edge' | 'face';

const resizeCursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

export function resizeCursorForAngle(angleDeg: number): string {
  const axis = (Math.round(angleDeg / 45) % 4 + 4) % 4;
  return resizeCursors[axis]!;
}

const ink = '#1D4ED8';
const glyphs = {
  move: 'M 0 -6 L 0 6 M -6 0 L 6 0 M -2.2 -3.8 L 0 -6 L 2.2 -3.8 M -2.2 3.8 L 0 6 L 2.2 3.8 M -3.8 -2.2 L -6 0 L -3.8 2.2 M 3.8 -2.2 L 6 0 L 3.8 2.2',
  rotate: 'M 4.8 -1.5 A 5 5 0 1 0 4 3 M 4.8 -5.3 L 4.8 -1.5 L 1 -1.5',
  scale: 'M -4.5 -4.5 L 4.5 4.5 M -4.5 -0.5 L -4.5 -4.5 L -0.5 -4.5 M 4.5 0.5 L 4.5 4.5 L 0.5 4.5',
  face: 'M -3 1.4 L 0 -1.6 L 3 1.4',
};

/** Passive artwork. Each renderer owns picking and the operation behind the grip. */
export function createEditGrip(
  kind: GripKind,
  center: Point2D,
  scenePerPixel: number,
  angleDeg = 0,
): fabric.Group {
  const shape = {
    originX: 'center', originY: 'center',
    fill: '#FFFFFF', stroke: ink, strokeWidth: 1.5,
    selectable: false, evented: false,
  } as const;
  const parts: fabric.FabricObject[] = [];
  if (kind === 'edge' || kind === 'corner') {
    const edge = kind === 'edge';
    parts.push(new fabric.Rect({
      ...shape, width: edge ? 15 : 8, height: edge ? 5 : 8,
      rx: edge ? 2.5 : 1.5, ry: edge ? 2.5 : 1.5,
    }));
  } else {
    parts.push(new fabric.Circle({ ...shape, radius: kind === 'face' ? 7 : 10.5 }));
    parts.push(new fabric.Path(glyphs[kind], {
      ...shape, left: 0, top: 0, fill: '', strokeWidth: 1.6,
      strokeLineCap: 'round', strokeLineJoin: 'round',
    }));
  }
  return new fabric.Group(parts, {
    left: center.x, top: center.y, originX: 'center', originY: 'center',
    angle: angleDeg, scaleX: scenePerPixel, scaleY: scenePerPixel,
    selectable: false, evented: false, subTargetCheck: false, objectCaching: false,
  });
}
