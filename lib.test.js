import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stageOf, tally, slots, dayOff, fillTemplate, missingSlots, smsHref, mapHref, dday, ddayLabel, fmtDate, fmtTime,
  effectiveInfo, needsCheck, availText, mustLines, uploadTo, siteHref, offerText, smsTemplate, brief, applyOutbox, itemsOf, todos, calendarEvents, monthGrid, syncAlert, phonesIn, unread, shootOwn, SHOOT_TIPS, appliedPick,
} from './lib.js';

const TODAY = '2026-12-13';
const camp = (over = {}) => ({ site: 'gangnam', cid: '1', source: 'collector', kind: 'visit', title: '가게',
  site_status: 'selected', selected_at: '2026-12-11T00:00:00Z', fetch_state: 'ok', raw_hash: 'h1',
  dates: { announce: '2026-12-11', review_end: '2027-01-01' }, ...over });
const INFO = {
  reserve: { method: 'sms', phone: '010-5123-0210', template: '강남맛집/가게/{성함}/{날짜} {시간}/{인원}', note: null },
  hours: { weekday: ['13:00', '20:00'], weekend: ['11:00', '19:00'], closed_days: ['fri'], min_days_ahead: 2, note: null },
  shop: { open: '11:00', close: '21:00', breaks: [['15:00', '17:00']], last_order: '19:30', closed_days: ['mon'] },
};

test('단계: 선정부터 제출 완료까지', () => {
  assert.equal(stageOf(camp({ site_status: 'applied', selected_at: null })), 'waiting');
  assert.equal(stageOf(camp()), 'need_reserve');
  assert.equal(stageOf(camp(), { sms_sent_at: 'x' }), 'sms_sent');
  assert.equal(stageOf(camp(), { sms_sent_at: 'x', confirmed: true }), 'confirmed');
  assert.equal(stageOf(camp(), { visited: true }), 'visited');
  assert.equal(stageOf(camp(), { visited: true }, [{ id: 1, status: 'requested' }]), 'submit_requested');
  assert.equal(stageOf(camp(), { visited: true }, [{ id: 1, status: 'failed' }]), 'submit_failed');
  assert.equal(stageOf(camp(), {}, [{ id: 1, status: 'failed' }, { id: 2, status: 'requested' }]), 'submit_requested');
  assert.equal(stageOf(camp(), {}, [{ id: 1, status: 'failed' }, { status: 'requested', pending: true }]), 'submit_requested');
  assert.equal(stageOf(camp(), {}, [{ id: 1, status: 'done' }, { id: 2, status: 'failed' }]), 'done');
  assert.equal(stageOf(camp({ site_status: 'registered' })), 'done');
  assert.equal(stageOf(camp(), { self_registered: true }), 'done');
});

test('단계: 옆길과 배송형', () => {
  assert.equal(stageOf(camp({ site_status: 'ended', selected_at: null })), 'dropped');
  assert.equal(stageOf(camp({ site_status: 'gone', selected_at: null })), 'dropped');
  assert.equal(stageOf(camp({ site_status: 'ended' })), 'ended');
  assert.equal(stageOf(camp({ site_status: 'unregistered' })), 'missed');
  assert.equal(stageOf(camp({ kind: 'delivery' })), 'need_receive');
  assert.equal(stageOf(camp({ kind: 'delivery' }), { visited: true }), 'visited');
});

test('위 칸 숫자 네 개: 발표대기·선정·예약완료·등록완료', () => {
  const mk = (stage, plan = {}) => ({ stage, plan, c: camp() });
  const count = (...list) => Object.values(tally(list, TODAY)).map((l) => l.length).join(' ');
  assert.deepEqual(tally([], TODAY), { waiting: [], selected: [], booked: [], done: [] });
  assert.equal(count(mk('waiting'), mk('waiting'), mk('need_reserve'), mk('sms_sent'), mk('need_receive')), '2 3 0 0');   // 문자만 보낸 것은 아직 선정
  assert.equal(count(mk('waiting'), mk('need_reserve')), '1 1 0 0');
  assert.equal(count(mk('waiting'), mk('confirmed', { visit_at: '2026-12-20T13:00' })), '1 0 1 0');                          // 예약하면 선정 → 예약완료
  assert.equal(count(mk('confirmed', { visit_at: `${TODAY}T13:00` })), '0 0 1 0');                                          // 오늘 방문까지는 예약완료
  assert.equal(count(mk('confirmed', { visit_at: '2026-12-12T13:00' }), mk('visited'), mk('submit_requested'), mk('submit_failed')), '0 0 0 0');
  assert.equal(count(mk('done'), mk('dropped'), mk('ended'), mk('missed')), '0 0 0 1');                                     // 떨어진 것·끝난 것은 안 셈
  assert.equal(count(...Array(7).fill(mk('need_reserve'))), '0 7 0 0');                                                     // 건수 제한 없음
});

