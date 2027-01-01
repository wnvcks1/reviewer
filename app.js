// 화면. 계산은 lib.js, 서버·폰 저장은 api.js 가 맡고 여기는 그리기와 누름 처리만 함.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { createApi } from './api.js';
import * as L from './lib.js';

const DEMO = new URLSearchParams(location.search).has('demo');
const SITE = { gangnam: '강남맛집', seoulouba: '서울오빠' };
const KIND = { visit: '방문형', delivery: '배송형', press: '기자단' };
const TONE = { waiting: 'amber', need_reserve: 'green', sms_sent: 'green', confirmed: 'blue', visited: 'red', need_receive: 'sky',
  submit_requested: 'sky', submit_failed: 'red', done: 'mute', dropped: 'mute', ended: 'mute', missed: 'mute' };
const STEP = { need_reserve: 0, need_receive: 0, sms_sent: 1, confirmed: 2, visited: 3, submit_requested: 3, submit_failed: 3, done: 4 };
const SUBMIT = { requested: ['요청됨', 'sky'], submitting: ['제출 중', 'sky'], done: ['완료', 'green'], failed: ['실패', 'red'], check: ['확인 필요', 'amber'] };
const EVENT = { deadline: '제출 마감', visit: '방문', announce: '발표', reserve: '예약 잡기' };   // 색 하나에 뜻 하나
const legend = (types) => `<div class="legend">${types.map((t) => `<span><i class="d-${t}"></i>${EVENT[t]}</span>`).join('')}</div>`;
const GROUPS = [['진행 중', L.ACTIVE], ['발표 대기', ['waiting']], ['제출 완료', ['done']], ['끝남', ['dropped', 'ended', 'missed']]];
const ICON = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  cal: '<path d="M7 2v3M17 2v3M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  abroad: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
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
const smsTpl = ({ c, info }) => L.smsTemplate(info, c.site === 'manual' ? c.raw?.site_name : siteName(c), c.dates?.announce, c.title);
const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
const METHOD = { sms: '문자', call: '전화', visit: '예약 없이 방문', none: '없음' };
const kv = (k, v) => (v ? `<div class="kv"><dt>${k}</dt><dd>${esc(v)}</dd></div>` : '');
const listCard = (title, arr) => (arr?.length ? `<section class="card"><h3>${title}</h3><ul class="plain">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : '');
const rawBox = (title, text, open) => (text ? `<details ${open ? 'open' : ''}><summary>${title}</summary><pre>${esc(text)}</pre></details>` : '');
const shiftMonth = (ym, d) => { const [y, m] = ym.split('-').map(Number); return L.ymd(new Date(y, m - 1 + d, 1)).slice(0, 7); };
const link = 'style="text-decoration:none;color:inherit"';
const BACK = '<button class="icon back" data-act="back" aria-label="뒤로"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4 7 12l8 8"/></svg></button>';
const TALLY = [['waiting', '발표대기'], ['selected', '선정'], ['booked', '예약완료'], ['done', '등록완료']];
const ANDROID = /Android/.test(navigator.userAgent);
/** @param {object} c @param {string} word @returns {string} 사이트의 캠페인 페이지를 여는 단추 ('' = 주소 없음) */
const siteBtn = (c, word) => (L.siteHref(c) ? `<a class="btn" href="${esc(L.siteHref(c))}" target="_blank" rel="noopener">${word}</a>` : '');
/** @param {object} plan @returns {string} 방문일 줄. 날짜·시간·인원을 색으로 갈라 바로 보이게 */
const visitRow = (plan) => `<div class="kv visit"><dt>방문일</dt><dd><span class="v-date">${L.fmtDate(plan.visit_at)}</span><span class="v-time">${plan.visit_at.slice(11, 16)}</span><span class="v-people">${plan.people || 2}명</span></dd></div>`;
/** @param {object} c @returns {string} 네이버 지도 단추 (폰에서는 지도 앱이 바로 열림) */
const mapBtn = (c) => (L.mapHref(c, ANDROID) ? `<a class="btn primary" href="${esc(L.mapHref(c, ANDROID))}" ${ANDROID ? '' : 'target="_blank" rel="noopener"'}>네이버 지도</a>` : '');

function route() {
  const [page = 'home', site, cid, tab] = location.hash.replace(/^#\//, '').split('/');
  return { page: page || 'home', name: site, key: site ? `${site}/${decodeURIComponent(cid || '')}` : null, tab };
}

/** @param {object} it @returns {string} 그 단계에서 먼저 볼 탭 */
function firstTab(it) {
  if (L.needsCheck(it.c, it.plan) && L.ACTIVE.includes(it.stage)) return 'check';
  if (['need_reserve', 'sms_sent', 'need_receive'].includes(it.stage)) return 'reserve';
  return ['visited', 'submit_requested', 'submit_failed', 'done'].includes(it.stage) ? 'submit' : 'visit';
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
    <span>${L.fmtDate(e.date)} · ${EVENT[e.type]}${e.time ? ` ${e.time}` : ''}</span></div>
    <div class="side">${L.ddayLabel(L.dday(e.date, today()))}</div></a>`;
}

