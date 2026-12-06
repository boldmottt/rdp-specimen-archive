/* RDP 시편 아카이브 — 잉크 표시 순서 (화면을 모르는 순수 함수)
 *
 * 잉크 태그 · 배합표 잉크 열 · 상세 배합표 · 배치 비교 · 비교 화면이 모두 이 순서를 쓴다(detail.js 의 inkOrder).
 *   · 기본: rdp.db 7색 칼럼 순서(800MT → … → 200YE-D) → 나머지는 이름순
 *   · 배합 탭 [순서 바꾸기]로 정한 순서(사용자 순서)가 있으면 그 순서가 먼저 — 거기 없는 잉크(나중에 생긴 것)는
 *     그 뒤에 기본 순서로 붙는다
 *   · 잉크 마스터(컬러연구소 라이브러리)에 업체가 적혀 있으면 같은 업체끼리 붙인다 — 업체 순서는 그 업체 잉크가
 *     처음 나오는 자리, 업체를 안 정한 잉크는 맨 끝. 그래서 묶음째 옮긴 순서를 그대로 저장하면 업체 순서도 남는다
 * tests/ink-rules.test.mjs 가 검사한다.
 */

/** 잉크 마스터의 종류 중 늘 투명(색값 없음)인 것 — 잉크 열로 넣지 않는다(양은 배합의 신나 · 경화 칸에) */
export const ADDITIVE_KINDS = ["신나", "경화제"];

/**
 * 신나 · 경화제 줄 세우기(새 배열) — 업체 → 종류(신나 · 경화제 순) → 이름.
 * 배합 탭 업체 묶음 끝의 투명 표시와 잉크 마스터 표가 같은 순서를 쓴다.
 * @param list [{ name, vendor, kind }]
 */
export function sortAdditives(list) {
  const k = (i) => { const at = ADDITIVE_KINDS.indexOf(i && i.kind); return at < 0 ? ADDITIVE_KINDS.length : at; };
  const s = (x) => String(x ?? "").trim();
  return (Array.isArray(list) ? list : []).slice().sort((a, b) =>
    s(a && a.vendor).localeCompare(s(b && b.vendor)) || k(a) - k(b) || s(a && a.name).localeCompare(s(b && b.name)));
}

/* ---------------- 신나 · 경화제 제품 (배합 줄의 thinnerProduct · hardenerProduct) ----------------
 * 업체마다 쓰는 신나 · 경화제가 달라서 배합 줄마다 어느 제품을 썼는지 적는다 — 잉크 마스터에 종류 신나 · 경화제로
 * 등록한 항목의 정식명을 저장한다. 아카이브에만 남는다(회사 DB rdp_mixes 에는 제품 칸이 없다).
 */

/** 배합의 첨가제 칸 → 잉크 마스터 종류. 저장 칸 이름은 첨가제 + "Product" (thinnerProduct · hardenerProduct) */
export const PRODUCT_KIND = { thinner: "신나", hardener: "경화제" };

const txt = (x) => String(x ?? "").trim();
const catList = (cat, kind) => (Array.isArray(cat) ? cat : []).filter((i) => i && txt(i.name) && (!kind || i.kind === kind));

/**
 * 저장된 제품 이름 → 잉크 마스터 항목(정식명이 먼저, 그다음 약칭 · 별칭 — 대소문자 무시). 그 종류에 없으면 null
 * @param cat 공통 잉크 목록(App.inkCatalog.inks) — [{ name, short_name, aliases, vendor, kind }]
 */
export function findProduct(name, cat, kind) {
  const key = txt(name).toLowerCase();
  if (!key) return null;
  const list = catList(cat, kind);
  return list.find((i) => txt(i.name) === txt(name))
    || list.find((i) => [i.name, i.short_name, ...(Array.isArray(i.aliases) ? i.aliases : [])].some((x) => txt(x).toLowerCase() === key))
    || null;
}

