// Global formatters per CLAUDE.md sec. 8: callers pass the currency / country
// code from the owning gym (gyms.currency, gyms.country) instead of hardcoding
// "₹" or "+91" anywhere in the UI. v1 defaults are IN / INR but the helpers
// must not assume India.

// ─── currency ──────────────────────────────────────────────────────────────
//
// We cache Intl.NumberFormat instances per (locale, currency) pair -- the
// constructor is non-trivial and these helpers are called for every plan row,
// every receipt, every dashboard tile. The cache key keeps that work to once
// per gym per session.
const CURRENCY_FORMATTER_CACHE = new Map<string, Intl.NumberFormat>();

// Locale tags that give the right grouping for a given currency. en-IN groups
// at lakh/crore for INR ("1,00,000" not "100,000"). Add entries as we expand.
const CURRENCY_LOCALES: Record<string, string> = {
  INR: 'en-IN',
};

function getCurrencyFormatter(currencyCode: string): Intl.NumberFormat {
  const code = currencyCode.toUpperCase();
  const locale = CURRENCY_LOCALES[code] ?? 'en-US';
  const key = `${locale}|${code}`;
  const cached = CURRENCY_FORMATTER_CACHE.get(key);
  if (cached) return cached;
  const fmt = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: code,
    // Plans/payments store whole units (we multiply by 100 at the Razorpay
    // boundary). Trim fractional digits so "₹1500" doesn't render as "₹1,500.00".
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });
  CURRENCY_FORMATTER_CACHE.set(key, fmt);
  return fmt;
}

export function formatCurrency(amount: number, currencyCode: string): string {
  if (!Number.isFinite(amount)) return '—';
  return getCurrencyFormatter(currencyCode).format(amount);
}

// Bare currency symbol for input labels ("Price (₹)"). Pulled from the same
// formatter so it stays in lockstep with formatCurrency output. Intl exposes
// the symbol via formatToParts; fall back to the raw code if the runtime
// (older JSDOM, exotic currencies) doesn't surface it.
export function getCurrencySymbol(currencyCode: string): string {
  const parts = getCurrencyFormatter(currencyCode).formatToParts(0);
  const symbol = parts.find((p) => p.type === 'currency')?.value;
  return symbol ?? currencyCode.toUpperCase();
}

// ─── phone ─────────────────────────────────────────────────────────────────
//
// Stored as E.164 ("+919820014523"). Display-formatting is country-specific:
// India uses 5+5 grouping ("+91 98200 14523"). Anything we don't recognize
// renders as-is so we never crash on unexpected input.

const COUNTRY_DIAL_CODES: Record<string, string> = {
  IN: '+91',
};

export function formatPhone(number: string, countryCode: string): string {
  if (!number) return '';
  const code = countryCode.toUpperCase();
  const dial = COUNTRY_DIAL_CODES[code];
  if (!dial) return number;

  // Accept either E.164 (+919820014523) or raw 10-digit (9820014523).
  const trimmed = number.trim();
  const withoutDial = trimmed.startsWith(dial)
    ? trimmed.slice(dial.length)
    : trimmed.replace(/^\+/, '');
  const digits = withoutDial.replace(/\D/g, '');

  if (code === 'IN') {
    // India: exactly 10 subscriber digits. Anything else is malformed -- return
    // the original so callers can see what came in instead of silently truncating.
    if (digits.length !== 10) return number;
    return `${dial} ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }

  return number;
}
