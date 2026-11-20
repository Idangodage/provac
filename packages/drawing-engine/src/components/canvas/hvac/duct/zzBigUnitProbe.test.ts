// Scratch (not committed): the user's 17 November hall: a Trane IntelliPak-50 (34,000 m³/h) down-flow on the roof over
// a 31.6 x 21.9 m hall, its 10 + 6 terminals, then the terminals Propose terminals adds; the toolbar's duct design.
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';

import { inspectAutoDuctOptions } from './ductAutoLayout';
import { planAutoRouteDucts } from './ductAutoRoute';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec, type DuctTerminalKind } from './ductTerminals';
import { proposeTerminals } from './ductUnitAdvice';

function terminal(id: string, centre: Point2D, kind: DuctTerminalKind, neck: number): HvacElement {
  const spec = typicalTerminalSpec(kind, neck);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, roomId: 'hall', properties: { terminal: spec },
  } as HvacElement;
}

describe('probe', () => {
  it('IntelliPak-50 over the hall', { timeout: 1_200_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3800, ...(process.env.PROBE_FAST ? { autoMaxVelocityTrunkMs: 8, autoMaxVelocityBranchMs: 6.5, autoMaxVelocityRunoutMs: 4 } : {}) });
    console.log('VELOCITIES', settings.autoMaxVelocityTrunkMs, settings.autoMaxVelocityBranchMs, settings.autoMaxVelocityRunoutMs);
    const definition = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
    const big = process.env.HALL === 'big';
    const W = big ? 62000 : 31600;
    const H = big ? 44000 : 21900;
    const k = big ? 2 : 1;
    const unit = upgradePackagedSupport({
      id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: W / 2 - definition.widthMm / 2, y: H / 2 - definition.depthMm / 2 },
      rotation: 0, width: definition.widthMm, depth: definition.depthMm, height: definition.heightMm, elevation: 4357, mountType: 'floor',
      label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...definition.defaultProperties, packagedStand: 'roof', ...(process.env.PROBE_CEILING ? { returnAir: 'ceiling' } : {}) },
    } as HvacElement);
    const hall = { id: 'hall', name: 'Hall', vertices: [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }] };
    const diffusers = [[3500, 3000], [9500, 3200], [21000, 2800], [28000, 3000], [5500, 15000], [12000, 17000], [20000, 18000], [26000, 16000], [3500, 20000], [28500, 20500]]
      .map(([x, y], index) => terminal(`sd${index + 1}`, { x: x! * k, y: y! * k }, 'square-4way', 200));
    const returns = [[3000, 8000], [9000, 8500], [22000, 9000], [28000, 10000], [27500, 13000], [18000, 15000]]
      .map(([x, y], index) => terminal(`rg${index + 1}`, { x: x! * k, y: y! * k }, 'return-egg-crate', 250));
    let scene: HvacElement[] = [unit, ...diffusers, ...returns];
    if (process.env.PROBE_BIG) {
      // Few large terminals: 12 supply diffusers and 10 return grilles, Ø600 necks (2.8 and 3.3 m/s), in rows.
      const big: HvacElement[] = [];
      [3500, 9500, 22000, 28000].forEach((x, column) => [3500, 10950, 18400].forEach((y, row) => big.push(terminal(`sd${column * 3 + row + 1}`, { x, y }, 'square-4way', 600))));
      [[6500, 3000], [12500, 3000], [19000, 3000], [25000, 3000], [6500, 19000], [12500, 19000], [19000, 19000], [25000, 19000], [3000, 7200], [28600, 7200]]
        .forEach(([x, y], index) => big.push(terminal(`rg${index + 1}`, { x: x!, y: y! }, 'return-egg-crate', 600)));
      scene = [unit, ...big];
    }
    let counter = 0;
    for (const service of process.env.PROBE_BIG ? [] : (['supply', 'return'] as const)) {
      const ids = scene.filter((element) => element.type === 'diffuser' || element.type === 'return-grille').map((element) => element.id);
      const proposal = proposeTerminals(scene, [hall as never], 'pk', ids, service, 33978, settings, () => `new-${(counter += 1)}`);
      console.log('PROPOSAL', service, proposal ? { add: proposal.add.length, updates: proposal.updates.length, neck: proposal.neckMm, total: proposal.total } : null);
      if (!proposal) continue;
      const updates = new Map(proposal.updates.map((update) => [update.id, update]));
      scene = [...scene.map((element) => updates.get(element.id) ?? element), ...proposal.add];
    }
    console.log('TERMINALS', scene.filter((element) => element.type === 'diffuser').length, scene.filter((element) => element.type === 'return-grille').length);
    inspectAutoDuctOptions((ctx, options, failures) => {
      console.log('OPTIONS', ctx.service, options.length, 'failures', failures.length);
      for (const option of options) console.log('  OPT', ctx.service, option.label, 'shape', option.shape, 'errors', option.errors, 'warnings', option.warnings, 'cost', Math.round(option.cost.total), 'esp', Math.round(option.espPa), JSON.stringify(option.issues.filter((issue) => issue.severity === 'error').slice(0, 4).map((issue) => issue.code + ': ' + issue.message)).slice(0, 900));
      const zf = failures.filter((failure) => failure.design.label.startsWith('Zoned'));
      for (const failure of zf.slice(0, 8)) console.log('  FAIL', ctx.service, failure.design.label, failure.stage, JSON.stringify(failure.failure).slice(0, 400));
    });
    const started = Date.now();
    const result = planAutoRouteDucts(scene, { supply: true, return: !process.env.PROBE_SUPPLY_ONLY }, {
      settings, shape: 'rectangular', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing', walls: [],
      rooms: [{ ...hall, designCriteria: null }],
    } as Parameters<typeof planAutoRouteDucts>[2]);
    console.log('SECONDS', Math.round((Date.now() - started) / 1000));
    inspectAutoDuctOptions(null);
    for (const entry of result.units) {
      console.log('UNIT', entry.unitLabel, entry.status, 'runs', entry.runIds.length, 'cost', entry.firstCost, 'esp', entry.requiredEspPa, '/', entry.maxEspPa);
      console.log('ADVICE', JSON.stringify((entry.advice ?? []).map((advice) => advice.kind)), 'RETURN TERMINALS', entry.returnTerminals, 'UPDATES', result.terminalUpdates.length);
      console.log('SERVICES', JSON.stringify(entry.services));
      console.log('NOTES', JSON.stringify(entry.notes).slice(0, 600));
      console.log('CEILING NOTE', entry.notes.find((note) => note.includes('ceiling void')) ?? 'none');
      for (const issue of entry.diagnostics ?? []) if (issue.service === 'return' || issue.code === 'DU_AUTO_ZONED' || issue.code === 'DU_AUTO_NO_LAYOUT') console.log('DIAG', issue.service, issue.severity, issue.code, issue.message.slice(0, 300));
    }
    console.log('ISSUES', JSON.stringify(result.issues ?? []).slice(0, 3000));
    expect(result.units.length).toBe(1);
  });
});
