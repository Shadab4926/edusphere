create function app.student_region(student uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if app.portal_kind(student) is null then raise exception 'forbidden'; end if;
  return (select jsonb_build_object('country',o.country,'currency',o.currency,'timezone',o.timezone) from public.students s join public.organisations o on o.id=s.organisation_id where s.id=student);
end $$;
revoke execute on function app.student_region from public, anon;
grant execute on function app.student_region to authenticated;
create or replace function public.portal(student uuid) returns jsonb language sql stable set search_path='' as $$
  select app.portal(student) || jsonb_build_object('region', app.student_region(student)) $$;