/**
 * 배합 한 줄 잉크의 업체 — 양이 0보다 큰 잉크만, 업체를 안 정한 잉크는 뺀다(처음 나온 순서, 겹치지 않게)
 * @param inks     m.inks ({이름: g})
 * @param vendorOf 이름 → 업체("" 모름)
 */
export function mixVendors(inks, vendorOf) {
  const out = [];
  Object.entries(inks && typeof inks === "object" ? inks : {}).forEach(([k, g]) => {
    if (!(Number(g) > 0)) return;
    const v = txt(vendorOf ? vendorOf(k) : "");
    if (v && !out.includes(v)) out.push(v);
  });
  return out;
}

/**
 * 제품 고르기 목록 — 업체별 묶음 [{ vendor, items }]. 이 줄 잉크의 업체(vendors)가 먼저, 나머지 업체는 이름순,
 * 업체 미지정("")은 맨 끝. 묶음 안은 이름순
 */
export function productGroups(kind, cat, vendors) {
  const mine = (Array.isArray(vendors) ? vendors : []).map(txt);
  const by = new Map();
  catList(cat, kind).forEach((i) => {
    const v = txt(i.vendor);
    if (!by.has(v)) by.set(v, []);
    by.get(v).push(i);
  });
  const rank = (v) => { const at = mine.indexOf(v); return at >= 0 ? at : v ? mine.length : mine.length + 1; };
  return Array.from(by.keys()).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((v) => ({ vendor: v, items: by.get(v).slice().sort((a, b) => txt(a.name).localeCompare(txt(b.name))) }));
}

/**
 * 고를 것이 분명할 때만 제품 정식명 — 이 줄 잉크가 한 업체 것뿐이고, 그 업체의 그 종류 제품이 하나뿐일 때. 아니면 ""
 */
export function suggestProduct(kind, cat, vendors) {
  const vs = (Array.isArray(vendors) ? vendors : []).map(txt).filter(Boolean);
  if (vs.length !== 1) return "";
  const hit = catList(cat, kind).filter((i) => txt(i.vendor) === vs[0]);
  return hit.length === 1 ? txt(hit[0].name) : "";
}

/**
 * 고른 제품이 이 줄 잉크와 다른 업체 것인가 — 다르면 그 제품의 업체, 같거나 알 수 없으면 ""
 * (제품 · 잉크 어느 쪽이든 업체를 모르면 따지지 않는다. 잉크가 여러 업체면 그중 하나와 같으면 된다)
 */
export function productMismatch(product, kind, cat, vendors) {
  const p = findProduct(product, cat, kind);
  const pv = p ? txt(p.vendor) : "";
  const vs = (Array.isArray(vendors) ? vendors : []).map(txt).filter(Boolean);
  return pv && vs.length && !vs.includes(pv) ? pv : "";
}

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
 * @param opt.group   이름 → 업체(묶음 키, 없으면 ""). 주면 같은 업체끼리 붙인다(groupInks)
 */
export function sortInks(list, { canon = (n) => n, custom = [], group } = {}) {
  const pos = new Map();
  (Array.isArray(custom) ? custom : []).forEach((n, i) => {
    const k = String(n);
    if (!pos.has(k)) pos.set(k, i);
  });
  const key = (n) => String(canon(n) ?? n);
  const sorted = (Array.isArray(list) ? list : []).slice().sort((a, b) => {
    const ca = key(a), cb = key(b);
    const ia = pos.has(ca) ? pos.get(ca) : -1, ib = pos.has(cb) ? pos.get(cb) : -1;
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return defaultCmp(ca, cb);
  });
  return typeof group === "function" ? groupInks(sorted, group).flatMap((g) => g.items) : sorted;
}

/**
 * 줄 세운 잉크를 업체별 묶음 [{ key, items }] 로 — 받은 순서를 지킨다.
 * 업체 순서는 그 업체 잉크가 처음 나오는 자리, 업체를 안 정한 잉크(key "")는 맨 끝 한 묶음.
 */
