create function app.rename_organisation(org uuid, new_name text) returns void language plpgsql security definer set search_path='' as $$
begin
  if not app.has_permission(org,'billing.manage') then raise exception 'forbidden'; end if;
  update public.organisations set name=trim(new_name) where id=org;
end $$;
create function public.rename_organisation(org uuid, new_name text) returns void language sql set search_path='' as $$ select app.rename_organisation(org,new_name) $$;
revoke execute on function app.rename_organisation, public.rename_organisation from public, anon;
grant execute on function app.rename_organisation, public.rename_organisation to authenticated;
