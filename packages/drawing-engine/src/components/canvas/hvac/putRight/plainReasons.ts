/**
 * What an Auto route left undone, in plain words: one row per problem, the unit it is about, why in a few words, and
 * what the user can do where Put it right cannot (the review's summary card says these; the technical text is in
 * Details). Units are named by their tag ("DU-1"), else their model.
 *
 * A ceiling void too shallow is said in its own numbers: what it has, what the unit's ducts and terminals need and how
 * much it is short, what that is for (its main, the terminals whose boxes do not fit), with the level the card's two
 * buttons raise the slab or lower the ceiling to (ceilingOptions.ts). So are the units and terminals the void cannot
 * take where the ducts were laid (they reach into the slab or roof).
 */
import { UNIT_TOP_CLEARANCE_MM, type UnitFit } from '../../../../building/unitFit';
import type { HvacElement, Point2D } from '../../../../types';
import type { UnitRejection } from '../autoRouteNetwork';
import { isCondensateGully } from '../condensate/condensateTypes';
import type { VoidShortfall } from '../duct/ductAutoLayout';
import type { AutoRouteDuctUnit } from '../duct/ductAutoRoute';
import { legLabel } from '../duct/optimizer/sizingModel';
import type { UnifiedAutoRouteResult } from '../unifiedAutoRoute';

import type { CeilingShortage } from './ceilingOptions';
import { ductsOffCollar, isLockedElement } from './locks';
import { unassignedTerminals } from './putRightProblems';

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
  /** Its numbers in one line ("Has 300 mm · needs 1,250 mm · 950 mm short"). */
  facts?: string | null;
  /** What they are for, in one line ("Its 2700×700 supply main and 45 diffusers (460 mm each)"). */
  affected?: string | null;
  /** A void too shallow: what the card's buttons raise the slab or lower the ceiling for (ceilingOptions.ts). */
  ceiling?: CeilingShortage | null;
  /** A void too shallow: what it has and what it needs (mm), for the card's gauge. */
  gauge?: { hasMm: number; needsMm: number } | null;
}

const names = (labels: readonly string[]) => (labels.length <= 2 ? labels.join(' and ') : `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`);
const mm = (value: number) => `${Math.round(value).toLocaleString('en-GB')} mm`;
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "45 diffusers", "2 grilles", "3 terminals": what the elements are, counted (the fixes name them alike). */
export function terminalsCounted(elements: readonly HvacElement[]): string {
  const kinds = new Set(elements.map((element) => element.type));
  const noun = kinds.size === 1 && kinds.has('diffuser') ? 'diffuser' : kinds.size === 1 && kinds.has('return-grille') ? 'grille' : 'terminal';
  return counted(elements.length, noun);
}

/** "(460 mm each)", "(up to 460 mm)": what their boxes need over the ceiling's face, hangers included. */
function boxNeeds(elements: readonly HvacElement[]): string {
  const needs = elements.map((element) => Math.round(Math.max(0, element.height) + UNIT_TOP_CLEARANCE_MM));
  const most = Math.max(...needs);
  return needs.every((need) => need === most) ? `(${mm(most)} each)` : `(up to ${mm(most)})`;
}

