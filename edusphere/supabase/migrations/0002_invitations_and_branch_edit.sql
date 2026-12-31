create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  email text not null check (email = lower(email) and email like '%_@_%'),
  role_id uuid not null references public.roles(id),
  campus_ids uuid[] not null default '{}',
  invited_by uuid not null references public.profiles(id),
  accepted_at timestamptz, expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now(),
  unique (organisation_id, email));
create index on public.invitations (email);
create index on public.invitations (role_id);
create index on public.invitations (invited_by);
alter table public.invitations enable row level security;
revoke all on public.invitations from anon, authenticated;
grant select on public.invitations to authenticated;
create policy read on public.invitations for select to authenticated using (app.has_permission(organisation_id,'members.view'));
create trigger audit after insert or update or delete on public.invitations for each row execute function app.audit();

create function app.my_email() returns text language sql stable security definer set search_path='' as $$
  select lower(email) from auth.users where id=auth.uid() and email_confirmed_at is not null $$;

create function app.invite_member(org uuid, invite_email text, role_key text, campuses uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare p public.plans; r public.roles; mail text := lower(trim(invite_email));
begin
  if not app.has_permission(org,'members.manage') then raise exception 'forbidden'; end if;
  p := app.lock_plan(org);
  select * into r from public.roles where key=role_key and is_staff and key<>'owner';
  if not found then raise exception 'unknown_role'; end if;
  if exists (select 1 from public.memberships m join auth.users u on u.id=m.user_id where m.organisation_id=org and m.status='active' and lower(u.email)=mail)
    then raise exception 'already_member'; end if;
  if not r.org_wide and coalesce(cardinality(campuses),0)=0 then raise exception 'campus_required'; end if;
  if exists (select 1 from unnest(campuses) c where not exists (select 1 from public.campuses where id=c and organisation_id=org and deleted_at is null))
    then raise exception 'invalid_campus'; end if;
  if p.max_staff is not null and
    (select count(*) from public.memberships m join public.roles ro on ro.id=m.role_id where m.organisation_id=org and m.status='active' and ro.is_staff)
    + (select count(*) from public.invitations where organisation_id=org and accepted_at is null and expires_at>now() and email<>mail) >= p.max_staff
    then raise exception 'staff_limit_reached'; end if;
  insert into public.invitations (organisation_id,email,role_id,campus_ids,invited_by)
    values (org,mail,r.id,case when r.org_wide then '{}' else campuses end,auth.uid())
    on conflict (organisation_id,email) do update set role_id=excluded.role_id, campus_ids=excluded.campus_ids,
      invited_by=excluded.invited_by, accepted_at=null, expires_at=now()+interval '7 days';
end $$;

create function app.my_invitations() returns table (id uuid, organisation text, role text) language sql stable security definer set search_path='' as $$
  select i.id, o.name, r.key from public.invitations i
  join public.organisations o on o.id=i.organisation_id and o.deleted_at is null
  join public.roles r on r.id=i.role_id
  where i.email=app.my_email() and i.accepted_at is null and i.expires_at>now() $$;

create function app.accept_invitation(invitation uuid) returns void language plpgsql security definer set search_path='' as $$
declare i public.invitations; p public.plans; r public.roles; mid uuid;
begin
  select * into i from public.invitations where id=invitation and email=app.my_email() and accepted_at is null and expires_at>now() for update;
  if not found then raise exception 'invitation_invalid'; end if;
  p := app.lock_plan(i.organisation_id);
  select * into r from public.roles where id=i.role_id;
  if not exists (select 1 from public.memberships m join public.role_permissions rp on rp.role_id=m.role_id join public.permissions pe on pe.id=rp.permission_id
      where m.organisation_id=i.organisation_id and m.user_id=i.invited_by and m.status='active' and pe.key='members.manage')
    then raise exception 'invitation_invalid'; end if;
  if p.max_staff is not null and (select count(*) from public.memberships m join public.roles ro on ro.id=m.role_id
      where m.organisation_id=i.organisation_id and m.status='active' and ro.is_staff) >= p.max_staff
    then raise exception 'staff_limit_reached'; end if;
  insert into public.memberships (organisation_id,user_id,role_id) values (i.organisation_id,auth.uid(),r.id)
    on conflict (organisation_id,user_id) do update set role_id=excluded.role_id, status='active' where memberships.status='disabled'
    returning id into mid;
  if mid is null then raise exception 'already_member'; end if;
  delete from public.membership_campuses where membership_id=mid;
  if not r.org_wide then
    insert into public.membership_campuses select i.organisation_id, mid, c.id from public.campuses c
      where c.organisation_id=i.organisation_id and c.id=any(i.campus_ids) and c.deleted_at is null;
    if not found then raise exception 'invalid_campus'; end if;
  end if;
  update public.invitations set accepted_at=now() where id=i.id;
end $$;

create function app.disable_member(org uuid, target uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  if not app.has_permission(org,'members.manage') then raise exception 'forbidden'; end if;
  update public.memberships m set status='disabled' from public.roles r
    where r.id=m.role_id and r.key<>'owner' and m.organisation_id=org and m.user_id=target;
  if not found then raise exception 'forbidden'; end if;
  delete from public.invitations i using auth.users u where u.id=target and i.organisation_id=org and i.email=lower(u.email);
end $$;

create function app.edit_campus(org uuid, campus uuid, new_name text, archive boolean) returns void language plpgsql security definer set search_path='' as $$
begin
  if not app.has_permission(org,'campuses.manage') then raise exception 'forbidden'; end if;
  perform app.lock_plan(org);
  if archive and (select count(*) from public.campuses where organisation_id=org and deleted_at is null) <= 1
    then raise exception 'last_branch'; end if;
  update public.campuses set name=case when archive then name else new_name end, deleted_at=case when archive then now() end
    where id=campus and organisation_id=org and deleted_at is null;
  if not found then raise exception 'invalid_campus'; end if;
end $$;

create function public.invite_member(org uuid, invite_email text, role_key text, campuses uuid[]) returns void language sql set search_path='' as $$ select app.invite_member(org,invite_email,role_key,campuses) $$;
create function public.my_invitations() returns table (id uuid, organisation text, role text) language sql stable set search_path='' as $$ select * from app.my_invitations() $$;
create function public.accept_invitation(invitation uuid) returns void language sql set search_path='' as $$ select app.accept_invitation(invitation) $$;
create function public.disable_member(org uuid, target uuid) returns void language sql set search_path='' as $$ select app.disable_member(org,target) $$;
create function public.edit_campus(org uuid, campus uuid, new_name text, archive boolean) returns void language sql set search_path='' as $$ select app.edit_campus(org,campus,new_name,archive) $$;

revoke execute on function app.my_email, app.invite_member, app.my_invitations, app.accept_invitation, app.disable_member, app.edit_campus from public, anon;
grant execute on function app.invite_member, app.my_invitations, app.accept_invitation, app.disable_member, app.edit_campus to authenticated;
revoke execute on function public.invite_member, public.my_invitations, public.accept_invitation, public.disable_member, public.edit_campus from public, anon;
grant execute on function public.invite_member, public.my_invitations, public.accept_invitation, public.disable_member, public.edit_campus to authenticated;
