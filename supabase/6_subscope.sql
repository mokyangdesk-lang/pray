-- 365 기도동행 v2.6 · 공유 범위 아래 「공개 범위」 한 번 더 고르기 · 중보기도 임원
-- 순서: 1_schema → 2_seed → 3_options → 4_admin → 5_tv → 6_subscope  (여러 번 실행해도 괜찮습니다)
--   · 공유 범위의 칸마다 하위 선택지(공개 / 비공개)를 관리자가 붙일 수 있습니다.
--   · 공개  = 중보기도팀원 모두 봄 (지금과 같음)
--   · 비공개 = 담당 목회자 · 관리자 · 중보기도 임원만 봄 (일반 중보기도팀원에게는 보이지 않음)

-- ───────────── 표 바꾸기 ─────────────
alter table gd_staff   add column if not exists officer boolean not null default false;     -- 중보기도 임원
alter table gd_prayers add column if not exists subscope text not null default '';          -- 고른 하위 선택지
alter table gd_prayers add column if not exists restricted boolean not null default false;  -- 비공개
alter table gd_options add column if not exists parent text not null default '';            -- 하위 선택지가 달린 공유 범위 칸(code)

do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'gd_options'::regclass and contype = 'c' loop
    execute format('alter table gd_options drop constraint %I', c.conname);
  end loop;
end $$;
alter table gd_options add constraint gd_options_kind_check check (kind in ('care','scope','subscope'));
alter table gd_options add constraint gd_options_base_check check (
      (kind = 'care' and base in ('pray','call','meet','visit','team'))
   or (kind = 'scope' and base in ('staff','team','anon'))
   or (kind = 'subscope' and base in ('open','closed') and parent <> ''));

-- 기본 하위 선택지: 「중보기도팀과 함께」 아래
insert into gd_options(kind, code, label, icon, base, sort, parent) values
  ('subscope', 'team_open',   '공개 (중보기도팀 매일기도)',      '', 'open',   1, 'team'),
  ('subscope', 'team_closed', '비공개 (목회자 및 중보기도 임원)', '', 'closed', 2, 'team')
on conflict (kind, code) do nothing;

-- ───────────── 누가 볼 수 있나 ─────────────
create or replace function _gd_can_see(s gd_staff, p gd_prayers) returns boolean language sql immutable as $$
  select case s.role
    when 'super' then true
    when 'admin' then true
    when 'pastor' then p.parish_id is not null and p.parish_id = any(s.parish_ids)
    when 'team' then p.scope in ('team','anon') and not p.purged and (not p.restricted or s.officer)
    else false end
$$;

-- ───────────── 선택지 목록 (하위 선택지 포함) ─────────────
create or replace function _gd_options_json(only_active boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'care',  coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'label', label, 'icon', icon, 'base', base, 'sort', sort, 'active', active) order by sort, id)
                       from gd_options where kind = 'care'  and (active or not only_active)), '[]'),
    'scope', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'label', label, 'icon', icon, 'base', base, 'sort', sort, 'active', active) order by sort, id)
                       from gd_options where kind = 'scope' and (active or not only_active)), '[]'),
    'subscope', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'label', label, 'icon', icon, 'base', base, 'parent', parent, 'sort', sort, 'active', active) order by sort, id)
                       from gd_options where kind = 'subscope' and (active or not only_active)), '[]'))
$$;

-- ───────────── 관리자: 선택지 저장 · 지우기 · 순서 ─────────────
create or replace function gd_option_save(p_token text, p jsonb) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); v_id int := nullif(p->>'id','')::int; v_kind text := p->>'kind';
  v_label text := _gd_clean(p->>'label', 24); v_icon text := _gd_clean(p->>'icon', 4); v_base text := p->>'base'; v_sort int;
  v_parent text := coalesce(p->>'parent', '');
