import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { Member } from '../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  listMembers: vi.fn(),
  getDashboardAggregates: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/members', () => ({ listMembers: mocks.listMembers }));
// 9.4: dashboard now fetches payment aggregates too. Mock alongside listMembers
// so we control loading/error/ready states for both fetches.
vi.mock('../../src/lib/paymentsAggregates', () => ({
  getDashboardAggregates: mocks.getDashboardAggregates,
  monthStartYMD: (ymd: string) => `${ymd.slice(0, 7)}-01`,
}));

// JSDOM has no ResizeObserver, and recharts SVG bloats snapshots. Stub the
// pieces DashboardPage imports with passthrough divs so chart cards render
// their headers / aria labels without exploding the test output.
vi.mock('recharts', () => {
  // Pass children through so the chart card layout still renders, but the
  // chart components themselves (LineChart / PieChart) swallow their
  // recharts-internal SVG children (defs, linearGradient, Cell, etc.) so
  // React doesn't warn about <defs> / <linearGradient> rendered into a div.
  const Passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const ChartHost = () => null;
  return {
    ResponsiveContainer: Passthrough,
    LineChart: ChartHost,
    Line: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
    Legend: () => null,
    PieChart: ChartHost,
    Pie: () => null,
    Cell: () => null,
  };
});

// DashboardPage now reads `useTheme()`. Stub it -- ThemeProvider would need
// real DOM + localStorage, which is overkill for these assertions.
vi.mock('../../src/components/ThemeProvider', () => ({
  useTheme: () => ({ mode: 'light', resolved: 'light', setMode: () => {}, toggle: () => {} }),
}));

import DashboardPage from '../../src/pages/DashboardPage';

function makeMember(overrides: Partial<Member>): Member {
  return {
    id: 'm-1',
    gym_id: 'g1',
    name: 'Test',
    phone: '+919820014523',
    email: null,
    joined_on: '2026-01-01',
    plan_id: null,
    current_expiry_date: null,
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function authenticated(): AuthState {
  return {
    status: 'authenticated',
    user: { id: 'u1' } as User,
    profile: {
      id: 'u1',
      gym_id: 'g1',
      full_name: 'Alice Singh',
      role: 'owner',
      created_at: '',
    },
    gym: {
      id: 'g1',
      name: 'Iron Temple',
      owner_email: 'a@b',
      owner_phone: '+919820014523',
      plan_type: 'free',
      country: 'IN',
      currency: 'INR',
      created_at: '',
    },
  } as AuthState;
}

function renderDashboard() {
  return render(
    <MemoryRouter
      initialEntries={['/dashboard']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/members" element={<div>MEMBERS_PAGE</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
  mocks.useAuth.mockReset();
  mocks.listMembers.mockReset();
  mocks.getDashboardAggregates.mockReset();
  // Default: empty list -> count 0. Specific tests can override.
  mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
  mocks.getDashboardAggregates.mockResolvedValue({
    ok: true,
    data: { monthlyRevenuePaise: 0, pendingPaise: 0, methodBreakdown: [] },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function awaitActiveCount(expected: string) {
  await waitFor(() => {
    const cards = screen.getAllByText(expected);
    expect(cards.length).toBeGreaterThan(0);
  });
}

describe('DashboardPage', () => {
  it('greets the owner by first name and names the gym in the description', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(
      screen.getByRole('heading', { name: /welcome back, alice/i, level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/iron temple/i)).toBeInTheDocument();
  });

  it('renders the four KPI stat cards', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByText('Active members')).toBeInTheDocument();
    expect(screen.getByText('Expiring this week')).toBeInTheDocument();
    expect(screen.getByText('Monthly revenue')).toBeInTheDocument();
    expect(screen.getByText('Pending payments')).toBeInTheDocument();
  });

  it('shows the Recent activity card with the empty state and a deep link to /members', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByRole('heading', { name: /recent activity/i })).toBeInTheDocument();
    expect(screen.getByText(/no activity yet/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /go to members/i })).toHaveAttribute(
      'href',
      '/members',
    );
  });

  it('renders nothing when auth state is not authenticated (defensive guard)', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' });
    const { container } = renderDashboard();
    expect(container.firstChild).toBeNull();
    // listMembers must not be called when unauthenticated.
    expect(mocks.listMembers).not.toHaveBeenCalled();
  });

  it('hides the owner-phone banner when the gym has a real owner_phone', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.queryByText(/daily summary is paused/i)).not.toBeInTheDocument();
  });

  it('shows the owner-phone banner when the gym still carries the placeholder', async () => {
    const muted = authenticated();
    if (muted.status === 'authenticated') {
      muted.gym = { ...muted.gym, owner_phone: '+910000000000' };
    }
    mocks.useAuth.mockReturnValue(muted);
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByText(/daily summary is paused/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /add phone number/i })).toHaveAttribute(
      'href',
      '/settings',
    );
  });
});

