import {
  DEFAULT_ARCHITECTURAL_OBJECT_LIBRARY,
  type ArchitecturalObjectDefinition,
  type DoorType,
  type WindowType,
} from '../../../data/architectural-object-library';
import type { SymbolInstance2D } from '../../../types';

import type { OpeningRenderOptions } from './Opening3DRenderer';

const catalog = new Map(DEFAULT_ARCHITECTURAL_OBJECT_LIBRARY.map((definition) => [definition.id, definition]));
const doorTypes: readonly DoorType[] = ['single-swing', 'double-swing', 'sliding', 'bi-fold', 'overhead'];
const windowTypes: readonly WindowType[] = ['casement', 'sliding', 'fixed', 'awning'];

function member<T extends string>(value: unknown, allowed: readonly T[], fallback?: T): T | undefined {
  return typeof value === 'string' && allowed.includes(value as T) ? value as T : fallback;
}

/** The hosted opening owns dimensions; its placed symbol owns appearance and handing. */
export function buildOpeningRenderOptions(
  symbols: readonly Pick<SymbolInstance2D, 'id' | 'symbolId' | 'properties'>[],
  definitions: ReadonlyMap<string, ArchitecturalObjectDefinition>,
): Record<string, OpeningRenderOptions> {
  const options: Record<string, OpeningRenderOptions> = {};
  for (const symbol of symbols) {
    const definition = definitions.get(symbol.symbolId) ?? catalog.get(symbol.symbolId);
    if (!definition || (definition.category !== 'doors' && definition.category !== 'windows')) continue;
    const properties = symbol.properties ?? {};
    options[symbol.id] = {
      ...(definition.category === 'doors' ? {
        doorType: member(definition.type, doorTypes, 'single-swing'),
        swingDirection: properties.swingDirection === 'right' ? 'right' : 'left',
        openSide: properties.doorOpenSide === 'negative' ? 'negative' : 'positive',
      } : {
        windowType: member(definition.type, windowTypes, 'casement'),
      }),
      material: member(properties.material, ['wood', 'metal', 'glass', 'composite'], definition.material),
      hardware: member(properties.hardware, ['lever', 'knob', 'slider', 'none'], definition.hardware),
      frameMaterial: member(properties.frameMaterial, ['wood', 'aluminum', 'uPVC', 'steel'], definition.frameMaterial),
    };
  }
  return options;
}
