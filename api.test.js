import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from './api.js';

/** @param {Function} route 요청별 가짜 응답. @param {boolean} linked 이미 PC가 승인한 폰으로 시작할지 */
function setup(route = () => null, linked = true) {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const t = { calls: [], online: true, clock: Date.parse('2026-12-13T00:00:00Z'), store, role: 'phone' };
  const fetch = async (url, opt = {}) => {
    if (!t.online) throw new TypeError('Failed to fetch');
    const call = { url, method: opt.method || 'GET', headers: opt.headers, body: opt.body && JSON.parse(opt.body) };
    t.calls.push(call);
    const r = route(call) || (url.endsWith('/rpc/rv_role') ? { body: t.role } : url.endsWith('/rpc/rv_pair_request') ? { body: '482913' }
      : { body: url.includes('select=') ? [] : null });
    const status = r.status || 200;
    return { ok: status < 300, status, json: async () => r.body, text: async () => (r.body == null ? '' : JSON.stringify(r.body)) };
  };
  let n = 0;
  t.api = createApi({ url: 'https://x.supabase.co', key: 'pub', fetch, storage,
    now: () => new Date(t.clock).toISOString(), uuid: () => `req-${n += 1}` });
  if (linked) { store.set('rv.key', JSON.stringify('k1')); store.set('rv.link', JSON.stringify({ status: 'ok' })); }
  return t;
}
const rest = (t) => t.calls.filter((c) => c.url.includes('/rest/v1/') && !c.url.endsWith('/rpc/rv_role'));

test('연결된 폰은 요청마다 공개 키와 내 열쇠를 헤더로만 보냄', async () => {
  const t = setup();
  assert.equal(t.api.linked(), true);
  await t.api.pull();
  assert.equal(rest(t).length, 4);
  assert.ok(t.calls.every((c) => c.headers.apikey === 'pub' && c.headers['x-rv-key'] === 'k1' && !c.headers.Authorization));
  assert.ok(t.calls.every((c) => !c.url.includes('k1') && !JSON.stringify(c.body ?? '').includes('k1')));
});

test('처음엔 연결 번호를 받고 PC가 승인하면 연결됨. 서버로는 열쇠의 해시만 감', async () => {
  const t = setup(undefined, false);
  t.role = null;
  assert.deepEqual(t.api.link(), { status: 'none' });
  assert.equal(await t.api.requestLink(), '482913');
  const key = JSON.parse(t.store.get('rv.key'));
  assert.match(key, /^[0-9a-f]{64}$/);
  const ask = t.calls.at(-1);
  assert.match(ask.body.p_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(ask).includes(key));
  assert.equal(t.api.link().status, 'pending');
  assert.equal(t.api.link().code, '482913');
  assert.equal(await t.api.checkLink(), false);
  await assert.rejects(t.api.pull(), (e) => e.auth === true);
  assert.equal(t.api.link().status, 'pending');                  // 승인 전에는 그대로 기다림
  t.role = 'phone';
  assert.equal(await t.api.checkLink(), true);
  assert.equal(t.api.linked(), true);
  await t.api.pull();
});

test('오프라인에서 고친 것은 폰에 쌓였다가 바꾼 칸만 올라감', async () => {
  const t = setup();
  t.store.set('rv.cache', JSON.stringify({ campaigns: [], plans: { 'gangnam/1': { people: 2 } }, submits: [], runs: [] }));
  t.online = false;
  await t.api.savePlan('gangnam', '1', { visited: true });
  assert.deepEqual(t.api.state().plans['gangnam/1'], { people: 2, visited: true });
  assert.equal(t.api.pendingCount(), 1);
  await assert.rejects(t.api.pull());
  assert.equal(t.api.state().plans['gangnam/1'].visited, true);      // 사본으로 계속 열림
  t.online = true;
  await t.api.flush();
  const sent = rest(t).at(-1);
  assert.ok(sent.url.endsWith('/rpc/rv_plan_merge'));
  assert.deepEqual(sent.body, { p_site: 'gangnam', p_cid: '1', p_patch: { visited: true } });
  assert.equal(t.api.pendingCount(), 0);
  assert.deepEqual(t.api.state().plans['gangnam/1'], { people: 2, visited: true });
});

