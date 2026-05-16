import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, Plan } from '../../../src/types/models';

const mocks = vi.hoisted(() => ({
  createMember: vi.fn(),
  updateMember: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/members', () => ({
  createMember: mocks.createMember,
  updateMember: mocks.updateMember,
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

import MemberFormDialog from '../../../src/components/members/MemberFormDialog';

function memberRow(overrides: Partial<Member> = {}): Member {
  return {
    id: 'm-1',
    gym_id: 'g-1',
    name: 'Rohan Sharma',
    phone: '+919820014523',
    email: 'rohan@example.com',
    joined_on: '2026-01-15',
    plan_id: null,
    current_expiry_date: null,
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
    price_inr: 1500,
    created_at: '2026-05-15T00:00:00Z',
    updated_at: '2026-05-15T00:00:00Z',
    ...overrides,
  };
}

const NO_PLANS: Plan[] = [];
const TWO_PLANS: Plan[] = [
  planRow({ id: 'p-monthly', name: 'Monthly', duration_days: 30, price_inr: 1500 }),
  planRow({ id: 'p-quarterly', name: 'Quarterly', duration_days: 90, price_inr: 4000 }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
  mocks.createMember.mockReset();
  mocks.updateMember.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

// ─── CREATE MODE ───────────────────────────────────────────────────────────

describe('MemberFormDialog mode=create — render', () => {
  function renderCreate(overrides: { open?: boolean; plans?: Plan[] } = {}) {
    return render(
      <MemberFormDialog
        mode="create"
        open={overrides.open ?? true}
        onOpenChange={() => {}}
        gymId="g-1"
        plans={overrides.plans ?? NO_PLANS}
        onCreated={() => {}}
      />,
    );
  }

  it('renders nothing when open=false', () => {
    renderCreate({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders the create title and empty 4-field form', () => {
    renderCreate();
    expect(screen.getByRole('heading', { name: /add member/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/^name/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^phone/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^email/i) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^joined on/i) as HTMLInputElement).value).toBe(
      '2026-05-15',
    );
  });

  it('submit button reads "Add member"', () => {
    renderCreate();
    expect(screen.getByRole('button', { name: /^add member$/i })).toBeInTheDocument();
  });
});

describe('MemberFormDialog mode=create — submit', () => {
  function renderCreate(props: {
    onCreated?: (m: Member) => void;
    onOpenChange?: (open: boolean) => void;
    plans?: Plan[];
  } = {}) {
    return render(
      <MemberFormDialog
        mode="create"
        open={true}
        onOpenChange={props.onOpenChange ?? (() => {})}
        gymId="gym-42"
        plans={props.plans ?? NO_PLANS}
        onCreated={props.onCreated ?? (() => {})}
      />,
    );
  }

  function fillValid() {
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Rohan Sharma' } });
    fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: '9820014523' } });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: 'rohan@example.com' } });
  }

  it('calls createMember with form payload, fires onCreated, toasts, closes', async () => {
    const created = memberRow({ id: 'm-new' });
    mocks.createMember.mockResolvedValue({ ok: true, data: created });
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    renderCreate({ onCreated, onOpenChange });
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: /^add member$/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(mocks.createMember).toHaveBeenCalledWith({
      gymId: 'gym-42',
      name: 'Rohan Sharma',
      phone: '9820014523',
      email: 'rohan@example.com',
      joinedOn: '2026-05-15',
      planId: null,
      currentExpiryDate: null,
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Member added' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('treats empty/whitespace email as null', async () => {
    mocks.createMember.mockResolvedValue({ ok: true, data: memberRow() });
    renderCreate();
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: '9820014523' } });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /^add member$/i }));
    await waitFor(() => expect(mocks.createMember).toHaveBeenCalled());
    expect(mocks.createMember.mock.calls[0][0].email).toBeNull();
  });

  it('on lib error: surfaces the message, keeps dialog open, does not toast', async () => {
    mocks.createMember.mockResolvedValue({
      ok: false,
      error: { code: 'phone_already_used', message: 'A member with this phone already exists.' },
    });
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    renderCreate({ onCreated, onOpenChange });
    fillValid();
    fireEvent.click(screen.getByRole('button', { name: /^add member$/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/already exists/i)).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});

// ─── PLAN SELECT + EXPIRY PREVIEW ──────────────────────────────────────────

describe('MemberFormDialog — plan select + expiry preview', () => {
  function renderCreate(plans: Plan[]) {
    return render(
      <MemberFormDialog
        mode="create"
        open={true}
        onOpenChange={() => {}}
        gymId="gym-42"
        plans={plans}
        onCreated={() => {}}
      />,
    );
  }

  it('renders "No plan" + each plan in the select; disabled when plans is empty', () => {
    renderCreate(NO_PLANS);
    const select = screen.getByLabelText(/^plan/i) as HTMLSelectElement;
    expect(select).toBeDisabled();
    expect(select.value).toBe('');
    // Hint copy nudges the owner to the Plans page.
    expect(screen.getByText(/no plans yet/i)).toBeInTheDocument();
  });

  it('lists every plan as an option with name + duration', () => {
    renderCreate(TWO_PLANS);
    const select = screen.getByLabelText(/^plan/i) as HTMLSelectElement;
    expect(select).toBeEnabled();
    const optionTexts = Array.from(select.options).map((o) => o.textContent);
    expect(optionTexts).toEqual(['No plan', 'Monthly (30 days)', 'Quarterly (90 days)']);
  });

  it('shows no expiry preview until both joined_on and a plan are set', () => {
    renderCreate(TWO_PLANS);
    // Defaults: joined_on = today (2026-05-15), plan = '' -> no preview.
    expect(screen.queryByText(/sets expiry to/i)).not.toBeInTheDocument();
  });

  it('updates the preview live when the plan changes', () => {
    renderCreate(TWO_PLANS);
    fireEvent.change(screen.getByLabelText(/^plan/i), { target: { value: 'p-monthly' } });
    // 2026-05-15 + 30 = 2026-06-14 -> 14/06/2026 in DD/MM/YYYY.
    expect(screen.getByText(/sets expiry to 14\/06\/2026/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^plan/i), { target: { value: 'p-quarterly' } });
    // 2026-05-15 + 90 = 2026-08-13.
    expect(screen.getByText(/sets expiry to 13\/08\/2026/i)).toBeInTheDocument();
  });

  it('updates the preview live when joined_on changes', () => {
    renderCreate(TWO_PLANS);
    fireEvent.change(screen.getByLabelText(/^plan/i), { target: { value: 'p-monthly' } });
    fireEvent.change(screen.getByLabelText(/^joined on/i), { target: { value: '2026-06-01' } });
    expect(screen.getByText(/sets expiry to 01\/07\/2026/i)).toBeInTheDocument();
  });

  it('on create with a plan: sends planId + computed currentExpiryDate', async () => {
    mocks.createMember.mockResolvedValue({ ok: true, data: memberRow() });
    renderCreate(TWO_PLANS);
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Rohan Sharma' } });
    fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: '9820014523' } });
    fireEvent.change(screen.getByLabelText(/^plan/i), { target: { value: 'p-quarterly' } });
    fireEvent.click(screen.getByRole('button', { name: /^add member$/i }));
    await waitFor(() => expect(mocks.createMember).toHaveBeenCalled());
    const payload = mocks.createMember.mock.calls[0][0];
    expect(payload.planId).toBe('p-quarterly');
    expect(payload.currentExpiryDate).toBe('2026-08-13');
  });
});

