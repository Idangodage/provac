import type { HvacElement } from '../../../types';

import type { WorkEvent } from './autoRouteWork';
import type { DesignCheckSetting } from './checks/drawingDesignChecks';
import type { InsulationTarget } from './duct/insulationChange';
import type { AutoRouteStepMemo, UnifiedAutoRouteOptions, UnifiedAutoRouteProgress, UnifiedAutoRouteResult } from './unifiedAutoRoute';

export interface UnifiedAutoRouteRequest {
  type: 'route';
  scene: HvacElement[];
  options: Omit<UnifiedAutoRouteOptions, 'onProgress' | 'onWork' | 'onPartial' | 'onMemo'>;
  /** The drawing as its design checks read it: the result then says its faults (routeFaultAudit.ts). */
  checks?: DesignCheckSetting;
  /** Everything in the run's own worker, one task after another (scripted checks compare the two; the answers are the same). */
  inlineTasks?: boolean;
  /** Scripted checks: this many pool workers, whatever the machine has. */
  poolSize?: number;
}

/** A proposal's ducts insulated, or made bare, before Apply (duct/previewInsulation.ts). */
export interface ProposalInsulationRequest {
  type: 'insulation';
  scene: HvacElement[];
  options: UnifiedAutoRouteRequest['options'];
  checks?: DesignCheckSetting;
  result: UnifiedAutoRouteResult;
  to: InsulationTarget;
  unitIds: string[];
}

export type UnifiedAutoRouteResponse =
  | { type: 'progress'; progress: UnifiedAutoRouteProgress }
  /** The run's work as it is planned, begun, advanced and finished (autoRouteWork.ts), for the progress bar. */
  | { type: 'work'; events: WorkEvent[] }
  /** The proposal so far, as each service finishes. */
  | { type: 'partial'; result: UnifiedAutoRouteResult }
  | { type: 'result'; result: UnifiedAutoRouteResult; memo?: AutoRouteStepMemo }
  | { type: 'error'; message: string };
