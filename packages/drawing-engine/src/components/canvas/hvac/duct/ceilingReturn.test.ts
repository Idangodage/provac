// A unit's return air through the ceiling void (17 November 2026, the user's IntelliPak-50 hall: a ducted return could
// not cross the supply's main in a 920 mm void, and the user chose a plenum return): its return grilles open into the
// void (no box, no spigot, no duct), its supply designed as any other's, the return path on its fan.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { HvacElement, Point2D } from '../../../../types';
import { buildHvacElementMesh } from '../three3d/buildHvacElementMesh';

import { CEILING_RETURN_VOID_PA, ceilingReturnChange, returnsThroughCeiling, withOpenToVoid } from './ceilingReturn';
import { resolveUnitAirPorts } from './ductAirPorts';
import { checkAirSystems } from './ductAirSystemChecks';
import { airTerminalSchedule, analyseAirSystems } from './ductAirSystems';
import { planAutoRouteDucts } from './ductAutoRoute';
import { airTerminalMarkup } from './ductOverlayMarkup';
import { resolveDuctSettings } from './ductSettings';
import { listTerminalPorts, readDuctTerminalSpec, terminalEnvelope, typicalTerminalSpec, type DuctTerminalSpec } from './ductTerminals';
import { buildDuctRunElement, readDuctRunSpec } from './ductTypes';
import { terminalBoxOf } from './ductVolumes';

function unit(id: string, properties: Record<string, unknown> = {}): HvacElement {
  return {
    id, type: 'ducted-ac', position: { x: 0, y: 0 }, rotation: 0, width: 1084, depth: 697, height: 300, elevation: 2400,
    mountType: 'ceiling', label: 'FDUM22', supplyZoneRatio: 0.5,
    properties: { modelCode: 'FDUM22KXE6F-W', modelUrl: '/models/vrf/maco-vrf-fdum22kxe6f-w.glb', ...properties },
  };
}

function terminal(id: string, centre: Point2D, spec: DuctTerminalSpec, unitId: string | null): HvacElement {
  const envelope = terminalEnvelope(spec);
  return {
    id, type: spec.service === 'return' ? 'return-grille' : 'diffuser', position: { x: centre.x - envelope.widthMm / 2, y: centre.y - envelope.depthMm / 2 },
    rotation: 0, width: envelope.widthMm, depth: envelope.depthMm, height: envelope.heightMm, elevation: 1800, mountType: 'ceiling',
    label: id.toUpperCase(), supplyZoneRatio: 0.5, properties: { terminal: spec, ...(unitId ? { airSystem: { unitId } } : {}) },
  };
}

const supplySpec = typicalTerminalSpec('square-4way', 200);
const returnSpec = typicalTerminalSpec('return-egg-crate', 250);
const u1 = unit('u1');
// The supply collar faces -y (its diffusers ahead of it), the return collar +y (its grilles behind the unit).
const supplyCollar = resolveUnitAirPorts(u1).find((port) => port.kind === 'supply')!;
const diffusers = [terminal('sad-1', { x: -1500, y: -3000 }, supplySpec, 'u1'), terminal('sad-2', { x: 1500, y: -3000 }, supplySpec, 'u1')];
const grilles = [terminal('rag-1', { x: -1200, y: 3200 }, returnSpec, 'u1'), terminal('rag-2', { x: 1200, y: 3200 }, returnSpec, 'u1')];
const options = (settings = resolveDuctSettings({ soffitMm: 3000 })) => ({ settings, shape: 'rectangular' as const, fanSpeed: 'hi' as const, rebuildExisting: false, scope: 'drawing' as const });

