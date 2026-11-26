/**
 * The insulation switch of an open Auto route proposal (the review's, and the toolbar's Ducts button): the proposal as
 * it would be, worked out off the page (previewInsulation.ts in Auto route's worker) and shown in its place, Apply
 * waiting meanwhile.
 */
import { autoRouteRequestFor } from '../autoRouteController';
import { useCondensatePreviewStore } from '../condensate/condensatePreviewStore';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';
import type { UnifiedAutoRouteResponse } from '../unifiedAutoRouteProtocol';

import { insulationOf, type InsulationState, type InsulationTarget } from './insulationChange';
import { proposalWithInsulation } from './previewInsulation';

/** What an open proposal's ducts are (of one unit, or of all it lays out); null: it lays none. */
export function proposalInsulation(result: Pick<UnifiedAutoRouteResult, 'ducts'>, unitId: string | null = null): InsulationState | null {
  const ducts = result.ducts;
  if (!ducts?.elementsToAdd.length) return null;
  if (unitId === null) return insulationOf(ducts.elementsToAdd);
  const own = new Set(ducts.units.find((unit) => unit.unitId === unitId)?.runIds ?? []);
  return insulationOf(ducts.elementsToAdd.filter((run) => own.has(run.id)));
}

/** Insulates, or makes bare, the open proposal's ducts: of `unitIds` (its designed units), or of all of them. */
export async function switchProposalInsulation(to: InsulationTarget, unitIds: readonly string[] | null = null): Promise<void> {
  const preview = useCondensatePreviewStore.getState();
  const { unified, signatures, running, reworking, approvedHopKeys } = preview;
  if (!unified?.ducts || !signatures || running || reworking !== null) return;
  const prepared = autoRouteRequestFor(signatures);
  if (!prepared) {
    preview.setMessage('The drawing changed since the preview. Run Auto route again.');
    return;
  }
  const units = unitIds ?? unified.ducts.units.filter((unit) => unit.status === 'designed').map((unit) => unit.unitId);
  preview.setReworking(to === 'bare' ? 'Removing the insulation' : 'Insulating the ducts');
  try {
    const result = await inWorker({ ...prepared, type: 'insulation', result: unified, to, unitIds: [...units] });
    const now = useCondensatePreviewStore.getState();
    // (Not if the proposal went, was applied or another took its place meanwhile.)
    if (now.unified !== unified || now.signatures !== signatures) return;
    now.setUnified(result, signatures);
    for (const key of approvedHopKeys) useCondensatePreviewStore.getState().toggleHop(key);
  } catch (error) {
    useCondensatePreviewStore.getState().setMessage(`The ducts stay as proposed: ${error instanceof Error ? error.message : 'the change could not be worked out'}.`);
  } finally {
    useCondensatePreviewStore.getState().setReworking(null);
  }
}

type InsulationRequest = NonNullable<ReturnType<typeof autoRouteRequestFor>> & { type: 'insulation'; result: UnifiedAutoRouteResult; to: InsulationTarget; unitIds: string[] };

/** In Auto route's worker; on this thread where there are no module workers (tests, older browsers). */
function inWorker(request: InsulationRequest): Promise<UnifiedAutoRouteResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../unifiedAutoRoute.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      try {
        resolve(proposalWithInsulation(request.scene, request.result, request.options, request.checks, request.to, request.unitIds));
      } catch (error) {
        reject(error);
      }
      return;
    }
    const done = (settle: () => void) => { worker.terminate(); settle(); };
    worker.onmessage = ({ data }: MessageEvent<UnifiedAutoRouteResponse>) => {
      if (data.type === 'result') done(() => resolve(data.result));
      else if (data.type === 'error') done(() => reject(new Error(data.message)));
    };
    worker.onerror = () => done(() => reject(new Error('it could not be worked out')));
    worker.postMessage(request);
  });
}
