'use client';

/**
 * A proposed route's faults on the plan, while its review is open: a small amber mark where each is, those that would
 * lie on each other one mark with their count. A row of the review hovered or opened shows its rule's alone, larger.
 * Where the route assistant is up (some of the run not laid) they show only when asked so: what is undone comes first.
 */
import { useMemo } from 'react';

import type { Point2D } from '../../../types';

import { useRouteFaultFocusStore } from './routeFaultFocus';
import type { RouteFault } from './routeFaults';

interface FaultMark {
  key: string;
  at: Point2D;
  count: number;
}

/** The faults' marks, those within `reachMm` of one already placed counted on it. */
export function faultMarks(faults: readonly RouteFault[], reachMm: number): FaultMark[] {
  const marks: FaultMark[] = [];
  for (const fault of faults) {
    const at = fault.point;
    if (!at) continue;
    const near = marks.find((mark) => Math.hypot(mark.at.x - at.x, mark.at.y - at.y) <= reachMm);
    if (near) near.count += 1;
    else marks.push({ key: `${marks.length}`, at, count: 1 });
  }
  return marks;
}

export function RouteFaultMarks({ faults, quiet, hpx }: {
  faults: readonly RouteFault[];
  /** Shown only for the rule pointed at (the assistant's problems come first). */
  quiet: boolean;
  hpx: (n: number) => number;
}) {
  const code = useRouteFaultFocusStore((state) => state.code);
  const shown = useMemo(() => (code ? faults.filter((fault) => fault.code === code) : quiet ? [] : faults), [faults, code, quiet]);
  const radius = hpx(code ? 10 : 7);
  const marks = useMemo(() => faultMarks(shown, radius * 2), [shown, radius]);
  if (!marks.length) return null;
  return (
    <g data-testid="route-fault-marks" style={{ pointerEvents: 'none' }}>
      {marks.map((mark) => (
        <g key={mark.key} data-route-fault={mark.count}>
          <circle cx={mark.at.x} cy={mark.at.y} r={radius} fill={code ? 'rgba(245,158,11,0.32)' : '#f59e0b'} stroke={code ? '#b45309' : '#ffffff'} strokeWidth={hpx(code ? 2.2 : 1.5)} />
          <text x={mark.at.x} y={mark.at.y} textAnchor="middle" dominantBaseline="central" fontSize={hpx(code ? 11 : 9)} fontWeight={700}
            fill={code ? '#78350f' : '#ffffff'}>
            {mark.count > 1 ? mark.count : '!'}
          </text>
        </g>
      ))}
    </g>
  );
}
