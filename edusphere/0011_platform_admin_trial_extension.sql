create function app.is_platform_admin() returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.platform_admins p join auth.users u on u.id=p.user_id where p.user_id=auth.uid() and u.email_confirmed_at is not null) $$;
create function app.admin_institutes() returns table (id uuid, name text, owner_email text, plan text, status text, trial_ends_at timestamptz, students bigint, branches bigint, staff bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not app.is_platform_admin() then raise exception 'forbidden'; end if;
  return query select o.id, o.name, u.email::text, p.name, s.status, s.trial_ends_at, app.billable(o.id),
    (select count(*) from public.campuses c where c.organisation_id=o.id and c.deleted_at is null),
    (select count(*) from public.memberships m join public.roles r on r.id=m.role_id and r.is_staff where m.organisation_id=o.id and m.status='active')
  from public.organisations o join public.subscriptions s on s.organisation_id=o.id join public.plans p on p.id=s.plan_id
    join auth.users u on u.id=o.created_by where o.deleted_at is null order by o.created_at desc;
end $$;
create function app.admin_extend_trial(org uuid, new_end date, reason text) returns void language plpgsql security definer set search_path='' as $$
declare s public.subscriptions;
begin
  if not app.is_platform_admin() then raise exception 'forbidden'; end if;
  select * into s from public.subscriptions where organisation_id=org for update;
  if not found or s.status<>'trialing' then raise exception 'not_on_trial'; end if;
  if new_end is null or new_end<=current_date or new_end>current_date+366 or new_end<=s.trial_ends_at::date then raise exception 'invalid_date'; end if;
  if coalesce(length(trim(reason)),0)<3 then raise exception 'reason_required'; end if;
  update public.subscriptions set trial_ends_at=new_end+interval '1 day' - interval '1 second' where organisation_id=org;
  insert into public.audit_logs (organisation_id,actor_id,action,table_name,row_data)
    values (org,auth.uid(),'TRIAL_EXTENDED','subscriptions',jsonb_build_object('from',s.trial_ends_at,'to',new_end,'reason',trim(reason)));
end $$;
create function public.is_platform_admin() returns boolean language sql stable set search_path='' as $$ select app.is_platform_admin() $$;
create function public.admin_institutes() returns table (id uuid, name text, owner_email text, plan text, status text, trial_ends_at timestamptz, students bigint, branches bigint, staff bigint) language sql stable set search_path='' as $$ select * from app.admin_institutes() $$;
create function public.admin_extend_trial(org uuid, new_end date, reason text) returns void language sql set search_path='' as $$ select app.admin_extend_trial(org,new_end,reason) $$;
revoke execute on function app.is_platform_admin, app.admin_institutes, app.admin_extend_trial, public.is_platform_admin, public.admin_institutes, public.admin_extend_trial from public, anon;
grant execute on function app.is_platform_admin, app.admin_institutes, app.admin_extend_trial, public.is_platform_admin, public.admin_institutes, public.admin_extend_trial to authenticated;
insert into public.platform_admins (user_id) select id from auth.users where email='REPLACE_WITH_ADMIN_EMAIL' and email_confirmed_at is not null;
