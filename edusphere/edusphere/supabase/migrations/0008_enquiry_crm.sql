create table public.enquiries (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id), campus_id uuid not null, course_id uuid,
  full_name text not null check (length(trim(full_name)) between 2 and 120), phone text not null check (length(trim(phone)) between 7 and 20),
  source text not null check (source in ('walk-in','phone','website','referral','social','other')),
  status text not null default 'new' check (status in ('new','contacted','demo','converted','lost')),
  next_follow_up date, demo_at timestamptz, student_id uuid, converted_at timestamptz,
  created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(), unique (organisation_id,id),
  foreign key (organisation_id,campus_id) references public.campuses(organisation_id,id),
  foreign key (organisation_id,course_id) references public.courses(organisation_id,id),
  foreign key (organisation_id,student_id) references public.students(organisation_id,id));
create table public.followups (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, enquiry_id uuid not null,
  note text not null check (length(trim(note)) between 2 and 1000), created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
  foreign key (organisation_id,enquiry_id) references public.enquiries(organisation_id,id));
create index on public.enquiries (organisation_id,campus_id,status);
create index on public.enquiries (organisation_id,course_id);
create index on public.enquiries (organisation_id,student_id);
create index on public.enquiries (created_by);
create index on public.followups (organisation_id,enquiry_id);
create index on public.followups (created_by);

insert into public.permissions (key) values ('crm.manage');
insert into public.role_permissions select r.id,p.id from public.roles r join public.permissions p on p.key='crm.manage' and r.key in ('owner','director','branch_manager','administrator','counsellor');

do $$ declare t text; begin
  foreach t in array array['enquiries','followups'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;
create policy read on public.enquiries for select to authenticated using (app.has_permission(organisation_id,'crm.manage') and app.can_access_campus(organisation_id,campus_id));
create policy read on public.followups for select to authenticated using (exists (select 1 from public.enquiries e where e.id=enquiry_id));

create function app.add_enquiry(org uuid, campus uuid, course uuid, lead_name text, lead_phone text, lead_source text, follow_on date) returns void language plpgsql security definer set search_path='' as $$
begin
  if campus is null then raise exception 'forbidden'; end if;
  perform app.require(org,'crm.manage',campus); perform app.lock_plan(org);
  if exists (select 1 from public.enquiries where organisation_id=org and campus_id=campus and phone=trim(lead_phone) and lower(full_name)=lower(trim(lead_name)) and status not in ('converted','lost'))
    then raise exception 'duplicate_enquiry'; end if;
  insert into public.enquiries (organisation_id,campus_id,course_id,full_name,phone,source,next_follow_up,created_by)
    values (org,campus,course,trim(lead_name),trim(lead_phone),lead_source,follow_on,auth.uid());
end $$;
create function app.open_enquiry(enquiry uuid) returns public.enquiries language plpgsql security definer set search_path='' as $$
declare e public.enquiries;
begin
  select * into e from public.enquiries where id=enquiry;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(e.organisation_id,'crm.manage',e.campus_id); perform app.lock_plan(e.organisation_id);
  select * into e from public.enquiries where id=enquiry for update;
  if e.status='converted' then raise exception 'already_converted'; end if;
  return e;
end $$;
create function app.log_followup(enquiry uuid, remark text, new_status text, follow_on date, demo timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare e public.enquiries;
begin
  e := app.open_enquiry(enquiry);
  if new_status not in ('new','contacted','demo','lost') then raise exception 'invalid_status'; end if;
  if new_status='demo' and coalesce(demo,e.demo_at) is null then raise exception 'demo_time_required'; end if;
  insert into public.followups (organisation_id,enquiry_id,note,created_by) values (e.organisation_id,e.id,trim(remark),auth.uid());
  update public.enquiries set status=new_status, next_follow_up=case when new_status='lost' then null else follow_on end, demo_at=coalesce(demo,demo_at) where id=e.id;
end $$;
create function app.convert_enquiry(enquiry uuid, dob date, parent_name text, parent_phone text, consent boolean, batch uuid) returns text language plpgsql security definer set search_path='' as $$
declare e public.enquiries; num text;
begin
  e := app.open_enquiry(enquiry);
  num := app.admit_student(e.organisation_id,e.campus_id,e.full_name,e.phone,dob,parent_name,parent_phone,consent,batch);
  update public.enquiries set status='converted', next_follow_up=null, converted_at=now(),
    student_id=(select id from public.students where organisation_id=e.organisation_id and admission_no=num) where id=e.id;
  return num;
end $$;
create function public.add_enquiry(org uuid, campus uuid, course uuid, lead_name text, lead_phone text, lead_source text, follow_on date) returns void language sql set search_path='' as $$ select app.add_enquiry(org,campus,course,lead_name,lead_phone,lead_source,follow_on) $$;
create function public.log_followup(enquiry uuid, remark text, new_status text, follow_on date, demo timestamptz) returns void language sql set search_path='' as $$ select app.log_followup(enquiry,remark,new_status,follow_on,demo) $$;
create function public.convert_enquiry(enquiry uuid, dob date, parent_name text, parent_phone text, consent boolean, batch uuid) returns text language sql set search_path='' as $$ select app.convert_enquiry(enquiry,dob,parent_name,parent_phone,consent,batch) $$;
revoke execute on function app.add_enquiry, app.open_enquiry, app.log_followup, app.convert_enquiry from public, anon;
grant execute on function app.add_enquiry, app.log_followup, app.convert_enquiry to authenticated;
revoke execute on function public.add_enquiry, public.log_followup, public.convert_enquiry from public, anon;
grant execute on function public.add_enquiry, public.log_followup, public.convert_enquiry to authenticated;
