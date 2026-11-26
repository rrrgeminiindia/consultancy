-- CandidateFlow multi-consultancy schema for Supabase.
-- Run this whole file once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Safe to re-run: it drops and recreates the CandidateFlow objects.
--
-- Isolation model
--   * Every business row carries consultancy_id.
--   * Row Level Security makes Postgres itself refuse rows from other consultancies.
--   * Roles come from public.profiles, which users can NOT write; profiles are
--     created only from an invite when the invited e-mail signs up.

-- ------------------------------------------------------------------ cleanup
drop trigger if exists cf_on_auth_user_created on auth.users;
drop table if exists public.records cascade;
drop table if exists public.invites cascade;
drop table if exists public.profiles cascade;
drop table if exists public.consultancies cascade;
drop function if exists public.cf_handle_new_user cascade;
drop function if exists public.cf_role cascade;
drop function if exists public.cf_consultancy cascade;
drop function if exists public.cf_teammate cascade;
drop function if exists public.cf_is_super cascade;
drop function if exists public.cf_guard_teammate_update cascade;

-- ------------------------------------------------------------------ tables
create table public.consultancies (
  id          text primary key,
  name        text not null,
  city        text not null default '',
  color       text not null default 'teal',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.profiles (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  email           text not null unique,
  name            text not null,
  role            text not null check (role in ('SUPER_ADMIN','CONSULTANCY_ADMIN','TEAMMATE')),
  consultancy_id  text references public.consultancies(id) on delete cascade,
  teammate_id     text,
  check ((role = 'SUPER_ADMIN') = (consultancy_id is null))
);

-- Who is allowed to sign up, and as what.
create table public.invites (
  email           text primary key,
  name            text not null,
  role            text not null check (role in ('SUPER_ADMIN','CONSULTANCY_ADMIN','TEAMMATE')),
  consultancy_id  text references public.consultancies(id) on delete cascade,
  teammate_id     text,
  created_at      timestamptz not null default now()
);

-- All CandidateFlow entities, stored as JSON documents per consultancy.
create table public.records (
  consultancy_id        text not null references public.consultancies(id) on delete cascade,
  kind                  text not null check (kind in ('candidate','teammate','job','form_template','email_template')),
  id                    text not null,
  data                  jsonb not null,
  assigned_teammate_id  text,
  updated_at            timestamptz not null default now(),
  primary key (consultancy_id, kind, id)
);
create index records_assigned_idx on public.records (consultancy_id, assigned_teammate_id) where kind = 'candidate';

-- ------------------------------------------------------------------ helpers
-- SECURITY DEFINER so policies can read profiles without recursive RLS.
create function public.cf_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where user_id = auth.uid()
$$;

-- Returns NULL when the user's consultancy is suspended -> they lose all access.
create function public.cf_consultancy() returns text
language sql stable security definer set search_path = public as $$
  select p.consultancy_id from profiles p
  join consultancies c on c.id = p.consultancy_id and c.active
  where p.user_id = auth.uid()
$$;

create function public.cf_teammate() returns text
language sql stable security definer set search_path = public as $$
  select teammate_id from profiles where user_id = auth.uid()
$$;

create function public.cf_is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'SUPER_ADMIN' from profiles where user_id = auth.uid()), false)
$$;

-- ------------------------------------------------------------------ signup -> profile
create function public.cf_handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv invites;
begin
  select * into inv from invites where email = lower(new.email);
  if found then
    insert into profiles (user_id, email, name, role, consultancy_id, teammate_id)
    values (new.id, lower(new.email), inv.name, inv.role, inv.consultancy_id, inv.teammate_id);
  end if;
  -- Not invited: the account exists but has no profile, so RLS gives it nothing.
  return new;
end $$;

create trigger cf_on_auth_user_created
after insert on auth.users
for each row execute function public.cf_handle_new_user();

-- ------------------------------------------------------------------ RLS
alter table public.consultancies enable row level security;
alter table public.profiles      enable row level security;
alter table public.invites       enable row level security;
alter table public.records       enable row level security;

-- Table privileges for signed-in users (RLS below still filters every row).
-- Newer Supabase projects do not auto-grant these. anon gets nothing.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.consultancies, public.invites, public.records to authenticated;
grant select on public.profiles to authenticated;
grant execute on function public.cf_role(), public.cf_consultancy(), public.cf_teammate(), public.cf_is_super() to authenticated;
revoke all on public.consultancies, public.profiles, public.invites, public.records from anon;

-- consultancies
create policy cons_read on public.consultancies for select
  using (cf_is_super() or id = cf_consultancy());
create policy cons_write on public.consultancies for all
  using (cf_is_super()) with check (cf_is_super());

-- profiles: read own; admins read their consultancy; super reads all. No client writes.
create policy prof_read on public.profiles for select
  using (user_id = auth.uid() or cf_is_super()
         or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy()));

