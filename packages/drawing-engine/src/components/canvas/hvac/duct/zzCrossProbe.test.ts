import { describe, it } from 'vitest';
import type { HvacElement, Point2D } from '../../../../types';
import { resolveUnitAirPorts } from './ductAirPorts';
import { generateAutoDuct, type AutoDuctRequest } from './ductAutoLayout';
import { legNormal } from './ductBranches';
import { resolveDuctSettings } from './ductSettings';
import { terminalEnvelope, typicalTerminalSpec } from './ductTerminals';
import { buildDuctRunElement, readDuctRunSpec } from './ductTypes';

const unit: HvacElement = {
  id: 'fdum', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300,
  elevation: 2400, mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5,
  properties: { modelCode: 'FDUM22KXE6F-W', modelUrl: '/models/vrf/maco-vrf-fdum22kxe6f-w.glb' },
};
const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;
const n = supply.normal;
const t = legNormal(n);
const at = (along: number, across: number): Point2D => ({ x: supply.lip.x + n.x * along + t.x * across, y: supply.lip.y + n.y * along + t.y * across });
const levelZ = supply.lip.z - supply.heightMm / 2;
function diffuser(id: string, centre: Point2D): HvacElement {
  const spec = typicalTerminalSpec('square-4way', 200);
  const envelope = terminalEnvelope(spec);
  const facing = { x: -n.x, y: -n.y };
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: (((Math.atan2(facing.x, -facing.y) * 180) / Math.PI) + 360) % 360, width: envelope.widthMm, depth: envelope.depthMm,
    height: envelope.heightMm, elevation: 1800, mountType: 'ceiling', label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  };
}
const main = { ...buildDuctRunElement({
  version: 1, service: 'return', construction: 'gi-bare', path: [{ ...at(2600, -6000), z: levelZ }, { ...at(2600, 6000), z: levelZ }],
  legs: [{ widthMm: 400, heightMm: 200 }], insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
  start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
}, { id: 'main', label: 'Main' }), id: 'main' } as HvacElement;
const terminals = [diffuser('sd1', at(5000, -1500)), diffuser('sd2', at(5000, 0)), diffuser('sd3', at(5000, 1500))];
const request: AutoDuctRequest = {
  unitId: 'fdum', terminalIds: terminals.map((element) => element.id), fanSpeed: 'hi', layout: 'auto', shape: 'rectangular',
  services: { supply: true, return: false }, rebuildExisting: false,
};
describe('probe', () => {
  it('crossovers off', { timeout: 240_000 }, () => {
    const settings = resolveDuctSettings({ soffitMm: 3000, autoDuctCrossovers: false });
    const result = generateAutoDuct([unit, main, ...terminals], request, settings);
    const design = result.designs[result.selected];
    console.log('DESIGNS', result.designs.map((d) => `${d.label} errors=${d.errors ?? '?'}`).join(' | '));
    console.log('SELECTED', design?.label);
    for (const issue of [...result.issues, ...result.services.flatMap((s) => s.issues)]) console.log('ISSUE', issue.severity, issue.code, issue.message.slice(0, 160));
    const toLocal = (p: { x: number; y: number }) => `(${Math.round((p.x - supply.lip.x) * n.x + (p.y - supply.lip.y) * n.y)},${Math.round((p.x - supply.lip.x) * t.x + (p.y - supply.lip.y) * t.y)})`;
    for (const run of result.runs) { const spec = readDuctRunSpec(run)!; console.log('RUN', run.id, spec.path.map((p) => `${toLocal(p)}z${Math.round(p.z)}`).join(' '), 'legs', spec.legs.map((l) => `${l.widthMm}x${l.heightMm}`).join(',')); }
  });
});
