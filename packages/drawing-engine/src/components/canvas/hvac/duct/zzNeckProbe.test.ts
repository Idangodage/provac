import { describe, it } from 'vitest';
import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D, Room } from '../../../../types';
import { upgradePackagedSupport } from '../packaged/packagedPlacement';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { readDuctTerminalSpec } from './ductTerminals';
import { proposeTerminals, terminalShortfall } from './ductUnitAdvice';

let serial = 0;
function place(definitionId: string, centre: Point2D, extra: Partial<HvacElement> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: `${def.type === 'return-grille' ? 'RAG' : 'SAD'}-${serial}`, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}) }, ...extra,
  } as HvacElement;
}
describe('probe', () => {
  it('hall', () => {
    const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.defaultProperties?.modelCode === 'IntelliPak-50')!;
    const unit = upgradePackagedSupport({
      id: 'pk', type: 'packaged-ac', category: 'packaged-unit', position: { x: 31000 - def.widthMm / 2, y: 22000 - def.depthMm / 2 },
      rotation: 0, width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: 4357, mountType: 'floor',
      label: 'DU-1', supplyZoneRatio: 0.5, properties: { ...def.defaultProperties, packagedStand: 'roof' },
    } as HvacElement);
    const hall = { id: 'hall', vertices: [{ x: 0, y: 0 }, { x: 62000, y: 0 }, { x: 62000, y: 44000 }, { x: 0, y: 44000 }] } as Room;
    const terminals = [place('terminal-square-595-250', { x: 10000, y: 10000 }), place('terminal-square-595-250', { x: 50000, y: 30000 }),
      place('terminal-return-eggcrate-595-250', { x: 20000, y: 30000 }), place('terminal-return-eggcrate-595-250', { x: 45000, y: 12000 })];
    const scene = [unit, ...terminals];
    const ids = terminals.map((t) => t.id);
    console.log('SUPPLY NEEDED', JSON.stringify(terminalShortfall(terminals, 'supply', 33978, DEFAULT_DUCT_SETTINGS)!.needed));
    console.log('RETURN NEEDED', JSON.stringify(terminalShortfall(terminals, 'return', 33978, DEFAULT_DUCT_SETTINGS)!.needed));
    (globalThis as { PROPOSE_DEBUG?: boolean }).PROPOSE_DEBUG = true;
    let t = Date.now();
    const s = proposeTerminals(scene, [hall], 'pk', ids, 'supply', 33978, DEFAULT_DUCT_SETTINGS, () => `s-${serial++}`)!;
    console.log('SUPPLY', s.neckMm, s.total, s.add.length, s.updates.length, s.air?.verdict, s.air?.ratio, s.air?.throwM, Date.now() - t, 'ms');
    t = Date.now();
    const r = proposeTerminals(scene, [hall], 'pk', ids, 'return', 33978, DEFAULT_DUCT_SETTINGS, () => `r-${serial++}`)!;
    console.log('RETURN', r.neckMm, r.total, r.add.length, r.updates.length, Date.now() - t, 'ms', JSON.stringify([...r.add, ...r.updates].slice(0, 3).map((e) => [e.width, e.depth, readDuctTerminalSpec(e)!.neckDiameterMm])));
  });
});
