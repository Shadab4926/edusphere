create schema app;
revoke all on schema app from public;
grant usage on schema app to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text, phone text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.platform_admins (user_id uuid primary key references public.profiles(id), created_at timestamptz not null default now());
create table public.plans (
  id uuid primary key default gen_random_uuid(), code text not null unique, name text not null,
  monthly_price numeric(12,2), annual_price numeric(12,2),
  max_students int check (max_students > 0), max_branches int check (max_branches > 0), max_staff int check (max_staff > 0),
  features jsonb not null default '{}', created_at timestamptz not null default now());
create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null unique references public.organisations(id),
  plan_id uuid not null references public.plans(id),
  status text not null check (status in ('trialing','active','past_due','cancelled')),
  trial_ends_at timestamptz, current_period_end timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.campuses (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  name text not null check (length(trim(name)) between 2 and 120),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (organisation_id, id));
create table public.roles (id uuid primary key default gen_random_uuid(), key text not null unique, org_wide boolean not null, is_staff boolean not null);
create table public.permissions (id uuid primary key default gen_random_uuid(), key text not null unique);
create table public.role_permissions (role_id uuid not null references public.roles(id), permission_id uuid not null references public.permissions(id), primary key (role_id, permission_id));
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  user_id uuid not null references public.profiles(id),
  role_id uuid not null references public.roles(id),
  status text not null default 'active' check (status in ('active','disabled')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (organisation_id, user_id), unique (organisation_id, id));
create table public.membership_campuses (
  organisation_id uuid not null, membership_id uuid not null, campus_id uuid not null,
  primary key (membership_id, campus_id),
  foreign key (organisation_id, membership_id) references public.memberships(organisation_id, id) on delete cascade,
  foreign key (organisation_id, campus_id) references public.campuses(organisation_id, id));
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  actor_id uuid, action text not null, table_name text not null, row_data jsonb not null,
  created_at timestamptz not null default now());
create index on public.memberships (user_id);
create index on public.memberships (role_id);
create index on public.campuses (created_by);
create index on public.organisations (created_by);
create index on public.subscriptions (plan_id);
create index on public.membership_campuses (organisation_id, membership_id);
create index on public.membership_campuses (organisation_id, campus_id);
create index on public.role_permissions (permission_id);
create index on public.audit_logs (organisation_id, created_at desc);

insert into public.plans (code,name,monthly_price,max_students,max_branches,max_staff) values
 ('starter','Starter',999,100,1,5), ('growth','Growth',2499,500,3,20),
 ('professional','Professional',4999,2000,10,75), ('enterprise','Enterprise',null,null,null,null);
insert into public.roles (key,org_wide,is_staff) values
 ('owner',true,true),('director',true,true),('branch_manager',false,true),('administrator',false,true),
 ('accountant',false,true),('counsellor',false,true),('teacher',false,true),('student',false,false),('parent',false,false);
insert into public.permissions (key) values ('campuses.manage'),('members.view'),('members.manage'),('billing.view'),('billing.manage'),('audit.view');
insert into public.role_permissions select r.id, p.id from public.roles r cross join public.permissions p
 where r.key='owner' or (r.key='director' and p.key<>'billing.manage');

create function app.has_permission(org uuid, perm text) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.memberships m
    join public.organisations o on o.id=m.organisation_id and o.deleted_at is null
    join public.role_permissions rp on rp.role_id=m.role_id
    join public.permissions p on p.id=rp.permission_id
    where m.organisation_id=org and m.user_id=auth.uid() and m.status='active' and p.key=perm) $$;
create function app.is_member(org uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.memberships m
    join public.organisations o on o.id=m.organisation_id and o.deleted_at is null
    where m.organisation_id=org and m.user_id=auth.uid() and m.status='active') $$;
create function app.can_access_campus(org uuid, campus uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.memberships m
    join public.roles r on r.id=m.role_id
    join public.organisations o on o.id=m.organisation_id and o.deleted_at is null
    where m.organisation_id=org and m.user_id=auth.uid() and m.status='active'
      and (r.org_wide or exists (select 1 from public.membership_campuses mc where mc.membership_id=m.id and mc.campus_id=campus))) $$;
