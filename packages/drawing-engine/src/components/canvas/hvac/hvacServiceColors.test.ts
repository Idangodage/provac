import { describe, expect, it } from 'vitest';

import { HVAC_SERVICE_COLORS, serviceDotColor } from './hvacServiceColors';

/** A colour's hue in degrees (0–360) from #rrggbb. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe('the services\' colours', () => {
  it('paint gas blue and liquid copper, as the plan, 3D and unit figures draw them', () => {
    expect(hue(HVAC_SERVICE_COLORS.gas.core)).toBeGreaterThan(195);
    expect(hue(HVAC_SERVICE_COLORS.gas.core)).toBeLessThan(230);
    expect(hue(HVAC_SERVICE_COLORS.liquid.core)).toBeGreaterThan(20);
    expect(hue(HVAC_SERVICE_COLORS.liquid.core)).toBeLessThan(45);
  });

  it('paint drains green: well apart from the blue gas line and the teal return duct', () => {
    const drain = hue(HVAC_SERVICE_COLORS.drain.dot);
    expect(drain).toBeGreaterThan(100);
    expect(drain).toBeLessThan(160);
    expect(apart(drain, hue(HVAC_SERVICE_COLORS.gas.dot))).toBeGreaterThan(50);
    expect(apart(drain, hue(HVAC_SERVICE_COLORS.return.dot))).toBeGreaterThan(25);
    expect(apart(hue(HVAC_SERVICE_COLORS.drain.edge), hue(HVAC_SERVICE_COLORS.return.stroke))).toBeGreaterThan(25);
  });

  it('give every legend dot the colour its line is drawn in', () => {
    expect(serviceDotColor('gas')).toBe(HVAC_SERVICE_COLORS.gas.core);
    expect(serviceDotColor('liquid')).toBe(HVAC_SERVICE_COLORS.liquid.core);
    expect(serviceDotColor('supply')).toBe(HVAC_SERVICE_COLORS.supply.stroke);
    expect(serviceDotColor('return')).toBe(HVAC_SERVICE_COLORS.return.stroke);
  });
});
