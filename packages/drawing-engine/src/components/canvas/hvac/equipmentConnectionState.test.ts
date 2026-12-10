// The port buttons (SmartPortOverlay): what a bare unit and a bare diffuser offer to draw in one click, what a
// connected collar says (select its run), a collar whose run still ends open (continue it), and the pills laid clear
// of one another.
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../types';

import { DEFAULT_CONDENSATE_SETTINGS } from './condensate/condensateSettings';
import { resolveUnitAirPorts } from './duct/ductAirPorts';
import { terminalEnvelope, typicalTerminalSpec } from './duct/ductTerminals';
import { buildDuctRunElement, type DuctEnd } from './duct/ductTypes';
import { layoutSmartPortPills, resolveElementConnectionPorts } from './equipmentConnectionState';

const unit: HvacElement = {
  id: 'u1', type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400,
  mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5, properties: { modelCode: 'FDUM22KXE6F-W' },
};

function diffuser(id: string, centre: Point2D): HvacElement {
  const spec = typicalTerminalSpec('square-4way', 200);
  const envelope = terminalEnvelope(spec);
  return {
    id, type: 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 }, rotation: 0,
    width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 2400, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec },
  } as HvacElement;
}

const supplyCollar = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply')!;

/** A straight supply duct off the unit's supply collar, ending as given. */
function supplyRun(end: DuctEnd): HvacElement {
  const lip = supplyCollar.lip;
  return buildDuctRunElement({
    version: 1, service: 'supply', construction: 'gi-bare',
    path: [{ x: lip.x, y: lip.y, z: lip.z - 100 }, { x: lip.x, y: lip.y - 1500, z: lip.z - 100 }],
    legs: [{ widthMm: 300, heightMm: 200 }], insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
    start: { kind: 'unit-port', unitId: 'u1', portId: supplyCollar.portId, connector: true }, end, nodeOverrides: {}, locked: false,
  }, { id: 'sup-run', label: 'Supply' }) as HvacElement;
}

describe('the port buttons', () => {
  it('a bare unit offers its supply and return collars, each starting a duct there', () => {
    const ports = resolveElementConnectionPorts('u1', [unit], DEFAULT_CONDENSATE_SETTINGS);
    const supply = ports.find((port) => port.id === `air:u1:${supplyCollar.portId}`)!;
    expect(supply).toBeDefined();
    expect(supply.badge).toBe('SA');
    expect(supply.connectedIds).toEqual([]);
    expect(supply.launch).toEqual({ kind: 'duct-collar', unitId: 'u1', portId: supplyCollar.portId, service: 'supply' });
    expect(ports.some((port) => port.badge === 'RA' && port.launch?.kind === 'duct-collar')).toBe(true);
    // Every pill sits at its port's own point, pointing out of the body.
    for (const port of ports) expect(Math.hypot(port.outward.x, port.outward.y)).toBeCloseTo(1, 6);
  });

  it('a connected collar selects its run; one whose run still ends open continues it', () => {
    const capped = supplyRun({ kind: 'end-cap' });
    const connected = resolveElementConnectionPorts('u1', [unit, capped], DEFAULT_CONDENSATE_SETTINGS)
      .find((port) => port.id === `air:u1:${supplyCollar.portId}`)!;
    expect(connected.launch).toBeNull();
    expect(connected.connectedIds).toEqual(['sup-run']);
    const open = supplyRun({ kind: 'open' } as DuctEnd);
    const continued = resolveElementConnectionPorts('u1', [unit, open], DEFAULT_CONDENSATE_SETTINGS)
      .find((port) => port.id === `air:u1:${supplyCollar.portId}`)!;
    expect(continued.launch).toEqual({ kind: 'duct-extend', runId: 'sup-run', end: 'end', service: 'supply' });
    expect(continued.connectedIds).toEqual([]);
  });

  it('a bare diffuser offers its spigot, drawing back from it to a duct or collar; a duct itself has none', () => {
    const sd = diffuser('sd1', { x: 0, y: -3000 });
    const ports = resolveElementConnectionPorts('sd1', [unit, sd], DEFAULT_CONDENSATE_SETTINGS);
    expect(ports.length).toBeGreaterThan(0);
    expect(ports.every((port) => port.domain === 'terminal' && port.launch?.kind === 'duct-terminal')).toBe(true);
    expect(resolveElementConnectionPorts('sup-run', [unit, supplyRun({ kind: 'end-cap' })], DEFAULT_CONDENSATE_SETTINGS)).toEqual([]);
  });

  it('pills are laid out clear of one another and of what they must avoid', () => {
    const ports = resolveElementConnectionPorts('u1', [unit], DEFAULT_CONDENSATE_SETTINGS);
    const toScreen = (point: Point2D): Point2D => ({ x: point.x / 10, y: point.y / 10 });
    const placements = layoutSmartPortPills(ports, toScreen, { offsetPx: 26, minSeparationPx: 32, avoidDiscsPx: [] });
    expect(placements).toHaveLength(ports.length);
    // (As boxes, 56 × 22 px: side by side a width apart, or one above the other its height.)
    for (let a = 0; a < placements.length; a += 1) {
      for (let b = a + 1; b < placements.length; b += 1) {
        const [p, q] = [placements[a]!.pillPx, placements[b]!.pillPx];
        expect(Math.abs(p.x - q.x) >= 56 - 1 || Math.abs(p.y - q.y) >= 22 - 1, `${a} and ${b}`).toBe(true);
      }
    }
    // Four pills on one spot come apart too.
    const piled = layoutSmartPortPills(ports.map((port) => ({ ...port, point: ports[0]!.point, outward: { x: 0, y: -1 } })), toScreen, {});
    for (let a = 0; a < piled.length; a += 1) {
      for (let b = a + 1; b < piled.length; b += 1) {
        const [p, q] = [piled[a]!.pillPx, piled[b]!.pillPx];
        expect(Math.abs(p.x - q.x) >= 56 - 1 || Math.abs(p.y - q.y) >= 22 - 1, `piled ${a} and ${b}`).toBe(true);
      }
    }
  });
});
