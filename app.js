// 화면. 계산은 lib.js, 서버·폰 저장은 api.js 가 맡고 여기는 그리기와 누름 처리만 함.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { createApi } from './api.js';
import * as L from './lib.js';

const DEMO = new URLSearchParams(location.search).has('demo');
const SITE = { gangnam: '강남맛집' };
const KIND = { visit: '방문형', delivery: '배송형', press: '기자단' };
const TONE = { waiting: '', need_reserve: 'amber', sms_sent: 'sky', confirmed: 'green', visited: 'blue', need_receive: 'sky',
  submit_requested: 'sky', submit_failed: 'red', done: 'green', dropped: 'mute', ended: 'mute', missed: 'mute' };
const STEP = { need_reserve: 0, need_receive: 0, sms_sent: 1, confirmed: 2, visited: 3, submit_requested: 3, submit_failed: 3, done: 4 };
const SUBMIT = { requested: ['요청됨', 'sky'], submitting: ['제출 중', 'sky'], done: ['완료', 'green'], failed: ['실패', 'red'], check: ['확인 필요', 'amber'] };
const EVENT = { announce: '발표', visit: '방문', deadline: '마감' };
const GROUPS = [['진행 중', L.ACTIVE], ['발표 대기', ['waiting']], ['제출 완료', ['done']], ['끝남', ['dropped', 'ended', 'missed']]];
const ICON = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  cal: '<path d="M7 2v3M17 2v3M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};

const root = document.querySelector('#app');
const ui = { busy: false, err: '', month: null, day: null, filter: 'all', pick: {}, sheet: null, toast: '', dirty: false };
let api;
let st;
let items = [];

