// Auth helpers for gym-owner signup, sign-in, and sign-out.
// Returns a Result<T> instead of throwing so the UI can render typed errors
// without try/catching at the call site (CLAUDE.md sec. 3.3 + 5.1).

import { supabase } from './supabase';

export type AuthErrorCode =
  | 'missing_field'
  | 'invalid_email'
  | 'weak_password'
  | 'email_already_registered'
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'network'
  | 'unknown';

export type AuthError = {
  code: AuthErrorCode;
  message: string;
};

export type AuthResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: AuthError };

export type SignUpInput = {
  email: string;
  password: string;
  gymName: string;
  fullName: string;
};

export type SignInInput = {
  email: string;
  password: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 6;

function err(code: AuthErrorCode, message: string): AuthError {
  return { code, message };
}

function validateEmail(raw: string): AuthError | null {
  const trimmed = raw.trim();
  if (!trimmed) return err('missing_field', 'Email is required.');
  if (!EMAIL_RE.test(trimmed)) return err('invalid_email', 'Email looks invalid.');
  return null;
}

function validatePassword(raw: string): AuthError | null {
  if (!raw) return err('missing_field', 'Password is required.');
  if (raw.length < MIN_PASSWORD_LENGTH) {
    return err('weak_password', `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  return null;
}

function nonEmpty(raw: string, fieldLabel: string): AuthError | null {
  if (!raw.trim()) return err('missing_field', `${fieldLabel} is required.`);
  return null;
}

function mapSupabaseError(rawMessage: string | undefined): AuthError {
  const m = (rawMessage ?? '').toLowerCase();
  if (m.includes('already registered') || m.includes('already exists') || m.includes('user already')) {
    return err('email_already_registered', 'This email is already registered. Try logging in instead.');
  }
  if (m.includes('invalid login credentials')) {
    return err('invalid_credentials', "Email and password don't match.");
  }
  if (m.includes('email not confirmed')) {
    return err('email_not_confirmed', 'Please confirm your email before logging in.');
  }
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network')) {
    return err('network', 'Could not reach the server. Check your internet connection.');
  }
  return err('unknown', 'Something went wrong. Please try again.');
}

export async function signUpGymOwner(
  input: SignUpInput,
): Promise<AuthResult<{ userId: string }>> {
  const emailErr = validateEmail(input.email);
  if (emailErr) return { ok: false, error: emailErr };
  const pwErr = validatePassword(input.password);
  if (pwErr) return { ok: false, error: pwErr };
  const gymErr = nonEmpty(input.gymName, 'Gym name');
  if (gymErr) return { ok: false, error: gymErr };
  const nameErr = nonEmpty(input.fullName, 'Full name');
  if (nameErr) return { ok: false, error: nameErr };

  try {
    const { data, error } = await supabase.auth.signUp({
      email: input.email.trim(),
      password: input.password,
      options: {
        data: {
          gym_name: input.gymName.trim(),
          full_name: input.fullName.trim(),
        },
      },
    });

    if (error) return { ok: false, error: mapSupabaseError(error.message) };
    if (!data.user) {
      return { ok: false, error: err('unknown', 'Signup did not return a user. Please try again.') };
    }
    return { ok: true, data: { userId: data.user.id } };
  } catch (caught) {
    return {
      ok: false,
      error: mapSupabaseError(caught instanceof Error ? caught.message : undefined),
    };
  }
}

export async function signIn(
  input: SignInInput,
): Promise<AuthResult<{ userId: string }>> {
  const emailErr = validateEmail(input.email);
  if (emailErr) return { ok: false, error: emailErr };
  if (!input.password) {
    return { ok: false, error: err('missing_field', 'Password is required.') };
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: input.email.trim(),
      password: input.password,
    });

    if (error) return { ok: false, error: mapSupabaseError(error.message) };
    if (!data.user) {
      return { ok: false, error: err('unknown', 'Login did not return a user. Please try again.') };
    }
    return { ok: true, data: { userId: data.user.id } };
  } catch (caught) {
    return {
      ok: false,
      error: mapSupabaseError(caught instanceof Error ? caught.message : undefined),
    };
  }
}

export async function signOut(): Promise<AuthResult<null>> {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) return { ok: false, error: mapSupabaseError(error.message) };
    return { ok: true, data: null };
  } catch (caught) {
    return {
      ok: false,
      error: mapSupabaseError(caught instanceof Error ? caught.message : undefined),
    };
  }
}
