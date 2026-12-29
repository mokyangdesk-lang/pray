-- 365 기도동행 v2.7 · 소속 교구 목록을 관리자 화면에서 추가 · 지우기 · 순서 바꾸기
-- 순서: 1_schema → 2_seed → 3_options → 4_admin → 5_tv → 6_subscope → 7_parish  (여러 번 실행해도 괜찮습니다)
--   · 교구·부서: 추가 · 수정 · 사용 중지(예전부터) + 지우기 · 순서 바꾸기(새로)
--   · 목록 맨 아래 선택지(처음 오셨어요 · 다른 교회 · 잘 모르겠어요): 이제 관리자가 고칠 수 있습니다.
--     이 선택지로 들어온 기도제목은 「배정 대기」로 들어오고, 관리자가 교구를 정해 줍니다.

-- 목록 맨 아래 선택지 (보이는 이름 label · 관리자 화면에 보이는 짧은 이름 short)
insert into gd_settings(key, value) values ('parish_extras',
  '[{"label":"처음 오셨어요 (새가족)","short":"새가족"},{"label":"다른 교회 성도예요","short":"타교회"},{"label":"잘 모르겠어요","short":"모름"}]')
on conflict (key) do nothing;

-- 사역공동체 (처음 한 번만 넣습니다. 이름·순서는 관리자 화면에서 바꿀 수 있습니다)
insert into gd_parishes(code, name, sort, youth, active)
select 'ministry', '사역공동체', coalesce((select max(sort) from gd_parishes), 0) + 1, false, true
where not exists (select 1 from gd_parishes where code = 'ministry' or name = '사역공동체');

create or replace function _gd_parish_extras() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  begin v := _gd_set('parish_extras')::jsonb; exception when others then v := null; end;
  if v is null or jsonb_typeof(v) <> 'array' then v := '[]'::jsonb; end if;
  return v;
end $$;

create or replace function gd_public_config() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'church', _gd_set('church'), 'title', _gd_set('title'), 'subtitle', _gd_set('subtitle'), 'maker', _gd_set('maker'),
    'consent', _gd_set('consent'), 'consent_sensitive', _gd_set('consent_sensitive'),
    'crisis', _gd_set('crisis'), 'translation', _gd_set('translation'),
    'urgent_enabled', _gd_set('urgent_enabled') <> '0',
    'parishes', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'name', name, 'youth', youth) order by sort, id)
                          from gd_parishes where active), '[]'),
    'parish_extras', _gd_parish_extras(),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'icon', icon, 'grp', grp, 'mode', mode, 'dated', dated) order by sort, id)
                            from gd_categories where active), '[]'),
    'options', _gd_options_json(true))
$$;

-- 관리자: 목록 맨 아래 선택지 읽기 · 저장 (통째로)
create or replace function gd_parish_extras(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['admin']);
  return _gd_parish_extras();
end $$;

create or replace function gd_parish_extras_save(p_token text, p jsonb) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); e jsonb; out jsonb := '[]'; lb text; sh text; seen text[] := '{}';
begin
  perform _gd_require(s, array['admin']);
  if jsonb_typeof(p) <> 'array' then raise exception '목록 형식이 아닙니다.'; end if;
  if jsonb_array_length(p) > 8 then raise exception '아래 선택지는 8개까지 둘 수 있습니다.'; end if;
  for e in select * from jsonb_array_elements(p) loop
    lb := _gd_clean(e->>'label', 20);
    sh := _gd_clean(coalesce(nullif(e->>'short', ''), e->>'label'), 12);
    if lb = '' then raise exception '보이는 이름을 입력해 주세요.'; end if;
    if sh = any(seen) then raise exception '「%」 짧은 이름이 겹칩니다.', sh; end if;
    seen := seen || sh;
    out := out || jsonb_build_array(jsonb_build_object('label', lb, 'short', sh));
  end loop;
  insert into gd_settings(key, value) values ('parish_extras', out::text)
  on conflict (key) do update set value = excluded.value;
  return out;
end $$;

-- 관리자: 교구·부서 순서 바꾸기
create or replace function gd_parish_reorder(p_token text, p_ids int[]) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); i int;
begin
  perform _gd_require(s, array['admin']);
  for i in 1 .. coalesce(array_length(p_ids, 1), 0) loop
    update gd_parishes set sort = i where id = p_ids[i];
  end loop;
  return gd_me(p_token);
end $$;

-- 관리자: 교구·부서 지우기 (기도제목이나 담당 사역자가 있으면 지우지 않고 「사용 중지」를 권합니다)
create or replace function gd_parish_delete(p_token text, p_id int) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); n int;
begin
  perform _gd_require(s, array['admin']);
  select count(*) into n from gd_prayers where parish_id = p_id;
  if n > 0 then raise exception '이 교구로 들어온 기도제목이 %건 있어서 지울 수 없습니다. 「사용」을 꺼 주세요.', n; end if;
  select count(*) into n from gd_staff where p_id = any(parish_ids);
  if n > 0 then raise exception '이 교구를 맡은 사역자가 %명 있어서 지울 수 없습니다. 사역자 담당을 먼저 바꾸거나 「사용」을 꺼 주세요.', n; end if;
  delete from gd_parishes where id = p_id;
  if not found then raise exception '찾을 수 없습니다.'; end if;
  return gd_me(p_token);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('_gd_parish_extras') loop
    execute format('revoke all on function %s from public', f.sig);
    begin execute format('revoke all on function %s from anon, authenticated', f.sig); exception when undefined_object then null; end;
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('gd_parish_extras','gd_parish_extras_save','gd_parish_reorder','gd_parish_delete') loop
    begin execute format('grant execute on function %s to anon, authenticated', f.sig); exception when undefined_object then null; end;
  end loop;
end $$;