describe('a return grille open to the ceiling void', () => {
  const open = withOpenToVoid(grilles[0]!, true);
  const spec = readDuctTerminalSpec(open)!;

  it('is its face alone: no plenum box, no spigot a duct can take, its height the face', () => {
    expect(spec.openToVoid).toBe(true);
    expect(open.height).toBe(returnSpec.faceHeightMm);
    expect(terminalEnvelope(spec).heightMm).toBe(returnSpec.faceHeightMm);
    expect(terminalBoxOf(open)).toBeNull();
    expect(listTerminalPorts([open, grilles[1]!]).map((port) => port.unitId)).toEqual(['rag-2']);
    // Ducted again: its box and spigot back.
    const ducted = withOpenToVoid(open, false);
    expect(readDuctTerminalSpec(ducted)!.openToVoid).toBeUndefined();
    expect(ducted.height).toBe(returnSpec.faceHeightMm + returnSpec.plenumHeightMm);
    expect(terminalBoxOf(ducted)).not.toBeNull();
    // A supply diffuser is never open to the void.
    expect(withOpenToVoid(diffusers[0]!, true)).toBe(diffusers[0]);
  });

  it('is drawn as its face: no dashed spigot in plan ("open" in its tag), no box or spigot in 3D', () => {
    const plan = airTerminalMarkup(open, spec, 1, true);
    expect(plan).not.toContain('data-terminal-collar');
    expect(plan).toContain('RAG-1 · 595 · open');
    const group = buildHvacElementMesh(open, { allElements: [open] })!;
    expect(group.getObjectByName('terminal-plenum-roof')).toBeUndefined();
    group.updateMatrixWorld(true);
    expect(new THREE.Box3().setFromObject(group).max.z).toBeLessThanOrEqual(open.elevation + returnSpec.faceHeightMm + 1);
  });
});

