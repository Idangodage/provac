/**
 * The colour of each service, in one place. The plan paints its ducts, pipes and drains with these, and every legend,
 * tick, dot and chip in the panels reads them too, so a swatch always matches the line it stands for.
 *
 * - Supply air blue, return air teal.
 * - Refrigerant gas BLUE (the cold suction line) and liquid COPPER, as the plan, 3D and unit figures draw them.
 * - Condensate drains GREEN, the colour ASME A13.1 gives water lines: never read as the blue gas line or the teal
 *   return duct.
 *
 * The `*Class` strings are whole Tailwind class names (the build scans this file), for chips that take a class.
 */
export const HVAC_SERVICE_COLORS = {
  supply: { stroke: '#1d4ed8', fill: 'rgba(59,130,246,0.12)', dot: '#1d4ed8' },
  return: { stroke: '#0f766e', fill: 'rgba(20,184,166,0.12)', dot: '#0f766e' },
  gas: {
    core: '#1F6FB2', insulation: '#D2E2F1', sheen: '#7FB2E0', dot: '#1F6FB2', text: '#1a5d96',
    chipClass: 'bg-[#e8f1f9] text-[#1a5d96]',
  },
  liquid: {
    core: '#B5742F', insulation: '#F1E4CD', sheen: '#E3A968', dot: '#B5742F', text: '#8a5320',
    chipClass: 'bg-[#f7eee2] text-[#8a5320]',
  },
  drain: {
    edge: '#166534', insulation: '#86efac', sheen: '#dcfce7', selected: '#16a34a', dot: '#16a34a', text: '#14532d',
    tagFill: '#f0fdf4', tagStroke: '#86efac',
  },
} as const;

export type HvacService = keyof typeof HVAC_SERVICE_COLORS;

/**
 * The design checks' severities, after the safety-sign convention (ISO 7010 / ANSI Z535): an error red with a white
 * mark, a warning amber-yellow with a dark mark, a note blue with a white mark. Amber, not the duct hangers' brown.
 */
export const DESIGN_CHECK_COLORS = {
  error: { fill: '#dc2626', edge: '#ffffff', ink: '#ffffff', text: '#b91c1c', soft: '#fef2f2', border: '#fecaca', label: 'Error' },
  warning: { fill: '#fbbf24', edge: '#b45309', ink: '#1c1917', text: '#92400e', soft: '#fffbeb', border: '#fde68a', label: 'Warning' },
  advisory: { fill: '#2563eb', edge: '#ffffff', ink: '#ffffff', text: '#1d4ed8', soft: '#eff6ff', border: '#bfdbfe', label: 'Note' },
  information: { fill: '#64748b', edge: '#ffffff', ink: '#ffffff', text: '#475569', soft: '#f8fafc', border: '#e2e8f0', label: 'Info' },
} as const;

/** The one colour that stands for a service in a legend, a tick or a dot. */
export function serviceDotColor(service: HvacService): string {
  return HVAC_SERVICE_COLORS[service].dot;
}
