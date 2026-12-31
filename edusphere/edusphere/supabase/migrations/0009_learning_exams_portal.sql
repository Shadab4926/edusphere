create table public.portal_links (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, student_id uuid not null, email text not null check (email=lower(email) and email like '%_@_%'),
  kind text not null check (kind in ('student','parent')), created_at timestamptz not null default now(), unique (student_id,email),
  foreign key (organisation_id,student_id) references public.students(organisation_id,id));
create table public.assignments (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, batch_id uuid not null, kind text not null check (kind in ('homework','material')),
  title text not null check (length(trim(title)) between 2 and 200), details text, url text check (url ~ '^https://'), due_on date, max_marks numeric(6,2) check (max_marks>0),
  created_at timestamptz not null default now(), unique (organisation_id,id), foreign key (organisation_id,batch_id) references public.batches(organisation_id,id));
create table public.submissions (organisation_id uuid not null, assignment_id uuid not null, student_id uuid not null, answer text check (length(answer)<=10000), url text check (url ~ '^https://'),
  submitted_at timestamptz not null default now(), marks numeric(6,2), feedback text, primary key (assignment_id,student_id),
  foreign key (organisation_id,assignment_id) references public.assignments(organisation_id,id), foreign key (organisation_id,student_id) references public.students(organisation_id,id));
create table public.questions (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, course_id uuid not null, body text not null check (length(trim(body))>=3),
  options text[] not null check (cardinality(options)=4), correct int not null check (correct between 0 and 3), created_at timestamptz not null default now(), unique (organisation_id,id),
  foreign key (organisation_id,course_id) references public.courses(organisation_id,id));
create table public.exams (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, batch_id uuid not null, title text not null check (length(trim(title)) between 2 and 200),
  opens_at timestamptz not null, closes_at timestamptz not null check (closes_at>opens_at), minutes int not null check (minutes between 1 and 300),
  plus numeric(5,2) not null check (plus>0), minus numeric(5,2) not null check (minus>=0), created_at timestamptz not null default now(), unique (organisation_id,id),
  foreign key (organisation_id,batch_id) references public.batches(organisation_id,id));
create table public.exam_questions (organisation_id uuid not null, exam_id uuid not null, question_id uuid not null, primary key (exam_id,question_id),
  foreign key (organisation_id,exam_id) references public.exams(organisation_id,id), foreign key (organisation_id,question_id) references public.questions(organisation_id,id));
create table public.exam_attempts (organisation_id uuid not null, exam_id uuid not null, student_id uuid not null, started_at timestamptz not null default now(), submitted_at timestamptz, score numeric(8,2),
  primary key (exam_id,student_id), foreign key (organisation_id,exam_id) references public.exams(organisation_id,id), foreign key (organisation_id,student_id) references public.students(organisation_id,id));
create table public.exam_answers (organisation_id uuid not null, exam_id uuid not null, student_id uuid not null, question_id uuid not null, choice int not null check (choice between 0 and 3),
  primary key (exam_id,student_id,question_id), foreign key (exam_id,student_id) references public.exam_attempts(exam_id,student_id), foreign key (exam_id,question_id) references public.exam_questions(exam_id,question_id));