// ─── EDIT MODE ─────────────────────────────────────────────────────────────

describe('MemberFormDialog mode=edit — render', () => {
  function renderEdit(member: Member, plans: Plan[] = NO_PLANS) {
    return render(
      <MemberFormDialog
        mode="edit"
        open={true}
        onOpenChange={() => {}}
        member={member}
        plans={plans}
        onUpdated={() => {}}
      />,
    );
  }

  it('renders the edit title and pre-fills all fields from the member', () => {
    renderEdit(
      memberRow({
        name: 'Asha Patel',
        phone: '+919876543210',
        email: 'asha@example.com',
        joined_on: '2026-02-10',
      }),
    );
    expect(screen.getByRole('heading', { name: /edit member/i })).toBeInTheDocument();
    expect((screen.getByLabelText(/^name/i) as HTMLInputElement).value).toBe('Asha Patel');
    expect((screen.getByLabelText(/^phone/i) as HTMLInputElement).value).toBe('+919876543210');
    expect((screen.getByLabelText(/^email/i) as HTMLInputElement).value).toBe('asha@example.com');
    expect((screen.getByLabelText(/^joined on/i) as HTMLInputElement).value).toBe('2026-02-10');
  });

  it('shows empty email field when member.email is null', () => {
    renderEdit(memberRow({ email: null }));
    expect((screen.getByLabelText(/^email/i) as HTMLInputElement).value).toBe('');
  });

  it('submit button reads "Save changes"', () => {
    renderEdit(memberRow());
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });
});

