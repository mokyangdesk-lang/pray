-- 365 기도동행 v2.2 · 최고관리자 · 이메일 로그인 · 비밀번호 바꾸기 · 긴급기도 켜고 끄기
-- 순서: 1_schema.sql → 2_seed.sql → 3_options.sql → 4_admin.sql  (여러 번 실행해도 괜찮습니다)

-- 역할에 최고관리자(super) 추가
alter table gd_staff drop constraint if exists gd_staff_role_check;
alter table gd_staff add constraint gd_staff_role_check check (role in ('super','admin','pastor','team'));

-- 새 설정: 긴급기도 칸 보이기 (1 = 보임, 0 = 숨김)
insert into gd_settings(key, value) values ('urgent_enabled', '1') on conflict (key) do nothing;

create or replace function _gd_require(s gd_staff, roles text[]) returns void language plpgsql as $$
begin
  -- 최고관리자는 관리자가 할 수 있는 일을 모두 할 수 있습니다
  if not (s.role = any(roles) or (s.role = 'super' and 'admin' = any(roles))) then raise exception '권한이 없습니다.'; end if;
end $$;

create or replace function _gd_can_see(s gd_staff, p gd_prayers) returns boolean language sql immutable as $$
  select case s.role
    when 'super' then true
    when 'admin' then true
    when 'pastor' then p.parish_id is not null and p.parish_id = any(s.parish_ids)
    when 'team' then p.scope in ('team','anon') and not p.purged
    else false end
$$;

create or replace function _gd_notify(pid bigint, k text) returns void language plpgsql security definer set search_path = public as $$
declare p gd_prayers; url text := _gd_set('notify_url'); lvl text := _gd_set('notify_level'); rec text[]; pname text; body jsonb;
begin
  if url = '' then return; end if;
  select * into p from gd_prayers where id = pid;
  if not found then return; end if;
  if lvl = 'high' and p.priority not in ('긴급','높음') and k = 'new' then return; end if;
  select name into pname from gd_parishes where id = p.parish_id;
  select coalesce(array_agg(distinct email), '{}') into rec from gd_staff
   where active and email <> '' and (
     (p.parish_id is not null and role in ('pastor','admin','super') and p.parish_id = any(parish_ids))
     or (role in ('admin','super') and (p.parish_id is null or p.priority = '긴급')));
  if array_length(rec, 1) is null then return; end if;
  body := jsonb_build_object('secret', _gd_set('notify_secret'), 'kind', k, 'priority', p.priority, 'urgent', p.urgent,
    'parish', coalesce(pname, '배정 대기'), 'recipients', to_jsonb(rec), 'app', _gd_set('app_url'));
  begin
    execute 'select net.http_post(url := $1, body := $2, headers := ''{"Content-Type":"application/json"}''::jsonb)' using url, body;
  exception when others then null;
  end;
end $$;

create or replace function gd_login(p_name text, p_code text) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
-- 이름 또는 이메일 + 비밀번호(코드). 숫자 코드는 '-'를 넣어 입력해도 됩니다.
declare nm text := lower(_gd_clean(p_name, 80)); pw text := coalesce(p_code, ''); cd text := regexp_replace(coalesce(p_code,''), '\D', '', 'g');
  v_ip text := coalesce(_gd_ip(), ''); s gd_staff; tok text; found_one boolean := false;
