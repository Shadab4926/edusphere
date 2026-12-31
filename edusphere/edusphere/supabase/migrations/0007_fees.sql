alter table public.organisations add column tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 40), add column tax_number text;
create table public.counters (organisation_id uuid not null references public.organisations(id), kind text not null, value int not null, primary key (organisation_id,kind));
create table public.fee_structures (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id),
  name text not null check (length(trim(name)) between 2 and 120), amount numeric(12,2) not null check (amount > 0), created_at timestamptz not null default now(), unique (organisation_id,name));
create table public.invoices (id uuid primary key default gen_random_uuid(), organisation_id uuid not null references public.organisations(id), campus_id uuid not null, student_id uuid not null,
  invoice_no text not null, description text not null, gross numeric(12,2) not null, discount numeric(12,2) not null default 0, tax_rate numeric(5,2) not null, tax numeric(12,2) not null,
  total numeric(12,2) not null check (total >= 0), due_date date not null, status text not null default 'open' check (status in ('open','cancelled')),
  created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(), unique (organisation_id,id), unique (organisation_id,invoice_no),
  foreign key (organisation_id,campus_id) references public.campuses(organisation_id,id), foreign key (organisation_id,student_id) references public.students(organisation_id,id));
create table public.payments (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, invoice_id uuid not null, receipt_no text not null,
  amount numeric(12,2) not null check (amount > 0), method text not null check (method in ('cash','upi','card','bank','cheque')), reference text, request_id uuid not null,
  paid_on date not null default current_date, received_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
  unique (organisation_id,id), unique (organisation_id,receipt_no), unique (organisation_id,request_id), foreign key (organisation_id,invoice_id) references public.invoices(organisation_id,id));
create table public.refunds (id uuid primary key default gen_random_uuid(), organisation_id uuid not null, payment_id uuid not null, amount numeric(12,2) not null check (amount > 0),
  reason text not null check (length(trim(reason)) >= 3), created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
  foreign key (organisation_id,payment_id) references public.payments(organisation_id,id));
create index on public.invoices (organisation_id,campus_id,due_date);
create index on public.invoices (organisation_id,student_id);
create index on public.invoices (created_by);
create index on public.payments (organisation_id,invoice_id);
create index on public.payments (organisation_id,paid_on);
create index on public.payments (received_by);
create index on public.refunds (organisation_id,payment_id);
create index on public.refunds (created_by);

insert into public.permissions (key) values ('fees.view'),('fees.collect'),('fees.admin');
insert into public.role_permissions select r.id,p.id from public.roles r join public.permissions p on
  (p.key in ('fees.view','fees.collect') and r.key in ('owner','director','accountant','branch_manager','administrator')) or
  (p.key='fees.admin' and r.key in ('owner','director','accountant'));

do $$ declare t text; begin
  foreach t in array array['counters','fee_structures','invoices','payments','refunds'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t); end loop;
  foreach t in array array['fee_structures','invoices','payments','refunds'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t); end loop;
end $$;
create policy read on public.fee_structures for select to authenticated using (app.has_permission(organisation_id,'fees.view'));
create policy read on public.invoices for select to authenticated using (app.has_permission(organisation_id,'fees.view') and app.can_access_campus(organisation_id,campus_id));
create policy read on public.payments for select to authenticated using (exists (select 1 from public.invoices i where i.id=invoice_id));
create policy read on public.refunds for select to authenticated using (exists (select 1 from public.payments p where p.id=payment_id));

create view public.invoice_balances with (security_invoker=true) as
  select i.*, s.full_name, s.admission_no,
    coalesce((select sum(p.amount) from public.payments p where p.invoice_id=i.id),0)
    - coalesce((select sum(r.amount) from public.refunds r join public.payments p on p.id=r.payment_id where p.invoice_id=i.id),0) as paid,
    case when i.status='cancelled' then 0 else i.total
    - coalesce((select sum(p.amount) from public.payments p where p.invoice_id=i.id),0)
    + coalesce((select sum(r.amount) from public.refunds r join public.payments p on p.id=r.payment_id where p.invoice_id=i.id),0) end as balance
  from public.invoices i join public.students s on s.id=i.student_id;
revoke all on public.invoice_balances from anon, authenticated;
grant select on public.invoice_balances to authenticated;