describe('MemberFormDialog mode=edit — submit', () => {
  function renderEdit(props: {
    member: Member;
    onUpdated?: (m: Member) => void;
    onOpenChange?: (open: boolean) => void;
    plans?: Plan[];
  }) {
    return render(
      <MemberFormDialog
        mode="edit"
        open={true}
        onOpenChange={props.onOpenChange ?? (() => {})}
        member={props.member}
        plans={props.plans ?? NO_PLANS}
        onUpdated={props.onUpdated ?? (() => {})}
      />,
    );
  }

  it('builds a patch with only the changed fields (no accidental writes)', async () => {
    const member = memberRow({ name: 'Old Name', email: 'old@example.com' });
    mocks.updateMember.mockResolvedValue({
      ok: true,
      data: { ...member, name: 'New Name' },
    });
    renderEdit({ member });
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'New Name' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updateMember).toHaveBeenCalled());
    expect(mocks.updateMember).toHaveBeenCalledWith('m-1', { name: 'New Name' });
  });

  it('treats clearing the email field as a real change (sends email: null)', async () => {
    const member = memberRow({ email: 'old@example.com' });
    mocks.updateMember.mockResolvedValue({ ok: true, data: { ...member, email: null } });
    renderEdit({ member });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updateMember).toHaveBeenCalled());
    expect(mocks.updateMember).toHaveBeenCalledWith('m-1', { email: null });
  });

  it('does not register a change when an already-null email is left empty', async () => {
    const member = memberRow({ email: null });
    mocks.updateMember.mockResolvedValue({ ok: true, data: member });
    renderEdit({ member });
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updateMember).toHaveBeenCalled());
    expect(mocks.updateMember.mock.calls[0][1]).toEqual({ name: 'Renamed' });
  });

  it('on no-change submit: toasts "No changes", closes, never calls updateMember', async () => {
    const member = memberRow();
    const onOpenChange = vi.fn();
    renderEdit({ member, onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.updateMember).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'No changes' }),
    );
  });

  it('on success: fires onUpdated, toasts, closes', async () => {
    const member = memberRow();
    const updated = { ...member, name: 'Updated Name' };
    mocks.updateMember.mockResolvedValue({ ok: true, data: updated });
    const onUpdated = vi.fn();
    const onOpenChange = vi.fn();
    renderEdit({ member, onUpdated, onOpenChange });
    fireEvent.change(screen.getByLabelText(/^name/i), { target: { value: 'Updated Name' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Member updated' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on lib error: surfaces the message, keeps the dialog open', async () => {
    mocks.updateMember.mockResolvedValue({
      ok: false,
      error: { code: 'phone_already_used', message: 'A member with this phone already exists.' },
    });
    const onUpdated = vi.fn();
    const onOpenChange = vi.fn();
    renderEdit({ member: memberRow(), onUpdated, onOpenChange });
    fireEvent.change(screen.getByLabelText(/^phone/i), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/already exists/i)).toBeInTheDocument();
    expect(onUpdated).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('pre-fills the plan select from member.plan_id', () => {
    const member = memberRow({ plan_id: 'p-monthly' });
    renderEdit({ member, plans: TWO_PLANS });
    expect((screen.getByLabelText(/^plan/i) as HTMLSelectElement).value).toBe('p-monthly');
  });

  it('assigning a plan sends planId + recomputed expiry in the patch', async () => {
    const member = memberRow({
      joined_on: '2026-05-15',
      plan_id: null,
      current_expiry_date: null,
    });
    mocks.updateMember.mockResolvedValue({
      ok: true,
      data: { ...member, plan_id: 'p-monthly', current_expiry_date: '2026-06-14' },
    });
    renderEdit({ member, plans: TWO_PLANS });
    fireEvent.change(screen.getByLabelText(/^plan/i), { target: { value: 'p-monthly' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updateMember).toHaveBeenCalled());
    expect(mocks.updateMember).toHaveBeenCalledWith('m-1', {
      planId: 'p-monthly',
      currentExpiryDate: '2026-06-14',
    });
  });

  it('changing only joined_on while a plan is assigned recomputes expiry', async () => {
    const member = memberRow({
      joined_on: '2026-05-15',
      plan_id: 'p-monthly',
      current_expiry_date: '2026-06-14',
    });
    mocks.updateMember.mockResolvedValue({
      ok: true,
      data: { ...member, joined_on: '2026-06-01', current_expiry_date: '2026-07-01' },
    });
    renderEdit({ member, plans: TWO_PLANS });
    fireEvent.change(screen.getByLabelText(/^joined on/i), { target: { value: '2026-06-01' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updateMember).toHaveBeenCalled());
    const payload = mocks.updateMember.mock.calls[0][1];
    expect(payload).toEqual({ joinedOn: '2026-06-01', currentExpiryDate: '2026-07-01' });
    // planId is NOT in the patch because the plan didn't change.
    expect(payload).not.toHaveProperty('planId');
  });

  it('clearing the plan sends planId=null without touching expiry (SET NULL semantics)', async () => {
    const member = memberRow({
      joined_on: '2026-05-15',
      plan_id: 'p-monthly',
      current_expiry_date: '2026-06-14',
    });
    mocks.updateMember.mockResolvedValue({
      ok: true,
      data: { ...member, plan_id: null },
    });
    renderEdit({ member, plans: TWO_PLANS });
    fireEvent.change(screen.getByLabelText(/^plan/i), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mocks.updateMember).toHaveBeenCalled());
    const payload = mocks.updateMember.mock.calls[0][1];
    expect(payload).toEqual({ planId: null });
    expect(payload).not.toHaveProperty('currentExpiryDate');
  });
});
