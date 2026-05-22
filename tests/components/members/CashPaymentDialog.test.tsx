import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, Plan } from '../../../src/types/models';
import type { RecordCashPaymentSuccess } from '../../../src/lib/recordCashPayment';

const mocks = vi.hoisted(() => ({
  record: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/recordCashPayment', () => ({
  recordCashPaymentRequest: mocks.record,
}));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import CashPaymentDialog from '../../../src/components/members/CashPaymentDialog';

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
  onRecorded?: (data: RecordCashPaymentSuccess) => void;
} = {}) {
  return render(
    <CashPaymentDialog
      open={props.open ?? true}
      onOpenChange={props.onOpenChange ?? (() => {})}
      member={props.member ?? memberRow()}
      plan={props.plan ?? planRow()}
      currencyCode={props.currencyCode ?? 'INR'}
      onRecorded={props.onRecorded}
    />,
  );
}

const okData: RecordCashPaymentSuccess = {
  paymentId: 'pay-cash-1',
  paidOn: '2026-05-15',
  newExpiry: '2026-07-15',
  amountPaise: 150000,
  currency: 'INR',
  whatsappSent: true,
  whatsappError: null,
};

beforeEach(() => {
  mocks.record.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('CashPaymentDialog', () => {
  it('renders nothing when open=false', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('idle: shows member + plan + INR amount and a Record payment button', () => {
    renderDialog({
      member: memberRow({ name: 'Asha Patel', phone: '+919876543210' }),
      plan: planRow({ name: 'Quarterly', price: 4000 }),
    });
    expect(screen.getByText('Asha Patel')).toBeInTheDocument();
    expect(screen.getByText('+919876543210')).toBeInTheDocument();
    expect(screen.getByText('Quarterly')).toBeInTheDocument();
    expect(screen.getByText('₹4,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /record payment/i })).toBeEnabled();
  });

  it('renders non-INR currency via formatCurrency', () => {
    renderDialog({
      currencyCode: 'USD',
      plan: planRow({ price: 25 }),
    });
    expect(screen.getByText(/\$25/)).toBeInTheDocument();
  });

  it('happy path: sending → success, toasts, posts memberId+planId, surfaces new expiry', async () => {
    mocks.record.mockResolvedValue({ ok: true, data: okData });
    const onRecorded = vi.fn();
    renderDialog({
      onRecorded,
      member: memberRow({ id: 'm-7' }),
      plan: planRow({ id: 'p-7' }),
    });

    fireEvent.click(screen.getByRole('button', { name: /record payment/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/cash payment recorded — whatsapp receipt sent/i),
      ).toBeInTheDocument(),
    );

    expect(mocks.record).toHaveBeenCalledWith({ memberId: 'm-7', planId: 'p-7' });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Cash payment recorded' }),
    );
    expect(onRecorded).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: 'pay-cash-1', whatsappSent: true }),
    );
    // Success body surfaces the new expiry date (formatted as DD/MM/YYYY for IN).
    expect(screen.getByText('15/07/2026')).toBeInTheDocument();
    // Footer collapses to a single Done button.
    expect(screen.getByRole('button', { name: /done/i })).toBeInTheDocument();
  });

  it('whatsappSent=false: warning toast + manual-followup note in success body', async () => {
    mocks.record.mockResolvedValue({
      ok: true,
      data: {
        ...okData,
        whatsappSent: false,
        whatsappError: { code: 'provider_error', message: 'AiSensy 500' },
      },
    });

    renderDialog({ member: memberRow({ name: 'Asha Patel' }) });
    fireEvent.click(screen.getByRole('button', { name: /record payment/i }));
    await waitFor(() =>
      expect(
        screen.getByText(/cash payment recorded — whatsapp receipt failed/i),
      ).toBeInTheDocument(),
    );

    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'warning' }),
    );
    expect(
      screen.getByText(/inform asha patel about their updated expiry manually/i),
    ).toBeInTheDocument();
  });

  it('error: surfaces message in alert, swaps Record → Retry, retry succeeds on second attempt', async () => {
    mocks.record.mockResolvedValueOnce({
      ok: false,
      error: { code: 'record_failed', message: 'tenant gate raised on RPC' },
    });
    mocks.record.mockResolvedValueOnce({ ok: true, data: okData });

    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /record payment/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/tenant gate raised/i)).toBeInTheDocument();
    const retryButton = screen.getByRole('button', { name: /retry/i });
    expect(retryButton).toBeInTheDocument();
    fireEvent.click(retryButton);
    await waitFor(() =>
      expect(
        screen.getByText(/cash payment recorded — whatsapp receipt sent/i),
      ).toBeInTheDocument(),
    );
    expect(mocks.record).toHaveBeenCalledTimes(2);
  });

  it('Cancel closes without invoking the edge function', () => {
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('sending state: Record button is busy and Cancel is disabled while in-flight', async () => {
    // Deferred-promise pattern (#75): pin the dialog in `sending` to assert
    // the disabled / aria-busy state, then release the resolver.
    let resolveSend!: (value: unknown) => void;
    mocks.record.mockReturnValue(
      new Promise((r) => {
        resolveSend = r;
      }),
    );

    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /record payment/i }));

    const recordBtn = await screen.findByRole('button', { name: /record payment/i });
    expect(recordBtn).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: /^cancel$/i })).toBeDisabled();

    resolveSend({ ok: true, data: okData });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /done/i })).toBeInTheDocument(),
    );
  });

  it('formats the success-body amount from amountPaise (not plan.price)', async () => {
    // amountPaise=125000 -> 1250 whole. Lets us distinguish the success-body
    // amount (server-of-record) from the idle-state amount (plan.price).
    mocks.record.mockResolvedValue({
      ok: true,
      data: { ...okData, amountPaise: 125000 },
    });
    renderDialog({ plan: planRow({ price: 9999 }) });
    fireEvent.click(screen.getByRole('button', { name: /record payment/i }));
    await waitFor(() => expect(screen.getByText('₹1,250')).toBeInTheDocument());
  });
});
