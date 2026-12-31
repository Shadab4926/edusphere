do $$ declare f record; call text; begin
  for f in select p.proname, p.oid::regprocedure::text sig, pg_get_function_arguments(p.oid) args, pg_get_function_identity_arguments(p.oid) ident,
      pg_get_function_result(p.oid) res, p.provolatile vol, p.proretset isset, p.pronargs n
    from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prosecdef
  loop
    execute format('alter function %s set schema app', f.sig);
    select coalesce(string_agg('$'||i, ','), '') into call from generate_series(1,f.n) i;
    execute format('create function public.%I(%s) returns %s language sql %s set search_path='''' as %L', f.proname, f.args, f.res,
      case when f.vol='s' then 'stable' else 'volatile' end,
      case when f.isset then format('select * from app.%I(%s)',f.proname,call) else format('select app.%I(%s)',f.proname,call) end);
    execute format('revoke execute on function public.%I(%s) from public, anon', f.proname, f.ident);
    execute format('grant execute on function public.%I(%s) to authenticated', f.proname, f.ident);
  end loop;
end $$;

update public.plans set monthly_price=499, annual_price=4990, max_students=100, max_branches=1, max_staff=5 where code='starter';
update public.plans set monthly_price=999, annual_price=9990, max_students=300, max_branches=2, max_staff=15 where code='growth';
update public.plans set name='Pro', monthly_price=1999, annual_price=19990, max_students=750, max_branches=5, max_staff=35 where code='professional';
insert into public.plans (code,name,monthly_price,annual_price,max_students,max_branches,max_staff) values ('business','Business',3499,34990,1500,10,75);

-- A billable student is an active student with at least one enrolment in a live batch.
create function app.billable(org uuid) returns bigint language sql stable security definer set search_path='' as $$
  select count(*) from public.students s where s.organisation_id=org and s.status='active' and exists
    (select 1 from public.batch_enrolments e join public.batches b on b.id=e.batch_id and b.deleted_at is null where e.student_id=s.id) $$;
create function app.enforce_seats() returns trigger language plpgsql security definer set search_path='' as $$
declare sid uuid; org uuid := new.organisation_id; lim int;
begin
  if tg_table_name='batch_enrolments' then
    sid := new.student_id;
    if not exists (select 1 from public.students where id=sid and status='active')
      or (select count(*) from public.batch_enrolments where student_id=sid) > 1 then return null; end if;
  else
    if not (new.status='active' and old.status<>'active' and exists (select 1 from public.batch_enrolments where student_id=new.id)) then return null; end if;
  end if;
  select p.max_students into lim from public.subscriptions s join public.plans p on p.id=s.plan_id where s.organisation_id=org for update of s;
  if lim is not null and app.billable(org) > lim then raise exception 'student_limit_reached'; end if;
  return null;
end $$;
create trigger seats after insert on public.batch_enrolments for each row execute function app.enforce_seats();
create trigger seats after update of status on public.students for each row execute function app.enforce_seats();
create or replace function app.check_students(org uuid) returns void language plpgsql security definer set search_path='' as $$
begin perform app.lock_plan(org); end $$;

create function app.seat_usage(org uuid) returns table (used bigint, seats int, plan text) language plpgsql stable security definer set search_path='' as $$
begin
  if not app.has_permission(org,'billing.view') then raise exception 'forbidden'; end if;
  return query select app.billable(org), p.max_students, p.name from public.subscriptions s join public.plans p on p.id=s.plan_id where s.organisation_id=org;
end $$;
create function public.seat_usage(org uuid) returns table (used bigint, seats int, plan text) language sql stable set search_path='' as $$ select * from app.seat_usage(org) $$;
revoke execute on function app.billable, app.enforce_seats, app.seat_usage, public.seat_usage from public, anon;
grant execute on function app.seat_usage, public.seat_usage to authenticated;
