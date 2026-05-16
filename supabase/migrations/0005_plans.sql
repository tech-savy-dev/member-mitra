-- 0005_plans.sql
-- Step 3 schema: membership plans (Monthly / Quarterly / Yearly etc.).
-- See CLAUDE.md sec. 4 for the column list and sec. 12 step 3 ("Plans table +
-- assign plan to member with expiry date calculation"). Each gym defines its
-- own plans; the lib in step 2.4.4 computes member.current_expiry_date =
-- joined_on + plan.duration_days on assignment.

create table public.plans (
  id            uuid        primary key default gen_random_uuid(),
  gym_id        uuid        not null references public.gyms(id) on delete cascade,
  name          text        not null check (length(trim(name)) > 0),
  -- Positive integer days. Monthly = 30, Quarterly = 90, Yearly = 365, etc.
  duration_days integer     not null check (duration_days > 0),
  -- Whole INR rupees. Razorpay charges in paise; the payment lib in step 6
  -- multiplies by 100. Free trial plans are allowed (0); negatives never make sense.
  price_inr     integer     not null check (price_inr >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.plans is
  'Membership plans per gym. Tenant-scoped via gym_id. RLS enforced.';
comment on column public.plans.duration_days is
  'Plan length in days (>0). Drives member.current_expiry_date on assignment.';
comment on column public.plans.price_inr is
  'Whole INR rupees. Razorpay charges in paise -- the payment lib multiplies by 100.';

-- One plan name per gym (no two "Monthly" rows in the same gym). Cross-gym
-- duplicates are fine -- different tenants, different catalogs.
create unique index plans_gym_name_key on public.plans (gym_id, name);

-- Tenant scope (every query filters by gym_id via RLS).
create index plans_gym_id_idx on public.plans (gym_id);

create trigger plans_touch_updated_at
  before update on public.plans
  for each row execute function public.handle_updated_at();

-- ===========================================================================
-- RLS: gym owners get full CRUD on their own plans, nothing across tenants.
-- ===========================================================================
alter table public.plans enable row level security;
alter table public.plans force row level security;

create policy plans_select_own_gym
  on public.plans for select
  to authenticated
  using (gym_id = public.current_gym_id());

create policy plans_insert_own_gym
  on public.plans for insert
  to authenticated
  with check (gym_id = public.current_gym_id());

create policy plans_update_own_gym
  on public.plans for update
  to authenticated
  using (gym_id = public.current_gym_id())
  with check (gym_id = public.current_gym_id());

create policy plans_delete_own_gym
  on public.plans for delete
  to authenticated
  using (gym_id = public.current_gym_id());

-- ===========================================================================
-- members.plan_id now references plans(id).
-- Step 2 left the column unconstrained because the plans table didn't exist.
-- ON DELETE SET NULL: removing a plan keeps members (their existing
-- current_expiry_date is preserved); the UI in step 2.4.3 surfaces "no plan".
-- ===========================================================================
alter table public.members
  add constraint members_plan_id_fkey
  foreign key (plan_id) references public.plans(id) on delete set null;

-- The FK only checks that the referenced row exists; it does not enforce
-- that the plan belongs to the same gym as the member. RLS on plans hides
-- cross-tenant rows from SELECT, but an attacker who guesses a Gym B plan
-- UUID could still write member.plan_id pointing across tenants. Close the
-- hole with a BEFORE trigger that re-reads the plan under the caller's RLS:
-- if they cannot SELECT it, the plan is treated as nonexistent.
create or replace function public.enforce_member_plan_same_gym()
returns trigger
language plpgsql
as $$
declare
  v_plan_gym uuid;
begin
  if new.plan_id is null then
    return new;
  end if;
  -- SECURITY INVOKER (default): runs as the caller, so plans RLS applies
  -- and Gym B plans look like they do not exist to a Gym A session.
  select gym_id into v_plan_gym from public.plans where id = new.plan_id;
  if v_plan_gym is null then
    raise exception 'plan_id % is not assignable (does not exist or belongs to another gym)', new.plan_id;
  end if;
  if v_plan_gym <> new.gym_id then
    -- Belt-and-braces in case RLS is ever relaxed.
    raise exception 'plan_id % belongs to gym %, not member.gym_id %',
      new.plan_id, v_plan_gym, new.gym_id;
  end if;
  return new;
end;
$$;

create trigger members_check_plan_gym
  before insert or update of plan_id, gym_id on public.members
  for each row execute function public.enforce_member_plan_same_gym();
