import { describe, expect, it } from 'vitest';

import { DEFAULT_ARCHITECTURAL_OBJECT_LIBRARY } from '../../../data/architectural-object-library';

import { buildOpeningRenderOptions } from './openingRenderOptions';

describe('hosted opening appearance in every 3D view', () => {
  it('uses the saved symbol handing and catalog subtype even without a supplied catalog', () => {
    const options = buildOpeningRenderOptions([
      { id: 'door', symbolId: 'door-double-1600', properties: { swingDirection: 'right', doorOpenSide: 'negative' } },
      { id: 'window', symbolId: 'window-fixed-1200', properties: {} },
      { id: 'slider', symbolId: 'door-sliding-1500', properties: {} },
    ], new Map());
    expect(options.door).toMatchObject({ doorType: 'double-swing', swingDirection: 'right', openSide: 'negative', material: 'wood' });
    expect(options.window).toMatchObject({ windowType: 'fixed', frameMaterial: 'aluminum' });
    expect(options.slider).toMatchObject({ doorType: 'sliding', material: 'glass', hardware: 'slider' });
  });

  it('honors custom definitions and valid instance overrides without accepting arbitrary material values', () => {
    const source = DEFAULT_ARCHITECTURAL_OBJECT_LIBRARY.find((definition) => definition.id === 'door-single-900')!;
    const definitions = new Map([[source.id, { ...source, type: 'overhead', hardware: 'none' as const, material: 'metal' as const }]]);
    const options = buildOpeningRenderOptions([
      { id: 'custom', symbolId: source.id, properties: { material: 'composite', hardware: 'knob' } },
      { id: 'invalid', symbolId: source.id, properties: { material: 'invalid', hardware: true } },
      { id: 'furniture', symbolId: 'furn-bed-single', properties: {} },
      { id: 'missing', symbolId: 'unknown', properties: {} },
    ], definitions);
    expect(options.custom).toMatchObject({ doorType: 'overhead', material: 'composite', hardware: 'knob' });
    expect(options.invalid).toMatchObject({ material: 'metal', hardware: 'none' });
    expect(Object.keys(options)).toEqual(['custom', 'invalid']);
  });
});