test('방문 날짜가 지나면 글 쓰고 제출이 할 일로 뜸', () => {
  const at = (visit_at) => todos(itemsOf({ campaigns: [camp()], plans: { 'gangnam/1': { confirmed: true, visit_at } }, submits: [] }), TODAY).map((t) => t.kind);
  assert.deepEqual(at('2026-12-12T13:00'), ['write']);
  assert.deepEqual(at(`${TODAY}T13:00`), ['visit']);
});

test('시간 버튼: 평일·주말·브레이크타임·마지막 주문', () => {
  const wed = slots(INFO, '2026-12-16', TODAY);
  assert.equal(wed.off, null);
  assert.equal(wed.list[0].t, '13:00');
  assert.equal(wed.list.at(-1).t, '20:00');                    // 공고가 준 시간은 끝 시각까지
  const state = (r, t) => r.list.find((x) => x.t === t).state;
  assert.equal(state(wed, '13:00'), 'ok');
  assert.equal(state(wed, '15:00'), 'break');
  assert.equal(state(wed, '16:30'), 'break');
  assert.equal(state(wed, '17:00'), 'ok');
  assert.equal(state(wed, '19:00'), 'ok');
  assert.equal(state(wed, '19:30'), 'ok');                      // 공고의 체험 시간이 영업시간(마지막 주문)보다 우선
  const sat = slots(INFO, '2026-12-19', TODAY);
  assert.equal(sat.list[0].t, '11:00');
  assert.equal(sat.list.at(-1).t, '19:00');
});

test('시간 버튼: 불가 요일·휴무·최소 일수·지난 날·마감 뒤', () => {
  assert.ok(slots(INFO, '2026-12-18', TODAY).off);              // 금요일 체험 불가
  assert.ok(slots(INFO, '2026-12-21', TODAY).off);              // 월요일 휴무
  assert.ok(slots(INFO, '2026-12-14', TODAY).off);              // 내일 = 2일 전 예약 불가
  assert.equal(slots(INFO, '2026-12-15', TODAY).off, null);
  assert.ok(dayOff(INFO, '2026-12-12', TODAY));
  assert.ok(dayOff(INFO, '2027-01-02', TODAY, '2027-01-01'));
  assert.equal(dayOff(INFO, '2026-12-31', TODAY, '2027-01-01'), null);
  const dated = { hours: { ...INFO.hours, closed_dates: ['2026-12-24'] }, shop: INFO.shop };   // 가게가 콕 집어 안 된다고 한 날
  assert.ok(dayOff(dated, '2026-12-24', TODAY));
  assert.equal(dayOff(dated, '2026-12-23', TODAY), null);
  assert.ok(slots(dated, '2026-12-24', TODAY).list.every((x) => x.state === 'off'));
  assert.ok(slots(INFO, '2026-12-18', TODAY).list.every((x) => x.state === 'off'));
});

test('시간 버튼: 정리본이 없거나 주말 시간이 없을 때', () => {
  const none = slots(null, '2026-12-16', TODAY);
  assert.equal(none.list[0].t, '11:00');
  assert.ok(none.list.every((x) => x.state === 'ok'));
  const onlyWeekday = { hours: { weekday: ['13:00', '15:00'], weekend: null, closed_days: [] }, shop: INFO.shop };
  assert.equal(slots(onlyWeekday, '2026-12-19', TODAY).list[0].t, '11:00');   // 주말은 영업시간 기준
  assert.equal(slots(onlyWeekday, '2026-12-19', TODAY).list.at(-1).t, '19:00');   // 영업시간 기준이면 마지막 주문 전까지
  const bar = { hours: null, shop: { open: '18:00', close: '02:00', breaks: [], last_order: null, closed_days: ['sun'] } };
  const night = slots(bar, '2026-12-16', TODAY).list;                         // 자정을 넘겨 닫는 가게
  assert.deepEqual([night[0].t, night.at(-1).t], ['18:00', '23:30']);
  assert.ok(dayOff(bar, '2026-12-20', TODAY));                                // 공고에 말이 없어도 가게 휴무일은 안 됨
});

