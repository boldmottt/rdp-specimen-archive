/* RDP 시편 아카이브 — 저장 전 정리 (화면을 모르는 순수 함수)
 *
 * 왜 따로 있나
 *   시편을 저장하는 길이 둘이다 — 편집기 저장(editor.saveDraft)과 「새 시편」 화면 저장(catalog.saveNewPattern).
 *   예전에는 편집기만 정리를 해서, 새 시편 화면으로 만든 시편은 빈 라벨 덮어쓰기·공통값과 같은 컬러별 작업값이
 *   그대로 남았다(상세에는 '이 컬러만 다름'으로 보이는데 실제로는 같은 값). 두 길이 같은 정리를 거치게 한다.
 *   tests/doc-rules.test.mjs 가 검사한다.
 */
import { cleanVarWork } from "./work.js";
import { mixOrder, syncLayerPlates } from "./mix-rules.js";

/**
 * 쉼표 목록 칸(태그 · 추가 제안차종 · 동판) — 앞뒤 공백을 떼고 빈 것과 겹치는 것은 뺀다(처음 나온 순서).
 * 편집기 · 시편 화면 바로 고치기 · 표 보기가 같이 쓴다. 배열을 주면 같은 정리만 한다.
 */
export function splitList(x) {
  const xs = Array.isArray(x) ? x : String(x == null ? "" : x).split(",");
  return [...new Set(xs.map((s) => String(s == null ? "" : s).trim()).filter(Boolean))];
}

/** 라벨 정리 — 구분(type) 앞뒤 공백, 컬러 라벨의 빈 칸(= 공통값 쓰기)은 키째 지운다 */
export function tidyLabels(d) {
  const trimType = (lb) => { if (lb && typeof lb.type === "string") lb.type = lb.type.trim(); };
  trimType(d.label);
  (d.variations || []).forEach((vv) => {
    if (!vv || typeof vv !== "object") return;
    if (!vv.label || typeof vv.label !== "object") { delete vv.label; return; }
    trimType(vv.label);
    Object.keys(vv.label).forEach((k) => { if (vv.label[k] == null || String(vv.label[k]).trim() === "") delete vv.label[k]; });
    if (!Object.keys(vv.label).length) delete vv.label;
  });
}

/**
 * 저장 직전 정리(문서를 고친다).
 *   · 컬러별 작업정보: 빈 값·공통값과 같은 값은 지운다(남는 게 없으면 키째)
 *   · 도수 대표 동판 기억(표시용 — 배합 줄의 동판은 건드리지 않는다)
 *   · 배합: 1도 → 2도 순(같은 도수 안에서는 넣은 순서 그대로)
 *   · 라벨: 위 tidyLabels
 *   · 쉼표 목록(태그 · 추가 제안차종 · 동판): 빈 것 · 겹치는 것 빼기
 */
export function prepareDoc(d) {
  if (!d || typeof d !== "object") return d;
  const pat = d.pattern || {};
  ["tags", "vehicles"].forEach((k) => { if (Array.isArray(pat[k])) pat[k] = splitList(pat[k]); });
  if (d.work && Array.isArray(d.work.plate)) d.work.plate = splitList(d.work.plate);
  (d.variations || []).forEach((v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v.vehicles)) v.vehicles = splitList(v.vehicles);
    if (v.work) {
      const cleaned = cleanVarWork(v.work, d.work || {});
      if (cleaned) v.work = cleaned; else delete v.work;
    }
    syncLayerPlates(v);
    if (Array.isArray(v.mixes)) { const ms = v.mixes; v.mixes = mixOrder(ms).map((i) => ms[i]); }
  });
  tidyLabels(d);
  return d;
}

/** 실제로 인쇄되는 구분(컬러 라벨 우선)이 'Padprint Layer'로 끝나 도수 숫자가 빠졌나 */
export function layerNoMissing(d) {
  return (d.variations || []).some((v) => {
    const type = (v && v.label && v.label.type != null && String(v.label.type).trim() !== "") ? v.label.type : (d.label || {}).type;
    return /^Padprint Layer$/i.test(String(type || "").trim());
  });
}
