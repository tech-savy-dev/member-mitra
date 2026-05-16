// Date helpers. We store ISO (UTC) in the DB and display DD/MM/YYYY in IST
// (CLAUDE.md §8). Date-only columns (joined_on, current_expiry_date) come back
// as YYYY-MM-DD strings -- no time-zone math needed; just reformat.

export function formatDateIN(value: string | null | undefined): string {
  if (!value) return '—';
  // Date-only string from Postgres: YYYY-MM-DD. Parse manually to avoid the
  // UTC-midnight-rolls-back-a-day trap that `new Date('2026-05-15')` causes
  // in IST (which is UTC+5:30).
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const [, y, m, d] = dateOnly;
    return `${d}/${m}/${y}`;
  }
  // Fall back for full timestamps: trust the runtime locale conversion to IST
  // via Intl, which respects the user's TZ but yields the same DD/MM/YYYY form.
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(dt);
}

// Today in Asia/Kolkata as YYYY-MM-DD. Used to default <input type="date">
// to the gym owner's "today" rather than UTC, which would roll back a day
// for the IST window 00:00-05:30.
export function todayIN(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  // en-CA renders YYYY-MM-DD natively.
  return fmt.format(new Date());
}

// Add a whole number of days to a YYYY-MM-DD date and return the new
// YYYY-MM-DD. Pure date math (no TZ) -- we work in UTC midnight on both ends
// so the result is the calendar day the gym owner expects regardless of host
// timezone. Used by assignPlan to compute joined_on + plan.duration_days.
// Returns null when the input isn't a YYYY-MM-DD string.
export function addDays(date: string | null | undefined, days: number): string | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  if (!Number.isInteger(days)) return null;
  const [, y, mo, d] = m;
  const utcMs = Date.UTC(Number(y), Number(mo) - 1, Number(d)) + days * 86_400_000;
  const next = new Date(utcMs);
  const yy = next.getUTCFullYear().toString().padStart(4, '0');
  const mm = (next.getUTCMonth() + 1).toString().padStart(2, '0');
  const dd = next.getUTCDate().toString().padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// Days from today (IST) until the given date. Negative = past. Null when
// the input is unparseable or missing. Used by computeMemberStatus and the
// dashboard "expiring this week" filter.
export function daysFromToday(value: string | null | undefined): number | null {
  if (!value) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  let target: Date;
  if (dateOnly) {
    const [, y, m, d] = dateOnly;
    target = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  } else {
    target = new Date(value);
    if (Number.isNaN(target.getTime())) return null;
  }
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diffMs = target.getTime() - todayUtc;
  return Math.round(diffMs / (24 * 60 * 60 * 1000));
}
