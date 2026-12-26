// 시험판(?demo)에서만 쓰는 가짜 캠페인. 실제 가게·전화번호가 아님.
import { ymd, toDate } from './lib.js';

/**
 * @param {string} today 'YYYY-MM-DD' @param {string} [variant] 'readfail' = PC 가 캠페인 페이지를 못 읽은 때의 모습(?demo=readfail)
 * @returns {object} 오늘 기준으로 날짜를 맞춘 가짜 상태
 */
export function demoState(today, variant) {
  const day = (n) => { const d = toDate(today); d.setDate(d.getDate() + n); return ymd(d); };
  const base = { source: 'collector', site: 'gangnam', channel: 'Blog', kind: 'visit', fetch_state: 'ok', check_reasons: [], url: 'https://example.com/' };
  const write = { min_chars: 1000, min_photos: 15, video: true, min_videos: 1, map_link: true, kw_title: 1, kw_body: 3, extra: ['인스타에도 올리기'] };
  const cautions = '1. 예약이 몰릴 수 있으니 선정 후 빠르게 예약해 주세요.\n2. 초과비용 본인 부담 / 대리 체험 불가\n3. 등록한 콘텐츠는 6개월 유지해 주세요.';
  const shop = { open: '11:00', close: '21:30', breaks: [['15:00', '17:00']], last_order: '20:30', closed_days: ['mon'] };
  const info = (reserve, hours) => ({ reserve, hours, shop, support: '1인 15,000원 · 2인 28,000원', menu: '전 메뉴',
    shoot: ['가게 간판·입구', '메뉴판', '음식 전체 사진', '동영상 1개 이상'], write,
    cautions: ['예약 시간 지키기', '초과 금액은 본인 부담', '글은 6개월 동안 지우지 않기'], menu_options: [],
    must: { warn: ['1인 체험 불가 (2인부터)'], visit: ['대표 메뉴 1개 이상 주문'], upload: ['네이버 블로그', '네이버 클립'] } });
  const form = '* 솔밭고기집 *\n닉 네 임 : {닉네임}\n성 함 : {성함}\n전화번호 : {전화번호}\n예약일자 : {날짜}\n방문시간 : {시간}\n방문인원 : {인원}\n방문 매장명(지역) : 서촌점\n- 체험단 -';
  const campaigns = [
    { ...base, cid: 'd1', title: '[서울 마포] 달빛식당 합정점', offer: '전 메뉴 이용 체험권 (2인 기준)', site_status: 'selected', selected_at: `${day(-2)}T00:00:00Z`,
      dates: { announce: day(-2), review_end: day(19) }, raw_hash: 'a1',
      raw: { guide: '1. 사진을 다양하게 찍어 주세요.\n2. 동영상 포함 사진 15장 이상\n★체험 가능시간 : 평일 13시 ~ 20시 / 주말 11시 ~ 19시\n★ 1인 15,000원 지원 / 2인 28,0000원 지원\n*예약번호 : 010-0000-1234\n★예약시 체험단/달빛식당 합정점/성함/방문날짜,시간/인원수 말씀해주세요',
        keywords: '합정 맛집 합정역 생선구이 합정 회식', address: '서울 마포구 가상로 12 달빛식당 합정점', reserve_note: '최소 방문 2~3일 전 예약필수\n당일예약 불가 합니다.', cautions },
      info: { ...info({ method: 'sms', phone: '010-0000-1234', template: '체험단/달빛식당 합정점/{성함}/{날짜} {시간}/{인원}/{메뉴}', note: '2~3일 전 예약', min_people: 2 },
        { weekday: ['13:00', '20:00'], weekend: ['11:00', '19:00'], closed_days: [], min_days_ahead: 2, note: null }), menu_options: ['고등어구이 정식', '삼치구이 정식', '아주 긴 이름의 모둠 생선구이와 계절 반찬 정식'],
        menu_prices: { '고등어구이 정식': 13000, '아주 긴 이름의 모둠 생선구이와 계절 반찬 정식': 21000 } } },
    { ...base, cid: 'd2', title: '[서울 종로] 솔밭고기집 서촌점', offer: '점심 삼겹살+김치찌개 체험권 (2인 기준)', site_status: 'selected', selected_at: `${day(-5)}T00:00:00Z`,
      dates: { announce: day(-5), review_end: day(2) }, raw_hash: 'b1',
      raw: { guide: `★ 금토 체험불가\n☆ 점심메뉴 체험권으로 저녁에는 체험이 불가합니다\n*예약번호 : 010-0000-5678 (아래 양식으로 문자 보내주세요)\n${form.replace(/\{[^}]*\}/g, '')}`,
        keywords: '서촌맛집 서촌삼겹살 경복궁역맛집', address: '서울 종로구 가상길 54 솔밭고기집', reserve_note: '최소 방문 2~3일 전 예약필수', cautions },
      info: info({ method: 'sms', phone: '010-0000-5678', template: form, note: '2~3일 전 예약' },
        { weekday: ['11:30', '14:30'], weekend: null, closed_days: ['fri', 'sat'], min_days_ahead: 2, note: '점심만 가능' }) },
    { ...base, cid: 'd3', kind: 'delivery', title: '가상 상품권 이벤트', offer: '상품권 (30만원)', site_status: 'applied', selected_at: null,
      dates: { announce: day(7), review_end: day(35) }, raw_hash: 'c1', info: null,
      raw: { guide: '1. 수령한 사진을 최소 5장 이상 사용해 리뷰해 주세요.\n2. 텍스트 1,000자 이상 서술해 주세요.', keywords: '체험단 당첨후기', address: null, reserve_note: null, cautions } },
    { ...base, cid: 'd4', title: '[서울 성동] 구름카페 성수점', offer: '음료 2잔 + 디저트 1개', site_status: 'selected', selected_at: `${day(-9)}T00:00:00Z`,
      dates: { announce: day(-9), review_end: day(6) }, raw_hash: 'd1',
      raw: { guide: '1. 사진 15장 이상\n*예약번호 : 010-0000-9012', keywords: '성수 카페 성수동 디저트', address: '서울 성동구 가상대로 7 구름카페', reserve_note: null, cautions },
      info: info({ method: 'sms', phone: '010-0000-9012', template: null, note: null }, { weekday: null, weekend: null, closed_days: [], min_days_ahead: 1, note: null }) },
    { ...base, cid: 'd5', title: '[서울 용산] 바람국수 이태원점', offer: '국수 2인 세트', site_status: 'registered', selected_at: `${day(-20)}T00:00:00Z`,
      dates: { announce: day(-20), review_end: day(-1) }, raw_hash: 'e1', info: null, raw: { guide: null, keywords: '이태원 국수', address: '서울 용산구 가상로 3', reserve_note: null, cautions } },
    { ...base, cid: 'd6', title: '[서울 영등포] 노을포차 당산점', offer: '볶음세트or구이세트 택1 2인 체험권', site_status: 'applied', selected_at: null,
      dates: { announce: day(1), review_end: day(22) }, raw_hash: 'f1',
      raw: { guide: '★ 체험 가능시간 : 평일 13:00~14:30 / 17:30~19:30', keywords: '당산 맛집', address: '서울 영등포구 가상로 9 1층', reserve_note: null, cautions },
      info: { ...info({ method: 'sms', phone: '010-0000-3456', template: null, note: null, min_people: 2 }, { weekday: ['13:00', '19:30'], weekend: null, gap: ['14:30', '17:30'], closed_days: ['sat', 'sun'], min_days_ahead: 2, note: null }),
        shop: null, support: '볶음세트·구이세트 중 택1 2인 체험권', menu: null, menu_options: ['볶음세트', '구이세트'], menu_prices: { 볶음세트: 24000, 구이세트: 27000 } } },
    { site: 'manual', source: 'manual', cid: 'm1', kind: 'visit', fetch_state: 'ok', title: '숲속베이커리 망원점', offer: '빵 2만원 체험권', site_status: 'applied', selected_at: null,
      dates: { announce: day(3), review_end: null }, raw_hash: null, info: null, url: null,
      raw: { site_name: '레뷰', address: '서울 마포구 가상길 21', keywords: '망원 빵집', guide: null } },
  ];
  if (variant === 'readfail') {
    const why = (s) => ['읽기 실패: Page.goto: Timeout 30000ms exceeded.', `목록 상태: ${s}`];
    Object.assign(campaigns[0], { fetch_state: 'read_fail', check_reasons: why('selected') });     // 옛 수집기가 남긴 표시 — 읽어 둔 내용은 그대로 있음
    ['applied', 'selected'].forEach((s, i) => campaigns.push({ ...base, cid: `n${i}`, title: `[서울 강남] 새로 신청한 가게 ${i + 1}`, offer: null, channel: null, site_status: s,
      selected_at: null, fetch_state: 'read_fail', check_reasons: why(s), dates: null, raw: null, raw_hash: null, info: null, url: `https://example.com/cp/?id=n${i}` }));   // 한 번도 못 읽음
  }
  return {
    campaigns,
    plans: {
      'gangnam/d2': { info_ok_hash: 'b1', sms_sent_at: `${day(-3)}T03:00:00Z`, confirmed: true, visit_at: `${day(1)}T12:00`, people: 2, checks: { '메뉴판': true } },
      'gangnam/d4': { info_ok_hash: 'd1', sms_sent_at: `${day(-8)}T03:00:00Z`, confirmed: true, visited: true, visit_at: `${day(-3)}T15:00`, people: 2, review_url: 'https://blog.naver.com/demo/1' },
    },
    submits: [{ id: 1, req_id: 'demo-1', site: 'gangnam', cid: 'd4', url: 'https://blog.naver.com/demo/1', status: 'failed',
      message: '스폰서배너를 리뷰에 삽입해주세요.', requested_at: `${day(-1)}T09:00:00Z` }],
    runs: [{ site: 'gangnam', ok: true, finished_at: new Date(Date.now() - 3 * 3600e3).toISOString(), message: null, counts: { failed: variant === 'readfail' ? 3 : 0 } }],
    at: new Date().toISOString(),
  };
}
