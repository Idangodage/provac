// Step 2 of the 13 November re-audit: a line from a branch kit to an indoor unit is the unit's own connection size
// (the maker's), the line after the last kit to the furthest unit too; mains are the outdoor unit's; a pipe drawn by hand
// takes the sizes of the port or line it starts from; the checks read the units' connection sizes from the same place.
import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../types';
import { PROJECT_FALLBACK_RULE_PROFILE } from '../../../vrf/rules';
import { validateHvacElementsAsVrf } from '../hooks/useVrfLiveValidation';

import { planAutoRouteNetwork } from './autoRouteNetwork';
import { buildBranchKitInsertion, proposeBranchKit } from './branchKitProposal';
import { DEFAULT_PIPE_ROUTING_SETTINGS, setActivePipeRoutingSettings } from './pipeRoutingSettings';
import { drawnLineSizes, portLineSizes, resizedLine, unitLineSizes } from './refrigerantLineSizes';
import { getRefrigerantPipeBundleSnapTargets, resolveRefrigerantPipeSpec } from './refrigerantPipePairModel';
import { isKitToIndoorUnit } from './softCopper';

beforeEach(() => setActivePipeRoutingSettings(DEFAULT_PIPE_ROUTING_SETTINGS));

let serial = 0;
/** A unit from the library, centred on `centre`, as the app places it. */
function place(definitionId: string, centre: Point2D): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.name, supplyZoneRatio: def.supplyZoneRatio ?? 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}) },
  } as HvacElement;
}
const pipesOf = (elements: readonly HvacElement[]) => elements.filter((element) => element.type === 'refrigerant-pipe');
const sizeOf = (element: HvacElement) => resolveRefrigerantPipeSpec(element.properties).pipeDiameterMm;
const lineOf = (element: HvacElement) => resolveRefrigerantPipeSpec(element.properties).lineKind;
const unitAt = (element: HvacElement, outdoor: ReadonlySet<string>) => {
  const spec = resolveRefrigerantPipeSpec(element.properties);
  return [spec.startConnection, spec.endConnection].find((end) => end?.connectionKind === 'unit-port' && !outdoor.has(end.sourceElementId ?? ''))?.sourceElementId;
};

