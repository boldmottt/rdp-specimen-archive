/* RDP 시편 아카이브 — 잉크 표시 순서 (화면을 모르는 순수 함수)
 *
 * 잉크 태그 · 배합표 잉크 열 · 상세 배합표 · 배치 비교 · 비교 화면이 모두 이 순서를 쓴다(detail.js 의 inkOrder).
 *   · 기본: rdp.db 7색 칼럼 순서(800MT → … → 200YE-D) → 나머지는 이름순
 *   · 배합 탭 [순서 바꾸기]로 정한 순서(사용자 순서)가 있으면 그 순서가 먼저 — 거기 없는 잉크(나중에 생긴 것)는
 *     그 뒤에 기본 순서로 붙는다
 * tests/ink-rules.test.mjs 가 검사한다.
 */

/** rdp.db 7색 칼럼 순서 — 기본 순서의 앞자리 */
export const INK_PRIORITY = ["800MT", "700BK", "100WH", "200YE-L", "300RD", "800CL", "200YE-D"];

/** 기본 순서 비교(정식명끼리) — 7색 칼럼 순서가 먼저, 그 밖은 이름순 */
function defaultCmp(a, b) {
  const ia = INK_PRIORITY.indexOf(a), ib = INK_PRIORITY.indexOf(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a.localeCompare(b);
}

/**
 * 잉크 이름을 화면 순서로 줄 세운 새 배열(받은 배열은 그대로 둔다).
 * @param list        잉크 이름 배열 — 약칭 · 별칭이 섞여 있어도 된다
 * @param opt.canon   이름 → 정식명(공통 잉크 목록). 없으면 이름 그대로
 * @param opt.custom  사용자 순서(정식명 배열). 비었거나 없으면 기본 순서
 */
export function sortInks(list, { canon = (n) => n, custom = [] } = {}) {
  const pos = new Map();
  (Array.isArray(custom) ? custom : []).forEach((n, i) => {
    const k = String(n);
    if (!pos.has(k)) pos.set(k, i);
  });
  const key = (n) => String(canon(n) ?? n);
  return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
    const ca = key(a), cb = key(b);
    const ia = pos.has(ca) ? pos.get(ca) : -1, ib = pos.has(cb) ? pos.get(cb) : -1;
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return defaultCmp(ca, cb);
  });
}

/** 이 순서가 기본 순서와 같은가 — 같으면 사용자 순서를 따로 저장할 필요가 없다 */
export function isDefaultInkOrder(order, opt = {}) {
  const list = Array.isArray(order) ? order : [];
  const def = sortInks(list, { canon: opt.canon });
  return def.every((n, i) => n === list[i]);
}

/**
 * 순서 안에서 이름 하나를 to 자리로 옮긴 새 배열.
 * to 는 옮긴 뒤의 위치(0 부터) — 범위를 벗어나면 맨 앞 · 맨 끝. 없는 이름이면 바꾸지 않은 사본.
 */
export function moveInk(order, name, to) {
  const out = Array.isArray(order) ? order.slice() : [];
  const i = out.indexOf(name);
  if (i < 0) return out;
  out.splice(i, 1);
  const n = Number(to);
  const j = Number.isNaN(n) ? i : Math.max(0, Math.min(out.length, Math.trunc(n)));
  out.splice(j, 0, name);
  return out;
}
