create function app.team_list(org uuid) returns table (user_id uuid, full_name text, email text, role text, status text, campus_ids uuid[]) language plpgsql stable security definer set search_path='' as $$
begin
  if not app.is_member(org) then raise exception 'forbidden'; end if;
  return query select m.user_id, p.full_name, u.email::text, r.key, m.status,
      coalesce((select array_agg(mc.campus_id) from public.membership_campuses mc join public.campuses c on c.id=mc.campus_id and c.deleted_at is null where mc.membership_id=m.id), '{}')
    from public.memberships m join public.roles r on r.id=m.role_id and r.is_staff join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
    where m.organisation_id=org and (m.user_id=auth.uid() or app.has_permission(org,'members.view'))
    order by m.status, p.full_name nulls last;
end $$;
create function app.cancel_invitation(invitation uuid) returns void language plpgsql security definer set search_path='' as $$
declare i public.invitations;
begin
  select * into i from public.invitations where id=invitation and accepted_at is null;
  if not found or not app.has_permission(i.organisation_id,'members.manage') then raise exception 'forbidden'; end if;
  delete from public.invitations where id=invitation;
end $$;
create function public.team_list(org uuid) returns table (user_id uuid, full_name text, email text, role text, status text, campus_ids uuid[]) language sql stable set search_path='' as $$ select * from app.team_list(org) $$;
create function public.cancel_invitation(invitation uuid) returns void language sql set search_path='' as $$ select app.cancel_invitation(invitation) $$;
revoke execute on function app.team_list, app.cancel_invitation, public.team_list, public.cancel_invitation from public, anon;
grant execute on function app.team_list, app.cancel_invitation, public.team_list, public.cancel_invitation to authenticated;