describe('a unit whose return air comes back through the ceiling void', () => {
  it('is set, and set back, with its return grilles: open to the void, then their boxes back (its supply untouched)', () => {
    const scene = [u1, ...diffusers, ...grilles];
    const on = ceilingReturnChange(scene, [], 'u1', true);
    expect(on.refused).toBeNull();
    expect(on.updates.map((element) => element.id)).toEqual(['u1', 'rag-1', 'rag-2']);
    expect(returnsThroughCeiling(on.updates[0]!)).toBe(true);
    expect(on.updates.slice(1).every((grille) => readDuctTerminalSpec(grille)!.openToVoid)).toBe(true);
    const after = scene.map((element) => on.updates.find((update) => update.id === element.id) ?? element);
    const off = ceilingReturnChange(after, [], 'u1', false);
    expect(off.updates[0]!.properties.returnAir).toBe('ducted');
    expect(off.updates.slice(1).every((grille) => !readDuctTerminalSpec(grille)!.openToVoid)).toBe(true);
    expect(ceilingReturnChange(after, [], 'u1', true).refused).toMatch(/already/);
  });

  it('is refused while its return collar has a duct on it (nothing removed unasked)', () => {
    const collar = resolveUnitAirPorts(u1).find((port) => port.kind === 'return')!;
    const run = buildDuctRunElement({
      version: 1, service: 'return', construction: 'gi-bare',
      path: [{ x: collar.lip.x, y: collar.lip.y, z: collar.lip.z - 100 }, { x: collar.lip.x, y: collar.lip.y + 1500, z: collar.lip.z - 100 }],
      legs: [{ widthMm: 300, heightMm: 200 }], insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
      start: { kind: 'unit-port', unitId: 'u1', portId: collar.portId, connector: true }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
    }, { id: 'ret-run', label: 'Return' }) as HvacElement;
    expect(ceilingReturnChange([u1, ...diffusers, ...grilles, run], [], 'u1', true).refused).toMatch(/delete the return ducts first/);
  });

  it('Auto route lays its supply only, opens its grilles to the void, says so, and puts the return path on its fan', { timeout: 240_000 }, () => {
    const ceilingUnit = unit('u1', { returnAir: 'ceiling' });
    const result = planAutoRouteDucts([ceilingUnit, ...diffusers, ...grilles], { supply: true, return: true }, options());
    const entry = result.units[0]!;
    expect(entry.status, entry.notes.join(' | ')).toBe('designed');
    const services = result.elementsToAdd.map((run) => readDuctRunSpec(run)?.service);
    expect(services.length).toBeGreaterThan(0);
    expect(services.every((service) => service === 'supply')).toBe(true);
    expect(entry.returnTerminals).toBe(2);
    expect(entry.notes.join(' ')).toMatch(/Return through the ceiling void: 2 return grilles open to it, no return ducts/);
    // The grilles open to the void (and in its air system) with the runs.
    const opened = result.terminalUpdates.filter((element) => element.type === 'return-grille');
    expect(opened.map((element) => element.id).sort()).toEqual(['rag-1', 'rag-2']);
    expect(opened.every((element) => readDuctTerminalSpec(element)!.openToVoid)).toBe(true);
    // On its fan: the supply's index path, a grille's drop and the void's share.
    const settings = resolveDuctSettings({ soffitMm: 3000 });
    const supplyIndex = entry.services.find((service) => service.service === 'supply')!.indexPa!;
    expect(entry.requiredEspPa! - supplyIndex).toBeCloseTo(settings.autoGrilleDropPa + CEILING_RETURN_VOID_PA, 3);
  });

  it('is offered where no clean ducted return reaches the grilles; once chosen, the unit is laid, its grilles open to the void', { timeout: 240_000 }, () => {
    // An existing duct across the room between the unit and its grilles, at the ducts' level, and no crossovers: the
    // return only winds round its ends, through the supply (clashes, doubling back), and is kept.
    const levelZ = supplyCollar.lip.z - supplyCollar.heightMm / 2;
    const main = {
      ...buildDuctRunElement({
        version: 1, service: 'supply', construction: 'gi-bare', path: [{ x: -12000, y: 1800, z: levelZ }, { x: 12000, y: 1800, z: levelZ }],
        legs: [{ widthMm: 400, heightMm: 200 }], insulationThicknessMm: 0, pressureClassPa: null, jointSystem: null,
        start: { kind: 'open' }, end: { kind: 'end-cap' }, nodeOverrides: {}, locked: false,
      }, { id: 'main', label: 'Main' }), id: 'main',
    } as HvacElement;
    const settings = resolveDuctSettings({ soffitMm: 3000, autoDuctCrossovers: false });
    const scene = [u1, main, ...diffusers, ...grilles];
    const kept = planAutoRouteDucts(scene, { supply: true, return: true }, options(settings)).units[0]!;
    expect(kept.status).toBe('kept');
    expect(kept.advice?.map((advice) => advice.kind)).toEqual(['ceiling-return']);
    expect(kept.advice![0]!.message).toMatch(/through the ceiling void instead/);
    // Chosen (as the result panel's button does it): the unit is laid with its supply.
    const change = ceilingReturnChange(scene, [], 'u1', true);
    const after = scene.map((element) => change.updates.find((update) => update.id === element.id) ?? element);
    const laid = planAutoRouteDucts(after, { supply: true, return: true }, options(settings));
    expect(laid.units[0]!.status, laid.units[0]!.notes.join(' | ')).toBe('designed');
    expect(laid.elementsToAdd.every((run) => readDuctRunSpec(run)?.service === 'supply')).toBe(true);
  });

  it('its grilles raise no "not ducted" warning, and the schedule says they are open to the ceiling', () => {
    const scene = [unit('u1', { returnAir: 'ceiling' }), ...diffusers, ...grilles.map((grille) => withOpenToVoid(grille, true))];
    const codes = checkAirSystems(scene, resolveDuctSettings({})).map((issue) => `${issue.code}:${issue.entityId}`);
    expect(codes).toEqual(['DU_TERMINAL_NOT_DUCTED:sad-1', 'DU_TERMINAL_NOT_DUCTED:sad-2']);
    const analysis = analyseAirSystems(scene);
    expect(analysis.systems[0]!.return.throughCeiling).toBe(true);
    const rows = airTerminalSchedule(analysis, resolveDuctSettings({}));
    expect(rows.filter((row) => row.service === 'return').map((row) => row.status)).toEqual(['open to the ceiling', 'open to the ceiling']);
  });
});
