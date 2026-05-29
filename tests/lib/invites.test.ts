// Verifies the invite-user edge-function wrapper:
//   - happy path returns the typed success body
//   - structured edge-fn error body is narrowed into a canonical code
//   - unknown codes bucket to 'unknown'
//   - transport failure (no response) buckets to 'network'
//   - 401 becomes 'unauthorized' regardless of body

import { describe, expect, it, vi, beforeEach } from 'vitest';

const invokeMock = vi.fn<
  (name: string, opts?: unknown) => Promise<{ data: unknown; error: unknown }>
>();

vi.mock('../../src/lib/supabase', () => ({
  supabase: {
    functions: { invoke: (name: string, opts?: unknown) => invokeMock(name, opts) },
  },
}));

import { inviteUser } from '../../src/lib/invites';

function fnError(status: number, body: unknown) {
  // Mimics the shape supabase-js gives back: an Error with a `context`
  // property pointing at the underlying Response. inviteUser narrows
  // via context instanceof Response.
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
  const err = new Error('fn_invoke_error');
  (err as { context?: Response }).context = response;
  return err;
}

beforeEach(() => {
  invokeMock.mockReset();
});

describe('inviteUser — happy path', () => {
  it('returns the typed success body', async () => {
    invokeMock.mockResolvedValue({
      data: { ok: true, invitedUserId: 'u-1', email: 'a@b.in', role: 'staff' },
      error: null,
    });
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.invitedUserId).toBe('u-1');
      expect(r.data.email).toBe('a@b.in');
      expect(r.data.role).toBe('staff');
    }
    expect(invokeMock).toHaveBeenCalledWith('invite-user', {
      body: { email: 'a@b.in', role: 'staff', fullName: 'A B' },
    });
  });
});

describe('inviteUser — structured edge-fn errors', () => {
  it.each([
    ['invalid_email', 400],
    ['invalid_role', 400],
    ['cannot_invite_self', 400],
    ['already_in_gym', 409],
    ['email_in_other_gym', 409],
    ['forbidden', 403],
    ['invite_failed', 500],
  ] as const)('narrows %s (status %i) into the canonical code', async (code, status) => {
    invokeMock.mockResolvedValue({
      data: null,
      error: fnError(status, { error: code, message: `mock ${code}` }),
    });
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe(code);
      expect(r.error.message).toBe(`mock ${code}`);
    }
  });

  it('401 buckets to unauthorized', async () => {
    invokeMock.mockResolvedValue({
      data: null,
      error: fnError(401, { error: 'invalid_token' }),
    });
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unauthorized');
  });

  it('unrecognized error code buckets to unknown', async () => {
    invokeMock.mockResolvedValue({
      data: null,
      error: fnError(500, { error: 'some_new_failure_mode' }),
    });
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unknown');
  });
});

describe('inviteUser — transport failures', () => {
  it('no response attached → network', async () => {
    invokeMock.mockResolvedValue({
      data: null,
      error: new Error('Network request failed'),
    });
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('thrown exception → network', async () => {
    invokeMock.mockRejectedValue(new Error('thrown'));
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('network');
  });

  it('malformed success body buckets to unknown', async () => {
    invokeMock.mockResolvedValue({ data: { ok: false }, error: null });
    const r = await inviteUser({ email: 'a@b.in', role: 'staff', fullName: 'A B' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('unknown');
  });
});
