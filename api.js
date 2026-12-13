// Supabase(로그인·읽기·쓰기)와 폰 저장 공간 사이의 창구.
// 고친 것은 먼저 폰에 쌓고(outbox), 서버가 받았다고 답한 것만 지움. 바꾼 칸만 올림.
import { applyOutbox } from './lib.js';

const EMPTY = { campaigns: [], plans: {}, submits: [], runs: [], at: null };

/**
 * @param {{url:string,key:string,fetch:Function,storage:Storage,now?:()=>string,uuid?:()=>string}} deps
 *   url·key = Supabase 주소와 공개용 키. fetch·storage·now·uuid 는 테스트에서 바꿔 끼움
 * @returns {object} 앱이 쓰는 함수들
 */
export function createApi({ url, key, fetch, storage, now = () => new Date().toISOString(), uuid = () => crypto.randomUUID() }) {
  const read = (k, d) => { try { return JSON.parse(storage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => storage.setItem(k, JSON.stringify(v));
  let flushing = null;
  const signedIn = () => !!read('rv.session', null);
  /** 이 계정이 폰에 남기는 것 전부를 지움 (로그인·서버 사본·못 올린 변경·거절된 변경·내 정보) */
  const wipe = () => ['rv.session', 'rv.cache', 'rv.outbox', 'rv.rejected', 'rv.profile', 'rv.uid'].forEach((k) => storage.removeItem(k));

  /** 응답이 실패면 status 를 단 오류를 던짐. 네트워크가 끊기면 fetch 가 던진 오류가 그대로 올라감(status 없음). */
  async function call(path, opt) {
    const res = await fetch(url + path, opt);
    if (res.ok) return res;
    const e = new Error(`서버 응답 ${res.status}`);
    e.status = res.status;
    e.detail = await res.text().catch(() => '');
    throw e;
  }

  async function auth(path, body) {
    const res = await call(`/auth/v1/${path}`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json();
    if (j.access_token) {
      // 다른 계정이 들어오면 앞 계정이 남긴 것을 넘겨주지 않음. 같은 계정이 다시 들어오면 못 올린 변경을 그대로 둠
      if (j.user?.id && j.user.id !== read('rv.uid', null)) { wipe(); write('rv.uid', j.user.id); }
      write('rv.session', { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.parse(now()) / 1000 + j.expires_in });
    }
    return !!j.access_token;
  }

  async function token() {
    const s = read('rv.session', null);
    if (s && s.expires_at - 60 > Date.parse(now()) / 1000) return s.access_token;
    try {
      if (!s) throw Object.assign(new Error('로그인 필요'), { status: 401 });
      await auth('token?grant_type=refresh_token', { refresh_token: s.refresh_token });
    } catch (e) {
      if (!e.status || e.status >= 500) throw e;        // 끊김·서버 문제면 로그인은 그대로 둠
      storage.removeItem('rv.session');
      throw Object.assign(new Error('로그인 필요'), { auth: true });
    }
    return read('rv.session', null).access_token;
  }

  async function rest(method, path, body, prefer) {
    const headers = { apikey: key, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    const res = await call(`/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  function send(o) {
    if (o.type === 'plan') return rest('POST', 'rpc/rv_plan_merge', { p_site: o.site, p_cid: o.cid, p_patch: o.patch });
    if (o.type === 'submit') {
      return rest('POST', 'rv_submits?on_conflict=req_id', [{ req_id: o.req_id, site: o.site, cid: o.cid, url: o.url }],
        'resolution=ignore-duplicates,return=minimal');
    }
    if (o.type === 'campaign') return rest('POST', 'rv_campaigns?on_conflict=site,cid', [o.row], 'resolution=merge-duplicates,return=minimal');
    return rest('DELETE', `rv_campaigns?site=eq.manual&cid=eq.${encodeURIComponent(o.cid)}`);
  }

  async function drain() {
    for (let box = read('rv.outbox', []); box.length; box = read('rv.outbox', [])) {
      const [head] = box;
      let refused = null;
      try {
        await send(head);
      } catch (e) {
        if (e.auth || !e.status || e.status === 401 || e.status >= 500) throw e;   // 끊김·로그인·서버 문제 → 두고 다음에 다시
        refused = e;
      }
      if (!signedIn()) return;                               // 올리는 사이 로그아웃함 → 지운 것을 되살리지 않음
      if (refused) write('rv.rejected', [...read('rv.rejected', []), { ...head, error: refused.detail }].slice(-20));
      else write('rv.cache', applyOutbox(read('rv.cache', EMPTY), [head], true));
      write('rv.outbox', read('rv.outbox', []).slice(1));   // 기다리는 동안 뒤에 더 쌓였을 수 있어 다시 읽음
    }
  }

  /** 쌓인 변경을 순서대로 올림. 동시에 두 번 돌지 않음. */
  function flush() {
    flushing ||= drain().finally(() => { flushing = null; });
    return flushing;
  }

  /** 폰에 쌓고 바로 올려 봄. 못 올려도 오류를 내지 않음(다음 flush 때 올라감). */
  async function queue(o) {
    write('rv.outbox', [...read('rv.outbox', []), { ...o, at: now() }]);
    await flush().catch(() => {});
  }

  return {
    signedIn,
    signIn: (email, password) => auth('token?grant_type=password', { email, password }),
    /** @returns {Promise<boolean>} true = 바로 로그인됨, false = 메일 확인이 필요함 */
    signUp: (email, password) => auth('signup', { email, password }),
    /** 이 폰에 남긴 것을 먼저 다 지우고, 서버 쪽 로그인(새 토큰 받는 열쇠)도 끊음. 끊기는 못 해도 넘어감 */
    async signOut() {
      const s = read('rv.session', null);
      wipe();
      if (s) await call('/auth/v1/logout', { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${s.access_token}` } }).catch(() => {});
    },
    /** @returns {object} 서버 사본 + 아직 못 올린 변경 */
    state: () => applyOutbox(read('rv.cache', EMPTY), read('rv.outbox', [])),
    flush,
    async pull() {
      await flush();
      const [campaigns, plans, submits, runs] = await Promise.all([
        rest('GET', 'rv_campaigns?select=*'), rest('GET', 'rv_my_plans?select=site,cid,data'),
        rest('GET', 'rv_submits?select=*&order=id'), rest('GET', 'rv_sync_runs?select=*&order=id.desc&limit=5')]);
      write('rv.cache', { campaigns, submits, runs, at: now(), plans: Object.fromEntries(plans.map((p) => [`${p.site}/${p.cid}`, p.data])) });
      return this.state();
    },
    pendingCount: () => read('rv.outbox', []).length,
    rejected: () => read('rv.rejected', []),
    savePlan: (site, cid, patch) => queue({ type: 'plan', site, cid, patch }),
    requestSubmit: (site, cid, link) => queue({ type: 'submit', req_id: uuid(), site, cid, url: link }),
    /** 손으로 넣는 캠페인. cid 가 없으면 새로 만듦. @returns {Promise<object>} 저장한 행 */
    async saveManual(row) {
      const full = { fetch_state: 'ok', ...row, site: 'manual', source: 'manual', cid: row.cid || uuid(), updated_at: now() };
      await queue({ type: 'campaign', row: full });
      return full;
    },
    removeManual: (cid) => queue({ type: 'delete', site: 'manual', cid }),
    /** 성함·전화번호·닉네임. 이 폰에만 두고 서버로 보내지 않음 */
    profile: () => read('rv.profile', {}),
    saveProfile: (p) => write('rv.profile', p),
  };
}
