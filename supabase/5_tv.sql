-- 365 기도동행 v2.3 · TV 현황판 (로그인 없는 보기 전용 링크)
-- 순서: 1_schema.sql → 2_seed.sql → 3_options.sql → 4_admin.sql → 5_tv.sql  (여러 번 실행해도 괜찮습니다)
--
-- · 최고관리자가 설정에서 "TV 링크"를 만들면 …/tv.html#k=열쇠 주소가 나옵니다. 담임목사님 휴대폰, 사무실 TV에서 그대로 열면 됩니다.
-- · 열쇠는 주소의 # 뒤에 있어 GitHub 기록에 남지 않고, 서버에는 열쇠의 해시만 저장합니다. 새로 만들거나 끄면 이전 링크는 바로 끊깁니다.
-- · TV에는 숫자와 돌봄 점검 명단만 갑니다. 기도 내용·전화번호·메모는 서버가 아예 보내지 않습니다.
--   이름은 기본으로 "김○○"처럼 가려서 보내고, 최고관리자가 켜면 이름을 그대로 보냅니다. "이름 없이"로 보낸 기도제목은 언제나 이름을 보내지 않습니다.

insert into gd_settings(key, value) values ('tv_key_hash', ''), ('tv_key_at', ''), ('tv_show_names', '0')
on conflict (key) do nothing;

-- 이름 가리기: 첫 글자만 남기고 ○
create or replace function _gd_mask(n text) returns text language sql immutable as $$
  select case when coalesce(n, '') = '' then '' when char_length(n) = 1 then n
              else left(n, 1) || repeat('○', least(char_length(n) - 1, 3)) end
$$;

create or replace function gd_tv_key_new(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare s gd_staff := _gd_auth(p_token); k text := encode(gen_random_bytes(24), 'hex');
begin
  perform _gd_require(s, array['super']);
  update gd_settings set value = _gd_hash(k) where key = 'tv_key_hash';
  update gd_settings set value = to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') where key = 'tv_key_at';
  return jsonb_build_object('key', k);
end $$;

create or replace function gd_tv_key_off(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['super']);
  update gd_settings set value = '' where key in ('tv_key_hash', 'tv_key_at');
  return jsonb_build_object('ok', true);
end $$;

create or replace function gd_tv_key_status(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['super']);
  return jsonb_build_object('on', _gd_set('tv_key_hash') <> '', 'at', _gd_set('tv_key_at'), 'show_names', _gd_set('tv_show_names') = '1');
end $$;

create or replace function gd_tv_names(p_token text, p_show boolean) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['super']);
  update gd_settings set value = case when p_show then '1' else '0' end where key = 'tv_show_names';
  return jsonb_build_object('show_names', p_show);
end $$;

-- TV가 부르는 함수: 열쇠가 맞을 때만 요약을 돌려줍니다 (읽기만 하고 아무것도 바꾸지 않습니다)
create or replace function gd_tv_public(k text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare h text := _gd_set('tv_key_hash'); show boolean := _gd_set('tv_show_names') = '1';
  today date := _gd_today(); m0 date := date_trunc('month', _gd_today())::date;
begin
  if h = '' or coalesce(k, '') !~ '^[0-9a-f]{48}$' or _gd_hash(k) <> h then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'church', _gd_set('church'), 'title', _gd_set('title'), 'show_names', show, 'today', today,
    'totals', (select jsonb_build_object(
        'active', count(*) filter (where status <> 'closed'),
        'inbox', count(*) filter (where status <> 'closed' and parish_id is null),
        'urgent', count(*) filter (where status <> 'closed' and priority in ('긴급','높음')),
        'overdue', count(*) filter (where status <> 'closed' and next_due < today),
        'stale', count(*) filter (where status <> 'closed' and created_at < now() - interval '3 days'
                   and not exists(select 1 from gd_events e where e.prayer_id = p.id and e.kind in ('prayed','contacted','memo'))),
        'contacted', count(*) filter (where status = 'contacted'),
        'month_new', count(*) filter (where created_at >= m0),
        'answered', count(*) filter (where answered),
        'all', count(*)) from gd_prayers p),
    'month_prayed', (select count(*) from gd_events where kind = 'prayed' and created_at >= m0),
    'month_answered', (select count(*) from gd_events where kind = 'member' and note like '성도: 기도가 응답%' and created_at >= m0),
    'parishes', coalesce((select jsonb_agg(x order by sort) from (
        select pa.sort, jsonb_build_object('name', pa.name,
          'active', count(p.*) filter (where p.status <> 'closed'),
          'contacted', count(p.*) filter (where p.status = 'contacted'),
          'overdue', count(p.*) filter (where p.status <> 'closed' and p.next_due < today),
          'month', count(p.*) filter (where p.created_at >= m0)) x
        from gd_parishes pa left join gd_prayers p on p.parish_id = pa.id where pa.active group by pa.id) t), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('name', c, 'n', n) order by n desc, c) from (
        select unnest(categories) c, count(*) n from gd_prayers where created_at > now() - interval '90 days' group by 1) t), '[]'),
    'months', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(mo, 'YYYY-MM'),
          'new', (select count(*) from gd_prayers where created_at >= mo and created_at < mo + interval '1 month'),
          'answered', (select count(*) from gd_events where kind = 'member' and note like '성도: 기도가 응답%' and created_at >= mo and created_at < mo + interval '1 month'),
          'prayed', (select count(*) from gd_events where kind = 'prayed' and created_at >= mo and created_at < mo + interval '1 month'))
        order by mo) from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') mo), '[]'),
    -- 돌봄 점검: 긴급 · 배정 대기 · 연락일 지남 · 3일째 확인 없음 (내용·전화번호 없음)
    'care', coalesce((select jsonb_agg(x order by rk, created_at) from (
        select p.created_at,
          case when p.priority = '긴급' then 0 when p.parish_id is null then 1 when p.next_due < today then 2 else 3 end rk,
          jsonb_build_object(
            'name', case when p.scope = 'anon' or p.purged then '이름 없이' when show then p.name else _gd_mask(p.name) end,
            'parish', coalesce(pa.name, '배정 대기'),
            'situation', p.situation, 'priority', p.priority,
            'days', (today - (p.created_at at time zone 'Asia/Seoul')::date),
            'late', case when p.next_due < today then today - p.next_due else 0 end,
            'flag', case when p.priority = '긴급' then 'urgent' when p.parish_id is null then 'inbox'
                         when p.next_due < today then 'overdue' else 'stale' end) x
        from gd_prayers p left join gd_parishes pa on pa.id = p.parish_id
        where p.status <> 'closed' and (p.priority = '긴급' or p.parish_id is null or p.next_due < today
          or (p.created_at < now() - interval '3 days'
              and not exists(select 1 from gd_events e where e.prayer_id = p.id and e.kind in ('prayed','contacted','memo'))))
        order by 2, p.created_at limit 40) t), '[]'));
end $$;

-- 설정 읽기에서 열쇠 해시는 빼고 보냅니다
create or replace function gd_settings_get(p_token text) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare s gd_staff := _gd_auth(p_token);
begin
  perform _gd_require(s, array['super']);
  return (select jsonb_object_agg(key, value) from gd_settings where key not in ('salt','last_purge','tv_key_hash'));
end $$;

-- ───────────── 권한 ─────────────
revoke all on function _gd_mask(text) from public;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('gd_tv_key_new','gd_tv_key_off','gd_tv_key_status','gd_tv_names','gd_tv_public','gd_settings_get') loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
  begin execute 'revoke all on function _gd_mask(text) from anon, authenticated'; exception when undefined_object then null; end;
end $$;
