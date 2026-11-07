import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';
import type { ValidationLevel, VrfValidationIssue } from '../../../../vrf/rules/validation-engine';
import { frameView } from '../viewFrameRequest';

import { checkService, checkTitle, codeAsWords, DESIGN_CHECK_CATALOG, isProjectWideCheck } from './designCheckCatalog';
import { boundsOfAnchors, checkMarkers, clusterMarkers, elementAnchor, elementBounds, type ScreenMarker } from './designCheckMarkers';

const unit = (id: string, x: number, y: number): HvacElement => ({
  id, type: 'ducted-ac', label: id, position: { x, y }, width: 1000, depth: 600, height: 300, rotation: 0, properties: {},
} as unknown as HvacElement);
const run = (id: string, points: Array<[number, number]>): HvacElement => ({
  id, type: 'duct', label: id, position: { x: 0, y: 0 }, width: 0, depth: 0, height: 0, rotation: 0,
  properties: { routePoints: points.map(([x, y]) => ({ x, y })) },
} as unknown as HvacElement);
const issue = (code: string, level: ValidationLevel, entityId: string): VrfValidationIssue => ({ id: `${code}:${entityId}`, code, level, entityId, message: `${code} on ${entityId}` });

describe('the design-check markers', () => {
  const elements = [unit('u1', 0, 0), unit('u2', 5000, 0), run('d1', [[0, 2000], [4000, 2000]]), unit('kit1', 9000, 0), unit('kit2', 9500, 0)];
  const resolve = (candidate: VrfValidationIssue) => elements.find((element) => element.id === candidate.entityId) ?? null;
  const issues = [
    issue('DU_SUPPORT_RULE', 'warning', 'd1'),
    issue('DU_SUPPORT_RULE', 'warning', 'd1'),
    issue('CONNECTION_RATIO', 'error', 'u1'),
    issue('CD_RUN_LENGTH', 'advisory', 'u2'),
    issue('calculated-length', 'information', 'd1'),
    issue('BRANCH_PROFILE', 'advisory', 'kit1'),
    issue('BRANCH_PROFILE', 'advisory', 'kit2'),
  ];

  it('give an element one marker with its checks, most severe first, and leave out information', () => {
    const markers = checkMarkers(issues, resolve, { showNotes: false });
    expect(markers.map((marker) => [marker.element.id, marker.level, marker.issues.length])).toEqual([['d1', 'warning', 2], ['u1', 'error', 1]]);
  });

  it('show notes only when asked, and never a project-wide fact (the branch-kit catalogue on every kit)', () => {
    const markers = checkMarkers(issues, resolve, { showNotes: true });
    expect(markers.map((marker) => marker.element.id).sort()).toEqual(['d1', 'u1', 'u2']);
    expect(isProjectWideCheck('BRANCH_PROFILE')).toBe(true);
  });

  it('sit at a run\'s middle and at a unit\'s top-right corner', () => {
    expect(elementAnchor(elements[2]!)).toEqual({ x: 2000, y: 2000 });
    expect(elementAnchor(elements[0]!)).toEqual({ x: 1000, y: 0 });
    expect(elementBounds(elements[2]!)).toEqual({ minX: 0, minY: 2000, maxX: 4000, maxY: 2000 });
  });

  it('merge on screen when nearer than a marker\'s reach, the most severe taking the seat; zoomed in they part', () => {
    const markers = checkMarkers(issues, resolve, { showNotes: true });
    const at = (scale: number): ScreenMarker[] => markers.map((marker) => ({ ...marker, x: marker.anchor.x * scale, y: marker.anchor.y * scale }));
    const far = clusterMarkers(at(0.004), 26);
    expect(far).toHaveLength(1);
    expect(far[0]!.level).toBe('error');
    expect(far[0]!.key).toBe('u1');
    expect(far[0]!.issueCount).toBe(4);
    const near = clusterMarkers(at(0.05), 26);
    expect(near).toHaveLength(3);
  });

  it('frame a cluster with room round it', () => {
    const markers = checkMarkers(issues, resolve, { showNotes: false });
    const bounds = boundsOfAnchors(markers, 3000);
    expect(bounds.maxX - bounds.minX).toBeGreaterThanOrEqual(3000);
    expect(bounds.maxY - bounds.minY).toBeGreaterThanOrEqual(3000);
  });
});

describe('the check catalogue', () => {
  it('has a plain title for the checks Auto route\'s result raises, and never shows a raw code', () => {
    for (const code of ['diameter-mismatch', 'BRANCH_PROFILE', 'pipe-pair-separation', 'CONNECTION_RATIO', 'CD_RUN_LENGTH', 'DU_SUPPORT_RULE',
      'BUILDING_WALL_LOW', 'REFRIGERANT_BELOW_CEILING', 'DU_TERMINAL_UNASSIGNED', 'open-equipment-port']) {
      expect(DESIGN_CHECK_CATALOG[code], code).toBeDefined();
      expect(checkTitle(code)).not.toMatch(/[_]|^[a-z]+-[a-z]/);
    }
    expect(checkTitle('DU_SOMETHING_NEW')).toBe('Something new');
    expect(codeAsWords('pipe-kind-incompatible')).toBe('Pipe kind incompatible');
  });

  it('files each check under its service', () => {
    expect(checkService('DU_SUPPORT_RULE')).toBe('ducts');
    expect(checkService('CD_FALL_MIN')).toBe('drains');
    expect(checkService('diameter-mismatch')).toBe('refrigerant');
    expect(checkService('CONNECTION_RATIO')).toBe('equipment');
    expect(checkService('BUILDING_WALL_LOW')).toBe('building');
    expect(checkService('DU_UNKNOWN')).toBe('ducts');
  });
});

describe('framing an area', () => {
  it('centres it in the host, zoomed to fit with a margin and no closer than a readable close-up', () => {
    const mmToPx = 96 / 25.4;
    const view = frameView({ minX: 0, minY: 0, maxX: 10000, maxY: 5000 }, 1000, 800, mmToPx, { marginPx: 100 });
    const pxPerMm = view.viewportZoom * mmToPx;
    expect(pxPerMm).toBeCloseTo(0.08, 5);
    const screen = (x: number, y: number) => ({ x: (x * mmToPx - view.pan.x) * view.viewportZoom, y: (y * mmToPx - view.pan.y) * view.viewportZoom });
    expect(screen(5000, 2500).x).toBeCloseTo(500, 5);
    expect(screen(5000, 2500).y).toBeCloseTo(400, 5);
    const tiny = frameView({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 1000, 800, mmToPx);
    expect(tiny.viewportZoom * mmToPx).toBeCloseTo(0.25, 5);
    // Clear of a 400 px panel at the right: centred in the 600 px left of it.
    const beside = frameView({ minX: 0, minY: 0, maxX: 1000, maxY: 1000, insetRightPx: 400 }, 1000, 800, mmToPx);
    expect((5000 * 0 + 500 * mmToPx - beside.pan.x) * beside.viewportZoom).toBeCloseTo(300, 5);
  });
});
