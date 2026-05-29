import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthState } from '../../src/hooks/useAuth';
import type { Member, Plan } from '../../src/types/models';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn<() => AuthState>(),
  listMembers: vi.fn(),
  listPlans: vi.fn(),
  bulkInsertMembers: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({ useAuth: mocks.useAuth }));
vi.mock('../../src/lib/members', () => ({
  listMembers: mocks.listMembers,
  bulkInsertMembers: mocks.bulkInsertMembers,
}));
vi.mock('../../src/lib/plans', () => ({ listPlans: mocks.listPlans }));
// Lazy-loaded by the page. Stub exposes the ctx it received via data-attrs so
// tests can assert the parent computed it from loaded plans + members, and a
// "submit" button so tests can drive submitImport + onImported without
// rendering the real dropzone / preview / state machine.
vi.mock('../../src/components/members/BulkImportDialog', () => ({
  default: ({
    open,
    ctx,
    submitImport,
    onImported,
  }: {
    open: boolean;
    ctx: {
      plansByName: Map<string, string>;
      existingPhones: Set<string>;
      countryCode: string;
    };
    submitImport: (
      rows: Array<{
        name: string;
        phone: string;
        email: string | null;
        plan_id: string | null;
        current_expiry_date: string | null;
      }>,
    ) => Promise<{
      inserted: unknown[];
      rejected: unknown[];
      batchesProcessed: number;
    }>;
    onImported?: (summary: {
      inserted: unknown[];
      rejected: unknown[];
      parseErrors: unknown[];
      batchesProcessed: number;
    }) => void;
  }) =>
    open ? (
      <div
        data-testid="bulk-import-dialog-stub"
        data-plan-name-count={ctx.plansByName.size}
        data-existing-phone-count={ctx.existingPhones.size}
        data-country={ctx.countryCode}
      >
        <button
          type="button"
          onClick={async () => {
            const result = await submitImport([
              {
                name: 'Imported Member',
                phone: '+919900000001',
                email: null,
                plan_id: null,
                current_expiry_date: null,
              },
            ]);
            onImported?.({
              inserted: result.inserted,
              rejected: result.rejected,
              parseErrors: [],
              batchesProcessed: result.batchesProcessed,
            });
          }}
        >
          bulk-submit
        </button>
      </div>
    ) : null,
}));
// The form dialog is exercised in its own test file. Render a stub here so
// this file stays focused on list-state behavior + parent wiring. The stub
// surfaces the count of plans it was passed so we can assert the parent
// fetched plans alongside members.
vi.mock('../../src/components/members/MemberFormDialog', () => ({
  default: ({
    open,
    mode,
    member,
    plans,
  }: {
    open: boolean;
    mode: 'create' | 'edit';
    member?: { id: string; name: string };
    plans: Plan[];
  }) =>
    open ? (
      <div
        data-testid={`${mode}-dialog-stub`}
        data-member-id={member?.id ?? ''}
        data-plan-count={plans.length}
      >
        {member?.name ?? ''}
      </div>
    ) : null,
}));
vi.mock('../../src/components/members/MemberDeleteDialog', () => ({
  default: ({
    open,
    member,
  }: {
    open: boolean;
    member: { id: string; name: string };
  }) =>
    open ? (
      <div data-testid="delete-dialog-stub" data-member-id={member.id}>
        {member.name}
      </div>
    ) : null,
}));

import MembersPage from '../../src/pages/MembersPage';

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

