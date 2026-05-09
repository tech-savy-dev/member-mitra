-- 0002_rls_policies.sql
-- Row Level Security for gyms and profiles.
-- CLAUDE.md sec. 3.1: every gym-scoped query MUST be filtered by RLS, never by the frontend.
-- A gym owner of Gym A must NEVER read or write Gym B's data, even via API tampering.

-- Helper: returns the gym_id of the currently authenticated user.
-- Defined as STABLE SECURITY DEFINER so policies can call it without
-- recursive RLS checks against profiles, and so the planner can cache the result
-- within a query.
create or replace function public.current_gym_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select gym_id from public.profiles where id = auth.uid()
$$;

revoke all on function public.current_gym_id() from public;
grant execute on function public.current_gym_id() to authenticated;

-- ----- gyms ----------------------------------------------------------------
alter table public.gyms enable row level security;
alter table public.gyms force row level security;

-- A signed-in user sees only their own gym row.
create policy gyms_select_own
  on public.gyms
  for select
  to authenticated
  using (id = public.current_gym_id());

-- A signed-in user can update their own gym (e.g. rename).
create policy gyms_update_own
  on public.gyms
  for update
  to authenticated
  using (id = public.current_gym_id())
  with check (id = public.current_gym_id());

-- No INSERT or DELETE policies for gyms.
-- INSERTs happen via the signup trigger (security definer, bypasses RLS).
-- DELETEs are manual ops, never exposed to the app.

-- ----- profiles ------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

-- A signed-in user sees only their own profile row.
create policy profiles_select_own
  on public.profiles
  for select
  to authenticated
  using (id = auth.uid());

-- A signed-in user can update their own profile (e.g. change full_name).
-- gym_id changes are NOT prevented at the policy level because v1 has no UI for it;
-- if v2 introduces gym switching we will revisit.
create policy profiles_update_own
  on public.profiles
  for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- No INSERT or DELETE policies for profiles.
-- INSERTs happen via the signup trigger.
-- DELETEs cascade automatically when an auth.users row is removed.