begin
  if (select count(*) from gd_attempts where name = nm and not ok and at > now() - interval '15 minutes') >= 5
     or (v_ip <> '' and (select count(*) from gd_attempts a where a.ip = v_ip and not ok and at > now() - interval '15 minutes') >= 20) then
    return jsonb_build_object('error', '여러 번 틀려서 잠시 잠겼습니다. 15분 뒤에 다시 시도해 주세요.');
  end if;
  if pw <> '' then
    for s in select * from gd_staff where active and (lower(name) = nm or (email <> '' and lower(email) = nm)) loop
      if s.code_hash = crypt(pw, s.code_hash) or (cd <> '' and cd <> pw and s.code_hash = crypt(cd, s.code_hash)) then found_one := true; exit; end if;
    end loop;
  end if;
  insert into gd_attempts(name, ip, ok) values (nm, v_ip, found_one);
  -- 오류를 내면 시도 기록까지 취소되므로, 틀린 경우에는 기록을 남기고 안내만 돌려줍니다 (잠금이 작동하도록)
  if not found_one then return jsonb_build_object('error', '이름(이메일) 또는 비밀번호가 맞지 않습니다.'); end if;
  tok := encode(gen_random_bytes(24), 'hex');
  insert into gd_sessions(token_hash, staff_id, expires_at) values (_gd_hash(tok), s.id, now() + interval '180 days');
  update gd_staff set last_login = now() where id = s.id;
  if _gd_set('last_purge') <> _gd_today()::text then perform _gd_purge(); end if;
  return jsonb_build_object('token', tok, 'staff', gd_me(tok));
end $$;

create or replace function gd_change_password(p_token text, p_old text, p_new text) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare s gd_staff := _gd_auth(p_token); cd text := regexp_replace(coalesce(p_old,''), '\D', '', 'g');
begin
  if not (s.code_hash = crypt(coalesce(p_old,''), s.code_hash) or (cd <> '' and s.code_hash = crypt(cd, s.code_hash))) then
    return jsonb_build_object('error', '지금 비밀번호가 맞지 않습니다.'); end if;
  if char_length(coalesce(p_new,'')) < 8 then return jsonb_build_object('error', '새 비밀번호는 8자 이상으로 해 주세요.'); end if;
  if char_length(p_new) > 72 then return jsonb_build_object('error', '새 비밀번호가 너무 깁니다.'); end if;
  update gd_staff set code_hash = crypt(p_new, gen_salt('bf', 8)) where id = s.id;
  delete from gd_sessions where staff_id = s.id and token_hash <> _gd_hash(p_token);
  return jsonb_build_object('ok', true);
end $$;

create or replace function gd_me(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  return jsonb_build_object('id', s.id, 'name', s.name, 'title', s.title, 'role', s.role, 'email', s.email, 'parish_ids', to_jsonb(s.parish_ids),
    'parishes', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name) order by sort)
                          from gd_parishes where id = any(s.parish_ids)), '[]'),
    'all_parishes', case when s.role in ('admin','super') then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'youth', youth, 'active', active) order by sort) from gd_parishes), '[]') end,
    'church', _gd_set('church'), 'title_app', _gd_set('title'), 'app_url', _gd_set('app_url'));
end $$;

create or replace function gd_list(p_token text, f jsonb default '{}') returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); v text := coalesce(f->>'view', 'active'); q text := _gd_clean(f->>'q', 40);
  par int := nullif(f->>'parish_id','')::int; res jsonb;
begin
  select coalesce(jsonb_agg(_gd_row(s, p) order by
           (p.priority = '긴급' and p.status <> 'closed') desc, p.needs_review desc,
           case when v = 'today' then p.next_due end asc nulls last, p.created_at desc), '[]')
    into res
    from (select * from gd_prayers p0 where _gd_can_see(s, p0)
      and (case v
        when 'inbox' then p0.parish_id is null and p0.status <> 'closed'
        when 'new' then p0.status in ('new','assigned') and not exists(select 1 from gd_events e where e.prayer_id = p0.id and e.kind in ('prayed','contacted','memo') )
        when 'active' then p0.status <> 'closed'
        when 'today' then p0.status <> 'closed' and p0.next_due <= _gd_today()
        when 'closed' then p0.status = 'closed'
        when 'urgent' then p0.status <> 'closed' and p0.priority in ('긴급','높음')
        else true end)
      and (par is null or p0.parish_id = par)
      and (coalesce(f->>'mine','') = '' or s.role not in ('admin','super') or cardinality(s.parish_ids) = 0 or p0.parish_id = any(s.parish_ids))
      and (f->>'status' is null or f->>'status' = '' or p0.status = f->>'status')
      and (q = '' or p0.name ilike '%' || q || '%' or p0.content ilike '%' || q || '%')
      order by p0.created_at desc limit coalesce(nullif(f->>'limit','')::int, 300)) p;
  return res;
