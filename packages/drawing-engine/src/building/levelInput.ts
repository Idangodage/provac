/**
 * A level typed by hand (plans/ceiling-height-typed.md): a plain number is the level, a signed one a change
 * ("2450" sets 2,450 mm; "+50" raises it 50 mm, "-100" lowers it 100). Millimetres unless a unit says otherwise:
 * "2.45 m", "245 cm", "2450 mm", "96in" or '96"', "8ft" or "8'", "8' 2"", "8ft 2in". "2,450" reads as 2450 (a
 * thousands comma: three digits after it); "2,45 m" as 2.45 m (a decimal comma). Pure.
 */

export interface LevelInput {
  /** level: set it there; change: move it by so much. */
  kind: 'level' | 'change';
  mm: number;
}

const UNIT_MM: Record<string, number> = {
  mm: 1, millimetre: 1, millimetres: 1, millimeter: 1, millimeters: 1,
  cm: 10, centimetre: 10, centimetres: 10, centimeter: 10, centimeters: 10,
  m: 1000, metre: 1000, metres: 1000, meter: 1000, meters: 1000,
  in: 25.4, inch: 25.4, inches: 25.4, '"': 25.4, '″': 25.4,
  ft: 304.8, foot: 304.8, feet: 304.8, "'": 304.8, '′': 304.8,
};

const NUMBER = String.raw`(\d+(?:[.,]\d+)?|[.,]\d+)`;
const UNIT = String.raw`(mm|millimetres?|millimeters?|cm|centimetres?|centimeters?|m|metres?|meters?|in|inch(?:es)?|ft|foot|feet|["'″′])?`;
const SINGLE = new RegExp(`^${NUMBER}\\s*${UNIT}$`, 'i');
const FEET_INCHES = new RegExp(String.raw`^${NUMBER}\s*(?:ft|foot|feet|['′])\s*-?\s*${NUMBER}\s*(?:in|inch(?:es)?|["″])?$`, 'i');

function number(text: string): number {
  // A comma with three digits after it (and none before a point) is a thousands mark; otherwise a decimal one.
  const plain = /^\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');
  return Number.parseFloat(plain);
}

/** What `text` asks, or null when it reads as neither a level nor a change. */
export function parseLevelInput(text: string): LevelInput | null {
  let rest = text.trim().replace(/\s+/g, ' ');
  if (!rest) return null;
  let kind: LevelInput['kind'] = 'level';
  let sign = 1;
  const signMatch = /^([+\-−])\s*/.exec(rest);
  if (signMatch) {
    kind = 'change';
    sign = signMatch[1] === '+' ? 1 : -1;
    rest = rest.slice(signMatch[0].length);
  }
  // Thousands commas only in a plain millimetre number ("2,450" or "2,450 mm").
  const thousands = /^(\d{1,3}(?:,\d{3})+)\s*(mm)?$/i.exec(rest);
  let mm: number | null = null;
  if (thousands) {
    mm = number(thousands[1]!);
  } else {
    const feetInches = FEET_INCHES.exec(rest);
    if (feetInches) {
      mm = number(feetInches[1]!) * 304.8 + number(feetInches[2]!) * 25.4;
    } else {
      const single = SINGLE.exec(rest);
      if (single) {
        const unit = (single[2] ?? 'mm').toLowerCase();
        const factor = UNIT_MM[unit];
        if (factor !== undefined) mm = number(single[1]!) * factor;
      }
    }
  }
  if (mm === null || !Number.isFinite(mm)) return null;
  return { kind, mm: Math.round(sign * mm * 10) / 10 };
}

/** The level it comes to from `fromMm`. */
export function resolveLevelInput(input: LevelInput, fromMm: number): number {
  return input.kind === 'level' ? input.mm : fromMm + input.mm;
}

/** "2,450" (whole millimetres, a thousands comma). */
export function formatLevelMm(mm: number): string {
  return Math.round(mm).toLocaleString('en-GB');
}
