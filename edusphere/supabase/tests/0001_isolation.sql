-- Always ends in an exception so that no test data is kept. Success = "TESTS_PASSED".
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); d uuid:=gen_random_uuid();
  oa uuid; ob uuid; a1 uuid; a2 uuid; b1 uuid; n int; q text; want text; passed int:=0;
begin
  insert into auth.users (id,email) select x, x||'@test.invalid' from unnest(array[a,b,t,d]) x;
  update public.plans set max_branches=3 where code='growth'; -- fixed limit for this test; rolled back
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub',b,'role','authenticated')::text, true);
  ob := public.register_organisation('Beta Classes','beta-test-x1','B Main');
  select id into b1 from public.campuses where organisation_id=ob;
  perform set_config('request.jwt.claims', json_build_object('sub',a,'role','authenticated')::text, true);
  oa := public.register_organisation('Alpha Classes','alpha-test-x1','A Main');
  select id into a1 from public.campuses where organisation_id=oa;
  a2 := public.create_campus(oa,'A North');
  perform public.create_campus(oa,'A South');
  perform public.set_member(oa,t,'teacher',array[a1]);
  perform public.set_member(oa,d,'director');

  select count(*) into n from public.organisations; assert n=1, 'owner sees other organisations'; passed:=passed+1;
  select count(*) into n from public.campuses where organisation_id=ob; assert n=0, 'cross-tenant campus read'; passed:=passed+1;
  select count(*) into n from public.audit_logs where organisation_id=ob; assert n=0, 'cross-tenant audit read'; passed:=passed+1;

  -- each entry: caller, expected error, statement
  for q, want, n in select * from (values
    (format('select public.create_campus(%L,''Fourth'')',oa), 'branch_limit_reached', 1),
    (format('select public.create_campus(%L,''Hack'')',ob), 'forbidden', 1),
    (format('select public.set_member(%L,%L,''teacher'',array[%L::uuid])',oa,t,b1), 'invalid_campus', 1),
    (format('select public.set_member(%L,%L,''director'')',oa,a), 'last_owner', 1),
    (format('select public.register_organisation(''Again'',''again-x1'',''Main'')'), 'trial_already_used', 1),
    (format('insert into public.campuses (organisation_id,name,created_by) values (%L,''Direct'',%L)',oa,a), 'permission denied', 1),
    (format('update public.subscriptions set status=''active'' where organisation_id=%L',oa), 'permission denied', 1),
    (format('select public.set_member(%L,%L,''owner'')',oa,t), 'forbidden', 2),
    (format('select public.create_campus(%L,''Teacher'')',oa), 'forbidden', 2),
    (format('select public.set_member(%L,%L,''owner'')',oa,d), 'owner_only', 3),
    (format('select public.set_member(%L,%L,''teacher'',array[%L::uuid])',oa,a,a1), 'owner_only', 3)
  ) v(q,want,who) loop
    perform set_config('request.jwt.claims', json_build_object('sub',(array[a,t,d])[n],'role','authenticated')::text, true);
    begin
      execute q; raise exception 'NOT_BLOCKED: %', q;
    exception when others then
      if position(want in sqlerrm)=0 then raise exception 'expected %, got %', want, sqlerrm; end if;
      passed:=passed+1;
    end;
  end loop;

  perform set_config('request.jwt.claims', json_build_object('sub',t,'role','authenticated')::text, true);
  select count(*) into n from public.campuses; assert n=1, 'teacher sees other branches'; passed:=passed+1;
  select count(*) into n from public.memberships; assert n=1, 'teacher sees other members'; passed:=passed+1;
  select count(*) into n from public.subscriptions; assert n=0, 'teacher sees billing'; passed:=passed+1;

  perform set_config('request.jwt.claims', json_build_object('sub',a,'role','authenticated')::text, true);
  perform public.set_member(oa,t,'teacher',array[a1],'disabled');
  perform set_config('request.jwt.claims', json_build_object('sub',t,'role','authenticated')::text, true);
  select count(*) into n from public.campuses; assert n=0, 'disabled member keeps access'; passed:=passed+1;

  execute 'reset role';
  update public.plans set max_staff=1 where code='growth';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub',b,'role','authenticated')::text, true);
  begin perform public.set_member(ob,t,'teacher',array[b1]); raise exception 'NOT_BLOCKED';
  exception when others then assert sqlerrm='staff_limit_reached', sqlerrm; passed:=passed+1; end;

  execute 'reset role';
  update public.subscriptions set trial_ends_at=now()-interval '1 day' where organisation_id=ob;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub',b,'role','authenticated')::text, true);
  begin perform public.create_campus(ob,'Late'); raise exception 'NOT_BLOCKED';
  exception when others then assert sqlerrm='subscription_inactive', sqlerrm; passed:=passed+1; end;

  execute 'set local role anon';
  begin select count(*) into n from public.organisations; raise exception 'NOT_BLOCKED';
  exception when insufficient_privilege then passed:=passed+1; end;

  raise exception 'TESTS_PASSED %', passed;
end $$;
