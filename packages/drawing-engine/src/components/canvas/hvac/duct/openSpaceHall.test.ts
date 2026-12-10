// The user's "Open Space 1" (18 November 2026), as proof: a 62.3 x 39.8 m hall (2481.5 m²), a down-flow 50 RT rooftop
// unit (a Trane IntelliPak-50 on its curb, its supply and return openings 4.9 m apart) on the roof over it, and 60
// square diffusers placed in front of it, no return grilles; the project's criteria (an open-plan office, RC 40), as
// read off the user's screenshot. Auto route had a whole design (23 zones) and laid nothing: two branches' first legs
// were short for their elbows (the sizing gave their first sections more than the narrowest the zone was routed for),
// and each main's first take-off overlapped the split off the connection (a divided-flow Y off its 1765 mm section
// reaching further out than the bullhead it was planned as). Now it is laid.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { routeShapeStats } from '../__fixtures__/routeShapeStats';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { planAutoRouteDucts } from './ductAutoRoute';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { getDuctRunPlan } from './ductFabricationPlanner';
import { resolveDuctSettings } from './ductSettings';
import { getDuctSupportPlan } from './ductSupports';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { findDuctClashes } from './ductVolumes';
import { withReplaced } from './optimizer/designTree';

const settings = resolveDuctSettings({ soffitMm: 3800, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) });
/** Read off the screenshot: 55.8 mm a pixel, the drawing's origin at pixel (9.6, 118). */
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 9.6) * 55.8), y: Math.round((py - 118) * 55.8) });
const room = { id: 'room', name: 'Open Space 1', vertices: [{ x: 1700, y: 2600 }, { x: 64000, y: 2600 }, { x: 64000, y: 42500 }, { x: 1700, y: 42500 }] };
const DIFFUSERS: Array<[number, number]> = [
  [246, 425], [153, 477], [299, 484], [406, 468], [520, 463], [720, 464], [807, 464], [915, 484], [1000, 504], [1091, 511],
  [108, 563], [197, 555], [324, 550], [408, 540], [535, 541], [807, 547], [882, 559], [1011, 579], [1105, 573],
  [120, 618], [175, 622], [262, 630], [318, 630], [391, 630], [506, 639], [594, 653], [675, 661], [738, 669], [824, 674], [889, 661], [965, 661], [1029, 668], [1105, 658],
  [86, 713], [181, 700], [260, 714], [372, 714], [475, 723], [553, 713], [640, 718], [726, 726], [800, 744], [868, 738], [947, 749], [1035, 746], [1096, 733],
  [91, 805], [180, 799], [267, 792], [347, 779], [412, 781], [485, 783], [563, 793], [630, 790], [701, 803], [817, 807], [880, 814], [958, 812], [1019, 818], [1101, 810],
];

function theHall(): HvacElement[] {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
  // Its supply opening (local y +298 on the 32 ft 10.5 in casing) at the screenshot's SA mark; the roof's top at 4000.
  const sa = at([594, 493]);
  const unit = upgradePackagedSupport({
    id: 'rtu', type: 'packaged-ac', category: 'packaged-unit', position: { x: sa.x - definition.widthMm / 2, y: sa.y - 298 - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4000 + 357, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  const diffusers = DIFFUSERS.map((px, index): HvacElement => {
    const spec = typicalTerminalSpec('square-4way', 300);
    const envelope = terminalEnvelope(spec);
    const c = at(px);
    return {
      id: `sd${index + 1}`, type: 'diffuser', position: { x: c.x - envelope.widthMm / 2, y: c.y - envelope.depthMm / 2 },
      rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
      label: `SAD-${index + 1}`, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'rtu' } },
    } as HvacElement;
  });
  return [unit, ...diffusers];
}

/** The hall through Auto route once, for every check below. */
let laid: { scene: HvacElement[]; result: ReturnType<typeof planAutoRouteDucts> } | null = null;
function laidOut() {
  if (!laid) {
    const scene = theHall();
    laid = {
      scene,
      result: planAutoRouteDucts(scene, { supply: true, return: true }, {
        settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...room, designCriteria: null }],
      } as Parameters<typeof planAutoRouteDucts>[2]),
    };
  }
  return laid;
}