create index on public.portal_links (email);
create index on public.portal_links (organisation_id,student_id);
create index on public.assignments (organisation_id,batch_id);
create index on public.submissions (organisation_id,student_id);
create index on public.questions (organisation_id,course_id);
create index on public.exams (organisation_id,batch_id);
create index on public.exam_questions (organisation_id,question_id);
create index on public.exam_attempts (organisation_id,student_id);
do $$ declare t text; begin
  foreach t in array array['portal_links','assignments','submissions','questions','exams','exam_questions','exam_attempts','exam_answers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t); end loop;
  foreach t in array array['portal_links','assignments','submissions','exams','exam_attempts'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;

create function app.batch_org(batch uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
  if not app.can_mark(batch) then raise exception 'forbidden'; end if;
  select organisation_id into org from public.batches where id=batch; return org;
end $$;
create function app.student_org(student uuid) returns public.students language plpgsql security definer set search_path='' as $$
declare s public.students;
begin
  select * into s from public.students where id=student;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(s.organisation_id,'students.manage',s.campus_id); return s;
end $$;
create function public.grant_portal(student uuid, portal_email text, portal_kind text) returns void language plpgsql security definer set search_path='' as $$
declare s public.students;
begin
  s := app.student_org(student); perform app.lock_plan(s.organisation_id);
  insert into public.portal_links (organisation_id,student_id,email,kind) values (s.organisation_id,s.id,lower(trim(portal_email)),portal_kind)
    on conflict (student_id,email) do update set kind=excluded.kind;
end $$;
create function public.revoke_portal(link uuid) returns void language plpgsql security definer set search_path='' as $$
declare l public.portal_links;
begin
  select * into l from public.portal_links where id=link;
  if not found then raise exception 'forbidden'; end if;
  perform app.student_org(l.student_id); delete from public.portal_links where id=link;
end $$;
create function public.portal_access(student uuid) returns table (id uuid, email text, kind text) language plpgsql stable security definer set search_path='' as $$
begin
  perform app.student_org(student);
  return query select l.id,l.email,l.kind from public.portal_links l where l.student_id=student order by l.email;
end $$;

create function public.learning(batch uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare b public.batches;
begin
  perform app.batch_org(batch); select * into b from public.batches where id=batch;
  return jsonb_build_object('course',b.course_id,
   'assignments',(select coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object('submitted',(select count(*) from public.submissions s where s.assignment_id=a.id)) order by a.created_at desc),'[]') from public.assignments a where a.batch_id=batch),
   'questions',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'body',q.body) order by q.created_at desc),'[]') from public.questions q where q.course_id=b.course_id),
   'exams',(select coalesce(jsonb_agg(to_jsonb(e) order by e.opens_at desc),'[]') from public.exams e where e.batch_id=batch));
end $$;
create function public.add_assignment(batch uuid, item_kind text, item_title text, item_details text, item_url text, due date, marks numeric) returns void language plpgsql security definer set search_path='' as $$
declare org uuid := app.batch_org(batch);
begin
  perform app.lock_plan(org);
  insert into public.assignments (organisation_id,batch_id,kind,title,details,url,due_on,max_marks) values (org,batch,item_kind,trim(item_title),nullif(trim(item_details),''),nullif(trim(item_url),''),due,marks);
end $$;
create function public.submission_list(assignment uuid) returns table (student_id uuid, full_name text, answer text, url text, marks numeric, feedback text) language plpgsql stable security definer set search_path='' as $$
begin
  perform app.batch_org((select batch_id from public.assignments where id=assignment));
  return query select s.student_id,st.full_name,s.answer,s.url,s.marks,s.feedback from public.submissions s join public.students st on st.id=s.student_id where s.assignment_id=assignment order by st.full_name;
end $$;
create function public.grade_submission(assignment uuid, student uuid, score numeric, remark text) returns void language plpgsql security definer set search_path='' as $$
declare a public.assignments;
begin
  select * into a from public.assignments where id=assignment;
  perform app.lock_plan(app.batch_org(a.batch_id));
  if score<0 or score>a.max_marks then raise exception 'invalid_marks'; end if;
  update public.submissions set marks=score, feedback=nullif(trim(remark),'') where assignment_id=assignment and student_id=student;
end $$;
create function public.add_question(batch uuid, question text, choices text[], answer int) returns void language plpgsql security definer set search_path='' as $$
declare org uuid := app.batch_org(batch);
begin
  perform app.lock_plan(org);
  if exists (select 1 from unnest(choices) c where coalesce(trim(c),'')='') then raise exception 'empty_option'; end if;
  insert into public.questions (organisation_id,course_id,body,options,correct) select org,course_id,trim(question),choices,answer from public.batches where id=batch;