describe('DashboardPage — Active members KPI', () => {
  it('shows a loading placeholder before listMembers resolves', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockReturnValue(new Promise(() => {}));
    renderDashboard();
    // Both KPI tiles share the same loading state.
    expect(screen.getAllByText('…').length).toBeGreaterThanOrEqual(2);
  });

  it('counts only members whose derived status is "active"', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        // future expiry, stored active -> derived active
        makeMember({ id: '1', current_expiry_date: '2026-06-15', status: 'active' }),
        // future expiry, stored active -> derived active
        makeMember({ id: '2', current_expiry_date: '2027-01-01', status: 'active' }),
        // past expiry, stored active -> derived expired (NOT counted)
        makeMember({ id: '3', current_expiry_date: '2026-01-01', status: 'active' }),
        // stored paused -> NOT counted
        makeMember({ id: '4', current_expiry_date: '2026-06-15', status: 'paused' }),
        // no expiry yet, stored active -> derived active (new member, no plan)
        makeMember({ id: '5', current_expiry_date: null, status: 'active' }),
      ],
    });
    renderDashboard();
    await awaitActiveCount('3');
  });

  it('renders the PageError surface (title + lib message + retry CTA) when listMembers fails', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });
    renderDashboard();
    // Step 12.3c: dashboard now surfaces a visible PageError instead of
    // silently rendering em-dash glyphs in KPI tiles. The error message
    // comes from the failed fetch's lib (mocked here).
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /couldn't load dashboard/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/could not reach the server/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    // KPI tile labels are hidden in the error state -- the body is replaced
    // by the PageError card.
    expect(screen.queryByText('Active members')).not.toBeInTheDocument();
  });

  it('refetches when the retry button is clicked', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    mocks.useAuth.mockReturnValue(authenticated());
    // First call fails, second call succeeds.
    mocks.listMembers
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'network', message: 'Could not reach the server.' },
      })
      .mockResolvedValueOnce({ ok: true, data: [] });
    renderDashboard();
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /couldn't load dashboard/i }),
      ).toBeInTheDocument();
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: /try again/i }));
    // Tiles return after the successful retry.
    await awaitActiveCount('0');
    expect(mocks.listMembers).toHaveBeenCalledTimes(2);
  });
});

describe('DashboardPage — Expiring this week KPI', () => {
  // Today (IST) is 2026-05-15 in this block. Window = [today, today+7].
  it('counts members expiring within the next 7 days inclusive of today', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        // expires today -> counted as expiring (and active)
        makeMember({ id: '1', current_expiry_date: '2026-05-15', status: 'active' }),
        // expires in 7 days -> counted (last day of the window)
        makeMember({ id: '2', current_expiry_date: '2026-05-22', status: 'active' }),
        // expires in 8 days -> NOT counted (day after the window)
        makeMember({ id: '3', current_expiry_date: '2026-05-23', status: 'active' }),
        // far future -> NOT counted
        makeMember({ id: '4', current_expiry_date: '2027-01-01', status: 'active' }),
        // past expiry -> NOT counted (already expired)
        makeMember({ id: '5', current_expiry_date: '2026-05-14', status: 'active' }),
        // paused within window -> NOT counted (manual hold)
        makeMember({ id: '6', current_expiry_date: '2026-05-18', status: 'paused' }),
        // NULL expiry -> NOT counted
        makeMember({ id: '7', current_expiry_date: null, status: 'active' }),
      ],
    });
    renderDashboard();
    // Active = 4 (ids 1, 2, 3, 4, 7 -> derived active = 5? wait, id 5 expired)
    // Active derived: 1 (today, future-of-today inclusive), 2, 3, 4, 7 (NULL expiry, stored active)
    // = 5 active. Expiring = 2 (ids 1 and 2).
    await awaitActiveCount('5');
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows 0 when no members are within the expiry window', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({ id: '1', current_expiry_date: '2026-12-01', status: 'active' }),
        makeMember({ id: '2', current_expiry_date: null, status: 'active' }),
      ],
    });
    renderDashboard();
    // Active = 2, Expiring = 0. Placeholder revenue/pending tiles show '₹0'
    // (a different text node), so '0' alone uniquely identifies the expiring
    // KPI value.
    await awaitActiveCount('2');
    expect(screen.getByText('0')).toBeInTheDocument();
  });
});