/** A unit whose ducts the void cannot take (its run's shortfall): its row, in the void's own numbers. */
function ceilingRow(unit: AutoRouteDuctUnit, shortfall: VoidShortfall, byId: ReadonlyMap<string, HvacElement>, label: string): PlainProblem {
  // The void is said from the ceiling's face where the building gives one (as the Building panel says it), else from
  // the ducts' floor.
  const from = shortfall.ceilingFaceMm ?? shortfall.floorMm;
  const has = Math.max(0, shortfall.soffitMm - from);
  const needed = shortfall.neededSoffitMm;
  const boxes = shortfall.terminalIds.flatMap((id) => { const element = byId.get(id); return element ? [element] : []; });
  const parts = [
    shortfall.main ? `its ${legLabel(shortfall.main)} ${shortfall.service} main` : null,
    boxes.length ? `${terminalsCounted(boxes)} ${boxNeeds(boxes)}` : null,
  ].filter((part): part is string => part !== null);
  const errors = (unit.diagnostics ?? []).filter((issue) => issue.severity === 'error').map((issue) => issue.message);
  return {
    key: `ducts:${unit.unitId}`, unitId: unit.unitId, label, what: 'ducts',
    reason: needed !== null ? 'ceiling space too shallow' : 'no ceiling space holds its air',
    todo: needed !== null ? 'Raise the slab or roof, or lower the ceiling, then route again.' : 'Share its air among more units: no duct within the velocity limit fits any ceiling space.',
    markIds: [unit.unitId, ...shortfall.terminalIds],
    detail: errors.join(' ') || unit.notes[0] || null,
    facts: needed !== null ? `Has ${mm(has)} · needs ${mm(needed - from)} · ${mm(needed - shortfall.soffitMm)} short` : `Has ${mm(has)}`,
    gauge: needed !== null ? { hasMm: has, needsMm: needed - from } : null,
    affected: parts.length ? capitalised(parts.join(' and ')) : null,
    ceiling: needed !== null && needed > shortfall.soffitMm
      ? { unitId: unit.unitId, terminalIds: unit.terminalIds ?? [], soffitMm: shortfall.soffitMm, neededSoffitMm: needed, floorAtTerminals: shortfall.floorAtTerminals }
      : null,
  };
}

/** The units and terminals the void cannot take where they are (none a row above already says): one row. */
function fitRow(fits: readonly UnitFit[], byId: ReadonlyMap<string, HvacElement>): PlainProblem | null {
  const measured = fits.filter((fit) => fit.neededMm !== undefined && fit.availableMm !== undefined && fit.structureMm !== null);
  if (!measured.length) return null;
  const worst = measured.reduce((best, fit) => (fit.neededMm! - fit.availableMm! > best.neededMm! - best.availableMm! ? fit : best));
  const short = worst.neededMm! - worst.availableMm!;
  const terminals = measured.flatMap((fit) => { const element = fit.kind === 'flush' ? byId.get(fit.unitId) : undefined; return element ? [element] : []; });
  const units = measured.filter((fit) => fit.kind === 'in-void');
  const what = [terminals.length ? terminalsCounted(terminals) : null, units.length === 1 ? units[0]!.label : units.length ? counted(units.length, 'unit') : null]
    .filter((part): part is string => part !== null).join(' and ');
  const one = measured.length === 1;
  return {
    key: 'ceiling:fit', unitId: one ? worst.unitId : null, label: 'Ceiling space', what: 'terminals',
    reason: `${what} ${one ? "doesn't" : "don't"} fit`,
    todo: 'Raise the slab or roof, or lower the ceiling: they reach into the structure.',
    markIds: measured.map((fit) => fit.unitId),
    detail: measured.map((fit) => fit.message).join(' '),
    facts: `Need${one ? 's' : ''} ${one ? '' : 'up to '}${mm(worst.neededMm!)} · has ${mm(worst.availableMm!)} · ${mm(short)} short`,
    gauge: { hasMm: worst.availableMm!, needsMm: worst.neededMm! },
    affected: null,
    ceiling: { unitId: null, terminalIds: measured.map((fit) => fit.unitId), soffitMm: worst.structureMm!, neededSoffitMm: worst.structureMm! + short, floorAtTerminals: true },
  };
}

/** Words that start what a sentence tells the user to do. */
const IMPERATIVE_WORDS = 'move|space|turn|give|allow|raise|lower|tick|untick|add|choose|enter|share|try|route|delete|use|split|put|fit|open|assign|hang|re-route|select|dedicate|connect|remove|reduce|set|keep|replace|check|place|enlarge';
const IMPERATIVE = new RegExp(`^(${IMPERATIVE_WORDS})\\b`, 'i');
/** Where one sentence says why and then, after a colon or a dash, what to do ("...first turn: move the nearest terminal..."). */
const THEN_DO = new RegExp(`(?::|\\s[\u2014-])\\s+(?=(${IMPERATIVE_WORDS})\\b)`, 'i');

