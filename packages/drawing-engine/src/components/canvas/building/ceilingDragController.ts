/**
 * The canvas's side of a ceiling being dragged, typed or set (ceilingDragBus.ts; plans/unit-height-and-ceiling-move.md,
 * plans/ceiling-height-typed.md). Each level asked is planned (building/ceilingMove.ts: what rides along, where it
 * stops), the units and their services previewed without the drains, the drains settled once the level rests 140 ms,
 * and the whole stored as one undo step: the part's level (or a room's own new ceiling, "This room only"), the rooms'
 * heights, the units and their services. While a pointer drag is on, a number typed sets it exactly — "2450" a level,
 * "+50" or "-100" a change (building/levelInput.ts) — and Enter stores it and finishes the drag (its release then does
 * nothing). The host is the canvas: the store, the previews, the readout.
 */
import type { BuildingCommand } from '../../../building/buildingCommands';
import { planCeilingMove, type CeilingMovePlan } from '../../../building/ceilingMove';
import { formatLevelMm, parseLevelInput, resolveLevelInput } from '../../../building/levelInput';
import type { BuildingPart, CeilingPart, HvacElement, Room, Wall } from '../../../types';
import type { HvacMoveHudView } from '../hvac/move/HvacMoveHud';
import {
  ceilingMoveCommandFrom,
  ceilingMoveLabel,
  ceilingMoveServices,
  ownRoomCeilingCommandFrom,
  withOwnRoomCeiling,
} from '../hvac/move/ceilingMoveCommand';
import type { HvacMoveContext, HvacMovePlan } from '../hvac/move/hvacMoveModel';
import type { ChainedVerticalMoves } from '../hvac/move/verticalMoves';

import type { CeilingDragEvent, CeilingDragOutcome, CeilingDragState } from './ceilingDragBus';

/** How long the level must rest before the drains are settled (ms). */
export const CEILING_SETTLE_MS = 140;

export interface CeilingDrawingState {
  buildingParts: readonly BuildingPart[];
  walls: readonly Wall[];
  rooms: readonly Room[];
  hvacElements: readonly HvacElement[];
}

export interface CeilingDragHost {
  state(): CeilingDrawingState;
  /** The move model's context for this plan (`parts`: the building it is planned on), with the drains or without. */
  context(plan: CeilingMovePlan, parts: readonly BuildingPart[], withDrains: boolean): HvacMoveContext;
  preview(plan: HvacMovePlan | null, movedIds: readonly string[]): void;
  clearPreview(committed: boolean): void;
  setMoving(ids: ReadonlySet<string> | null): void;
  showHud(view: HvacMoveHudView): void;
  hideHud(): void;
  commit(label: string, command: BuildingCommand): void;
  status(message: string): void;
  publish(state: CeilingDragState | null): void;
  newId(): string;
  setTimer(run: () => void, ms: number): number;
  clearTimer(id: number): void;
  /** Keys while a pointer drag is on (window, capture); gives back the remover. */
  listenKeys(onKey: (event: KeyboardEvent) => void): () => void;
}

interface Drag {
  partId: string;
  ownRoomId: string | null;
  /** The own ceiling's id, the same through the drag (its preview and its commit). */
  ownId: string | null;
  source: 'drag' | 'field';
  fromMm: number;
  /** The level the pointer (or the box) last asked. */
  askedMm: number;
  typed: string | null;
  finished: boolean;
  client: { x: number; y: number } | null;
  timer: number | null;
  settled: { levelMm: number; services: ChainedVerticalMoves } | null;
  movingShown: boolean;
  unlisten: (() => void) | null;
  last: CeilingDragOutcome | null;
}

interface Planned {
  plan: CeilingMovePlan;
  own: CeilingPart | null;
  parts: readonly BuildingPart[];
}

const outcomeOf = (plan: CeilingMovePlan): CeilingDragOutcome => ({ levelMm: plan.levelMm, limitedBy: plan.limitedBy?.reason ?? null, readout: plan.readout });

export class CeilingDragController {
  private drag: Drag | null = null;

  constructor(private readonly host: CeilingDragHost) {}

  /** The bus's handler. */
  handle(event: CeilingDragEvent): CeilingDragOutcome | null {
    switch (event.phase) {
      case 'begin': return this.begin(event);
      case 'move': {
        const drag = this.drag && this.sameDrag(this.drag, event) ? this.drag : null;
        if (!drag) {
          this.begin({ ...event, source: event.source ?? (event.client ? 'drag' : 'field') });
          return this.move(event);
        }
        return this.move(event);
      }
      case 'end': {
        const drag = this.drag && this.sameDrag(this.drag, event) ? this.drag : null;
        if (drag?.finished) {
          this.stop(false);
          return null;
        }
        return this.commit(drag ? this.typedLevel(drag) ?? event.levelMm : event.levelMm, event);
      }
      case 'set': return this.commit(event.levelMm, event);
      case 'cancel':
      default:
        this.stop(true);
        return null;
    }
  }