export function groupInks(list, group) {
  const map = new Map();
  (Array.isArray(list) ? list : []).forEach((n) => {
    const k = String((typeof group === "function" ? group(n) : "") ?? "").trim();
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(n);
  });
  const all = [...map].map(([key, items]) => ({ key, items }));
  return all.filter((g) => g.key).concat(all.filter((g) => !g.key));
}

/** 이 순서가 기본 순서와 같은가 — 같으면 사용자 순서를 따로 저장할 필요가 없다 */
export function isDefaultInkOrder(order, opt = {}) {
  const list = Array.isArray(order) ? order : [];
  const def = sortInks(list, { canon: opt.canon, group: opt.group });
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

/** 같은 업체 안에서만 옮긴 새 순서 — to 는 그 업체 묶음 안의 위치(0 부터). 업체 순서는 그대로 */
export function moveInkInGroup(order, name, to, group) {
  const groups = groupInks(order, group);
  const g = groups.find((x) => x.items.includes(name));
  if (g) g.items = moveInk(g.items, name, to);
  return groups.flatMap((x) => x.items);
}

/**
 * 업체 묶음 하나를 to 자리(업체 묶음 중 위치, 0 부터)로 통째로 옮긴 새 순서.
 * 업체를 안 정한 묶음("")은 늘 맨 끝 — 옮기지 않고, 그 뒤로 가지도 않는다. 없는 업체면 순서만 묶어서 돌려준다.
 */
export function moveGroup(order, key, to, group) {
  const groups = groupInks(order, group);
  const named = groups.filter((g) => g.key), rest = groups.filter((g) => !g.key);
  const i = named.findIndex((g) => g.key === key);
  if (i >= 0) {
    const [g] = named.splice(i, 1);
    const n = Number(to);
    named.splice(Number.isNaN(n) ? i : Math.max(0, Math.min(named.length, Math.trunc(n))), 0, g);
  }
  return named.concat(rest).flatMap((g) => g.items);
}

/* ---------------- 잉크 마스터 (컬러연구소 라이브러리 = 공통 잉크 마스터의 잉크 한 줄) ----------------
 * 배합 탭 [잉크 마스터] 대화상자(ink-master.js)가 쓴다. 저장은 컬러연구소와 같은 PUT /api/lab/library.
 */

/** 잉크 마스터 화면의 종류 — 투명 잉크 · 신나 · 경화제는 색값이 없다 */
export const MASTER_KINDS = [["ink", "유색 잉크"], ["clear", "투명 잉크"], ["신나", "신나"], ["경화제", "경화제"]];

/** 라이브러리 잉크 한 줄 → 화면 종류 */
export function masterKind(ink) {
  const i = ink || {};
  return ADDITIVE_KINDS.includes(i.kind) ? i.kind : i.clear ? "clear" : "ink";
}

/**
 * "L a b" 세 숫자 → { value: [L, a, b] } · { empty: true } · { bad: 안내 }.
 * 52.1 3.2 -1 · L=52.1, a=3.2, b=-1 · 52,1 3,2 -1,0(소수점 쉼표) · 52,3,-1(쉼표 구분) 모두 받는다. L 0~100, a · b −150~150
 */
export function parseLabTriple(text) {
  const t = String(text ?? "").trim().replace(/[−–—]/g, "-");
  if (!t) return { empty: true };
  const pick = (re) => (t.match(re) || []).map((x) => Number(x.replace(",", ".")));
  let n = pick(/-?\d+(?:[.,]\d+)?/g);
  if (n.length !== 3) n = pick(/-?\d+(?:\.\d+)?/g);
  if (n.length !== 3 || n.some((x) => !Number.isFinite(x))) return { bad: "L a b 세 숫자로 적어 주세요 (예: 52.1 3.2 -1.0)" };
  if (n[0] < 0 || n[0] > 100) return { bad: "L 은 0~100 사이로 적어 주세요" };
  if (Math.abs(n[1]) > 150 || Math.abs(n[2]) > 150) return { bad: "a · b 는 −150~150 사이로 적어 주세요" };
  return { value: n };
}

/**
 * 잉크 마스터에서 고친 줄들을 라이브러리 문서에 반영한 새 문서(받은 문서는 그대로)와 바뀐 이름들.
 * @param rows [{ name, idx(라이브러리 잉크 순번, 없으면 -1), vendor, kind(MASTER_KINDS), lab([L,a,b] | null), isNew }]
 *   · 등록된 잉크: 업체 · 종류를 바꾸고, lab 이 있으면 은폐 도막 SCI 로 넣는다(화면은 측정값이 없는 잉크만 받는다)
 *   · 미등록 잉크: 업체 · 종류 · 색 중 하나라도 적었으면 새로 등록 — 아무것도 안 적었으면 그대로 둔다
 *   · 투명(투명 잉크 · 신나 · 경화제)이면 색값을 넣지 않는다(서버도 지운다). 신나 · 경화제는 DB 잉크 칸과 잇지 않는다
 * @param opt.dbCodes 회사 DB 잉크 칸 이름 — 새 잉크 이름이 그 칸과 같으면 연결(이미 다른 잉크가 쓰는 칸이면 비움)
 * @param opt.cards   기본 흰 · 검정 카드값 — 컬러연구소 [+ 잉크]처럼 새 잉크의 바탕 칸에 넣는다
 */
export function applyMasterRows(doc, rows, { dbCodes = [], cards = {} } = {}) {
  const copy = (x) => JSON.parse(JSON.stringify(x == null ? {} : x));
  const out = copy(doc);
  out.inks = Array.isArray(out.inks) ? out.inks : [];
  const owned = new Set(out.inks.map((i) => (i.db_ink !== undefined ? i.db_ink : dbCodes.includes(i.name) ? i.name : "")).filter(Boolean));
  const newCal = (lab) => ({ hardener_pct: 20, thinner_pct: 30, method: "", measured_on: "", plate: "",
    solid: lab ? { sci: lab.slice() } : {}, white_bg: copy(cards.white), black_bg: copy(cards.black), on_white: {}, on_black: {} });
  const setKind = (ink, k) => {
    ink.kind = ADDITIVE_KINDS.includes(k) ? k : "";
    ink.clear = k !== "ink";
    if (ink.kind) ink.db_ink = "";
  };
  const changed = [];
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    const vendor = String(r.vendor ?? "").trim().replace(/\s+/g, " ");
    const kind = MASTER_KINDS.some(([k]) => k === r.kind) ? r.kind : "ink";
    const lab = kind === "ink" && Array.isArray(r.lab) && r.lab.length === 3 ? r.lab : null;
    const cur = Number.isInteger(r.idx) && r.idx >= 0 ? out.inks[r.idx] : null;
    if (cur) {
      if (String(cur.vendor || "") === vendor && masterKind(cur) === kind && !lab) return;
      cur.vendor = vendor;
      setKind(cur, kind);
      if (kind === "ink" && (lab || !cur.cal)) {
        cur.cal = cur.cal || newCal(null);
        if (lab) cur.cal.solid = Object.assign({}, cur.cal.solid, { sci: lab.slice() });
      }
      changed.push(cur.name);
      return;
    }
    const name = String(r.name ?? "").trim();
    if (!name || (!r.isNew && !vendor && kind === "ink" && !lab)) return;
    const ink = { name, vendor, kind: "", clear: false, note: "", lot: "", short_name: "", aliases: [] };
    setKind(ink, kind);
    if (!ink.kind && dbCodes.includes(name)) {
      if (owned.has(name)) ink.db_ink = "";   // 그 DB 칸은 이미 다른 잉크가 쓴다 — 연결은 컬러연구소에서 정한다
      else owned.add(name);
    }
    if (!ink.clear) ink.cal = newCal(lab);
    out.inks.push(ink);
    changed.push(name);
  });
  return { doc: out, changed };
}
