// 계산만 하는 함수 모음. 화면도 저장소도 모름 (node --test 로 검사).

/** 진행 중 단계: 선정부터 제출 완료 직전까지 */
export const ACTIVE = ['need_reserve', 'sms_sent', 'confirmed', 'visited', 'need_receive', 'submit_requested', 'submit_failed'];
export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_KO = ['일', '월', '화', '수', '목', '금', '토'];
const SLOT_KEYS = { '{닉네임}': 'nick', '{성함}': 'name', '{전화번호}': 'phone', '{날짜}': 'date', '{시간}': 'time', '{인원}': 'people',
  '{월}': 'month', '{일}': 'day', '{시}': 'hour', '{분}': 'minute', '{요일}': 'dow', '{메뉴}': 'menu' };

/** @param {{site:string,cid:string}} c @returns {string} 캠페인 열쇠 */
export const keyOf = (c) => `${c.site}/${c.cid}`;

/** @param {string} s 'YYYY-MM-DD…' @returns {Date} 그날 0시(이 기기 시간) */
export function toDate(s) {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** @param {Date} d @returns {string} 'YYYY-MM-DD' */
export function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** @param {string} dateStr @param {string} todayStr @returns {number} 남은 날 수(지났으면 음수) */
export function dday(dateStr, todayStr) {
  return Math.round((toDate(dateStr) - toDate(todayStr)) / 86400000);
}

/** @param {number} n @returns {string} 'D-3' · 'D-DAY' · 'D+2' */
export function ddayLabel(n) {
  return n > 0 ? `D-${n}` : n === 0 ? 'D-DAY' : `D+${-n}`;
}

/** @param {string} s @returns {string} '12월 20일(일)' */
export function fmtDate(s) {
  const d = toDate(s);
  return `${d.getMonth() + 1}월 ${d.getDate()}일(${DAY_KO[d.getDay()]})`;
}

/** @param {string} t 'HH:MM' @returns {string} '13시' · '13시 30분' */
export function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return m ? `${h}시 ${m}분` : `${h}시`;
}

/**
 * 그 달의 주별 날짜 칸.
 * @param {number} year @param {number} month 1~12
 * @returns {(string|null)[][]} 일요일부터 7칸씩, 빈 칸은 null
 */
