/* RDP 시편 아카이브 — 별색(여러 잉크를 미리 섞어 만든 잉크) 규칙
 *
 * 별색 마스터 대화상자(spot-master.js)와 배합 탭이 쓴다. 저장은 컬러연구소 라이브러리의 spots 목록
 * (PUT /api/lab/library — 서버 검사 colorlab/api.py _check_spots 와 같은 규칙).
 *   · 별색 한 줄: { name, components: [{ ink, parts }], color?: { sci: [L, a, b] }, note }
 *   · 비율(parts)은 0보다 큰 수 — 80 : 20 과 8 : 2 는 같은 별색. 화면에는 몫(%)을 함께 보인다
 *   · 배합에는 잉크처럼 한 칸(g)으로 적고, 예상색은 이 비율대로 재료 잉크로 나눠 계산한다(서버 expand_spots)
 *   · 회사 DB에는 별색 칸이 없다 — 별색이 든 배합은 DB로 보내기가 멈춘다(재료로 나눠 보내지 않는다)
 */
import { parseAmount } from "./mix-rules.js";

/** 재료 가짓수 한도(서버 SPOT_PARTS_MAX) */
export const SPOT_MAX_PARTS = 12;
/** 배합 탭 잉크 태그 줄에서 별색을 모아 보이는 묶음 이름 */
export const SPOT_GROUP = "별색";

/** 이름 비교 열쇠 — 대소문자 · 앞뒤 공백 무시(서버 ink_key 와 같다) */
export const spotKey = (n) => String(n ?? "").trim().toLowerCase();

const BAD_NAME = /[,;+\t\r\n]/;
const num = (x) => (typeof x === "number" ? x : Number(String(x ?? "").trim()));

/** 비율 수를 짧게 — 80 · 12.5 · 0.33 (소수 둘째 자리까지) */
export function fmtParts(x) {
  const n = num(x);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : "";
}

/**
 * 별색 마스터 비율 칸 → { value } · { empty: true } · { bad: 안내 }.
 * 80 · 80% · 8 · 1,5(쉼표 소수) 모두 받는다 — % 는 떼고 비율로 읽는다(80% : 20% = 80 : 20)
 */
export function parseParts(text) {
  const r = parseAmount(text, true);
  if (r.empty) return { empty: true };
  if (r.bad) return { bad: /100/.test(r.bad) ? r.bad : /0 이상/.test(r.bad) ? "비율은 0보다 크게 적어 주세요" : "비율은 숫자로 적어 주세요 (예: 80 또는 80%)" };
  if (!(r.value > 0)) return { bad: "비율은 0보다 크게 적어 주세요" };
  if (r.value > 1e6) return { bad: "비율이 너무 커요" };
  return { value: r.value };
}

/** 재료와 몫(%) — [{ ink, parts, pct }]. 비율이 0 이하이거나 숫자가 아닌 재료는 뺀다 */
export function spotShares(spot) {
  const comps = (spot && Array.isArray(spot.components) ? spot.components : [])
    .filter((c) => c && Number.isFinite(num(c.parts)) && num(c.parts) > 0);
  const tot = comps.reduce((a, c) => a + num(c.parts), 0);
  return comps.map((c) => ({ ink: String(c.ink ?? ""), parts: num(c.parts), pct: tot ? num(c.parts) / tot * 100 : 0 }));
}

/** "CL 80 : YE 20" 처럼 한 줄. name(정식명) 으로 표시 이름(약칭)을 고른다 */
export function spotRecipeText(spot, name = (n) => n) {
  return spotShares(spot).map((c) => `${name(c.ink)} ${fmtParts(c.parts)}`).join(" : ");
}

/** 별색 g → 재료 잉크 g { 잉크: g } — 서버 expand_spots 와 같은 비율. 0 이하 · 숫자가 아니면 {} */
export function splitSpot(spot, grams) {
  const g = num(grams), out = {};
  if (!(g > 0)) return out;
  spotShares(spot).forEach((c) => { out[c.ink] = (out[c.ink] || 0) + g * c.pct / 100; });
  return out;
}

/**
 * 별색 마스터 화면의 줄들을 검사해 저장할 별색 목록으로 — 서버(_check_spots)와 같은 규칙.
 * @param rows [{ name, comps: [{ ink, parts(글자) }], labText, lab, lab0, color0, note }]
 *   · lab: labText 를 parseLabTriple 로 읽은 것 — 글자가 처음(lab0)과 같으면 원래 색(color0, SCE · 분광 포함)을 그대로 둔다
 *   · 재료 줄은 잉크와 비율이 둘 다 빈 것을 건너뛴다
 * @param ctx.resolve  이름 → 공통 잉크 정식명(이름 · 약칭 · 별칭, 대소문자 무시) · 없으면 ""
 * @param ctx.kindOf   정식명 → 종류(신나 · 경화제면 그 이름, 아니면 "")
 * @param ctx.dbCodes  회사 DB 잉크 칸 이름
 * @returns { spots: [{ name, components: [{ ink, parts }], color?, note }], errors: [글] }
 */
