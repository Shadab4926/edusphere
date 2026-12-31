grant select (code,name,monthly_price,annual_price,max_students,max_branches,max_staff) on public.plans to anon;
create policy public_catalogue on public.plans for select to anon using (true);