end $$;
create function public.add_exam(batch uuid, exam_title text, opens timestamptz, closes timestamptz, mins int, right_marks numeric, wrong_marks numeric, question_ids uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare org uuid := app.batch_org(batch); eid uuid;
begin
  perform app.lock_plan(org);
  if coalesce(cardinality(question_ids),0)=0 or exists (select 1 from unnest(question_ids) i where not exists
     (select 1 from public.questions q join public.batches b on b.course_id=q.course_id where q.id=i and b.id=batch)) then raise exception 'invalid_questions'; end if;
  insert into public.exams (organisation_id,batch_id,title,opens_at,closes_at,minutes,plus,minus) values (org,batch,trim(exam_title),opens,closes,mins,right_marks,wrong_marks) returning id into eid;
  insert into public.exam_questions select distinct org,eid,i from unnest(question_ids) i;
end $$;
create function public.exam_results(exam uuid) returns table (rank bigint, full_name text, score numeric) language plpgsql stable security definer set search_path='' as $$
begin
  perform app.batch_org((select batch_id from public.exams where id=exam));
  return query select rank() over (order by a.score desc),s.full_name,a.score from public.exam_attempts a join public.students s on s.id=a.student_id where a.exam_id=exam and a.submitted_at is not null order by 1,2;
end $$;

create function app.portal_kind(student uuid) returns text language sql stable security definer set search_path='' as $$
  select l.kind from public.portal_links l join public.students s on s.id=l.student_id and s.status='active' join public.organisations o on o.id=s.organisation_id and o.deleted_at is null
  where l.student_id=student and l.email=app.my_email() $$;
create function public.my_children() returns table (student_id uuid, full_name text, institute text, kind text) language sql stable security definer set search_path='' as $$
  select s.id,s.full_name,o.name,l.kind from public.portal_links l join public.students s on s.id=l.student_id and s.status='active' join public.organisations o on o.id=s.organisation_id and o.deleted_at is null
  where l.email=app.my_email() order by 2 $$;
create function public.portal(student uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if app.portal_kind(student) is null then raise exception 'forbidden'; end if;
  return jsonb_build_object(
   'attendance',(select jsonb_build_object('attended',count(*) filter (where status in ('present','late')),'absent',count(*) filter (where status='absent')) from public.attendance_records where student_id=student),
   'invoices',(select coalesce(jsonb_agg(jsonb_build_object('no',i.invoice_no,'description',i.description,'due',i.due_date,'total',i.total,'balance',i.total-coalesce((select sum(p.amount-coalesce((select sum(r.amount) from public.refunds r where r.payment_id=p.id),0)) from public.payments p where p.invoice_id=i.id),0)) order by i.due_date),'[]') from public.invoices i where i.student_id=student and i.status='open'),
   'assignments',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'title',a.title,'details',a.details,'url',a.url,'due',a.due_on,'max',a.max_marks,'answer',s.answer,'sent',s.submitted_at,'marks',s.marks,'feedback',s.feedback) order by a.created_at desc),'[]')
      from public.batch_enrolments e join public.assignments a on a.batch_id=e.batch_id left join public.submissions s on s.assignment_id=a.id and s.student_id=student where e.student_id=student),
   'exams',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'opens',x.opens_at,'closes',x.closes_at,'minutes',x.minutes,'done',t.submitted_at is not null,'score',t.score,
        'rank',case when now()>x.closes_at and t.submitted_at is not null then (select count(*)+1 from public.exam_attempts o where o.exam_id=x.id and o.score>t.score) end) order by x.opens_at desc),'[]')
      from public.batch_enrolments e join public.exams x on x.batch_id=e.batch_id left join public.exam_attempts t on t.exam_id=x.id and t.student_id=student where e.student_id=student));