create function app.is_own_membership(mid uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.memberships where id=mid and user_id=auth.uid() and status='active') $$;

-- Locks the subscription row so concurrent writes cannot pass a limit check together.
create function app.lock_plan(org uuid) returns public.plans language plpgsql security definer set search_path='' as $$
declare s public.subscriptions; p public.plans;
begin
  select * into s from public.subscriptions where organisation_id=org for update;
  if not found or not coalesce((s.status='trialing' and s.trial_ends_at>now()) or (s.status='active' and s.current_period_end>now()), false)
    then raise exception 'subscription_inactive'; end if;
  select * into p from public.plans where id=s.plan_id;
  return p;
end $$;

create function app.register_organisation(org_name text, org_slug text, campus_name text) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); org uuid;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform 1 from public.profiles where id=uid for update;
  if exists (select 1 from public.organisations where created_by=uid) then raise exception 'trial_already_used'; end if;
  insert into public.organisations (name,slug,created_by) values (org_name,org_slug,uid) returning id into org;
  insert into public.subscriptions (organisation_id,plan_id,status,trial_ends_at)
    select org,id,'trialing',now()+interval '14 days' from public.plans where code='growth';
  insert into public.memberships (organisation_id,user_id,role_id) select org,uid,id from public.roles where key='owner';
  insert into public.campuses (organisation_id,name,created_by) values (org,campus_name,uid);
  return org;
end $$;

create function app.create_campus(org uuid, campus_name text) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.plans; cid uuid;
begin
  if not app.has_permission(org,'campuses.manage') then raise exception 'forbidden'; end if;
  p := app.lock_plan(org);
  if p.max_branches is not null and (select count(*) from public.campuses where organisation_id=org and deleted_at is null) >= p.max_branches
    then raise exception 'branch_limit_reached'; end if;
  insert into public.campuses (organisation_id,name,created_by) values (org,campus_name,auth.uid()) returning id into cid;
  return cid;
end $$;

create function app.set_member(org uuid, target uuid, role_key text, campus_ids uuid[], new_status text) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.plans; r public.roles; old_key text; old_status text; old_staff boolean; mid uuid;
begin
  if not app.has_permission(org,'members.manage') then raise exception 'forbidden'; end if;
  p := app.lock_plan(org);
  -- re-check after the lock: the caller may have been demoted while waiting
  if not app.has_permission(org,'members.manage') then raise exception 'forbidden'; end if;
  select * into r from public.roles where key=role_key;
  if not found then raise exception 'unknown_role'; end if;
  select ro.key, m.status, ro.is_staff into old_key, old_status, old_staff
    from public.memberships m join public.roles ro on ro.id=m.role_id where m.organisation_id=org and m.user_id=target;
  if (r.key='owner' or old_key='owner') and not exists (select 1 from public.memberships m join public.roles ro on ro.id=m.role_id
      where m.organisation_id=org and m.user_id=auth.uid() and m.status='active' and ro.key='owner')
    then raise exception 'owner_only'; end if;
  if old_key='owner' and old_status='active' and (r.key<>'owner' or new_status<>'active') and
     (select count(*) from public.memberships m join public.roles ro on ro.id=m.role_id where m.organisation_id=org and m.status='active' and ro.key='owner') <= 1
    then raise exception 'last_owner'; end if;
  if new_status='active' and r.is_staff and not (coalesce(old_status,'')='active' and coalesce(old_staff,false)) and p.max_staff is not null and
     (select count(*) from public.memberships m join public.roles ro on ro.id=m.role_id where m.organisation_id=org and m.status='active' and ro.is_staff) >= p.max_staff
    then raise exception 'staff_limit_reached'; end if;
  if not r.org_wide and coalesce(cardinality(campus_ids),0)=0 then raise exception 'campus_required'; end if;
  if exists (select 1 from unnest(campus_ids) c where not exists (select 1 from public.campuses where id=c and organisation_id=org and deleted_at is null))
    then raise exception 'invalid_campus'; end if;
  insert into public.memberships (organisation_id,user_id,role_id,status) values (org,target,r.id,new_status)
    on conflict (organisation_id,user_id) do update set role_id=excluded.role_id, status=excluded.status returning id into mid;
  delete from public.membership_campuses where membership_id=mid;
  if not r.org_wide then
    insert into public.membership_campuses select distinct org, mid, c from unnest(campus_ids) c;
  end if;
  return mid;