end $$;

create or replace function gd_counts(p_token text, f jsonb default '{}') returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); mine boolean := coalesce(f->>'mine','') <> '' and s.role in ('admin','super') and cardinality(s.parish_ids) > 0;
begin
  return (select jsonb_build_object(
    'new', count(*) filter (where status in ('new','assigned') and not exists(select 1 from gd_events e where e.prayer_id = p.id and e.kind in ('prayed','contacted','memo'))),
    'active', count(*) filter (where status <> 'closed'),
    'today', count(*) filter (where status <> 'closed' and next_due <= _gd_today()),
    'inbox', count(*) filter (where parish_id is null and status <> 'closed'),
    'urgent', count(*) filter (where status <> 'closed' and priority in ('긴급','높음')),
    'closed', count(*) filter (where status = 'closed'))
   from gd_prayers p where _gd_can_see(s, p) and (not mine or p.parish_id = any(s.parish_ids)));
end $$;

create or replace function gd_staff_list(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'title', title, 'role', role,
     'parish_ids', to_jsonb(parish_ids), 'phone', phone, 'email', email, 'active', active, 'last_login', last_login,
     'me', id = s.id) order by active desc, case role when 'super' then 0 when 'admin' then 1 when 'pastor' then 2 else 3 end, name) from gd_staff), '[]');
end $$;

create or replace function gd_staff_save(p_token text, p jsonb) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
-- 비밀번호(password)를 넣으면 그 비밀번호로, 비워 두면 8자리 코드를 새로 만들어 돌려줍니다(새 사역자만)
declare s gd_staff := _gd_auth(p_token); v_id uuid := nullif(p->>'id','')::uuid; code text; v_role text := p->>'role';
  v_par int[]; v_active boolean := coalesce((p->>'active')::boolean, true); v_pw text := coalesce(p->>'password', '');
  v_email text := lower(_gd_clean(p->>'email', 80)); old_role text;
begin
  perform _gd_require(s, array['admin']);
  if _gd_clean(p->>'name', 30) = '' then raise exception '이름을 입력해 주세요.'; end if;
  if v_role not in ('super','admin','pastor','team') then raise exception '역할을 골라 주세요.'; end if;
  if v_id is not null then select role into old_role from gd_staff where id = v_id; end if;
  if s.role <> 'super' and (v_role in ('super','admin') or old_role in ('super','admin')) then
    raise exception '관리자 계정은 최고관리자만 추가하거나 고칠 수 있습니다.'; end if;
  if v_pw <> '' and char_length(v_pw) < 8 then raise exception '비밀번호는 8자 이상으로 해 주세요.'; end if;
  if v_email <> '' and exists(select 1 from gd_staff where lower(email) = v_email and id is distinct from v_id) then
    raise exception '같은 이메일을 쓰는 사역자가 이미 있습니다.'; end if;
  select coalesce(array_agg(x::int), '{}') into v_par from jsonb_array_elements_text(coalesce(p->'parish_ids','[]')) x
   where x::int in (select id from gd_parishes);
  if v_role = 'team' then v_par := '{}'; end if;
  if v_role = 'pastor' and array_length(v_par, 1) is null then raise exception '담당 교구를 하나 이상 골라 주세요.'; end if;
  if v_id is null then
    if v_pw = '' then code := _gd_new_code(); end if;
    insert into gd_staff(name, title, role, parish_ids, phone, email, code_hash)
    values (_gd_clean(p->>'name', 30), _gd_clean(p->>'title', 20), v_role, v_par, _gd_clean(p->>'phone', 20), v_email,
            crypt(coalesce(code, v_pw), gen_salt('bf', 8)))
    returning id into v_id;
  else
    if v_id = s.id and (v_role <> s.role or not v_active) then raise exception '내 계정의 역할은 바꾸거나 끌 수 없습니다.'; end if;
    update gd_staff set name = _gd_clean(p->>'name', 30), title = _gd_clean(p->>'title', 20), role = v_role, parish_ids = v_par,
      phone = _gd_clean(p->>'phone', 20), email = v_email, active = v_active where id = v_id;
    if v_pw <> '' then
      update gd_staff set code_hash = crypt(v_pw, gen_salt('bf', 8)) where id = v_id;
      delete from gd_sessions where staff_id = v_id and v_id <> s.id;
    end if;
    if not v_active then delete from gd_sessions where staff_id = v_id; end if;
  end if;
  return jsonb_build_object('id', v_id, 'code', code, 'password_set', v_pw <> '');