begin
  perform _gd_require(s, array['admin']);
  if v_kind not in ('care','scope','subscope') then raise exception '알 수 없는 종류입니다.'; end if;
  if v_label = '' then raise exception '보이는 이름을 입력해 주세요.'; end if;
  if v_kind = 'care' and coalesce(v_base,'') not in ('pray','call','meet','visit','team') then raise exception '처리 방식을 골라 주세요.'; end if;
  if v_kind = 'scope' and coalesce(v_base,'') not in ('staff','team','anon') then raise exception '처리 방식을 골라 주세요.'; end if;
  if v_kind = 'subscope' then
    if coalesce(v_base,'') not in ('open','closed') then raise exception '공개 방식을 골라 주세요.'; end if;
    if v_id is not null then select parent into v_parent from gd_options where id = v_id and kind = 'subscope'; end if;
    if not exists(select 1 from gd_options where kind = 'scope' and code = v_parent) then raise exception '어느 공유 범위 칸의 선택지인지 알 수 없습니다.'; end if;
  else v_parent := ''; end if;
  if exists(select 1 from gd_options where kind = v_kind and parent = v_parent and label = v_label and id is distinct from v_id) then
    raise exception '같은 이름의 선택지가 이미 있습니다.'; end if;
  if v_id is null then
    select coalesce(max(sort), 0) + 1 into v_sort from gd_options where kind = v_kind and parent = v_parent;
    insert into gd_options(kind, code, label, icon, base, sort, active, parent)
    values (v_kind, 'tmp' || gen_random_uuid(), v_label, v_icon, v_base, v_sort, coalesce((p->>'active')::boolean, true), v_parent)
    returning id into v_id;
    update gd_options set code = 'c' || v_id where id = v_id;
  else
    update gd_options set label = v_label, icon = v_icon, base = v_base, active = coalesce((p->>'active')::boolean, active)
     where id = v_id and kind = v_kind;
    if not found then raise exception '찾을 수 없습니다.'; end if;
  end if;
  return gd_options_all(p_token);
end $$;

create or replace function gd_option_delete(p_token text, p_id int) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); o gd_options;
begin
  perform _gd_require(s, array['admin']);
  select * into o from gd_options where id = p_id;
  if not found then raise exception '찾을 수 없습니다.'; end if;
  if o.kind = 'care' and exists(select 1 from gd_prayers where o.code = any(care)) then
    raise exception '이미 이 선택지로 들어온 기도제목이 있어서 지울 수 없습니다. 「숨기기」를 써 주세요.'; end if;
  if o.kind = 'scope' then delete from gd_options where kind = 'subscope' and parent = o.code; end if;   -- 아래에 달린 선택지도 함께
  delete from gd_options where id = p_id;
  return gd_options_all(p_token);
end $$;

create or replace function gd_reorder(p_token text, p_kind text, p_ids int[]) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token); i int;
begin
  perform _gd_require(s, array['admin']);
  if p_kind not in ('care','scope','subscope','category') then raise exception '알 수 없는 종류입니다.'; end if;
  for i in 1 .. coalesce(array_length(p_ids, 1), 0) loop
    if p_kind = 'category' then update gd_categories set sort = i where id = p_ids[i];
    else update gd_options set sort = i where id = p_ids[i] and kind = p_kind; end if;
  end loop;
  return gd_options_all(p_token);
end $$;

-- ───────────── 관리자: 중보기도 임원 표시 ─────────────
create or replace function gd_staff_list(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'title', title, 'role', role,
     'parish_ids', to_jsonb(parish_ids), 'phone', phone, 'email', email, 'active', active, 'officer', officer, 'last_login', last_login,
     'me', id = s.id) order by active desc, case role when 'super' then 0 when 'admin' then 1 when 'pastor' then 2 else 3 end, name) from gd_staff), '[]');
end $$;

create or replace function gd_staff_officer(p_token text, p_id uuid, p_on boolean) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['admin']);
  update gd_staff set officer = coalesce(p_on, false) and role = 'team' where id = p_id;
  if not found then raise exception '찾을 수 없습니다.'; end if;
  return gd_staff_list(p_token);
end $$;

