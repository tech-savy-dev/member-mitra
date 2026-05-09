import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the singleton client. We use vi.hoisted so the mock fns are
// available inside the (also hoisted) vi.mock factory.
const supabaseAuth = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('../../src/lib/supabase', () => ({
  supabase: { auth: supabaseAuth },
}));

import { signIn, signOut, signUpGymOwner } from '../../src/lib/auth';

const validInput = {
  email: 'alice@example.com',
  password: 'correcthorse',
  gymName: 'Iron Temple',
  fullName: 'Alice Singh',
};

beforeEach(() => {
  supabaseAuth.signUp.mockReset();
  supabaseAuth.signInWithPassword.mockReset();
  supabaseAuth.signOut.mockReset();
});

// ─── signUpGymOwner ────────────────────────────────────────────────────────

describe('signUpGymOwner — client-side validation', () => {
  it('rejects empty email', async () => {
    const result = await signUpGymOwner({ ...validInput, email: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('missing_field');
      expect(result.error.message).toMatch(/email is required/i);
    }
    expect(supabaseAuth.signUp).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only email', async () => {
    const result = await signUpGymOwner({ ...validInput, email: '   ' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects invalid email format', async () => {
    const result = await signUpGymOwner({ ...validInput, email: 'not-an-email' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('invalid_email');
      expect(result.error.message).toMatch(/email looks invalid/i);
    }
  });

  it('rejects empty password', async () => {
    const result = await signUpGymOwner({ ...validInput, password: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('missing_field');
      expect(result.error.message).toMatch(/password is required/i);
    }
  });

  it('rejects password shorter than 6 characters', async () => {
    const result = await signUpGymOwner({ ...validInput, password: '12345' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('weak_password');
      expect(result.error.message).toMatch(/at least 6/i);
    }
    expect(supabaseAuth.signUp).not.toHaveBeenCalled();
  });

  it('accepts password of exactly 6 characters', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: { id: 'u1' }, session: null },
      error: null,
    });
    const result = await signUpGymOwner({ ...validInput, password: '123456' });
    expect(result.ok).toBe(true);
  });

  it('rejects empty gym name', async () => {
    const result = await signUpGymOwner({ ...validInput, gymName: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('missing_field');
      expect(result.error.message).toMatch(/gym name/i);
    }
  });

  it('rejects whitespace-only gym name', async () => {
    const result = await signUpGymOwner({ ...validInput, gymName: '   ' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
  });

  it('rejects empty full name', async () => {
    const result = await signUpGymOwner({ ...validInput, fullName: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('missing_field');
      expect(result.error.message).toMatch(/full name/i);
    }
  });
});

describe('signUpGymOwner — happy path', () => {
  it('returns user id on success', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: { id: 'user-uuid-123' }, session: null },
      error: null,
    });

    const result = await signUpGymOwner(validInput);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.userId).toBe('user-uuid-123');
  });

  it('trims email, gym name, and full name before sending', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: { id: 'u1' }, session: null },
      error: null,
    });

    await signUpGymOwner({
      email: '  alice@example.com  ',
      password: 'correcthorse',
      gymName: '  Iron Temple  ',
      fullName: '  Alice Singh  ',
    });

    expect(supabaseAuth.signUp).toHaveBeenCalledWith({
      email: 'alice@example.com',
      password: 'correcthorse',
      options: {
        data: {
          gym_name: 'Iron Temple',
          full_name: 'Alice Singh',
        },
      },
    });
  });

  it('passes gym_name and full_name in options.data metadata', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: { id: 'u1' }, session: null },
      error: null,
    });

    await signUpGymOwner(validInput);

    const callArgs = supabaseAuth.signUp.mock.calls[0][0];
    expect(callArgs.options.data).toEqual({
      gym_name: 'Iron Temple',
      full_name: 'Alice Singh',
    });
  });
});

describe('signUpGymOwner — supabase error mapping', () => {
  it('maps "already registered" to friendly email_already_registered', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'User already registered' },
    });

    const result = await signUpGymOwner(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('email_already_registered');
      expect(result.error.message).toMatch(/already registered/i);
    }
  });

  it('maps fetch failure to network error', async () => {
    supabaseAuth.signUp.mockRejectedValueOnce(new Error('Failed to fetch'));
    const result = await signUpGymOwner(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('network');
      expect(result.error.message).toMatch(/connection/i);
    }
  });

  it('maps unknown supabase error to generic message', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'something exotic broke' },
    });

    const result = await signUpGymOwner(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('unknown');
      expect(result.error.message).toMatch(/something went wrong/i);
    }
  });

  it('handles supabase returning no user without an error', async () => {
    supabaseAuth.signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: null,
    });

    const result = await signUpGymOwner(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('catches and maps a thrown non-Error value', async () => {
    supabaseAuth.signUp.mockImplementationOnce(() => {
      throw 'thrown string, not an Error';
    });

    const result = await signUpGymOwner(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });
});

// ─── signIn ────────────────────────────────────────────────────────────────

describe('signIn', () => {
  it('rejects empty email', async () => {
    const result = await signIn({ email: '', password: 'whatever' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('missing_field');
    expect(supabaseAuth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('rejects invalid email format', async () => {
    const result = await signIn({ email: 'broken', password: 'whatever' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid_email');
  });

  it('rejects empty password', async () => {
    const result = await signIn({ email: 'a@b.com', password: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('missing_field');
      expect(result.error.message).toMatch(/password/i);
    }
  });

  it('returns user id on success', async () => {
    supabaseAuth.signInWithPassword.mockResolvedValueOnce({
      data: { user: { id: 'user-1' }, session: { user: { id: 'user-1' } } },
      error: null,
    });

    const result = await signIn({ email: 'alice@example.com', password: 'correcthorse' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.userId).toBe('user-1');
  });

  it('maps "Invalid login credentials" to friendly invalid_credentials', async () => {
    supabaseAuth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    });

    const result = await signIn({ email: 'a@b.com', password: 'whatever' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('invalid_credentials');
      expect(result.error.message).toMatch(/don.?t match/i);
    }
  });

  it('maps "Email not confirmed" to friendly email_not_confirmed', async () => {
    supabaseAuth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Email not confirmed' },
    });

    const result = await signIn({ email: 'a@b.com', password: 'whatever' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('email_not_confirmed');
  });

  it('trims email before sending', async () => {
    supabaseAuth.signInWithPassword.mockResolvedValueOnce({
      data: { user: { id: 'u1' }, session: null },
      error: null,
    });

    await signIn({ email: '  alice@example.com  ', password: 'correcthorse' });

    expect(supabaseAuth.signInWithPassword).toHaveBeenCalledWith({
      email: 'alice@example.com',
      password: 'correcthorse',
    });
  });
});

// ─── signOut ───────────────────────────────────────────────────────────────

describe('signOut', () => {
  it('returns ok on success', async () => {
    supabaseAuth.signOut.mockResolvedValueOnce({ error: null });
    const result = await signOut();
    expect(result.ok).toBe(true);
  });

  it('maps supabase error to friendly message', async () => {
    supabaseAuth.signOut.mockResolvedValueOnce({
      error: { message: 'something broke' },
    });

    const result = await signOut();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('unknown');
  });

  it('catches a thrown exception', async () => {
    supabaseAuth.signOut.mockRejectedValueOnce(new Error('Failed to fetch'));
    const result = await signOut();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('network');
  });
});