end $$;

create or replace function gd_staff_reset(p_token text, p_id uuid) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare s gd_staff := _gd_auth(p_token); code text := _gd_new_code();
begin
  perform _gd_require(s, array['admin']);
  if s.role <> 'super' and exists(select 1 from gd_staff where id = p_id and role in ('super','admin')) then
    raise exception '관리자 계정의 비밀번호는 최고관리자만 새로 만들 수 있습니다.'; end if;
  update gd_staff set code_hash = crypt(code, gen_salt('bf', 8)) where id = p_id;
  if not found then raise exception '찾을 수 없습니다.'; end if;
  delete from gd_sessions where staff_id = p_id;
  return jsonb_build_object('id', p_id, 'code', code);
end $$;

create or replace function gd_settings_get(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['super']);
  return (select jsonb_object_agg(key, value) from gd_settings where key not in ('salt','last_purge'));
end $$;

create or replace function gd_settings_save(p_token text, p jsonb) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); k text;
begin
  perform _gd_require(s, array['super']);
  for k in select jsonb_object_keys(p) loop
    if k in ('church','title','subtitle','maker','consent','consent_sensitive','crisis','translation','retention_days',
             'notify_url','notify_secret','notify_level','app_url','urgent_enabled') then
      insert into gd_settings(key, value) values (k, _gd_clean(p->>k, 3000))
      on conflict (key) do update set value = excluded.value;
    end if;
  end loop;
  return gd_settings_get(p_token);
end $$;

create or replace function gd_bootstrap(p_name text, p_title text default '') returns text language plpgsql volatile security definer set search_path = public, extensions as $$
declare code text := _gd_new_code();
begin
  if exists(select 1 from gd_staff where role in ('super','admin') and active) then
    raise exception '이미 관리자가 있습니다. 관리자 화면의 「사역자」에서 추가해 주세요.'; end if;
  insert into gd_staff(name, title, role, code_hash) values (p_name, coalesce(p_title,''), 'super', crypt(code, gen_salt('bf', 8)));
  return '최고관리자 「' || p_name || '」 코드: ' || substr(code, 1, 4) || '-' || substr(code, 5, 4) || '  (이 코드는 다시 볼 수 없으니 적어 두세요)';
end $$;

create or replace function gd_public_config() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'church', _gd_set('church'), 'title', _gd_set('title'), 'subtitle', _gd_set('subtitle'), 'maker', _gd_set('maker'),
    'consent', _gd_set('consent'), 'consent_sensitive', _gd_set('consent_sensitive'),
    'crisis', _gd_set('crisis'), 'translation', _gd_set('translation'),
    'urgent_enabled', _gd_set('urgent_enabled') <> '0',
    'parishes', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'name', name, 'youth', youth) order by sort)
                          from gd_parishes where active), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'icon', icon, 'grp', grp, 'mode', mode, 'dated', dated) order by sort, id)
                            from gd_categories where active), '[]'),
    'options', _gd_options_json(true))
$$;

