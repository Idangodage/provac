/**
 * What an Auto route left undone, in plain words: one row per problem, the unit it is about, why in a few words, and
 * what the user can do where Put it right cannot (the review's summary card says these; the technical text is in
 * Details). Units are named by their tag ("DU-1"), else their model.
 */
import type { HvacElement, Point2D } from '../../../../types';
import type { UnitRejection } from '../autoRouteNetwork';
import { isCondensateGully } from '../condensate/condensateTypes';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

export interface PlainProblem {
  key: string;
  /** The element it is about (the plan rings it; its row lights it up). */
  unitId: string | null;
  /** The unit's tag or model ("DU-1", "FDT28KXZE1"); for the drawing as a whole, what is missing ("Refrigerant"). */
  label: string;
  /** What is not laid. */
  what: 'ducts' | 'refrigerant' | 'drain' | 'terminals' | 'clash';
  /** Why, in a few plain words. */
  reason: string;
  /** What the user can do where Put it right cannot. */
  todo: string;
  /** The elements the plan rings in amber: the unit, the terminals the run names. */
  markIds: string[];
  /** The technical text, for Details. */
  detail: string | null;
}

const names = (labels: readonly string[]) => (labels.length <= 2 ? labels.join(' and ') : `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`);

/** Why a unit has no ducts, and what to do, from what its run says (most actionable first). */
function ductReason(unit: AutoRouteDuctUnit, labelOf: (id: string) => string): { reason: string; todo: string; markIds: string[] } {
  const advice = unit.advice ?? [];
  const diagnosis = unit.diagnosis ?? [];
  const errors = (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error');
  const named = (why: string) => [...new Set(diagnosis.filter((entry) => entry.why === why).flatMap((entry) => entry.terminalIds))];
  const mark = (ids: readonly string[]) => [unit.unitId, ...ids];
  if (advice.some((entry) => entry.kind === 'raise-soffit') || errors.some((issue) => /ceiling void is too shallow/i.test(issue.message))) {
    return { reason: 'the ceiling space is too shallow for its ducts', todo: 'Raise the roof or slab in the Building panel.', markIds: mark([]) };
  }
  const behind = named('behind');
  if (behind.length || advice.some((entry) => entry.kind === 'turn-unit')) {
    return { reason: 'its diffusers are behind it', todo: 'Turn the unit to face its diffusers.', markIds: mark(behind) };
  }
  if (advice.some((entry) => entry.kind === 'add-terminals') || named('overloaded').length) {
    return { reason: 'too few diffusers for its air', todo: 'Add diffusers, or use larger ones.', markIds: mark(named('overloaded')) };
  }
  if (advice.some((entry) => entry.kind === 'ceiling-return')) {
    return { reason: 'no return duct reaches its grilles', todo: 'Let its return air come back through the ceiling.', markIds: mark([]) };
  }
  const under = named('under-main');
  if (under.length) return { reason: `${names(under.map(labelOf))} ${under.length === 1 ? 'sits' : 'sit'} under its main duct`, todo: `Move ${names(under.map(labelOf))} to one side.`, markIds: mark(under) };
  const stranded = named('stranded');
  if (stranded.length) return { reason: `no duct can reach ${names(stranded.map(labelOf))}`, todo: `Move ${names(stranded.map(labelOf))} nearer the unit, clear of walls and other bodies.`, markIds: mark(stranded) };
  const codes = new Set(errors.map((issue) => issue.code));
  if (codes.has('DU_AUTO_ESP') || errors.some((issue) => /fan|external static|pressure/i.test(issue.message))) {
    return { reason: "its fan can't push the air that far", todo: 'Move the unit nearer the middle of its diffusers, or split them between two units.', markIds: mark([]) };
  }
  if (errors.some((issue) => /time allowed ran out/i.test(issue.message))) {
    return { reason: 'the search ran out of time', todo: 'Route again, or allow more time in Route defaults.', markIds: mark([]) };
  }
  if (codes.has('DU_AUTO_WALL')) return { reason: 'its ducts would have to cross a wall', todo: 'Move the unit into the room its diffusers are in.', markIds: mark([]) };
  if (codes.has('DU_CLASH')) return { reason: 'its ducts would run into something', todo: 'Move what is in the way, or the unit.', markIds: mark([]) };
  if (codes.has('DU_AUTO_DOUBLE_BACK')) return { reason: 'its ducts would loop back to a diffuser', todo: 'Turn the unit, or move that diffuser.', markIds: mark([]) };
  if (codes.has('DU_AUTO_NO_DATA')) return { reason: 'the unit has no fan data', todo: "Choose the unit's model in its settings.", markIds: mark([]) };
  const count = unit.terminalIds?.length ?? 0;
  return {
    reason: count ? `no duct route found for its ${count} diffuser${count === 1 ? '' : 's'}` : 'no diffusers assigned to it',
    todo: count ? 'Move the unit nearer its diffusers, or split them between two units.' : 'Assign diffusers to it (its air system).',
    markIds: mark([]),
  };
}

const PIPE_REASONS: Record<UnitRejection, { reason: string; todo: string }> = {
  approach: { reason: 'no room for its pipe bends', todo: 'Move the unit, or what is next to its pipe connections.' },
  clash: { reason: 'its pipes would cross ducts or pipes', todo: 'Move the unit, or the ducts by its connections.' },
  'clearance-zone': { reason: "its pipe fittings would sit in a unit's clearance zone", todo: 'Move the unit away from the other unit.' },
  'kit-spacing': { reason: 'too close to other branch kits', todo: 'Move the unit a little further from its neighbours.' },
  'no-route': { reason: 'no pipe route reaches it', todo: 'Move the unit nearer the others, or route its pipes by hand.' },
  equipment: { reason: 'equipment blocks its pipe connections', todo: 'Move the unit, or the equipment in front of its connections.' },
  other: { reason: 'no pipe route reaches it', todo: 'Move the unit nearer the others, or route its pipes by hand.' },
};

/** Every problem `result` leaves, in plain words (see above); `scene`: the drawing it was made on. */
export function plainProblems(result: UnifiedAutoRouteResult, scene: readonly HvacElement[]): PlainProblem[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  const ductUnits = new Map((result.ducts?.units ?? []).map((unit) => [unit.unitId, unit]));
  const labelOf = (id: string) => ductUnits.get(id)?.tag || byId.get(id)?.label || byId.get(id)?.modelLabel || 'a unit';
  const out: PlainProblem[] = [];

  for (const unit of result.ducts?.units ?? []) {
    if (unit.status === 'designed') continue;
    const said = ductReason(unit, labelOf);
    out.push({ key: `ducts:${unit.unitId}`, unitId: unit.unitId, label: labelOf(unit.unitId), what: 'ducts', ...said,
      detail: (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => issue.message).join(' ') || unit.notes[0] || null });
  }

  const unconnected = result.refrigerant?.unconnectedIndoorIds ?? [];
  if (unconnected.length && !scene.some((element) => element.type === 'outdoor-unit')) {
    out.push({ key: 'refrigerant:no-outdoor', unitId: null, label: 'Refrigerant', what: 'refrigerant', reason: 'no outdoor unit in the drawing',
      todo: 'Add an outdoor unit, then route again.', markIds: [...unconnected], detail: null });
  } else {
    for (const id of unconnected) {
      const said = PIPE_REASONS[result.refrigerant?.diagnosis?.[id] ?? 'other'];
      out.push({ key: `refrigerant:${id}`, unitId: id, label: labelOf(id), what: 'refrigerant', ...said, markIds: [id],
        detail: result.refrigerant?.issues.find((issue) => issue.includes(byId.get(id)?.label || id)) ?? null });
    }
  }

  const drains = (result.condensate?.perUnit ?? []).filter((unit) => unit.status === 'infeasible' || unit.status === 'skipped');
  const drainsOpen = drains.length > 0 || (result.blockingIssues ?? []).some((message) => /drain route/i.test(message))
    || Boolean(result.services.condensate && result.condensate && result.condensate.metrics.unitsConnected < result.condensate.metrics.unitsTotal);
  if (drainsOpen && !scene.some(isCondensateGully)) {
    out.push({ key: 'drain:no-gully', unitId: null, label: 'Drains', what: 'drain', reason: 'no floor gully or drain point in the drawing',
      todo: 'Add a floor gully, then route again.', markIds: drains.map((unit) => unit.unitId), detail: null });
  } else {
    for (const unit of drains) {
      if (unit.status !== 'infeasible') continue;
      const text = unit.reason ?? '';
      const said = unit.pumpWouldHelp ? { reason: "its drain can't fall far enough", todo: 'Fit a drain pump, or put a gully nearer.' }
        : /unobstructed connection/i.test(text) ? { reason: 'something blocks its drain outlet', todo: 'Move what is under its drain outlet, or the unit.' }
          : /riser position/i.test(text) ? { reason: 'no room beside it for its drain to drop', todo: 'Move the unit away from what is round it.' }
            : { reason: 'no drain route reaches a gully', todo: 'Add a floor gully nearer it.' };
      out.push({ key: `drain:${unit.unitId}`, unitId: unit.unitId, label: labelOf(unit.unitId), what: 'drain', ...said, markIds: [unit.unitId], detail: text || null });
    }
  }

  const unserved = result.ducts?.unservedTerminalIds ?? [];
  if (unserved.length) {
    out.push({ key: 'terminals:unserved', unitId: null, label: 'Diffusers', what: 'terminals',
      reason: `${unserved.length} ${unserved.length === 1 ? 'has' : 'have'} no unit to serve ${unserved.length === 1 ? 'it' : 'them'}`,
      todo: 'Assign them to a unit (its air system).', markIds: [...unserved], detail: null });
  }

  // Clashes left between the services (and other checks that stop Apply), each once.
  const seen = new Set<string>();
  const clash = (message: string, ids: readonly string[]) => {
    const key = `clash:${[...ids].sort().join('|') || message}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, unitId: ids.find((id) => byId.has(id)) ?? null, label: 'Clash', what: 'clash', reason: 'two services would run into each other',
      todo: 'Move one of them, or route again.', markIds: ids.filter((id) => byId.has(id)), detail: message });
  };
  for (const detail of result.blockingDetails ?? []) if (detail.code === 'solid-clash') clash(detail.message, detail.elementIds);
  for (const entry of result.clashes) if (!entry.resolvedByHop) clash(entry.message, entry.elementIds);
  return out;
}

/** Where a problem is on the plan: the centre of each element it rings. */
export function problemPoints(problem: PlainProblem, scene: readonly HvacElement[]): Point2D[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  return problem.markIds.flatMap((id) => {
    const element = byId.get(id);
    return element ? [{ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 }] : [];
  });
}
