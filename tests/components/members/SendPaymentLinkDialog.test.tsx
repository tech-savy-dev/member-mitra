import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, Plan } from '../../../src/types/models';
import type { SendPaymentLinkSuccess } from '../../../src/lib/sendPaymentLink';

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  toast: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock('../../../src/lib/sendPaymentLink', () => ({
  sendPaymentLinkRequest: mocks.send,
}));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import SendPaymentLinkDialog from '../../../src/components/members/SendPaymentLinkDialog';

function memberRow(overrides: Partial<Member> = {}): Member {
  return {
    id: 'm-1',
    gym_id: 'g-1',
    name: 'Rohan Sharma',
    phone: '+919820014523',
    email: null,
    joined_on: '2026-01-15',
    plan_id: 'p-1',
    current_expiry_date: '2026-06-15',
    status: 'active',
    created_at: '2026-01-15T00:00:00Z',
    updated_at: '2026-01-15T00:00:00Z',
    ...overrides,
  };
}

function planRow(overrides: Partial<Plan> = {}): Plan {
  return {
    id: 'p-1',
    gym_id: 'g-1',
    name: 'Monthly',
    duration_days: 30,
    price: 1500,
    created_at: '2026-05-15T00:00:00Z',
    updated_at: '2026-05-15T00:00:00Z',
    ...overrides,
  };
}

function renderDialog(props: {
  open?: boolean;
  member?: Member;
  plan?: Plan;
  currencyCode?: string;
  onOpenChange?: (open: boolean) => void;
  onSent?: (data: SendPaymentLinkSuccess) => void;
} = {}) {
  return render(
    <SendPaymentLinkDialog
      open={props.open ?? true}
      onOpenChange={props.onOpenChange ?? (() => {})}
      member={props.member ?? memberRow()}
      plan={props.plan ?? planRow()}
      currencyCode={props.currencyCode ?? 'INR'}
      onSent={props.onSent}
    />,
  );
}

beforeEach(() => {
  mocks.send.mockReset();
  mocks.toast.mockReset();
  mocks.writeText.mockReset();
  // JSDOM has no clipboard by default; stub it per test.
  Object.assign(navigator, {
    clipboard: { writeText: mocks.writeText },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('SendPaymentLinkDialog', () => {
  it('renders nothing when open=false', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('idle: shows member + plan + INR amount and a Send button', () => {
    renderDialog({
      member: memberRow({ name: 'Asha Patel', phone: '+919876543210' }),
      plan: planRow({ name: 'Quarterly', price: 4000 }),
    });
    expect(screen.getByText('Asha Patel')).toBeInTheDocument();
    expect(screen.getByText('+919876543210')).toBeInTheDocument();
    expect(screen.getByText('Quarterly')).toBeInTheDocument();
    expect(screen.getByText('₹4,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send link/i })).toBeEnabled();
  });

  it('renders non-INR currency via formatCurrency', () => {
    renderDialog({
      currencyCode: 'USD',
      plan: planRow({ price: 25 }),
    });
    expect(screen.getByText(/\$25/)).toBeInTheDocument();
  });

  it('happy path: sending → success, toasts, posts memberId+planId', async () => {
    mocks.send.mockResolvedValue({
      ok: true,
      data: {
        shortUrl: 'https://rzp.io/abc',
        paymentId: 'pay-1',
        reused: false,
        whatsappSent: true,
        whatsappError: null,
      },
    });
    const onSent = vi.fn();
    renderDialog({ onSent, member: memberRow({ id: 'm-7' }), plan: planRow({ id: 'p-7' }) });

    fireEvent.click(screen.getByRole('button', { name: /send link/i }));
    await waitFor(() =>
      expect(screen.getByText(/link created and whatsapp sent/i)).toBeInTheDocument(),
    );

    expect(mocks.send).toHaveBeenCalledWith({ memberId: 'm-7', planId: 'p-7' });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Payment link sent' }),
    );
    expect(onSent).toHaveBeenCalledWith(
      expect.objectContaining({ shortUrl: 'https://rzp.io/abc', whatsappSent: true }),
    );
    // The short_url is rendered as a clickable link for copy-by-hand fallback.
    expect(screen.getByRole('link', { name: /rzp\.io\/abc/i })).toHaveAttribute(
      'href',
      'https://rzp.io/abc',
    );
    // After success the footer collapses to a single "Done" button.
    expect(screen.getByRole('button', { name: /done/i })).toBeInTheDocument();
  });

  it('whatsappSent=false: warning toast + copy button visible; clicking copies to clipboard', async () => {
    mocks.send.mockResolvedValue({
      ok: true,
      data: {
        shortUrl: 'https://rzp.io/zzz',
        paymentId: 'pay-2',
        reused: false,
        whatsappSent: false,
        whatsappError: { code: 'send_failed', message: 'AiSensy 500' },
      },
    });
    mocks.writeText.mockResolvedValue(undefined);

    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /send link/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/link created — whatsapp delivery failed/i),
      ).toBeInTheDocument(),
    );

    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'warning' }),
    );

    fireEvent.click(screen.getByRole('button', { name: /copy payment link/i }));
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledWith('https://rzp.io/zzz'));
    expect(await screen.findByText(/^copied$/i)).toBeInTheDocument();
  });

  it('reused + whatsappSent=false (race recovery): info toast', async () => {
    mocks.send.mockResolvedValue({
      ok: true,
      data: {
        shortUrl: 'https://rzp.io/reused',
        paymentId: 'pay-3',
        reused: true,
        whatsappSent: false,
        whatsappError: null,
      },
    });

    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /send link/i }));

    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'info', title: 'Existing link reused' }),
    );
  });

  it('error: surfaces message in alert, swaps Send → Retry, retry succeeds on second attempt', async () => {
    mocks.send.mockResolvedValueOnce({
      ok: false,
      error: { code: 'payment_link_failed', message: 'Razorpay rejected the request.' },
    });
    mocks.send.mockResolvedValueOnce({
      ok: true,
      data: {
        shortUrl: 'https://rzp.io/retry',
        paymentId: 'pay-4',
        reused: false,
        whatsappSent: true,
        whatsappError: null,
      },
    });

    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /send link/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/razorpay rejected the request/i)).toBeInTheDocument();
    const retryButton = screen.getByRole('button', { name: /retry/i });
    expect(retryButton).toBeInTheDocument();
    fireEvent.click(retryButton);
    await waitFor(() =>
      expect(screen.getByText(/link created and whatsapp sent/i)).toBeInTheDocument(),
    );
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it('Cancel closes without invoking the edge function', () => {
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('sending state: Send button is busy and Cancel is disabled while in-flight', async () => {
    // Deferred-promise pattern: capture the resolver so the test can pin the
    // dialog in `sending` long enough to assert on the disabled/aria-busy
    // state, then release it.
    let resolveSend!: (value: unknown) => void;
    mocks.send.mockReturnValue(
      new Promise((r) => {
        resolveSend = r;
      }),
    );

    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /send link/i }));

    const sendBtn = await screen.findByRole('button', { name: /send link/i });
    expect(sendBtn).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: /^cancel$/i })).toBeDisabled();

    resolveSend({
      ok: true,
      data: {
        shortUrl: 'https://rzp.io/x',
        paymentId: 'pay-x',
        reused: false,
        whatsappSent: true,
        whatsappError: null,
      },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /done/i })).toBeInTheDocument());
  });
});
