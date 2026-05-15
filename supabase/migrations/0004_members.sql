-- 0004_members.sql
-- Step 2 schema: gym members.
-- See CLAUDE.md sec. 4 for the column list and sec. 8 for India-specific
-- field rules (phone +91XXXXXXXXXX, INR, dates UTC).

-- Generic "set updated_at on UPDATE" trigger function. Lives in public so it
-- can be reused by future tables (plans, payments, ...).
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table public.members (
  id                   uuid        primary key default gen_random_uuid(),
  gym_id               uuid        not null references public.gyms(id) on delete cascade,
  name                 text        not null check (length(trim(name)) > 0),
  -- E.164 India: literal +91 followed by exactly 10 digits.
  phone                text        not null check (phone ~ '^\+91[0-9]{10}$'),
  -- Email is optional in v1 -- many gym walk-ins don't have one. Validate shape when present.
  email                text        check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  joined_on            date        not null default current_date,
  -- plan_id will reference plans(id) when that table lands in step 3. Nullable
  -- so members can exist without a plan during onboarding (or after pausing).
  plan_id              uuid        ,
  -- Computed when a plan is assigned (joined_on + plan.duration_days). Null
  -- means "no plan yet". The reminder cron in step 5 reads this.
  current_expiry_date  date        ,
  status               text        not null default 'active'
                                   check (status in ('active', 'expired', 'paused')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

comment on table public.members is
  'Members of a gym. Tenant-scoped via gym_id. RLS enforced.';
comment on column public.members.phone is
  'E.164 Indian phone -- must match ^\+91[0-9]{10}$. Unique within a gym.';
comment on column public.members.status is
  'active | expired | paused. Derived from current_expiry_date by app logic, not the DB.';

-- One member per phone per gym (re-joining reactivates the existing row).
-- Cross-gym duplicate phones are fine -- different tenants, different records.
create unique index members_gym_phone_key on public.members (gym_id, phone);

-- Tenant scope (every query filters by gym_id via RLS).
create index members_gym_id_idx on public.members (gym_id);
-- Dashboard "active members" count.
create index members_gym_status_idx on public.members (gym_id, status);
-- Dashboard "expiring this week" list + reminder cron.
create index members_gym_expiry_idx on public.members (gym_id, current_expiry_date);

create trigger members_touch_updated_at
  before update on public.members
  for each row execute function public.handle_updated_at();

-- ===========================================================================
-- RLS: gym owners get full CRUD on their own members, nothing across tenants.
-- ===========================================================================
alter table public.members enable row level security;
alter table public.members force row level security;

create policy members_select_own_gym
  on public.members for select
  to authenticated
  using (gym_id = public.current_gym_id());

create policy members_insert_own_gym
  on public.members for insert
  to authenticated
  with check (gym_id = public.current_gym_id());

create policy members_update_own_gym
  on public.members for update
  to authenticated
  using (gym_id = public.current_gym_id())
  with check (gym_id = public.current_gym_id());

create policy members_delete_own_gym
  on public.members for delete
  to authenticated
  using (gym_id = public.current_gym_id());
