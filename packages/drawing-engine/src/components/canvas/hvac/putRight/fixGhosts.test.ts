/**
 * The plan's ghosts of a tested fix: diffusers it adds, and those it moves to make room for them (the user's building,
 * 22 November: "Add 2 diffusers" moved the one there, with nothing on the plan before Accept).
 */
import { describe, expect, it } from 'vitest';

import type { HvacElement } from '../../../../types';

import { fixGhosts, ghostLabels } from './fixGhosts';
import type { TestedFixes } from './putRightController';

const element = (id: string, x: number, width = 600) => ({ id, type: 'diffuser', position: { x, y: 0 }, width, depth: width, properties: {} }) as unknown as HvacElement;

describe('the ghosts of a tested fix', () => {
  it('labels that would lie on each other are one; apart, each its own', () => {
    const row = [0, 1800, 3600].map((x, index) => ({ element: element(`d${index}`, x), added: index !== 1 }));
    // Zoomed out (a pixel about 100 mm): one label, over the middle of the three.
    expect(ghostLabels(row, 100)).toEqual([{ x: 2100, y: -800, text: '2 suggested · 1 moves here' }]);
    // Zoomed in: one each.
    expect(ghostLabels(row, 10).map((label) => label.text)).toEqual(['suggested', 'moves here', 'suggested']);
  });

  it('diffusers added, and the one moved to make room for them, as it would be', () => {
    const tested = {
      kept: [{ kind: 'add-terminals', elementIds: ['new', 'there', 'resized'], addedIds: ['new'], before: [{ id: 'there' }] }],
      commands: [{ kind: 'hvac', action: 'Add air terminals', command: {
        add: [element('new', 3000)],
        updates: [{ id: 'there', updates: { position: { x: 900, y: 0 }, width: 700 } }, { id: 'resized', updates: { position: { x: -50, y: 0 }, width: 700 } }],
      } }],
    } as unknown as Pick<TestedFixes, 'kept' | 'commands'>;
    const ghosts = fixGhosts(tested, [element('there', 0), element('resized', 0)]);
    expect(ghosts.map((ghost) => `${ghost.element.id}:${ghost.added ? 'suggested' : 'moves'}:${ghost.element.position.x}:${ghost.element.width}`))
      .toEqual(['new:suggested:3000:600', 'there:moves:900:700']);
  });

  it('an element in two commands is one ghost, where it ends; settings and unmarked updates draw none', () => {
    const tested = {
      kept: [{ kind: 'move-unit', elementIds: ['unit'] }],
      commands: [
        { kind: 'hvac', action: 'Move', command: { updates: [{ id: 'unit', updates: { position: { x: 300, y: 0 } } }] } },
        { kind: 'duct-settings', action: 'More time', updates: { autoTimeBudgetMs: 600_000 } },
        { kind: 'hvac', action: 'Move', command: { updates: [{ id: 'unit', updates: { position: { x: 600, y: 0 } } }, { id: 'other', updates: { position: { x: 1, y: 1 } } }] } },
      ],
    } as unknown as Pick<TestedFixes, 'kept' | 'commands'>;
    expect(fixGhosts(tested, [element('unit', 0), element('other', 0)]).map((ghost) => `${ghost.element.id}:${ghost.element.position.x}`)).toEqual(['unit:600']);
  });
});
