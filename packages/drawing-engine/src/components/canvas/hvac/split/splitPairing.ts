/**
 * A split system in the drawing: its air handler and its condensing unit share a system tag ("SS-1"). A unit placed
 * joins the nearest unit of the other kind that the maker matches it with and that has no partner yet; else it starts
 * a system of its own (its partner placed later joins it). The card re-pairs a unit with another placed unit of the
 * maker's match.
 *
 * PURE.
 */
import type { HvacElement, Point2D } from '../../../../types';

export type SplitUnitType = 'air-handler' | 'condensing-unit';

type Unit = Pick<HvacElement, 'id' | 'type' | 'position' | 'width' | 'depth' | 'properties'>;

export function isSplitUnitType(type: unknown): type is SplitUnitType {
  return type === 'air-handler' || type === 'condensing-unit';
}

/** The unit's system tag (null: none recorded). */
export function splitSystemTagOf(element: Pick<HvacElement, 'properties'>): string | null {
  const tag = element.properties?.splitSystemTag;
  return typeof tag === 'string' && tag.trim() ? tag.trim() : null;
}

/** The maker's pair a unit belongs to (data/splitSystemSpecifications.ts `SplitSystemPair.id`). */
export function splitPairIdOf(element: Pick<HvacElement, 'properties'>): string | null {
  const id = element.properties?.splitPairId;
  return typeof id === 'string' && id ? id : null;
}

const otherType = (type: SplitUnitType): SplitUnitType => (type === 'air-handler' ? 'condensing-unit' : 'air-handler');
const centreOf = (unit: Pick<Unit, 'position' | 'width' | 'depth'>): Point2D => ({ x: unit.position.x + unit.width / 2, y: unit.position.y + unit.depth / 2 });

/** The other unit of the unit's system in the drawing (the same tag, the other kind), if placed. */
export function splitCounterpart<T extends Unit>(element: Unit, elements: readonly T[]): T | null {
  if (!isSplitUnitType(element.type)) return null;
  const tag = splitSystemTagOf(element);
  if (!tag) return null;
  const wanted = otherType(element.type);
  return elements.find((other) => other.id !== element.id && other.type === wanted && splitSystemTagOf(other) === tag) ?? null;
}

/** The next free system tag ("SS-n", one past the highest in the drawing). */
export function nextSplitSystemTag(elements: readonly Pick<HvacElement, 'properties'>[]): string {
  let highest = 0;
  for (const element of elements) {
    const match = /^SS-(\d+)$/.exec(splitSystemTagOf(element) ?? '');
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `SS-${highest + 1}`;
}

/**
 * The placed units a unit may pair with: the other kind, the maker's match, nearest first; each with whether it
 * already has a partner (other than `element`).
 */
export function splitPairCandidates<T extends Unit>(element: Pick<Unit, 'id' | 'type' | 'properties'> & { centre: Point2D }, elements: readonly T[]): Array<{ unit: T; partnered: boolean; distanceMm: number }> {
  if (!isSplitUnitType(element.type)) return [];
  const wanted = otherType(element.type);
  const pairId = splitPairIdOf(element);
  return elements
    .filter((other) => other.id !== element.id && other.type === wanted && splitPairIdOf(other) === pairId)
    .map((unit) => {
      const partner = splitCounterpart(unit, elements);
      const centre = centreOf(unit);
      return { unit, partnered: partner !== null && partner.id !== element.id, distanceMm: Math.hypot(centre.x - element.centre.x, centre.y - element.centre.y) };
    })
    .sort((a, b) => a.distanceMm - b.distanceMm);
}

/** A new unit's system tag: the nearest unpartnered match's, else the next free tag. */
export function splitSystemTagForNew(elements: readonly Unit[], unit: Pick<Unit, 'type' | 'properties'> & { centre: Point2D }): string {
  const free = splitPairCandidates({ ...unit, id: '' }, elements).find((candidate) => !candidate.partnered && splitSystemTagOf(candidate.unit));
  return free ? splitSystemTagOf(free.unit)! : nextSplitSystemTag(elements);
}

/**
 * Pairing a unit with another placed unit (its system tag taken): the updates, and the unit that held that tag before
 * moved to a system of its own.
 */
export function splitRepairUpdates(elements: readonly Unit[], unitId: string, partnerId: string): Array<{ id: string; properties: { splitSystemTag: string } }> {
  const unit = elements.find((element) => element.id === unitId);
  const partner = elements.find((element) => element.id === partnerId);
  if (!unit || !partner || !isSplitUnitType(unit.type) || partner.type !== otherType(unit.type)) return [];
  const updates: Array<{ id: string; properties: { splitSystemTag: string } }> = [];
  let tag = splitSystemTagOf(partner);
  if (!tag) {
    tag = nextSplitSystemTag(elements);
    updates.push({ id: partner.id, properties: { splitSystemTag: tag } });
  }
  // The partner's old partner (this kind, that tag) starts a system of its own.
  const displaced = elements.find((element) => element.id !== unit.id && element.type === unit.type && splitSystemTagOf(element) === tag);
  if (displaced) {
    const fresh = nextSplitSystemTag([...elements, { properties: { splitSystemTag: tag } }]);
    updates.push({ id: displaced.id, properties: { splitSystemTag: fresh } });
  }
  if (splitSystemTagOf(unit) !== tag) updates.push({ id: unit.id, properties: { splitSystemTag: tag } });
  return updates;
}
