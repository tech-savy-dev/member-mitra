import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Plan } from '../../../src/types/models';

const mocks = vi.hoisted(() => ({
  createPlan: vi.fn(),
  updatePlan: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/plans', () => ({
  createPlan: mocks.createPlan,
  updatePlan: mocks.updatePlan,
}));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return {
    ...actual,
    useToast: () => ({ toast: mocks.toast }),
  };
});

import PlanFormDialog from '../../../src/components/plans/PlanFormDialog';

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

beforeEach(() => {
  mocks.createPlan.mockReset();
  mocks.updatePlan.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─── CREATE MODE ───────────────────────────────────────────────────────────

describe('PlanFormDialog mode=create — render', () => {
  function renderCreate(overrides: { open?: boolean } = {}) {
    return render(
      <PlanFormDialog
        mode="create"
        open={overrides.open ?? true}
        onOpenChange={() => {}}
        gymId="g-1"
        currencyCode="INR"
        onCreated={() => {}}
      />,
    );
  }

  it('renders nothing when open=false', () => {
    renderCreate({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders the create title and empty 3-field form', () => {
    renderCreate();
    expect(screen.getByRole('heading', { name: /add plan/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/^name/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/duration \(days\)/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/price/i) as HTMLInputElement).value).toBe('');
  });

  it('submit button reads "Add plan"', () => {
    renderCreate();
    expect(screen.getByRole('button', { name: /^add plan$/i })).toBeInTheDocument();
  });

  it('renders all four duration quick-picks (none active by default)', () => {
    renderCreate();
    const monthly = screen.getByRole('button', { name: /monthly · 30d/i });
    const quarterly = screen.getByRole('button', { name: /quarterly · 90d/i });
    const halfYearly = screen.getByRole('button', { name: /half-yearly · 180d/i });
    const yearly = screen.getByRole('button', { name: /yearly · 365d/i });
    expect(monthly).toHaveAttribute('aria-pressed', 'false');
    expect(quarterly).toHaveAttribute('aria-pressed', 'false');
    expect(halfYearly).toHaveAttribute('aria-pressed', 'false');
    expect(yearly).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('PlanFormDialog mode=create — quick-pick interaction', () => {
  function renderCreate() {
    return render(
      <PlanFormDialog
        mode="create"
        open={true}
        onOpenChange={() => {}}
        gymId="g-1"
        currencyCode="INR"
        onCreated={() => {}}
      />,
    );
  }

  it('clicking a preset fills the duration input and marks the chip active', () => {
    renderCreate();
    fireEvent.click(screen.getByRole('button', { name: /quarterly · 90d/i }));
    expect((screen.getByLabelText(/duration \(days\)/i) as HTMLInputElement).value).toBe('90');
    expect(screen.getByRole('button', { name: /quarterly · 90d/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Other chips remain inactive.
    expect(screen.getByRole('button', { name: /monthly · 30d/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('typing a custom duration deactivates all chips', () => {
    renderCreate();
    fireEvent.click(screen.getByRole('button', { name: /yearly · 365d/i }));
    expect(screen.getByRole('button', { name: /yearly · 365d/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.change(screen.getByLabelText(/duration \(days\)/i), { target: { value: '45' } });
    expect(screen.getByRole('button', { name: /yearly · 365d/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
});

describe('PlanFormDialog mode=create — submit', () => {
  function renderCreate(props: {
    onCreated?: (p: Plan) => void;
    onOpenChange?: (open: boolean) => void;
    currencyCode?: string;
  } = {}) {
    return render(
      <PlanFormDialog
        mode="create"
        open={true}
        onOpenChange={props.onOpenChange ?? (() => {})}
        gymId="gym-42"
        currencyCode={props.currencyCode ?? 'INR'}
        onCreated={props.onCreated ?? (() => {})}
      />,
    );
  }

  function fillValid() {
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Quarterly' } });
    fireEvent.change(screen.getByLabelText(/duration \(days\)/i), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '4000' } });
  }

  it('calls createPlan with parsed integers, fires onCreated, toasts, closes', async () => {
    const created = planRow({ id: 'p-new', name: 'Quarterly', duration_days: 90, price: 4000 });
    mocks.createPlan.mockResolvedValue({ ok: true, data: created });
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    renderCreate({ onCreated, onOpenChange });
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: /^add plan$/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(mocks.createPlan).toHaveBeenCalledWith({
      gymId: 'gym-42',
      name: 'Quarterly',
      durationDays: 90,
      price: 4000,
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Plan added' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('passes price 0 through (free trial)', async () => {
    mocks.createPlan.mockResolvedValue({ ok: true, data: planRow({ price: 0 }) });
    renderCreate();
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Free trial' } });
    fireEvent.change(screen.getByLabelText(/duration \(days\)/i), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /^add plan$/i }));
    await waitFor(() => expect(mocks.createPlan).toHaveBeenCalled());
    expect(mocks.createPlan.mock.calls[0][0]).toEqual({
      gymId: 'gym-42',
      name: 'Free trial',
      durationDays: 7,
      price: 0,
    });
  });

  it('quick-pick + submit produces the expected payload', async () => {
    mocks.createPlan.mockResolvedValue({ ok: true, data: planRow() });
    renderCreate();
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Monthly' } });
    fireEvent.click(screen.getByRole('button', { name: /monthly · 30d/i }));
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: /^add plan$/i }));
    await waitFor(() => expect(mocks.createPlan).toHaveBeenCalled());
    expect(mocks.createPlan.mock.calls[0][0].durationDays).toBe(30);
  });

  it('on lib error: surfaces the message, keeps dialog open, does not toast', async () => {
    mocks.createPlan.mockResolvedValue({
      ok: false,
      error: { code: 'name_already_used', message: 'A plan with this name already exists for your gym.' },
    });
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    renderCreate({ onCreated, onOpenChange });
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: /^add plan$/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/already exists/i)).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

// ─── EDIT MODE ─────────────────────────────────────────────────────────────

describe('PlanFormDialog mode=edit — render', () => {
  function renderEdit(plan: Plan) {
    return render(
      <PlanFormDialog
        mode="edit"
        open={true}
        onOpenChange={() => {}}
        plan={plan}
        currencyCode="INR"
        onUpdated={() => {}}
      />,
    );
  }

  it('renders the edit title and pre-fills all fields from the plan', () => {
    renderEdit(planRow({ name: 'Annual Pro', duration_days: 365, price: 12000 }));
    expect(screen.getByRole('heading', { name: /edit plan/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/^name/i) as HTMLInputElement).value).toBe('Annual Pro');
    expect((screen.getByLabelText(/duration \(days\)/i) as HTMLInputElement).value).toBe('365');
    expect((screen.getByLabelText(/price/i) as HTMLInputElement).value).toBe('12000');
  });

  it('marks the matching quick-pick active when duration matches a preset', () => {
    renderEdit(planRow({ duration_days: 180 }));
    expect(screen.getByRole('button', { name: /half-yearly · 180d/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('leaves all quick-picks inactive for a custom duration', () => {
    renderEdit(planRow({ duration_days: 45 }));
    for (const label of [/monthly · 30d/i, /quarterly · 90d/i, /half-yearly · 180d/i, /yearly · 365d/i]) {
      expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('submit button reads "Save changes"', () => {
    renderEdit(planRow());
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });
});

describe('PlanFormDialog mode=edit — submit', () => {
  function renderEdit(props: {
    plan: Plan;
    onUpdated?: (p: Plan) => void;
    onOpenChange?: (open: boolean) => void;
  }) {
    return render(
      <PlanFormDialog
        mode="edit"
        open={true}
        onOpenChange={props.onOpenChange ?? (() => {})}
        plan={props.plan}
        currencyCode="INR"
        onUpdated={props.onUpdated ?? (() => {})}
      />,
    );
  }

  it('builds a patch with only the changed fields (no accidental writes)', async () => {
    const plan = planRow({ name: 'Monthly', duration_days: 30, price: 1500 });
    mocks.updatePlan.mockResolvedValue({ ok: true, data: { ...plan, name: 'Monthly+' } });
    renderEdit({ plan });
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Monthly+' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updatePlan).toHaveBeenCalled());
    expect(mocks.updatePlan).toHaveBeenCalledWith('p-1', { name: 'Monthly+' });
  });

  it('treats dropping price to 0 as a real change', async () => {
    const plan = planRow({ price: 1500 });
    mocks.updatePlan.mockResolvedValue({ ok: true, data: { ...plan, price: 0 } });
    renderEdit({ plan });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updatePlan).toHaveBeenCalled());
    expect(mocks.updatePlan).toHaveBeenCalledWith('p-1', { price: 0 });
  });

  it('on no-change submit: toasts "No changes", closes, never calls updatePlan', async () => {
    const plan = planRow();
    const onOpenChange = vi.fn();
    renderEdit({ plan, onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.updatePlan).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'No changes' }),
    );
  });

  it('on success: fires onUpdated, toasts, closes', async () => {
    const plan = planRow();
    const updated = { ...plan, name: 'Renamed' };
    mocks.updatePlan.mockResolvedValue({ ok: true, data: updated });
    const onUpdated = vi.fn();
    const onOpenChange = vi.fn();
    renderEdit({ plan, onUpdated, onOpenChange });
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Plan updated' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on lib error: surfaces the message, keeps the dialog open', async () => {
    mocks.updatePlan.mockResolvedValue({
      ok: false,
      error: { code: 'name_already_used', message: 'A plan with this name already exists for your gym.' },
    });
    const onUpdated = vi.fn();
    const onOpenChange = vi.fn();
    renderEdit({ plan: planRow(), onUpdated, onOpenChange });
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Quarterly' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/already exists/i)).toBeInTheDocument();
    expect(onUpdated).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
