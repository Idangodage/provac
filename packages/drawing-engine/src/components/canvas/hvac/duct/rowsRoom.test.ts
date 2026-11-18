// The user's second room (18 November 2026), as proof: the same 29.8 x 20.4 m room, a Daikin UATQ180 (11,892 m³/h) on
// the roof in the middle, its supply and return openings side by side on its front, 20 square diffusers in rows across
// the room behind it and 18 egg-crate return grilles in front of it, all placed for it; the project's criteria (an
// open-plan office, RC 40), as read off the user's screenshot. Auto route laid nothing ("No viable duct layout"): the
// supply went on out in front and came back round the unit to every diffuser, across the return's ducts, and a main
// ran right over a diffuser. Now the supply's drop turns back under the unit, its mains keep off every terminal, and
// both services are laid.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { planAutoRouteDucts } from './ductAutoRoute';
import { designCriteriaSettings, RECOMMENDED_DESIGN_CRITERIA } from './ductDesignCriteria';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { readDuctRunSpec } from './ductTypes';
import { findDuctClashes } from './ductVolumes';
import { withReplaced } from './optimizer/designTree';

const W = 29800;
const H = 20400;
const settings = resolveDuctSettings({ soffitMm: 3800, ...designCriteriaSettings(RECOMMENDED_DESIGN_CRITERIA) });
const room = { id: 'room', name: 'Room', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };
/** Read off the screenshot: 43.16 mm a pixel across, 43.5 down, the room's corner at pixel (125, 231). */
const at = ([px, py]: [number, number]): Point2D => ({ x: Math.round((px - 125) * 43.16), y: Math.round((py - 231) * 43.5) });
const SUPPLY: Array<[number, number]> = [
  [185, 277], [310, 277], [420, 279], [563, 283], [688, 287], [777, 288],
  [172, 347], [252, 343], [377, 348], [488, 342], [569, 344], [633, 344], [743, 353],
  [241, 406], [369, 408], [606, 413], [724, 422],
  [194, 457], [307, 476], [779, 438],
];
const RETURN: Array<[number, number]> = [
  [759, 530], [194, 585], [260, 594], [345, 596], [407, 591], [570, 596], [669, 596], [775, 589], [486, 623], [490, 674],
  [171, 657], [254, 653], [344, 651], [408, 651], [572, 653], [638, 653], [691, 653], [773, 655],
];

function terminal(id: string, label: string, centre: Point2D, kind: DuctTerminalKind): HvacElement {
  const spec = typicalTerminalSpec(kind, 250);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label, supplyZoneRatio: 0.5, roomId: 'room', properties: { terminal: spec, airSystem: { unitId: 'pk' } },
  } as HvacElement;
}

function theRoom(): HvacElement[] {
  const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'UATQ180CGXY1U')!;
  const centre = at([498, 476]);
  const unit = upgradePackagedSupport({
    id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: centre.x - definition.widthMm / 2, y: centre.y - definition.depthMm / 2 },
    rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4000, mountType: 'floor',
    label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', airSystemTag: 'DU-1' },
  } as HvacElement);
  return [
    unit,
    ...SUPPLY.map((px, index) => terminal(`sd${index + 1}`, `SAD-${index + 1}`, at(px), 'square-4way')),
    ...RETURN.map((px, index) => terminal(`rg${index + 1}`, `RAG-${index + 1}`, at(px), 'return-egg-crate')),
  ];
}

describe("the user's second room: a rooftop unit facing away from its diffusers, 20 diffusers and 18 return grilles", () => {
  it('both services laid: every terminal served once, nothing through anything, within the fan', { timeout: 900_000 }, () => {
    const scene = theRoom();
    const result = planAutoRouteDucts(scene, { supply: true, return: true }, {
      settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [], rooms: [{ ...room, designCriteria: null }],
    } as Parameters<typeof planAutoRouteDucts>[2]);
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.filter((note) => !/ neck at /.test(note)).slice(0, 4).join(' | ')).toBe('designed');
    expect(entry.services.map((service) => service.service).sort()).toEqual(['return', 'supply']);
    // Every diffuser and grille served, once.
    const ends = result.elementsToAdd.flatMap((run) => { const end = readDuctRunSpec(run)?.end; return end?.kind === 'terminal' ? [end.terminalId] : []; });
    const terminals = scene.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id);
    expect([...new Set(ends)].sort()).toEqual([...terminals].sort());
    expect(ends).toHaveLength(terminals.length);
    // Nothing through anything, as applied (the supply no longer comes back round the unit across the return).
    const applied = [...withReplaced(scene, result.terminalUpdates), ...result.elementsToAdd];
    expect(findDuctClashes(applied, settings, []).filter((clash) => clash.kind === 'duct' || clash.kind === 'self')).toEqual([]);
    expect(entry.requiredEspPa!).toBeLessThanOrEqual(entry.maxEspPa!);
    // The supply's run off the unit heads back under it once in the void (its terminals are beyond it: -y), the
    // return's on out in front (+y): the first level leg past each drop through the roof.
    const offUnit = result.elementsToAdd.map((run) => readDuctRunSpec(run)!).filter((spec) => spec.start.kind === 'unit-port');
    expect(offUnit).toHaveLength(2);
    const heading = (service: 'supply' | 'return') => {
      const spec = offUnit.find((candidate) => candidate.service === service)!;
      const lead = spec.leadLegs ?? 0;
      return Math.sign(spec.path[lead + 1]!.y - spec.path[lead]!.y);
    };
    expect(heading('supply')).toBe(-1);
    expect(heading('return')).toBe(1);
    expect((entry.diagnostics ?? []).filter((issue) => issue.severity === 'error')).toEqual([]);
  });
});