end $$;

-- Public API: thin invoker wrappers, so definer code is not exposed directly.
create function public.register_organisation(org_name text, org_slug text, campus_name text) returns uuid language sql set search_path='' as $$ select app.register_organisation(org_name,org_slug,campus_name) $$;
create function public.create_campus(org uuid, campus_name text) returns uuid language sql set search_path='' as $$ select app.create_campus(org,campus_name) $$;
create function public.set_member(org uuid, target uuid, role_key text, campus_ids uuid[] default '{}', new_status text default 'active') returns uuid language sql set search_path='' as $$ select app.set_member(org,target,role_key,campus_ids,new_status) $$;

revoke execute on all functions in schema app from public, anon, authenticated;
grant execute on function app.has_permission, app.is_member, app.can_access_campus, app.is_own_membership,
  app.register_organisation, app.create_campus, app.set_member to authenticated;
revoke execute on function public.register_organisation, public.create_campus, public.set_member from public, anon;
grant execute on function public.register_organisation, public.create_campus, public.set_member to authenticated;

create function app.new_user() returns trigger language plpgsql security definer set search_path='' as $$
begin insert into public.profiles (id,full_name) values (new.id, new.raw_user_meta_data->>'full_name'); return new; end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function app.new_user();
create function app.touch() returns trigger language plpgsql set search_path='' as $$ begin new.updated_at = now(); return new; end $$;
create function app.audit() returns trigger language plpgsql security definer set search_path='' as $$
declare d jsonb := to_jsonb(case when tg_op='DELETE' then old else new end);
begin
  insert into public.audit_logs (organisation_id,actor_id,action,table_name,row_data)
  values (coalesce(d->>'organisation_id', d->>'id')::uuid, auth.uid(), tg_op, tg_table_name, d);
  return null;
end $$;
revoke execute on function app.new_user, app.touch, app.audit from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['profiles','organisations','subscriptions','campuses','memberships'] loop
    execute format('create trigger touch before update on public.%I for each row execute function app.touch()', t); end loop;
  foreach t in array array['organisations','subscriptions','campuses','memberships','membership_campuses'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
  foreach t in array array['profiles','platform_admins','plans','organisations','subscriptions','campuses','roles','permissions','role_permissions','memberships','membership_campuses','audit_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    if t <> 'platform_admins' then execute format('grant select on public.%I to authenticated', t); end if; end loop;
end $$;
grant update (full_name, phone) on public.profiles to authenticated;

create policy read on public.plans for select to authenticated using (true);
create policy read on public.roles for select to authenticated using (true);
create policy read on public.permissions for select to authenticated using (true);
create policy read on public.role_permissions for select to authenticated using (true);
create policy read on public.profiles for select to authenticated using (id=(select auth.uid()) or exists
  (select 1 from public.memberships m where m.user_id=profiles.id and app.has_permission(m.organisation_id,'members.view')));
create policy own_update on public.profiles for update to authenticated using (id=(select auth.uid())) with check (id=(select auth.uid()));
create policy read on public.organisations for select to authenticated using (app.is_member(id));
create policy read on public.subscriptions for select to authenticated using (app.has_permission(organisation_id,'billing.view'));
create policy read on public.campuses for select to authenticated using (deleted_at is null and app.can_access_campus(organisation_id,id));
create policy read on public.memberships for select to authenticated using (user_id=(select auth.uid()) or app.has_permission(organisation_id,'members.view'));
create policy read on public.membership_campuses for select to authenticated using (app.is_own_membership(membership_id) or app.has_permission(organisation_id,'members.view'));
create policy read on public.audit_logs for select to authenticated using (app.has_permission(organisation_id,'audit.view'));