function homeView() {
  const t = L.tally(items, today());
  const alert = L.syncAlert(st.runs, nowIso());
  const list = L.todos(items, today());
  const up = upcoming().slice(0, 6);
  const waitingUp = api.pendingCount();
  return `<header class="top"><h1>체험단</h1><div class="grow"></div>
      <button class="icon ${ui.busy ? 'spin' : ''}" data-act="sync" aria-label="새로고침">↻</button>
      <button class="icon" data-act="sheet" data-sheet="settings" aria-label="설정">⚙</button></header>
    ${alert.level === 'login' ? `<div class="banner red">PC에서 ${SITE[alert.site] || '체험단 사이트'} 로그인 필요</div>` : ''}
    ${alert.level === 'red' ? '<div class="banner red">PC 수집 실패</div>' : ''}
    <section class="card count">${TALLY.map(([name, label]) => `<a href="#/tally/${name}"><small>${label}</small><b>${t[name].length}</b></a>`).join('')}</section>
    <p class="sync ${alert.level}">${alert.at ? `수집 ${stamp(alert.at)}` : '수집 기록 없음'}${alert.failed ? ` · ${alert.failed}개는 다음 수집 때 다시 읽음` : ''}${waitingUp ? ` · 올리는 중 ${waitingUp}` : ''}</p>
    ${legend(Object.keys(EVENT))}
    <h2>오늘 할 일</h2>
    ${list.map((x) => `<a class="row" href="${href(find(x.key).c, x.tab)}" ${link}><i class="bar ${x.type}"></i>
      <div class="main"><b>${esc(x.text)}</b><span>${esc(x.title)}</span></div><div class="side">›</div></a>`).join('') || '<p class="empty">없음</p>'}
    <h2>다가오는 일정</h2>
    ${up.map(eventRow).join('') || '<p class="empty">없음</p>'}`;
}

/** 홈 숫자를 누르면 나오는 목록. 위 칸으로 네 목록을 오감 */
function tallyView(name) {
  const t = L.tally(items, today());
  const cur = TALLY.some(([n]) => n === name) ? name : 'waiting';
  return `<header class="top">${BACK}<h1>${TALLY.find(([n]) => n === cur)[1]}</h1></header>
    <nav class="seg">${TALLY.map(([n, label]) => `<a class="${n === cur ? 'on' : ''}" href="#/tally/${n}" data-replace>${label} ${t[n].length}</a>`).join('')}</nav>
    ${t[cur].map((it) => briefCard(it, cur)).join('') || '<p class="empty">없음</p>'}`;
}

