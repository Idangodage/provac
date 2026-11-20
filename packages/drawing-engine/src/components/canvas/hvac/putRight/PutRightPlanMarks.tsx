'use client';

/**
 * What Put it right changed, on the plan, while its preview is open: where a turned or moved element stood (its old
 * outline, dashed and faint, and the way it went), a ring on each terminal it added, and a short tag on what it
 * changed ("turned 180°", "new", "pump fitted"). Drawn in the drawing's own frame, inside the plan's label layer.
 */
import type { HvacElement, Point2D } from '../../../../types';
import { Tag } from '../condensate/condensatePlanGlyphs';
import { isDuctTerminalElement } from '../duct/ductTerminals';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import type { PutRightChange, PutRightPlace } from './putRightFixes';
import { usePutRightStore } from './putRightStore';

const COLOR = '#0d9488';

function corners(place: Pick<PutRightPlace, 'x' | 'y' | 'width' | 'depth' | 'rotation'>): Point2D[] {
  const centre = { x: place.x + place.width / 2, y: place.y + place.depth / 2 };
  const radians = (place.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = (sx! * place.width) / 2;
    const y = (sy! * place.depth) / 2;
    return { x: centre.x + x * cos - y * sin, y: centre.y + x * sin + y * cos };
  });
}

const centreOf = (place: Pick<PutRightPlace, 'x' | 'y' | 'width' | 'depth'>) => ({ x: place.x + place.width / 2, y: place.y + place.depth / 2 });
const placeOf = (element: HvacElement): PutRightPlace => ({
  id: element.id, x: element.position.x, y: element.position.y, width: element.width, depth: element.depth, rotation: element.rotation ?? 0,
});

/** The tag a change puts on an element (null: none, as on each of many seated terminals: the units say it). */
function tagText(change: PutRightChange, element: HvacElement): string | null {
  if (change.kind === 'add-terminals') return change.addedIds?.includes(element.id) ? 'new' : change.before?.some((place) => place.id === element.id) ? 'moved' : null;
  if (change.kind === 'seat' && isDuctTerminalElement(element)) return null;
  return change.tag ?? null;
}

export function PutRightPlanMarks({ unified, hvacElements, hpx }: {
  unified: UnifiedAutoRouteResult | null; hvacElements: readonly HvacElement[]; hpx: (n: number) => number;
}) {
  const outcome = usePutRightStore((state) => state.outcome);
  if (!outcome || !unified || outcome.result !== unified || !outcome.changes.length) return null;
  const byId = new Map(hvacElements.map((element) => [element.id, element]));
  const tagged = new Set<string>();
  return (
    <g data-testid="put-right-plan-marks" style={{ pointerEvents: 'none' }}>
      {outcome.changes.map((change) => (
        <g key={change.key} data-kind={change.kind}>
          {(change.before ?? []).map((place) => {
            const now = byId.get(place.id);
            const from = centreOf(place);
            const to = now ? centreOf(placeOf(now)) : from;
            const moved = Math.hypot(to.x - from.x, to.y - from.y) > 1;
            return (
              <g key={place.id}>
                <polygon points={corners(place).map((corner) => `${corner.x},${corner.y}`).join(' ')} fill="none" stroke={COLOR} strokeOpacity={0.55}
                  strokeWidth={hpx(1.4)} strokeDasharray={`${hpx(5)} ${hpx(4)}`} />
                {moved ? <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={COLOR} strokeWidth={hpx(1.6)} strokeDasharray={`${hpx(3)} ${hpx(3)}`}
                  markerEnd="url(#put-right-arrow)" /> : null}
              </g>
            );
          })}
          {(change.addedIds ?? []).map((id) => {
            const element = byId.get(id);
            if (!element) return null;
            const centre = centreOf(placeOf(element));
            return <circle key={id} cx={centre.x} cy={centre.y} r={Math.max(element.width, element.depth) / 2 + hpx(6)} fill="none" stroke={COLOR} strokeWidth={hpx(1.6)} />;
          })}
          {change.elementIds.map((id) => {
            const element = byId.get(id);
            const text = element ? tagText(change, element) : null;
            if (!element || !text || tagged.has(`${id}:${text}`)) return null;
            tagged.add(`${id}:${text}`);
            const centre = centreOf(placeOf(element));
            return <Tag key={`${id}:${text}`} x={centre.x} y={centre.y - element.depth / 2 - hpx(14)} text={text} hpx={hpx} tone="ok" />;
          })}
        </g>
      ))}
      <defs>
        <marker id="put-right-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill={COLOR} />
        </marker>
      </defs>
    </g>
  );
}