end $$;
create function public.submit_work(student uuid, assignment uuid, reply text, link text) returns void language plpgsql security definer set search_path='' as $$
declare a public.assignments;
begin
  if app.portal_kind(student) is distinct from 'student' then raise exception 'forbidden'; end if;
  select x.* into a from public.assignments x join public.batch_enrolments e on e.batch_id=x.batch_id and e.student_id=student where x.id=assignment and x.kind='homework';
  if not found then raise exception 'forbidden'; end if;
  perform app.lock_plan(a.organisation_id);
  if coalesce(trim(reply),'')='' and coalesce(trim(link),'')='' then raise exception 'empty_answer'; end if;
  insert into public.submissions (organisation_id,assignment_id,student_id,answer,url) values (a.organisation_id,a.id,student,nullif(trim(reply),''),nullif(trim(link),''))
    on conflict (assignment_id,student_id) do update set answer=excluded.answer,url=excluded.url,submitted_at=now() where submissions.marks is null;
  if not found then raise exception 'already_graded'; end if;
end $$;
create function app.student_exam(student uuid, exam uuid) returns public.exams language plpgsql security definer set search_path='' as $$
declare x public.exams;
begin
  if app.portal_kind(student) is distinct from 'student' then raise exception 'forbidden'; end if;
  select y.* into x from public.exams y join public.batch_enrolments e on e.batch_id=y.batch_id and e.student_id=student where y.id=exam;
  if not found then raise exception 'forbidden'; end if;
  if now()<x.opens_at or now()>x.closes_at + interval '1 minute' then raise exception 'exam_closed'; end if;
  return x;
end $$;
create function public.start_exam(student uuid, exam uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare x public.exams; t public.exam_attempts;
begin
  x := app.student_exam(student,exam); perform app.lock_plan(x.organisation_id);
  insert into public.exam_attempts (organisation_id,exam_id,student_id) values (x.organisation_id,x.id,student) on conflict do nothing;
  select * into t from public.exam_attempts where exam_id=exam and student_id=student;
  if t.submitted_at is not null then raise exception 'already_submitted'; end if;
  if now() > t.started_at + make_interval(mins=>x.minutes) then raise exception 'exam_closed'; end if;
  return jsonb_build_object('ends',least(t.started_at+make_interval(mins=>x.minutes),x.closes_at),'plus',x.plus,'minus',x.minus,
    'questions',(select jsonb_agg(jsonb_build_object('id',q.id,'body',q.body,'options',q.options) order by q.created_at,q.id) from public.exam_questions eq join public.questions q on q.id=eq.question_id where eq.exam_id=exam));
end $$;
create function public.submit_exam(student uuid, exam uuid, answers jsonb) returns numeric language plpgsql security definer set search_path='' as $$
declare x public.exams; t public.exam_attempts; total numeric;
begin
  x := app.student_exam(student,exam);
  select * into t from public.exam_attempts where exam_id=exam and student_id=student for update;
  if not found or t.submitted_at is not null then raise exception 'already_submitted'; end if;
  if now() > least(t.started_at+make_interval(mins=>x.minutes),x.closes_at)+interval '1 minute' then raise exception 'exam_closed'; end if;
  insert into public.exam_answers select x.organisation_id,exam,student,q.question_id,(answers->>q.question_id::text)::int from public.exam_questions q where q.exam_id=exam and answers ? q.question_id::text;
  select coalesce(sum(case when a.choice=q.correct then x.plus else -x.minus end),0) into total from public.exam_answers a join public.questions q on q.id=a.question_id where a.exam_id=exam and a.student_id=student;
  update public.exam_attempts set submitted_at=now(), score=total where exam_id=exam and student_id=student;
  return total;
end $$;

revoke execute on function app.batch_org, app.student_org, app.portal_kind, app.student_exam from public, anon, authenticated;
revoke execute on function public.grant_portal, public.revoke_portal, public.portal_access, public.learning, public.add_assignment, public.submission_list, public.grade_submission, public.add_question, public.add_exam, public.exam_results, public.my_children, public.portal, public.submit_work, public.start_exam, public.submit_exam from public, anon;
grant execute on function public.grant_portal, public.revoke_portal, public.portal_access, public.learning, public.add_assignment, public.submission_list, public.grade_submission, public.add_question, public.add_exam, public.exam_results, public.my_children, public.portal, public.submit_work, public.start_exam, public.submit_exam to authenticated;