create function app.next_no(org uuid, k text, prefix text) returns text language sql security definer set search_path='' as $$
  insert into public.counters values (org,k,1) on conflict (organisation_id,kind) do update set value=counters.value+1 returning prefix||lpad(value::text,6,'0') $$;

create function app.add_fee(org uuid, fee_name text, fee_amount numeric) returns void language plpgsql security definer set search_path='' as $$
begin
  perform app.require(org,'fees.admin',null); perform app.lock_plan(org);
  insert into public.fee_structures (organisation_id,name,amount) values (org,trim(fee_name),fee_amount);
end $$;

create function app.charge_fee(student uuid, fee uuid, less numeric, parts int, first_due date) returns void language plpgsql security definer set search_path='' as $$
declare s public.students; f public.fee_structures; rate numeric; g numeric; d numeric; t numeric; i int;
begin
  select * into s from public.students where id=student;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(s.organisation_id,'fees.collect',s.campus_id); perform app.lock_plan(s.organisation_id);
  select * into f from public.fee_structures where id=fee and organisation_id=s.organisation_id;
  if not found or first_due is null or parts is null or parts not between 1 and 12 or less is null or less<0 or less>=f.amount or s.status<>'active' then raise exception 'invalid_fee'; end if;
  if less>0 then perform app.require(s.organisation_id,'fees.admin',s.campus_id); end if;
  select tax_rate into rate from public.organisations where id=s.organisation_id;
  for i in 1..parts loop
    g := case when i<parts then trunc(f.amount/parts,2) else f.amount-trunc(f.amount/parts,2)*(parts-1) end;
    d := case when i<parts then trunc(less/parts,2) else less-trunc(less/parts,2)*(parts-1) end;
    t := round((g-d)*rate/100,2);
    insert into public.invoices (organisation_id,campus_id,student_id,invoice_no,description,gross,discount,tax_rate,tax,total,due_date,created_by)
      values (s.organisation_id,s.campus_id,s.id,app.next_no(s.organisation_id,'invoice','INV'),
        f.name||case when parts>1 then ' (instalment '||i||' of '||parts||')' else '' end,g,d,rate,t,g-d+t,(first_due+make_interval(months=>i-1))::date,auth.uid());
  end loop;
end $$;

create function app.record_payment(invoice uuid, pay numeric, how text, ref text, request uuid) returns text language plpgsql security definer set search_path='' as $$
declare i public.invoices; due numeric; num text;
begin
  select * into i from public.invoices where id=invoice;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(i.organisation_id,'fees.collect',null);
  if not app.can_access_campus(i.organisation_id,i.campus_id) then raise exception 'forbidden'; end if;
  perform app.lock_plan(i.organisation_id);
  select receipt_no into num from public.payments where organisation_id=i.organisation_id and request_id=request;
  if found then return num; end if;
  select * into i from public.invoices where id=invoice;
  select i.total - coalesce(sum(p.amount - coalesce((select sum(r.amount) from public.refunds r where r.payment_id=p.id),0)),0) into due from public.payments p where p.invoice_id=i.id;
  if i.status<>'open' or pay is null or pay<=0 or pay>due or pay<>round(pay,2) then raise exception 'invalid_amount'; end if;
  num := app.next_no(i.organisation_id,'receipt','RCP');
  insert into public.payments (organisation_id,invoice_id,receipt_no,amount,method,reference,request_id,received_by)
    values (i.organisation_id,i.id,num,pay,how,nullif(trim(ref),''),request,auth.uid());
  return num;
end $$;

create function app.refund_payment(payment uuid, back numeric, why text) returns void language plpgsql security definer set search_path='' as $$
declare p public.payments; i public.invoices;
begin
  select * into p from public.payments where id=payment;
  if not found then raise exception 'forbidden'; end if;
  select * into i from public.invoices where id=p.invoice_id;
  perform app.require(p.organisation_id,'fees.admin',null);
  if not app.can_access_campus(p.organisation_id,i.campus_id) then raise exception 'forbidden'; end if;
  perform app.lock_plan(p.organisation_id);
  if back is null or back<=0 or back<>round(back,2) or back > p.amount - coalesce((select sum(amount) from public.refunds where payment_id=p.id),0) then raise exception 'invalid_amount'; end if;
  insert into public.refunds (organisation_id,payment_id,amount,reason,created_by) values (p.organisation_id,p.id,back,trim(why),auth.uid());
end $$;

