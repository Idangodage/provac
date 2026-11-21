'use client';

/**
 * What an Auto route left undone, on the plan, while its review is open: an amber ring round each unit not laid and
 * round each terminal its run names as the cause (in the drawing's own frame, inside the plan's label layer). Where
 * everything is laid, an amber glow along the straights a shallow ceiling void squeezed (a main faster than its limit).
 * Nothing else: the review's card says why.
 */
import { useMemo } from 'react';

import type { HvacElement } from '../../../../types';
import { footprintOf } from '../duct/ductCollarReroute';
import { readDuctRunSpec } from '../duct/ductTypes';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import { plainProblems, squeezedMains } from './plainReasons';

const AMBER = '#d97706';

export function ProblemPlanMarks({ unified, hvacElements, hpx }: {
  unified: UnifiedAutoRouteResult | null; hvacElements: readonly HvacElement[]; hpx: (n: number) => number;
}) {
  const { marked, squeezed } = useMemo(() => {
    if (!unified) return { marked: [], squeezed: [] };
    const problems = plainProblems(unified, hvacElements);
    const ids = new Set(problems.flatMap((problem) => problem.markIds));
    // (Squeezed mains only where nothing is left undone: the card's problems come first.)
    const runIds = new Set(problems.length ? [] : squeezedMains(unified, hvacElements).flatMap((entry) => entry.runIds));
    const paths = (unified.ducts?.elementsToAdd ?? []).flatMap((run) => {
      const path = runIds.has(run.id) ? readDuctRunSpec(run)?.path : undefined;
      return path && path.length > 1 ? [{ id: run.id, points: path.map((point) => `${point.x},${point.y}`).join(' ') }] : [];
    });
    return { marked: hvacElements.filter((element) => ids.has(element.id)), squeezed: paths };
  }, [unified, hvacElements]);
  if (!marked.length && !squeezed.length) return null;
  return (
    <g data-testid="auto-route-problem-marks" style={{ pointerEvents: 'none' }}>
      {squeezed.map((run) => <polyline key={run.id} points={run.points} fill="none" stroke="rgba(245,158,11,0.45)" strokeWidth={hpx(14)}
        strokeLinecap="round" strokeLinejoin="round" data-squeezed-run={run.id} />)}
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
