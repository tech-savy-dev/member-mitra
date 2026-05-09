-- 0001_init_auth.sql
-- Step 1 schema: tenant table (gyms) + per-user mapping (profiles).
-- See CLAUDE.md sec. 4 (Data Model) for the canonical column list.

-- gyms: each row is one tenant. All gym-scoped data references gyms.id via gym_id.
create table public.gyms (
  id          uuid        primary key default gen_random_uuid(),
  name        text        not null check (length(trim(name)) > 0),
  owner_email text        not null,
  plan_type   text        not null default 'free'
                          check (plan_type in ('free', 'starter', 'pro')),
  created_at  timestamptz not null default now()
);

comment on table  public.gyms is 'Tenant root. Every gym-scoped table references this via gym_id.';
comment on column public.gyms.plan_type is 'Subscription tier of the gym owner. v1 only uses ''free''.';

-- profiles: 1:1 with auth.users. profiles.id IS auth.users.id (no separate PK).
create table public.profiles (
  id         uuid        primary key references auth.users(id) on delete cascade,
  gym_id     uuid        not null references public.gyms(id) on delete restrict,
  full_name  text        not null check (length(trim(full_name)) > 0),
  role       text        not null default 'owner' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now()
);

create index profiles_gym_id_idx on public.profiles (gym_id);

comment on table  public.profiles is 'Maps auth.users.id to a gym tenant. v1: one profile per gym (the owner).';
comment on column public.profiles.role is 'v1 only uses ''owner''. ''staff'' reserved for v2 multi-user gyms.';