test('제출 요청은 응답을 못 받아도 같은 번호로 다시 보내 겹치지 않음', async () => {
  let fail = true;
  const t = setup((c) => (c.url.includes('rv_submits') && c.method === 'POST' && fail ? { status: 503 } : null));
  await t.api.requestSubmit('gangnam', '1', 'https://blog.naver.com/x/1');
  assert.equal(t.api.pendingCount(), 1);
  assert.equal(t.api.state().submits[0].pending, true);
  fail = false;
  await t.api.flush();
  const posts = rest(t).filter((c) => c.url.includes('rv_submits'));
  assert.equal(posts.length, 2);
  assert.deepEqual(posts.map((c) => c.body[0].req_id), ['req-1', 'req-1']);
  assert.ok(posts[1].headers.Prefer.includes('ignore-duplicates'));
  assert.deepEqual(Object.keys(posts[1].body[0]).sort(), ['cid', 'req_id', 'site', 'url']);   // 상태는 폰이 안 보냄
  assert.equal(t.api.state().submits[0].status, 'requested');
  assert.equal(t.api.pendingCount(), 0);
});

test('서버가 거절한 변경은 치우고 뒤의 것을 계속 올림', async () => {
  const t = setup((c) => (c.body?.p_cid === 'bad' ? { status: 403, body: { message: 'denied' } } : null));
  t.online = false;
  await t.api.savePlan('gangnam', 'bad', { a: 1 });
  await t.api.savePlan('gangnam', 'good', { b: 2 });
  t.online = true;
  await t.api.flush();
  assert.equal(t.api.pendingCount(), 0);
  assert.equal(t.api.rejected().length, 1);
  assert.deepEqual(t.api.state().plans['gangnam/good'], { b: 2 });
  assert.equal(t.api.state().plans['gangnam/bad'], undefined);
});

test('PC에서 연결을 끊으면 다음 동기화 때 폰에 남긴 것을 다 지움', async () => {
  const t = setup();
  t.api.saveProfile({ name: '홍길동' });
  await t.api.savePlan('gangnam', '1', { visited: true });
  await t.api.pull();
  t.role = null;
  await assert.rejects(t.api.pull(), (e) => e.auth === true);
  assert.deepEqual([...t.store.keys()], []);
  assert.equal(t.api.linked(), false);
});

test('손으로 추가·삭제, 내 정보는 서버로 안 나감', async () => {
  const t = setup();
  t.api.saveProfile({ name: '홍길동', phone: '010-1234-5678', nick: '길동이' });
  const row = await t.api.saveManual({ title: '레뷰 캠페인', kind: 'visit', site_status: 'selected' });
  assert.equal(row.site, 'manual');
  assert.equal(row.source, 'manual');
  await t.api.savePlan('manual', row.cid, { people: 2 });
  await t.api.removeManual(row.cid);
  const kinds = rest(t).map((c) => `${c.method} ${c.url.split('/rest/v1/')[1].split('?')[0]}`);
  assert.deepEqual(kinds, ['POST rv_campaigns', 'POST rpc/rv_plan_merge', 'DELETE rv_campaigns']);
  assert.ok(rest(t).at(-1).url.includes('site=eq.manual'));
  assert.equal(t.api.state().campaigns.length, 0);
  assert.deepEqual(t.api.profile(), { name: '홍길동', phone: '010-1234-5678', nick: '길동이' });
  assert.ok(!JSON.stringify(t.calls).includes('홍길동'));
});

test('이 폰 연결 끊기: 폰에 남긴 것을 다 지우고 서버의 내 줄도 지움', async () => {
  const t = setup();
  t.api.saveProfile({ name: '홍길동' });
  t.online = false;
  await t.api.savePlan('gangnam', '1', { visited: true });
  t.online = true;
  await t.api.unlink();
  assert.deepEqual([...t.store.keys()], []);
  const out = t.calls.at(-1);
  assert.ok(out.method === 'DELETE' && out.url.includes('/rest/v1/rv_devices') && out.headers['x-rv-key'] === 'k1');
});

test('올리는 사이 연결을 끊으면 지운 것을 되살리지 않음', async () => {
  let t;
  t = setup((c) => { if (c.url.includes('rpc/rv_plan_merge')) t.store.clear(); return null; });
  await t.api.savePlan('gangnam', '1', { visited: true });
  assert.deepEqual([...t.store.keys()], []);
});

test('서버가 401로 막았을 때: 연결이 살아 있으면 그 변경만 치우고, 연결이 풀렸으면 폰을 비움', async () => {
  const t = setup((c) => (c.url.includes('rv_campaigns') ? { status: 401, body: { message: 'row-level security' } } : null));
  await t.api.saveManual({ title: 'x', kind: 'visit', site_status: 'selected' });
  assert.equal(t.api.pendingCount(), 0);
  assert.equal(t.api.rejected().length, 1);
  t.role = null;
  await t.api.saveManual({ title: 'y', kind: 'visit', site_status: 'selected' });
  assert.deepEqual([...t.store.keys()], []);
});
