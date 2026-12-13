/**
 * Display rules for sizes.
 *
 * One shoe size reaches the shop in several spellings: 43 1/3, 43.1/3, 43,1/3, 431/3 or
 * 43.3333333333333. The backend groups the spellings it knows under one standard label. These
 * helpers give the same label to a value it has not grouped, so that a customer never reads a raw
 * decimal. They change text only: ids, stock and everything sent to the API stay those of the
 * original value.
 */

/** Written between the whole part and the fraction: "43 1/3". Same form as the backend labels. */
const FRACTION_SEPARATOR = ' ';

const SPACED_FRACTION = /^(\d{1,3})[ .,]([12])\/([23])$/;
const GLUED_FRACTION = /^(\d{2})([12])\/([23])$/;
const DECIMAL = /^(\d{1,3})[.,](\d+)$/;
const STANDARD_FRACTION = /^(\d{1,3}) ([12])\/3$/;

function withFraction(whole: string, numerator: string, denominator: string): string | null {
  if (denominator === '2') return numerator === '1' ? `${whole}.5` : null;
  return `${whole}${FRACTION_SEPARATOR}${numerator}/3`;
}

/** Standard label of a size value. Values that are not a numeric size (XL, L/S, 134-140) are only trimmed. */
export function formatSizeLabel(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';

  const fraction = SPACED_FRACTION.exec(text) ?? GLUED_FRACTION.exec(text);
  if (fraction) return withFraction(fraction[1], fraction[2], fraction[3]) ?? text;

  const decimal = DECIMAL.exec(text);
  if (!decimal) return text;

  const [, whole, digits] = decimal;
  // 43.3333333333333 and 38.6666666666667 are thirds that an import wrote out as decimals.
  if (/^3{2,}$/.test(digits)) return `${whole}${FRACTION_SEPARATOR}1/3`;
  if (/^6+7?$/.test(digits) && digits.length >= 2) return `${whole}${FRACTION_SEPARATOR}2/3`;
  // A double printed in full ends in other digits: 43.333333333333336, 38.666666666666664.
  if (digits.length >= 4) {
    const fraction = Number(`0.${digits}`);
    if (Math.abs(fraction - 1 / 3) < 1e-3) return `${whole}${FRACTION_SEPARATOR}1/3`;
    if (Math.abs(fraction - 2 / 3) < 1e-3) return `${whole}${FRACTION_SEPARATOR}2/3`;
  }

  const significant = digits.replace(/0+$/, '');
  return significant ? `${whole}.${significant}` : whole;
}

/** Numeric position of a size for sorting, or null when the size is not numeric. */
export function sizeSortValue(raw: unknown): number | null {
  const label = formatSizeLabel(raw);
  if (!label) return null;

  const fraction = STANDARD_FRACTION.exec(label.replace(FRACTION_SEPARATOR, ' '));
  if (fraction) return Number(fraction[1]) + Number(fraction[2]) / 3;

  // Plain decimals only: Number() would also read "1e3", "0x10" or "Infinity" as numbers.
  return /^\d+(\.\d+)?$/.test(label) ? Number(label) : null;
}

/** Numeric sizes ascending (43, 43 1/3, 43.5, 44), then the remaining labels alphabetically. */
export function compareSizeLabels(a: string, b: string): number {
  const left = sizeSortValue(a);
  const right = sizeSortValue(b);
  if (left !== null && right !== null) return left - right || a.localeCompare(b);
  if (left !== null) return -1;
  if (right !== null) return 1;
  return a.localeCompare(b);
}
