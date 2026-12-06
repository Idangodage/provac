import type { HvacElement } from '../../../types';

/**
 * The colours the plan draws an element's symbol in: its outline, its light translucent fill, its detail lines and
 * its selection halo and hover ring. One table, read by the plan renderer and by the 3D view, which shows these
 * colours through the 2D -> 3D handover (hybrid/planTone.ts).
 */
export interface HvacPlanPalette {
  stroke: string;
  fill: string;
  detail: string;
  halo: string;
  hover: string;
}

/** An element's plan colours; red when it is placed where it cannot go. */
export function hvacPlanPalette(element: Pick<HvacElement, 'type' | 'category'>, valid: boolean): HvacPlanPalette {
  if (!valid) {
    return {
      stroke: '#B91C1C',
      fill: 'rgba(185,28,28,0.08)',
      detail: 'rgba(185,28,28,0.75)',
      halo: '#DC2626',
      hover: '#F97316',
    };
  }

  switch (element.type) {
    case 'packaged-ac':
    case 'air-handler':
      return {
        stroke: '#1D4ED8',
        fill: 'rgba(29,78,216,0.08)',
        detail: 'rgba(29,78,216,0.85)',
        halo: '#1D4ED8',
        hover: '#3B82F6',
      };
    case 'outdoor-unit':
    case 'condensing-unit':
      return {
        stroke: '#0F766E',
        fill: 'rgba(15,118,110,0.10)',
        detail: 'rgba(15,118,110,0.85)',
        halo: '#0F766E',
        hover: '#14B8A6',
      };
    case 'condensate-gully':
    case 'condensate-pipe':
      return {
        stroke: '#0369A1',
        fill: 'rgba(3,105,161,0.10)',
        detail: 'rgba(3,105,161,0.88)',
        halo: '#0284C7',
        hover: '#0EA5E9',
      };
    case 'remote-controller':
    case 'control-panel':
      return {
        stroke: '#B45309',
        fill: 'rgba(180,83,9,0.10)',
        detail: 'rgba(146,64,14,0.85)',
        halo: '#D97706',
        hover: '#F59E0B',
      };
    case 'filter':
    case 'accessory':
    case 'duct':
    case 'refrigerant-pipe':
    case 'refrigerant-pipe-pair':
    case 'refrigerant-branch-kit':
      return {
        stroke: '#475569',
        fill: 'rgba(71,85,105,0.08)',
        detail: 'rgba(71,85,105,0.78)',
        halo: '#475569',
        hover: '#0EA5E9',
      };
    default:
      return {
        stroke: '#1D4ED8',
        fill: 'rgba(37,99,235,0.08)',
        detail: 'rgba(37,99,235,0.80)',
        halo: '#1D4ED8',
        hover: '#059669',
      };
  }
}