export function prepareSpots(rows, { resolve = () => "", kindOf = () => "", dbCodes = [] } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const errors = [];
  const names = list.map((r) => String((r && r.name) ?? "").trim());
  const keys = new Map();
  names.forEach((name, i) => {
    const who = name || `새 별색 ${i + 1}`;
    if (!name) { errors.push(`${who}: 이름을 적어 주세요`); return; }
    if (name.length > 80 || BAD_NAME.test(name)) { errors.push(`${name}: 이름은 80자까지, 쉼표 · 세미콜론 · + 없이 적어 주세요`); return; }
    const k = spotKey(name);
    const ink = resolve(name);
    // 잉크 · DB 칸 이름과 겹친 이름은 별색으로 세지 않는다(그 이름을 재료로 쓴 다른 별색을 잘못 막지 않게)
    if (ink) errors.push(`${name}: 잉크 ${ink}의 이름 · 약칭 · 별칭과 겹쳐요`);
    else if (dbCodes.map((c) => String(c).toUpperCase()).includes(name.toUpperCase())) errors.push(`${name}: 회사 DB 잉크 칸 이름은 별색 이름으로 쓸 수 없어요`);
    else if (keys.has(k)) errors.push(`${name}: 같은 이름의 별색이 둘 있어요`);
    else keys.set(k, name);
  });
  const spots = list.map((r, i) => {
    const name = names[i];
    const who = name || `새 별색 ${i + 1}`;
    const comps = (Array.isArray(r && r.comps) ? r.comps : [])
      .map((c) => ({ ink: String((c && c.ink) ?? "").trim(), text: String((c && c.parts) ?? "").trim() }))
      .filter((c) => c.ink || c.text);
    const seen = new Set();
    const components = [];
    comps.forEach((c) => {
      if (!c.ink) { errors.push(`${who}: 비율 ${c.text} 의 재료 잉크를 적어 주세요`); return; }
      if (c.ink.length > 80 || BAD_NAME.test(c.ink)) { errors.push(`${who}: 재료 이름 ${c.ink} — 쉼표 · 세미콜론 · + 없이 적어 주세요`); return; }
      const ink = resolve(c.ink) || c.ink;
      const k = spotKey(ink);
      const p = parseParts(c.text);
      if (keys.has(k)) errors.push(`${who}: 별색 ${keys.get(k)}은(는) 재료로 넣을 수 없어요 — 그 별색의 재료 잉크를 직접 적어 주세요`);
      else if (kindOf(ink)) errors.push(`${who}: ${ink}은(는) ${kindOf(ink)} — 신나 · 경화제의 양은 배합의 신나 · 경화 칸에 적어요`);
      else if (seen.has(k)) errors.push(`${who}: 재료 ${ink}이(가) 두 번 있어요 (약칭 · 별칭 포함)`);
      else if (p.empty) errors.push(`${who}: ${ink}의 비율을 적어 주세요`);
      else if (p.bad) errors.push(`${who}: ${ink} — ${p.bad}`);
      seen.add(k);
      if (p.value) components.push({ ink, parts: p.value });
    });
    if (comps.length < 2) errors.push(`${who}: 재료 잉크를 두 가지 이상 적어 주세요`);
    else if (comps.length > SPOT_MAX_PARTS) errors.push(`${who}: 재료는 ${SPOT_MAX_PARTS}가지까지예요`);
    const lab = (r && r.lab) || { empty: true };
    if (lab.bad) errors.push(`${who}: 색 — ${lab.bad}`);
    const spot = { name, components, note: String((r && r.note) ?? "").trim() };
    const color = r && r.labText === r.lab0 ? r.color0 : lab.value ? { sci: lab.value.slice() } : null;
    if (color && Object.keys(color).length) spot.color = JSON.parse(JSON.stringify(color));
    return spot;
  });
  return { spots, errors };
}

/** 저장된 별색 목록 둘이 같은가(순서 포함) — 별색 마스터에서 바뀐 것이 없으면 저장하지 않는다 */
export function sameSpots(a, b) {
  const norm = (list) => (Array.isArray(list) ? list : []).map((s) => ({
    name: String(s.name ?? ""), note: String(s.note ?? ""), color: s.color && Object.keys(s.color).length ? s.color : null,
    components: (s.components || []).map((c) => [String(c.ink ?? ""), num(c.parts)]),
  }));
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/**
 * 배합에서 별색을 몇 번 썼나 — Map(별색 열쇠 → 0g 초과로 적힌 배합 줄 수).
 * @param patterns App.patterns (패턴 → variations → mixes → inks)
 */
export function spotUsage(patterns, names) {
  const want = new Set((names || []).map(spotKey));
  const out = new Map();
  (Array.isArray(patterns) ? patterns : []).forEach((p) => ((p && p.variations) || []).forEach((v) => ((v && v.mixes) || []).forEach((m) => {
    Object.entries((m && m.inks) || {}).forEach(([n, g]) => {
      const k = spotKey(n);
      if (want.has(k) && num(g) > 0) out.set(k, (out.get(k) || 0) + 1);
    });
  })));
  return out;
}
