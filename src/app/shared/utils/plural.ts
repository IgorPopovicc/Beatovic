/** Bosnian plural for cart lines: 1 stavka, 2–4 stavke, 5+ (and 11–14) stavki. */
export function cartItemsLabel(count: number): string {
  const n = Math.abs(Math.trunc(Number(count) || 0));
  const lastTwo = n % 100;
  const last = n % 10;
  if (last === 1 && lastTwo !== 11) return `${n} stavka`;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${n} stavke`;
  return `${n} stavki`;
}
