// A ducted unit with terminals on both sides of its supply collar (no quarter turn puts them all ahead): Auto route
// reaches the one behind round the unit, and says so, instead of building no layout (14 November 2026).
import { describe, expect, it } from 'vitest';

import { DEFAULT_AC_EQUIPMENT_LIBRARY } from '../../../../data/ac-equipment-library';
import type { HvacElement, Point2D } from '../../../../types';

import { resolveUnitAirPorts } from './ductAirPorts';
import { planAutoRouteDucts, unitAdvice, type AutoRouteDuctOptions } from './ductAutoRoute';
import { DEFAULT_DUCT_SETTINGS } from './ductSettings';
import { isDuctElement, readDuctRunSpec } from './ductTypes';

let serial = 0;
function place(definitionId: string, centre: Point2D, extra: Partial<HvacElement> = {}, properties: Record<string, unknown> = {}): HvacElement {
  const def = DEFAULT_AC_EQUIPMENT_LIBRARY.find((entry) => entry.id === definitionId)!;
  serial += 1;
  return {
    id: `${definitionId}-${serial}`, type: def.type, category: def.equipmentCategory, subtype: def.subtype, modelLabel: def.modelLabel,
    position: { x: centre.x - def.widthMm / 2, y: centre.y - def.depthMm / 2 }, rotation: 0,
    width: def.widthMm, depth: def.depthMm, height: def.heightMm, elevation: def.elevationMm, mountType: def.mountType,
    label: def.type === 'diffuser' ? `SAD-${serial}` : def.type === 'return-grille' ? `RAG-${serial}` : def.name, supplyZoneRatio: 0.5,
    properties: { definitionId: def.id, ...(def.defaultProperties ?? {}), ...properties }, ...extra,
  } as HvacElement;
}

const options: AutoRouteDuctOptions = { settings: DEFAULT_DUCT_SETTINGS, shape: 'optimal', fanSpeed: 'hi', rebuildExisting: false, scope: 'drawing' };

/** An FDUM140 (1,920 m³/h): two Ø300 diffusers ahead of its supply collar, one behind it beside its three return grilles. */
function bothSides() {
  serial = 0;
  const unit = place('vrf-fdum140kxe6f', { x: 0, y: 0 }, { elevation: 2400 }, { airSystemTag: 'DU-1' });
  const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply' && !port.vertical)!;
  const n = supply.normal;
  const t = { x: -n.y, y: n.x };
  const half = Math.abs(n.x) > 0.5 ? unit.width / 2 : unit.depth / 2;
  const at = (ahead: number, across: number): Point2D => ({ x: n.x * ahead + t.x * across, y: n.y * ahead + t.y * across });
  const terminals = [
    place('terminal-square-595-300', at(half + 3000, 1800)), place('terminal-square-595-300', at(half + 3000, -1800)),
    place('terminal-square-595-300', at(-(half + 2800), 3200)),
    place('terminal-return-eggcrate-595-300', at(-(half + 2800), -3000)), place('terminal-return-eggcrate-595-300', at(-(half + 2800), -1200)),
    place('terminal-return-eggcrate-595-300', at(-(half + 2800), 800)),
  ].map((terminal) => ({ ...terminal, elevation: 2400, properties: { ...terminal.properties, airSystem: { unitId: unit.id } } }));
  return { unit, terminals, behind: terminals[2]! };
}

describe('Auto route: a terminal behind its collar, others ahead', () => {
  it('is reached round the unit, said as doubling back that no layout avoids, with no turn advised', () => {
    const { unit, terminals, behind } = bothSides();
    const result = planAutoRouteDucts([unit, ...terminals], { supply: true, return: true }, options);
    const designed = result.units[0]!;
    expect(designed.status, designed.notes.slice(0, 4).join(' | ')).toBe('designed');
    // Every terminal served, the one behind the collar too.
    const served = new Set(result.elementsToAdd.filter(isDuctElement).flatMap((run) => {
      const end = readDuctRunSpec(run)?.end;
      return end?.kind === 'terminal' ? [end.terminalId] : [];
    }));
    expect(terminals.every((terminal) => served.has(terminal.id))).toBe(true);
    expect(served.has(behind.id)).toBe(true);
    const round = (designed.diagnostics ?? []).filter((issue) => issue.code === 'DU_AUTO_DOUBLE_BACK' && issue.behindCollar);
    expect(round.length).toBeGreaterThan(0);
    expect(round.every((issue) => issue.severity === 'warning')).toBe(true);
    // Why it stands is said too: no layout that fits reaches it straight, or the whole layout searched, round the unit
    // too, has fewer faults. (The second since its splits were made smooth Ys, 7 December 2026: the split trunk the
    // search is weighed against costs a little more with a smooth Y than with the bullhead tee it had, so the searched
    // layout, one fault where that has three, is now the cheaper and stands in.)
    expect(round[0]!.message).toMatch(new RegExp(`^${behind.label} is behind the supply collar: its duct goes round the unit to reach it \\(it doubles back \\d+ mm\\)\\. `
      + '(No layout that fits reaches it straight\\.|\\(Kept: the whole layout searched has fewer faults than the route it replaces\\.\\))$'));
    expect((designed.diagnostics ?? []).filter((issue) => issue.severity === 'error')).toEqual([]);
    // No quarter turn puts more of them ahead: nothing to advise about turning.
    expect((designed.advice ?? []).some((advice) => advice.kind === 'turn-unit')).toBe(false);
  });

  it('a unit whose ducts go round it to a terminal is advised a turn that puts more ahead; a plain doubling back is not', () => {
    const { unit, terminals } = bothSides();
    // Every supply diffuser behind the supply collar, every grille behind the return collar: a half turn puts all ahead.
    const supply = resolveUnitAirPorts(unit).find((port) => port.kind === 'supply' && !port.vertical)!;
    const flipped = terminals.map((terminal) => {
      const centre = { x: terminal.position.x + terminal.width / 2, y: terminal.position.y + terminal.depth / 2 };
      const ahead = centre.x * supply.normal.x + centre.y * supply.normal.y;
      return ahead > 0 ? { ...terminal, position: { x: terminal.position.x - supply.normal.x * 2 * ahead, y: terminal.position.y - supply.normal.y * 2 * ahead } } : terminal;
    }).map((terminal, index) => (index < 3 ? terminal : {
      ...terminal, position: { x: terminal.position.x + supply.normal.x * 9000, y: terminal.position.y + supply.normal.y * 9000 },
    }));
    const round = [{ code: 'DU_AUTO_DOUBLE_BACK', severity: 'warning' as const, message: 'SAD-3 is behind the supply collar …', behindCollar: true }];
    const plain = [{ code: 'DU_AUTO_DOUBLE_BACK', severity: 'warning' as const, message: "SAD-3's duct goes 800 mm further …" }];
    const turns = (diagnostics: typeof plain) => unitAdvice(unit, flipped, 1920, diagnostics, 'DU-1', DEFAULT_DUCT_SETTINGS)
      .flatMap((advice) => (advice.kind === 'turn-unit' ? [`${advice.angleDeg}: ${advice.aheadNow} → ${advice.ahead} of ${advice.total}`] : []));
    expect(turns(round)).toEqual(['180: 0 → 6 of 6']);
    expect(turns(plain)).toEqual([]);
  });
});
