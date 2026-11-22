/**
 * Where a tested fix would put things, for the plan to show before it is accepted (ProblemPlanMarks.tsx): what it adds
 * (an outdoor unit, a drain point, diffusers) and where it would move a unit or a terminal, those it moves to make room
 * for the ones it adds included. Their labels never lie on each other: those that would are said as one
 * ("2 suggested · 1 moves here").
 */
import type { HvacElement } from '../../../../types';

import type { TestedFixes } from './putRightController';

/** An element as the fix would leave it: one it adds, or one it moves. */
export interface FixGhost {
  element: HvacElement;
  added: boolean;
}

/** A label over one ghost, or over several that stand too close to be labelled each. */
export interface GhostLabel {
  x: number;
  /** Its baseline. */
  y: number;
  text: string;
}

/** A label's size on screen at its 11 px type (px): each character about this wide, and this high with its halo. */
const CHAR_PX = 6.4;
const LINE_PX = 16;
const LABEL_LIFT_PX = 8;

/** The ghosts' labels at a zoom (`pxMm`: a screen pixel in the drawing's mm): no two on each other. */
export function ghostLabels(ghosts: readonly FixGhost[], pxMm: number): GhostLabel[] {
  const labelOf = (group: readonly FixGhost[]): GhostLabel & { halfWidth: number } => {
    const added = group.filter((ghost) => ghost.added).length;
    const moving = group.length - added;
    const text = group.length === 1 ? (added ? 'suggested' : 'moves here')
      : [added ? `${added} suggested` : null, moving ? `${moving} ${moving === 1 ? 'moves' : 'move'} here` : null].filter(Boolean).join(' · ');
    const lefts = group.map(({ element }) => element.position.x);
    const rights = group.map(({ element }) => element.position.x + element.width);
    const top = Math.min(...group.map(({ element }) => element.position.y));
    return { x: (Math.min(...lefts) + Math.max(...rights)) / 2, y: top - LABEL_LIFT_PX * pxMm, text, halfWidth: (text.length * CHAR_PX * pxMm) / 2 };
  };
  const groups = ghosts.map((ghost) => [ghost]);
  for (;;) {
    const labels = groups.map(labelOf);
    let merged = false;
    for (let a = 0; a < groups.length && !merged; a += 1) {
      for (let b = a + 1; b < groups.length && !merged; b += 1) {
        if (Math.abs(labels[a]!.x - labels[b]!.x) >= labels[a]!.halfWidth + labels[b]!.halfWidth) continue;
        if (Math.abs(labels[a]!.y - labels[b]!.y) >= LINE_PX * pxMm) continue;
        groups[a]!.push(...groups[b]!);
        groups.splice(b, 1);
        merged = true;
      }
    }
    if (!merged) return labels.map(({ x, y, text }) => ({ x, y, text }));
  }
}

export function fixGhosts(tested: Pick<TestedFixes, 'kept' | 'commands'>, scene: readonly HvacElement[]): FixGhost[] {
  const added = new Set(tested.kept.flatMap((change) => change.addedIds ?? []));
  const moved = new Set(tested.kept.flatMap((change) => {
    if (change.kind === 'move-terminal' || change.kind === 'move-unit' || change.kind === 'relay-terminals') return change.elementIds;
    return change.kind === 'add-terminals' ? (change.before ?? []).map((place) => place.id) : [];
  }));
  const byId = new Map(scene.map((element) => [element.id, element]));
  const out = new Map<string, FixGhost>();
  for (const entry of tested.commands) {
    const command = entry.kind === 'hvac' ? entry.command : entry.kind === 'building' ? entry.command.hvac : null;
    if (!command) continue;
    for (const element of command.add ?? []) if (added.has(element.id)) out.set(element.id, { element, added: true });
    for (const update of command.updates ?? []) {
      const earlier = out.get(update.id);
      const was = earlier?.element ?? byId.get(update.id);
      if (!was || !update.updates.position || !(earlier || moved.has(update.id))) continue;
      out.set(update.id, { element: { ...was, ...update.updates } as HvacElement, added: earlier?.added ?? false });
    }
  }
  return [...out.values()];
}
