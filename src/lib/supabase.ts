import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url) {
  throw new Error(
    'VITE_SUPABASE_URL is not set. Copy .env.example to .env.local and fill it in.',
  );
}
if (!anonKey) {
  throw new Error(
    'VITE_SUPABASE_ANON_KEY is not set. Copy .env.example to .env.local and fill it in.',
  );
}

export const supabase: SupabaseClient<Database> = createClient<Database>(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // Magic-link + invite flows redirect back to the app with
    // `#access_token=...&refresh_token=...` in the URL hash. With this
    // false, supabase-js ignored the hash and no session was stored,
    // leaving the AuthProvider stuck on `unauthenticated`. Step 14.6
    // invite acceptance + future password-reset emails all require
    // this to be true so supabase-js parses the hash on first load
    // and writes the session to localStorage.
    detectSessionInUrl: true,
  },
});
