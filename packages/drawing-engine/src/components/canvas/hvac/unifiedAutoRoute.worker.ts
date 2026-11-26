import { proposalWithInsulation } from './duct/previewInsulation';
import { inlineTaskRunner, withTaskRunner } from './parallel/taskRunner';
import { poolSizeFor, WorkerPool } from './parallel/workerPool';
import { withRouteFaults } from './routeFaultAudit';
import { planUnifiedAutoRoute, type AutoRouteStepMemo } from './unifiedAutoRoute';
import type { ProposalInsulationRequest, UnifiedAutoRouteRequest, UnifiedAutoRouteResponse } from './unifiedAutoRouteProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<UnifiedAutoRouteRequest | ProposalInsulationRequest>) => void) | null;
  postMessage: (response: UnifiedAutoRouteResponse) => void;
};

scope.onmessage = async ({ data }) => {
  if (data?.type === 'insulation') {
    try {
      scope.postMessage({ type: 'result', result: proposalWithInsulation(data.scene, data.result, data.options, data.checks, data.to, data.unitIds) });
    } catch (error) {
      scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'the change could not be worked out' });
    }
    return;
  }
  if (data?.type !== 'route') return;
  // The run's independent searches go to a pool of workers of its own, stopped with it (so is it, by Cancel).
  const pool = data.inlineTasks ? null : new WorkerPool(data.poolSize ?? poolSizeFor(navigator.hardwareConcurrency),
    () => new Worker(new URL('./parallel/autoRoutePool.worker.ts', import.meta.url), { type: 'module' }));
  try {
    let memo: AutoRouteStepMemo | undefined;
    const planned = await withTaskRunner(pool ?? inlineTaskRunner, () => planUnifiedAutoRoute(data.scene, {
      ...data.options,
      onProgress: (progress) => scope.postMessage({ type: 'progress', progress }),
      onWork: (events) => scope.postMessage({ type: 'work', events }),
      onPartial: (partial) => scope.postMessage({ type: 'partial', result: partial }),
      onMemo: (steps) => { memo = steps; },
    }));
    const result = withRouteFaults(data.scene, planned, data.options, data.checks);
    scope.postMessage({ type: 'result', result: pool && result.timings ? { ...result, timings: { ...result.timings, pool: pool.report() } } : result, ...(memo ? { memo } : {}) });
  } catch (error) {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Unable to calculate the network.' });
  } finally {
    pool?.terminate();
  }
};