describe('DashboardPage — Analytics charts', () => {
  it('renders both chart cards with headers + accessible labels', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByRole('heading', { name: /member growth/i })).toBeInTheDocument();
    expect(
      screen.getByText(/cumulative members over the last 6 months/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /payment methods/i })).toBeInTheDocument();
    // Charts expose role=img with an accessible label so screen readers
    // announce them even when the SVG is otherwise opaque.
    expect(screen.getByRole('img', { name: /member growth chart/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /payment methods chart/i })).toBeInTheDocument();
  });

  it('shows a chart placeholder copy while data is loading', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockReturnValue(new Promise(() => {}));
    renderDashboard();
    // 9.4: both the line chart AND the pie chart now show "Loading chart…"
    // in the loading state (previously the pie rendered mock data straight
    // away). Assert >=1 match instead of exactly one.
    expect(screen.getAllByText(/loading chart…/i).length).toBeGreaterThan(0);
  });

  it('hides the analytics section when listMembers fails (PageError takes over)', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });
    renderDashboard();
    // Step 12.3c: the dashboard body collapses to PageError on fetch failure,
    // so the chart cards (and their internal "Could not load chart data."
    // placeholder) no longer render at all. The PageError surface owns the
    // error UX from this point on.
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /couldn't load dashboard/i }),
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: /member growth/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/could not load chart data/i)).not.toBeInTheDocument();
  });
});

describe('DashboardPage — RBAC §14.4', () => {
  function authenticatedAs(role: string): AuthState {
    const base = authenticated() as Extract<AuthState, { status: 'authenticated' }>;
    return { ...base, profile: { ...base.profile, role } };
  }

  it('manager sees member KPIs but NOT money KPIs (no Monthly revenue, no Pending payments)', async () => {
    mocks.useAuth.mockReturnValue(authenticatedAs('manager'));
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByText('Active members')).toBeInTheDocument();
    expect(screen.getByText('Expiring this week')).toBeInTheDocument();
    expect(screen.queryByText('Monthly revenue')).not.toBeInTheDocument();
    expect(screen.queryByText('Pending payments')).not.toBeInTheDocument();
  });

  it('staff sees member KPIs but NOT money KPIs', async () => {
    mocks.useAuth.mockReturnValue(authenticatedAs('staff'));
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByText('Active members')).toBeInTheDocument();
    expect(screen.queryByText('Monthly revenue')).not.toBeInTheDocument();
    expect(screen.queryByText('Pending payments')).not.toBeInTheDocument();
  });

  it('manager + staff lose the Payment methods pie card', async () => {
    for (const role of ['manager', 'staff'] as const) {
      mocks.useAuth.mockReturnValue(authenticatedAs(role));
      const { unmount } = renderDashboard();
      // Member growth is universal -- everyone sees it.
      await screen.findByRole('heading', { name: /member growth/i });
      expect(screen.queryByRole('heading', { name: /payment methods/i })).not.toBeInTheDocument();
      unmount();
    }
  });

  it('owner still sees Monthly revenue + Pending payments + the Payment methods pie', async () => {
    mocks.useAuth.mockReturnValue(authenticatedAs('owner'));
    renderDashboard();
    await awaitActiveCount('0');
    expect(screen.getByText('Monthly revenue')).toBeInTheDocument();
    expect(screen.getByText('Pending payments')).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: /payment methods/i }),
    ).toBeInTheDocument();
  });
});