create or replace function gd_submit(p jsonb) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v_name text := _gd_clean(p->>'name', 30);
  v_phone text := regexp_replace(_gd_clean(p->>'phone', 20), '[^0-9+\- ]', '', 'g');
  v_content text := _gd_clean(p->>'content', 2000);
  v_rel text := case when p->>'for_whom' = 'other' then _gd_clean(p->>'relation', 30) else '' end;
  v_minor boolean := coalesce((p->>'is_minor')::boolean, false);
  v_urgent boolean := coalesce((p->>'urgent')::boolean, false) and _gd_set('urgent_enabled') <> '0';  -- 긴급기도를 꺼 두면 무시
  v_scope text;
  v_time text := _gd_clean(p->>'contact_time', 10);
  v_choice text := _gd_clean(p->>'parish_choice', 20);
  v_cats text[]; v_care text[]; v_care_base text[]; v_date date; v_parish gd_parishes; v_crisis boolean; v_sit text; r gd_rules;
  v_first date; v_status text; v_receipt text; v_card jsonb; v_id bigint; v_ip text := _gd_ip(); v_iph text; v_title text; v_target text;
begin
  if coalesce(p->>'website','') <> '' then return jsonb_build_object('ok', true); end if;   -- 스팸 함정
  if v_name = '' then raise exception '성함(또는 별명)을 입력해 주세요.'; end if;
  if v_content = '' then raise exception '기도제목을 입력해 주세요.'; end if;
  if not coalesce((p->>'consent')::boolean, false) or not coalesce((p->>'consent_sensitive')::boolean, false) then
    raise exception '개인정보 수집·이용과 민감정보 처리에 동의해 주셔야 보낼 수 있습니다.'; end if;
  if v_minor then v_phone := ''; elsif length(regexp_replace(v_phone, '\D', '', 'g')) < 9 then
    raise exception '연락처를 정확히 입력해 주세요.'; end if;

  if v_ip is not null then
    v_iph := _gd_hash(v_ip || _gd_set('salt'));
    if (select count(*) from gd_prayers where ip_hash = v_iph and created_at > now() - interval '10 minutes') >= 6 then
      raise exception '잠시 후 다시 보내 주세요.'; end if;
  end if;

  select coalesce(array_agg(c.name order by c.sort, c.id), '{}') into v_cats
    from gd_categories c where c.active and c.name in (select jsonb_array_elements_text(coalesce(p->'categories','[]')));
  v_cats := v_cats[1:2];
  if array_length(v_cats, 1) is null then v_cats := array['기타']; end if;

  -- 돌봄: 사용 중인 선택지만 받고, 처리 방식으로 바꿔서 판단합니다
  select coalesce(array_agg(o.code order by o.sort, o.id), '{}'), coalesce(array_agg(distinct o.base), '{}') into v_care, v_care_base
    from gd_options o where o.kind = 'care' and o.active and o.code in (select jsonb_array_elements_text(coalesce(p->'care','[]')));
  if array_length(v_care, 1) is null then
    select array[code], array[base] into v_care, v_care_base from gd_options where kind = 'care' and active and base = 'pray' order by sort, id limit 1;
    if v_care is null then v_care := array['pray']; v_care_base := array['pray']; end if;
  end if;

  -- 공유 범위: 고른 선택지의 처리 방식을 저장합니다 (열람 권한은 이 값으로만 정해집니다)
  select base into v_scope from gd_options where kind = 'scope' and active and code = p->>'scope';
  if v_scope is null then
    select base into v_scope from gd_options where kind = 'scope' and active order by sort, id limit 1;
  end if;
  v_scope := coalesce(v_scope, 'staff');

  begin v_date := nullif(p->>'important_date','')::date; exception when others then v_date := null; end;

  select * into v_parish from gd_parishes where code = p->>'parish' and active;
  v_crisis := v_content ~ '죽고\s*싶|자살|극단적\s*(선택|생각)|살고\s*싶지\s*않|살기\s*싫|사라지고\s*싶|자해|목숨을\s*끊|생을\s*마감';
  v_sit := _gd_situation(v_cats, v_care_base, v_content, v_date is not null, v_urgent, v_crisis);
  select * into r from gd_rules where situation = v_sit;
  if not found then select * into r from gd_rules where situation = '기도만'; end if;
  if r.first_days is not null then
    v_first := case when r.base = '중요한 날짜' and v_date is not null then v_date + r.first_days
                    else _gd_today() + case when r.base = '중요한 날짜' then 1 else r.first_days end end;
    if v_first < _gd_today() then v_first := _gd_today(); end if;
  end if;
  v_status := case when v_parish.id is null then 'new' else 'assigned' end;

  v_target := _gd_target(v_name, v_rel);
  v_title := case when v_rel <> '' then v_target || _gd_josa(v_target, '을') || ' 위한 말씀과 기도' else v_name || ' 님을 위한 말씀과 기도' end;
  v_card := _gd_card(v_cats, v_sit, v_target, v_title) || jsonb_build_object('care', r.message);
  v_receipt := encode(gen_random_bytes(16), 'hex');

  insert into gd_prayers(receipt_hash, parish_id, parish_choice, via_link, name, phone, is_minor, for_whom, relation, categories, content,
    important_date, care, contact_time, scope, urgent, crisis, situation, priority, status, first_due, next_due, card, ip_hash)
  values (_gd_hash(v_receipt), v_parish.id, coalesce(nullif(v_choice,''), v_parish.name, ''), coalesce((p->>'via_link')::boolean, false),
    v_name, v_phone, v_minor, case when v_rel <> '' then 'other' else 'self' end, v_rel, v_cats, v_content,
    v_date, v_care, v_time, v_scope, v_urgent, v_crisis, v_sit, r.priority, v_status, v_first, v_first, v_card, v_iph)
  returning id into v_id;
  insert into gd_events(prayer_id, kind, note) values (v_id, 'submit', v_sit || ' · ' || r.priority || coalesce(' · ' || v_parish.name, ' · 배정 대기'));
  perform _gd_notify(v_id, 'new');

  return jsonb_build_object('ok', true, 'receipt', v_receipt, 'card', v_card, 'parish', v_parish.name,
    'crisis', case when v_crisis then jsonb_build_object('message', _gd_set('crisis')) else null end);
