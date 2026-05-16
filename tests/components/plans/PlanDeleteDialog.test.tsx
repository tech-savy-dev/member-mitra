import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plan } from '../../../src/types/models';

const mocks = vi.hoisted(() => ({
  deletePlan: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/plans', () => ({ deletePlan: mocks.deletePlan }));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import PlanDeleteDialog from '../../../src/components/plans/PlanDeleteDialog';

function planRow(overrides: Partial<Plan> = {}): Plan {
  return {
    id: 'p-1',
    gym_id: 'g-1',
    name: 'Monthly',
    duration_days: 30,
    price_inr: 1500,
    created_at: '2026-05-15T00:00:00Z',
    updated_at: '2026-05-15T00:00:00Z',
    ...overrides,
  };
}

function renderDialog(props: {
  open?: boolean;
  plan?: Plan;
  onDeleted?: (id: string) => void;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  return render(
    <PlanDeleteDialog
      open={props.open ?? true}
      onOpenChange={props.onOpenChange ?? (() => {})}
      plan={props.plan ?? planRow()}
      onDeleted={props.onDeleted ?? (() => {})}
    />,
  );
}

beforeEach(() => {
  mocks.deletePlan.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('PlanDeleteDialog', () => {
  it('renders nothing when open=false', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('quotes the plan name in the title and explains the SET NULL behavior', () => {
    renderDialog({ plan: planRow({ name: 'Annual Pro' }) });
    expect(
      screen.getByRole('heading', { name: /delete annual pro\?/i }),
    ).toBeInTheDocument();
    // Body should reassure that members are not deleted -- they keep their
    // expiry date and just lose the plan reference.
    expect(screen.getByText(/keep their current expiry date/i)).toBeInTheDocument();
    expect(screen.getByText(/no plan/i)).toBeInTheDocument();
  });

  it('Cancel closes without calling deletePlan', () => {
    const onOpenChange = vi.fn();
    const onDeleted = vi.fn();
    renderDialog({ onOpenChange, onDeleted });
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.deletePlan).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('on success: calls onDeleted, toasts success, closes', async () => {
    mocks.deletePlan.mockResolvedValue({ ok: true, data: null });
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    renderDialog({ onDeleted, onOpenChange, plan: planRow({ id: 'p-7' }) });
    fireEvent.click(screen.getByRole('button', { name: /delete plan/i }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('p-7'));
    expect(mocks.deletePlan).toHaveBeenCalledWith('p-7');
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Plan deleted' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on not_found: still calls onDeleted, toasts warning, closes (someone else got there first)', async () => {
    mocks.deletePlan.mockResolvedValue({
      ok: false,
      error: { code: 'not_found', message: 'Plan not found.' },
    });
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    renderDialog({ onDeleted, onOpenChange, plan: planRow({ id: 'p-gone' }) });
    fireEvent.click(screen.getByRole('button', { name: /delete plan/i }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('p-gone'));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'warning', title: 'Already gone' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on other error: surfaces in alert, keeps dialog open, no onDeleted, no toast', async () => {
    mocks.deletePlan.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    renderDialog({ onDeleted, onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: /delete plan/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/could not reach the server/i)).toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