/** @param {*} s @returns {string} HTML 에 넣어도 안전한 글 (사이트에서 온 글은 전부 이걸 거침) */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => L.ymd(new Date());
const nowIso = () => new Date().toISOString();
const pad = (n) => String(n).padStart(2, '0');
/** @param {string} iso @returns {string} '12/13 18:02' */
const stamp = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const href = (c, tab) => `#/c/${c.site}/${encodeURIComponent(c.cid)}/${tab}`;
const find = (key) => items.find((i) => i.key === key);
const siteName = (c) => (c.site === 'manual' ? c.raw?.site_name || '직접 추가' : SITE[c.site] || c.site);
const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : '');
const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
const kv = (k, v) => (v ? `<div class="kv"><dt>${k}</dt><dd>${esc(v)}</dd></div>` : '');
const listCard = (title, arr) => (arr?.length ? `<section class="card"><h3>${title}</h3><ul class="plain">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : '');
const rawBox = (title, text, open) => (text ? `<details ${open ? 'open' : ''}><summary>${title}</summary><pre>${esc(text)}</pre></details>` : '');
const shiftMonth = (ym, d) => { const [y, m] = ym.split('-').map(Number); return L.ymd(new Date(y, m - 1 + d, 1)).slice(0, 7); };
const link = 'style="text-decoration:none;color:inherit"';

function route() {
  const [page = 'home', site, cid, tab] = location.hash.replace(/^#\//, '').split('/');
  return { page: page || 'home', key: site ? `${site}/${decodeURIComponent(cid || '')}` : null, tab };
}

/** @param {object} it @returns {string} 그 단계에서 먼저 볼 탭 */
function firstTab(it) {
  if (L.needsCheck(it.c, it.plan) && L.ACTIVE.includes(it.stage) && it.c.fetch_state !== 'read_fail') return 'check';
  if (['need_reserve', 'sms_sent', 'need_receive'].includes(it.stage)) return 'reserve';
  return ['visited', 'submit_requested', 'submit_failed', 'done'].includes(it.stage) ? 'submit' : 'visit';
}

function hoursText(info) {
  const h = info?.hours;
  if (!h) return '';
  const span = (s) => (s ? `${s[0]}~${s[1]}` : '');
  const off = (h.closed_days || []).map((d) => L.DAY_KO[L.DAY_KEYS.indexOf(d)]).join('·');
  return [h.weekday && `평일 ${span(h.weekday)}`, h.weekend && `주말 ${span(h.weekend)}`, off && `${off} 불가`,
    h.min_days_ahead ? `${h.min_days_ahead}일 전 예약` : '', h.note].filter(Boolean).join('\n');
}

function shopText(info) {
  const s = info?.shop;
  if (!s) return '';
  const off = (s.closed_days || []).map((d) => L.DAY_KO[L.DAY_KEYS.indexOf(d)]).join('·');
  return [`${s.open}~${s.close}`, ...(s.breaks || []).map((b) => `브레이크 ${b[0]}~${b[1]}`), s.last_order && `마지막 주문 ${s.last_order}`,
    off && `${off} 휴무`].filter(Boolean).join('\n');
}

// ───────── 화면 ─────────

const LINK_MS = 10 * 60e3;     // 연결 번호가 살아 있는 시간 (서버도 10분)

/** 아직 PC가 승인하지 않은 폰의 첫 화면. 번호를 받아 PC의 폰연결.bat 에 넣으면 끝 */
function linkView() {
  const l = api.link();
  const fresh = l.status === 'pending' && Date.now() - Date.parse(l.at) < LINK_MS;
  return `<div class="login"><h1>체험단</h1>
    ${fresh ? `<div class="code">${esc(l.code.slice(0, 3))} ${esc(l.code.slice(3))}</div><p class="sub">PC에서 폰연결.bat → 이 번호</p>` : ''}
    <p class="err">${esc(ui.err)}</p>
    <button class="btn ${fresh ? '' : 'dark'}" data-act="link" ${ui.busy ? 'disabled' : ''}>${fresh ? '번호 다시 받기' : '이 폰 연결하기'}</button></div>`;
}

/** 번호를 띄워 둔 동안 4초마다 승인됐는지 물어보고, 승인되면 바로 데이터를 받아 옴 */
function waitLink() {
  clearInterval(waitLink.timer);
  waitLink.timer = setInterval(async () => {
    const l = api.link();
    if (l.status !== 'pending' || Date.now() - Date.parse(l.at) > LINK_MS) { clearInterval(waitLink.timer); render(); return; }
    if (document.hidden || !(await api.checkLink().catch(() => false))) return;
    clearInterval(waitLink.timer);
    refresh();
    sync();
  }, 4000);
}

function campRow(it, side) {
  const { c, stage } = it;
  return `<a class="row" href="${href(c, firstTab(it))}" ${link}>
    <div class="main"><b>${esc(c.title)}</b><span>${esc(c.offer || siteName(c))}</span></div>
    <div class="side">${side || ''}<br><span class="chip ${TONE[stage]}">${L.stageLabel(stage, c.kind)}</span></div></a>`;
}

function upcoming() {
  const ev = L.calendarEvents(items);
  return Object.keys(ev).filter((d) => d >= today()).sort().flatMap((d) => ev[d].map((e) => ({ ...e, date: d })));
}

function eventRow(e) {
  const it = find(e.key);
  return `<a class="row" href="${href(it.c, e.type === 'deadline' ? 'submit' : e.type === 'visit' ? 'visit' : 'reserve')}" ${link}>
    <i class="bar ${e.type}"></i><div class="main"><b>${esc(e.title)}</b>
    <span>${L.fmtDate(e.date)} · ${EVENT[e.type]}${e.time ? ` ${L.fmtTime(e.time)}` : ''}</span></div>
    <div class="side">${L.ddayLabel(L.dday(e.date, today()))}</div></a>`;
}

function homeView() {
  const t = L.tally(items);
  const alert = L.syncAlert(st.runs, nowIso());
  const list = L.todos(items, today());
  const up = upcoming().slice(0, 6);
  const waitingUp = api.pendingCount();
  return `<header class="top"><h1>체험단</h1><div class="grow"></div>
      <button class="icon ${ui.busy ? 'spin' : ''}" data-act="sync" aria-label="새로고침">↻</button>
      <button class="icon" data-act="sheet" data-sheet="settings" aria-label="설정">⚙</button></header>
    ${alert.level === 'login' ? '<div class="banner red">PC에서 강남맛집 로그인 필요</div>' : ''}
    ${alert.level === 'red' ? '<div class="banner red">PC 수집 실패</div>' : ''}
    <section class="card count ${t.level}">
      <div><small>진행 중</small><b>${t.active}<span>/3</span></b></div>
      <div class="pips">${[0, 1, 2].map((i) => `<i class="${i < t.active ? 'on' : ''}"></i>`).join('')}</div>
      <div class="right"><small>발표 대기</small><b>${t.waiting}</b></div>
    </section>
    <p class="sync ${alert.level}">${alert.at ? `수집 ${stamp(alert.at)}` : '수집 기록 없음'}${waitingUp ? ` · 올리는 중 ${waitingUp}` : ''}</p>
    <h2>오늘 할 일</h2>
    ${list.map((x) => `<a class="row" href="${href(find(x.key).c, x.tab)}" ${link}><i class="bar ${x.level}"></i>
      <div class="main"><b>${esc(x.text)}</b><span>${esc(x.title)}</span></div><div class="side">›</div></a>`).join('') || '<p class="empty">없음</p>'}
    <h2>다가오는 일정</h2>
    ${up.map(eventRow).join('') || '<p class="empty">없음</p>'}`;
}

function calView() {
  const month = ui.month || today().slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const ev = L.calendarEvents(items);
  const day = ui.day && ui.day.startsWith(month) ? ui.day : today().startsWith(month) ? today() : null;
  const cell = (d) => {
    if (!d) return '<span></span>';
    const dots = [...new Set((ev[d] || []).map((e) => e.type))].map((t) => `<i class="d-${t}"></i>`).join('');
    const cls = [d === day ? 'sel' : '', d === today() ? 'today' : '', L.toDate(d).getDay() === 0 ? 'sun' : ''].join(' ');
    return `<button class="${cls}" data-act="day" data-date="${d}">${Number(d.slice(8))}<span class="dots">${dots}</span></button>`;
  };
  return `<header class="top"><h1>달력</h1></header>
    <section class="card">
      <div class="cal-head"><button class="icon" data-act="month" data-d="-1" aria-label="이전 달">‹</button><b>${y}년 ${m}월</b>
        <button class="icon" data-act="month" data-d="1" aria-label="다음 달">›</button></div>
      <div class="cal">${L.DAY_KO.map((d) => `<div class="dow">${d}</div>`).join('')}${L.monthGrid(y, m).flat().map(cell).join('')}</div>
      <div class="legend"><span><i class="d-announce"></i>발표</span><span><i class="d-visit"></i>방문</span><span><i class="d-deadline"></i>마감</span></div>
    </section>
    ${day ? `<h2>${L.fmtDate(day)}</h2>${(ev[day] || []).map((e) => eventRow({ ...e, date: day })).join('') || '<p class="empty">없음</p>'}` : ''}`;
}

function listView() {
  const names = [...new Set(items.map((i) => siteName(i.c)))];
  const shown = items.filter((i) => ui.filter === 'all' || siteName(i.c) === ui.filter);
  const side = (it) => {
    const d = it.stage === 'waiting' ? it.c.dates?.announce : L.ACTIVE.includes(it.stage) ? it.c.dates?.review_end : null;
    return d ? `${it.stage === 'waiting' ? '발표' : '마감'} ${L.ddayLabel(L.dday(d, today()))}` : '';
  };
  const groups = GROUPS.map(([title, stages]) => {
    const rows = shown.filter((i) => stages.includes(i.stage));
    return rows.length ? `<h2>${title} ${rows.length}</h2>${rows.map((i) => campRow(i, side(i))).join('')}` : '';
  }).join('');
  return `<header class="top"><h1>목록</h1></header>
    <div class="chips">${['all', ...names].map((n) => `<button class="chip pick ${ui.filter === n ? 'sky' : ''}" data-act="filter" data-v="${esc(n)}">${n === 'all' ? '전체' : esc(n)}</button>`).join('')}</div>
    ${groups || '<p class="empty">없음</p>'}
    <button class="fab" data-act="sheet" data-sheet="manual" aria-label="손으로 추가">+</button>`;
}

function reserveView(it) {
  const { c, plan, stage, info, key } = it;
  const k = esc(key);
  if (stage === 'waiting') {
    const a = c.dates?.announce;
    return `<section class="card"><h3>발표</h3><div class="big">${a ? `${L.fmtDate(a)} · ${L.ddayLabel(L.dday(a, today()))}` : '-'}</div></section>`;
  }
  if (c.kind !== 'visit') {
    return `<section class="card"><h3>수령</h3><div class="btns"><button class="btn ${plan.visited ? 'dark' : 'primary'}" data-act="plan" data-key="${k}"
      data-patch="${esc(JSON.stringify({ visited: !plan.visited }))}">${plan.visited ? '수령 완료 ✓' : '수령했음'}</button></div></section>`;
  }
  const r = info?.reserve || {};
  const phone = r.phone || L.phonesIn(c.raw?.guide)[0] || '';
  const head = `<section class="card"><h3>예약</h3>
    <div class="inline"><div class="big">${esc(phone) || '번호 없음'}</div>${phone ? `<a class="btn small" href="tel:${phone.replace(/\D/g, '')}">전화</a>` : ''}</div>
    <dl>${kv('조건', [r.note, c.raw?.reserve_note].filter(Boolean).join('\n'))}${kv('가능 시간', hoursText(info))}${kv('영업', shopText(info))}</dl></section>`;
  if (plan.visit_at && stage !== 'need_reserve') {
    const next = { sms_sent: ['예약 확정', { confirmed: true }], confirmed: ['방문 완료', { visited: true }] }[stage];
    const again = { visit_at: null, sms_sent_at: null, confirmed: false, visited: false };
    return `${head}<section class="card"><h3>${L.stageLabel(stage, c.kind)}</h3>
      <div class="big">${L.fmtDate(plan.visit_at)} ${L.fmtTime(plan.visit_at.slice(11, 16))} · ${plan.people || 2}명</div>
      <div class="btns">${next ? `<button class="btn dark" data-act="plan" data-key="${k}" data-patch="${esc(JSON.stringify(next[1]))}">${next[0]}</button>` : ''}
      <button class="btn" data-act="plan" data-key="${k}" data-patch="${esc(JSON.stringify(again))}">다시 잡기</button></div></section>`;
  }
  const p = (ui.pick[key] ||= { month: today().slice(0, 7), date: null, time: null, people: plan.people || 2, body: null });
  const [y, m] = p.month.split('-').map(Number);
  const cell = (d) => {
    if (!d) return '<span></span>';
    const off = L.dayOff(info, d, today(), c.dates?.review_end);
    return `<button class="${off ? 'off' : ''} ${d === p.date ? 'sel' : ''} ${d === today() ? 'today' : ''}" ${off ? 'disabled' : ''}
      data-act="pick" data-key="${k}" data-date="${d}">${Number(d.slice(8))}</button>`;
  };
  const sl = p.date ? L.slots(info, p.date, today()).list : [];
  const tpl = r.template || L.DEFAULT_TEMPLATE;
  const prof = api.profile();
  const ready = !!(p.date && p.time);
  const body = ready ? p.body ?? L.fillTemplate(tpl, { ...prof, date: p.date, time: p.time, people: p.people }) : '';
  const miss = L.missingSlots(tpl, prof);
  const bySms = phone && r.method !== 'call' && r.method !== 'visit';
  return `${head}
    <section class="card">
      <div class="cal-head"><button class="icon" data-act="pmonth" data-key="${k}" data-d="-1" aria-label="이전 달">‹</button><b>${y}년 ${m}월</b>
        <button class="icon" data-act="pmonth" data-key="${k}" data-d="1" aria-label="다음 달">›</button></div>
      <div class="cal">${L.DAY_KO.map((d) => `<div class="dow">${d}</div>`).join('')}${L.monthGrid(y, m).flat().map(cell).join('')}</div>
    </section>
    ${p.date ? `<section class="card"><h3>${L.fmtDate(p.date)}</h3><div class="slots">${sl.map((s) => `<button class="${s.state} ${s.t === p.time ? 'sel' : ''}"
      data-act="time" data-key="${k}" data-t="${s.t}">${s.t}</button>`).join('')}</div></section>
    <section class="card"><h3>인원</h3><div class="stepper"><button data-act="people" data-key="${k}" data-d="-1" aria-label="줄이기">−</button><b>${p.people}명</b>
      <button data-act="people" data-key="${k}" data-d="1" aria-label="늘리기">+</button></div></section>` : ''}
    ${ready ? `<section class="card"><h3>${bySms ? '보낼 문자' : '예약 내용'}</h3>
      ${miss.length ? `<button class="banner amber" data-act="sheet" data-sheet="settings">설정에 ${miss.join('·')} 넣기 ›</button>` : ''}
      <textarea rows="${Math.min(12, body.split('\n').length + 1)}" data-body="${k}">${esc(body)}</textarea>
      <div class="btns">${bySms ? `<a class="btn primary" data-sms href="${esc(L.smsHref(phone, body))}">문자 보내기</a>` : ''}
        <button class="btn" data-act="copybody">복사</button></div>
      <div class="btns"><button class="btn dark" data-act="booked" data-key="${k}" data-mode="${bySms ? 'sent' : 'confirmed'}">${bySms ? '보냈음' : '예약 잡았음'}</button></div>
    </section>` : ''}`;
}

function visitView(it) {
  const { c, plan, info, key } = it;
  const done = plan.checks || {};
  const shoot = info?.shoot || [];
  return `<section class="card"><h3>제공</h3><dl>${kv('내역', c.offer)}${kv('지원', info?.support)}${kv('메뉴', info?.menu)}
      ${kv('가능 시간', hoursText(info))}${kv('영업', shopText(info))}</dl></section>
    ${shoot.length ? `<section class="card"><h3>찍을 것</h3>${shoot.map((s) => `<label class="check"><input type="checkbox" data-check="${esc(key)}"
      value="${esc(s)}" ${done[s] ? 'checked' : ''}><span>${esc(s)}</span></label>`).join('')}</section>` : ''}
    ${listCard('주의', info?.cautions)}${listCard('헷갈리는 곳', info?.doubts)}
    ${rawBox(c.source === 'manual' ? '메모' : '가이드 원문', c.raw?.guide, !info?.cautions)}${rawBox('주의사항 원문', c.raw?.cautions)}`;
}

function writeView(it) {
  const { c, info } = it;
  const w = info?.write || {};
  const end = c.dates?.review_end;
  const rules = [w.min_chars && `글자 ${w.min_chars.toLocaleString()}자 이상`, w.min_photos && `사진 ${w.min_photos}장 이상`, w.video && '동영상 넣기',
    w.map_link && '지도 넣기', (w.kw_title || w.kw_body) && `키워드 제목 ${w.kw_title ?? '-'}회 · 본문 ${w.kw_body ?? '-'}회`,
    c.site === 'gangnam' && '스폰서 배너를 글 맨 위에 (PC에서 복사)', ...(w.extra || [])].filter(Boolean);
  return `<section class="card"><h3>리뷰 마감</h3><div class="big">${end ? `${L.fmtDate(end)} · ${L.ddayLabel(L.dday(end, today()))}` : '-'}</div></section>
    ${c.raw?.keywords ? `<section class="card"><h3>키워드</h3><div class="inline"><div>${esc(c.raw.keywords)}</div>
      <button class="btn small" data-act="copy" data-text="${esc(c.raw.keywords)}">복사</button></div></section>` : ''}
    ${listCard('조건', rules)}
    ${safeUrl(c.url) ? `<div class="btns"><a class="btn" href="${esc(c.url)}" target="_blank" rel="noopener">캠페인 페이지</a></div>` : ''}`;
}

function placeView(it) {
  const a = it.c.raw?.address;
  return `<section class="card"><h3>주소</h3><div class="big" style="font-size:17px">${esc(a)}</div>
    <div class="btns"><a class="btn primary" href="${esc(L.mapHref(a))}" target="_blank" rel="noopener">네이버지도</a>
    <button class="btn" data-act="copy" data-text="${esc(a)}">복사</button></div></section>
    ${shopText(it.info) ? `<section class="card"><h3>영업</h3><dl>${kv('시간', shopText(it.info))}</dl></section>` : ''}`;
}

function submitView(it) {
  const { c, plan, submits, stage, key } = it;
  const k = esc(key);
  const done = stage === 'done';
  const busy = stage === 'submit_requested';
  const auto = c.source === 'collector';
  const undo = plan.self_registered ? `<button class="btn" data-act="plan" data-key="${k}" data-patch="${esc(JSON.stringify({ self_registered: false }))}">되돌리기</button>` : '';
  return `${done ? '<section class="card"><div class="big">제출 완료 ✓</div></section>' : ''}
    ${!done && auto ? `<form class="card" data-form="submit" data-key="${k}"><h3>블로그 글 주소</h3>
      <input type="url" name="url" placeholder="https://blog.naver.com/…" pattern="https://.+" required ${busy ? 'disabled' : ''} value="${esc(plan.review_url || '')}">
      <div class="btns"><button class="btn dark" ${busy ? 'disabled' : ''}>PC에 제출 맡기기</button></div></form>` : ''}
    ${submits.length ? `<section class="card"><h3>기록</h3>${[...submits].reverse().map((s) => `<div class="log"><span class="chip ${SUBMIT[s.status][1]}">${SUBMIT[s.status][0]}</span>
      <small>${s.requested_at ? stamp(s.requested_at) : ''}${s.pending ? ' · 올리는 중' : ''}</small>${s.message ? `<small>${esc(s.message)}</small>` : ''}<small>${esc(s.url)}</small></div>`).join('')}</section>` : ''}
    <div class="btns">${done ? undo : `<button class="btn" data-act="selfdone" data-key="${k}">${auto ? '직접 등록했음' : '제출했음'}</button>`}</div>`;
}

function checkView(it) {
  const { c, info, key } = it;
  const r = info?.reserve || {};
  const h = info?.hours || {};
  const s = info?.shop || {};
  const days = (name, on = []) => `<div class="days">${L.DAY_KEYS.map((d, i) => `<label><input type="checkbox" name="${name}" value="${d}" ${on.includes(d) ? 'checked' : ''}><span>${L.DAY_KO[i]}</span></label>`).join('')}</div>`;
  const time = (name, v) => `<input type="time" name="${name}" value="${esc(v || '')}" aria-label="${name}">`;
  const opt = (v, label) => `<option value="${v}" ${(r.method || 'sms') === v ? 'selected' : ''}>${label}</option>`;
  return `${listCard('확인할 것', c.check_reasons)}${listCard('헷갈리는 곳', info?.doubts)}
    <form data-form="check" data-key="${esc(key)}">
      <section class="card"><h3>예약</h3>
        <label class="f">방법</label><select name="method">${opt('sms', '문자')}${opt('call', '전화')}${opt('visit', '예약 없이 방문')}${opt('none', '없음')}</select>
        <label class="f">번호</label><input type="tel" name="phone" value="${esc(r.phone || '')}">
        <label class="f">문자 양식</label><textarea name="template" rows="7">${esc(r.template || '')}</textarea>
        <p class="sub">{성함} {전화번호} {닉네임} {날짜} {시간} {인원} · 숫자만: {월} {일} {시} {분}</p></section>
      <section class="card"><h3>체험 가능 시간</h3>
        <label class="f">평일</label><div class="two">${time('wd0', h.weekday?.[0])}${time('wd1', h.weekday?.[1])}</div>
        <label class="f">주말</label><div class="two">${time('we0', h.weekend?.[0])}${time('we1', h.weekend?.[1])}</div>
        <label class="f">안 되는 요일</label>${days('closed', h.closed_days)}
        <label class="f">며칠 전까지 예약</label><input type="number" name="ahead" min="0" max="30" value="${h.min_days_ahead ?? ''}"></section>
      <section class="card"><h3>가게 영업시간</h3>
        <label class="f">열고 닫는 시각</label><div class="two">${time('open', s.open)}${time('close', s.close)}</div>
        <label class="f">브레이크타임</label><div class="two">${time('b0', s.breaks?.[0]?.[0])}${time('b1', s.breaks?.[0]?.[1])}</div>
        <label class="f">마지막 주문</label>${time('lo', s.last_order)}
        <label class="f">휴무</label>${days('shopclosed', s.closed_days)}</section>
      <section class="card"><h3>제공</h3><label class="f">지원</label><input type="text" name="support" value="${esc(info?.support || '')}">
        <label class="f">메뉴</label><input type="text" name="menu" value="${esc(info?.menu || '')}"></section>
      <div class="btns"><button class="btn dark">확인</button></div>
    </form>
    ${rawBox('가이드 원문', c.raw?.guide, true)}${rawBox('위치·예약 원문', [c.raw?.address, c.raw?.reserve_note].filter(Boolean).join('\n'), true)}`;
}

const TABS = { reserve: reserveView, visit: visitView, write: writeView, place: placeView, submit: submitView, check: checkView };

function detailView(it, tab) {
  const { c, plan, stage } = it;
  const visit = c.kind === 'visit';
  const tabs = [['reserve', visit ? '예약' : '수령'], ['visit', visit ? '방문' : '안내'], ['write', '글'], ...(c.raw?.address ? [['place', '위치']] : []), ['submit', '제출']];
  const left = c.dates?.review_end && L.ACTIVE.includes(stage) ? L.dday(c.dates.review_end, today()) : null;
  const cur = TABS[tab] ? tab : firstTab(it);
  const readFail = c.fetch_state === 'read_fail';
  return `<header class="top"><button class="icon" data-act="back" aria-label="뒤로">‹</button><h1>${esc(c.title)}</h1><div class="grow"></div>
      ${c.source === 'manual' ? `<button class="icon" data-act="sheet" data-sheet="manual" data-key="${esc(it.key)}" aria-label="고치기">✎</button>` : ''}</header>
    <div class="chips"><span class="chip ${TONE[stage]}">${L.stageLabel(stage, c.kind)}</span><span class="chip">${esc(siteName(c))}</span><span class="chip">${KIND[c.kind]}</span>
      ${left !== null ? `<span class="chip ${left <= 3 ? 'red' : ''}">마감 ${L.ddayLabel(left)}</span>` : ''}</div>
    ${stage in STEP ? `<div class="steps">${[0, 1, 2, 3, 4].map((i) => `<i class="${i <= STEP[stage] ? 'on' : ''}"></i>`).join('')}</div>` : ''}
    ${readFail ? '<div class="banner red">PC가 이 캠페인을 못 읽음</div>' : ''}
    ${L.needsCheck(c, plan) && cur !== 'check' && !readFail ? `<a class="banner amber" href="${href(c, 'check')}" data-replace style="text-decoration:none">정리본 확인 ›</a>` : ''}
    <nav class="seg">${tabs.map(([t, label]) => `<a class="${t === cur ? 'on' : ''}" href="${href(c, t)}" data-replace>${label}</a>`).join('')}</nav>
    ${TABS[cur](it)}`;
}

function settingsSheet() {
  const p = api.profile();
  const bad = api.rejected().length;
  return `<form data-form="profile"><header class="top"><h1>설정</h1><div class="grow"></div><button type="button" class="icon" data-act="close" aria-label="닫기">✕</button></header>
    <section class="card"><h3>예약 문자에 넣을 내 정보 · 이 폰에만 저장</h3>
      <label class="f">성함</label><input type="text" name="name" value="${esc(p.name || '')}" autocomplete="name">
      <label class="f">전화번호</label><input type="tel" name="phone" value="${esc(p.phone || '')}" autocomplete="tel">
      <label class="f">닉네임</label><input type="text" name="nick" value="${esc(p.nick || '')}"></section>
    ${bad ? `<p class="warn">서버가 받지 않은 변경 ${bad}건</p>` : ''}
    <div class="btns"><button class="btn dark">저장</button></div>
    <div class="btns"><button type="button" class="btn danger" data-act="unlink">이 폰 연결 끊기</button></div></form>`;
}

function manualSheet(key) {
  const c = key ? find(key)?.c : null;
  const v = (x) => esc(x || '');
  const sel = (name, cur, opts) => `<select name="${name}">${opts.map(([val, label]) => `<option value="${val}" ${cur === val ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
  return `<form data-form="manual" data-key="${esc(key || '')}"><header class="top"><h1>${c ? '고치기' : '손으로 추가'}</h1><div class="grow"></div>
      <button type="button" class="icon" data-act="close" aria-label="닫기">✕</button></header>
    <section class="card">
      <label class="f">이름</label><input type="text" name="title" value="${v(c?.title)}" required>
      <div class="two"><div><label class="f">사이트</label><input type="text" name="site_name" value="${v(c?.raw?.site_name)}"></div>
        <div><label class="f">유형</label>${sel('kind', c?.kind || 'visit', [['visit', '방문형'], ['delivery', '배송형']])}</div></div>
      <label class="f">상태</label>${sel('status', c?.site_status || 'selected', [['applied', '발표 대기'], ['selected', '선정'], ['ended', '끝남']])}
      <label class="f">제공 내역</label><input type="text" name="offer" value="${v(c?.offer)}">
      <div class="two"><div><label class="f">발표일</label><input type="date" name="announce" value="${v(c?.dates?.announce)}"></div>
        <div><label class="f">리뷰 마감</label><input type="date" name="review_end" value="${v(c?.dates?.review_end)}"></div></div>
      <label class="f">주소</label><input type="text" name="address" value="${v(c?.raw?.address)}">
      <label class="f">예약 번호</label><input type="tel" name="phone" value="${v(c?.info?.reserve?.phone)}">
      <label class="f">키워드</label><input type="text" name="keywords" value="${v(c?.raw?.keywords)}">
      <label class="f">메모</label><textarea name="memo" rows="4">${v(c?.raw?.guide)}</textarea>
      <label class="check"><input type="checkbox" name="needs_review" ${c?.raw?.needs_review === false ? '' : 'checked'}><b style="font-weight:600">블로그 후기 필요 · 3건에 셈</b></label>
    </section>
    <div class="btns"><button class="btn dark">저장</button></div>
    ${c ? `<div class="btns"><button type="button" class="btn danger" data-act="delmanual" data-key="${esc(key)}">삭제</button></div>` : ''}</form>`;
}

function render() {
  ui.dirty = false;
  if (!api.linked()) { root.innerHTML = linkView(); return; }
  const { page, key, tab } = route();
  const it = page === 'c' ? find(key) : null;
  const body = it ? detailView(it, tab) : page === 'cal' ? calView() : page === 'list' ? listView() : homeView();
  const cur = it ? '' : ['cal', 'list'].includes(page) ? page : 'home';
  const bar = cur ? `<nav class="tabbar">${[['home', '홈'], ['cal', '달력'], ['list', '목록']].map(([p, label]) => `<a class="${p === cur ? 'on' : ''}" href="#/${p}"><svg viewBox="0 0 24 24">${ICON[p]}</svg>${label}</a>`).join('')}</nav>` : '';
  const sheet = ui.sheet ? `<div class="sheet-bg" data-act="close"><div class="sheet">${ui.sheet.name === 'settings' ? settingsSheet() : manualSheet(ui.sheet.key)}</div></div>` : '';
  root.innerHTML = body + bar + sheet + (ui.toast ? `<div class="toast">${esc(ui.toast)}</div>` : '');
}

/** 상태를 다시 읽어 그림. bg = 뒤에서 끝난 일(동기화)이면 글을 치는 중엔 미룸 */
function refresh(bg = false) {
  st = api.state();
  items = L.itemsOf(st);
  if (bg && typing()) { ui.dirty = true; return; }
  render();
}

function toast(text) {
  ui.toast = text;
  render();
  setTimeout(() => { ui.toast = ''; if (typing()) ui.dirty = true; else render(); }, 1600);
}

async function sync() {
  if (ui.busy) return;
  ui.busy = true;
  refresh(true);
  try { await api.pull(); } catch (e) { if (!e.auth && e.status) console.warn('동기화 실패', e.status); }
  ui.busy = false;
  refresh(true);
}

/** @param {string} key 'site/cid' @returns {[string,string]} */
const split = (key) => [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];

function savePlan(key, patch) {
  api.savePlan(...split(key), patch).then(() => refresh(true));
  refresh();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('복사함'); } catch { toast('복사 실패'); }
}

const pickOf = (el) => ui.pick[el.dataset.key];

const actions = {
  sync,
  back: () => { if (history.length > 1) history.back(); else location.hash = '#/home'; },
  sheet: (el) => { ui.sheet = { name: el.dataset.sheet, key: el.dataset.key || null }; render(); },
  close: () => { ui.sheet = null; render(); },
  month: (el) => { ui.month = shiftMonth(ui.month || today().slice(0, 7), Number(el.dataset.d)); ui.day = null; render(); },
  day: (el) => { ui.day = el.dataset.date; render(); },
  filter: (el) => { ui.filter = el.dataset.v; render(); },
  pmonth: (el) => { const p = pickOf(el); p.month = shiftMonth(p.month, Number(el.dataset.d)); render(); },
  pick: (el) => { Object.assign(pickOf(el), { date: el.dataset.date, time: null, body: null }); render(); },
  time: (el) => { Object.assign(pickOf(el), { time: el.dataset.t, body: null }); render(); },
  people: (el) => { const p = pickOf(el); Object.assign(p, { people: Math.min(8, Math.max(1, p.people + Number(el.dataset.d))), body: null }); render(); },
  copy: (el) => copy(el.dataset.text),
  copybody: () => copy(document.querySelector('textarea[data-body]').value),
  booked: (el) => {
    const p = pickOf(el);
    savePlan(el.dataset.key, { visit_at: `${p.date}T${p.time}`, people: p.people, sms_sent_at: nowIso(), confirmed: el.dataset.mode === 'confirmed', visited: false });
  },
  plan: (el) => {
    const patch = JSON.parse(el.dataset.patch);
    if ('visit_at' in patch) delete ui.pick[el.dataset.key];
    savePlan(el.dataset.key, patch);
  },
  selfdone: (el) => { if (confirm('제출한 걸로 표시할까?')) savePlan(el.dataset.key, { self_registered: true }); },
  link: async () => {
    ui.busy = true; ui.err = ''; render();
    try { await api.requestLink(); } catch (e) { ui.err = e.status ? '서버가 받지 않음' : '인터넷 연결 확인'; }
    ui.busy = false;
    render();
    waitLink();
  },
  unlink: () => {
    const n = api.pendingCount();
    if (!confirm(n ? `아직 못 올린 변경 ${n}건이 지워짐. 이 폰 연결을 끊을까?` : '이 폰 연결을 끊을까?')) return;
    api.unlink();
    ui.sheet = null;
    refresh();
  },
  delmanual: (el) => {
    if (!confirm('지울까?')) return;
    api.removeManual(split(el.dataset.key)[1]).then(() => refresh(true));
    ui.sheet = null;
    history.replaceState(null, '', '#/list');
    refresh();
  },
};

const forms = {
  profile(fd) {
    api.saveProfile({ name: fd.get('name').trim(), phone: fd.get('phone').trim(), nick: fd.get('nick').trim() });
    ui.sheet = null;
    Object.values(ui.pick).forEach((p) => { p.body = null; });
    toast('저장함');
  },
  submit(fd, form) {
    const [site, cid] = split(form.dataset.key);
    const url = fd.get('url').trim();
    api.savePlan(site, cid, { review_url: url });
    api.requestSubmit(site, cid, url).then(() => refresh(true));
    refresh();
  },
  check(fd, form) {
    const it = find(form.dataset.key);
    const old = it.info || {};
    const span = (a, b) => (fd.get(a) && fd.get(b) && fd.get(a) < fd.get(b) ? [fd.get(a), fd.get(b)] : null);
    const brk = span('b0', 'b1');
    const edit = {
      reserve: { note: null, ...old.reserve, method: fd.get('method'), phone: fd.get('phone').trim() || null, template: fd.get('template').trim() || null },
      hours: { note: null, ...old.hours, weekday: span('wd0', 'wd1'), weekend: span('we0', 'we1'), closed_days: fd.getAll('closed'),
        min_days_ahead: fd.get('ahead') === '' ? null : Number(fd.get('ahead')) },
      shop: span('open', 'close') ? { ...old.shop, open: fd.get('open'), close: fd.get('close'), last_order: fd.get('lo') || null,
        breaks: [...(brk ? [brk] : []), ...(old.shop?.breaks || []).slice(1)], closed_days: fd.getAll('shopclosed') } : null,
      support: fd.get('support').trim() || null,
      menu: fd.get('menu').trim() || null,
    };
    delete ui.pick[it.key];
    history.replaceState(null, '', href(it.c, 'reserve'));
    savePlan(it.key, { info_edit: edit, info_ok_hash: it.c.raw_hash ?? null });
    scrollTo(0, 0);
    toast('확인함');
  },
  async manual(fd, form) {
    const old = form.dataset.key ? find(form.dataset.key)?.c : null;
    const status = fd.get('status');
    const text = (n) => fd.get(n).trim() || null;
    const saving = api.saveManual({
      cid: old?.cid, title: fd.get('title').trim(), offer: text('offer'), kind: fd.get('kind'), site_status: status,
      selected_at: status === 'applied' ? null : old?.selected_at || (status === 'selected' ? nowIso() : null),
      dates: { announce: text('announce'), review_end: text('review_end') },
      raw: { site_name: text('site_name'), address: text('address'), keywords: text('keywords'), guide: text('memo'), needs_review: fd.has('needs_review') },
      info: text('phone') ? { reserve: { method: 'sms', phone: text('phone'), template: null, note: null } } : null,
    });
    ui.sheet = null;
    refresh();
    saving.then((row) => { if (!old) location.hash = href(row, 'visit'); else refresh(true); });
  },
};

/** 시험판(?demo): 가짜 캠페인으로 화면만 돌려 봄. 서버에 닿지 않고 이 폰에 아무것도 남기지 않음 */
async function demoApi() {
  const { demoState } = await import('./demo.js');
  const mem = new Map([['rv.key', JSON.stringify('demo')], ['rv.link', JSON.stringify({ status: 'ok' })],
    ['rv.cache', JSON.stringify(demoState(today()))], ['rv.profile', JSON.stringify({ name: '홍길동', phone: '010-0000-0000', nick: '길동이' })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  return createApi({ url: '', key: '', storage, fetch: async () => { throw new TypeError('demo'); } });
}

async function start() {
  api = DEMO ? await demoApi() : createApi({ url: SUPABASE_URL, key: SUPABASE_KEY, storage: localStorage, fetch: (...a) => fetch(...a) });
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('a[data-replace]');      // 상세 탭은 기록을 쌓지 않음 (뒤로 = 목록으로)
    if (tab) {
      e.preventDefault();
      history.replaceState(null, '', tab.getAttribute('href'));
      refresh();
      scrollTo(0, 0);
      return;
    }
    const el = e.target.closest('[data-act]');
    if (!el || (el.classList.contains('sheet-bg') && e.target !== el)) return;   // 시트 안쪽을 눌러서는 안 닫힘
    actions[el.dataset.act](el);
  });
  document.addEventListener('submit', (e) => {
    e.preventDefault();
    forms[e.target.dataset.form](new FormData(e.target), e.target, e.submitter);
  });
  document.addEventListener('input', (e) => {
    const key = e.target.dataset?.body;
    if (!key) return;
    ui.pick[key].body = e.target.value;
    const it = find(key);
    const sms = document.querySelector('a[data-sms]');
    const phone = it.info?.reserve?.phone || L.phonesIn(it.c.raw?.guide)[0];
    if (sms && phone) sms.href = L.smsHref(phone, e.target.value);
  });
  document.addEventListener('change', (e) => {
    const key = e.target.dataset?.check;
    if (!key) return;
    const checks = { ...(find(key).plan.checks || {}), [e.target.value]: e.target.checked };
    api.savePlan(...split(key), { checks }).then(() => refresh(true));
    refresh(true);
  });
  document.addEventListener('focusout', () => setTimeout(() => { if (ui.dirty && !typing()) render(); }, 0));
  window.addEventListener('hashchange', () => { ui.sheet = null; refresh(); scrollTo(0, 0); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && api.linked()) sync(); });
  window.addEventListener('online', () => { if (api.linked()) sync(); });
  refresh();
  if (api.linked()) sync(); else waitLink();
  if (!DEMO && 'serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('sw.js');
}

start();
