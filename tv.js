/* 365 기도동행 · TV 현황판 (…/tv.html#k=열쇠)
   로그인 없이 링크만 열면 보입니다. 열쇠는 최고관리자가 「설정 › TV 현황판」에서 만들고, 새로 만들거나 끄면 이전 링크는 바로 끊깁니다.
   서버 함수 gd_tv_public()이 숫자와 돌봄 점검 명단만 보내고, 기도 내용·전화번호·메모는 보내지 않습니다.
   20초마다 화면을 넘기고, 3분마다 새 자료를 불러옵니다. 아무것도 고치거나 저장하지 않습니다. */
(function () {
  'use strict';
  var CFG = window.GD_CONFIG || {};
  var SLIDE_MS = 20000, DATA_MS = 3 * 60000, MAX_ROWS = 11, MAX_BARS = 11;
  var SLIDES = [['all', '전체 현황', '교구마다 진행 중인 기도제목과 최근 90일 기도 분야'], ['care', '돌봄 점검', '긴급 · 배정 대기 · 연락일 지남 · 3일째 확인 없음'], ['trend', '월별 추이', '최근 6개월 접수 · 응답 감사 · 함께 기도']];
  var FLAG = { urgent: '긴급', inbox: '배정 대기', overdue: '연락일 지남', stale: '확인 없음' };
  var key = (/[#&]k=([0-9a-f]{48})/i.exec(location.hash || '') || [])[1] || '';
  var data = null, error = '', slide = 0, fetchedAt = null, slideT = null;
  var root = document.getElementById('tv');

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function rpc(fn, args) {
    var k = CFG.SUPABASE_ANON_KEY || '', h = { 'Content-Type': 'application/json', apikey: k };
    if (/^eyJ/.test(k)) h.Authorization = 'Bearer ' + k;
    return fetch(String(CFG.SUPABASE_URL || '').replace(/\/$/, '') + '/rest/v1/rpc/' + fn, { method: 'POST', headers: h, body: JSON.stringify(args || {}), cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.message) || '오류'); return j; }); });
  }
  function clock() { var d = new Date(); return { date: (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + '일월화수목금토'[d.getDay()] + '요일', time: pad(d.getHours()) + ':' + pad(d.getMinutes()) }; }
  function stat(label, num, unit, sub, tone) {
    return '<div class="tv-stat ' + (tone || '') + '"><span class="tv-stat-label">' + esc(label) + '</span><b class="tv-stat-num">' + num + '<small>' + esc(unit) + '</small></b><span class="tv-stat-sub">' + (sub ? esc(sub) : '&nbsp;') + '</span></div>';
  }
  function bar(v, max, gold) { var p = max ? Math.round(v / max * 100) : 0; return '<div class="tv-bar' + (gold ? ' gold' : '') + '"><span style="width:' + Math.max(v ? 3 : 0, p) + '%"></span></div>'; }

  function slideAll(d) {
    var t = d.totals, ps = d.parishes || [], cats = (d.categories || []).slice(0, MAX_BARS);
    var pmax = Math.max.apply(null, ps.map(function (p) { return p.active; }).concat([1]));
    var cmax = Math.max.apply(null, cats.map(function (c) { return c.n; }).concat([1]));
    return '<div class="tv-row4">' + stat('진행 중인 기도제목', t.active, '건', '연락 완료 ' + t.contacted + '건') + stat('이번 달 접수', t.month_new, '건', '지금까지 모두 ' + t.all + '건') +
      stat('이번 달 함께 기도', d.month_prayed, '번', '목회자 · 중보기도팀') + stat('이번 달 응답 감사', d.month_answered, '건', '지금까지 ' + t.answered + '건', 'warn') + '</div>' +
      '<div class="tv-row2"><section class="tv-panel"><h3>교구별 진행 중</h3>' + (ps.length ? '<ul class="tv-bars fit">' + ps.map(function (p) {
        return '<li><span class="tv-name">' + esc(p.name) + '</span>' + bar(p.active, pmax) + '<b class="tv-num">' + p.active + '</b><span class="tv-sub' + (p.overdue ? ' bad' : '') + '">' + (p.overdue ? '연락일 지남 ' + p.overdue : '이번 달 ' + p.month) + '</span></li>';
      }).join('') + '</ul>' : '<p class="tv-empty">교구가 없습니다.</p>') + '</section>' +
      '<section class="tv-panel"><h3>기도 분야 (최근 90일)</h3>' + (cats.length ? '<ul class="tv-bars fit">' + cats.map(function (c) {
        return '<li><span class="tv-name">' + esc(c.name) + '</span>' + bar(c.n, cmax, true) + '<b class="tv-num">' + c.n + '</b><span class="tv-sub">건</span></li>';
      }).join('') + '</ul>' : '<p class="tv-empty">최근 90일 동안 들어온 기도제목이 없습니다.</p>') + '</section></div>';
  }
  function slideCare(d) {
    var t = d.totals, rows = d.care || [];
    return '<div class="tv-row4">' + stat('긴급 · 높음', t.urgent, '건', '바로 연락이 필요한 기도제목', t.urgent ? 'bad' : '') + stat('배정 대기', t.inbox, '건', '교구가 정해지지 않음', t.inbox ? 'warn' : '') +
      stat('연락일 지남', t.overdue, '건', '다음 연락일이 지났습니다', t.overdue ? 'bad' : '') + stat('3일째 확인 없음', t.stale, '건', '기도 · 연락 · 메모가 아직 없음', t.stale ? 'warn' : '') + '</div>' +
      '<section class="tv-panel" style="flex:1">' + (rows.length ? '<table class="tv-table"><colgroup><col style="width:16%"><col style="width:18%"><col style="width:20%"><col style="width:22%"><col style="width:12%"><col style="width:12%"></colgroup>' +
        '<thead><tr><th>표시</th><th>이름</th><th>교구</th><th>상황</th><th>접수</th><th>지연</th></tr></thead><tbody>' + rows.slice(0, MAX_ROWS).map(function (r) {
          return '<tr><td><span class="tv-chip ' + esc(r.flag) + '">' + esc(FLAG[r.flag] || '') + '</span></td><td class="tv-name">' + esc(r.name) + '</td><td>' + esc(r.parish) + '</td><td>' + esc(r.situation || '') +
            '</td><td class="num">' + (r.days ? r.days + '일째' : '오늘') + '</td><td class="num">' + (r.late ? r.late + '일' : '-') + '</td></tr>';
        }).join('') + '</tbody></table>' + (rows.length > MAX_ROWS ? '<p class="tv-note" style="margin-top:auto">외 ' + (rows.length - MAX_ROWS) + '건 · 자세한 내용은 관리자 화면에서 확인해 주세요</p>' : '')
        : '<div class="tv-center"><p>지금 점검할 기도제목이 없습니다.</p></div>') + '</section>';
  }
  function slideTrend(d) {
    var ms = d.months || [], max = Math.max.apply(null, ms.map(function (m) { return Math.max(m.new, m.answered); }).concat([1]));
    return '<section class="tv-panel" style="flex:1"><div class="tv-cols">' + ms.map(function (m) {
      var mm = Number(String(m.m).slice(5)), h = function (v) { return Math.round(v / max * 82); };
      return '<div class="tv-col"><div class="tv-col-bars"><div style="height:' + h(m.new) + '%"><b>' + m.new + '</b></div><div class="gold" style="height:' + h(m.answered) + '%"><b>' + m.answered + '</b></div></div>' +
        '<span class="tv-col-label">' + mm + '월</span><span class="tv-col-sub">함께 기도 ' + m.prayed + '번</span></div>';
    }).join('') + '</div><p class="tv-legend"><span><i></i>접수</span><span><i class="gold"></i>응답 감사</span></p></section>';
  }
  function body() {
    if (!key) return '<div class="tv-center"><p>TV 링크가 올바르지 않습니다.</p><p class="tv-note">최고관리자에게 「설정 › TV 현황판」의 링크를 받아 주세요.</p></div>';
    if (error) return '<div class="tv-center"><p>' + esc(error) + '</p><p class="tv-note">잠시 뒤 다시 불러옵니다.</p></div>';
    if (!data) return '<div class="tv-center"><p>불러오는 중…</p></div>';
    var k = SLIDES[slide][0];
    return k === 'all' ? slideAll(data) : k === 'care' ? slideCare(data) : slideTrend(data);
  }
  function paint(anim) {
    var c = clock(), inc = anim ? ' tv-in' : '', spent = Math.max(0, Date.now() - slideAt);
    root.innerHTML = '<header class="tv-top"><div class="tv-brand"><b>' + esc((data && data.title) || '365 기도동행') + '</b><small>' + esc((data && data.church) || '') + ' 중보기도 현황판</small></div>' +
      '<nav class="tv-tabs" aria-label="화면 고르기">' + SLIDES.map(function (s, i) { return '<button type="button" data-i="' + i + '" class="' + (i === slide ? 'on' : '') + '"' + (i === slide ? ' aria-current="true"' : '') + '>' + esc(s[1]) + '</button>'; }).join('') + '</nav>' +
      '<div class="tv-clock"><b id="tvTime">' + c.time + '</b><span id="tvDate">' + c.date + '</span></div></header>' +
      '<main class="tv-main"><div class="tv-head' + inc + '"><h1>' + esc(SLIDES[slide][1]) + '</h1><p>' + esc(SLIDES[slide][2]) + '</p></div>' +
      '<div class="tv-progress" aria-hidden="true"><span style="animation-duration:' + SLIDE_MS + 'ms;animation-delay:-' + spent + 'ms"></span></div><div class="tv-pane' + inc + '">' + body() + '</div></main>' +
      '<footer class="tv-foot"><span>' + (data && !data.show_names ? '이름은 가려서 보입니다 · ' : '') + '기도 내용과 전화번호는 보이지 않습니다</span><span>' +
      (fetchedAt ? '갱신 ' + pad(fetchedAt.getHours()) + ':' + pad(fetchedAt.getMinutes()) + ' · ' : '') + '만든 곳 AI목양지원센터</span></footer>';
    Array.prototype.forEach.call(root.querySelectorAll('[data-i]'), function (b) { b.onclick = function () { go(Number(b.getAttribute('data-i'))); }; });
  }
  var slideAt = Date.now(), fadeT = null;
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function go(i) {
    clearTimeout(slideT); clearTimeout(fadeT);
    var show = function () { slide = i; slideAt = Date.now(); paint(!calm); slideT = setTimeout(function () { go((slide + 1) % SLIDES.length); }, SLIDE_MS); };
    var parts = root.querySelectorAll('.tv-head, .tv-pane');
    if (calm || !data || !parts.length || i === slide) return show();
    Array.prototype.forEach.call(parts, function (p) { p.classList.remove('tv-in'); p.classList.add('tv-out'); });
    fadeT = setTimeout(show, 280);
  }
  function load() {
    if (!key) return paint();
    rpc('gd_tv_public', { k: key }).then(function (d) { data = d; error = ''; fetchedAt = new Date(); paint(); })
      .catch(function (e) { error = /NOT_ALLOWED/.test(e.message) ? '이 TV 링크는 꺼졌거나 바뀌었습니다. 최고관리자에게 새 링크를 받아 주세요.' : '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.'; paint(); });
  }
  setInterval(function () { var c = clock(), t = document.getElementById('tvTime'), d = document.getElementById('tvDate'); if (t) t.textContent = c.time; if (d) d.textContent = c.date; }, 15000);
  setInterval(load, DATA_MS);
  try { navigator.wakeLock && navigator.wakeLock.request('screen').catch(function () {}); } catch (_) {}
  go(0); load();
})();