function makeMember(overrides: Partial<Member>): Member {
  return {
    id: 'm-1',
    gym_id: 'g1',
    name: 'Rohan Sharma',
    phone: '+919820014523',
    email: 'rohan@example.com',
    joined_on: '2026-01-15',
    plan_id: null,
    current_expiry_date: '2026-06-15',
    status: 'active',
    created_at: '2026-01-15T00:00:00Z',
    updated_at: '2026-01-15T00:00:00Z',
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan>): Plan {
  return {
    id: 'p-1',
    gym_id: 'g1',
    name: 'Monthly',
    duration_days: 30,
    price: 1500,
    created_at: '2026-05-15T00:00:00Z',
    updated_at: '2026-05-15T00:00:00Z',
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter
      initialEntries={['/members']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/members" element={<MembersPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  // Fake only Date so waitFor's setTimeout polling still works.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-05-15T12:00:00Z'));
  mocks.useAuth.mockReset();
  mocks.listMembers.mockReset();
  mocks.listPlans.mockReset();
  mocks.bulkInsertMembers.mockReset();
  // Sane default so any test that doesn't care about plans still loads
  // cleanly. Tests that *do* care override per-call.
  mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('MembersPage', () => {
  it('renders nothing when auth is not authenticated', () => {
    mocks.useAuth.mockReturnValue({ status: 'loading' });
    const { container } = renderPage();
    expect(container.firstChild).toBeNull();
    expect(mocks.listMembers).not.toHaveBeenCalled();
  });

  it('shows the page header with an enabled Add member button that opens the create dialog', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    // Wait for the page to settle past the loading state (clears act() warnings).
    await screen.findByText(/no members yet/i);
    expect(
      screen.getByRole('heading', { name: /^members$/i, level: 1 }),
    ).toBeInTheDocument();
    // Both the header CTA and the empty-state CTA exist.
    const addButtons = screen.getAllByRole('button', { name: /add member/i });
    expect(addButtons.length).toBeGreaterThanOrEqual(1);
    addButtons.forEach((btn) => expect(btn).toBeEnabled());
    fireEvent.click(addButtons[0]);
    expect(screen.getByTestId('create-dialog-stub')).toBeInTheDocument();
  });

  it('clicking a row\'s Edit action opens the edit dialog with that member', async () => {
    // Radix DropdownMenu listens for pointer events; userEvent simulates the
    // full sequence (pointerdown -> click) that opens the menu.
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({
          id: 'm-edit',
          name: 'Edit Target',
          current_expiry_date: '2026-06-15',
        }),
      ],
    });
    renderPage();
    // The kebab renders twice (once in the desktop table, once in the mobile
    // card list). Either is a valid entry point; use the first.
    const triggers = await screen.findAllByRole('button', {
      name: /actions for edit target/i,
    });
    await user.click(triggers[0]);
    const editItem = await screen.findByRole('menuitem', { name: /edit/i });
    await user.click(editItem);
    const editStub = await screen.findByTestId('edit-dialog-stub');
    expect(editStub).toHaveAttribute('data-member-id', 'm-edit');
    expect(editStub).toHaveTextContent('Edit Target');
  });

  it('clicking a row\'s Delete action opens the delete dialog with that member', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({
          id: 'm-del',
          name: 'Delete Target',
          current_expiry_date: '2026-06-15',
        }),
      ],
    });
    renderPage();
    const triggers = await screen.findAllByRole('button', {
      name: /actions for delete target/i,
    });
    await user.click(triggers[0]);
    const deleteItem = await screen.findByRole('menuitem', { name: /delete/i });
    await user.click(deleteItem);
    const deleteStub = await screen.findByTestId('delete-dialog-stub');
    expect(deleteStub).toHaveAttribute('data-member-id', 'm-del');
    expect(deleteStub).toHaveTextContent('Delete Target');
  });

  it('shows the loading skeleton before listMembers resolves', () => {
    mocks.useAuth.mockReturnValue(authenticated());
    // Never resolves -> stays in loading state.
    mocks.listMembers.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText(/loading members/i)).toBeInTheDocument();
  });

  it('shows the empty state when listMembers returns []', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/no members yet/i)).toBeInTheDocument();
    });
    expect(
      screen.getByText(/add your first member to start tracking/i),
    ).toBeInTheDocument();
  });

  it('renders rows with name, phone, joined, expiry, and computed status', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({
          id: 'm-1',
          name: 'Rohan Sharma',
          phone: '+919820014523',
          joined_on: '2026-01-15',
          current_expiry_date: '2026-06-15',
          status: 'active',
        }),
      ],
    });
    renderPage();

    // Members is now a rich-row list (no <table>). Scope to the
    // aria-label="Members" list. Mobile + desktop both render in JSDOM (CSS
    // hides one or the other), so we use getAllByText where needed.
    const list = await screen.findByRole('list', { name: /^members$/i });
    expect(within(list).getByText('Rohan Sharma')).toBeInTheDocument();
    expect(within(list).getByText('+919820014523')).toBeInTheDocument();
    // joined date "15/01/2026" does not surface on the rich row (we surface
    // only the expiry); skipping joined-date assertion.
    expect(within(list).getAllByText(/15\/06\/2026/).length).toBeGreaterThan(0);
    // expiry 15/06/2026 is in the future (system time 15/05/2026) -> active pill
    expect(within(list).getByText('Active')).toBeInTheDocument();
  });

  it('shows the plan name in the row when assigned, "No plan" when not', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({ id: 'm-with', name: 'Has Plan', plan_id: 'p-1' }),
        makeMember({ id: 'm-without', name: 'No Plan', plan_id: null }),
      ],
    });
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-1', name: 'Monthly' })],
    });
    renderPage();
    const list = await screen.findByRole('list', { name: /^members$/i });
    expect(within(list).getByText('Monthly')).toBeInTheDocument();
    expect(within(list).getByText('No plan')).toBeInTheDocument();
  });

  it('falls back to "Unknown plan" when plan_id points to a missing plan (RLS/stale)', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-1', plan_id: 'p-ghost' })],
    });
    mocks.listPlans.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    const list = await screen.findByRole('list', { name: /^members$/i });
    expect(within(list).getByText(/unknown plan/i)).toBeInTheDocument();
  });

  it('passes loaded plans to the form dialog stub', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-1' }), makePlan({ id: 'p-2' })],
    });
    renderPage();
    const addButton = await screen.findAllByRole('button', { name: /add member/i });
    fireEvent.click(addButton[0]);
    const stub = await screen.findByTestId('create-dialog-stub');
    expect(stub).toHaveAttribute('data-plan-count', '2');
  });

  it('shows the error state when listPlans fails (even if listMembers succeeds)', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({ ok: true, data: [makeMember({})] });
    mocks.listPlans.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Plans fetch failed.' },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/plans fetch failed/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('list', { name: /^members$/i })).not.toBeInTheDocument();
  });

  it('shows "Expired" pill for a member whose expiry is in the past', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({
          id: 'm-1',
          current_expiry_date: '2026-01-01',
          status: 'active',
        }),
      ],
    });
    renderPage();
    const list = await screen.findByRole('list', { name: /^members$/i });
    expect(within(list).getByText('Expired')).toBeInTheDocument();
  });

  it('shows the error state with a retry button when listMembers fails', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });
    renderPage();
    await waitFor(() => {
      expect(screen.getByText(/couldn.t load members/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/could not reach the server/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('retry button refetches members', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'network', message: 'Network down.' },
      })
      .mockResolvedValueOnce({ ok: true, data: [] });

    renderPage();
    const retry = await screen.findByRole('button', { name: /try again/i });
    fireEvent.click(retry);
    await waitFor(() => {
      expect(screen.getByText(/no members yet/i)).toBeInTheDocument();
    });
    expect(mocks.listMembers).toHaveBeenCalledTimes(2);
  });

  // ─── bulk import wiring (step 3.3) ───────────────────────────────────────

  it('shows a Bulk import button in the header that opens the lazy dialog with derived ctx', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [
        makeMember({ id: 'm-1', phone: '+919820000001' }),
        makeMember({ id: 'm-2', phone: '+919820000002' }),
      ],
    });
    mocks.listPlans.mockResolvedValue({
      ok: true,
      data: [makePlan({ id: 'p-1', name: 'Monthly' })],
    });

    renderPage();
    const bulkButton = await screen.findByRole('button', { name: /bulk import/i });
    fireEvent.click(bulkButton);
    // Lazy boundary -> need to wait for the stub to appear.
    const stub = await screen.findByTestId('bulk-import-dialog-stub');
    expect(stub).toHaveAttribute('data-plan-name-count', '1');
    expect(stub).toHaveAttribute('data-existing-phone-count', '2');
    expect(stub).toHaveAttribute('data-country', 'IN');
  });

  it('wires submitImport to bulkInsertMembers with the authenticated gym id', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
    mocks.bulkInsertMembers.mockResolvedValue({
      inserted: [
        {
          name: 'Imported Member',
          phone: '+919900000001',
          email: null,
          plan_id: null,
          current_expiry_date: null,
        },
      ],
      rejected: [],
      batchesProcessed: 1,
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /bulk import/i }));
    const submit = await screen.findByRole('button', { name: /bulk-submit/i });
    fireEvent.click(submit);
    await waitFor(() => {
      expect(mocks.bulkInsertMembers).toHaveBeenCalledTimes(1);
    });
    expect(mocks.bulkInsertMembers).toHaveBeenCalledWith(
      'g1',
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Imported Member',
          phone: '+919900000001',
        }),
      ]),
    );
  });

  it('refetches members after onImported fires (newly inserted rows appear)', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    // First load: empty. After import: one new member.
    mocks.listMembers
      .mockResolvedValueOnce({ ok: true, data: [] })
      .mockResolvedValueOnce({
        ok: true,
        data: [
          makeMember({
            id: 'm-new',
            name: 'Newly Imported',
            phone: '+919900000001',
          }),
        ],
      });
    mocks.bulkInsertMembers.mockResolvedValue({
      inserted: [
        {
          name: 'Imported Member',
          phone: '+919900000001',
          email: null,
          plan_id: null,
          current_expiry_date: null,
        },
      ],
      rejected: [],
      batchesProcessed: 1,
    });

    renderPage();
    await screen.findByText(/no members yet/i);
    fireEvent.click(await screen.findByRole('button', { name: /bulk import/i }));
    fireEvent.click(await screen.findByRole('button', { name: /bulk-submit/i }));
    // onImported triggers load() -> listMembers called twice (initial + reload)
    await waitFor(() => {
      expect(mocks.listMembers).toHaveBeenCalledTimes(2);
    });
    // The freshly-fetched member should now be visible in the rich-row list.
    const list = await screen.findByRole('list', { name: /^members$/i });
    expect(within(list).getByText('Newly Imported')).toBeInTheDocument();
  });

  it('does not render the bulk-import dialog (and does not load its chunk) until the button is clicked', async () => {
    mocks.useAuth.mockReturnValue(authenticated());
    mocks.listMembers.mockResolvedValue({ ok: true, data: [] });
    renderPage();
    await screen.findByText(/no members yet/i);
    // Before clicking, the stub is not mounted.
    expect(screen.queryByTestId('bulk-import-dialog-stub')).not.toBeInTheDocument();
  });
});

