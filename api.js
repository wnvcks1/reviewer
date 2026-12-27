// Supabase(읽기·쓰기)와 폰 저장 공간 사이의 창구. 가입·로그인 없음.
// 이 폰만 아는 무작위 열쇠를 요청 헤더(x-rv-key)에 실어 보내고, 서버는 PC가 승인한 열쇠에만 행을 보여 줌.
// 고친 것은 먼저 폰에 쌓고(outbox), 서버가 받았다고 답한 것만 지움. 바꾼 칸만 올림.
import { applyOutbox } from './lib.js';

const EMPTY = { campaigns: [], plans: {}, submits: [], runs: [], at: null };
const OWN = ['rv.key', 'rv.link', 'rv.cache', 'rv.outbox', 'rv.rejected', 'rv.profile'];   // 이 폰에 남기는 것 전부
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * @param {{url:string,key:string,fetch:Function,storage:Storage,now?:()=>string,uuid?:()=>string}} deps
 *   url·key = Supabase 주소와 공개용 키. fetch·storage·now·uuid 는 테스트에서 바꿔 끼움
 * @returns {object} 앱이 쓰는 함수들
 */
export function createApi({ url, key, fetch, storage, now = () => new Date().toISOString(), uuid = () => crypto.randomUUID() }) {
  const read = (k, d) => { try { return JSON.parse(storage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => storage.setItem(k, JSON.stringify(v));
  const linked = () => read('rv.link', {}).status === 'ok';
  const wipe = () => OWN.forEach((k) => storage.removeItem(k));
  let flushing = null;

  /** 응답이 실패면 status 를 단 오류를 던짐. 네트워크가 끊기면 fetch 가 던진 오류가 그대로 올라감(status 없음). */
  async function call(path, opt) {
    const res = await fetch(url + path, opt);
    if (res.ok) return res;
    const e = new Error(`서버 응답 ${res.status}`);
    e.status = res.status;
    e.detail = await res.text().catch(() => '');
    throw e;
  }

  /** 열쇠는 헤더로만 보냄 — 주소나 본문에 싣지 않음(기록에 남지 않게) */
  async function rest(method, path, body, prefer) {
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    const mine = read('rv.key', null);
    if (mine) headers['x-rv-key'] = mine;
    if (prefer) headers.Prefer = prefer;
    const res = await call(`/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  /** PC가 이 폰을 승인해 뒀는지 서버에 물음. 승인이 사라졌으면(PC에서 끊음) 폰에 남긴 것을 다 지우고 멈춤 */
  async function verify() {
    if (await rest('POST', 'rpc/rv_role') === 'phone') { write('rv.link', { status: 'ok' }); return; }
    if (linked()) wipe();
    throw Object.assign(new Error('연결 필요'), { auth: true });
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
        if (!e.status || e.status >= 500) throw e;                     // 끊김·서버 문제 → 두고 다음에 다시
        if (e.status === 401 || e.status === 403) await verify();      // 연결이 풀린 거면 여기서 멈춤. 살아 있으면 이 변경만 거절된 것
        refused = e;
      }
      if (!linked()) return;                                 // 올리는 사이 연결을 끊음 → 지운 것을 되살리지 않음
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
    linked,
    /** @returns {{status:'none'|'pending'|'ok', code?:string, at?:string}} 연결 상태. pending = 번호를 받아 PC 승인을 기다리는 중 */
    link: () => read('rv.link', { status: 'none' }),
    /** 이 폰의 열쇠를 새로 만들고 연결 번호를 받음. 서버로는 열쇠의 해시만 감. @returns {Promise<string>} 번호 6자리 */
    async requestLink() {
      wipe();
      const mine = hex(crypto.getRandomValues(new Uint8Array(32)));
      const hash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(mine))));
      const code = await rest('POST', 'rpc/rv_pair_request', { p_hash: hash });
      write('rv.key', mine);
      write('rv.link', { status: 'pending', code, at: now() });
      return code;
    },
    /** @returns {Promise<boolean>} PC가 승인했는지 */
    checkLink: () => verify().then(() => true, (e) => { if (e.auth) return false; throw e; }),
    /** 이 폰에 남긴 것을 먼저 다 지우고, 서버에 있는 이 폰의 줄도 지움. 서버 쪽은 못 해도 넘어감(PC에서 끊을 수 있음) */
    async unlink() {
      const mine = read('rv.key', null);
      wipe();
      if (mine) await call('/rest/v1/rv_devices?approved=is.true', { method: 'DELETE', headers: { apikey: key, 'x-rv-key': mine } }).catch(() => {});
    },
    /** @returns {object} 서버 사본 + 아직 못 올린 변경 */
    state: () => applyOutbox(read('rv.cache', EMPTY), read('rv.outbox', [])),
    flush,
    async pull() {
      await verify();          // 승인 안 된 열쇠는 오류 없이 0줄만 받으므로, 빈 결과로 사본을 덮기 전에 먼저 확인
      await flush();
      const [campaigns, plans, submits, runs] = await Promise.all([
        rest('GET', 'rv_campaigns?select=*'), rest('GET', 'rv_my_plans?select=site,cid,data'),
        rest('GET', 'rv_submits?select=*&order=id'), rest('GET', 'rv_sync_runs?select=*&order=id.desc&limit=12')]);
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
