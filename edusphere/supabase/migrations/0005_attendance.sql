create table public.batch_teachers (organisation_id uuid not null, batch_id uuid not null, membership_id uuid not null, primary key (batch_id,membership_id),
  foreign key (organisation_id,batch_id) references public.batches(organisation_id,id),
  foreign key (organisation_id,membership_id) references public.memberships(organisation_id,id));
create table public.attendance_sessions (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id),
  batch_id uuid not null, session_date date not null, marked_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
  unique (batch_id,session_date), unique (organisation_id,id), foreign key (organisation_id,batch_id) references public.batches(organisation_id,id));
create table public.attendance_records (organisation_id uuid not null, session_id uuid not null, student_id uuid not null,
  status text not null check (status in ('present','absent','late','leave')), primary key (session_id,student_id),
  foreign key (organisation_id,session_id) references public.attendance_sessions(organisation_id,id),
  foreign key (organisation_id,student_id) references public.students(organisation_id,id));
create index on public.batch_teachers (organisation_id,batch_id);
create index on public.batch_teachers (organisation_id,membership_id);
create index on public.attendance_sessions (organisation_id,batch_id);
create index on public.attendance_sessions (marked_by);
create index on public.attendance_records (organisation_id,session_id);
create index on public.attendance_records (organisation_id,student_id);

do $$ declare t text; begin
  foreach t in array array['batch_teachers','attendance_sessions','attendance_records'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;
create policy read on public.batch_teachers for select to authenticated using (exists (select 1 from public.batches b where b.id=batch_id));
create policy read on public.attendance_sessions for select to authenticated using (exists (select 1 from public.batches b where b.id=batch_id));
create policy read on public.attendance_records for select to authenticated using (exists (select 1 from public.attendance_sessions s where s.id=session_id));

create function app.can_mark(batch uuid) returns boolean language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.batches b
    join public.campuses c on c.id=b.campus_id and c.deleted_at is null
    join public.memberships m on m.organisation_id=b.organisation_id and m.user_id=auth.uid() and m.status='active'
    join public.roles r on r.id=m.role_id
    where b.id=batch and b.deleted_at is null and app.can_access_campus(b.organisation_id,b.campus_id)
      and (r.key in ('owner','director','branch_manager','administrator')
        or (r.key='teacher' and exists (select 1 from public.batch_teachers t where t.batch_id=b.id and t.membership_id=m.id)))) $$;

create function app.my_batches() returns table (id uuid, organisation_id uuid, name text, course text, branch text) language sql stable security definer set search_path='' as $$
  select b.id,b.organisation_id,b.name,co.name,c.name from public.batches b
  join public.courses co on co.id=b.course_id join public.campuses c on c.id=b.campus_id
  where app.can_mark(b.id) order by c.name,co.name,b.name $$;

create function app.roster(batch uuid, day date) returns table (student_id uuid, admission_no text, full_name text, status text) language plpgsql stable security definer set search_path='' as $$
begin
  if not app.can_mark(batch) then raise exception 'forbidden'; end if;
  return query select s.id,s.admission_no,s.full_name,r.status from public.batch_enrolments e
    join public.students s on s.id=e.student_id
    left join public.attendance_sessions a on a.batch_id=e.batch_id and a.session_date=day
    left join public.attendance_records r on r.session_id=a.id and r.student_id=s.id
    where e.batch_id=batch and (s.status='active' or r.status is not null) order by s.full_name;
end $$;

create function app.mark_attendance(batch uuid, day date, marks jsonb) returns void language plpgsql security definer set search_path='' as $$
declare org uuid; sid uuid;
begin
  if not app.can_mark(batch) then raise exception 'forbidden'; end if;
  if day is null or day > current_date + 1 then raise exception 'invalid_date'; end if;
  select organisation_id into org from public.batches where id=batch;
  perform app.lock_plan(org);
  if exists (select 1 from jsonb_object_keys(marks) k where not exists (select 1 from public.batch_enrolments e where e.batch_id=batch and e.student_id=k::uuid))
    then raise exception 'not_enrolled'; end if;
  insert into public.attendance_sessions (organisation_id,batch_id,session_date,marked_by) values (org,batch,day,auth.uid())
    on conflict (batch_id,session_date) do update set marked_by=excluded.marked_by returning id into sid;
  insert into public.attendance_records select org,sid,key::uuid,value from jsonb_each_text(marks)
    on conflict (session_id,student_id) do update set status=excluded.status;
