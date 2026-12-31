create table public.courses (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id),
  name text not null check (length(trim(name)) between 2 and 120), created_at timestamptz not null default now(), deleted_at timestamptz,
  unique (organisation_id,id), unique (organisation_id,name));
create table public.batches (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id),
  campus_id uuid not null, course_id uuid not null, name text not null check (length(trim(name)) between 2 and 120),
  created_at timestamptz not null default now(), deleted_at timestamptz, unique (organisation_id,id), unique (campus_id,course_id,name),
  foreign key (organisation_id,campus_id) references public.campuses(organisation_id,id),
  foreign key (organisation_id,course_id) references public.courses(organisation_id,id));
create table public.students (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id),
  campus_id uuid not null, admission_no text not null, full_name text not null check (length(trim(full_name)) between 2 and 120),
  phone text, date_of_birth date check (date_of_birth <= current_date), status text not null default 'active' check (status in ('active','inactive')),
  consent_recorded_at timestamptz, created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
  unique (organisation_id,id), unique (organisation_id,admission_no),
  foreign key (organisation_id,campus_id) references public.campuses(organisation_id,id));
create table public.guardians (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id),
  full_name text not null, phone text not null, created_at timestamptz not null default now(), unique (organisation_id,id));
create table public.student_guardians (organisation_id uuid not null, student_id uuid not null, guardian_id uuid not null, primary key (student_id,guardian_id),
  foreign key (organisation_id,student_id) references public.students(organisation_id,id),
  foreign key (organisation_id,guardian_id) references public.guardians(organisation_id,id));
create table public.batch_enrolments (organisation_id uuid not null, student_id uuid not null, batch_id uuid not null, created_at timestamptz not null default now(),
  primary key (student_id,batch_id),
  foreign key (organisation_id,student_id) references public.students(organisation_id,id),
  foreign key (organisation_id,batch_id) references public.batches(organisation_id,id));
create index on public.batches (organisation_id,campus_id);
create index on public.batches (organisation_id,course_id);
create index on public.students (organisation_id,campus_id,full_name);
create index on public.students (created_by);
create index on public.student_guardians (organisation_id,guardian_id);
create index on public.student_guardians (organisation_id,student_id);
create index on public.batch_enrolments (organisation_id,batch_id);
create index on public.batch_enrolments (organisation_id,student_id);

insert into public.permissions (key) values ('students.view'),('students.manage'),('academics.manage');
insert into public.role_permissions select r.id,p.id from public.roles r join public.permissions p on
  (p.key='students.view' and r.key in ('owner','director','branch_manager','administrator','counsellor','accountant')) or
  (p.key='students.manage' and r.key in ('owner','director','branch_manager','administrator','counsellor')) or
  (p.key='academics.manage' and r.key in ('owner','director','branch_manager','administrator'));