describe("the user's Open Space 1: a 50 RT rooftop unit and 60 diffusers in front of it", () => {
  it('laid: every diffuser served once, nothing through anything, no error, within the fan', { timeout: 900_000 }, () => {
    const { scene, result } = laidOut();
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.filter((note) => !/ neck at /.test(note)).slice(0, 4).join(' | ')).toBe('designed');
    expect(entry.services[0]!.layout).toMatch(/^Zoned split main \+ branches \(\d+ zones\)/);
    const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
    const diffusers = scene.filter((element) => element.type === 'diffuser').map((element) => element.id);
    expect([...new Set(ends)].sort()).toEqual([...diffusers].sort());
    expect(ends).toHaveLength(diffusers.length);
    const applied = [...withReplaced(scene, result.terminalUpdates), ...result.elementsToAdd];
    expect(findDuctClashes(applied, settings, []).filter((clash) => clash.kind === 'duct' || clash.kind === 'self')).toEqual([]);
    expect((entry.diagnostics ?? []).filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(entry.requiredEspPa!).toBeLessThanOrEqual(entry.maxEspPa!);
  });

  // The user's 27 November hall (docs/hvac-duct-shape.md): the finished design tidied, a diffuser its duct came round
  // to from behind fed again from the duct beside it, its inlet turned to face it (8 were reached so here; 5 are left,
  // fed by a split or with no cleaner way in from a duct close by).
  it('diffusers fed from behind their inlet fed again from the duct beside them', { timeout: 900_000 }, () => {
    const entry = laidOut().result.units[0]!;
    const behind = (entry.diagnostics ?? []).filter((issue) => issue.code === 'DU_TERMINAL_APPROACH');
    expect(behind.length).toBeLessThanOrEqual(5);
  });

  // The same: its sideways steps made at an angle beside take-offs too, and diffusers its duct made a U-turn to reach
  // fed again from the duct beside them (17 square steps, 2 at an angle and 14 U-turns before).
  it('its sideways steps at an angle, fewer U-turns', { timeout: 900_000 }, () => {
    const { result } = laidOut();
    const shape = routeShapeStats(result.elementsToAdd.flatMap((run) => { const spec = readDuctRunSpec(run); return spec ? [spec] : []; }));
    expect(shape.squareSteps).toBeLessThanOrEqual(9);
    // (8 since 9 December 2026, one sideways step fewer with no square one more; 9 since its splits are smooth Ys,
    // 6 December 2026; 10 with bullhead tees.)
    expect(shape.angledSteps).toBeGreaterThanOrEqual(8);
    // (8 since 9 December 2026, 7 before: the sizing prices a split as the realiser builds it, smooth Ys wherever a
    // design with them can be sized, and one zone's branch now ends in a C round its diffusers. Its whole design is the
    // better for it: all ten splits smooth Ys, 43,077 over its life at 114 Pa, where it was 52,631 at 209 Pa with four
    // tees, and 45,272 at 113 Pa with tees throughout.)
    expect(shape.uTurns).toBeLessThanOrEqual(8);
  });

  // The same: a branch cut back is long enough to hang past its last take-off, and a diffuser is fed again from a
  // branch no harder to hang than the duct it replaces (the hangers the review cannot place: 15 before the tidy pass).
  it('no hanger it cannot have more than before', { timeout: 900_000 }, () => {
    const { scene, result } = laidOut();
    const applied = [...withReplaced(scene, result.terminalUpdates), ...result.elementsToAdd];
    const unhung = result.elementsToAdd.reduce((sum, run) => {
      const plan = getDuctRunPlan(run, applied, settings);
      return sum + (plan ? getDuctSupportPlan(plan, applied, settings).issues.filter((issue) => issue.severity !== 'info').length : 0);
    }, 0);
    // (No more than with bullhead tees, 10: 7 since 9 December 2026. With smooth Ys there were 19: six of their zones'
    // take-off branches were a collar, a damper and a make-up straight of 25–50 mm before the flex, too short to take a
    // hanger, and are now carried by their parent duct as a collar and damper alone always were. Every one of them is a
    // support-rule warning, not an error.)
    expect(unhung).toBeLessThanOrEqual(10);
  });
});
