import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stageOf, tally, slots, dayOff, fillTemplate, missingSlots, smsHref, mapHref, dday, ddayLabel, fmtDate, fmtTime,
  effectiveInfo, needsCheck, applyOutbox, itemsOf, todos, calendarEvents, monthGrid, syncAlert, phonesIn,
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

test('진행 중 3건 세기', () => {
  const mk = (stage, c = camp()) => ({ stage, c });
  const two = [mk('need_reserve'), mk('confirmed'), mk('waiting')];
  assert.deepEqual(tally(two), { active: 2, waiting: 1, level: 'ok' });
  assert.equal(tally([...two, mk('need_reserve')]).active, 3);                       // 선정 직후 +1
  assert.equal(tally([...two, mk('done')]).active, 2);                               // 제출 완료 직후 -1
  assert.equal(tally([...two, mk('dropped'), mk('ended'), mk('missed')]).active, 2); // 탈락·종료 안 셈
  assert.equal(tally([...two, mk('submit_failed')]).active, 3);                      // 제출 실패는 셈
  assert.equal(tally([...two, mk('need_receive', camp({ kind: 'delivery' }))]).active, 3);
  const manual = (needs) => camp({ site: 'manual', source: 'manual', raw: { needs_review: needs } });
  assert.equal(tally([...two, mk('need_reserve', manual(true))]).active, 3);
  assert.equal(tally([...two, mk('need_reserve', manual(false))]).active, 2);
  assert.equal(tally([...two, mk('visited'), mk('waiting')]).level, 'yellow');       // 진행 3 + 대기 2
  assert.equal(tally([...two, mk('visited'), mk('sms_sent')]).level, 'red');         // 4번째 선정
});

test('시간 버튼: 평일·주말·브레이크타임·마지막 주문', () => {
  const wed = slots(INFO, '2026-12-16', TODAY);
  assert.equal(wed.off, null);
  assert.equal(wed.list[0].t, '13:00');
  assert.equal(wed.list.at(-1).t, '19:30');
  const state = (r, t) => r.list.find((x) => x.t === t).state;
  assert.equal(state(wed, '13:00'), 'ok');
  assert.equal(state(wed, '15:00'), 'break');
  assert.equal(state(wed, '16:30'), 'break');
  assert.equal(state(wed, '17:00'), 'ok');
  assert.equal(state(wed, '19:00'), 'ok');
  assert.equal(state(wed, '19:30'), 'off');                     // 마지막 주문 시각 이후
  const sat = slots(INFO, '2026-12-19', TODAY);
  assert.equal(sat.list[0].t, '11:00');
  assert.equal(sat.list.at(-1).t, '18:30');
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
  assert.equal(fillTemplate(parts, {}), '성함: |방문날짜: 월 일|방문시간: 시 분|인원: ');
  assert.deepEqual(missingSlots(INFO.reserve.template, { name: '' }), ['성함']);
});

test('문자·지도 주소', () => {
  const href = smsHref('010-5123-0210', '안녕 & 예약?\n둘째 줄 #1');
  assert.ok(href.startsWith('sms:01051230210?body='));
  assert.equal(decodeURIComponent(href.split('body=')[1]), '안녕 & 예약?\n둘째 줄 #1');
  assert.ok(!/[\n&#? ]/.test(href.split('body=')[1]));
  assert.equal(mapHref('서울 종로구 1'), 'https://map.naver.com/p/search/' + encodeURIComponent('서울 종로구 1'));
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

test('정리본: 확인 전에는 확인 필요, 원문이 바뀌면 예전 수정은 버림', () => {
  const c = camp({ info: INFO });
  assert.equal(needsCheck(c, {}), true);
  const plan = { info_ok_hash: 'h1', info_edit: { reserve: { ...INFO.reserve, phone: '010-0000-0000' } } };
  assert.equal(needsCheck(c, plan), false);
  assert.equal(effectiveInfo(c, plan).reserve.phone, '010-0000-0000');
  const changed = camp({ info: INFO, raw_hash: 'h2' });
  assert.equal(needsCheck(changed, plan), true);
  assert.equal(effectiveInfo(changed, plan).reserve.phone, '010-5123-0210');
  assert.equal(needsCheck(camp({ info: null }), {}), false);
  assert.equal(needsCheck(camp({ info: null, fetch_state: 'check' }), {}), true);       // 날짜가 의심스러움
  assert.equal(needsCheck(camp({ info: null, fetch_state: 'check' }), plan), false);    // 내가 확인함
  assert.equal(needsCheck(camp({ info: INFO, fetch_state: 'read_fail' }), plan), true);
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
    campaigns: [camp({ info: INFO }), camp({ cid: '2', dates: { review_end: '2026-12-15' } }), camp({ cid: '3' }),
      camp({ cid: '4', site_status: 'applied', selected_at: null, dates: { announce: '2026-12-20' } })],
    plans: { 'gangnam/2': { sms_sent_at: 'x', confirmed: true, visit_at: '2026-12-14T13:00' } } };
  const items = itemsOf(st);
  const list = todos(items, TODAY).map((t) => `${t.key}:${t.kind}`);
  assert.deepEqual(list, ['gangnam/3:submit', 'gangnam/2:due', 'gangnam/2:visit', 'gangnam/1:check', 'gangnam/1:reserve']);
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