describe('refrigerant line sizes', () => {
  it('reads a unit\'s connection sizes: the maker\'s (FDT28 9.52/6.35, FDU224 19.05/9.52)', () => {
    expect(unitLineSizes(place('vrf-fdt28kxze1', { x: 0, y: 0 }))).toEqual({ gasPipeDiameterMm: 9.52, liquidPipeDiameterMm: 6.35 });
    const fdu = unitLineSizes(place('vrf-fdu224kxze1', { x: 0, y: 0 }))!;
    expect(fdu.gasPipeDiameterMm).toBeCloseTo(19.05, 2);
    expect(fdu.liquidPipeDiameterMm).toBeCloseTo(9.52, 2);
    expect(portLineSizes(null)).toBeNull();
  });

  it('resizes a line, its insulated outside following; the same size changes nothing', () => {
    const line = { id: 'g', type: 'refrigerant-pipe', label: 'g', position: { x: 0, y: 0 }, rotation: 0, width: 1000, depth: 70, height: 70,
      elevation: 2500, mountType: 'ceiling', supplyZoneRatio: 0,
      properties: { lineKind: 'gas', pipeDiameterMm: 19.05, outerDiameterMm: 69.85, insulationThicknessMm: 25.4, nominal_diameter_mm: 19.05,
        routePoints: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] } } as unknown as HvacElement;
    const small = resizedLine(line, 9.52);
    expect(small.properties).toMatchObject({ pipeDiameterMm: 9.52, nominal_diameter_mm: 9.52, outerDiameterMm: 9.52 + 2 * 25.4 });
    expect(resizedLine(line, 19.05)).toBe(line);
  });

  it('a pipe drawn by hand takes its start\'s sizes: an indoor unit\'s connection, the outdoor unit\'s, or the line it continues', () => {
    const cassette = place('vrf-fdt28kxze1', { x: 0, y: 0 });
    const outdoor = place('vrf-fdc280kxze1', { x: 8000, y: 0 });
    const [cassettePort] = getRefrigerantPipeBundleSnapTargets([cassette]);
    const [outdoorPort] = getRefrigerantPipeBundleSnapTargets([outdoor]);
    expect(drawnLineSizes(cassettePort, null, [cassette, outdoor])).toEqual({ gasPipeDiameterMm: 9.52, liquidPipeDiameterMm: 6.35 });
    const outdoorSizes = unitLineSizes(outdoor)!;
    expect(drawnLineSizes(outdoorPort, null, [cassette, outdoor])).toEqual(outdoorSizes);
    // Outdoor to indoor directly: a main from one to the other, the larger of the two.
    expect(drawnLineSizes(outdoorPort, cassettePort, [cassette, outdoor])).toEqual({
      gasPipeDiameterMm: Math.max(9.52, outdoorSizes.gasPipeDiameterMm), liquidPipeDiameterMm: Math.max(6.35, outdoorSizes.liquidPipeDiameterMm) });
    expect(drawnLineSizes(null, null, [cassette, outdoor])).toEqual({});
  });

  it('Auto route: each line from a kit to an FDT28 is 9.52/6.35, the furthest unit\'s too; the mains the outdoor unit\'s; no reducer asked at a unit', async () => {
    const outdoor = place('vrf-fdc280kxze1', { x: -3000, y: 4000 });
    const units = [place('vrf-fdt28kxze1', { x: 2000, y: 2000 }), place('vrf-fdt28kxze1', { x: 7000, y: 2000 }), place('vrf-fdt28kxze1', { x: 2000, y: 7000 })];
    const scene = [outdoor, ...units];
    const result = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    expect(result.complete, result.issues.join(' | ')).toBe(true);
    const outdoorIds = new Set([outdoor.id]);
    const pipes = pipesOf(result.elementsToAdd);
    const branches = pipes.filter((pipe) => isKitToIndoorUnit(pipe.properties, outdoorIds));
    expect(branches).toHaveLength(2 * units.length);
    for (const branch of branches) expect(sizeOf(branch)).toBeCloseTo(lineOf(branch) === 'gas' ? 9.52 : 6.35, 2);
    const mainSizes = unitLineSizes(outdoor)!;
    for (const main of pipes.filter((pipe) => !isKitToIndoorUnit(pipe.properties, outdoorIds))) {
      expect(sizeOf(main)).toBeCloseTo(lineOf(main) === 'gas' ? mainSizes.gasPipeDiameterMm : mainSizes.liquidPipeDiameterMm, 2);
    }
    const report = validateHvacElementsAsVrf([...scene, ...result.elementsToAdd], PROJECT_FALLBACK_RULE_PROFILE, DEFAULT_PIPE_ROUTING_SETTINGS);
    // (Every line meets a connection of its own size: no reducer asked anywhere.)
    expect(report.issues.filter((issue) => issue.code === 'diameter-mismatch').map((issue) => issue.entityId)).toEqual([]);
  }, 300_000);

  it('a unit joined by hand: its connection is the unit\'s size; the line it splits to another unit is that unit\'s, a main stays the main\'s', async () => {
    const outdoor = place('vrf-fdc280kxze1', { x: -3000, y: 4000 });
    const first = [place('vrf-fdt28kxze1', { x: 2000, y: 2000 }), place('vrf-fdt28kxze1', { x: 7000, y: 2000 })];
    const scene = [outdoor, ...first];
    const network = await planAutoRouteNetwork(scene, { settings: DEFAULT_PIPE_ROUTING_SETTINGS, objective: 'balanced' });
    const joined = place('vrf-fdt28kxze1', { x: 4500, y: 6500 });
    const drawn = [...scene, ...network.elementsToAdd, joined];
    const port = getRefrigerantPipeBundleSnapTargets([joined])[0]!;
    const outdoorIds = new Set([outdoor.id]);
    let checked = false;
    for (const pipe of pipesOf(drawn)) {
      for (const point of (pipe.properties.routePoints as Point2D[]).slice(1, -1)) {
        const proposal = proposeBranchKit(drawn, port, point);
        if (!proposal || proposal.validity === 'invalid') continue;
        const insertion = buildBranchKitInsertion(proposal, port, drawn);
        if (!insertion) continue;
        for (const line of pipesOf(insertion.elementsToAdd)) {
          const unit = unitAt(line, outdoorIds);
          if (unit && isKitToIndoorUnit(line.properties, outdoorIds)) {
            expect(sizeOf(line), line.id).toBeCloseTo(lineOf(line) === 'gas' ? 9.52 : 6.35, 2);
          } else {
            // (A main, as Auto route laid it: the outdoor unit's size, never shrunk; a branch the kit split, now a main
            // between two kits, is the size of the main feeding them.)
            const sizes = unitLineSizes(outdoor)!;
            expect(sizeOf(line), line.id).toBeCloseTo(lineOf(line) === 'gas' ? sizes.gasPipeDiameterMm : sizes.liquidPipeDiameterMm, 2);
          }
        }
        checked = true;
        break;
      }
      if (checked) break;
    }
    expect(checked).toBe(true);
  }, 300_000);
});
