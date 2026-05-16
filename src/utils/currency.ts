// Indian currency formatting per CLAUDE.md §8: ₹ + Indian comma grouping
// (lakh/crore -- "1,00,000" not "100,000"). We store integer rupees, so no
// fractional digits.

const FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

export function formatINR(rupees: number): string {
  if (!Number.isFinite(rupees)) return '—';
  return FORMATTER.format(rupees);
}