-- ───────────── 기도제목 한 줄 · 보내기 ─────────────
create or replace function _gd_row(s gd_staff, p gd_prayers) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare masked boolean := s.role = 'team'; nm text;
begin
  nm := case when not masked then p.name when p.scope = 'anon' then '익명' else left(p.name, 1) || repeat('○', greatest(char_length(p.name) - 1, 1)) end;
  return jsonb_build_object(
    'id', p.id, 'created_at', p.created_at, 'name', nm, 'phone', case when masked then '' else p.phone end,
    'is_minor', p.is_minor, 'relation', p.relation, 'parish_id', p.parish_id,
    'parish', (select name from gd_parishes where id = p.parish_id), 'parish_choice', p.parish_choice,
    'categories', p.categories, 'content', p.content, 'important_date', p.important_date, 'care', p.care,
    'contact_time', p.contact_time, 'scope', p.scope, 'subscope', p.subscope, 'restricted', p.restricted, 'urgent', p.urgent, 'crisis', p.crisis, 'situation', p.situation,
    'priority', p.priority, 'status', p.status, 'status_label', _gd_status_label(p.status), 'needs_review', p.needs_review,
    'next_due', p.next_due, 'last_contact', p.last_contact, 'prayed_count', p.prayed_count, 'answered', p.answered,
    'member_note', case when masked then '' else p.member_note end, 'purged', p.purged,
    'prayed_today', exists(select 1 from gd_events e where e.prayer_id = p.id and e.staff_id = s.id and e.kind = 'prayed'
                           and (e.created_at at time zone 'Asia/Seoul')::date = _gd_today()));
end $$;

create or replace function gd_submit(p jsonb) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v_name text := _gd_clean(p->>'name', 30);
  v_phone text := regexp_replace(_gd_clean(p->>'phone', 20), '[^0-9+\- ]', '', 'g');
  v_content text := _gd_clean(p->>'content', 2000);
  v_rel text := case when p->>'for_whom' = 'other' then _gd_clean(p->>'relation', 30) else '' end;
  v_minor boolean := coalesce((p->>'is_minor')::boolean, false);
  v_urgent boolean := coalesce((p->>'urgent')::boolean, false) and _gd_set('urgent_enabled') <> '0';  -- 긴급기도를 꺼 두면 무시
  v_scope text; v_scode text; v_sub gd_options; v_restricted boolean := false;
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
  select base, code into v_scope, v_scode from gd_options where kind = 'scope' and active and code = p->>'scope';
  if v_scope is null then
    select base, code into v_scope, v_scode from gd_options where kind = 'scope' and active order by sort, id limit 1;
  end if;
  v_scope := coalesce(v_scope, 'staff');
  -- 공개 범위(하위 선택): 고른 칸 아래의 선택지만 받고, 안 골랐으면 맨 위 항목
  if v_scode is not null then
    select * into v_sub from gd_options where kind = 'subscope' and active and parent = v_scode and code = p->>'subscope';
    if v_sub.id is null then
      select * into v_sub from gd_options where kind = 'subscope' and active and parent = v_scode order by sort, id limit 1;
    end if;
    v_restricted := coalesce(v_sub.base = 'closed', false) and v_scope <> 'staff';
  end if;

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
    important_date, care, contact_time, scope, subscope, restricted, urgent, crisis, situation, priority, status, first_due, next_due, card, ip_hash)
  values (_gd_hash(v_receipt), v_parish.id, coalesce(nullif(v_choice,''), v_parish.name, ''), coalesce((p->>'via_link')::boolean, false),
    v_name, v_phone, v_minor, case when v_rel <> '' then 'other' else 'self' end, v_rel, v_cats, v_content,
    v_date, v_care, v_time, v_scope, coalesce(v_sub.code, ''), v_restricted, v_urgent, v_crisis, v_sit, r.priority, v_status, v_first, v_first, v_card, v_iph)
  returning id into v_id;
  insert into gd_events(prayer_id, kind, note) values (v_id, 'submit', v_sit || ' · ' || r.priority || coalesce(' · ' || v_parish.name, ' · 배정 대기'));
  perform _gd_notify(v_id, 'new');

  return jsonb_build_object('ok', true, 'receipt', v_receipt, 'card', v_card, 'parish', v_parish.name,
    'crisis', case when v_crisis then jsonb_build_object('message', _gd_set('crisis')) else null end);
end $$;

grant execute on function gd_staff_officer(text, uuid, boolean) to anon, authenticated;