test('양식 채우기: 한 줄형·여러 줄형', () => {
  const v = { name: '홍길동', phone: '010-1234-5678', nick: '길동이', date: '2026-12-20', time: '13:30', people: 2 };
  assert.equal(fillTemplate(INFO.reserve.template, v), '강남맛집/가게/홍길동/12월 20일(일) 13시 30분/2명');
  const multi = '* 가게 *\n닉 네 임 : {닉네임}\n성 함 : {성함}\n전화번호 : {전화번호}\n예약일자 : {날짜}\n방문시간 : {시간}\n방문인원 : {인원}\n방문 매장명(지역) : 경복궁점\n- (주)문/강남맛집 체험단 -';
  const out = fillTemplate(multi, { ...v, time: '12:00' });
  assert.equal(out.split('\n').length, 9);
  assert.ok(out.includes('닉 네 임 : 길동이\n성 함 : 홍길동\n전화번호 : 010-1234-5678\n예약일자 : 12월 20일(일)\n방문시간 : 12시\n방문인원 : 2명'));
  assert.deepEqual(missingSlots(multi, { name: '홍길동' }), ['닉네임', '전화번호']);
  const parts = '성함: {성함}|방문날짜: {월}월 {일}일|방문시간: {시}시 {분}분|인원: {인원}';   // 숫자만 채우는 양식
  assert.equal(fillTemplate(parts, { ...v, date: '2026-12-05', time: '19:00' }), '성함: 홍길동|방문날짜: 12월 5일|방문시간: 19시 00분|인원: 2명');
  assert.equal(fillTemplate(parts, {}), '성함: __|방문날짜: __월 __일|방문시간: __시 __분|인원: __');
  assert.equal(fillTemplate('{월}월 {일}일({요일})', { date: '2026-12-05' }), '12월 5일(토)');
  assert.deepEqual(missingSlots(INFO.reserve.template, { name: '' }), ['성함']);
});

test('예약 가능한 때 요약', () => {
  assert.equal(availText(INFO), '평일 13:00~20:00\n주말 11:00~19:00\n월·금 불가\n브레이크 15:00~17:00 제외\n2일 전까지 예약');
  const same = { hours: { weekday: ['19:00', '23:00'], weekend: ['19:00', '23:00'], closed_days: [], min_days_ahead: 0, closed_dates: ['2026-12-19', '2026-12-24'], note: '메모' }, shop: null };
  assert.equal(availText(same), '매일 19:00~23:00\n12월 19일(토)·12월 24일(목) 불가\n메모');
  assert.equal(availText({ hours: null, shop: INFO.shop }), '매일 11:00~19:30\n월 불가\n브레이크 15:00~17:00 제외');
  assert.equal(availText(null), '시간 안내 없음 · 가게에 확인');
});

