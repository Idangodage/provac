// The user's room (18 November 2026), as proof of mains that turn: a Carrier 50TJM-34 (15,294 m³/h) on the roof in the
// middle of a 29.8 x 20.4 m room, and 24 square diffusers placed for it along three walls (seven down the left, eleven
// along the bottom, six down the right; none along the top), as read off the user's screenshot. Straight mains could
// not serve it (Auto route searched for minutes and said "No valid layout found for 24 terminals"): each side wall's
// column would hang as one zone 13 m off a main's end. Now: split ahead of the unit's drop through the roof, each
// main turning up its side wall, every diffuser served, nothing through anything, in a minute or so. Since 23 November
// the whole layout searched at once stands in for those mains here: it has fewer faults and costs less (the user:
// "allow fewer faults"; docs/hvac-route-quality.md).
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { planAutoRouteDucts } from './ductAutoRoute';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { findDuctClashes } from './ductVolumes';
import { withReplaced } from './optimizer/designTree';
import type * as LayoutSearch from './optimizer/layoutSearch';

/** The whole-layout search finds nothing while set: what is then laid is the zoned designs' own. */
const search = vi.hoisted(() => ({ findsNothing: false }));
vi.mock('./optimizer/layoutSearch', async (importOriginal) => {
  const real = await importOriginal<typeof LayoutSearch>();
  return {
    ...real,
    searchLayouts: (...args: Parameters<typeof real.searchLayouts>) => (search.findsNothing ? { layouts: [], timeLimited: false, worked: null } : real.searchLayouts(...args)),
  };
});

const W = 29800;
const H = 20400;
const settings = resolveDuctSettings({ soffitMm: 3800 });
const room = { id: 'room', name: 'Room', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };
/** Read off the screenshot: 43.67 mm a pixel, the room's corner at pixel (203, 229). */
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 203) * 43.67), y: Math.round((py - 229) * 43.67) });
const DIFFUSERS: Array<[number, number]> = [
  [258, 286], [250, 320], [245, 361], [245, 408], [246, 457], [245, 521], [245, 573],
  [238, 642], [297, 644], [354, 646], [418, 644], [480, 644], [552, 639], [601, 643], [669, 642], [730, 646], [800, 647], [856, 650],
  [847, 290], [848, 349], [845, 406], [845, 461], [843, 525], [855, 584],
];

function theRoom(): HvacElement[] {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === '50TJM-34')!;
  const centre = at([542, 477]);
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4000, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  const diffusers = DIFFUSERS.map((px, index): HvacElement => {
    const spec = typicalTerminalSpec('square-4way', 250);
    const envelope = terminalEnvelope(spec);
    const c = at(px);
    return {
      id: `sd${index + 1}`, type: 'diffuser', position: { x: c.x - envelope.widthMm / 2, y: c.y - envelope.depthMm / 2 },
      rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
      label: `SAD-${index + 1}`, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'pk' } },
    } as HvacElement;
  });
  return [unit, ...diffusers];
}

const routeTheRoom = (scene: HvacElement[]) => planAutoRouteDucts(scene, { supply: true, return: true }, {
  settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...room, designCriteria: null }],
} as Parameters<typeof planAutoRouteDucts>[2]);

describe("the user's room: a rooftop unit in the middle, 24 diffusers along three walls", () => {
  it('with no whole layout found: laid with mains that turn up the side walls, every diffuser served once, nothing through anything, within the fan', { timeout: 600_000 }, () => {
    const scene = theRoom();
    const started = Date.now();
    search.findsNothing = true;
    let result: ReturnType<typeof planAutoRouteDucts>;
    try {
      result = routeTheRoom(scene);
    } finally {
      search.findsNothing = false;
    }
    const seconds = (Date.now() - started) / 1000;
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.filter((note) => !/neck at/.test(note)).slice(0, 4).join(' | ')).toBe('designed');
    expect(entry.services[0]!.layout).toMatch(/^Zoned split main \+ branches, turning at the ends \(\d+ zones\)/);
    expect(entry.notes.some((note) => /^24 terminals in \d+ zones off 2 mains split at the collar, each turning at its end along a long row of terminals across it/.test(note))).toBe(true);
    // Every diffuser served, once.
    const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
    const diffusers = scene.filter((element) => element.type === 'diffuser').map((element) => element.id);
    expect([...new Set(ends)].sort()).toEqual([...diffusers].sort());
    expect(ends).toHaveLength(diffusers.length);
    // Nothing through anything, as applied.
    const applied = [...withReplaced(scene, result.terminalUpdates), ...result.elementsToAdd];
    expect(findDuctClashes(applied, settings, []).filter((clash) => clash.kind === 'duct' || clash.kind === 'self')).toEqual([]);
    // Within the fan's pressure; no diffuser said to double back on the run off the unit, where the U turns back
    // along the side walls by design (a zone's own branch still says so: warnings a large service keeps).
    expect(entry.requiredEspPa!).toBeLessThanOrEqual(entry.maxEspPa!);
    const offUnit = new Set(result.elementsToAdd.filter((run) => readDuctRunSpec(run)?.start.kind === 'unit-port').map((run) => run.id));
    expect(offUnit.size).toBe(1);
    expect((entry.diagnostics ?? []).filter((issue) => issue.code === 'DU_AUTO_DOUBLE_BACK' && offUnit.has(issue.runId ?? ''))).toEqual([]);
    expect((entry.diagnostics ?? []).filter((issue) => issue.severity === 'error')).toEqual([]);
    console.log(`The room: ${result.elementsToAdd.length} runs in ${seconds.toFixed(0)} s, ${Math.round(entry.requiredEspPa!)} Pa of ${entry.maxEspPa} Pa.`);
  });

  // No layout reaches every diffuser here without doubling back (seven are behind the unit), so none is free of faults;
  // the whole layout's 11 of the layout's own against those mains' 32, and 8,763 against 11,756 on the saved drawing.
  it('the whole layout with fewer faults stands in: every diffuser served once, nothing through anything, no error, said why', { timeout: 600_000 }, () => {
    const scene = theRoom();
    const result = routeTheRoom(scene);
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.filter((note) => !/neck at/.test(note)).slice(0, 4).join(' | ')).toBe('designed');
    expect(entry.services[0]!.layout).toMatch(/^Whole layout: main across the collar, \d+ branches/);
    const fewer = (entry.diagnostics ?? []).find((issue) => issue.code === 'DU_AUTO_LAYOUT_FEWER');
    const [, has, had] = /Not free of faults: (\d+), where the route it replaces had (\d+)\./.exec(fewer?.message ?? '') ?? [];
    expect(Number(has)).toBeGreaterThan(0);
    expect(Number(has)).toBeLessThan(Number(had));
    // Said on the unit's card.
    expect(entry.notes.some((note) => /Not free of faults/.test(note))).toBe(true);
    const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
    const diffusers = scene.filter((element) => element.type === 'diffuser').map((element) => element.id);
    expect([...new Set(ends)].sort()).toEqual([...diffusers].sort());
    expect(ends).toHaveLength(diffusers.length);
    const applied = [...withReplaced(scene, result.terminalUpdates), ...result.elementsToAdd];
    expect(findDuctClashes(applied, settings, [])).toEqual([]);
    expect(entry.requiredEspPa!).toBeLessThanOrEqual(entry.maxEspPa!);
    expect((entry.diagnostics ?? []).filter((issue) => issue.severity === 'error')).toEqual([]);
  });
});