do $$ declare t text; begin
  foreach t in array array['courses','batches','students','guardians','student_guardians','batch_enrolments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;
create policy read on public.courses for select to authenticated using (app.has_permission(organisation_id,'students.view'));
create policy read on public.batches for select to authenticated using (app.has_permission(organisation_id,'students.view') and app.can_access_campus(organisation_id,campus_id));
create policy read on public.students for select to authenticated using (app.has_permission(organisation_id,'students.view') and app.can_access_campus(organisation_id,campus_id));
create policy read on public.student_guardians for select to authenticated using (exists (select 1 from public.students s where s.id=student_id));
create policy read on public.guardians for select to authenticated using (exists (select 1 from public.student_guardians g where g.guardian_id=id));
create policy read on public.batch_enrolments for select to authenticated using (exists (select 1 from public.students s where s.id=student_id));

create function app.require(org uuid, perm text, campus uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  if not app.has_permission(org,perm) or (campus is not null and not (app.can_access_campus(org,campus)
     and exists (select 1 from public.campuses where id=campus and organisation_id=org and deleted_at is null)))
  then raise exception 'forbidden'; end if;
end $$;
create function app.check_students(org uuid) returns void language plpgsql security definer set search_path='' as $$
declare p public.plans;
begin
  p := app.lock_plan(org);
  if p.max_students is not null and (select count(*) from public.students where organisation_id=org and status='active') >= p.max_students
    then raise exception 'student_limit_reached'; end if;
end $$;
create function app.add_course(org uuid, course_name text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform app.require(org,'academics.manage',null); perform app.lock_plan(org);
  insert into public.courses (organisation_id,name) values (org,trim(course_name));
end $$;
create function app.add_batch(org uuid, campus uuid, course uuid, batch_name text) returns void language plpgsql security definer set search_path='' as $$
begin
  if campus is null then raise exception 'forbidden'; end if;
  perform app.require(org,'academics.manage',campus); perform app.lock_plan(org);
  insert into public.batches (organisation_id,campus_id,course_id,name) values (org,campus,course,trim(batch_name));
end $$;
create function app.enrol_student(student uuid, batch uuid) returns void language plpgsql security definer set search_path='' as $$
declare s public.students;
begin
  select * into s from public.students where id=student;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(s.organisation_id,'students.manage',s.campus_id); perform app.lock_plan(s.organisation_id);
  if s.status<>'active' or not exists (select 1 from public.batches where id=batch and organisation_id=s.organisation_id and campus_id=s.campus_id and deleted_at is null)
    then raise exception 'invalid_batch'; end if;
  insert into public.batch_enrolments (organisation_id,student_id,batch_id) values (s.organisation_id,s.id,batch) on conflict do nothing;
end $$;
create function app.admit_student(org uuid, campus uuid, student_name text, student_phone text, dob date, parent_name text, parent_phone text, consent boolean, batch uuid)
returns text language plpgsql security definer set search_path='' as $$
declare sid uuid; gid uuid; num text;
begin
  if campus is null then raise exception 'forbidden'; end if;
  perform app.require(org,'students.manage',campus);
  perform app.check_students(org);
  if (dob is null or dob > current_date - interval '18 years') and (not coalesce(consent,false) or coalesce(trim(parent_name),'')='' or coalesce(trim(parent_phone),'')='')
    then raise exception 'consent_required'; end if;
  select 'A'||lpad((count(*)+1)::text,5,'0') into num from public.students where organisation_id=org;
  insert into public.students (organisation_id,campus_id,admission_no,full_name,phone,date_of_birth,consent_recorded_at,created_by)
    values (org,campus,num,trim(student_name),nullif(trim(student_phone),''),dob,case when consent then now() end,auth.uid()) returning id into sid;
  if coalesce(trim(parent_name),'')<>'' and coalesce(trim(parent_phone),'')<>'' then
    insert into public.guardians (organisation_id,full_name,phone) values (org,trim(parent_name),trim(parent_phone)) returning id into gid;
    insert into public.student_guardians values (org,sid,gid);
  end if;
  if batch is not null then perform app.enrol_student(sid,batch); end if;
  return num;
end $$;
create function app.set_student_status(student uuid, new_status text) returns void language plpgsql security definer set search_path='' as $$
declare s public.students;
begin
  select * into s from public.students where id=student;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(s.organisation_id,'students.manage',s.campus_id);
  if new_status='active' and s.status<>'active' then perform app.check_students(s.organisation_id); else perform app.lock_plan(s.organisation_id); end if;
  update public.students set status=new_status where id=student;
end $$;
create function app.guard_campus() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null and exists (select 1 from public.students where campus_id=new.id and status='active')
    then raise exception 'branch_has_students'; end if;
  return new;
end $$;
create trigger guard before update on public.campuses for each row execute function app.guard_campus();

create function public.add_course(org uuid, course_name text) returns void language sql set search_path='' as $$ select app.add_course(org,course_name) $$;
create function public.add_batch(org uuid, campus uuid, course uuid, batch_name text) returns void language sql set search_path='' as $$ select app.add_batch(org,campus,course,batch_name) $$;
create function public.enrol_student(student uuid, batch uuid) returns void language sql set search_path='' as $$ select app.enrol_student(student,batch) $$;
create function public.admit_student(org uuid, campus uuid, student_name text, student_phone text, dob date, parent_name text, parent_phone text, consent boolean, batch uuid) returns text language sql set search_path='' as $$ select app.admit_student(org,campus,student_name,student_phone,dob,parent_name,parent_phone,consent,batch) $$;
create function public.set_student_status(student uuid, new_status text) returns void language sql set search_path='' as $$ select app.set_student_status(student,new_status) $$;
revoke execute on function app.require, app.check_students, app.guard_campus, app.add_course, app.add_batch, app.enrol_student, app.admit_student, app.set_student_status from public, anon;
grant execute on function app.add_course, app.add_batch, app.enrol_student, app.admit_student, app.set_student_status to authenticated;
revoke execute on function public.add_course, public.add_batch, public.enrol_student, public.admit_student, public.set_student_status from public, anon;
grant execute on function public.add_course, public.add_batch, public.enrol_student, public.admit_student, public.set_student_status to authenticated;
