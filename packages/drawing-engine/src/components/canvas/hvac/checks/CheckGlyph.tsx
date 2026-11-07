'use client';

/**
 * A design check's severity as a sign: an error a red octagon with "!", a warning an amber triangle with "!", a note
 * a blue circle with "i" (DESIGN_CHECK_COLORS). Crisp at any size; a white rim keeps it readable on any background.
 */
import type { ValidationLevel } from '../../../../vrf/rules/validation-engine';
import { DESIGN_CHECK_COLORS } from '../hvacServiceColors';

export function CheckGlyph({ level, size = 18, className }: { level: ValidationLevel; size?: number; className?: string }) {
  const colors = DESIGN_CHECK_COLORS[level];
  const mark = colors.ink;
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={className} aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      {level === 'error' ? (
        <>
          <polygon points="6.3,1 13.7,1 19,6.3 19,13.7 13.7,19 6.3,19 1,13.7 1,6.3" fill={colors.fill} stroke="#ffffff" strokeWidth={1.6} strokeLinejoin="round" />
          <rect x={8.9} y={4.6} width={2.2} height={7.2} rx={1.1} fill={mark} />
          <circle cx={10} cy={14.6} r={1.35} fill={mark} />
        </>
      ) : level === 'warning' ? (
        <>
          <path d="M10 1.4 L19 17.6 L1 17.6 Z" fill="#ffffff" stroke="#ffffff" strokeWidth={2.6} strokeLinejoin="round" />
          <path d="M10 1.4 L19 17.6 L1 17.6 Z" fill={colors.fill} stroke={colors.edge} strokeWidth={1.1} strokeLinejoin="round" />
          <rect x={9} y={6.4} width={2} height={6.2} rx={1} fill={mark} />
          <circle cx={10} cy={14.9} r={1.2} fill={mark} />
        </>
      ) : (
        <>
          <circle cx={10} cy={10} r={9} fill={colors.fill} stroke="#ffffff" strokeWidth={1.6} />
          <circle cx={10} cy={5.8} r={1.35} fill={mark} />
          <rect x={8.95} y={8.2} width={2.1} height={6.8} rx={1.05} fill={mark} />
        </>
      )}
    </svg>
  );
}