  /** Whatever is on, dropped (the canvas going away). */
  dispose(): void {
    this.stop(true);
  }

  /** The drag as it stands (tests). */
  get current(): Readonly<Pick<Drag, 'partId' | 'typed' | 'finished' | 'askedMm' | 'source'>> | null {
    return this.drag;
  }

  private sameDrag(drag: Drag, event: CeilingDragEvent): boolean {
    return drag.partId === event.partId && drag.ownRoomId === (event.ownRoomId ?? null);
  }

  private begin(event: CeilingDragEvent): CeilingDragOutcome | null {
    this.stop(true);
    const source = event.source ?? 'drag';
    const ownRoomId = event.ownRoomId ?? null;
    const drag: Drag = {
      partId: event.partId, ownRoomId, ownId: ownRoomId ? this.host.newId() : null, source,
      fromMm: event.levelMm, askedMm: event.levelMm, typed: null, finished: false, client: event.client ?? null,
      timer: null, settled: null, movingShown: false, unlisten: null, last: null,
    };
    this.drag = drag;
    const planned = this.plan(drag, event.levelMm);
    if (!planned) {
      this.drag = null;
      return null;
    }
    drag.fromMm = planned.plan.fromMm;
    drag.askedMm = planned.plan.fromMm;
    if (source === 'drag') drag.unlisten = this.host.listenKeys((key) => this.onKey(key));
    drag.last = outcomeOf(planned.plan);
    return drag.last;
  }

  private move(event: CeilingDragEvent): CeilingDragOutcome | null {
    const drag = this.drag;
    if (!drag) return null;
    if (drag.finished) return drag.last ? { ...drag.last, finished: true } : null;
    drag.askedMm = event.levelMm;
    if (event.client) drag.client = event.client;
    return this.preview(drag);
  }

  /** The level typed, as it reads now (null: nothing typed, or not a level yet). */
  private typedLevel(drag: Drag): number | null {
    if (drag.typed === null) return null;
    const input = parseLevelInput(drag.typed);
    return input ? resolveLevelInput(input, drag.fromMm) : null;
  }

  private plan(drag: Drag, levelMm: number): Planned | null {
    const state = this.host.state();
    if (drag.ownRoomId) {
      const withOwn = withOwnRoomCeiling(state.buildingParts, state.rooms, drag.partId, drag.ownRoomId, drag.ownId ?? this.host.newId());
      if (!withOwn) return null;
      const plan = planCeilingMove(withOwn.parts, state.walls, state.rooms, state.hvacElements, { partId: withOwn.own.id, levelMm });
      return plan ? { plan, own: withOwn.own, parts: withOwn.parts } : null;
    }
    const plan = planCeilingMove(state.buildingParts, state.walls, state.rooms, state.hvacElements, { partId: drag.partId, levelMm });
    return plan ? { plan, own: null, parts: state.buildingParts } : null;
  }

  /** The units and services where the level asked takes them (no drains), the readout, the drains settled on a rest. */
  private preview(drag: Drag): CeilingDragOutcome | null {
    const level = this.typedLevel(drag) ?? drag.askedMm;
    const planned = this.plan(drag, level);
    if (!planned) {
      this.stop(true);
      return null;
    }
    const { plan, parts } = planned;
    const state = this.host.state();
    const settledHere = drag.settled && Math.abs(drag.settled.levelMm - plan.levelMm) < 0.5 ? drag.settled : null;
    const services = settledHere?.services ?? ceilingMoveServices(state.hvacElements, plan, this.host.context(plan, parts, false));
    this.host.preview(services.plan, services.movedIds);
    if (!drag.movingShown) {
      drag.movingShown = true;
      this.host.setMoving(new Set(services.movedIds));
    }
    this.showHud(drag, plan, services.messages, Boolean(settledHere));
    if (drag.timer !== null) this.host.clearTimer(drag.timer);
    drag.timer = null;
    drag.settled = settledHere;
    if (!settledHere && Math.abs(plan.levelMm - plan.fromMm) >= 0.5) {
      drag.timer = this.host.setTimer(() => {
        if (this.drag !== drag) return;
        drag.timer = null;
        const now = this.host.state();
        const settled = ceilingMoveServices(now.hvacElements, plan, this.host.context(plan, parts, true));
        if (this.drag !== drag) return;
        drag.settled = { levelMm: plan.levelMm, services: settled };
        this.host.preview(settled.plan, settled.movedIds);
        this.showHud(drag, plan, settled.messages, true);
      }, CEILING_SETTLE_MS);
    }
    drag.last = outcomeOf(plan);
    this.host.publish({ partId: drag.partId, levelMm: plan.levelMm, typed: drag.typed, finished: false });
    return drag.last;
  }

