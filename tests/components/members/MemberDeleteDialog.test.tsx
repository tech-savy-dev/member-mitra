import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '../../../src/types/models';

const mocks = vi.hoisted(() => ({
  deleteMember: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../../src/lib/members', () => ({ deleteMember: mocks.deleteMember }));
vi.mock('../../../src/components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../src/components/ui')>(
    '../../../src/components/ui',
  );
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import MemberDeleteDialog from '../../../src/components/members/MemberDeleteDialog';

function memberRow(overrides: Partial<Member> = {}): Member {
  return {
    id: 'm-1',
    gym_id: 'g-1',
    name: 'Rohan Sharma',
    phone: '+919820014523',
    email: null,
    joined_on: '2026-01-15',
    plan_id: null,
    current_expiry_date: null,
    status: 'active',
    created_at: '2026-01-15T00:00:00Z',
    updated_at: '2026-01-15T00:00:00Z',
    ...overrides,
  };
}

function renderDialog(props: {
  open?: boolean;
  member?: Member;
  onDeleted?: (id: string) => void;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  return render(
    <MemberDeleteDialog
      open={props.open ?? true}
      onOpenChange={props.onOpenChange ?? (() => {})}
      member={props.member ?? memberRow()}
      onDeleted={props.onDeleted ?? (() => {})}
    />,
  );
}

beforeEach(() => {
  mocks.deleteMember.mockReset();
  mocks.toast.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('MemberDeleteDialog', () => {
  it('renders nothing when open=false', () => {
    renderDialog({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('repeats the member name and phone in the body (DESIGN.md confirm pattern)', () => {
    renderDialog({ member: memberRow({ name: 'Asha Patel', phone: '+919876543210' }) });
    expect(
      screen.getByRole('heading', { name: /delete asha patel\?/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/\+919876543210/)).toBeInTheDocument();
  });

  it('Cancel closes without calling deleteMember', () => {
    const onOpenChange = vi.fn();
    const onDeleted = vi.fn();
    renderDialog({ onOpenChange, onDeleted });
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.deleteMember).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('on success: calls onDeleted, toasts success, closes', async () => {
    mocks.deleteMember.mockResolvedValue({ ok: true, data: null });
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    renderDialog({ onDeleted, onOpenChange, member: memberRow({ id: 'm-7' }) });
    fireEvent.click(screen.getByRole('button', { name: /delete member/i }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('m-7'));
    expect(mocks.deleteMember).toHaveBeenCalledWith('m-7');
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success', title: 'Member deleted' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on not_found: still calls onDeleted, toasts warning, closes (someone else got there first)', async () => {
    mocks.deleteMember.mockResolvedValue({
      ok: false,
      error: { code: 'not_found', message: 'Member not found.' },
    });
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    renderDialog({ onDeleted, onOpenChange, member: memberRow({ id: 'm-gone' }) });
    fireEvent.click(screen.getByRole('button', { name: /delete member/i }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith('m-gone'));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'warning', title: 'Already gone' }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on other error: surfaces in alert, keeps dialog open, no onDeleted, no toast', async () => {
    mocks.deleteMember.mockResolvedValue({
      ok: false,
      error: { code: 'network', message: 'Could not reach the server.' },
    });
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    renderDialog({ onDeleted, onOpenChange });
    fireEvent.click(screen.getByRole('button', { name: /delete member/i }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/could not reach the server/i)).toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
