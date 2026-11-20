/**
 * Put it right's state for the review and the plan: whether it is working, and what it changed for the preview it
 * left (shown only while that preview is the one open: a run since, an Apply or a Discard puts the list away).
 */
import { create } from 'zustand';

import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import type { PutRightChange } from './putRightFixes';
import type { PutRightProblem } from './putRightProblems';

export interface PutRightOutcome {
  /** The preview it left (its last round's run). */
  result: UnifiedAutoRouteResult;
  changes: PutRightChange[];
  /** What it could not put right. */
  stillOpen: PutRightProblem[];
  rounds: number;
  seconds: number;
  /** Why it stopped short, when something is still open ("nothing more to change", "the time ran out"). */
  stoppedBecause: string | null;
  /** Each round in a line: what it changed, and what the run then left undone. */
  log: string[];
}

interface PutRightState {
  running: boolean;
  outcome: PutRightOutcome | null;
  begin: () => void;
  end: (outcome: PutRightOutcome | null) => void;
  clear: () => void;
}

export const usePutRightStore = create<PutRightState>((set) => ({
  running: false,
  outcome: null,
  begin: () => set({ running: true, outcome: null }),
  end: (outcome) => set({ running: false, outcome }),
  clear: () => set({ running: false, outcome: null }),
}));