/**
 * The engine's own sentence, in its two parts: why (its first sentence, the "no buildable layout" opening dropped) and
 * what to do (the first sentence after it that tells the user to do something), each short. Where no plain reason is
 * known the card says this, never a guess.
 */
export function engineWords(message: string): { reason: string; todo: string | null } {
  const text = message.replace(/^No buildable (?:round )?layout for these terminals[:.;]?\s*/i, '').trim();
  if (!text) return { reason: '', todo: null };
  // (Its sentences and the clauses after a semicolon: "...within about 4 m); try Trunk.")
  const sentences = text.split(/(?<=[.;])\s+/).map((sentence) => sentence.trim().replace(/[.;]$/, '')).filter(Boolean);
  const [head = text, ...rest] = sentences;
  let first = head;
  let todo = rest.find((sentence) => IMPERATIVE.test(sentence)) ?? null;
  if (!todo) {
    // Why and what to do in one sentence: split where it turns to telling the user.
    const at = first.search(THEN_DO);
    if (at > 0) {
      todo = first.slice(at).replace(/^(?::|\s[\u2014-])\s+/, '');
      first = first.slice(0, at);
    }
  }
  if (todo) todo = todo.charAt(0).toUpperCase() + todo.slice(1);
  const short = (sentence: string, limit: number) => (sentence.length > limit ? `${sentence.slice(0, limit - 1).replace(/[\s,;:]+\S*$/, '')}…` : sentence);
  const lead = first.replace(/^([A-Z][\w-]*(?:, [A-Z][\w-]*)*): /, '$1 · ');
  // (A sentence opening with a word, not a tag or a model, goes on after the label: its first letter small.)
  const reason = /^[A-Z][a-z]/.test(lead) ? lead.charAt(0).toLowerCase() + lead.slice(1) : lead;
  return { reason: short(reason, 110), todo: todo ? `${short(todo, 120)}.` : null };
}

/** What to do about what the engine says without saying what to do. */
const WHAT_TO_DO: ReadonlyArray<[RegExp, string]> = [
  [/no crossover fits/i, 'Deepen the void, or move the duct in its way.'],
  [/no runout position|no branch from the main reaches|side of the split serves nothing/i, 'Move those diffusers clear of what is round them, or nearer the main.'],
  [/cannot be run in this void/i, 'Raise the slab or roof, or lower the ceiling.'],
];

