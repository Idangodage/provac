// A level typed by hand: a plain number is the level, a signed one a change; millimetres unless a unit says not.
import { describe, expect, it } from 'vitest';

import { formatLevelMm, parseLevelInput, resolveLevelInput } from './levelInput';

describe('a typed level', () => {
  it('a plain number is the level, in millimetres', () => {
    expect(parseLevelInput('2450')).toEqual({ kind: 'level', mm: 2450 });
    expect(parseLevelInput(' 2450 mm ')).toEqual({ kind: 'level', mm: 2450 });
    expect(parseLevelInput('2,450')).toEqual({ kind: 'level', mm: 2450 });
    expect(parseLevelInput('2450.5')).toEqual({ kind: 'level', mm: 2450.5 });
  });

  it('a signed number is a change', () => {
    expect(parseLevelInput('+50')).toEqual({ kind: 'change', mm: 50 });
    expect(parseLevelInput('-100')).toEqual({ kind: 'change', mm: -100 });
    expect(parseLevelInput('− 100')).toEqual({ kind: 'change', mm: -100 });
    expect(parseLevelInput('+5 cm')).toEqual({ kind: 'change', mm: 50 });
  });

  it('metres, centimetres, feet and inches', () => {
    expect(parseLevelInput('2.45 m')).toEqual({ kind: 'level', mm: 2450 });
    expect(parseLevelInput('2,45m')).toEqual({ kind: 'level', mm: 2450 });
    expect(parseLevelInput('245cm')).toEqual({ kind: 'level', mm: 2450 });
    expect(parseLevelInput('96in')).toEqual({ kind: 'level', mm: 2438.4 });
    expect(parseLevelInput('96"')).toEqual({ kind: 'level', mm: 2438.4 });
    expect(parseLevelInput("8'")).toEqual({ kind: 'level', mm: 2438.4 });
    expect(parseLevelInput('8 ft')).toEqual({ kind: 'level', mm: 2438.4 });
    expect(parseLevelInput(`8' 2"`)).toEqual({ kind: 'level', mm: 2489.2 });
    expect(parseLevelInput("8'-2")).toEqual({ kind: 'level', mm: 2489.2 });
    expect(parseLevelInput('8ft 2in')).toEqual({ kind: 'level', mm: 2489.2 });
  });

  it('anything else is not read', () => {
    for (const text of ['', ' ', 'abc', '2450 km', '24 50', '+', '--50', '2.4.5', '12 ft 3 m']) expect(parseLevelInput(text), text).toBeNull();
  });

  it('comes to a level from where it is', () => {
    expect(resolveLevelInput({ kind: 'level', mm: 2450 }, 2400)).toBe(2450);
    expect(resolveLevelInput({ kind: 'change', mm: -100 }, 2400)).toBe(2300);
    expect(formatLevelMm(2450.4)).toBe('2,450');
  });
});
