import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from './api.js';

const SESSION = { access_token: 'tok1', refresh_token: 'ref1', expires_in: 3600 };

function setup(route = () => null) {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const t = { calls: [], online: true, clock: Date.parse('2026-12-13T00:00:00Z'), store };
  const fetch = async (url, opt = {}) => {
    if (!t.online) throw new TypeError('Failed to fetch');
    const call = { url, method: opt.method || 'GET', headers: opt.headers, body: opt.body && JSON.parse(opt.body) };
    t.calls.push(call);
    const r = route(call) || (url.includes('/auth/v1/') ? { body: SESSION } : { body: url.includes('select=') ? [] : null });
    const status = r.status || 200;
    return { ok: status < 300, status, json: async () => r.body, text: async () => (r.body == null ? '' : JSON.stringify(r.body)) };
  };
  let n = 0;
  t.api = createApi({ url: 'https://x.supabase.co', key: 'pub', fetch, storage,
    now: () => new Date(t.clock).toISOString(), uuid: () => `req-${n += 1}` });
  return t;
}
const rest = (t) => t.calls.filter((c) => c.url.includes('/rest/v1/'));

test('로그인하면 요청에 내 토큰과 공개 키가 실림', async () => {
  const t = setup();
  assert.equal(t.api.signedIn(), false);
  assert.equal(await t.api.signIn('a@b.c', 'pw'), true);
  assert.equal(t.api.signedIn(), true);
  await t.api.pull();
  assert.equal(rest(t).length, 4);
  assert.ok(rest(t).every((c) => c.headers.Authorization === 'Bearer tok1' && c.headers.apikey === 'pub'));
});

test('오프라인에서 고친 것은 폰에 쌓였다가 바꾼 칸만 올라감', async () => {
  const t = setup();
  await t.api.signIn('a@b.c', 'pw');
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
  await t.api.signIn('a@b.c', 'pw');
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
  await t.api.signIn('a@b.c', 'pw');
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

test('토큰이 끝나면 새로 받고, 그것도 거절되면 로그인 화면으로', async () => {
  let refuse = false;
  const t = setup((c) => (c.url.includes('grant_type=refresh_token')
    ? (refuse ? { status: 400, body: { msg: 'Invalid Refresh Token' } } : { body: { ...SESSION, access_token: 'tok2' } }) : null));
  await t.api.signIn('a@b.c', 'pw');
  t.clock += 3590 * 1000;
  await t.api.pull();
  assert.equal(rest(t).at(-1).headers.Authorization, 'Bearer tok2');
  refuse = true;
  t.clock += 3590 * 1000;
  await assert.rejects(t.api.pull(), (e) => e.auth === true);
  assert.equal(t.api.signedIn(), false);
});

test('손으로 추가·삭제, 내 정보는 서버로 안 나감', async () => {
  const t = setup();
  await t.api.signIn('a@b.c', 'pw');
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

test('로그아웃하면 폰에 남긴 것을 다 지우고 서버 로그인도 끊음', async () => {
  const t = setup();
  await t.api.signIn('a@b.c', 'pw');
  t.api.saveProfile({ name: '홍길동' });
  t.online = false;
  await t.api.savePlan('gangnam', '1', { visited: true });
  t.online = true;
  await t.api.signOut();
  assert.deepEqual([...t.store.keys()], []);
  const out = t.calls.at(-1);
  assert.ok(out.url.endsWith('/auth/v1/logout') && out.headers.Authorization === 'Bearer tok1');
});

test('다른 계정으로 로그인하면 앞 계정이 남긴 것을 지우고, 같은 계정이면 둠', async () => {
  let user = 'u1';
  const t = setup((c) => (c.url.includes('/auth/v1/token') ? { body: { ...SESSION, user: { id: user } } } : null));
  await t.api.signIn('a@b.c', 'pw');
  t.api.saveProfile({ name: '홍길동' });
  t.online = false;
  await t.api.savePlan('gangnam', '1', { visited: true });
  t.online = true;
  t.store.delete('rv.session');            // 토큰이 거절돼 로그인만 풀린 상태
  await t.api.signIn('a@b.c', 'pw');
  assert.equal(t.api.pendingCount(), 1);
  assert.deepEqual(t.api.profile(), { name: '홍길동' });
  t.store.delete('rv.session');
  user = 'u2';
  await t.api.signIn('x@y.z', 'pw');
  assert.equal(t.api.pendingCount(), 0);
  assert.deepEqual(t.api.profile(), {});
  assert.deepEqual(t.api.state().plans, {});
});

test('올리는 사이 로그아웃하면 지운 것을 되살리지 않음', async () => {
  let t;
  t = setup((c) => { if (c.url.includes('rpc/rv_plan_merge')) t.store.clear(); return null; });
  await t.api.signIn('a@b.c', 'pw');
  await t.api.savePlan('gangnam', '1', { visited: true });
  assert.deepEqual([...t.store.keys()], []);
});
