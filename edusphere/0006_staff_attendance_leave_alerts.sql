create table public.staff_attendance (organisation_id uuid not null, membership_id uuid not null, day date not null,
  status text not null check (status in ('present','absent','late','leave')), marked_by uuid not null references public.profiles(id),
  primary key (membership_id,day), foreign key (organisation_id,membership_id) references public.memberships(organisation_id,id));
create table public.staff_leaves (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, membership_id uuid not null,
  from_day date not null, to_day date not null check (to_day >= from_day and to_day - from_day < 366), reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected')), decided_by uuid references public.profiles(id), created_at timestamptz not null default now(),
  foreign key (organisation_id,membership_id) references public.memberships(organisation_id,id));
create index on public.staff_attendance (organisation_id,membership_id);
create index on public.staff_attendance (marked_by);
create index on public.staff_leaves (organisation_id,membership_id);
create index on public.staff_leaves (decided_by);
do $$ declare t text; begin
  foreach t in array array['staff_attendance','staff_leaves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;

create function app.manages(org uuid, target uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.memberships me join public.roles mr on mr.id=me.role_id
    join public.memberships t on t.id=target and t.organisation_id=me.organisation_id join public.roles tr on tr.id=t.role_id and tr.is_staff
    where me.organisation_id=org and me.user_id=auth.uid() and me.status='active' and app.is_member(org)
      and (mr.key in ('owner','director') or (mr.key in ('branch_manager','administrator') and not tr.org_wide and t.id<>me.id
        and exists (select 1 from public.membership_campuses a join public.membership_campuses b on a.campus_id=b.campus_id
          join public.campuses c on c.id=a.campus_id and c.deleted_at is null where a.membership_id=me.id and b.membership_id=t.id)))) $$;
create function app.my_membership(org uuid) returns uuid language sql stable security definer set search_path='' as $$
  select m.id from public.memberships m join public.roles r on r.id=m.role_id and r.is_staff
  where m.organisation_id=org and m.user_id=auth.uid() and m.status='active' and app.is_member(org) $$;

create function app.staff_roster(org uuid, on_day date) returns table (membership_id uuid, full_name text, role text, status text) language sql stable security definer set search_path='' as $$
  select m.id, coalesce(p.full_name,u.email::text), r.key, a.status from public.memberships m
  join public.roles r on r.id=m.role_id join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
  left join public.staff_attendance a on a.membership_id=m.id and a.day=on_day
  where m.organisation_id=org and m.status='active' and app.manages(org,m.id) order by 2 $$;
create function app.mark_staff(org uuid, member uuid, on_day date, new_status text) returns void language plpgsql security definer set search_path='' as $$
begin
  if not app.manages(org,member) then raise exception 'forbidden'; end if;
  if on_day is null or on_day > current_date + 1 then raise exception 'invalid_date'; end if;
  perform app.lock_plan(org);
  insert into public.staff_attendance values (org,member,on_day,new_status,auth.uid())
    on conflict (membership_id,day) do update set status=excluded.status, marked_by=excluded.marked_by;
end $$;
create function app.request_leave(org uuid, first_day date, last_day date, why text) returns void language plpgsql security definer set search_path='' as $$
declare me uuid := app.my_membership(org);
begin
  if me is null then raise exception 'forbidden'; end if;
  perform app.lock_plan(org);
  if exists (select 1 from public.staff_leaves where membership_id=me and status<>'rejected' and from_day<=last_day and to_day>=first_day)
    then raise exception 'leave_overlap'; end if;
  insert into public.staff_leaves (organisation_id,membership_id,from_day,to_day,reason) values (org,me,first_day,last_day,trim(why));
end $$;
create function app.leave_list(org uuid) returns table (id uuid, full_name text, from_day date, to_day date, reason text, status text, can_decide boolean) language sql stable security definer set search_path='' as $$
  select l.id, coalesce(p.full_name,u.email::text), l.from_day, l.to_day, l.reason, l.status,
    l.status='pending' and l.membership_id is distinct from app.my_membership(org) and app.manages(org,l.membership_id)
  from public.staff_leaves l join public.memberships m on m.id=l.membership_id
  join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
  where l.organisation_id=org and (l.membership_id=app.my_membership(org) or app.manages(org,l.membership_id))
  order by l.created_at desc limit 100 $$;
create function app.decide_leave(leave uuid, approve boolean) returns void language plpgsql security definer set search_path='' as $$
declare l public.staff_leaves;
begin
  select * into l from public.staff_leaves where id=leave for update;
  if not found or l.status<>'pending' or not app.manages(l.organisation_id,l.membership_id) or l.membership_id is not distinct from app.my_membership(l.organisation_id)
    then raise exception 'forbidden'; end if;
  perform app.lock_plan(l.organisation_id);
  update public.staff_leaves set status=case when approve then 'approved' else 'rejected' end, decided_by=auth.uid() where id=leave;
end $$;
create function app.absentees(org uuid, on_day date) returns table (student text, batch text, guardian text, phone text, absences bigint) language sql stable security definer set search_path='' as $$
  select s.full_name, b.name, g.full_name, g.phone,
    (select count(*) from public.attendance_records r2 join public.attendance_sessions a2 on a2.id=r2.session_id
      where r2.student_id=s.id and r2.status='absent' and a2.session_date between on_day-29 and on_day)
  from public.attendance_sessions a join public.attendance_records r on r.session_id=a.id and r.status='absent'
  join public.students s on s.id=r.student_id join public.batches b on b.id=a.batch_id
  left join lateral (select gg.full_name, gg.phone from public.student_guardians sg join public.guardians gg on gg.id=sg.guardian_id where sg.student_id=s.id limit 1) g on true
  where a.organisation_id=org and a.session_date=on_day and app.has_permission(org,'students.view') and app.can_access_campus(org,b.campus_id)
  order by 1 $$;

create function public.staff_roster(org uuid, on_day date) returns table (membership_id uuid, full_name text, role text, status text) language sql stable set search_path='' as $$ select * from app.staff_roster(org,on_day) $$;
create function public.mark_staff(org uuid, member uuid, on_day date, new_status text) returns void language sql set search_path='' as $$ select app.mark_staff(org,member,on_day,new_status) $$;
create function public.request_leave(org uuid, first_day date, last_day date, why text) returns void language sql set search_path='' as $$ select app.request_leave(org,first_day,last_day,why) $$;
create function public.leave_list(org uuid) returns table (id uuid, full_name text, from_day date, to_day date, reason text, status text, can_decide boolean) language sql stable set search_path='' as $$ select * from app.leave_list(org) $$;
create function public.decide_leave(leave uuid, approve boolean) returns void language sql set search_path='' as $$ select app.decide_leave(leave,approve) $$;
create function public.absentees(org uuid, on_day date) returns table (student text, batch text, guardian text, phone text, absences bigint) language sql stable set search_path='' as $$ select * from app.absentees(org,on_day) $$;

revoke execute on function app.manages, app.my_membership, app.staff_roster, app.mark_staff, app.request_leave, app.leave_list, app.decide_leave, app.absentees from public, anon;
grant execute on function app.staff_roster, app.mark_staff, app.request_leave, app.leave_list, app.decide_leave, app.absentees to authenticated;
revoke execute on function public.staff_roster, public.mark_staff, public.request_leave, public.leave_list, public.decide_leave, public.absentees from public, anon;
grant execute on function public.staff_roster, public.mark_staff, public.request_leave, public.leave_list, public.decide_leave, public.absentees to authenticated;