export function monthGrid(year, month) {
  const cells = Array(new Date(year, month - 1, 1).getDay()).fill(null);
  const days = new Date(year, month, 0).getDate();
  for (let d = 1; d <= days; d += 1) cells.push(ymd(new Date(year, month - 1, d)));
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/**
 * 화면에 보이는 단계. 저장하지 않고 매번 계산함.
 * @param {object} c 캠페인 행 @param {object} [plan] 내 계획 @param {object[]} [submits] 이 캠페인의 제출 요청들
 * @returns {string} waiting·need_reserve·sms_sent·confirmed·visited·need_receive·submit_requested·submit_failed·done·dropped·ended·missed
 */
export function stageOf(c, plan = {}, submits = []) {
  if (c.site_status === 'registered' || plan.self_registered || submits.some((s) => s.status === 'done')) return 'done';
  if (['ended', 'unregistered', 'gone'].includes(c.site_status)) {
    if (!c.selected_at) return 'dropped';
    return c.site_status === 'unregistered' ? 'missed' : 'ended';
  }
  if (c.site_status === 'applied') return 'waiting';
  const last = submits.find((s) => s.pending) || submits.reduce((a, s) => (!a || s.id > a.id ? s : a), null);
  if (last && ['requested', 'submitting'].includes(last.status)) return 'submit_requested';
  if (last) return 'submit_failed';
  if (plan.visited) return 'visited';
  if (c.kind !== 'visit') return 'need_receive';
  if (plan.confirmed) return 'confirmed';
  return plan.sms_sent_at ? 'sms_sent' : 'need_reserve';
}

/** @param {string} stage @param {string} kind @returns {string} 단계 이름 */
export function stageLabel(stage, kind) {
  const visit = kind === 'visit';
  return {
    waiting: '발표 대기', need_reserve: '예약 필요', sms_sent: '예약 문자 보냄', confirmed: '예약 확정',
    visited: visit ? '방문 완료' : '수령 완료', need_receive: '수령 대기', submit_requested: '제출 요청됨',
    submit_failed: '제출 확인 필요', done: '제출 완료', dropped: '선정 안 됨', ended: '종료', missed: '미등록',
  }[stage];
}

/**
 * 홈 위 칸의 네 목록(숫자 = 목록 길이). 예약하면 선정에서 빠져 예약완료로 가고, 방문 날짜가 지나면 예약완료에서도 빠짐.
 * 떨어진 것·끝난 것은 안 셈.
 * @param {object[]} items itemsOf 결과 @param {string} todayStr
 * @returns {{waiting:object[],selected:object[],booked:object[],done:object[]}} 가까운 날짜부터(날짜가 없으면 맨 뒤)
 */
export function tally(items, todayStr) {
  const pick = (f, date) => items.filter(f).sort((a, b) => (date(a) || '9').localeCompare(date(b) || '9'));
  const end = (i) => i.c?.dates?.review_end;
  return {
    waiting: pick((i) => i.stage === 'waiting', (i) => i.c?.dates?.announce),
    selected: pick((i) => ['need_reserve', 'sms_sent', 'need_receive'].includes(i.stage), end),
    booked: pick((i) => i.stage === 'confirmed' && (i.plan.visit_at || '') >= todayStr, (i) => i.plan.visit_at),
    done: pick((i) => i.stage === 'done', end),
  };
}

/**
 * 화면에 쓸 정리본. PC 가 만든 것 그대로 — 번호·양식·시간을 폰에서 고치지 않음(예전에 고친 값 info_edit 은 안 씀).
 * @param {object} c @returns {object|null}
 */
export function effectiveInfo(c) {
  return c.info || null;
}

/**
 * PC 가 아직 한 번도 못 읽은 캠페인(제목·상태만 앎). 읽어 둔 것이 있으면 그 뒤 읽기에 실패해도 못 읽은 것이 아님 — 직전 내용을 그대로 보여 줌.
 * @param {object} c 캠페인 @returns {boolean}
 */
export const unread = (c) => c.fetch_state === 'read_fail' && !c.raw;
export const UNREAD_NOTE = 'PC가 아직 못 읽음 · 다음 수집 때 다시 읽음';

/** 신청할 때 늘 같이 쓰는 곳 (Chan 2026-12-17) */
const USUAL = ['네이버 클립', '당근 스토리'];

/**
 * 올릴 곳 = 안내문이 시킨 곳 + 내가 신청 글에 쓴 곳. PC 가 신청 글을 못 읽은 방문형은 늘 쓰는 곳으로 채움.
 * @param {object} c 캠페인 @param {object|null} info 정리본 @returns {string[]}
 */
export function uploadTo(c, info) {
  const mine = c.raw?.channels ?? (c.source === 'collector' && c.kind === 'visit' ? USUAL : []);
  return [...new Set([c.channel === 'Blog' && '네이버 블로그', ...(info?.must?.upload || []), ...mine].filter(Boolean))];
}

/**
 * 캠페인 페이지 주소. 강남맛집은 로그인 주소를 거침 — 자동로그인이 켜져 있으면 바로 캠페인으로 넘어가고, 풀렸으면 로그인한 뒤 캠페인으로 감.
 * @param {object} c 캠페인 @returns {string} 주소가 없으면 ''
 */
export function siteHref(c) {
  if (!/^https:\/\//.test(c.url || '')) return '';
  return c.site === 'gangnam' ? `${new URL(c.url).origin}/bbs/login.php?url=${encodeURIComponent(c.url)}` : c.url;
}

/**
 * 예약 화면 맨 위 '필수사항'. 글 쓰는 법(키워드·글자 수)은 글 탭에만 둠.
 * @param {object|null} info 정리본 @param {object} [c] 캠페인 @returns {{red:string[], plain:string[]}} red = 빨간 글씨로 보일 제한
 */
export function mustLines(info, c = {}) {
  const m = info?.must || {};
  const w = info?.write || {};
  const media = [w.min_photos && `사진 ${w.min_photos}장 이상`, w.min_videos ? `동영상 ${w.min_videos}개 이상` : w.video && '동영상'].filter(Boolean).join(' · ');
  const to = uploadTo(c, info);
  return { red: m.warn || [], plain: [...(m.visit || []), to.length && `올릴 곳: ${to.join(' · ')}`, media].filter(Boolean) };
}

/** @param {object} c @param {object} [plan] @returns {boolean} PC 가 날짜를 못 믿겠다고 한 것을 내가 아직 안 봤는지 (정리본 자체는 확인받지 않음) */
export function needsCheck(c, plan = {}) {
  return c.fetch_state === 'check' && (plan.info_ok_hash ?? null) !== (c.raw_hash ?? null);
}

const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * 그 날짜에 예약할 수 없는 이유.
 * @param {object|null} info 정리본 @param {string} dateStr @param {string} todayStr @param {string} [lastStr] 리뷰 마감일
 * @returns {string|null} 가능하면 null
 */
export function dayOff(info, dateStr, todayStr, lastStr) {
  const h = info?.hours || {};
  const day = DAY_KEYS[toDate(dateStr).getDay()];
  const ahead = dday(dateStr, todayStr);
  if (ahead < 0) return '지난 날';
  if (lastStr && dateStr > lastStr) return '리뷰 마감 뒤';
  if (ahead < (h.min_days_ahead ?? 0)) return `${h.min_days_ahead}일 전 예약`;
  if ((h.closed_days || []).includes(day)) return '체험 불가 요일';
  if ((h.closed_dates || []).includes(dateStr)) return '체험 불가 날짜';
  if ((info?.shop?.closed_days || []).includes(day)) return '휴무';
  return null;
}

/**
 * 그날 종류(평일·주말)의 예약 시간대. 공고가 준 체험 시간이 있으면 그것(영업시간보다 우선), 없으면 가게 영업시간.
 * @param {object|null} info 정리본 @param {boolean} weekend
 * @returns {{span:string[], own:boolean, known:boolean}} own = 공고가 준 시간, known = 공고나 영업시간 중 하나는 앎
 */
function spanOf(info, weekend) {
  const own = (weekend ? info?.hours?.weekend : info?.hours?.weekday) || null;
  const s = info?.shop;
  return { span: own || (s ? [s.open, s.last_order || s.close] : ['11:00', '21:00']), own: !!own, known: !!(own || s) };
}

/**
 * 30분 단위 시간 버튼. 날짜를 아직 안 골랐으면(null) 평일·주말 시간을 합쳐서 냄. 공고의 체험 시간은 끝 시각까지, 영업시간 기준이면 마지막 주문 전까지. 브레이크타임은 뺌.
 * @param {object|null} info 정리본(hours = 체험 가능 시간, shop = 영업시간)
 * @param {string|null} dateStr @param {string} todayStr
 * @returns {{off:string|null, list:{t:string,state:'ok'|'off'|'break'}[]}} off = 그날 전체가 안 되는 이유
 */
export function slots(info, dateStr, todayStr) {
  const off = dateStr ? dayOff(info, dateStr, todayStr) : null;
  const times = new Set();
  for (const weekend of dateStr ? [[0, 6].includes(toDate(dateStr).getDay())] : [false, true]) {
    const { span, own } = spanOf(info, weekend);
    const start = toMin(span[0]);
    const end = toMin(span[1]);
    const last = end <= start ? 24 * 60 - 30 : own ? end : end - 30;   // 자정을 넘겨 닫으면 그날 23:30 까지
    for (let m = start; m <= last; m += 30) times.add(fromMin(m));
  }
  const gap = info?.hours?.gap;                                         // 점심·저녁으로 나뉜 체험 시간의 사이
  const state = (t) => (off ? 'off' : gap && t > gap[0] && t < gap[1] ? 'break' : (info?.shop?.breaks || []).some(([a, b]) => t >= a && t < b) ? 'break' : 'ok');
  return { off, list: [...times].sort().map((t) => ({ t, state: state(t) })) };
}

/**
 * 예약할 수 있는 때를 글로. 화면에는 이것만 보여 줌(영업시간을 따로 보여 주지 않음).
 * @param {object|null} info 정리본 @returns {string} 줄바꿈으로 나눈 글
 */
export function availText(info) {
  const h = info?.hours || {};
  const s = info?.shop || {};
  const wd = spanOf(info, false);
  const we = spanOf(info, true);
  const none = '시간 안내 없음 · 가게에 확인';
  const text = (x) => (!x.known ? none : x.own && h.gap ? `${x.span[0]}~${h.gap[0]}, ${h.gap[1]}~${x.span[1]}` : `${x.span[0]}~${x.span[1]}`);
  const order = [...DAY_KEYS.slice(1), DAY_KEYS[0]];   // 월요일부터
  const shut = order.filter((d) => (h.closed_days || []).includes(d) || (s.closed_days || []).includes(d));
  const days = shut.map((d) => DAY_KO[DAY_KEYS.indexOf(d)]);
  const noWeekend = shut.includes('sat') && shut.includes('sun');
  return [
    !wd.known && !we.known ? none : noWeekend ? `평일 ${text(wd)}` : text(wd) === text(we) ? `매일 ${text(wd)}` : `평일 ${text(wd)}\n주말 ${text(we)}`,
    days.length && `${days.join('·')} 불가`,
    ...(s.breaks || []).map((b) => `브레이크 ${b[0]}~${b[1]} 제외`),
    h.min_days_ahead ? `${h.min_days_ahead}일 전까지 예약` : '',
    (h.closed_dates || []).length && `${h.closed_dates.map(fmtDate).join('·')} 불가`,
    h.note,
  ].filter(Boolean).join('\n');
}

/** 예약 문자에서 아직 안 고른 칸 */
export const BLANK = '__';

/**
 * 예약 양식의 빈칸을 채움. 아직 안 고른 칸은 __ 로 남기고, 줄바꿈과 나머지 글자는 그대로 둠.
 * @param {string} tpl {닉네임} {성함} {전화번호} {날짜} {시간} {인원} 이 든 양식. {월} {일} {시} {분} 은 숫자만, {요일} 은 한 글자만 채움
 * @param {{name?:string,phone?:string,nick?:string,date?:string,time?:string,people?:number,menu?:string}} v
 * @returns {string}
 */
export function fillTemplate(tpl, v) {
  const text = { ...v, date: v.date && fmtDate(v.date), time: v.time && fmtTime(v.time), people: v.people && `${v.people}명`,
    dow: v.date && DAY_KO[toDate(v.date).getDay()], month: v.date && String(Number(v.date.slice(5, 7))), day: v.date && String(Number(v.date.slice(8, 10))),
    hour: v.time && String(Number(v.time.slice(0, 2))), minute: v.time && v.time.slice(3, 5) };
  return tpl.replace(/\{[^{}]*\}/g, (m) => (m in SLOT_KEYS ? text[SLOT_KEYS[m]] || BLANK : m));
}

/**
 * 예약 문자 양식. 위아래 말은 정해 준 글로 늘 같고(글자를 고치지 말 것), 가운데만 공고가 준 양식(없으면 기본 양식).
 * 고를 메뉴가 둘 이상이면 가운데 양식에 메뉴 칸이 꼭 있게 함.
 * @param {object|null} info 정리본 @param {string} [site] 사이트 이름(모르면 비움)
 * @param {string} [picked] 선정된 날(발표일). 양식에 '○월 ○일에 선정된' 칸이 있으면 채움
 * @param {string} [title] 캠페인 제목('[서울 용산] 모토카레시'). 첫 줄에 어느 가게 체험단인지 적음 @returns {string}
 */
export function smsTemplate(info, site, picked, title) {
  let form = info?.reserve?.template || '성함: {성함}\n방문날짜: {월}월 {일}일({요일})\n방문시간: {시}시 {분}분\n인원: {인원}';
  if (picked) form = form.replace(/(\{날짜\}|[○〇_]+\s*월\s*[○〇_]+\s*일)(?=에?\s*선정)/, `${Number(picked.slice(5, 7))}월 ${Number(picked.slice(8, 10))}일`);
  if ((info?.menu_options || []).length > 1 && !form.includes('{메뉴}')) form += form.includes('/') && !form.includes('\n') ? '/{메뉴}' : '\n메뉴: {메뉴}';
  return `안녕하세요. 네이버 블로거 ${info?.reserve?.nick || '{닉네임}'}라고 합니다. ${[site, title?.trim()].filter(Boolean).map((x) => `${x} `).join('')}체험단에 선정해주신거에 감사드립니다.\n예약 필수라 하여 연락드립니다.\n\n${form}\n\n예약이 가능할까요?`;
}

/**
 * '제공' 한 덩어리. 정리본이 없으면 사이트의 제공 내역 그대로, 이미 들어 있는 메뉴는 되풀이하지 않음.
 * @param {object} c 캠페인 @param {object|null} info 정리본 @returns {string}
 */
export function offerText(c, info) {
  const base = info?.support || c.offer || '';
  return [base, ...[info?.menu, ...(info?.menu_options || [])].filter((x) => x && !base.includes(x))].filter(Boolean).join('\n');
}

/**
 * 신청할 때 고른 메뉴(신청 선택 칸의 `선택 메뉴:`)와 같은 메뉴 선택지. 예약 화면에서 미리 골라 둠.
 * @param {object} c 캠페인 @param {object|null} info 정리본 @returns {string|null} 없거나 선택지에 없으면 null
 */
export function appliedPick(c, info) {
  const a = c.raw?.applied_menu;
  return (a && (info?.menu_options || []).find((o) => a.includes(o))) || null;
}

/** @param {object} c @param {object|null} info 정리본 @returns {string} 몇 명 기준인지 ('2인 기준 · 2명부터'). 안내에 없으면 '' */
export function peopleText(c, info) {
  const n = /(\d+)\s*인/.exec(c.offer || '') || /(\d+)\s*인\s*기준/.exec(info?.support || '');
  const min = info?.reserve?.min_people;
  return [n && `${n[1]}인 기준`, min > 1 && `${min}명부터`].filter(Boolean).join(' · ');
}

/** 늘 쓰는 촬영 요령 (Chan 2026-12-31). 방문 캠페인의 '찍을 것' 끝에 붙음 */
export const SHOOT_TIPS = [
  '2배줌·3배줌으로 광각 활용하기 (0.6배 하지 말기)',
  '상대방 휴대폰 플래시에 휴지를 대고 비춘 후 촬영하기',
  '태양 같은 자연광이 들어오는 창가 자리 앉기',
  '인물사진으로 찍기',
  '다양한 각도로 음식 사진 찍기 (45도, 2x, 항공샷, 젓가락 집어서, 음식 들고)',
];

/**
 * 가이드에서 뽑은 찍을 것 가운데 그 가게만의 것. '사진 다양하게 정성껏 촬영'·'동영상 촬영'처럼 어느 가게에나 붙는 줄은 뺌.
 * @param {object|null} info 정리본
 * @returns {string[]}
 */
export function shootOwn(info) {
  return (info?.shoot || []).filter((s) => s.replace(/동?영상|사진을?|다양(한|하게)|정성껏|촬영|찍기|\s/g, ''));
}

/**
 * 목록 카드 한 장에 들어갈 내용. 모르는 항목은 줄을 만들지 않음.
 * @param {{c:object,plan:object,stage:string,info:object|null}} it itemsOf 항목
 * @returns {{red:string[], rows:[string,string][]}} red = 빨간 제한, rows = [이름, 내용]
 */
export function brief({ c, plan, stage, info }) {
  if (unread(c)) return { red: [], rows: [['안내', UNREAD_NOTE]] };
  const w = info?.write || {};
  const m = info?.must || {};
  const opts = info?.menu_options || [];
  const price = (o) => (info.menu_prices?.[o] ? `${o} · ${info.menu_prices[o].toLocaleString()}원` : o);
  const going = plan.visit_at && ACTIVE.includes(stage);
  const size = [w.min_chars && `${w.min_chars.toLocaleString()}자 이상`, w.min_photos && `사진 ${w.min_photos}장 이상`,
    w.min_videos ? `동영상 ${w.min_videos}개 이상` : w.video && '동영상', w.map_link && '지도'].filter(Boolean).join(' · ');
  const rows = [
    ['방문일', going && `${fmtDate(plan.visit_at)} ${plan.visit_at.slice(11, 16)} · ${plan.people || 2}명`],
    ['제공', info?.support || c.offer],
    ['인원', peopleText(c, info)],
    [opts.length > 1 ? '메뉴 택1' : '메뉴', opts.length > 1 ? opts.map(price).join('\n') : info?.menu],
    ['신청한 메뉴', c.raw?.applied_menu],
    ['방문 가능', c.kind === 'visit' && info && !going && stage !== 'done' && availText(info)],
    ['할 일', [...(m.visit || []), shootOwn(info).length && `찍기: ${shootOwn(info).join(' · ')}`].filter(Boolean).join('\n')],
    ['올릴 곳', uploadTo(c, info).join(' · ')],
    ['글', info?.write && [size, (w.kw_title || w.kw_body) && `키워드 ${[w.kw_title && `제목 ${w.kw_title}회`, w.kw_body && `본문 ${w.kw_body}회`].filter(Boolean).join(' · ')}`,
      c.site === 'gangnam' && '스폰서 배너를 글 맨 위에 (PC에서 복사)', ...(w.extra || [])].filter(Boolean).join('\n')],
    ['발표', stage === 'waiting' && c.dates?.announce && fmtDate(c.dates.announce)],
    ['리뷰 마감', stage !== 'done' && c.dates?.review_end && fmtDate(c.dates.review_end)],
    ['주소', c.raw?.address],
  ];
  return { red: m.warn || [], rows: rows.filter(([, v]) => v) };
}

/** @param {string} tpl @param {object} v @returns {string[]} 양식에 필요한데 아직 안 넣은 내 정보 이름 */
export function missingSlots(tpl, v) {
  return ['닉네임', '성함', '전화번호'].filter((n) => tpl.includes(`{${n}}`) && !v[SLOT_KEYS[`{${n}}`]]);
}

/** @param {string} phone @param {string} body @returns {string} 문자 앱을 여는 주소 */
export function smsHref(phone, body) {
  return `sms:${phone.replace(/\D/g, '')}?body=${encodeURIComponent(body)}`;
}

/**
 * 네이버지도에서 그 가게를 여는 주소. 가게 이름 + 구(시)로 찾음 — 번지로 찾으면 가게가 아니라 건물이 나옴.
 * @param {object} c 캠페인 @param {boolean} android 안드로이드면 지도 앱을 바로 열고, 앱이 없으면 웹 지도로 감
 * @returns {string} 주소를 모르는 캠페인은 ''
 */
export function mapHref(c, android) {
  if (!c.raw?.address) return '';
  const q = encodeURIComponent(`${c.title.replace(/^(\[[^\]]*\]\s*)+/, '')} ${c.raw.address.split(/\s+/)[1] || ''}`.trim());
  const web = `https://map.naver.com/p/search/${q}`;
  if (!android) return web;
  return `intent://search?query=${q}&appname=${encodeURIComponent('https://wnvcks1.github.io/reviewer/')}#Intent;scheme=nmap;action=android.intent.action.VIEW;`
    + `category=android.intent.category.BROWSABLE;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(web)};end`;
}

/** @param {string} text @returns {string[]} 글 속 전화번호 */
export function phonesIn(text) {
  return (text || '').match(/0\d{1,2}-\d{3,4}-\d{4}/g) || [];
}

/**
 * 서버 사본 위에 아직 못 올린 변경을 얹음. 인자는 바꾸지 않음.
 * @param {{campaigns:object[],plans:object,submits:object[],runs:object[]}} server
 * @param {object[]} outbox plan·submit·campaign·delete 항목
 * @param {boolean} [acked] 서버가 이미 받은 변경이면 true (제출 요청에 '올리는 중' 표시를 안 붙임)
 * @returns {object} 화면에 쓸 상태
 */
export function applyOutbox(server, outbox, acked = false) {
  const st = { ...server, campaigns: [...server.campaigns], plans: { ...server.plans }, submits: [...server.submits] };
  for (const o of outbox) {
    const key = o.type === 'campaign' ? keyOf(o.row) : `${o.site}/${o.cid}`;
    if (o.type === 'plan') st.plans[key] = { ...st.plans[key], ...o.patch };
    else if (o.type === 'submit') {
      if (!st.submits.some((s) => s.req_id === o.req_id)) {
        st.submits.push({ req_id: o.req_id, site: o.site, cid: o.cid, url: o.url, status: 'requested', pending: !acked, requested_at: o.at });
      }
    } else {
      st.campaigns = st.campaigns.filter((c) => keyOf(c) !== key);
      if (o.type === 'campaign') st.campaigns.push(o.row);
    }
  }
  return st;
}

/** @param {object} st 상태 @returns {{key:string,c:object,plan:object,submits:object[],stage:string,info:object|null}[]} */
export function itemsOf(st) {
  return st.campaigns.map((c) => {
    const key = keyOf(c);
    const plan = st.plans[key] || {};
    const submits = st.submits.filter((s) => s.site === c.site && s.cid === c.cid);
    return { key, c, plan, submits, stage: stageOf(c, plan, submits), info: effectiveInfo(c, plan) };
  });
}

/**
 * 홈의 '오늘 할 일'.
 * @param {object[]} items itemsOf 결과 @param {string} todayStr
 * @returns {{key:string,kind:string,type:'deadline'|'visit'|'reserve'|'etc',text:string,tab:string}[]} 급한 순. type = 색(달력 일정과 같은 뜻)
 */
export function todos(items, todayStr) {
  const out = [];
  for (const { key, c, plan, stage } of items) {
    if (!ACTIVE.includes(stage)) continue;
    const add = (kind, type, text, tab) => out.push({ key, kind, type, text, tab, title: c.title });
    if (stage === 'submit_failed') add('submit', 'deadline', '제출 확인', 'submit');
    const left = c.dates?.review_end ? dday(c.dates.review_end, todayStr) : null;
    if (left !== null && left <= 3 && stage !== 'submit_requested') add('due', 'deadline', `마감 ${ddayLabel(left)}`, 'submit');
    const visit = plan.visit_at && !plan.visited ? dday(plan.visit_at, todayStr) : null;
    if (visit === 0 || visit === 1) add('visit', 'visit', `${visit ? '내일' : '오늘'} 방문 ${plan.visit_at.slice(11, 16)}`, 'visit');
    if (needsCheck(c, plan)) add('check', 'etc', '확인할 것', 'check');
    if (stage === 'need_reserve') add('reserve', 'reserve', '예약 잡기', 'reserve');
    if (stage === 'visited' || (stage === 'confirmed' && visit < 0)) add('write', 'deadline', '글 쓰고 제출', 'submit');
  }
  const order = ['submit', 'due', 'visit', 'check', 'reserve', 'write'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/**
 * 달력에 찍을 일정.
 * @param {object[]} items itemsOf 결과
 * @returns {Object<string,{type:'announce'|'visit'|'deadline',key:string,title:string,time?:string}[]>} 날짜별
 */
export function calendarEvents(items) {
  const out = {};
  const add = (date, e) => { if (date) (out[date.slice(0, 10)] ||= []).push(e); };
  for (const { key, c, plan, stage } of items) {
    const base = { key, title: c.title };
    if (stage === 'waiting') add(c.dates?.announce, { ...base, type: 'announce' });
    if (ACTIVE.includes(stage) || stage === 'done') add(plan.visit_at, { ...base, type: 'visit', time: plan.visit_at?.slice(11, 16) });
    if (ACTIVE.includes(stage)) add(c.dates?.review_end, { ...base, type: 'deadline' });
  }
  return out;
}

const LEVEL_RANK = { none: 0, ok: 1, yellow: 2, red: 3, login: 4 };
const STALE_MS = { seoulouba: 36 * 3600000 };   // 하루 한 번(오후) 도는 사이트는 36시간까지 정상, 나머지는 24시간

/**
 * 마지막 수집 상태. 사이트마다 따로 보고 가장 나쁜 쪽을 돌려줌.
 * @param {object[]} runs 최근 순 수집 기록(사이트가 섞여 있어도 됨) @param {string} nowIso
 * @returns {{level:'none'|'ok'|'yellow'|'red'|'login', site:string|undefined, at:string|null, failed:number}} level·site = 가장 나쁜 사이트, at = 마지막으로 성공한 시각(사이트 통틀어), failed = 방금 회차에 못 읽은 캠페인 수(합계)
 */
export function syncAlert(runs, nowIso) {
  if (!runs.length) return { level: 'none', site: undefined, at: null, failed: 0 };
  let worst = { level: 'none', site: undefined };
  let at = null;
  let failed = 0;
  for (const site of new Set(runs.map((r) => r.site))) {
    const mine = runs.filter((r) => r.site === site);
    const okAt = mine.find((r) => r.ok)?.finished_at || null;
    if (okAt && (!at || okAt > at)) at = okAt;
    let level;
    if (!mine[0].ok) level = mine[0].message === 'login' ? 'login' : 'red';
    else {
      level = new Date(nowIso) - new Date(okAt) > (STALE_MS[site] || 86400000) ? 'yellow' : 'ok';
      failed += mine[0].counts?.failed || 0;
    }
    if (LEVEL_RANK[level] > LEVEL_RANK[worst.level]) worst = { level, site };
  }
  return { ...worst, at, failed };
}