-- invites: super invites anyone; a consultancy admin may only invite TEAMMATES into its own consultancy.
create policy inv_read on public.invites for select
  using (cf_is_super() or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy()));
create policy inv_insert on public.invites for insert
  with check (cf_is_super()
              or (cf_role() = 'CONSULTANCY_ADMIN' and role = 'TEAMMATE' and consultancy_id = cf_consultancy()));
create policy inv_update on public.invites for update
  using (cf_is_super() or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy()))
  with check (cf_is_super()
              or (cf_role() = 'CONSULTANCY_ADMIN' and role = 'TEAMMATE' and consultancy_id = cf_consultancy()));
create policy inv_delete on public.invites for delete
  using (cf_is_super() or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy()));

-- records
create policy rec_read on public.records for select using (
  cf_is_super()
  or (consultancy_id = cf_consultancy() and (
        cf_role() = 'CONSULTANCY_ADMIN'
        or kind <> 'candidate'
        or assigned_teammate_id = cf_teammate()))
);
create policy rec_insert on public.records for insert with check (
  cf_is_super() or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy())
);
create policy rec_delete on public.records for delete using (
  cf_is_super() or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy())
);
create policy rec_update on public.records for update
  using (
    cf_is_super()
    or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy())
    or (cf_role() = 'TEAMMATE' and consultancy_id = cf_consultancy()
        and kind = 'candidate' and assigned_teammate_id = cf_teammate())
  )
  with check (
    cf_is_super()
    or (cf_role() = 'CONSULTANCY_ADMIN' and consultancy_id = cf_consultancy())
    or (cf_role() = 'TEAMMATE' and consultancy_id = cf_consultancy()
        and kind = 'candidate' and assigned_teammate_id = cf_teammate())
  );

-- Teammates may change only workflow fields of their assigned candidates.
create function public.cf_guard_teammate_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['stage','stageHistory','stageEnteredAt','callPendingStartedAt','callLogs','emailLogs',
                          'lastContactDate','nextFollowUpDate','notes','updatedAt',
                          'resumeStatus','candidateFormStatus','identityVerificationStatus'];
begin
  if cf_role() = 'TEAMMATE' then
    if (old.data - allowed) is distinct from (new.data - allowed)
       or old.assigned_teammate_id is distinct from new.assigned_teammate_id then
      raise exception 'Teammates can only update workflow fields (stage, calls, notes, documents).';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger cf_records_guard before update on public.records
for each row execute function public.cf_guard_teammate_update();

-- ------------------------------------------------------------------ seed
insert into public.consultancies (id, name, city, color) values
  ('cons-a', 'Consultancy A', 'Hyderabad', 'teal'),
  ('cons-b', 'Consultancy B', 'Bengaluru', 'indigo'),
  ('cons-c', 'Consultancy C', 'Pune',      'rose');

-- Demo invites. Each person signs up once on the app's login page ("Create account").
-- Change the super admin e-mail to your own real address if e-mail confirmation is on.
insert into public.invites (email, name, role, consultancy_id, teammate_id) values
  ('superadmin@candidateflow.io',        'Super Admin',          'SUPER_ADMIN',       null,     null),
  ('admin@a.candidateflow.io',           'Consultancy A Admin',  'CONSULTANCY_ADMIN', 'cons-a', null),
  ('admin@b.candidateflow.io',           'Consultancy B Admin',  'CONSULTANCY_ADMIN', 'cons-b', null),
  ('admin@c.candidateflow.io',           'Consultancy C Admin',  'CONSULTANCY_ADMIN', 'cons-c', null),
  ('sarah.jenkins@a.candidateflow.io',   'Sarah Jenkins',        'TEAMMATE',          'cons-a', 'tm-1'),
  ('marcus.chen@a.candidateflow.io',     'Marcus Chen',          'TEAMMATE',          'cons-a', 'tm-2'),
  ('priya.sharma@a.candidateflow.io',    'Priya Sharma',         'TEAMMATE',          'cons-a', 'tm-3'),
  ('sarah.jenkins@b.candidateflow.io',   'Sarah Jenkins',        'TEAMMATE',          'cons-b', 'tm-1'),
  ('marcus.chen@b.candidateflow.io',     'Marcus Chen',          'TEAMMATE',          'cons-b', 'tm-2'),
  ('priya.sharma@b.candidateflow.io',    'Priya Sharma',         'TEAMMATE',          'cons-b', 'tm-3'),
  ('sarah.jenkins@c.candidateflow.io',   'Sarah Jenkins',        'TEAMMATE',          'cons-c', 'tm-1'),
  ('marcus.chen@c.candidateflow.io',     'Marcus Chen',          'TEAMMATE',          'cons-c', 'tm-2'),
  ('priya.sharma@c.candidateflow.io',    'Priya Sharma',         'TEAMMATE',          'cons-c', 'tm-3');
-- Candidate / job / template rows are seeded by the app the first time an admin opens an empty consultancy.