  private showHud(drag: Drag, plan: CeilingMovePlan, messages: readonly string[], settled: boolean): void {
    if (!drag.client) return;
    const typing = drag.typed !== null;
    const valid = this.typedLevel(drag) !== null;
    this.host.showHud({
      client: drag.client,
      title: drag.ownRoomId ? 'This room\'s ceiling' : 'Ceiling',
      readout: typing ? `Ceiling ${drag.typed}▌` : plan.readout,
      typing,
      ...(typing ? { typingHint: valid ? 'Enter sets it · Esc cancels' : 'Type a level (2450) or a change (+50, −100)' } : {}),
      limitedBy: plan.limitedBy?.reason ?? null,
      notes: [...(typing ? [plan.readout] : []), ...messages].slice(0, 2),
      infos: settled ? ['Drains re-fitted (they settle each time you pause)'] : [],
      guides: [],
    });
  }

  /** Store the level (what the drag settled there if it did), as one undo step. */
  private commit(levelMm: number, event: CeilingDragEvent): CeilingDragOutcome | null {
    let drag = this.drag && this.sameDrag(this.drag, event) ? this.drag : null;
    if (!drag) {
      this.stop(true);
      // (A level box's Enter with no preview before it: a drag of its own, at once.)
      this.begin({ ...event, phase: 'begin', source: 'field' });
      drag = this.drag;
      if (!drag) return null;
    }
    const planned = this.plan(drag, levelMm);
    if (!planned) {
      this.stop(true);
      return null;
    }
    const { plan, own, parts } = planned;
    const outcome = outcomeOf(plan);
    if (Math.abs(plan.levelMm - plan.fromMm) < 0.5) {
      this.stop(true);
      if (plan.limitedBy && Math.abs(levelMm - plan.fromMm) >= 0.5) this.host.status(`The ceiling stays at ${formatLevelMm(plan.fromMm)} mm: ${plan.limitedBy.reason}`);
      return outcome;
    }
    const state = this.host.state();
    const services = drag.settled && Math.abs(drag.settled.levelMm - plan.levelMm) < 0.5
      ? drag.settled.services : ceilingMoveServices(state.hvacElements, plan, this.host.context(plan, parts, true));
    const room = own && drag.ownRoomId ? state.rooms.find((candidate) => candidate.id === drag.ownRoomId) : null;
    const label = own ? `Own ceiling for ${room?.name ?? 'the room'} at ${formatLevelMm(plan.levelMm)} mm` : ceilingMoveLabel(plan);
    this.host.commit(label, own ? ownRoomCeilingCommandFrom(state, own, plan, services) : ceilingMoveCommandFrom(state, plan, services));
    this.host.clearPreview(true);
    this.host.status([`${label}: ${plan.readout.replace(/^Ceiling [\d,]+ · /, '')}.`, ...(plan.limitedBy ? [plan.limitedBy.reason] : []), ...services.messages].join(' '));
    this.stop(false);
    return outcome;
  }

  /** Enter while dragging: stored, and the drag finished (its pointer's later moves and release do nothing). */
  private finishTyped(drag: Drag): void {
    const level = this.typedLevel(drag) ?? drag.askedMm;
    const event: CeilingDragEvent = { phase: 'set', partId: drag.partId, levelMm: level, ...(drag.ownRoomId ? { ownRoomId: drag.ownRoomId } : {}) };
    const outcome = this.commit(level, event);
    // A finished drag, kept so the pointer's release is not a second move.
    const finished: Drag = { ...drag, finished: true, timer: null, unlisten: null, settled: null, last: outcome };
    this.drag = finished;
    this.host.publish({ partId: drag.partId, levelMm: outcome?.levelMm ?? drag.fromMm, typed: null, finished: true });
  }

  private onKey(event: KeyboardEvent): void {
    const drag = this.drag;
    if (!drag || drag.finished || drag.source !== 'drag') return;
    const key = event.key;
    let typed = drag.typed;
    if (key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      this.finishTyped(drag);
      return;
    }
    if (/^[0-9.,]$/.test(key)) typed = `${typed ?? ''}${key}`;
    else if (key === '+' || key === '-' || key === '−') typed = typed === null || /^[+\-−]$/.test(typed) ? key : typed;
    else if (typed !== null && /^[a-zA-Z'" ]$/.test(key)) typed = `${typed}${key}`;
    else if (key === 'Backspace') typed = typed && typed.length > 1 ? typed.slice(0, -1) : null;
    else return;
    event.preventDefault();
    event.stopPropagation();
    drag.typed = typed;
    this.preview(drag);
  }

  /** Over: previews dropped (or kept, once committed), the readout hidden, the origin told. */
  private stop(clearPreview: boolean): void {
    const drag = this.drag;
    this.drag = null;
    if (drag) {
      if (drag.timer !== null) this.host.clearTimer(drag.timer);
      drag.unlisten?.();
      this.host.hideHud();
      if (drag.movingShown) this.host.setMoving(null);
      if (clearPreview && !drag.finished) this.host.clearPreview(false);
      this.host.publish(null);
    }
  }
}