/** Why a drain is not laid, and what to do: the causes known by name, else the planner's own sentence. */
function drainReason(text: string, pumpWouldHelp: boolean): { reason: string; todo: string } {
  const short = "its drain can't fall far enough";
  if (pumpWouldHelp) return { reason: short, todo: 'Fit a drain pump, or put a gully nearer.' };
  if (/unobstructed connection/i.test(text)) return { reason: 'something blocks its drain outlet', todo: 'Move what is under its drain outlet, or the unit.' };
  if (/riser position/i.test(text)) return { reason: 'no room beside it for its drain to drop', todo: 'Move the unit away from what is round it.' };
  if (/mm of fall|not enough fall|cannot fall/i.test(text)) return { reason: short, todo: 'Put a gully nearer, or raise the unit.' };
  if (/capacity limit/i.test(text)) return { reason: 'its drain point takes no more drains', todo: 'Add another floor gully.' };
  if (!text || /no plan route|network infeasible/i.test(text)) return { reason: 'no drain route reaches a gully', todo: 'Add a floor gully nearer it.' };
  const said = engineWords(text);
  return { reason: said.reason, todo: said.todo ?? 'Add a floor gully nearer it.' };
}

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
  // (A search the time allowed cut short says so before naming terminals no duct reached: their zones may only have
  // run out of time, and with more of it the search may yet reach them.)
  const outOfTime = (unit.diagnostics ?? []).some((issue) => /time allowed ran out/i.test(issue.message));
  if (outOfTime) return { reason: 'the search ran out of time', todo: 'Allow it more time (Route defaults, Time per unit), then route again.', markIds: mark([]) };
  const stranded = named('stranded');
  if (stranded.length) return { reason: `no duct can reach ${names(stranded.map(labelOf))}`, todo: `Move ${names(stranded.map(labelOf))} nearer the unit, clear of walls and other bodies.`, markIds: mark(stranded) };
  const codes = new Set(errors.map((issue) => issue.code));
  if (codes.has('DU_AUTO_ESP') || errors.some((issue) => /fan|external static|pressure/i.test(issue.message))) {
    return { reason: "its fan can't push the air that far", todo: 'Move the unit nearer the middle of its diffusers, or split them between two units.', markIds: mark([]) };
  }
  if (codes.has('DU_AUTO_WALL')) return { reason: 'its ducts would have to cross a wall', todo: 'Move the unit into the room its diffusers are in.', markIds: mark([]) };
  if (codes.has('DU_CLASH')) return { reason: 'its ducts would run into something', todo: 'Move what is in the way, or the unit.', markIds: mark([]) };
  if (codes.has('DU_AUTO_DOUBLE_BACK')) return { reason: 'its ducts would loop back to a diffuser', todo: 'Turn the unit, or move that diffuser.', markIds: mark([]) };
  if (codes.has('DU_AUTO_NO_DATA')) return { reason: 'the unit has no fan data', todo: "Choose the unit's model in its settings.", markIds: mark([]) };
  if (codes.has('DU_AUTO_OCCUPIED')) return { reason: 'its collar already has a duct', todo: 'Tick Rebuild existing (Route defaults), or delete that duct, then route again.', markIds: mark([]) };
  const noPort = errors.find((issue) => issue.code === 'DU_AUTO_NO_PORT');
  const collar = noPort?.message.match(/has no (supply|return) collar/i);
  if (collar) {
    const service = collar[1]!.toLowerCase();
    return { reason: engineWords(noPort!.message).reason, todo: `Untick ${service} ducts for it, or choose a model with a ${service} collar.`, markIds: mark([]) };
  }
  if (noPort) {
    const words = engineWords(noPort.message);
    const gone = /not in the drawing/i.test(noPort.message);
    return { reason: words.reason, todo: words.todo ?? (gone ? 'Route again.' : 'Give its collar more room (a deeper void), or move the unit.'), markIds: mark([]) };
  }
  const count = unit.terminalIds?.length ?? 0;
  if (!count) return { reason: 'no diffusers assigned to it', todo: 'Assign diffusers to it (its air system).', markIds: mark([]) };
  // What the run itself says, in its own words: never a guess. Its errors first; where they only say "no buildable
  // layout", what its search found failed most often (its DU_AUTO_WHY sentences); then its notes.
  const why = (unit.diagnostics ?? []).filter((issue) => issue.code === 'DU_AUTO_WHY').map((issue) => issue.message);
  const messages = [...errors.filter((issue) => issue.code !== 'DU_TERMINAL_VELOCITY').map((issue) => issue.message), ...why, ...unit.notes];
  const message = messages.find((text) => engineWords(text).reason);
  if (message) {
    const said = engineWords(message);
    const todo = said.todo ?? WHAT_TO_DO.find(([known]) => known.test(message))?.[1] ?? why.map((text) => engineWords(text).todo).find(Boolean)
      ?? 'Route again; if it repeats, open Details.';
    return { reason: said.reason, todo, markIds: mark([]) };
  }
  return { reason: `no duct layout found for its ${count} diffuser${count === 1 ? '' : 's'}`, todo: 'Route again; if it repeats, open Details.', markIds: mark([]) };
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
  const tagOf = (id: string) => { const tag = byId.get(id)?.properties?.airSystemTag; return typeof tag === 'string' && tag ? tag : null; };
  const labelOf = (id: string) => ductUnits.get(id)?.tag || tagOf(id) || byId.get(id)?.label || byId.get(id)?.modelLabel || 'a unit';
  const out: PlainProblem[] = [];

  for (const unit of result.ducts?.units ?? []) {
    if (unit.status === 'designed') continue;
    if (unit.ceiling) {
      out.push(ceilingRow(unit, unit.ceiling, byId, labelOf(unit.unitId)));
      continue;
    }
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
      const said = drainReason(text, Boolean(unit.pumpWouldHelp));
      out.push({ key: `drain:${unit.unitId}`, unitId: unit.unitId, label: labelOf(unit.unitId), what: 'drain', ...said, markIds: [unit.unitId], detail: text || null });
    }
  }

  // Units and terminals the void cannot take where they are, none of a void row above (it says them already).
  const said = new Set(out.flatMap((problem) => (problem.ceiling ? problem.markIds : [])));
  const fits = fitRow((result.ceilingFits ?? []).filter((fit) => !said.has(fit.unitId)), byId);
  if (fits) out.push(fits);

  const unserved = unassignedTerminals(result);
  if (unserved.length) {
    out.push({ key: 'terminals:unserved', unitId: null, label: 'Diffusers', what: 'terminals',
      reason: `${unserved.length} ${unserved.length === 1 ? 'has' : 'have'} no unit to serve ${unserved.length === 1 ? 'it' : 'them'}`,
      todo: 'Assign them to a unit (its air system).', markIds: [...unserved], detail: null });
  }

  // Terminals left without because their unit's collar already has a duct (Rebuild existing off).
  for (const entry of result.ducts?.busyCollars ?? []) {
    const left = entry.terminalIds.flatMap((id) => { const element = byId.get(id); return element ? [element] : []; });
    const locked = ductsOffCollar(scene, entry.unitId, entry.portId).removeIds.some((id) => isLockedElement(byId.get(id)));
    out.push({
      key: `occupied:${entry.unitId}:${entry.service}`, unitId: entry.unitId, label: labelOf(entry.unitId), what: 'ducts',
      reason: locked ? `its ${entry.service} collar has a locked duct` : `its ${entry.service} collar already has a duct`,
      facts: `${left.length ? terminalsCounted(left) : counted(entry.terminalIds.length, 'terminal')} not connected`,
      todo: locked ? 'Connect them by hand, or unlock that duct so a fix can replace it.'
        : 'Rebuild its ducts (tick Rebuild existing in Route defaults), or connect them by hand.',
      markIds: [entry.unitId, ...entry.terminalIds],
      detail: (result.ducts?.issues ?? []).find((issue) => /already ha(s|ve) a duct/.test(issue)) ?? null,
    });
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

/** A unit laid with its main squeezed by the ceiling void: faster than the trunk limit off its collar (a check, not a problem). */
export interface SqueezedMain {
  unitId: string;
  label: string;
  /** What its run says (the void, the flow, the speed and the section). */
  message: string;
  /** Its straights sized at the most the void and the aspect limit allow (the plan glows them amber). */
  runIds: string[];
}

/** The units laid whose main the void squeezes (their run's DU_AUTO_TRUNK_VELOCITY), with the straights it capped. */
export function squeezedMains(result: UnifiedAutoRouteResult, scene: readonly HvacElement[]): SqueezedMain[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  return (result.ducts?.units ?? []).flatMap((unit) => {
    if (unit.status !== 'designed') return [];
    const fast = (unit.diagnostics ?? []).filter((issue) => issue.code === 'DU_AUTO_TRUNK_VELOCITY');
    if (!fast.length) return [];
    const runIds = [...new Set((unit.diagnostics ?? []).flatMap((issue) => (issue.code === 'DU_SIZE_CAPPED' && issue.runId ? [issue.runId] : [])))];
    const label = unit.tag || byId.get(unit.unitId)?.label || unit.unitLabel;
    return [{ unitId: unit.unitId, label, message: fast.map((issue) => issue.message).join(' '), runIds }];
  });
}

/** Where a problem is on the plan: the centre of each element it rings. */
export function problemPoints(problem: PlainProblem, scene: readonly HvacElement[]): Point2D[] {
  const byId = new Map(scene.map((element) => [element.id, element]));
  return problem.markIds.flatMap((id) => {
    const element = byId.get(id);
    return element ? [{ x: element.position.x + element.width / 2, y: element.position.y + element.depth / 2 }] : [];
  });
}