test('문자·지도 주소', () => {
  const href = smsHref('010-5123-0210', '안녕 & 예약?\n둘째 줄 #1');
  assert.ok(href.startsWith('sms:01051230210?body='));
  assert.equal(decodeURIComponent(href.split('body=')[1]), '안녕 & 예약?\n둘째 줄 #1');
  assert.ok(!/[\n&#? ]/.test(href.split('body=')[1]));
  assert.deepEqual(phonesIn('*예약번호 : 010-5123-0210 (문자) 02-123-4567'), ['010-5123-0210', '02-123-4567']);
});

test('날짜 표시', () => {
  assert.equal(dday('2027-01-01', TODAY), 19);
  assert.equal(ddayLabel(19), 'D-19');
  assert.equal(ddayLabel(0), 'D-DAY');
  assert.equal(ddayLabel(-2), 'D+2');
  assert.equal(fmtDate('2027-01-01'), '1월 1일(금)');
  assert.equal(fmtTime('09:00'), '9시');
  assert.equal(monthGrid(2026, 12)[0][2], '2026-12-01');        // 12월 1일은 화요일
  assert.equal(monthGrid(2026, 12).flat().filter(Boolean).length, 31);
});

test('정리본: PC 가 만든 그대로 쓰고, 날짜가 의심스러울 때만 확인 필요', () => {
  const c = camp({ info: INFO });
  assert.equal(needsCheck(c, {}), false);                                               // 정리본은 확인받지 않음
  const plan = { info_ok_hash: 'h1', info_edit: { reserve: { ...INFO.reserve, phone: '010-0000-0000' } } };
  assert.equal(effectiveInfo(c, plan).reserve.phone, '010-5123-0210');                  // 예전에 손으로 고친 값은 안 씀
  assert.equal(effectiveInfo(camp({ info: null }), plan), null);
  assert.equal(needsCheck(camp({ info: null }), {}), false);
  assert.equal(needsCheck(camp({ info: null, fetch_state: 'check' }), {}), true);       // 날짜가 의심스러움
  assert.equal(needsCheck(camp({ info: null, fetch_state: 'check' }), plan), false);    // 내가 확인함
  assert.equal(needsCheck(camp({ info: INFO, fetch_state: 'read_fail' }), plan), false);  // PC 가 못 읽은 것은 내가 확인할 일이 아님
});

test('PC 가 못 읽은 캠페인: 읽어 둔 것은 그대로 보이고 할 일로 안 뜸', () => {
  // 2026-12-26 0시: 사이트가 안 열려 21건이 한꺼번에 '읽기 실패'가 되며 홈이 그 줄로 덮임
  const kept = camp({ info: INFO, raw: { guide: 'x', address: '서울 마포구 가상로 1' }, fetch_state: 'read_fail' });
  const fresh = camp({ cid: '2', title: '새 가게', site_status: 'applied', selected_at: null, fetch_state: 'read_fail', raw: null, info: null, dates: null });
  assert.equal(unread(kept), false);                        // 읽어 둔 것이 있으면 못 읽은 것이 아님
  assert.equal(unread(fresh), true);
  const items = itemsOf({ campaigns: [kept, fresh], plans: {}, submits: [] });
  assert.deepEqual(todos(items, TODAY).map((t) => `${t.key}:${t.kind}`), ['gangnam/1:reserve']);
  assert.ok(brief(items[0]).rows.some(([k, v]) => k === '주소' && v === '서울 마포구 가상로 1'));
  assert.deepEqual(brief(items[1]), { red: [], rows: [['안내', 'PC가 아직 못 읽음 · 다음 수집 때 다시 읽음']] });
  const now = '2026-12-13T12:00:00Z';
  assert.equal(syncAlert([{ ok: true, finished_at: '2026-12-13T00:00:00Z', counts: { failed: 3 } }], now).failed, 3);
  assert.equal(syncAlert([{ ok: true, finished_at: '2026-12-13T00:00:00Z' }], now).failed, 0);
  assert.equal(syncAlert([{ ok: false, message: 'x', finished_at: '2026-12-13T00:00:00Z', counts: { failed: 3 } }], now).failed, 0);   // 실패 회차는 빨간 줄 하나로
});

test('신청한 메뉴: 카드에 보이고 예약 화면의 메뉴 선택지를 미리 고름', () => {
  const info = { ...INFO, menu_options: ['오코노미야끼', '야끼소바'] };
  const c = camp({ raw: { guide: 'x', applied_menu: '오코노미야끼, 1인 1음료' } });
  assert.equal(appliedPick(c, info), '오코노미야끼');
  assert.equal(appliedPick(c, { ...INFO, menu_options: ['야끼소바'] }), null);    // 선택지에 없으면 미리 고르지 않음
  assert.equal(appliedPick(camp({ raw: { guide: 'x' } }), info), null);
  const it = itemsOf({ campaigns: [{ ...c, info }], plans: {}, submits: [] })[0];
  assert.ok(brief(it).rows.some(([k, v]) => k === '신청한 메뉴' && v === '오코노미야끼, 1인 1음료'));
  const plain = itemsOf({ campaigns: [camp({ raw: { guide: 'x' }, info })], plans: {}, submits: [] })[0];
  assert.ok(!brief(plain).rows.some(([k]) => k === '신청한 메뉴'));
});

test('필수사항: 제한은 빨강으로 따로, 글 쓰는 법은 안 넣음', () => {
  const info = { must: { warn: ['1인 체험 불가'], visit: ['칵테일 1잔 이상 주문'], upload: ['네이버 블로그', '네이버 클립'] },
    write: { min_chars: 1000, min_photos: 15, video: true, min_videos: 2, kw_title: 1, kw_body: 3, extra: ['제목에 키워드'] } };
  assert.deepEqual(mustLines(info), { red: ['1인 체험 불가'], plain: ['칵테일 1잔 이상 주문', '올릴 곳: 네이버 블로그 · 네이버 클립', '사진 15장 이상 · 동영상 2개 이상'] });
  assert.deepEqual(mustLines({ write: { min_photos: null, video: true } }), { red: [], plain: ['동영상'] });   // 예전 정리본
  assert.deepEqual(mustLines(null), { red: [], plain: [] });
});

test('문자 양식: 메뉴 칸', () => {
  const v = { name: '홍길동', date: '2026-12-05', time: '19:00', people: 2 };
  assert.equal(fillTemplate('{성함}/{메뉴}/{인원}', { ...v, menu: 'A코스' }), '홍길동/A코스/2명');
  assert.equal(fillTemplate('{성함}/{메뉴}', v), '홍길동/__');   // 아직 안 고른 칸은 빈칸 표시
});

const HEAD = '안녕하세요. 네이버 블로거 길동이라고 합니다. 강남맛집 체험단에 선정해주신거에 감사드립니다.\n예약 필수라 하여 연락드립니다.\n\n';
const TAIL = '\n\n예약이 가능할까요?';

test('예약 문자: 위아래 말은 늘 같고 가운데 양식만 가게마다 다름', () => {
  const v = { name: '홍길동', nick: '길동이', date: '2026-12-05', time: '19:00', people: 2, menu: '곱창' };
  const of = (info) => fillTemplate(smsTemplate(info, '강남맛집'), v);
  const basic = '성함: 홍길동\n방문날짜: 12월 5일(토)\n방문시간: 19시 00분\n인원: 2명';
  assert.equal(of(null), HEAD + basic + TAIL);                                               // 공고에 양식이 없으면 기본 양식
  assert.equal(of({ menu_options: ['곱창', '알곱창'] }), `${HEAD}${basic}\n메뉴: 곱창${TAIL}`);   // 메뉴 칸은 양식 끝에, 맺음말 앞
  assert.equal(of({ reserve: { template: '강남맛집/가게/{성함}/{인원}' } }), `${HEAD}강남맛집/가게/홍길동/2명${TAIL}`);
  assert.equal(fillTemplate(smsTemplate(null, '강남맛집'), { name: '홍길동', nick: '길동이', people: 2 }),
    `${HEAD}성함: 홍길동\n방문날짜: __월 __일(__)\n방문시간: __시 __분\n인원: 2명${TAIL}`);          // 고르기 전
});

test('예약 문자: 닉네임은 PC 가 넣어 준 것이 먼저, 없으면 설정 값', () => {
  const info = { reserve: { template: null, nick: '사이트별명이' } };
  assert.ok(fillTemplate(smsTemplate(info, '강남맛집'), { nick: '길동이' }).startsWith('안녕하세요. 네이버 블로거 사이트별명이라고 합니다.'));
  assert.deepEqual(missingSlots(smsTemplate(info, '강남맛집'), { name: '홍길동' }), []);
  assert.deepEqual(missingSlots(smsTemplate(null, '강남맛집'), { name: '홍길동' }), ['닉네임']);
  assert.ok(smsTemplate(null, '').includes('합니다. 체험단에 선정해주신거에'));                    // 사이트 이름을 안 적은 손 추가 캠페인
});

test('예약 문자: 어느 가게 체험단인지 첫 줄에 적음', () => {
  const head = (site, title) => smsTemplate({ reserve: { nick: '길동이' } }, site, undefined, title).split('\n')[0];
  const line = (who) => `안녕하세요. 네이버 블로거 길동이라고 합니다. ${who}체험단에 선정해주신거에 감사드립니다.`;
  assert.equal(head('강남맛집', '[서울 용산] 모토카레시'), line('강남맛집 [서울 용산] 모토카레시 '));
  assert.equal(head('', ' 숲속베이커리 망원점 '), line('숲속베이커리 망원점 '));                       // 사이트 이름을 안 적은 손 추가 캠페인
  assert.equal(head('강남맛집'), line('강남맛집 '));                                               // 제목을 모르면 사이트 이름만
});

test('제공은 한 덩어리로, 같은 말은 한 번만', () => {
  assert.equal(offerText({ offer: '4만원 체험권 (2인기준)' }, { support: '4만원 체험권 (2인 기준)', menu: null }), '4만원 체험권 (2인 기준)');
  assert.equal(offerText({ offer: 'x' }, { support: 'A 또는 B 중 택1', menu: 'A 또는 B', menu_options: ['A', 'B'] }), 'A 또는 B 중 택1');
  assert.equal(offerText({ offer: 'x' }, { support: '2인 체험권', menu_options: ['A코스', 'B코스'] }), '2인 체험권\nA코스\nB코스');
  assert.equal(offerText({ offer: '빵 2만원' }, null), '빵 2만원');
});

test('폰에 쌓인 변경을 서버 사본 위에 얹기', () => {
  const server = { campaigns: [camp()], plans: { 'gangnam/1': { people: 2, visited: false } },
    submits: [{ id: 5, req_id: 'r1', site: 'gangnam', cid: '1', url: 'u', status: 'done' }], runs: [] };
  const outbox = [
    { type: 'plan', site: 'gangnam', cid: '1', patch: { visited: true } },
    { type: 'submit', req_id: 'r1', site: 'gangnam', cid: '1', url: 'u', at: 't' },     // 서버가 이미 받아 완료한 요청
    { type: 'submit', req_id: 'r2', site: 'gangnam', cid: '1', url: 'u2', at: 't' },
    { type: 'campaign', row: camp({ site: 'manual', cid: 'm1', source: 'manual', title: '손추가' }) },
    { type: 'delete', site: 'manual', cid: 'm0' },
  ];
  const st = applyOutbox({ ...server, campaigns: [...server.campaigns, camp({ site: 'manual', cid: 'm0' })] }, outbox);
  assert.deepEqual(st.plans['gangnam/1'], { people: 2, visited: true });
  assert.equal(st.submits.length, 2);
  assert.equal(st.submits.find((s) => s.req_id === 'r1').status, 'done');
  assert.equal(st.submits.find((s) => s.req_id === 'r2').pending, true);
  assert.deepEqual(st.campaigns.map((c) => c.cid), ['1', 'm1']);
  assert.equal(server.plans['gangnam/1'].visited, false);                               // 원본은 안 바뀜
  assert.equal(itemsOf(st).find((i) => i.key === 'gangnam/1').stage, 'done');
});

test('오늘 할 일과 달력', () => {
  const st = { runs: [], submits: [{ id: 1, site: 'gangnam', cid: '3', status: 'failed' }],
    campaigns: [camp({ info: INFO, fetch_state: 'check' }), camp({ cid: '2', dates: { review_end: '2026-12-15' } }), camp({ cid: '3' }),   // 1번은 날짜가 의심스러움
      camp({ cid: '4', site_status: 'applied', selected_at: null, dates: { announce: '2026-12-20' } })],
    plans: { 'gangnam/2': { sms_sent_at: 'x', confirmed: true, visit_at: '2026-12-14T13:00' } } };
  const items = itemsOf(st);
  const list = todos(items, TODAY).map((t) => `${t.key}:${t.kind}`);
  assert.deepEqual(list, ['gangnam/3:submit', 'gangnam/2:due', 'gangnam/2:visit', 'gangnam/1:check', 'gangnam/1:reserve']);
  assert.deepEqual(todos(items, TODAY).map((t) => t.type), ['deadline', 'deadline', 'visit', 'etc', 'reserve']);   // 색은 종류로만 정함
  const ev = calendarEvents(items);
  assert.deepEqual(ev['2026-12-14'].map((e) => e.type), ['visit']);
  assert.deepEqual(ev['2026-12-15'].map((e) => e.type), ['deadline']);
  assert.deepEqual(ev['2026-12-20'].map((e) => e.type), ['announce']);
  assert.equal(ev['2027-01-01'].length, 2);
});

test('마지막 수집 표시', () => {
  const now = '2026-12-13T12:00:00Z';
  assert.equal(syncAlert([], now).level, 'none');
  assert.equal(syncAlert([{ ok: true, finished_at: '2026-12-13T00:00:00Z' }], now).level, 'ok');
  assert.equal(syncAlert([{ ok: true, finished_at: '2026-12-12T00:00:00Z' }], now).level, 'yellow');
  assert.equal(syncAlert([{ ok: false, message: 'login', finished_at: '2026-12-13T09:00:00Z' },
    { ok: true, finished_at: '2026-12-12T23:00:00Z' }], now).level, 'login');
  assert.equal(syncAlert([{ ok: false, message: 'x', finished_at: '2026-12-13T09:00:00Z' }], now).level, 'red');
});

test('수집 표시는 사이트마다 따로 보고 가장 나쁜 쪽을 보여 줌', () => {
  const now = '2026-12-28T12:00:00Z';
  const g = (over) => ({ site: 'gangnam', ok: true, finished_at: '2026-12-28T10:00:00Z', ...over });
  const s = (over) => ({ site: 'seoulouba', ok: true, finished_at: '2026-12-28T09:00:00Z', ...over });
  const fine = syncAlert([g(), s()], now);
  assert.deepEqual([fine.level, fine.at, fine.failed], ['ok', '2026-12-28T10:00:00Z', 0]);
  // 서울오빠만 로그인이 풀리면 서울오빠 이름으로, 강남맛집 성공 시각은 그대로
  const lost = syncAlert([g(), s({ ok: false, message: 'login' }), s({ finished_at: '2026-12-27T09:00:00Z' })], now);
  assert.equal(lost.level, 'login'); assert.equal(lost.site, 'seoulouba'); assert.equal(lost.at, '2026-12-28T10:00:00Z');
  // 강남맛집 최신 회차(23:50)가 실패 → 서울오빠는 멀쩡해도 강남맛집이 빨강
  assert.equal(syncAlert([g({ ok: false, message: 'x' }), s()], now).site, 'gangnam');
  // 하루 한 번 도는 서울오빠는 30시간 전이라도 정상, 강남맛집은 30시간 전이면 노랑
  const old = '2026-12-27T06:00:00Z';
  assert.equal(syncAlert([s({ finished_at: old })], now).level, 'ok');
  assert.equal(syncAlert([g({ finished_at: old })], now).level, 'yellow');
  assert.equal(syncAlert([s({ finished_at: '2026-12-26T09:00:00Z' })], now).level, 'yellow');
  // 못 읽은 캠페인 수는 사이트 합계, 실패한 사이트는 0으로 셈
  assert.equal(syncAlert([g({ counts: { failed: 2 } }), s({ counts: { failed: 1 } })], now).failed, 3);
});

test('고를 메뉴가 있으면 문자 양식에 메뉴 칸이 항상 있음', () => {
  const of = (template, menu_options) => smsTemplate({ reserve: { template }, menu_options }, '강남맛집').split('\n\n').slice(1, -1).join('\n\n');
  assert.equal(of('가게/{성함}/{인원}', ['A', 'B']), '가게/{성함}/{인원}/{메뉴}');
  assert.equal(of('성함: {성함}\n인원: {인원}', ['A', 'B']), '성함: {성함}\n인원: {인원}\n메뉴: {메뉴}');
  assert.equal(of('{메뉴}/{성함}', ['A', 'B']), '{메뉴}/{성함}');
  assert.equal(of('가게/{성함}', []), '가게/{성함}');
  assert.equal(of('가게/{성함}', ['A']), '가게/{성함}');
});

test('날짜를 고르기 전에는 평일·주말 시간을 합쳐서 보임', () => {
  const list = slots({ hours: { weekday: ['13:00', '20:00'], weekend: ['11:00', '19:00'] } }, null, TODAY).list;
  assert.equal(list[0].t, '11:00');
  assert.equal(list.at(-1).t, '20:00');
  assert.equal(list.length, 19);                                  // 겹치는 시간은 한 번만
  assert.ok(list.every((x) => x.state === 'ok'));
});

test('숫자를 누르면 나오는 목록은 가까운 날짜부터', () => {
  const it = (cid, stage, dates, visit_at) => ({ c: camp({ cid, dates }), plan: { visit_at }, stage });
  const t = tally([it('a', 'waiting', { announce: '2026-12-20' }), it('b', 'waiting', { announce: '2026-12-16' }), it('c', 'waiting', {}),
    it('d', 'need_reserve', { review_end: '2027-01-06' }), it('e', 'need_reserve', { review_end: '2027-01-01' }),
    it('f', 'confirmed', {}, '2026-12-26T17:00'), it('g', 'confirmed', {}, '2026-12-18T12:00')], TODAY);
  const ids = (l) => l.map((i) => i.c.cid).join('');
  assert.deepEqual([ids(t.waiting), ids(t.selected), ids(t.booked)], ['bac', 'ed', 'gf']);
});

test('목록 카드: 알아야 할 것을 한 장에', () => {
  const info = { ...INFO, reserve: { ...INFO.reserve, min_people: 2 }, support: '택1 체험권 2인분', menu: null, menu_options: ['곱창', '막창'], menu_prices: { 곱창: 13000 },
    must: { warn: ['1인 방문 불가'], visit: ['칵테일 1잔 주문'], upload: ['네이버 블로그', '네이버 클립'] }, shoot: ['메뉴판'],
    write: { min_chars: 1000, min_photos: 15, video: true, min_videos: null, map_link: true, kw_title: 3, kw_body: 3, extra: ['계정 첨부'] } };
  const b = brief({ c: camp({ offer: '3만원 체험권 (2인 기준)', raw: { address: '서울 동작구 1' } }), plan: {}, stage: 'need_reserve', info });
  assert.deepEqual(b.red, ['1인 방문 불가']);
  assert.deepEqual(Object.fromEntries(b.rows), {
    제공: '택1 체험권 2인분', 인원: '2인 기준 · 2명부터', '메뉴 택1': '곱창 · 13,000원\n막창', '방문 가능': availText(info),
    '할 일': '칵테일 1잔 주문\n찍기: 메뉴판', '올릴 곳': '네이버 블로그 · 네이버 클립 · 당근 스토리',
    글: '1,000자 이상 · 사진 15장 이상 · 동영상 · 지도\n키워드 제목 3회 · 본문 3회\n스폰서 배너를 글 맨 위에 (PC에서 복사)\n계정 첨부',
    '리뷰 마감': '1월 1일(금)', 주소: '서울 동작구 1' });
});

test('목록 카드: 발표 전·예약한 뒤·정리 안 된 것', () => {
  const rows = (o) => Object.fromEntries(brief({ plan: {}, info: null, ...o }).rows);
  const wait = rows({ c: camp({ offer: '상품권 (30만원)', kind: 'delivery', raw: {} }), stage: 'waiting' });
  assert.deepEqual(wait, { 제공: '상품권 (30만원)', 발표: '12월 11일(금)', '리뷰 마감': '1월 1일(금)' });       // 배송은 방문 시간이 없음
  const booked = brief({ c: camp(), plan: { visit_at: '2026-12-26T17:00', people: 2 }, info: INFO, stage: 'confirmed' }).rows;
  assert.deepEqual(booked[0], ['방문일', '12월 26일(토) 17:00 · 2명']);
  assert.ok(!booked.some(([k]) => k === '방문 가능'));                                                          // 날짜를 잡았으면 언제 되는지는 필요 없음
});

test('올릴 곳: 신청할 때 쓴 곳까지 같이', () => {
  const info = (upload) => ({ must: { upload } });
  const c = (raw, o) => camp({ source: 'collector', channel: 'Blog', raw, ...o });
  assert.deepEqual(uploadTo(c({ channels: ['네이버 클립', '당근 스토리'] }), info(['네이버 블로그', '네이버 클립'])), ['네이버 블로그', '네이버 클립', '당근 스토리']);
  assert.deepEqual(uploadTo(c({ channels: [] }), info(['네이버 블로그'])), ['네이버 블로그']);                           // 신청 글에 블로그만 쓴 곳
  assert.deepEqual(uploadTo(c({}), null), ['네이버 블로그', '네이버 클립', '당근 스토리']);                              // 신청 글을 못 읽었으면 늘 쓰는 곳
  assert.deepEqual(uploadTo(c({}, { kind: 'delivery' }), null), ['네이버 블로그']);
  assert.deepEqual(uploadTo(camp({ source: 'manual', raw: {} }), null), []);
});

test('자세히: 강남맛집은 로그인 확인을 거쳐 그 캠페인으로', () => {
  const url = 'https://xn--939au0g4vj8sq.net/cp/?id=2383360';
  assert.equal(siteHref(camp({ url })), `https://xn--939au0g4vj8sq.net/bbs/login.php?url=${encodeURIComponent(url)}`);
  assert.equal(siteHref(camp({ site: 'manual', url: 'https://example.com/a' })), 'https://example.com/a');
  assert.equal(siteHref(camp({ url: 'javascript:alert(1)' })), '');
  assert.equal(siteHref(camp({ url: null })), '');
});

test('네이버지도: 가게 이름 + 구로 찾고, 안드로이드는 앱이 바로 열림', () => {
  const c = camp({ title: '[서울 동작] 곱나맛있쭈', raw: { address: '서울 동작구 노량진동 123-11 1층' } });
  const q = encodeURIComponent('곱나맛있쭈 동작구');
  assert.equal(mapHref(c, false), `https://map.naver.com/p/search/${q}`);
  const app = mapHref(c, true);
  assert.ok(app.startsWith(`intent://search?query=${q}&appname=`) && app.endsWith(';end'));
  assert.ok(app.includes('#Intent;scheme=nmap;') && app.includes('package=com.nhn.android.nmap;'));
  assert.ok(app.includes(`S.browser_fallback_url=${encodeURIComponent(mapHref(c, false))};`));                  // 앱이 없으면 웹 지도
  assert.equal(mapHref(camp({ raw: {} }), true), '');                                                           // 주소가 없으면 단추도 없음
});

test('점심·저녁으로 나뉜 체험 시간, 주말이 안 되는 곳', () => {
  const info = { hours: { weekday: ['13:00', '19:30'], weekend: null, gap: ['14:30', '17:30'], closed_days: ['sat', 'sun'] } };
  assert.equal(availText(info), '평일 13:00~14:30, 17:30~19:30\n토·일 불가');                                  // 안 되는 주말에 시간을 지어내지 않음
  const ok = slots(info, '2026-12-16', TODAY).list.filter((s) => s.state === 'ok').map((s) => s.t);
  assert.deepEqual(ok, ['13:00', '13:30', '14:00', '14:30', '17:30', '18:00', '18:30', '19:00', '19:30']);
  assert.equal(availText({ hours: { weekday: ['13:00', '20:00'] } }), '평일 13:00~20:00\n주말 시간 안내 없음 · 가게에 확인');
  assert.equal(availText({ shop: { open: '11:00', close: '14:00', closed_days: ['sat', 'sun'] } }), '평일 11:00~14:00\n토·일 불가');
});

test('양식의 선정 날짜 칸은 발표일로 채움', () => {
  const tpl = (template, picked) => smsTemplate({ reserve: { nick: '길동이', template } }, '강남맛집', picked);
  assert.match(tpl('○월 ○일에 선정된 강남맛집 (길동이,{성함})입니다. {날짜} {시간}', '2026-12-16'), /\n12월 16일에 선정된 강남맛집 \(길동이,\{성함\}\)입니다\. \{날짜\} \{시간\}\n/);
  assert.match(tpl('{날짜}에 선정된 사람입니다. {날짜} 방문', '2026-12-06'), /\n12월 6일에 선정된 사람입니다\. \{날짜\} 방문\n/);   // 정리기가 방문 날짜 칸으로 잘못 옮긴 경우
  assert.match(tpl('○월 ○일에 선정된', null), /○월 ○일에 선정된/);                                                          // 발표일을 모르면 그대로 둠
});

test('찍을 것: 어느 가게에나 붙는 줄은 빼고 그 가게만의 것만 남김', () => {
  assert.deepEqual(shootOwn({ shoot: ['사진 다양하게 정성껏 촬영', '동영상 촬영', '동영상', '다양한 사진', '사진을 정성껏 다양하게 찍기', '인테리어',
    '다양한 사진 15장 이상', '영상 1개 또는 GIF', '동영상: 메인 메뉴 위주'] }), ['인테리어', '다양한 사진 15장 이상', '영상 1개 또는 GIF', '동영상: 메인 메뉴 위주']);
  assert.deepEqual(shootOwn(null), []);
  assert.equal(SHOOT_TIPS.length, 5);
  const rows = Object.fromEntries(brief({ c: camp(), plan: {}, stage: 'need_reserve', info: { ...INFO, shoot: ['동영상 촬영', '메뉴판'] } }).rows);
  assert.match(rows['할 일'], /찍기: 메뉴판$/);
});
