'use client';

/**
 * What an Auto route left undone, on the plan, while its review is open: an amber ring round each unit not laid and
 * round each terminal its run names as the cause (in the drawing's own frame, inside the plan's label layer). Nothing
 * else: the review's card says why.
 */
import { useMemo } from 'react';

import type { HvacElement } from '../../../../types';
import { footprintOf } from '../duct/ductCollarReroute';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { plainProblems } from './plainReasons';

const AMBER = '#d97706';

export function ProblemPlanMarks({ unified, hvacElements, hpx }: {
  unified: UnifiedAutoRouteResult | null; hvacElements: readonly HvacElement[]; hpx: (n: number) => number;
}) {
  const marked = useMemo(() => {
    if (!unified) return [];
    const ids = new Set(plainProblems(unified, hvacElements).flatMap((problem) => problem.markIds));
    return hvacElements.filter((element) => ids.has(element.id));
  }, [unified, hvacElements]);
  if (!marked.length) return null;
  return (
    <g data-testid="auto-route-problem-marks" style={{ pointerEvents: 'none' }}>
      {marked.map((element) => {
        const corners = footprintOf(element);
        const centre = { x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 };
        const pad = hpx(9);
        const grown = corners.map((corner) => {
          const dx = corner.x - centre.x;
          const dy = corner.y - centre.y;
          const length = Math.hypot(dx, dy) || 1;
          return { x: corner.x + (dx / length) * pad * Math.SQRT2, y: corner.y + (dy / length) * pad * Math.SQRT2 };
        });
        return <polygon key={element.id} points={grown.map((point) => `${point.x},${point.y}`).join(' ')} fill="rgba(245,158,11,0.10)"
          stroke={AMBER} strokeWidth={hpx(2.2)} strokeLinejoin="round" data-problem-mark={element.id} />;
      })}
    </g>
  );
}