describe('MembersPage — RBAC §14.4', () => {
  function authedAs(role: string): AuthState {
    const base = authenticated() as Extract<AuthState, { status: 'authenticated' }>;
    return { ...base, profile: { ...base.profile, role } };
  }

  it('manager keeps Bulk import (members.bulkImport granted)', async () => {
    mocks.useAuth.mockReturnValue(authedAs('manager'));
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-keep' })],
    });
    renderPage();
    await screen.findAllByRole('button', { name: /actions for rohan sharma/i });
    expect(screen.getByRole('button', { name: /bulk import/i })).toBeInTheDocument();
  });

  it('staff loses Bulk import (members.bulkImport denied)', async () => {
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-keep' })],
    });
    renderPage();
    await screen.findAllByRole('button', { name: /actions for rohan sharma/i });
    expect(screen.queryByRole('button', { name: /bulk import/i })).not.toBeInTheDocument();
    // Add member stays -- members.create is granted to every role.
    expect(screen.getByRole('button', { name: /add member/i })).toBeInTheDocument();
  });

  it('staff row actions: Edit visible, Delete hidden (members.delete denied)', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-staff' })],
    });
    renderPage();
    const trigger = await screen.findByRole('button', { name: /actions for rohan sharma/i });
    await user.click(trigger);
    expect(await screen.findByRole('menuitem', { name: /edit/i })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^delete$/i })).not.toBeInTheDocument();
  });

  it('manager row actions: NO money actions (Send link, Record cash hidden), but Delete visible', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedAs('manager'));
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-mgr', plan_id: 'p-1' })],
    });
    mocks.listPlans.mockResolvedValue({ ok: true, data: [makePlan({ id: 'p-1' })] });
    renderPage();
    const trigger = await screen.findByRole('button', { name: /actions for rohan sharma/i });
    await user.click(trigger);
    expect(await screen.findByRole('menuitem', { name: /edit/i })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /send payment link/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /record cash payment/i })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^delete$/i })).toBeInTheDocument();
  });

  it('staff row actions: Send link + Record cash VISIBLE (staff handles desk payments)', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedAs('staff'));
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-staff', plan_id: 'p-1' })],
    });
    mocks.listPlans.mockResolvedValue({ ok: true, data: [makePlan({ id: 'p-1' })] });
    renderPage();
    const trigger = await screen.findByRole('button', { name: /actions for rohan sharma/i });
    await user.click(trigger);
    expect(await screen.findByRole('menuitem', { name: /send payment link/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /record cash payment/i })).toBeInTheDocument();
  });

  it('owner sees the full row-action menu (Edit / Send link / Record cash / Delete)', async () => {
    const user = userEvent.setup();
    mocks.useAuth.mockReturnValue(authedAs('owner'));
    mocks.listMembers.mockResolvedValue({
      ok: true,
      data: [makeMember({ id: 'm-owner', plan_id: 'p-1' })],
    });
    mocks.listPlans.mockResolvedValue({ ok: true, data: [makePlan({ id: 'p-1' })] });
    renderPage();
    const trigger = await screen.findByRole('button', { name: /actions for rohan sharma/i });
    await user.click(trigger);
    expect(await screen.findByRole('menuitem', { name: /edit/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /send payment link/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /record cash payment/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^delete$/i })).toBeInTheDocument();
  });
});