end $$;

create or replace function gd_options_all(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  return _gd_options_json(false) || jsonb_build_object('categories',
    case when s.role in ('admin','super') then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'icon', c.icon, 'tag', c.tag, 'grp', c.grp,
        'mode', c.mode, 'dated', c.dated, 'special', c.special, 'sort', c.sort, 'active', c.active,
        'verses', (select count(*) from gd_verses v where v.category = c.name and v.active),
        'used', (select count(*) from gd_prayers p where c.name = any(p.categories))) order by c.sort, c.id) from gd_categories c), '[]')
    else '[]'::jsonb end);
end $$;

-- ───────────── 권한 ─────────────
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'gd\_%' or p.proname like '\_gd\_%') loop
    execute format('revoke all on function %s from public', f.sig);
    begin execute format('revoke all on function %s from anon, authenticated', f.sig); exception when undefined_object then null; end;
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('gd_public_config','gd_submit','gd_my','gd_my_update','gd_login','gd_me','gd_logout',
             'gd_list','gd_counts','gd_get','gd_pray','gd_set_status','gd_memo','gd_transfer','gd_assign','gd_stats','gd_export',
             'gd_staff_list','gd_staff_save','gd_staff_reset','gd_settings_get','gd_settings_save','gd_parish_save',
             'gd_options_all','gd_option_save','gd_option_delete','gd_category_save','gd_category_delete','gd_reorder',
             'gd_change_password') loop
    begin execute format('grant execute on function %s to anon, authenticated', f.sig); exception when undefined_object then null; end;
  end loop;
end $$;
