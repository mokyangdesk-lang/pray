/* 365 기도동행 · 목회자 앱 / 관리자 앱 (body data-mode 로 구분) */
(function () {
  'use strict';
  var $ = GD.$, $$ = GD.$$, el = GD.el;
  var MODE = document.body.dataset.mode;           // pastor | admin
  var TKEY = 'gd_staff_token';
  var token = GD.store.get(TKEY, null), me = null, view = null, refreshTimer = null;
  var app = $('#app');
  var params = new URLSearchParams(location.search);
  var CARE = { pray: '기도만', call: '전화 기도', meet: '만나서 기도', visit: '심방', team: '중보기도팀' };
  var SCOPE = { staff: '담당 목회자만', team: '중보기도팀과 함께', anon: '이름 없이 공유' };
  // 처리 방식 설명 (관리자 선택지 화면)
  var CARE_BASE = [['pray', '기도만 (따로 연락하지 않음)'], ['call', '전화 연락 (2일 안)'], ['meet', '만나서 기도 (3일 안 연락)'], ['visit', '심방 (3일 안 연락)'], ['team', '중보기도팀 함께']];
  var SCOPE_BASE = [['staff', '담당 목회자만 봄'], ['team', '중보기도팀도 봄 (이름 일부 가림)'], ['anon', '중보기도팀도 봄 (이름 숨김)']];
  var OPT = { care: [], scope: [], subscope: [] };      // 관리자가 정한 선택지 (숨긴 것 포함)
  function careOpt(c) { return (OPT.care || []).filter(function (x) { return x.code === c; })[0]; }
  function careLabel(c) { var o = careOpt(c); return o ? o.label : (CARE[c] || c); }
  function careBase(c) { var o = careOpt(c); return o ? o.base : c; }
  var SUB_BASE = [['open', '공개 — 중보기도팀원 모두 봄'], ['closed', '비공개 — 목회자 · 관리자 · 중보기도 임원만 봄']];
  // 공유 범위 + 공개 범위(하위 선택)를 한 줄로
  function scopeText(r) {
    var t = scopeLabel(r.scope), so = (OPT.subscope || []).filter(function (x) { return x.code === r.subscope; })[0];
    if (so) t += ' · ' + so.label; else if (r.restricted) t += ' · 비공개';
    return t;
  }
  function scopeLabel(b) { var l = OPT.scope || []; var o = l.filter(function (x) { return x.base === b && x.active; })[0] || l.filter(function (x) { return x.base === b; })[0]; return o ? o.label : (SCOPE[b] || b); }
  function loadOptions() { return call('gd_options_all').then(function (o) { OPT = o; return o; }).catch(function () { return OPT; }); }
  var ROLE = { super: '최고관리자', admin: '관리자', pastor: '교구 목회자', team: '중보기도팀원' };
  function isAdm(r) { return r === 'admin' || r === 'super'; }      // 관리자 화면을 쓰는 역할
  function isSuper() { return me && me.role === 'super'; }
  var STATUS = { new: '배정 대기', assigned: '배정', contacted: '연락 완료', closed: '종결' };
  var KIND = { submit: '접수', assign: '배정', prayed: '함께 기도', contacted: '연락', memo: '메모', status: '상태', transfer: '교구 변경 요청', member: '성도' };

  GD.registerSW();

  function dir() { return location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, ''); }
  function memberUrl(code) { return dir() + (code ? '?p=' + code : ''); }
  function staffUrl(role, name) { return dir() + (isAdm(role) ? 'admin.html' : 'pastor.html') + (name ? '?n=' + encodeURIComponent(name) : ''); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  function call(fn, args) {
    return GD.rpc(fn, Object.assign({ p_token: token }, args || {})).catch(function (e) { if (e.auth) logout(true); throw e; });
  }
  function logout(expired) {
    if (token && !expired) GD.rpc('gd_logout', { p_token: token }).catch(function () {});
    token = null; me = null; GD.store.del(TKEY); clearInterval(refreshTimer);
    loginView(expired ? '로그인이 끝났습니다. 다시 로그인해 주세요.' : '');
  }

  /* ───────── 로그인 ───────── */
  function loginView(msg) {
    app.innerHTML = '';
    var name = el('input', { class: 'input', id: 'lgName', maxlength: '30', autocomplete: 'username', value: params.get('n') || '' });
    name.setAttribute('maxlength', '80');
    var code = el('input', { class: 'input', id: 'lgCode', type: 'password', autocomplete: 'current-password', maxlength: '72' });
    var err = el('div', { class: 'err', hidden: !msg, text: msg || '' });
    var btn = el('button', { class: 'btn btn-primary', type: 'submit', text: '로그인' });
    var form = el('form', { class: 'panel login fade', novalidate: true, onsubmit: function (e) {
      e.preventDefault(); err.hidden = true;
      if (!name.value.trim() || code.value.length < 4) { err.textContent = '이름(또는 이메일)과 비밀번호를 입력해 주세요.'; err.hidden = false; return; }
      GD.busy(btn, true, ' 확인 중…');
      GD.rpc('gd_login', { p_name: name.value.trim(), p_code: code.value }).then(function (r) {
        GD.busy(btn, false);
        if (r.error) { err.textContent = r.error; err.hidden = false; return; }
        token = r.token; GD.store.set(TKEY, token); me = r.staff; enter();
      }).catch(function (e) { GD.busy(btn, false); err.textContent = e.message; err.hidden = false; });
    } }, [
      el('div', { class: 'hero', style: 'padding:4px 0 18px' }, [el('h1', { text: '365 기도동행' }), el('div', { class: 'sub', text: MODE === 'admin' ? '관리자' : '목회자' })]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', for: 'lgName', text: '이름 또는 이메일' }), name]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', for: 'lgCode', text: '비밀번호 (받은 8자리 코드)' }), code]),
      btn, err,
      el('p', { class: 'small muted center', style: 'margin-top:14px', text: '관리자에게 받은 이름과 코드(비밀번호)를 입력하세요. 한 번 로그인하면 이 기기에서는 계속 로그인됩니다.' })
    ]);
    app.appendChild(form);
    var ib = el('button', { class: 'btn btn-line', type: 'button', style: 'max-width:400px;margin:12px auto 0;display:flex', hidden: true, text: '＋ 홈 화면에 추가' });
    app.appendChild(ib); GD.Install.init(ib);
    if (!GD.configured()) { err.textContent = 'config.js 에 Supabase 주소와 키를 넣어 주세요.'; err.hidden = false; }
    (name.value ? code : name).focus();
  }

  var MINE = false;   // 관리자이면서 교구도 맡은 분이 목회자 화면을 볼 때 → 내 교구만
  function enter() {
    MINE = MODE === 'pastor' && me && isAdm(me.role) && (me.parishes || []).length > 0;
    if (MODE === 'admin' && !isAdm(me.role)) {
      app.innerHTML = '';
      app.appendChild(el('div', { class: 'panel login center' }, [
        el('p', { style: 'margin-bottom:12px', text: me.name + ' 님은 관리자 권한이 없습니다.' }),
        el('a', { class: 'btn btn-primary', href: 'pastor.html', text: '목회자 화면으로 가기' }),
        el('button', { class: 'btn btn-line', type: 'button', style: 'margin-top:8px', text: '로그아웃', onclick: function () { logout(); } })]));
      return;
    }
    shell(); loadOptions();
    if (MODE === 'admin') go(params.get('tab') || 'dash'); else go('new');
    clearInterval(refreshTimer);
    refreshTimer = setInterval(function () { if (!document.hidden && !$('.overlay')) refreshCounts(); }, 60000);
  }

  /* ───────── 틀 ───────── */
  var TABS_P = [['new', '새로 온'], ['active', '진행 중'], ['today', '오늘 연락'], ['closed', '종결']];
  var TABS_A = [['dash', '현황'], ['inbox', '배정 대기'], ['all', '전체'], ['staff', '사역자'], ['links', '교구 링크'], ['opts', '선택지'], ['settings', '설정']];
  function shell() {
    app.innerHTML = '';
    var ib = el('button', { class: 'icon-btn', type: 'button', hidden: true, text: '＋ 홈 화면' });
    app.appendChild(el('div', { class: 'top' }, [
      el('span', { class: 'brand', text: '기도동행 ' + (MODE === 'admin' ? '관리자' : '목회자') }),
      el('div', { class: 'actions' }, [ib,
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': '새로고침', text: '↻', onclick: function () { go(view); } }),
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': '메뉴', text: '⋯', onclick: menu })])]));
    GD.Install.init(ib);
    var who = me.name + (me.title ? ' ' + me.title + '님' : ' 님');
    var pnames = (me.parishes || []).map(function (p) { return p.name; }).join(' · ');
    var where = me.role === 'team' ? '중보기도팀' : !isAdm(me.role) ? pnames : MINE ? pnames + ' 담당' : '전체 교구' + (pnames ? ' (담당 ' + pnames + ')' : '');
    app.appendChild(el('div', { class: 'hero', style: 'padding:4px 0 16px;text-align:left' }, [
      el('div', { style: 'font-size:20px;font-weight:800', text: who }), el('div', { class: 'muted small', text: (me.church || '') + ' · ' + where })]));
    var tabs = el('div', { class: 'tabs' + (MODE === 'admin' ? ' seven' : ''), role: 'tablist', id: 'tabs' });
    (MODE === 'admin' ? TABS_A : TABS_P).forEach(function (t) {
      tabs.appendChild(el('button', { class: 'tab', role: 'tab', type: 'button', 'data-v': t[0], 'aria-selected': 'false', onclick: function () { go(t[0]); } },
        [t[1], el('span', { class: 'badge', 'data-c': t[0], hidden: true })]));
    });
    app.appendChild(tabs);
    app.appendChild(el('div', { id: 'pane' }));
    app.appendChild(el('div', { class: 'foot', html: '365 기도동행 · 만든 곳 <a href="https://mokyangdesk.com" target="_blank" rel="noopener">AI목양지원센터</a>' }));
  }
  function menu() {
    var body = el('div', {}, [
      el('dl', { class: 'kv' }, [el('dt', { text: '이름' }), el('dd', { text: me.name + ' ' + (me.title || '') }), el('dt', { text: '역할' }), el('dd', { text: ROLE[me.role] }),
        el('dt', { text: '담당' }), el('dd', { text: isAdm(me.role) ? '전체' + ((me.parishes || []).length ? ' · 담당 ' + me.parishes.map(function (p) { return p.name; }).join(', ') : '') : (me.parishes || []).map(function (p) { return p.name; }).join(', ') || '-' })]),
      isAdm(me.role) ? el('a', { class: 'btn btn-line', style: 'margin-bottom:8px', href: MODE === 'admin' ? 'pastor.html' : 'admin.html', text: MODE === 'admin' ? '목회자 화면 보기' : '관리자 화면으로 가기' }) : null,
      el('a', { class: 'btn btn-line', style: 'margin-bottom:8px', href: memberUrl(''), target: '_blank', rel: 'noopener', text: '성도 화면 열기' }),
      el('button', { class: 'btn btn-line', type: 'button', text: '비밀번호 바꾸기', onclick: pwForm })
    ]);
    GD.modal('메뉴', body, [el('button', { class: 'btn btn-danger', type: 'button', text: '로그아웃', onclick: function () { logout(); } })]);
  }
  function pwForm() {
    $$('.overlay').forEach(function (o) { o.close(); });
    var cur = el('input', { class: 'input', type: 'password', autocomplete: 'current-password', maxlength: '72' });
    var nw = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxlength: '72' });
    var nw2 = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxlength: '72' });
    var save = el('button', { type: 'button', class: 'btn btn-primary', text: '바꾸기' });
    var m = GD.modal('비밀번호 바꾸기', el('div', {}, [
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '지금 비밀번호 (또는 받은 코드)' }), cur]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '새 비밀번호 (8자 이상)' }), nw]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '새 비밀번호 한 번 더' }), nw2]),
      el('p', { class: 'small muted', text: '숫자만 이어진 비밀번호(12345678 등)는 쉽게 맞혀집니다. 글자와 숫자를 섞어 주세요. 바꾸면 다른 기기의 로그인은 풀립니다.' })]), [save]);
    save.addEventListener('click', function () {
      if (nw.value.length < 8) return GD.toast('새 비밀번호는 8자 이상으로 해 주세요');
      if (nw.value !== nw2.value) return GD.toast('새 비밀번호가 서로 다릅니다');
      if (/^(\d)\1+$|^0?123456789?0?$|^12345678$/.test(nw.value)) return GD.toast('너무 쉬운 비밀번호입니다');
      GD.busy(save, true);
      call('gd_change_password', { p_old: cur.value, p_new: nw.value }).then(function (r) {
        GD.busy(save, false);
        if (r.error) return GD.toast(r.error);
        m.close(); GD.toast('비밀번호를 바꿨습니다');
      }).catch(function (e) { GD.busy(save, false); GD.toast(e.message); });
    });
    cur.focus();
  }
  function setTab(v) { $$('#tabs .tab').forEach(function (t) { t.setAttribute('aria-selected', t.dataset.v === v ? 'true' : 'false'); }); }
  function refreshCounts() {
    return call('gd_counts', { f: MINE ? { mine: '1' } : {} }).then(function (c) {
      var map = MODE === 'admin' ? { inbox: c.inbox } : { new: c.new, active: c.active, today: c.today };
      $$('#tabs .badge').forEach(function (b) {
        var n = map[b.dataset.c]; b.hidden = !n; b.textContent = n || '';
        b.classList.toggle('red', (b.dataset.c === 'today' || b.dataset.c === 'inbox') && n > 0);
      });
      if (c.urgent && MODE === 'pastor') document.title = '(' + c.urgent + ') 기도동행 목회자';
    }).catch(function () {});
  }
  function pane() { return $('#pane'); }
  function loading() { pane().innerHTML = GD.skel(3); }
  function failPane(e) { pane().innerHTML = ''; pane().appendChild(el('div', { class: 'empty', text: e.message })); }

  function go(v) {
    view = v; setTab(v); refreshCounts();
    if (MODE === 'pastor') return listView({ view: v });
    ({ dash: dashView, inbox: function () { listView({ view: 'inbox' }); }, all: allView, staff: staffView, links: linksView, opts: function () { optsView(); }, settings: settingsView }[v] || dashView)();
  }

  /* ───────── 기도제목 목록 ───────── */
  function listView(filter, into) {
    var box = into || pane();
    if (!into) loading();
    return call('gd_list', { f: MINE ? Object.assign({ mine: '1' }, filter) : filter }).then(function (rows) {
      box.innerHTML = '';
      if (!rows.length) {
        var msg = { new: '새로 온 기도제목이 없습니다.', today: '오늘 연락할 기도제목이 없습니다.', inbox: '배정을 기다리는 기도제목이 없습니다.', closed: '종결된 기도제목이 없습니다.' }[filter.view] || '기도제목이 없습니다.';
        box.appendChild(el('div', { class: 'empty', text: msg })); return;
      }
      var list = el('div', { class: 'list' + (MODE === 'admin' ? ' cols' : '') });
      rows.forEach(function (r) { list.appendChild(itemEl(r, filter.view)); });
      box.appendChild(list);
    }).catch(failPane);
  }

  function tagsFor(r) {
    var t = [];
    if (r.crisis) t.push(['위기 표현', 'red']);
    if (r.urgent) t.push(['긴급 요청', 'red']);
    else if (r.priority === '높음') t.push(['높음', 'orange']);
    if (r.needs_review) t.push(['교구 변경 요청', 'orange']);
    if (MODE === 'admin' || (me.parishes || []).length > 1) t.push([r.parish || ('배정 대기' + (r.parish_choice ? ' · ' + r.parish_choice : '')), r.parish ? '' : 'orange']);
    (r.categories || []).forEach(function (c) { t.push([c, 'green']); });
    if (r.situation && ['기도만', '긴급', '위기'].indexOf(r.situation) < 0) t.push([r.situation, '']);
    if (r.status === 'contacted' || r.status === 'closed') t.push([STATUS[r.status], '']);
    if (r.next_due && r.status !== 'closed') t.push(['연락일 ' + GD.fmtDate(r.next_due), r.next_due <= today() ? 'red' : '']);
    if (r.restricted) t.push(['비공개', 'gold']);
    if (r.is_minor) t.push(['14세 미만', 'gold']);
    if (r.answered) t.push(['응답 감사', 'gold']);
    return el('div', { class: 'tags' }, t.map(function (x) { return el('span', { class: 'tag ' + x[1], text: x[0] }); }));
  }

  function prayBtn(r) {
    var b = el('button', { type: 'button', class: 'btn btn-line' + (r.prayed_today ? ' prayed' : ''), text: '🙏 ' + (r.prayed_today ? '기도함 ' : '기도 ') + (r.prayed_count || '') });
    b.addEventListener('click', function () {
      if (r.prayed_today) { GD.toast('오늘 이미 함께 기도했습니다'); return; }
      b.disabled = true;
      call('gd_pray', { p_id: r.id }).then(function (x) { r.prayed_today = true; r.prayed_count = x.prayed_count; b.classList.add('prayed'); b.textContent = '🙏 기도함 ' + x.prayed_count; b.disabled = false; GD.toast('함께 기도했습니다'); refreshCounts(); })
        .catch(function (e) { b.disabled = false; GD.toast(e.message); });
    });
    return b;
  }
  function smsBody(r) { return r.name + '님, ' + (me.church || '') + ' ' + me.name + ' ' + (me.title || '') + '입니다. 남겨 주신 기도제목으로 함께 기도하고 있습니다.'; }

  function itemEl(r, v) {
    var cls = 'item' + (r.status === 'closed' ? ' closed-row' : r.priority === '긴급' ? ' urgent-row' : r.priority === '높음' ? ' high-row' : '');
    var who = r.name + (r.relation ? ' · ' + r.relation + ' 위해' : '');
    var acts = el('div', { class: 'item-actions' });
    acts.appendChild(prayBtn(r));
    if (me.role !== 'team') {
      acts.appendChild(el('a', { class: 'btn btn-line', href: r.phone ? 'tel:' + r.phone.replace(/[^0-9+]/g, '') : '#', 'aria-disabled': !r.phone, style: r.phone ? '' : 'opacity:.4;pointer-events:none', text: '📞 전화' }));
      acts.appendChild(el('a', { class: 'btn btn-line', href: r.phone ? GD.smsLink(r.phone, smsBody(r)) : '#', style: r.phone ? '' : 'opacity:.4;pointer-events:none', text: '💬 문자' }));
    } else { acts.style.gridTemplateColumns = '1fr 1fr'; }
    acts.appendChild(el('button', { type: 'button', class: 'btn btn-primary', text: '자세히', onclick: function () { detail(r.id); } }));
    var item = el('div', { class: cls }, [
      el('div', { class: 'item-head' }, [el('span', { class: 'item-name', text: who }), el('span', { class: 'item-meta', text: GD.ago(r.created_at) })]),
      tagsFor(r), el('div', { class: 'item-text', text: r.content }), acts]);
    if (MODE === 'admin' && v === 'inbox') item.appendChild(assignRow(r, function () { item.remove(); refreshCounts(); }));
    return item;
  }

  function parishSelect(selected) {
    var s = el('select', { class: 'select' }, [el('option', { value: '', text: '교구 선택' })]);
    (me.all_parishes || []).filter(function (p) { return p.active; }).forEach(function (p) { s.appendChild(el('option', { value: p.id, text: p.name, selected: p.id === selected })); });
    return s;
  }
  function assignRow(r, done) {
    var s = parishSelect(null);
    var b = el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: '배정' });
    b.addEventListener('click', function () {
      if (!s.value) return GD.toast('교구를 골라 주세요');
      GD.busy(b, true);
      call('gd_assign', { p_id: r.id, p_parish: +s.value, p_note: '' }).then(function (x) { GD.toast(x.parish + '에 배정했습니다'); done && done(x); })
        .catch(function (e) { GD.busy(b, false); GD.toast(e.message); });
    });
    return el('div', { class: 'grid-2', style: 'margin-top:8px;grid-template-columns:1fr auto' }, [s, b]);
  }

  /* ───────── 자세히 ───────── */
  function detail(id) {
    call('gd_get', { p_id: id }).then(function (r) { openDetail(r); }).catch(function (e) { GD.toast(e.message); });
  }
  function openDetail(r) {
    var body = el('div');
    body.appendChild(tagsFor(r));
    var kv = el('dl', { class: 'kv' });
    function row(k, v, node) { if (!v && !node) return; kv.appendChild(el('dt', { text: k })); kv.appendChild(node ? el('dd', {}, [node]) : el('dd', { text: v })); }
    row('성함', r.name + (r.is_minor ? ' (14세 미만)' : ''));
    if (r.relation) row('기도 대상', r.relation);
    row('연락처', null, r.phone ? el('a', { href: 'tel:' + r.phone.replace(/[^0-9+]/g, ''), text: r.phone }) : el('span', { class: 'muted', text: me.role === 'team' ? '(중보기도팀에는 표시되지 않습니다)' : '없음' }));
    row('교구', (r.parish || '배정 대기') + (r.parish_choice && r.parish_choice !== r.parish ? ' (성도 선택: ' + r.parish_choice + ')' : ''));
    row('분야', (r.categories || []).join(', '));
    row('상황', r.situation + ' · ' + r.priority);
    if (r.important_date) row('중요한 날짜', r.important_date);
    row('원하는 돌봄', (r.care || []).map(careLabel).join(', '));
    if (r.contact_time && (r.care || []).some(function (c) { var b = careBase(c); return b === 'call' || b === 'meet' || b === 'visit'; })) row('연락 시간', r.contact_time);
    row('공유 범위', scopeText(r));
    row('접수', GD.fmtDate(r.created_at, true));
    row('상태', STATUS[r.status] + (r.last_contact ? ' · 마지막 연락 ' + GD.fmtDate(r.last_contact) : '') + (r.next_due && r.status !== 'closed' ? ' · 다음 연락 ' + GD.fmtDate(r.next_due) : ''));
    row('함께 기도', (r.prayed_count || 0) + '번');
    body.appendChild(kv);
    body.appendChild(el('div', { class: 'section-title', text: '기도제목' }));
    body.appendChild(el('div', { class: 'panel', style: 'white-space:pre-wrap;margin-bottom:0', text: r.content }));
    if (r.member_note) { body.appendChild(el('div', { class: 'section-title', text: '성도가 전한 응답' })); body.appendChild(el('div', { class: 'note ok', text: r.member_note })); }

    var foot = [];
    if (me.role !== 'team' && !r.purged) {
      var memo = el('textarea', { class: 'textarea', style: 'min-height:84px', maxlength: '1000', placeholder: '통화 내용, 심방 일정 등을 적어 두세요' });
      var mb = el('button', { type: 'button', class: 'btn btn-line btn-sm', style: 'margin-top:8px', text: '메모 저장' });
      mb.addEventListener('click', function () {
        if (!memo.value.trim()) return;
        GD.busy(mb, true);
        call('gd_memo', { p_id: r.id, p_note: memo.value }).then(function (x) { m.close(); openDetail(x); GD.toast('메모를 저장했습니다'); }).catch(function (e) { GD.busy(mb, false); GD.toast(e.message); });
      });
      body.appendChild(el('div', { class: 'section-title', text: '메모' })); body.appendChild(memo); body.appendChild(mb);

      if (MODE === 'admin') {
        body.appendChild(el('div', { class: 'section-title', text: '교구 배정' }));
        body.appendChild(assignRow(r, function (x) { m.close(); openDetail(x); refresh(); }));
      }
      if (r.status !== 'closed') {
        foot.push(el('button', { type: 'button', class: 'btn btn-primary', text: '연락 완료', onclick: function () { setStatus(r, 'contacted'); } }));
        foot.push(el('button', { type: 'button', class: 'btn btn-line', text: '종결', onclick: function () { setStatus(r, 'closed'); } }));
      } else {
        foot.push(el('button', { type: 'button', class: 'btn btn-line', text: '다시 진행', onclick: function () { setStatus(r, 'reopen'); } }));
      }
      if (MODE === 'pastor' && (me.role === 'pastor' || MINE) && r.parish_id) {
        foot.push(el('button', { type: 'button', class: 'btn btn-soft', text: '교구 변경', onclick: function () { transfer(r); } }));
      }
    }
    if (me.role !== 'team' && r.events && r.events.length) {
      body.appendChild(el('div', { class: 'section-title', text: '돌봄 기록' }));
      var tl = el('ul', { class: 'timeline' });
      r.events.forEach(function (e) {
        tl.appendChild(el('li', {}, [el('span', { class: 'when', text: GD.fmtDate(e.at, true) }), el('b', { text: (KIND[e.kind] || e.kind) }), (e.who ? ' · ' + e.who : ''), e.note ? el('div', { class: 'muted', text: e.note }) : null]));
      });
      body.appendChild(tl);
    }
    var m = GD.modal(r.name + (r.relation ? ' · ' + r.relation : ''), body, foot);
  }
  function refresh() { go(view); }
  function setStatus(r, st) {
    var label = { contacted: '연락 완료로 표시할까요?', closed: '이 기도제목을 종결할까요?', reopen: '다시 진행할까요?' }[st];
    var note = el('input', { class: 'input', maxlength: '200', placeholder: st === 'contacted' ? '예: 전화로 함께 기도함' : '메모 (선택)' });
    var mm = GD.modal(label, el('div', {}, [st === 'contacted' ? el('p', { class: 'muted small', style: 'margin-bottom:8px', text: '연락기준에 따라 다음 연락일이 자동으로 잡힙니다.' }) : null, st === 'reopen' ? null : note]), [
      el('button', { type: 'button', class: 'btn btn-line', text: '취소', onclick: function () { mm.close(); } }),
      el('button', { type: 'button', class: 'btn btn-primary', text: '확인', onclick: function () {
        call('gd_set_status', { p_id: r.id, p_status: st, p_note: note.value }).then(function (x) {
          $$('.overlay').forEach(function (o) { o.close(); }); GD.toast({ contacted: '연락 완료로 표시했습니다', closed: '종결했습니다', reopen: '다시 진행합니다' }[st]); refresh();
        }).catch(function (e) { GD.toast(e.message); });
      } })]);
  }
  function transfer(r) {
    var note = el('input', { class: 'input', maxlength: '200', placeholder: '예: 6교구 성도입니다' });
    var mm = GD.modal('우리 교구가 아닌가요?', el('div', {}, [el('p', { class: 'muted small', style: 'margin-bottom:8px', text: '관리자의 배정 대기함으로 돌아가고, 관리자가 맞는 교구로 다시 배정합니다.' }), note]), [
      el('button', { type: 'button', class: 'btn btn-line', text: '취소', onclick: function () { mm.close(); } }),
      el('button', { type: 'button', class: 'btn btn-primary', text: '요청하기', onclick: function () {
        call('gd_transfer', { p_id: r.id, p_note: note.value }).then(function () { $$('.overlay').forEach(function (o) { o.close(); }); GD.toast('관리자에게 넘겼습니다'); refresh(); }).catch(function (e) { GD.toast(e.message); });
      } })]);
  }

  /* ───────── 관리자: 현황 ───────── */
  function dashView() {
    loading();
    call('gd_stats').then(function (s) {
      var p = pane(); p.innerHTML = '';
      var tiles = el('div', { class: 'tiles' });
      [['진행 중인 기도제목', s.open], ['배정 대기', s.inbox, s.inbox > 0], ['긴급·높음', s.urgent, s.urgent > 0], ['연락일 지남', s.overdue, s.overdue > 0],
       ['3일째 확인 없음', s.stale, s.stale > 0], ['최근 30일 접수', s.month], ['응답 감사', s.answered], ['함께 기도', s.prayed]].forEach(function (t) {
        tiles.appendChild(el('div', { class: 'tile' + (t[2] ? ' alert' : '') }, [el('div', { class: 'k', text: t[0] }), el('div', { class: 'v', text: String(t[1] || 0) })]));
      });
      p.appendChild(tiles);
      p.appendChild(el('div', { class: 'section-title', text: '교구별' }));
      var tb = el('table', { class: 'table' }, [el('thead', {}, [el('tr', {}, ['교구', '진행 중', '오늘 연락', '30일 접수', '종결'].map(function (h, i) { return el('th', { class: i ? 'num' : '', text: h }); }))])]);
      var body = el('tbody');
      (s.by_parish || []).forEach(function (r) { body.appendChild(el('tr', {}, [el('td', { text: r.name }), el('td', { class: 'num', text: r.open }), el('td', { class: 'num', text: r.today }), el('td', { class: 'num', text: r.month }), el('td', { class: 'num', text: r.closed })])); });
      tb.appendChild(body); p.appendChild(tb);
      if ((s.by_category || []).length) {
        p.appendChild(el('div', { class: 'section-title', text: '최근 90일 분야' }));
        var max = Math.max.apply(null, s.by_category.map(function (c) { return c.n; }));
        var ct = el('table', { class: 'table' }); var cb = el('tbody');
        s.by_category.forEach(function (c) { cb.appendChild(el('tr', {}, [el('td', { style: 'width:38%', text: c.name }), el('td', {}, [el('div', { class: 'bar', style: 'width:' + Math.max(4, c.n / max * 100) + '%' })]), el('td', { class: 'num', style: 'width:56px', text: c.n })])); });
        ct.appendChild(cb); p.appendChild(ct);
      }
    }).catch(failPane);
  }

  /* ───────── 관리자: 전체 ───────── */
  function allView() {
    var p = pane(); p.innerHTML = '';
    var ps = parishSelect(null); ps.options[0].textContent = '모든 교구';
    var st = el('select', { class: 'select' }, [['', '모든 상태'], ['new', '배정 대기'], ['assigned', '배정'], ['contacted', '연락 완료'], ['closed', '종결']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
    var q = el('input', { class: 'input q', type: 'search', placeholder: '이름·내용 검색' });
    var out = el('div');
    var run = function () { out.innerHTML = GD.skel(3); listView({ view: 'all', parish_id: ps.value, status: st.value, q: q.value.trim() }, out); };
    ps.onchange = run; st.onchange = run; var t; q.oninput = function () { clearTimeout(t); t = setTimeout(run, 350); };
    var cur = function () { return { view: 'all', parish_id: ps.value, status: st.value, q: q.value.trim(), limit: 3000 }; };
    var what = function () { return [ps.options[ps.selectedIndex].text, st.options[st.selectedIndex].text].concat(q.value.trim() ? ['검색: ' + q.value.trim()] : []).join(' · '); };
    var xb = el('button', { type: 'button', class: 'btn btn-line btn-sm', text: '엑셀로 받기', onclick: function () { exportList('xlsx', cur(), what(), xb); } });
    var pb = el('button', { type: 'button', class: 'btn btn-line btn-sm', text: '인쇄 · PDF', onclick: function () { exportList('print', cur(), what(), pb); } });
    p.appendChild(el('div', { class: 'toolbar' }, [ps, st, q]));
    p.appendChild(el('div', { class: 'grid-2 export-bar' }, [xb, pb]));
    p.appendChild(out); run();
  }

  /* ───────── 내보내기: 엑셀 · 인쇄(PDF) ───────── */
  function exportList(kind, f, what, btn) {
    if (!window.GDX) return GD.toast('잠시 뒤 다시 눌러 주세요');
    var label = btn.textContent; btn.disabled = true; btn.textContent = '준비 중…';
    var p2 = function (n) { return ('0' + n).slice(-2); };
    var full = function (v) { var d = new Date(v); return isNaN(d) ? String(v || '') : d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
    var uniq = function (a) { var o = []; a.forEach(function (v) { if (v && o.indexOf(v) < 0 && !(v === '긴급 요청' && o.indexOf('긴급') >= 0)) o.push(v); }); return o; };
    var stamp = function () { var d = new Date(); return today() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); };
    call('gd_list', { f: f }).then(function (rows) {
      if (!rows.length) return GD.toast('내보낼 기도제목이 없습니다');
      var fields = rows.map(function (r) {
        return {
          at: full(r.created_at), parish: r.parish || ('배정 대기' + (r.parish_choice ? ' (' + r.parish_choice + ')' : '')),
          name: r.purged ? '(삭제됨)' : r.name + (r.is_minor ? ' (14세 미만)' : ''), phone: r.purged ? '' : (r.phone || ''), rel: r.relation || '',
          cat: (r.categories || []).join(', '), content: r.purged ? '(보관 기간이 지나 내용이 삭제되었습니다)' : (r.content || ''),
          sit: uniq([r.situation, r.priority, r.urgent ? '긴급 요청' : '', r.crisis ? '위기 표현' : '']).join(' · '), date: r.important_date || '',
          care: (r.care || []).map(careLabel).join(', '), scope: scopeText(r), status: STATUS[r.status] || r.status,
          last: r.last_contact ? full(r.last_contact).slice(0, 10) : '', next: r.next_due && r.status !== 'closed' ? String(r.next_due).slice(0, 10) : '',
          prayed: r.prayed_count || 0, note: r.member_note || ''
        };
      });
      if (kind === 'xlsx') {
        var cols = [['접수', 16], ['교구', 11], ['성함', 12], ['연락처', 15], ['기도 대상', 10], ['분야', 16], ['기도제목', 60, 1], ['상황', 14], ['중요한 날짜', 12],
          ['원하는 돌봄', 22, 1], ['공유 범위', 14], ['상태', 10], ['마지막 연락', 12], ['다음 연락', 12], ['함께 기도', 9, 0, 1], ['성도가 전한 응답', 36, 1]]
          .map(function (c) { return { title: c[0], width: c[1], wrap: !!c[2], num: !!c[3] }; });
        var data = fields.map(function (r) { return [r.at, r.parish, r.name, r.phone, r.rel, r.cat, r.content, r.sit, r.date, r.care, r.scope, r.status, r.last, r.next, r.prayed, r.note]; });
        GDX.download(GDX.xlsx('기도제목', cols, data), '365기도동행_기도제목_' + today() + '.xlsx');
        GD.toast(rows.length + '건을 엑셀 파일로 받았습니다');
      } else {
        var e = GDX.esc;
        var h = '<div class="pr-head"><h1>365 기도동행 · 기도제목</h1><p>' + e(what) + ' · ' + rows.length + '건 · ' + e(stamp()) + ' 출력 · ' + e(me.name) + '</p></div>';
        fields.forEach(function (r, i) {
          h += '<section class="pr-item"><div class="pr-top"><b>' + (i + 1) + '. ' + e(r.name) + '</b><span>' + e(r.parish) + '</span><span>' + e(r.status) + '</span><span>' + e(r.at) + '</span></div>' +
            '<dl>' + [['연락처', r.phone], ['기도 대상', r.rel], ['분야', r.cat], ['상황', r.sit], ['중요한 날짜', r.date], ['원하는 돌봄', r.care], ['공유 범위', r.scope], ['연락', [r.last && '마지막 ' + r.last, r.next && '다음 ' + r.next].filter(Boolean).join(' · ')], ['함께 기도', r.prayed ? r.prayed + '번' : '']]
              .filter(function (k) { return k[1]; }).map(function (k) { return '<dt>' + e(k[0]) + '</dt><dd>' + e(k[1]) + '</dd>'; }).join('') + '</dl>' +
            '<div class="pr-content">' + e(r.content) + '</div>' + (r.note ? '<div class="pr-note">성도가 전한 응답 · ' + e(r.note) + '</div>' : '') + '</section>';
        });
        h += '<p class="pr-foot">성도의 개인정보와 기도제목이 담긴 문서입니다. 돌봄에만 쓰시고, 다 쓴 뒤에는 파기해 주세요.</p>';
        GDX.printHtml(h);
      }
    }).catch(function (err) { GD.toast(err.message); }).then(function () { btn.disabled = false; btn.textContent = label; });
  }

  /* ───────── 관리자: 사역자 ───────── */
  function staffView() {
    loading();
    call('gd_staff_list').then(function (rows) {
      var p = pane(); p.innerHTML = '';
      p.appendChild(el('div', { class: isSuper() ? 'grid-3' : 'grid-2', style: 'margin-bottom:12px' }, [
        el('button', { type: 'button', class: 'btn btn-primary', text: isSuper() ? '＋ 사역자' : '＋ 사역자 추가', onclick: function () { staffForm(null); } }),
        isSuper() ? el('button', { type: 'button', class: 'btn btn-primary', text: '＋ 관리자', onclick: adminForm }) : null,
        el('button', { type: 'button', class: 'btn btn-line', text: isSuper() ? '주소 복사' : '목회자 주소 복사', onclick: function () { GD.copy(staffUrl('pastor')); } })]));
      if (!isSuper()) p.appendChild(el('p', { class: 'small muted', style: 'margin:-4px 0 12px', text: '관리자 계정은 최고관리자만 추가하거나 고칠 수 있습니다.' }));
      var list = el('div', { class: 'list cols' });
      rows.forEach(function (s) {
        var locked = isAdm(s.role) && !isSuper();     // 일반 관리자는 관리자 계정을 고칠 수 없음
        var pn = (me.all_parishes || []).filter(function (x) { return (s.parish_ids || []).indexOf(x.id) >= 0; }).map(function (x) { return x.name; }).join(', ');
        list.appendChild(el('div', { class: 'item' + (s.active ? '' : ' closed-row') }, [
          el('div', { class: 'item-head' }, [el('span', { class: 'item-name', text: s.name + (s.title ? ' ' + s.title : '') + (s.me ? ' (나)' : '') }), el('span', { class: 'item-meta', text: s.last_login ? '최근 ' + GD.ago(s.last_login) : '로그인 전' })]),
          el('div', { class: 'tags' }, [el('span', { class: 'tag ' + (isAdm(s.role) ? 'gold' : 'green'), text: ROLE[s.role] }), s.role === 'team' && s.officer ? el('span', { class: 'tag gold', text: '임원' }) : null, pn ? el('span', { class: 'tag', text: pn }) : null, s.active ? null : el('span', { class: 'tag red', text: '사용 중지' })]),
          el('div', { class: 'small muted', style: 'margin-bottom:10px', text: [s.phone, s.email].filter(Boolean).join(' · ') || '연락처 없음' }),
          el('div', { class: 'grid-2' }, [
            el('button', { type: 'button', class: 'btn btn-line btn-sm', text: '수정', disabled: locked, onclick: function () { staffForm(s); } }),
            el('button', { type: 'button', class: 'btn btn-line btn-sm', text: '코드 재발급', disabled: locked || !s.active || s.me, onclick: function () { resetCode(s); } })])]));
      });
      p.appendChild(list);
    }).catch(failPane);
  }
  function staffForm(s) {
    var isNew = !s; s = s || { role: 'pastor', parish_ids: [], active: true };
    var f = {
      name: el('input', { class: 'input', maxlength: '30', value: s.name || '' }), title: el('input', { class: 'input', maxlength: '20', value: s.title || '', placeholder: '목사, 전도사, 권사 …' }),
      phone: el('input', { class: 'input', type: 'tel', maxlength: '20', value: s.phone || '', placeholder: '010-0000-0000' }), email: el('input', { class: 'input', type: 'email', maxlength: '80', value: s.email || '', placeholder: '알림 메일 (선택)' })
    };
    var role = s.role, pids = (s.parish_ids || []).slice(), active = s.active !== false;
    var roleOpts = isSuper() ? [['pastor', '교구 목회자'], ['team', '중보기도팀원'], ['admin', '관리자'], ['super', '최고관리자']] : [['pastor', '교구 목회자'], ['team', '중보기도팀원']];
    var roleBox = el('div', { class: 'choices' });
    roleOpts.forEach(function (r) {
      roleBox.appendChild(el('button', { type: 'button', class: 'choice', 'data-v': r[0], 'aria-pressed': role === r[0] ? 'true' : 'false', text: r[1], onclick: function () {
        role = r[0]; $$('.choice', roleBox).forEach(function (c) { c.setAttribute('aria-pressed', c.dataset.v === role ? 'true' : 'false'); }); parField.hidden = role === 'team'; offField.hidden = role !== 'team'; parLb.textContent = isAdm(role) ? PAR_ADMIN : PAR_PASTOR; pwField.hidden = isNew || !isAdm(role) || !!s.me;
      } }));
    });
    var parBox = el('div', { class: 'choices three' });
    (me.all_parishes || []).filter(function (p) { return p.active; }).forEach(function (p) {
      parBox.appendChild(el('button', { type: 'button', class: 'choice', 'aria-pressed': pids.indexOf(p.id) >= 0 ? 'true' : 'false', text: p.name, onclick: function () {
        var i = pids.indexOf(p.id); if (i >= 0) pids.splice(i, 1); else pids.push(p.id); this.setAttribute('aria-pressed', i >= 0 ? 'false' : 'true');
      } }));
    });
    var PAR_PASTOR = '담당 교구 (여러 개 가능)', PAR_ADMIN = '담당 교구 (교구도 함께 맡으면 선택)';
    var parLb = el('label', { class: 'lb', text: isAdm(role) ? PAR_ADMIN : PAR_PASTOR });
    var pw = el('input', { class: 'input', type: 'text', maxlength: '72', autocomplete: 'off', placeholder: '바꿀 때만 입력 (8자 이상)' });
    var pwField = el('div', { class: 'field', hidden: isNew || !isAdm(role) || s.me }, [el('label', { class: 'lb', text: '새 비밀번호 (선택)' }), pw]);
    var parField = el('div', { class: 'field', hidden: role === 'team' }, [parLb, parBox]);
    var off = el('input', { type: 'checkbox', checked: !!s.officer });
    var offField = el('div', { class: 'field', hidden: role !== 'team' }, [el('label', { class: 'check', style: 'margin:0' }, [off, '중보기도 임원 (「비공개」로 받은 기도제목도 봅니다)'])]);
    var act = el('label', { class: 'check', style: 'margin:0' }, [el('input', { type: 'checkbox', checked: active, onchange: function () { active = this.checked; } }), '사용 중 (끄면 바로 로그아웃되고 로그인할 수 없습니다)']);
    var body = el('div', {}, [
      el('div', { class: 'grid-2' }, [el('div', { class: 'field' }, [el('label', { class: 'lb', text: '이름' }), f.name]), el('div', { class: 'field' }, [el('label', { class: 'lb', text: '직분' }), f.title])]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '역할' }), roleBox]), parField, offField, pwField,
      el('div', { class: 'grid-2' }, [el('div', { class: 'field' }, [el('label', { class: 'lb', text: '휴대폰' }), f.phone]), el('div', { class: 'field' }, [el('label', { class: 'lb', text: '이메일' }), f.email])]),
      isNew ? el('p', { class: 'small muted', text: '저장하면 8자리 코드가 만들어지고, 문자로 바로 보낼 수 있습니다.' }) : act
    ]);
    var save = el('button', { type: 'button', class: 'btn btn-primary', text: isNew ? '저장하고 코드 만들기' : '저장' });
    var m = GD.modal(isNew ? '사역자 추가' : '사역자 수정', body, [save]);
    save.addEventListener('click', function () {
      GD.busy(save, true);
      call('gd_staff_save', { p: { id: s.id || '', name: f.name.value, title: f.title.value, role: role, parish_ids: role === 'team' ? [] : pids, phone: f.phone.value, email: f.email.value, active: active, password: pwField.hidden ? '' : pw.value } })
        .then(function (r) {
          var want = role === 'team' && off.checked;
          return (want !== !!s.officer || (isNew && want)) && r.id ? call('gd_staff_officer', { p_id: r.id, p_on: want }).then(function () { return r; }) : r;
        })
        .then(function (r) { m.close(); staffView(); if (r.code) codeModal({ name: f.name.value.trim(), title: f.title.value.trim(), role: role, phone: f.phone.value, email: f.email.value, parish_ids: pids }, r.code); else GD.toast('저장했습니다'); })
        .catch(function (e) { GD.busy(save, false); GD.toast(e.message); });
    });
  }
  // 최고관리자: 관리자 추가 (이름과 비밀번호만)
  function adminForm() {
    var nm = el('input', { class: 'input', maxlength: '30', autocomplete: 'off' });
    var pw = el('input', { class: 'input', type: 'text', maxlength: '72', autocomplete: 'off', placeholder: '8자 이상' });
    var role = 'admin';
    var roleBox = el('div', { class: 'choices' });
    [['admin', '관리자'], ['super', '최고관리자']].forEach(function (r) {
      roleBox.appendChild(el('button', { type: 'button', class: 'choice', 'data-v': r[0], 'aria-pressed': r[0] === role ? 'true' : 'false', text: r[1], onclick: function () {
        role = r[0]; $$('.choice', roleBox).forEach(function (c) { c.setAttribute('aria-pressed', c.dataset.v === role ? 'true' : 'false'); }); hint.textContent = HINT[role];
      } }));
    });
    var HINT = { admin: '관리자: 모든 교구의 기도제목을 보고 배정하며, 교구 목회자와 중보기도팀원을 추가할 수 있습니다.',
                 super: '최고관리자: 관리자가 하는 일에 더해 관리자 추가와 설정(긴급기도 칸 등)을 바꿀 수 있습니다.' };
    var hint = el('p', { class: 'small muted', style: 'margin:-6px 0 12px', text: HINT[role] });
    var save = el('button', { type: 'button', class: 'btn btn-primary', text: '추가하기' });
    var m = GD.modal('관리자 추가', el('div', {}, [
      el('div', { class: 'grid-2' }, [el('div', { class: 'field' }, [el('label', { class: 'lb', text: '이름' }), nm]), el('div', { class: 'field' }, [el('label', { class: 'lb', text: '비밀번호' }), pw])]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '권한' }), roleBox]), hint,
      el('p', { class: 'small muted', text: '이 이름과 비밀번호로 관리자 화면에 로그인합니다. 직분·연락처·담당 교구는 나중에 「수정」에서 넣을 수 있습니다.' })]), [save]);
    save.addEventListener('click', function () {
      if (!nm.value.trim()) return GD.toast('이름을 입력해 주세요');
      if (pw.value.length < 8) return GD.toast('비밀번호는 8자 이상으로 해 주세요');
      GD.busy(save, true);
      call('gd_staff_save', { p: { name: nm.value.trim(), role: role, password: pw.value } }).then(function () {
        m.close(); staffView(); codeModal({ name: nm.value.trim(), role: role, parish_ids: [] }, pw.value, true);
      }).catch(function (e) { GD.busy(save, false); GD.toast(e.message); });
    });
    nm.focus();
  }
  function resetCode(s) {
    var mm = GD.modal('코드를 새로 만들까요?', el('p', { text: s.name + ' 님의 기존 코드는 바로 쓸 수 없게 되고, 로그인된 기기도 모두 로그아웃됩니다.' }), [
      el('button', { type: 'button', class: 'btn btn-line', text: '취소', onclick: function () { mm.close(); } }),
      el('button', { type: 'button', class: 'btn btn-primary', text: '새 코드 만들기', onclick: function () { call('gd_staff_reset', { p_id: s.id }).then(function (r) { mm.close(); codeModal(s, r.code); }).catch(function (e) { GD.toast(e.message); }); } })]);
  }
  function codeModal(s, code, isPw) {
    var fmt = isPw ? code : code.slice(0, 4) + '-' + code.slice(4);
    var word = isPw ? '비밀번호' : '코드';
    var pn = (me.all_parishes || []).filter(function (x) { return (s.parish_ids || []).indexOf(x.id) >= 0; }).map(function (x) { return x.name; }).join(', ');
    var what = isAdm(s.role) ? (pn ? '관리자·' + pn + ' 목회자 페이지' : '관리자 페이지') : s.role === 'team' ? '중보기도팀 페이지' : (pn ? pn + ' ' : '') + '기도제목 페이지';
    var msg = '[365 기도동행] ' + s.name + (s.title ? ' ' + s.title : '') + '님, ' + what + ' 안내입니다.\n\n주소: ' + staffUrl(s.role) + (isAdm(s.role) && pn ? '\n목회자 화면(' + pn + '): ' + staffUrl('pastor') : '') + '\n이름: ' + s.name + '\n' + word + ': ' + fmt +
      '\n\n처음 한 번만 입력하면 계속 로그인됩니다. 홈 화면에 추가해 두시면 앱처럼 쓰실 수 있습니다. ' + word + '는 다른 분과 나누지 마세요.' +
      (isAdm(s.role) ? ' 로그인한 뒤 메뉴(⋯)에서 비밀번호를 바꿔 주세요.' : '');
    var body = el('div', {}, [
      el('p', { class: 'muted small', text: '이 ' + word + '는 지금 한 번만 보입니다. 문자나 메일로 바로 보내 주세요.' }),
      el('div', { class: 'code-big' + (isPw ? ' pw' : ''), text: fmt }),
      el('div', { class: 'consent', style: 'white-space:pre-wrap', text: msg })
    ]);
    GD.modal(s.name + ' 님 ' + word, body, [
      el('a', { class: 'btn btn-primary', href: GD.smsLink(s.phone || '', msg), text: '문자 보내기' }),
      el('a', { class: 'btn btn-line', href: 'mailto:' + encodeURIComponent(s.email || '') + '?subject=' + encodeURIComponent('[365 기도동행] ' + what + ' 안내') + '&body=' + encodeURIComponent(msg), text: '메일 보내기' }),
      el('button', { type: 'button', class: 'btn btn-line', text: '복사', onclick: function () { GD.copy(msg); } })]);
  }

  /* ───────── 관리자: 교구 링크 ───────── */
  function qrPng(url, label) {
    var q = GidoQR.encode(url), n = q.size + 8, scale = 12, W = n * scale, H = W + 90;
    var c = document.createElement('canvas'); c.width = W; c.height = H; var x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.fillStyle = '#1d1b17';
    for (var yy = 0; yy < q.size; yy++) for (var xx = 0; xx < q.size; xx++) if (q.modules[yy][xx]) x.fillRect((xx + 4) * scale, (yy + 4) * scale, scale, scale);
    x.textAlign = 'center'; x.font = '700 36px "Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif'; x.fillText(label, W / 2, W + 50);
    return c.toDataURL('image/png');
  }
  function linksView() {
    var p = pane(); p.innerHTML = '';
    p.appendChild(el('div', { class: 'note ok' }, [el('div', { html: '<b>교구별 링크를 교구 단톡방에 올려 주세요.</b>교구 링크로 들어온 기도제목은 관리자가 손대지 않아도 그 교구 목회자에게 바로 배정됩니다.' })]));
    var list = el('div', { class: 'list cols' });
    var all = [{ code: '', name: '전체 (교구 선택)', active: true }].concat(me.all_parishes || []);
    all.forEach(function (pa) {
      if (!pa.active) return;
      var url = memberUrl(pa.code);
      var label = pa.code ? '365 기도동행 · ' + pa.name : '365 기도동행';
      list.appendChild(el('div', { class: 'item' }, [el('div', { class: 'link-row' }, [
        el('div', { class: 'qr', html: GidoQR.svg(url, { border: 2 }) }),
        el('div', { style: 'flex:1;min-width:0' }, [el('div', { class: 'item-name', text: pa.name }), el('div', { class: 'url', text: url }),
          el('div', { class: 'grid-2' }, [
            el('button', { type: 'button', class: 'btn btn-line btn-sm', text: '링크 복사', onclick: function () { GD.copy(url); } }),
            el('button', { type: 'button', class: 'btn btn-line btn-sm', text: 'QR 저장', onclick: function () {
              var src = qrPng(url, label);
              GD.modal(pa.name + ' QR', el('div', { class: 'center' }, [el('img', { src: src, class: 'card-img', alt: label + ' QR' }), el('p', { class: 'small muted', text: '이미지를 길게 눌러 저장하세요' })]),
                [el('a', { class: 'btn btn-primary', href: src, download: 'QR_' + (pa.code || 'all') + '.png', text: '파일로 저장' })]);
            } })])])])]));
    });
    p.appendChild(list);
    p.appendChild(el('div', { class: 'section-title', text: '교구 관리 (성도 화면 「소속 교구」 목록)' }));
    var pl = me.all_parishes || [];
    var move = function (i, d) {
      var ids = pl.map(function (x) { return x.id; }), j = i + d;
      if (j < 0 || j >= ids.length) return;
      var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
      call('gd_parish_reorder', { p_ids: ids }).then(function (x) { me = x; linksView(); }).catch(function (e) { GD.toast(e.message); });
    };
    var list2 = el('div', { class: 'list' });
    pl.forEach(function (pa, i) {
      var tags = [[pa.code, '']];
      if (pa.youth) tags.push(['청소년', 'gold']);
      if (!pa.active) tags.unshift(['사용 중지', 'red']);
      list2.appendChild(el('div', { class: 'item' + (pa.active ? '' : ' off') }, [el('div', { class: 'opt-row' }, [
        el('div', { style: 'min-width:0' }, [
          el('div', { class: 'opt-name' }, [el('span', { class: 't', text: pa.name })]),
          el('div', { class: 'opt-sub' }, [el('div', { class: 'tags' }, tags.map(function (x) { return el('span', { class: 'tag ' + x[1], text: x[0] }); }))])]),
        el('div', { class: 'opt-tools' }, [
          el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '위로', text: '▲', disabled: i === 0, onclick: function () { move(i, -1); } }),
          el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '아래로', text: '▼', disabled: i === pl.length - 1, onclick: function () { move(i, 1); } }),
          el('button', { type: 'button', class: 'btn btn-line', text: '수정', onclick: function () { parishForm(pa); } }),
          el('button', { type: 'button', class: 'btn btn-soft', text: '지우기', onclick: function () { parishDelete(pa); } })])])]));
    });
    p.appendChild(list2);
    p.appendChild(el('button', { type: 'button', class: 'btn btn-line', style: 'margin-top:8px', text: '＋ 교구·부서 추가', onclick: function () { parishForm(null); } }));
    var exBox = el('div'); p.appendChild(exBox); extrasPanel(exBox);
  }

  function parishDelete(pa) {
    var mm = GD.modal('「' + pa.name + '」을(를) 지울까요?', el('p', { text: '이 교구로 들어온 기도제목이나 맡은 사역자가 있으면 지울 수 없습니다. 그럴 때는 「수정」에서 「사용」을 끄면 성도 화면 목록에서만 빠지고 기록은 그대로 남습니다.' }), [
      el('button', { type: 'button', class: 'btn btn-line', text: '취소', onclick: function () { mm.close(); } }),
      el('button', { type: 'button', class: 'btn btn-danger', text: '지우기', onclick: function () {
        call('gd_parish_delete', { p_id: pa.id }).then(function (x) { me = x; mm.close(); linksView(); GD.toast('지웠습니다'); }).catch(function (e) { GD.toast(e.message, 5000); });
      } })]);
  }

  // 목록 맨 아래 선택지 (처음 오셨어요 · 다른 교회 · 잘 모르겠어요) — 배정 대기로 들어옴
  function extrasPanel(box) {
    box.innerHTML = '';
    box.appendChild(el('div', { class: 'section-title', text: '목록 맨 아래 선택지' }));
    box.appendChild(el('p', { class: 'small muted', style: 'margin:-4px 0 10px', text: '교구 목록 아래에 붙는 선택지입니다. 이걸 고른 기도제목은 「배정 대기」로 들어오고, 관리자가 교구를 정해 줍니다. 짧은 이름은 관리자 화면에 「배정 대기 · 새가족」처럼 보입니다.' }));
    var list = el('div', { class: 'list' }); box.appendChild(list);
    list.innerHTML = GD.skel(2);
    call('gd_parish_extras').then(function (ex) {
      var rows = (ex || []).slice();
      var save = function (next, msg) {
        return call('gd_parish_extras_save', { p: next }).then(function () { extrasPanel(box); if (msg) GD.toast(msg); }).catch(function (e) { GD.toast(e.message); throw e; });
      };
      list.innerHTML = '';
      rows.forEach(function (o, i) {
        var mv = function (d) { var j = i + d; if (j < 0 || j >= rows.length) return; var n = rows.slice(); var t = n[i]; n[i] = n[j]; n[j] = t; save(n); };
        list.appendChild(el('div', { class: 'item' }, [el('div', { class: 'opt-row' }, [
          el('div', { style: 'min-width:0' }, [
            el('div', { class: 'opt-name' }, [el('span', { class: 't', text: o.label })]),
            el('div', { class: 'opt-sub' }, [el('div', { class: 'tags' }, [el('span', { class: 'tag green', text: '배정 대기 · ' + o.short })])])]),
          el('div', { class: 'opt-tools' }, [
            el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '위로', text: '▲', disabled: i === 0, onclick: function () { mv(-1); } }),
            el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '아래로', text: '▼', disabled: i === rows.length - 1, onclick: function () { mv(1); } }),
            el('button', { type: 'button', class: 'btn btn-line', text: '수정', onclick: function () { extraForm(rows, i, save); } }),
            el('button', { type: 'button', class: 'btn btn-soft', text: '지우기', onclick: function () { var n = rows.slice(); n.splice(i, 1); save(n, '지웠습니다'); } })])])]));
      });
      if (!rows.length) list.appendChild(el('div', { class: 'empty', text: '아래 선택지가 없습니다. 성도 화면에는 교구만 보입니다.' }));
      box.appendChild(el('button', { type: 'button', class: 'btn btn-line', style: 'margin-top:8px', text: '＋ 아래 선택지 추가', disabled: rows.length >= 8, onclick: function () { extraForm(rows, -1, save); } }));
    }).catch(function () {
      list.innerHTML = ''; list.appendChild(el('div', { class: 'note warn' }, [el('div', { html: '<b>데이터베이스 업데이트가 필요합니다</b>Supabase SQL Editor에서 7_parish.sql 을 한 번 실행해 주세요.' })]));
    });
  }
  function extraForm(rows, i, save) {
    var o = i >= 0 ? rows[i] : { label: '', short: '' };
    var lb = el('input', { class: 'input', maxlength: '20', value: o.label, placeholder: '예) 처음 오셨어요 (새가족)' });
    var sh = el('input', { class: 'input', maxlength: '12', value: o.short, placeholder: '예) 새가족 (비우면 보이는 이름)' });
    var btn = el('button', { type: 'button', class: 'btn btn-primary', text: '저장' });
    var m = GD.modal(i >= 0 ? '아래 선택지 수정' : '아래 선택지 추가', el('div', {}, [
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '보이는 이름 (성도 화면)' }), lb]),
      el('div', { class: 'field' }, [el('label', { class: 'lb', text: '짧은 이름 (관리자 화면)' }), sh])]), [btn]);
    btn.addEventListener('click', function () {
      if (!lb.value.trim()) return GD.toast('보이는 이름을 입력해 주세요');
      var n = rows.slice(), v = { label: lb.value.trim(), short: sh.value.trim() || lb.value.trim() };
      if (i >= 0) n[i] = v; else n.push(v);
      GD.busy(btn, true);
      save(n, '저장했습니다').then(function () { m.close(); }).catch(function () { GD.busy(btn, false); });
    });
  }
  function parishForm(pa) {
    pa = pa || { name: '', code: '', youth: false, active: true };
    var nm = el('input', { class: 'input', maxlength: '20', value: pa.name }), cd = el('input', { class: 'input', maxlength: '12', value: pa.code, placeholder: '영문 소문자·숫자 (예: p9)' });
    var y = el('input', { type: 'checkbox', checked: pa.youth }), a = el('input', { type: 'checkbox', checked: pa.active !== false });
    var m = GD.modal(pa.id ? '교구 수정' : '교구·부서 추가', el('div', {}, [
      el('div', { class: 'grid-2' }, [el('div', { class: 'field' }, [el('label', { class: 'lb', text: '이름' }), nm]), el('div', { class: 'field' }, [el('label', { class: 'lb', text: '링크 코드' }), cd])]),
      el('label', { class: 'check' }, [y, '청소년 부서 (만 14세 미만 확인)']), el('label', { class: 'check' }, [a, '사용']),
      pa.id ? el('p', { class: 'small muted', text: '링크 코드를 바꾸면 이미 나눠 준 교구 링크와 QR은 교구가 지정되지 않은 채로 열립니다.' }) : null]),
      [el('button', { type: 'button', class: 'btn btn-primary', text: '저장', onclick: function () {
        call('gd_parish_save', { p: { id: pa.id || '', name: nm.value, code: cd.value.trim().toLowerCase(), youth: y.checked, active: a.checked } })
          .then(function (x) { me = x; m.close(); linksView(); GD.toast('저장했습니다'); }).catch(function (e) { GD.toast(e.message); });
      } })]);
  }

  /* ───────── 관리자: 선택지 (돌봄 종류 · 공유 범위 · 기도 분야) ───────── */
  var GRP = [['삶', '삶의 자리'], ['믿음', '믿음의 자리'], ['함께', '함께 드리는 기도 · 감사']];
  var OPT_MAX = { care: 16, scope: 14, subscope: 24, cats: 10 };
  function baseName(kind, b) { var l = (kind === 'care' ? CARE_BASE : SCOPE_BASE).filter(function (x) { return x[0] === b; })[0]; return l ? l[1] : b; }

  function optsView(sub) {
    sub = sub || optsView.sub || 'care'; optsView.sub = sub;
    var p = pane(); p.innerHTML = '';
    var seg = el('div', { class: 'choices three seg' });
    [['care', '돌봄 종류'], ['scope', '공유 범위'], ['cats', '기도 분야']].forEach(function (t) {
      seg.appendChild(el('button', { type: 'button', class: 'choice', 'aria-pressed': t[0] === sub ? 'true' : 'false', text: t[1], onclick: function () { optsView(t[0]); } }));
    });
    p.appendChild(seg);
    var help = {
      care: '성도 앱 「어떤 돌봄을 원하시나요?」에 보이는 버튼입니다. 새 버튼을 넣을 때는 처리 방식을 고르면, 그에 맞춰 우선순위와 연락 기한이 자동으로 잡힙니다.',
      scope: '성도 앱 「기도제목 공유 범위」 버튼입니다. 누가 볼 수 있는지는 처리 방식으로만 정해지므로, 이름을 바꿔도 보안 규칙은 그대로입니다. 하나만 남기면 성도 화면에서 이 칸이 숨겨집니다. 칸마다 「＋ 공개 범위 추가」로 그 칸을 눌렀을 때 한 번 더 고를 선택지(공개 / 비공개)를 붙일 수 있습니다.',
      cats: '성도 앱 「기도 분야」 버튼입니다. 새 분야에 맞는 말씀이 아직 없으면 일반 말씀과 기도문으로 카드를 만듭니다.'
    }[sub];
    p.appendChild(el('div', { class: 'note ok' }, [el('div', { text: help })]));
    var box = el('div'); p.appendChild(box);
    box.innerHTML = GD.skel(3);
    loadOptions().then(function (o) {
      if (!o.care || !o.care.length && !o.scope.length) {
        box.innerHTML = ''; box.appendChild(el('div', { class: 'note warn' }, [el('div', { html: '<b>데이터베이스 업데이트가 필요합니다</b>Supabase SQL Editor에서 3_options.sql 을 한 번 실행해 주세요.' })])); return;
      }
      renderOpts(box, sub);
    });
  }

  function renderOpts(box, sub) {
    box.innerHTML = '';
    var rows = sub === 'cats' ? (OPT.categories || []) : (OPT[sub] || []);
    var list = el('div', { class: 'list' });
    rows.forEach(function (o, i) {
      var name = sub === 'cats' ? o.name : o.label;
      var tags = [];
      if (!o.active) tags.push(['숨김', 'red']);
      if (sub === 'cats') {
        tags.push([(GRP.filter(function (g) { return g[0] === o.grp; })[0] || ['', o.grp])[1], 'green']);
        if (o.mode === 'list') tags.push(['연락 없이 중보 목록', '']);
        if (o.dated) tags.push(['날짜 중요', '']);
        if (o.special) tags.push(['우선순위 자동 판단', 'gold']);
        tags.push([o.verses ? '말씀 ' + o.verses + '개' : '일반 말씀 사용', o.verses ? '' : 'orange']);
      } else {
        tags.push([baseName(sub, o.base), 'green']);
      }
      var move = function (d) {
        var ids = rows.map(function (x) { return x.id; }), j = i + d;
        if (j < 0 || j >= ids.length) return;
        var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
        call('gd_reorder', { p_kind: sub === 'cats' ? 'category' : sub, p_ids: ids }).then(function (x) { OPT = x; renderOpts(box, sub); }).catch(function (e) { GD.toast(e.message); });
      };
      var toggle = function () {
        var data = Object.assign({}, o, { active: !o.active });
        if (sub !== 'cats' && o.active && OPT[sub].filter(function (x) { return x.active; }).length <= 1 && sub === 'scope') {
          return GD.toast('공유 범위는 하나 이상 남겨 주세요');
        }
        saveOpt(sub, data).then(function () { renderOpts(box, sub); GD.toast(o.active ? '성도 화면에서 숨겼습니다' : '다시 보이게 했습니다'); });
      };
      list.appendChild(el('div', { class: 'item' + (o.active ? '' : ' off') }, [el('div', { class: 'opt-row' }, [
        el('div', { style: 'min-width:0' }, [
          el('div', { class: 'opt-name' }, [el('span', { class: 'ic', text: o.icon || '·' }), el('span', { class: 't', text: name })]),
          el('div', { class: 'opt-sub' }, [el('div', { class: 'tags' }, tags.map(function (x) { return el('span', { class: 'tag ' + x[1], text: x[0] }); }))])]),
        el('div', { class: 'opt-tools' }, [
          el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '위로', text: '▲', disabled: i === 0, onclick: function () { move(-1); } }),
          el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '아래로', text: '▼', disabled: i === rows.length - 1, onclick: function () { move(1); } }),
          el('button', { type: 'button', class: 'btn btn-line', text: '수정', onclick: function () { optForm(sub, o, box); } }),
          el('button', { type: 'button', class: 'btn ' + (o.active ? 'btn-soft' : 'btn-primary'), text: o.active ? '숨기기' : '보이기', onclick: toggle })])])]));
    });
    if (sub === 'scope') {   // 칸마다 하위 선택지(공개 범위)
      var items = $$('.item', list);
      rows.forEach(function (o, i) { if (o.base !== 'staff') items[i].after(subOpts(o, box)); });
    }
    if (!rows.length) list.appendChild(el('div', { class: 'empty', text: '선택지가 없습니다. 아래에서 추가해 주세요.' }));
    box.appendChild(list);
    box.appendChild(el('div', { class: 'grid-2', style: 'margin-top:12px' }, [
      el('button', { type: 'button', class: 'btn btn-primary', text: sub === 'cats' ? '＋ 분야 추가' : '＋ 선택지 추가', onclick: function () { optForm(sub, null, box); } }),
      el('a', { class: 'btn btn-line', href: memberUrl(''), target: '_blank', rel: 'noopener', text: '성도 화면에서 확인' })]));
  }

  // 공유 범위 한 칸 아래에 붙는 「공개 범위」 선택지 목록
  function subOpts(parent, box) {
    var subs = (OPT.subscope || []).filter(function (x) { return x.parent === parent.code; });
    var wrap = el('div', { class: 'sub-opts' });
    subs.forEach(function (o, i) {
      var move = function (d) {
        var ids = subs.map(function (x) { return x.id; }), j = i + d;
        if (j < 0 || j >= ids.length) return;
        var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
        call('gd_reorder', { p_kind: 'subscope', p_ids: ids }).then(function (x) { OPT = x; renderOpts(box, 'scope'); }).catch(function (e) { GD.toast(e.message); });
      };
      var toggle = function () {
        saveOpt('subscope', Object.assign({}, o, { active: !o.active })).then(function () { renderOpts(box, 'scope'); GD.toast(o.active ? '성도 화면에서 숨겼습니다' : '다시 보이게 했습니다'); });
      };
      var tags = [[o.base === 'closed' ? '비공개' : '공개', o.base === 'closed' ? 'gold' : 'green']];
      if (!o.active) tags.unshift(['숨김', 'red']);
      wrap.appendChild(el('div', { class: 'item' + (o.active ? '' : ' off') }, [el('div', { class: 'opt-row' }, [
        el('div', { style: 'min-width:0' }, [
          el('div', { class: 'opt-name' }, [el('span', { class: 'ic', text: '└' }), el('span', { class: 't', text: o.label })]),
          el('div', { class: 'opt-sub' }, [el('div', { class: 'tags' }, tags.map(function (x) { return el('span', { class: 'tag ' + x[1], text: x[0] }); }))])]),
        el('div', { class: 'opt-tools' }, [
          el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '위로', text: '▲', disabled: i === 0, onclick: function () { move(-1); } }),
          el('button', { type: 'button', class: 'btn btn-line', 'aria-label': '아래로', text: '▼', disabled: i === subs.length - 1, onclick: function () { move(1); } }),
          el('button', { type: 'button', class: 'btn btn-line', text: '수정', onclick: function () { optForm('subscope', o, box, parent); } }),
          el('button', { type: 'button', class: 'btn ' + (o.active ? 'btn-soft' : 'btn-primary'), text: o.active ? '숨기기' : '보이기', onclick: toggle })])])]));
    });
    wrap.appendChild(el('button', { type: 'button', class: 'btn btn-line btn-sm sub-add', text: '＋ 「' + parent.label + '」 공개 범위 추가', onclick: function () { optForm('subscope', null, box, parent); } }));
    return wrap;
  }

  function saveOpt(sub, d) {
    var req = sub === 'cats'
      ? call('gd_category_save', { p: { id: d.id || '', name: d.name, icon: d.icon, tag: d.tag, grp: d.grp, mode: d.mode, dated: d.dated, active: d.active } })
      : call('gd_option_save', { p: { id: d.id || '', kind: sub, label: d.label, icon: d.icon, base: d.base, active: d.active, parent: d.parent || '' } });
    return req.then(function (x) { OPT = x; return x; }).catch(function (e) { GD.toast(e.message); throw e; });
  }

  function optForm(sub, o, box, parentOpt) {
    var isNew = !o, isCat = sub === 'cats', isSub = sub === 'subscope', back = isSub ? 'scope' : sub;
    o = o || (isCat ? { name: '', icon: '', tag: '', grp: '삶', mode: 'care', dated: false, active: true } : { label: '', icon: '', base: sub === 'care' ? 'call' : isSub ? 'open' : 'staff', active: true });
    var max = OPT_MAX[sub];
    var icon = el('input', { class: 'input', maxlength: '4', value: o.icon || '', placeholder: '🙏', style: 'text-align:center' });
    var name = el('input', { class: 'input', maxlength: String(max), value: (isCat ? o.name : o.label) || '' });
    var len = el('span', { class: 'len' });
    var preview = el('button', { type: 'button', class: 'choice', 'aria-pressed': 'true', tabindex: '-1' });
    var pv = el('div', { class: 'choices ' + (isCat ? 'cats' : 'list') }, [preview]);
    if (isCat) pv.appendChild(el('button', { type: 'button', class: 'choice', tabindex: '-1', 'aria-pressed': 'false', html: '<span class="ic">📚</span>학업·시험' }));
    var paint = function () {
      len.textContent = name.value.length + ' / ' + max;
      preview.innerHTML = ''; preview.style.fontSize = '';
      if (icon.value.trim()) preview.appendChild(el('span', { class: 'ic', text: icon.value.trim() }));
      preview.appendChild(document.createTextNode(name.value.trim() || '보이는 이름'));
      GD.fit(pv);
    };
    icon.addEventListener('input', paint); name.addEventListener('input', paint);
    var act = el('input', { type: 'checkbox', checked: o.active !== false });
    var body = el('div', {}, [
      el('div', { class: 'grid-2', style: 'grid-template-columns:80px 1fr' }, [
        el('div', { class: 'field' }, [el('label', { class: 'lb', text: '아이콘' }), icon]),
        el('div', { class: 'field' }, [el('label', { class: 'lb' }, [isCat ? '분야 이름' : '보이는 이름', len]), name])])
    ]);
    var base, grp, tag, dated, listMode;
    if (isCat) {
      grp = el('select', { class: 'select' }, GRP.map(function (g) { return el('option', { value: g[0], text: g[1], selected: g[0] === o.grp }); }));
      tag = el('input', { class: 'input', maxlength: '30', value: o.tag || '', placeholder: '#길을_여시는_하나님' });
      dated = el('input', { type: 'checkbox', checked: !!o.dated });
      listMode = el('input', { type: 'checkbox', checked: o.mode === 'list' });
      body.appendChild(el('div', { class: 'grid-2' }, [el('div', { class: 'field' }, [el('label', { class: 'lb', text: '묶음' }), grp]), el('div', { class: 'field' }, [el('label', { class: 'lb', text: '말씀 카드 해시태그' }), tag])]));
      body.appendChild(el('label', { class: 'check' }, [dated, '날짜가 중요한 분야 (시험일·수술일처럼 그날을 앞두고 연락)']));
      body.appendChild(el('label', { class: 'check' }, [listMode, '개인 연락 없이 중보 목록으로만 (이 분야만 고르면 돌봄 칸이 숨겨집니다)']));
      if (!isNew) body.appendChild(el('p', { class: 'small muted', style: 'margin:-6px 0 12px', text: '이름을 바꾸면 이 분야의 말씀·기도문도 새 이름으로 따라갑니다. 이미 들어온 기도제목에는 예전 이름이 그대로 남습니다.' + (o.special ? ' 이 분야는 우선순위 자동 판단(수술·입원, 상실·애도, 감사)에 쓰이며, 이름을 바꿔도 판단은 그대로 됩니다.' : '') }));
    } else {
      base = el('select', { class: 'select' }, (sub === 'care' ? CARE_BASE : isSub ? SUB_BASE : SCOPE_BASE).map(function (b) { return el('option', { value: b[0], text: b[1], selected: b[0] === o.base }); }));
      body.appendChild(el('div', { class: 'field' }, [el('label', { class: 'lb', text: isSub ? '공개 방식' : '처리 방식' }), base]));
      body.appendChild(el('p', { class: 'small muted', style: 'margin:-6px 0 12px', text: isSub
        ? '「' + parentOpt.label + '」을(를) 누른 성도에게 한 번 더 보이는 선택지입니다. 비공개는 일반 중보기도팀원에게 보이지 않고, 담당 목회자·관리자·중보기도 임원만 봅니다. 맨 위 항목이 처음에 골라져 있습니다.'
        : sub === 'care'
        ? '처리 방식에 따라 우선순위와 첫 연락일이 정해집니다. 「기도만」 방식은 다른 돌봄과 함께 고를 수 없습니다.'
        : '누가 이 기도제목을 볼 수 있는지가 정해집니다. 중보기도팀에는 연락처가 보이지 않습니다.' }));
    }
    body.appendChild(el('label', { class: 'check' }, [act, '성도 화면에 보이기']));
    body.appendChild(el('div', { class: 'section-title', text: '성도 화면 미리보기' }));
    body.appendChild(pv);
    body.appendChild(el('p', { class: 'small muted', style: 'margin-top:8px', text: '버튼 칸에 맞게 글자 크기가 자동으로 맞춰집니다. 글자가 너무 작아 보이면 이름을 줄여 주세요.' }));

    var save = el('button', { type: 'button', class: 'btn btn-primary', text: '저장' });
    var foot = [save];
    if (!isNew) foot.unshift(el('button', { type: 'button', class: 'btn btn-danger', text: '지우기', onclick: function () { delOpt(sub, o, m, box); } }));
    var m = GD.modal(isSub ? (isNew ? '공개 범위 추가' : '공개 범위 수정') : isNew ? (isCat ? '분야 추가' : '선택지 추가') : (isCat ? '분야 수정' : '선택지 수정'), body, foot);
    paint();
    save.addEventListener('click', function () {
      if (!name.value.trim()) return GD.toast('이름을 입력해 주세요');
      var d = isCat
        ? { id: o.id, name: name.value.trim(), icon: icon.value.trim(), tag: tag.value.trim(), grp: grp.value, mode: listMode.checked ? 'list' : 'care', dated: dated.checked, active: act.checked }
        : { id: o.id, label: name.value.trim(), icon: icon.value.trim(), base: base.value, active: act.checked, parent: isSub ? parentOpt.code : '' };
      if (sub === 'scope' && !act.checked && OPT.scope.filter(function (x) { return x.active && x.id !== o.id; }).length === 0) return GD.toast('공유 범위는 하나 이상 남겨 주세요');
      GD.busy(save, true);
      saveOpt(sub, d).then(function () { m.close(); renderOpts(box, back); GD.toast('저장했습니다'); }).catch(function () { GD.busy(save, false); });
    });
  }

  function delOpt(sub, o, parent, box) {
    var nm = sub === 'cats' ? o.name : o.label;
    var mm = GD.modal('「' + nm + '」을(를) 지울까요?', el('p', { text: '이미 이 선택지로 들어온 기도제목이 있으면 지울 수 없습니다. 그럴 때는 「숨기기」를 쓰면 성도 화면에서만 보이지 않고 기록은 그대로 남습니다.' }), [
      el('button', { type: 'button', class: 'btn btn-line', text: '취소', onclick: function () { mm.close(); } }),
      el('button', { type: 'button', class: 'btn btn-danger', text: '지우기', onclick: function () {
        call(sub === 'cats' ? 'gd_category_delete' : 'gd_option_delete', { p_id: o.id }).then(function (x) { OPT = x; mm.close(); parent.close(); renderOpts(box, sub === 'subscope' ? 'scope' : sub); GD.toast('지웠습니다'); })
          .catch(function (e) { GD.toast(e.message, 4000); });
      } })]);
  }

  /* ───────── 관리자: 설정 ───────── */
  function settingsView() {
    loading();
    if (!isSuper()) { var p0 = pane(); p0.innerHTML = '';
      p0.appendChild(el('div', { class: 'note ok' }, [el('div', { html: '<b>설정은 최고관리자만 바꿀 수 있습니다.</b>교회 이름, 동의 문구, 긴급기도 칸 같은 설정을 바꾸려면 최고관리자에게 말씀해 주세요.' })]));
      p0.appendChild(backupPanel()); return; }
    call('gd_settings_get').then(function (s) {
      var p = pane(); p.innerHTML = '';
      // 긴급기도 칸 켜고 끄기 (바로 저장)
      var on = s.urgent_enabled !== '0';
      var sw = el('input', { type: 'checkbox', checked: on });
      var st = el('div', { class: 'small muted', text: '' });
      var paint = function () { st.textContent = sw.checked ? '지금 성도 화면에 보입니다.' : '지금 성도 화면에서 숨겨져 있습니다.'; };
      sw.addEventListener('change', function () {
        sw.disabled = true;
        call('gd_settings_save', { p: { urgent_enabled: sw.checked ? '1' : '0' } }).then(function () { sw.disabled = false; paint(); GD.toast(sw.checked ? '긴급기도 칸을 켰습니다' : '긴급기도 칸을 숨겼습니다'); })
          .catch(function (e) { sw.disabled = false; sw.checked = !sw.checked; paint(); GD.toast(e.message); });
      });
      paint();
      p.appendChild(el('div', { class: 'panel' }, [el('h2', { text: '성도 화면' }),
        el('label', { class: 'urgent toggle-row' }, [sw, el('span', { class: 'switch' }), el('span', { class: 'urgent-text' }, [el('b', { text: '「지금 급한 기도」 칸 보이기' }), st])]),
        el('p', { class: 'hint', style: 'margin-top:10px', text: '끄면 성도 화면에서 긴급 요청 칸이 사라지고, 들어오는 기도제목은 모두 일반 순서로 처리됩니다. 이미 들어온 긴급 요청은 그대로 남습니다.' })]));
      p.appendChild(tvPanel());
      var F = [
        ['church', '교회 이름', 'input'], ['title', '앱 제목', 'input'], ['subtitle', '제목 아래 문구', 'input'],
        ['consent', '개인정보 수집·이용 동의 문구', 'textarea'], ['consent_sensitive', '민감정보 처리 동의 문구', 'textarea'],
        ['crisis', '위기 상담 안내', 'input'], ['retention_days', '종결 후 보관 일수 (지나면 내용 자동 삭제)', 'input'],
        ['app_url', '앱 주소 (알림 메일에 들어갈 주소)', 'input'],
        ['notify_url', '알림 메일 연결 주소 (선택 · 설치 안내 참고)', 'input'], ['notify_secret', '알림 연결 비밀값', 'input']
      ];
      var inputs = {};
      var panel = el('div', { class: 'panel' });
      F.forEach(function (f) {
        var i = f[2] === 'textarea' ? el('textarea', { class: 'textarea' }) : el('input', { class: 'input' });
        i.value = s[f[0]] || ''; inputs[f[0]] = i;
        if (f[2] === 'textarea') { var fit = function () { i.style.height = 'auto'; i.style.height = (i.scrollHeight + 2) + 'px'; }; i.addEventListener('input', fit); setTimeout(fit, 0); }
        panel.appendChild(el('div', { class: 'field' }, [el('label', { class: 'lb', text: f[1] }), i]));
      });
      var lvl = el('select', { class: 'select' }, [el('option', { value: 'all', text: '새 기도제목마다' }), el('option', { value: 'high', text: '긴급·높음만' })]);
      lvl.value = s.notify_level || 'all'; inputs.notify_level = lvl;
      panel.appendChild(el('div', { class: 'field' }, [el('label', { class: 'lb', text: '알림 메일 보내는 때' }), lvl]));
      if (!inputs.app_url.value) inputs.app_url.value = dir();
      var save = el('button', { type: 'button', class: 'btn btn-primary', text: '설정 저장' });
      save.addEventListener('click', function () {
        var o = {}; Object.keys(inputs).forEach(function (k) { o[k] = inputs[k].value; });
        GD.busy(save, true);
        call('gd_settings_save', { p: o }).then(function () { GD.busy(save, false); GD.toast('저장했습니다'); }).catch(function (e) { GD.busy(save, false); GD.toast(e.message); });
      });
      panel.appendChild(save);
      p.appendChild(el('div', { class: 'section-title', text: '앱 문구 · 알림' }));
      p.appendChild(panel);
      p.appendChild(backupPanel());
    }).catch(failPane);
  }
  // TV 현황판: 로그인 없는 보기 전용 링크 (최고관리자만). 링크 주소는 만든 그때만 보입니다(서버에는 해시만 저장).
  function tvPanel() {
    var box = el('div', { class: 'panel' }, [el('h2', { text: 'TV 현황판' }),
      el('p', { class: 'hint', text: '사무실 TV, 담임목사님 휴대폰 등에서 링크만 열면 전체 현황(교구별 · 분야별 · 돌봄 점검 · 월별 추이)이 20초마다 넘어가며 보입니다. 보기만 할 수 있고, 기도 내용과 전화번호는 보이지 않습니다.' })]);
    var st = el('p', { class: 'small muted', text: '확인 중…' });
    var linkBox = el('div', { hidden: true });
    var names = el('input', { type: 'checkbox' });
    var mk = el('button', { type: 'button', class: 'btn btn-primary', text: '링크 만들기' });
    var off = el('button', { type: 'button', class: 'btn btn-line', text: '링크 끄기' });
    function status() {
      call('gd_tv_key_status').then(function (s) {
        st.textContent = s.on ? '링크가 켜져 있습니다 (만든 때: ' + s.at + '). 주소를 다시 보려면 새로 만들어야 하고, 그러면 이전 링크는 끊깁니다.' : '아직 켜진 링크가 없습니다.';
        mk.textContent = s.on ? '새로 만들기' : '링크 만들기'; off.disabled = !s.on; names.checked = !!s.show_names;
      }).catch(function (e) { st.textContent = e.message; });
    }
    function show(url) {
      linkBox.innerHTML = ''; linkBox.hidden = false;
      linkBox.appendChild(el('div', { class: 'note ok' }, [el('div', { html: '<b>새 TV 링크입니다.</b>이 주소는 지금만 보입니다. 복사해서 TV 브라우저나 담임목사님께 보내 주세요.' })]));
      linkBox.appendChild(el('div', { class: 'consent', style: 'word-break:break-all;user-select:all', text: url }));
      linkBox.appendChild(el('div', { class: 'grid-3', style: 'margin:8px 0 12px' }, [
        el('button', { type: 'button', class: 'btn btn-primary', text: '주소 복사', onclick: function () { GD.copy(url); } }),
        el('a', { class: 'btn btn-line', href: GD.smsLink('', '[365 기도동행] 중보기도 현황판 주소입니다.\n' + url + '\n보기 전용이며, 다른 분과 나누지 말아 주세요.'), text: '문자 보내기' }),
        el('a', { class: 'btn btn-line', href: url, target: '_blank', rel: 'noopener', text: '열어 보기' })]));
    }
    mk.addEventListener('click', function () {
      if (!off.disabled && !confirmNew) { confirmNew = true; mk.textContent = '한 번 더 누르면 이전 링크가 끊깁니다'; return; }
      confirmNew = false; GD.busy(mk, true);
      call('gd_tv_key_new').then(function (r) { GD.busy(mk, false); show(dir() + 'tv.html#k=' + r.key); status(); GD.toast('TV 링크를 만들었습니다'); })
        .catch(function (e) { GD.busy(mk, false); GD.toast(e.message); });
    });
    var confirmNew = false;
    off.addEventListener('click', function () {
      GD.busy(off, true);
      call('gd_tv_key_off').then(function () { GD.busy(off, false); linkBox.hidden = true; status(); GD.toast('TV 링크를 껐습니다'); })
        .catch(function (e) { GD.busy(off, false); GD.toast(e.message); });
    });
    names.addEventListener('change', function () {
      call('gd_tv_names', { p_show: names.checked }).then(function () { GD.toast(names.checked ? 'TV에 이름을 그대로 보입니다' : 'TV에 이름을 가려서 보입니다'); })
        .catch(function (e) { names.checked = !names.checked; GD.toast(e.message); });
    });
    box.appendChild(st); box.appendChild(linkBox);
    box.appendChild(el('div', { class: 'grid-2', style: 'margin-bottom:12px' }, [mk, off]));
    box.appendChild(el('label', { class: 'check', style: 'margin:0' }, [names, 'TV에 성도 이름 그대로 보이기 (끄면 "김○○"처럼 가려짐 · 「이름 없이」로 보낸 기도제목은 늘 가려짐)']));
    status();
    return box;
  }
  function backupPanel() {
      var d1 = el('input', { class: 'input', type: 'date' }), d2 = el('input', { class: 'input', type: 'date', value: today() });
      var dd = new Date(); dd.setDate(dd.getDate() - 30); d1.value = dd.toISOString().slice(0, 10);
      var exp = el('button', { type: 'button', class: 'btn btn-line', text: '엑셀(CSV) 내려받기' });
      exp.addEventListener('click', function () {
        GD.busy(exp, true);
        call('gd_export', { p_from: d1.value, p_to: d2.value }).then(function (rows) { GD.busy(exp, false); downloadCsv(rows, '기도동행_' + d1.value + '_' + d2.value + '.csv'); })
          .catch(function (e) { GD.busy(exp, false); GD.toast(e.message); });
      });
      return el('div', { class: 'panel' }, [el('h2', { text: '백업 · 내려받기' }), el('p', { class: 'hint', text: '정기적으로 내려받아 교회 드라이브에 보관하세요. 파일에는 개인정보가 들어 있으니 공유에 주의해 주세요.' }),
        el('div', { class: 'grid-2', style: 'margin-bottom:8px' }, [d1, d2]), exp]);
  }
  function downloadCsv(rows, name) {
    if (!rows.length) return GD.toast('해당 기간에 기도제목이 없습니다');
    var cols = Object.keys(rows[0]);
    var esc = function (v) { var s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    var csv = '﻿' + cols.map(esc).join(',') + '\n' + rows.map(function (r) { return cols.map(function (c) { return esc(r[c]); }).join(','); }).join('\n');
    var a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ───────── 시작 ───────── */
  if (!token) loginView();
  else GD.rpc('gd_me', { p_token: token }).then(function (m) { me = m; enter(); }).catch(function (e) { if (e.auth) logout(true); else { loginView(e.message); } });
})();
