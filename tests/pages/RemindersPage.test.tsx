import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { MessageLogWithRefs } from '../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  listMessageLog: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/messageLogList', () => ({ listMessageLog: mocks.listMessageLog }));

import RemindersPage from '../../src/pages/RemindersPage';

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

function makeLog(overrides: Partial<MessageLogWithRefs> = {}): MessageLogWithRefs {
  return {
    id: 'log-1',
    gym_id: 'g1',
    member_id: 'm-1',
    type: 'reminder',
    status: 'sent',
    sent_at: '2026-05-15T09:00:00Z',
    sent_on: '2026-05-15',
    provider_message_id: 'wa-1',
    error: null,
    created_at: '2026-05-15T09:00:00Z',
    members: { name: 'Asha Patel' },
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter
      initialEntries={['/reminders']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/reminders" element={<RemindersPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.useAuth.mockReturnValue(authenticated());
  mocks.listMessageLog.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('RemindersPage', () => {
  it('renders nothing while unauthenticated', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' } as AuthState);
    renderPage();
    expect(screen.queryByRole('heading', { name: /^reminders$/i })).not.toBeInTheDocument();
  });

  it('shows the loading skeleton while listMessageLog is in-flight', () => {
    mocks.listMessageLog.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText(/loading reminders/i)).toBeInTheDocument();
  });

  it('renders the empty state when no entries', async () => {
    mocks.listMessageLog.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await waitFor(() =>
      expect(screen.getByText(/no whatsapp activity yet/i)).toBeInTheDocument(),
    );
  });

  it('renders sent expiry reminder with member name, type label, status pill', async () => {
    mocks.listMessageLog.mockResolvedValue({ ok: true, data: [makeLog()] });
    renderPage();
    await waitFor(() =>
      expect(screen.getAllByText('Asha Patel').length).toBeGreaterThan(0),
    );
    // The label is concatenated with the time in the same text node
    // ("Expiry reminder · 03:30"), so we use a regex matcher.
    expect(screen.getAllByText(/expiry reminder/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sent').length).toBeGreaterThan(0);
  });

  it('renders receipt type with friendly label', async () => {
    mocks.listMessageLog.mockResolvedValue({
      ok: true,
      data: [makeLog({ type: 'receipt' })],
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getAllByText(/payment receipt/i).length).toBeGreaterThan(0),
    );
  });

  it('renders daily_summary type with friendly label', async () => {
    mocks.listMessageLog.mockResolvedValue({
      ok: true,
      data: [makeLog({ type: 'daily_summary' })],
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getAllByText(/daily summary/i).length).toBeGreaterThan(0),
    );
  });

  it('renders a failed entry with the error text', async () => {
    mocks.listMessageLog.mockResolvedValue({
      ok: true,
      data: [
        makeLog({ status: 'failed', error: 'AiSensy 500: rate limited' }),
      ],
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getAllByText('Failed').length).toBeGreaterThan(0),
    );
    expect(screen.getAllByText(/aisensy 500/i).length).toBeGreaterThan(0);
  });

  it('renders unknown type verbatim + neutral pill (defensive)', async () => {
    mocks.listMessageLog.mockResolvedValue({
      ok: true,
      data: [makeLog({ type: 'mystery_event', status: 'queued' })],
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getAllByText(/mystery_event/).length).toBeGreaterThan(0),
    );
    expect(screen.getAllByText('Queued').length).toBeGreaterThan(0);
  });

  it('renders the error state and Try again button when listMessageLog fails', async () => {
    mocks.listMessageLog.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'connection lost' },
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByText(/couldn't load reminders/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/connection lost/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
