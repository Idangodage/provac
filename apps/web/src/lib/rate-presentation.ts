export const RATE_CATEGORIES = [
  ["DUCTWORK", "Ductwork"], ["FITTINGS", "Fittings"], ["TERMINALS", "Air terminals"],
  ["EQUIPMENT", "Equipment"], ["VRF_PIPING", "VRF piping"], ["INSULATION", "Insulation"],
  ["SUPPORTS", "Supports"], ["ACCESSORIES", "Accessories"], ["ELECTRICAL", "Electrical"],
  ["CONTROLS", "Controls"], ["TESTING", "Testing"], ["MISCELLANEOUS", "Miscellaneous"],
] as const;

export type RateCategory = (typeof RATE_CATEGORIES)[number][0];
export function categoryLabel(value: string) { return RATE_CATEGORIES.find(([id]) => id === value)?.[1] ?? value; }
export function currencyAmount(amount: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount); }
  catch { return `${currency} ${amount.toFixed(2)}`; }
}