end $$;

create function app.attendance_report(batch uuid, from_day date, to_day date) returns table (full_name text, attended bigint, absent bigint, on_leave bigint) language plpgsql stable security definer set search_path='' as $$
begin
  if not app.can_mark(batch) then raise exception 'forbidden'; end if;
  return query select s.full_name, count(*) filter (where r.status in ('present','late')), count(*) filter (where r.status='absent'), count(*) filter (where r.status='leave')
    from public.attendance_sessions a join public.attendance_records r on r.session_id=a.id join public.students s on s.id=r.student_id
    where a.batch_id=batch and a.session_date between from_day and to_day group by s.id,s.full_name order by s.full_name;
end $$;

create function app.batch_teacher_options(batch uuid) returns table (membership_id uuid, full_name text, assigned boolean) language plpgsql stable security definer set search_path='' as $$
declare b public.batches;
begin
  select * into b from public.batches where id=batch;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(b.organisation_id,'academics.manage',b.campus_id);
  return query select m.id, coalesce(p.full_name,u.email::text), exists (select 1 from public.batch_teachers t where t.batch_id=batch and t.membership_id=m.id)
    from public.memberships m join public.roles r on r.id=m.role_id and r.key='teacher'
    join public.membership_campuses mc on mc.membership_id=m.id and mc.campus_id=b.campus_id
    join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
    where m.organisation_id=b.organisation_id and m.status='active' order by 2;
end $$;

create function app.assign_teacher(batch uuid, teacher uuid, assigned boolean) returns void language plpgsql security definer set search_path='' as $$
declare b public.batches;
begin
  select * into b from public.batches where id=batch;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(b.organisation_id,'academics.manage',b.campus_id);
  perform app.lock_plan(b.organisation_id);
  if not assigned then delete from public.batch_teachers where batch_id=batch and membership_id=teacher; return; end if;
  if not exists (select 1 from app.batch_teacher_options(batch) o where o.membership_id=teacher) then raise exception 'forbidden'; end if;
  insert into public.batch_teachers values (b.organisation_id,batch,teacher) on conflict do nothing;
end $$;

create function public.my_batches() returns table (id uuid, organisation_id uuid, name text, course text, branch text) language sql stable set search_path='' as $$ select * from app.my_batches() $$;
create function public.roster(batch uuid, day date) returns table (student_id uuid, admission_no text, full_name text, status text) language sql stable set search_path='' as $$ select * from app.roster(batch,day) $$;
create function public.mark_attendance(batch uuid, day date, marks jsonb) returns void language sql set search_path='' as $$ select app.mark_attendance(batch,day,marks) $$;
create function public.attendance_report(batch uuid, from_day date, to_day date) returns table (full_name text, attended bigint, absent bigint, on_leave bigint) language sql stable set search_path='' as $$ select * from app.attendance_report(batch,from_day,to_day) $$;
create function public.batch_teacher_options(batch uuid) returns table (membership_id uuid, full_name text, assigned boolean) language sql stable set search_path='' as $$ select * from app.batch_teacher_options(batch) $$;
create function public.assign_teacher(batch uuid, teacher uuid, assigned boolean) returns void language sql set search_path='' as $$ select app.assign_teacher(batch,teacher,assigned) $$;

revoke execute on function app.can_mark, app.my_batches, app.roster, app.mark_attendance, app.attendance_report, app.batch_teacher_options, app.assign_teacher from public, anon;
grant execute on function app.my_batches, app.roster, app.mark_attendance, app.attendance_report, app.batch_teacher_options, app.assign_teacher to authenticated;
revoke execute on function public.my_batches, public.roster, public.mark_attendance, public.attendance_report, public.batch_teacher_options, public.assign_teacher from public, anon;
grant execute on function public.my_batches, public.roster, public.mark_attendance, public.attendance_report, public.batch_teacher_options, public.assign_teacher to authenticated;