/** 가게 하나를 한 장에. 색은 종류대로(노랑 발표·파랑 방문·빨강 마감) */
function briefCard(it, list) {
  const { c, stage, info, plan } = it;
  const { red, rows } = L.brief(it);
  const [word, tone, date] = { waiting: ['발표', 'amber', c.dates?.announce], selected: ['마감', 'red', c.dates?.review_end], booked: ['방문', 'blue', plan.visit_at], done: ['', '', null] }[list];
  const to = href(c, firstTab(it));
  return `<section class="card brief"><a class="name" href="${to}" ${link}><b>${esc(c.title)}&nbsp;›</b>${date ? `<span class="chip ${tone}">${word} ${L.ddayLabel(L.dday(date, today()))}</span>` : ''}</a>
    ${red.length ? `<ul class="plain">${red.map((x) => `<li class="red">${esc(x)}</li>`).join('')}</ul>` : ''}
    <dl>${rows.map(([k, v]) => (k === '방문일' ? visitRow(plan) : kv(k, v))).join('')}</dl>
    ${info?.must ? '' : rawBox('안내 원문', c.raw?.guide)}
    <div class="btns">${mapBtn(c)}${(stage !== 'need_reserve' && siteBtn(c, '자세히')) || `<a class="btn" href="${to}">${stage === 'need_reserve' ? '예약 잡기' : '자세히'}</a>`}</div></section>`;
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
      ${legend(['deadline', 'visit', 'announce'])}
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

/** 해외 탭. 아직 자리만 있음(무엇으로 채울지는 해외-협찬-조사.md 7절) @returns {string} */
function abroadView() {
  return `<header class="top"><h1>해외</h1></header>
    <p class="empty">준비 중</p>`;
}

/**
 * 지금까지 고른 것으로 만든 예약 문자.
 * @param {object} it itemsOf 항목 @returns {{auto:string, body:string, need:string}} auto = 앱이 채운 글, body = 내가 손댄 것까지 합친 글, need = 아직 안 고른 칸('' 이면 다 고름)
 */
function draft(it) {
  const p = ui.pick[it.key];
  const opts = it.info?.menu_options || [];
  const auto = L.fillTemplate(smsTpl(it), { ...api.profile(), date: p.date, time: p.time, people: p.people, menu: p.menu ?? (opts.length === 1 ? opts[0] : '') });
  const body = p.body ?? auto + (p.tail || '');
  const need = !p.date ? '날짜' : !p.time ? '시간' : opts.length > 1 && !p.menu ? '메뉴' : body.includes(L.BLANK) ? '빈칸' : '';
  return { auto, body, need };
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
  const must = L.mustLines(info, c);
  const opts = info?.menu_options || [];
  const head = `${must.red.length + must.plain.length ? `<section class="card"><h3>필수사항</h3><ul class="plain">${must.red.map((x) => `<li class="red">${esc(x)}</li>`).join('')}${must.plain.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
    <section class="card"><h3>예약${METHOD[r.method] ? ` - ${METHOD[r.method]}` : ''}</h3>
    <div class="inline"><div class="big">${esc(phone) || '번호 없음'}</div>${phone ? `<button class="btn small" data-act="copy" data-text="${esc(phone)}">복사</button><a class="btn small" href="tel:${phone.replace(/\D/g, '')}">전화</a>` : ''}</div>
    <dl>${kv('조건', [r.note, c.raw?.reserve_note].filter(Boolean).join('\n'))}${kv('예약 가능', L.availText(info))}</dl></section>
    <section class="card"><h3>제공</h3><div class="offer">${esc(L.offerText(c, info))}</div>${c.raw?.applied_menu ? `<div class="offer">신청한 메뉴: ${esc(c.raw.applied_menu)}</div>` : ''}</section>`;
  if (plan.visit_at && stage !== 'need_reserve') {
    const next = { sms_sent: ['예약 확정', { confirmed: true }], confirmed: ['방문 완료', { visited: true }] }[stage];
    const again = { visit_at: null, sms_sent_at: null, confirmed: false, visited: false };
    return `${head}<section class="card"><h3>${L.stageLabel(stage, c.kind)}</h3>
      <div class="big">${L.fmtDate(plan.visit_at)} ${plan.visit_at.slice(11, 16)} · ${plan.people || 2}명</div>
      <div class="btns">${next ? `<button class="btn dark" data-act="plan" data-key="${k}" data-patch="${esc(JSON.stringify(next[1]))}">${next[0]}</button>` : ''}
      <button class="btn" data-act="plan" data-key="${k}" data-patch="${esc(JSON.stringify(again))}">다시 잡기</button></div></section>`;
  }
  const p = (ui.pick[key] ||= { month: today().slice(0, 7), date: null, time: null, people: plan.people || 2, menu: L.appliedPick(c, info), body: null, tail: '' });
  const min = r.min_people || 1;
  p.people = Math.max(min, p.people);
  const [y, m] = p.month.split('-').map(Number);
  const cell = (d) => {
    if (!d) return '<span></span>';
    const off = L.dayOff(info, d, today(), c.dates?.review_end);
    return `<button class="${off ? 'off' : ''} ${d === p.date ? 'sel' : ''} ${d === today() ? 'today' : ''}" ${off ? 'disabled' : ''}
      data-act="pick" data-key="${k}" data-date="${d}">${Number(d.slice(8))}</button>`;
  };
  const sl = L.slots(info, p.date, today()).list.filter((s) => s.state === 'ok');
  const { body, need } = draft(it);
  const miss = L.missingSlots(smsTpl(it), api.profile());
  const wait = need ? 'wait' : '';
  const bySms = phone && r.method !== 'call' && r.method !== 'visit';
  return `${head}
    <section class="card" data-part="날짜"><h3>날짜</h3>
      <div class="cal-head"><button class="icon" data-act="pmonth" data-key="${k}" data-d="-1" aria-label="이전 달">‹</button><b>${y}년 ${m}월</b>
        <button class="icon" data-act="pmonth" data-key="${k}" data-d="1" aria-label="다음 달">›</button></div>
      <div class="cal pickcal">${L.DAY_KO.map((d) => `<div class="dow">${d}</div>`).join('')}${L.monthGrid(y, m).flat().map(cell).join('')}</div>
    </section>
    <section class="card" data-part="시간"><h3>시간${p.date ? ` · ${L.fmtDate(p.date)}` : ''}</h3><div class="slots">${sl.map((s) => `<button class="${s.t === p.time ? 'sel' : ''}"
      data-act="time" data-key="${k}" data-t="${s.t}">${s.t}</button>`).join('')}</div></section>
    <section class="card"><h3>인원</h3><div class="stepper"><button data-act="people" data-key="${k}" data-d="-1" aria-label="줄이기" ${p.people <= min ? 'disabled' : ''}>−</button><b>${p.people}명</b>
      <button data-act="people" data-key="${k}" data-d="1" aria-label="늘리기">+</button>
      ${min > 1 ? `<span class="red">${min === 2 ? '1인 체험 불가' : `${min}명부터`}</span>` : ''}</div></section>
    ${opts.length > 1 ? `<section class="card" data-part="메뉴"><h3>메뉴 · 하나 고르기</h3><div class="slots menu">${opts.map((o) => `<button class="${o === p.menu ? 'sel' : ''}"
      data-act="menu" data-key="${k}" data-v="${esc(o)}"><span>${esc(o)}</span>${info.menu_prices?.[o] ? `<span class="won">${info.menu_prices[o].toLocaleString()}원</span>` : ''}</button>`).join('')}</div></section>` : ''}
    <section class="card" data-part="빈칸"><h3>${bySms ? '보낼 문자' : '예약 내용'}</h3>
      ${miss.length ? `<button class="banner amber" data-act="sheet" data-sheet="settings">설정에 ${miss.join('·')} 넣기 ›</button>` : ''}
      <textarea rows="${body.split('\n').length + 3}" data-body="${k}">${esc(body)}</textarea>
      <div class="btns">${bySms ? `<a class="btn primary ${wait}" data-sms data-keep="${k}" data-need="${need}" href="${esc(L.smsHref(phone, body))}">문자 보내기</a>` : ''}
        <button class="btn ${wait}" data-act="copybody" data-keep="${k}" data-need="${need}">복사</button></div>
      <div class="btns"><button class="btn dark ${wait}" data-act="booked" data-need="${need}" data-key="${k}" data-mode="${bySms ? 'sent' : 'confirmed'}">${bySms ? '보냈음' : '예약 잡았음'}</button></div>
    </section>`;
}

function visitView(it) {
  const { c, plan, info, key } = it;
  const done = plan.checks || {};
  const shoot = [...L.shootOwn(info), ...(c.kind === 'visit' ? L.SHOOT_TIPS : [])];
  return `<section class="card"><h3>제공</h3><div class="offer">${esc(L.offerText(c, info))}</div><dl>${kv('예약 가능', L.availText(info))}</dl></section>
    ${shoot.length ? `<section class="card"><h3>찍을 것</h3>${shoot.map((s) => `<label class="check"><input type="checkbox" data-check="${esc(key)}"
      value="${esc(s)}" ${done[s] ? 'checked' : ''}><span>${esc(s)}</span></label>`).join('')}</section>` : ''}
    ${listCard('주의', info?.cautions)}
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
    ${siteBtn(c, '캠페인 페이지') ? `<div class="btns">${siteBtn(c, '캠페인 페이지')}</div>` : ''}`;
}

function placeView(it) {
  const a = it.c.raw?.address;
  return `<section class="card"><h3>주소</h3><div class="big" style="font-size:17px">${esc(a)}</div>
    <div class="btns">${mapBtn(it.c)}
    <button class="btn" data-act="copy" data-text="${esc(a)}">복사</button></div></section>`;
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

/** PC 가 날짜를 못 믿겠다고 한 캠페인만 여기로 옴. 번호·양식·시간은 PC 가 정하고 폰에서 고치지 않음 */
function checkView(it) {
  const { c, key } = it;
  return `${listCard('확인할 것', c.check_reasons)}
    <form data-form="check" data-key="${esc(key)}"><div class="btns"><button class="btn dark">확인</button></div></form>
    ${rawBox('가이드 원문', c.raw?.guide, true)}${rawBox('위치·예약 원문', [c.raw?.address, c.raw?.reserve_note].filter(Boolean).join('\n'), true)}`;
}

const TABS = { reserve: reserveView, visit: visitView, write: writeView, place: placeView, submit: submitView, check: checkView };

function detailView(it, tab) {
  const { c, plan, stage } = it;
  const visit = c.kind === 'visit';
  const tabs = [['reserve', visit ? '예약' : '수령'], ['visit', visit ? '방문' : '안내'], ['write', '글'], ...(c.raw?.address ? [['place', '위치']] : []), ['submit', '제출']];
  const left = c.dates?.review_end && L.ACTIVE.includes(stage) ? L.dday(c.dates.review_end, today()) : null;
  const cur = TABS[tab] ? tab : firstTab(it);
  return `<header class="top">${BACK}<h1>${esc(c.title)}</h1><div class="grow"></div>
      ${c.source === 'manual' ? `<button class="icon" data-act="sheet" data-sheet="manual" data-key="${esc(it.key)}" aria-label="고치기">✎</button>` : ''}</header>
    <div class="chips"><span class="chip ${TONE[stage]}">${L.stageLabel(stage, c.kind)}</span><span class="chip">${esc(siteName(c))}</span><span class="chip">${KIND[c.kind]}</span>
      ${left !== null ? `<span class="chip ${left <= 3 ? 'red' : ''}">마감 ${L.ddayLabel(left)}</span>` : ''}</div>
    ${stage in STEP ? `<div class="steps">${[0, 1, 2, 3, 4].map((i) => `<i class="${i <= STEP[stage] ? 'on' : ''}"></i>`).join('')}</div>` : ''}
    ${L.needsCheck(c, plan) && cur !== 'check' ? `<a class="banner amber" href="${href(c, 'check')}" data-replace style="text-decoration:none">확인할 것 ›</a>` : ''}
    ${L.unread(c) ? `<div class="banner amber">${L.UNREAD_NOTE}</div><div class="btns">${siteBtn(c, `${esc(siteName(c))}에서 보기`)}</div>`
    : `<nav class="seg">${tabs.map(([t, label]) => `<a class="${t === cur ? 'on' : ''}" href="${href(c, t)}" data-replace>${label}</a>`).join('')}</nav>
    ${TABS[cur](it)}`}`;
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
    </section>
    <div class="btns"><button class="btn dark">저장</button></div>
    ${c ? `<div class="btns"><button type="button" class="btn danger" data-act="delmanual" data-key="${esc(key)}">삭제</button></div>` : ''}</form>`;
}

function render() {
  ui.dirty = false;
  if (!api.linked()) { root.innerHTML = linkView(); return; }
  const { page, name, key, tab } = route();
  const it = page === 'c' ? find(key) : null;
  const body = it ? detailView(it, tab) : page === 'cal' ? calView() : page === 'list' ? listView() : page === 'abroad' ? abroadView() : page === 'tally' ? tallyView(name) : homeView();
  const cur = it ? '' : ['cal', 'list', 'abroad'].includes(page) ? page : 'home';
  const bar = cur ? `<nav class="tabbar">${[['home', '홈'], ['cal', '달력'], ['list', '목록'], ['abroad', '해외']].map(([p, label]) => `<a class="${p === cur ? 'on' : ''}" href="#/${p}"><svg viewBox="0 0 24 24">${ICON[p]}</svg>${label}</a>`).join('')}</nav>` : '';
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
  pick: (el) => {
    const p = pickOf(el);
    const { date } = el.dataset;
    const ok = L.slots(find(el.dataset.key).info, date, today()).list.some((s) => s.t === p.time && s.state === 'ok');
    Object.assign(p, { date, time: ok ? p.time : null, body: null });   // 먼저 고른 시간이 그날 되면 그대로 둠
    render();
  },
  time: (el) => { Object.assign(pickOf(el), { time: el.dataset.t, body: null }); render(); },
  people: (el) => { const p = pickOf(el); Object.assign(p, { people: Math.min(8, Math.max(1, p.people + Number(el.dataset.d))), body: null }); render(); },
  menu: (el) => { Object.assign(pickOf(el), { menu: el.dataset.v, body: null }); render(); },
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
    delete ui.pick[it.key];
    history.replaceState(null, '', href(it.c, 'reserve'));
    savePlan(it.key, { info_ok_hash: it.c.raw_hash ?? null });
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
      raw: { site_name: text('site_name'), address: text('address'), keywords: text('keywords'), guide: text('memo') },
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
    ['rv.cache', JSON.stringify(demoState(today(), new URLSearchParams(location.search).get('demo')))], ['rv.profile', JSON.stringify({ name: '홍길동', phone: '010-0000-0000', nick: '길동이' })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  return createApi({ url: '', key: '', storage, fetch: async () => { throw new TypeError('demo'); } });
}

async function start() {
  api = DEMO ? await demoApi() : createApi({ url: SUPABASE_URL, key: SUPABASE_KEY, storage: localStorage, fetch: (...a) => fetch(...a) });
  document.addEventListener('click', (e) => {
    if (route().page === 'tally') ui.tallyY = scrollY;
    const tab = e.target.closest('a[data-replace]');      // 상세 탭은 기록을 쌓지 않음 (뒤로 = 목록으로)
    if (tab) {
      e.preventDefault();
      history.replaceState(null, '', tab.getAttribute('href'));
      refresh();
      scrollTo(0, 0);
      return;
    }
    const need = e.target.closest('[data-need]')?.dataset.need;
    if (need) {                                           // 덜 고른 문자는 못 보냄 → 안 고른 칸으로 데려감
      e.preventDefault();
      toast(need === '빈칸' ? `${L.BLANK} 칸 채우기` : `${need} 고르기`);
      document.querySelector(`[data-part="${need}"]`).scrollIntoView({ block: 'center' });
      return;
    }
    const keep = e.target.closest('[data-keep]')?.dataset.keep;
    if (keep) {                                           // 문자를 가져가면 고른 날짜를 적어 둠 → [보냈음]을 안 눌러도 가게 답장으로 확정됨
      const p = ui.pick[keep];
      setTimeout(() => savePlan(keep, { visit_at: `${p.date}T${p.time}`, people: p.people }));   // 문자 앱이 열린 다음에 화면을 다시 그림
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
    const it = find(key);
    const p = ui.pick[key];
    const text = e.target.value;
    const { auto } = draft(it);
    Object.assign(p, text.startsWith(auto) ? { body: null, tail: text.slice(auto.length) } : { body: text });   // 끝에 덧붙인 말은 다른 것을 다시 골라도 남김
    const { need } = draft(it);
    document.querySelectorAll('[data-need]').forEach((b) => { b.dataset.need = need; b.classList.toggle('wait', !!need); });
    const sms = document.querySelector('a[data-sms]');
    const phone = it.info?.reserve?.phone || L.phonesIn(it.c.raw?.guide)[0];
    if (sms && phone) sms.href = L.smsHref(phone, text);
  });
  document.addEventListener('change', (e) => {
    const key = e.target.dataset?.check;
    if (!key) return;
    const checks = { ...(find(key).plan.checks || {}), [e.target.value]: e.target.checked };
    api.savePlan(...split(key), { checks }).then(() => refresh(true));
    refresh(true);
  });
  document.addEventListener('focusout', () => setTimeout(() => { if (ui.dirty && !typing()) render(); }, 0));
  window.addEventListener('hashchange', (e) => {
    ui.sheet = null;
    refresh();
    scrollTo(0, route().page === 'tally' && e.oldURL.includes('#/c/') ? ui.tallyY || 0 : 0);   // 가게를 보고 돌아오면 보던 카드 자리로
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && api.linked()) sync(); });
  window.addEventListener('online', () => { if (api.linked()) sync(); });
  refresh();
  if (api.linked()) sync(); else waitLink();
  if (!DEMO && 'serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('sw.js');
}

start();