create function app.cancel_invoice(invoice uuid) returns void language plpgsql security definer set search_path='' as $$
declare i public.invoices;
begin
  select * into i from public.invoices where id=invoice;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(i.organisation_id,'fees.admin',null);
  if not app.can_access_campus(i.organisation_id,i.campus_id) then raise exception 'forbidden'; end if;
  perform app.lock_plan(i.organisation_id);
  if (select coalesce(sum(p.amount - coalesce((select sum(r.amount) from public.refunds r where r.payment_id=p.id),0)),0) from public.payments p where p.invoice_id=i.id) <> 0
    then raise exception 'has_payments'; end if;
  update public.invoices set status='cancelled' where id=invoice;
end $$;

create function app.set_tax(org uuid, rate numeric, number text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform app.require(org,'billing.manage',null); perform app.lock_plan(org);
  update public.organisations set tax_rate=rate, tax_number=nullif(trim(number),'') where id=org;
end $$;

create function app.update_student(student uuid, new_name text, new_phone text, parent_name text, parent_phone text) returns void language plpgsql security definer set search_path='' as $$
declare s public.students; gid uuid;
begin
  select * into s from public.students where id=student;
  if not found then raise exception 'forbidden'; end if;
  perform app.require(s.organisation_id,'students.manage',s.campus_id); perform app.lock_plan(s.organisation_id);
  update public.students set full_name=trim(new_name), phone=nullif(trim(new_phone),'') where id=student;
  if coalesce(trim(parent_name),'')<>'' and coalesce(trim(parent_phone),'')<>'' then
    select guardian_id into gid from public.student_guardians where student_id=student limit 1;
    if gid is null then
      insert into public.guardians (organisation_id,full_name,phone) values (s.organisation_id,trim(parent_name),trim(parent_phone)) returning id into gid;
      insert into public.student_guardians values (s.organisation_id,student,gid);
    else update public.guardians set full_name=trim(parent_name), phone=trim(parent_phone) where id=gid; end if;
  end if;
end $$;

create function public.add_fee(org uuid, fee_name text, fee_amount numeric) returns void language sql set search_path='' as $$ select app.add_fee(org,fee_name,fee_amount) $$;
create function public.charge_fee(student uuid, fee uuid, less numeric, parts int, first_due date) returns void language sql set search_path='' as $$ select app.charge_fee(student,fee,less,parts,first_due) $$;
create function public.record_payment(invoice uuid, pay numeric, how text, ref text, request uuid) returns text language sql set search_path='' as $$ select app.record_payment(invoice,pay,how,ref,request) $$;
create function public.refund_payment(payment uuid, back numeric, why text) returns void language sql set search_path='' as $$ select app.refund_payment(payment,back,why) $$;
create function public.cancel_invoice(invoice uuid) returns void language sql set search_path='' as $$ select app.cancel_invoice(invoice) $$;
create function public.set_tax(org uuid, rate numeric, number text) returns void language sql set search_path='' as $$ select app.set_tax(org,rate,number) $$;
create function public.update_student(student uuid, new_name text, new_phone text, parent_name text, parent_phone text) returns void language sql set search_path='' as $$ select app.update_student(student,new_name,new_phone,parent_name,parent_phone) $$;
create function public.fee_totals(org uuid) returns table (collected numeric, outstanding numeric, overdue numeric) language sql stable set search_path='' as $$
  select coalesce((select sum(amount) from public.payments where organisation_id=org and paid_on>=date_trunc('month',current_date)),0)
    - coalesce((select sum(amount) from public.refunds where organisation_id=org and created_at>=date_trunc('month',current_date)),0),
    coalesce(sum(balance),0), coalesce(sum(balance) filter (where due_date<current_date),0) from public.invoice_balances where organisation_id=org $$;

revoke execute on function app.next_no, app.add_fee, app.charge_fee, app.record_payment, app.refund_payment, app.cancel_invoice, app.set_tax, app.update_student from public, anon;
grant execute on function app.add_fee, app.charge_fee, app.record_payment, app.refund_payment, app.cancel_invoice, app.set_tax, app.update_student to authenticated;
revoke execute on function public.add_fee, public.charge_fee, public.record_payment, public.refund_payment, public.cancel_invoice, public.set_tax, public.update_student, public.fee_totals from public, anon;
grant execute on function public.add_fee, public.charge_fee, public.record_payment, public.refund_payment, public.cancel_invoice, public.set_tax, public.update_student, public.fee_totals to authenticated;
