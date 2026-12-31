alter table public.organisations
  add column country text not null default 'IN' check (country ~ '^[A-Z]{2}$'),
  add column currency text not null default 'INR' check (currency in ('INR','SAR','AED','QAR','USD','GBP','EUR','CAD','AUD','SGD','MYR','PKR','BDT','NPR','LKR','NGN','ZAR','EGP')),
  add column timezone text not null default 'Asia/Kolkata';
create function app.org_today(org uuid) returns date language sql stable security definer set search_path='' as $$
  select (now() at time zone timezone)::date from public.organisations where id=org $$;
create function app.set_region(org uuid, new_country text, new_currency text, new_timezone text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform app.require(org,'billing.manage',null); perform app.lock_plan(org);
  if not exists (select 1 from pg_catalog.pg_timezone_names where name=new_timezone) then raise exception 'invalid_timezone'; end if;
  if exists (select 1 from public.invoices where organisation_id=org) and new_currency <> (select currency from public.organisations where id=org)
    then raise exception 'currency_locked'; end if;
  update public.organisations set country=new_country, currency=new_currency, timezone=new_timezone where id=org;
end $$;
create function public.set_region(org uuid, new_country text, new_currency text, new_timezone text) returns void language sql set search_path='' as $$ select app.set_region(org,new_country,new_currency,new_timezone) $$;
create function app.stamp_paid_on() returns trigger language plpgsql security definer set search_path='' as $$
begin new.paid_on := app.org_today(new.organisation_id); return new; end $$;
create trigger paid_on before insert on public.payments for each row execute function app.stamp_paid_on();
create or replace function public.fee_totals(org uuid) returns table (collected numeric, outstanding numeric, overdue numeric) language sql stable set search_path='' as $$
  with o as (select timezone, date_trunc('month', now() at time zone timezone)::date as month_start, (now() at time zone timezone)::date as today from public.organisations where id=org)
  select coalesce((select sum(p.amount) from public.payments p, o where p.organisation_id=org and p.paid_on>=o.month_start),0)
    - coalesce((select sum(r.amount) from public.refunds r, o where r.organisation_id=org and (r.created_at at time zone o.timezone)::date>=o.month_start),0),
    coalesce(sum(i.balance),0), coalesce(sum(i.balance) filter (where i.due_date<(select today from o)),0)
  from public.invoice_balances i where i.organisation_id=org $$;
revoke execute on function app.org_today, app.stamp_paid_on, app.set_region, public.set_region from public, anon;
grant execute on function app.set_region, public.set_region to authenticated;
