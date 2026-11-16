// The Auto duct card designs under the building as Auto route does (16 November 2026). A rooftop unit's ducts come down
// through the roof slab into the ceiling void below it; the card read the project's own soffit (none set) and had no
// building, so it found no layout where Auto route found one. Now: the building's soffit and void in every card step,
// and a preview made for one building is not applied to another.
import { afterEach, describe, expect, it } from 'vitest';

import { useSmartDrawingStore } from '../../../../store';
import { getActivePipeRoutingSettings } from '../pipeRoutingSettings';

import { generateAutoDuctPreview } from './ductAutoController';
import { drawRooftopHall, request, roof, ROOF_TOP_MM, SOFFIT_MM } from './ductAutoPreviewBuilding.fixture';
import { useDuctAutoPreviewStore } from './ductAutoPreviewStore';
import { readDuctRunSpec } from './ductTypes';

afterEach(() => {
  useDuctAutoPreviewStore.getState().clear();
});

describe('the Auto duct card under a roof slab', () => {
  it('designs a rooftop unit\'s ducts down through the roof, every run in the void under the soffit', { timeout: 300_000 }, async () => {
    drawRooftopHall();
    await generateAutoDuctPreview(request);
    const preview = useDuctAutoPreviewStore.getState();
    const result = preview.result;
    const errors = result ? [...result.issues, ...result.services.flatMap((service) => service.issues)].filter((issue) => issue.severity === 'error') : [];
    expect(preview.message, preview.message ?? '').toBeNull();
    expect(errors.map((issue) => issue.message)).toEqual([]);
    expect(result!.runs.length).toBeGreaterThan(0);
    // Each service's root comes off its collar on the roof and down through the slab; every other run is in the void,
    // its top under the building's soffit, and the ducts use the void it gives (the project's own settings would have
    // held them under the pipes' default ceiling limit, 900 mm lower).
    const fallbackSoffit = getActivePipeRoutingSettings().ceilingLimitMm;
    expect(fallbackSoffit).toBeLessThan(SOFFIT_MM - 500);
    let highest = -Infinity;
    for (const run of result!.runs) {
      const spec = readDuctRunSpec(run)!;
      if (spec.start.kind === 'unit-port') {
        expect(spec.path[0]!.z, `${run.id} starts at its collar on the roof`).toBeGreaterThan(ROOF_TOP_MM);
        expect(Math.min(...spec.path.map((point) => point.z)), `${run.id} comes down into the void`).toBeLessThan(SOFFIT_MM);
        continue;
      }
      spec.path.forEach((point, index) => {
        const leg = spec.legs[Math.min(index, spec.legs.length - 1)]!;
        const top = point.z + (leg.diameterMm ?? leg.heightMm);
        expect(top, `${run.id} under the soffit`).toBeLessThanOrEqual(SOFFIT_MM);
        highest = Math.max(highest, top);
      });
    }
    expect(highest).toBeGreaterThan(fallbackSoffit);
  });

  it('a preview made for one building is not applied to another: the roof changed, the preview goes', { timeout: 300_000 }, async () => {
    drawRooftopHall();
    await generateAutoDuctPreview(request);
    expect(useDuctAutoPreviewStore.getState().result).not.toBeNull();
    useSmartDrawingStore.setState({ buildingParts: [roof(ROOF_TOP_MM + 300)] } as never);
    const preview = useDuctAutoPreviewStore.getState();
    expect(preview.result).toBeNull();
    expect(preview.message).toMatch(/building changed/);
  });
});
