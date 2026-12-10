/* RDP 시편 아카이브 — 편집 서랍 (기본 · 컬러 · 배합 · 이미지 · JSON) */
import { KIND_LABEL, parsePatternCode } from "./report-rules.js";
import { YEAR_MAX, YEAR_MIN, normDate, normMonth } from "./csv-import.js";
import { statusChoices } from "./table-rules.js";
import { $, $$, App, RESULT_LABEL, apiDelete, apiGet, apiPost, apiPut, byId, clone, colorNameFor, confirmDialog, conflictText, deriveId, esc, flushNewPhotos, imgUrl, markSaved, normalizeDoc, remapPid, revOf, saveLS, toast, todayLocal, vName } from "./core.js";
import { renderCatalog } from "./catalog.js";
import { addInkTag, bindRecipePreviews, inkCanon, inkGroup, inkInfo, inkLabel, inkOrder, inkPool, inkShort, inkVendor, isAdditiveInk, isSpotInk, labText, labToCss, layerCodeOf, layerPlate, loadInkCatalog, mixTable, platePatterns, setLayerPlate, spotInfo } from "./detail.js";
import { renderCart } from "./proposal.js";
// 태그 자동완성 — 기존 태그를 골라 넣게 한다 (web/js/search.js)
import { bindTagInput } from "./search.js";
import { valueCounts, canonical, isNewValue } from "./facets.js";
import { WORK_VAR_KEYS, WORK_PATTERN_KEYS, overrides } from "./work.js";
// 저장 전 정리 — 「새 시편」 화면 저장과 같은 규칙(tests/doc-rules.test.mjs)
import { layerNoMissing, prepareDoc, splitList } from "./doc-rules.js";
import { startCrop } from "./crop.js";
import { plateInfo } from "./plates.js";
// 배합 입력 규칙(다음 배치 이름 · 숫자 읽기 · 중복 표시) — 화면 없이 검사한다(tests/mix-rules.test.mjs)
import { addAmount, batchDiff, blankMix, copyMixTo, fmtG, fmtPct, inkShares, inkSum, layerNo, mixIssues, mixOrder, mixTotal, nextBatch, normLayer, parseAmount, parseLab, prevInLayer } from "./mix-rules.js";
import { ADDITIVE_KINDS, PRODUCT_KIND, findProduct, groupInks, isDefaultInkOrder, mixVendors, moveGroup, moveInkInGroup, productGroups, productMismatch, sortAdditives, suggestProduct } from "./ink-rules.js";
import { openInkMaster } from "./ink-master.js";
import { openSpotMaster } from "./spot-master.js";
import { spotRecipeText } from "./spot-rules.js";
import { rerender } from "./main.js";

/* ---------------- editor drawer ---------------- */
// 마우스·손가락을 누르고 있는 동안에는 서랍을 다시 그리지 않는다.
// (칸의 change 는 다른 버튼을 누르는 순간 돈다 — 그때 다시 그리면 누르던 버튼이 사라져 클릭이 없어진다)
let pointerHeld = false;
document.addEventListener("pointerdown", () => { pointerHeld = true; }, true);
const releasePointer = () => { pointerHeld = false; };
document.addEventListener("pointerup", releasePointer, true);
document.addEventListener("pointercancel", releasePointer, true);
function afterPointer(fn) {
  if (!pointerHeld) { setTimeout(fn, 0); return; }
  const done = () => {
    document.removeEventListener("pointerup", done, true);
    document.removeEventListener("pointercancel", done, true);
    setTimeout(fn, 0);                         // click 이 먼저 끝나게
  };
  document.addEventListener("pointerup", done, true);
  document.addEventListener("pointercancel", done, true);
}

export const E = { draft: null, vIdx: 0, tab: "base", pid: null, isNew: false, msg: "", workMode: "all", mixFocus: null, inkSort: false, inkOrderTouched: false };

/**
 * @param draft 새 시편 초안(App.newDraft)을 넘기면 그 객체를 그대로 편집한다 —
 *   '새 시편' 화면에서 사진·배합을 미리 넣고 저장 한 번으로 끝내기 위한 통로.
 */
export function openEditor(pid, vid, draft) {
  E.isNew = !pid;
  E.pid = pid;
  E.baseRev = pid ? revOf(byId(pid)) : "";
  E.draft = pid ? clone(byId(pid)) : (draft || newDoc());
  if (pid) { delete E.draft._file; delete E.draft._mtime; }
  E.vIdx = Math.max(0, E.draft.variations.findIndex((v) => v.id === vid));
  if (E.vIdx < 0) E.vIdx = 0;
  E.tab = "base"; E.workMode = "all"; E.msg = ""; E.origJson = JSON.stringify(E.draft); E.jsonErr = null; E.mixFocus = null; E.inkSort = false; E.inkOrderTouched = false;
  $("#drawer-title").textContent = pid ? byId(pid).pattern.code + " 편집" : "새 시편";
  syncTabs();
  renderDrawer();
  E.returnFocus = document.activeElement;
  $("#drawer").classList.add("on"); $("#drawer-scrim").classList.add("on");
  $("#drawer-close").focus({ preventScroll: true });
}
function isDirty() {
  // JSON 탭에서 문법이 틀린 채 고치던 글은 아직 E.draft 에 안 들어갔다 — 그것도 '저장 안 한 변경'이다(전에는 묻지 않고 닫혔다)
  return !!(E.draft && E.origJson && (JSON.stringify(E.draft) !== E.origJson || (E.tab === "json" && E.jsonErr)));
}

/** 편집 서랍이 열려 있고 저장 안 한 변경이 있나 — 새로고침 · 탭 닫기 경고(main.js) */
export function editorDirty() {
  const dr = $("#drawer");
  return !!(dr && dr.classList.contains("on")) && isDirty();
}

/**
 * JSON 탭에 문법 오류가 있으면 다른 탭 · 샘플로 못 간다. 안내만 하고 글상자는 다시 그리지 않는다 —
 * 다시 그리면 고치던 글이 마지막 바른 JSON 으로 돌아가 사라졌다(오류 표시는 남아 계속 막혔다). 막았으면 true
 */
export function jsonBlocked() {
  if (!(E.tab === "json" && E.jsonErr)) return false;
  E.msg = "JSON 오류를 먼저 고치세요 — " + E.jsonErr;
  const msg = $("#drawer-msg");
  if (msg) { msg.textContent = E.msg; msg.className = "msg err"; }
  const ta = $("#jsonarea");
  if (ta) ta.focus();
  return true;
}

export async function closeEditor(force) {
  if (!force && isDirty()) {
    if (!(await confirmDialog({ title: "저장하지 않은 변경이 있습니다", body: "닫으면 이번 편집 내용이 사라집니다.", ok: "닫기", danger: true }))) return;
  }
  $("#drawer").classList.remove("on"); $("#drawer-scrim").classList.remove("on");
  E.draft = null; E.origJson = null;
  const rf = E.returnFocus; E.returnFocus = null;
  // 편집기에서 잉크 순서를 바꿨으면 뒤 화면(상세 배합표 · 비교)도 그 순서로 — 같은 화면이라 보던 자리는 그대로.
  //   다시 그리면 돌아갈 단추가 새로 생기므로 같은 id 로 찾는다
  if (E.inkOrderTouched) { E.inkOrderTouched = false; rerender(); }
  const back = rf && rf.isConnected ? rf : (rf && rf.id ? document.getElementById(rf.id) : null);
  if (back) back.focus({ preventScroll: true });
}
export function syncTabs() { $$("#drawer-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === E.tab)); }

function nextVarId(d) {
  const nums = (d.variations || []).map((v) => {
    const m = /^v(\d+)$/.exec(v.id || "");
    return m ? Number(m[1]) : 0;
  });
  const maxUsed = Math.max(0, ...nums);
  const seq = Math.max(Number(d.nextVarSeq || 0), maxUsed + 1);
  d.nextVarSeq = seq + 1;
  return "v" + String(seq).padStart(2, "0");
}

export function newDoc() {
  return {
    schemaVersion: 2, id: "", project: "", projectName: "", client: "",
    nextVarSeq: 2,
    pattern: { code: "", name: "", nameKo: "", tags: [] },
    label: { item: "Design Sample", type: "Padprint Layer ", supplier: "NIFCO KOREA", remark: "" },
    work: { place: "", worker: "", machine: "", plate: [], emboss: "", pad: "", sop: "", volume: "" },
    variations: [{ id: "v01", colorName: "", colorCode: "", coating: [], status: "", date: todayLocal(), images: [], mixes: [], note: "" }],
    history: [],
  };
}

/* 배합 칸 안내 — 배치 이름 칸 · 동판 칸의 경고와 표 위 요약 (규칙은 mix-rules.js 의 mixIssues) */
const DUP_TIP = "같은 도수·배치·동판이 이 컬러에 또 있어요 — DB에는 한 줄만 들어갑니다. 다른 배합이면 배치 이름을 다르게 하세요";
const CASE_TIP = "대소문자만 다른 배치 이름이 같은 도수·동판에 또 있어요 — DB에는 다른 배치로 따로 들어갑니다. 다른 배합이면 B2처럼 다른 이름으로, 같은 배합이면 한 줄을 지워 주세요";
const NOBATCH_TIP = "배치 이름이 없으면 DB로 보낼 때 건너뜁니다";
const NOPLATE_TIP = "동판이 없으면 DB로 보낼 때 건너뜁니다 — 표의 도수 머리줄(1도 · 2도 …) 동판 칸에 이 도수의 동판 번호를 적어 주세요";
/** 첨가제 칸에 보일 값 — g 로 적었으면 그 값, 잉크 대비 % 로 적었으면 '30%'.
 *  저장된 값을 흐린 안내 글씨(placeholder)가 아니라 값으로 보여 준다 — 예전에는 % 값이 안내 글씨처럼 보여 비어 있는 줄 알았다 */
const mixAddVal = (m, k) => (m[k + "G"] != null ? String(m[k + "G"]) : m[k + "Pct"] != null ? m[k + "Pct"] + "%" : "");
const mixInkVal = (m, k) => (m.inks && m.inks[k] != null ? String(m.inks[k]) : "");

/** 배치 칸의 경고 종류(동판 없음은 동판 칸에 따로 보인다) */
const batchIssues = (iss) => (iss || []).filter((x) => x !== "plate");
function batchTip(iss, m) {
  if (iss.includes("dup")) return DUP_TIP;
  if (iss.includes("case")) return CASE_TIP;
  if (iss.includes("batch")) return NOBATCH_TIP;
  return m && m.date ? `만든 날 ${m.date}` : "";
}
/** 동판·패턴 칸 — 내용과 설명(동판이 없으면 경고) */
function mixSetCell(code, m) {
  const plate = String(m.plate == null ? "" : m.plate).trim();     // 공백뿐이면 없는 것(mixIssues · 서버와 같은 기준)
  return {
    cls: "mix-set" + (plate ? "" : " empty"),
    html: `${plate ? esc(plate) : "동판 없음"}<i>${esc(code)}</i>`,
    title: plate ? `DB 키: ${code} · ${m.layer || ""} · ${plate}` : NOPLATE_TIP,
  };
}
/** 표 위 요약 — iss 는 mixIssues 결과(줄마다 문제 목록), noDb 는 DB 칸과 연결되지 않은 잉크(noDbInks). 종류마다 한 줄 */
function issueText(iss, noDb) {
  const n = (k) => (iss || []).filter((x) => x.includes(k)).length;
  const spots = (noDb || []).filter(isSpotInk), plain = (noDb || []).filter((k) => !isSpotInk(k));
  const skip = [n("plate") ? `동판 없는 줄 ${n("plate")}` : "", n("batch") ? `배치 이름 없는 줄 ${n("batch")}` : ""].filter(Boolean);
  return [
    skip.length ? `⚠ ${skip.join(" · ")} — DB로 보낼 때 건너뜁니다. ${[n("plate") ? "동판은 도수 머리줄의 동판 칸에" : "", n("batch") ? "배치 이름은 노란 칸에" : ""].filter(Boolean).join(", ")} 적어 주세요` : "",
    n("dup") ? `⚠ 도수·배치·동판이 겹치는 줄 ${n("dup")} — DB에는 그중 한 줄만 들어갑니다. 노란 칸의 배치 이름을 다르게 해 주세요` : "",
    n("case") ? `⚠ 대소문자만 다른 배치 이름 ${n("case")}줄 — DB에는 다른 배치로 따로 들어갑니다. 노란 칸을 확인해 주세요` : "",
    plain.length ? `⚠ DB에 연결되지 않은 잉크 ${plain.map(inkShort).join(" · ")} — 이 잉크가 든 배합이 있으면 DB로 보내기가 통째로 멈춥니다. 컬러연구소 공통 잉크 목록에서 DB 잉크를 연결해 주세요` : "",
    spots.length ? `⚠ 별색 ${spots.join(" · ")} — 회사 DB에는 별색 칸이 없어, 별색이 든 배합이 있으면 DB로 보내기가 통째로 멈춥니다(재료 잉크로 나눠 보내지 않아요)` : "",
  ].filter(Boolean).join("\n");
}

/* 배합비 · 앞 배치와 바뀐 점 (계산 규칙은 mix-rules.js — tests/mix-rules.test.mjs) */
const MIX_HELP_KEY = "rdp2-mixhelp";          // 배합 도움말 펼침 — 보는 사람 브라우저에만 기억한다
const NODB_TIP = "회사 DB 칸과 연결되지 않은 잉크 — 이 잉크가 든 배합이 있으면 DB로 보내기가 통째로 멈춥니다. 컬러연구소 공통 잉크 목록에서 DB 잉크를 연결하세요";
const SPOT_NODB_TIP = "별색 — 회사 DB에는 별색 칸이 없어, 이 별색이 든 배합이 있으면 DB로 보내기가 통째로 멈춥니다(재료 잉크로 나눠 보내지 않아요)";
/** 별색 열의 g 칸 안내 — 재료 비율(예상색은 이 비율로 나눠 계산) */
const spotCellTip = (name) => { const s = spotInfo(name); return s ? `별색 ${s.name} = ${spotRecipeText(s, inkShort)} — g을 적으면 예상색은 이 비율대로 재료 잉크로 나눠 계산해요` : ""; };
const MEMO_TIP = "이 배치에서 무엇을 바꿨나 — 상세 배합표·배치 비교에 보이고, DB에 새로 넣을 때 함께 갑니다";
const AUTO_MEMO_TIP = "앞 배치와 바뀐 점을 저절로 적었어요 — 값을 더 바꾸면 따라 바뀌고, 고쳐 쓰면 그대로 둡니다 (지우면 다시 적지 않습니다)";
// detail.js 와 서로 불러오는 모듈이라 함수로 감싼다(모듈을 읽는 순간에는 inkShort 가 아직 없을 수 있다)
const DIFF_OPT = { order: (ns) => inkOrder(ns), name: (n) => inkShort(n) };
// 이번 편집에서 숫자를 고친 배치 · 저절로 적은 변경 메모 · 저절로 적은 메모를 지운 배치(다시 적지 않음)
// — 배합 객체를 열쇠로 기억만 한다(저장되는 데이터에는 아무것도 붙이지 않는다)
const touched = new WeakSet();
const autoMemo = new WeakMap();
const declined = new WeakSet();

/** 줄마다 앞 배치와 바뀐 점 — {prevMi, prev: 앞 배치 이름, cells, text}. 그 도수의 첫 배치는 null */
function mixDiffs(mixes) {
  const ms = mixes || [];
  const prev = prevInLayer(ms);
  return ms.map((m, i) => {
    if (prev[i] < 0) return null;
    const p = ms[prev[i]];
    return { prevMi: prev[i], prev: String(p.batch || "").trim() || "(이름 없음)", ...batchDiff(p, m, DIFF_OPT) };
  });
}
/* 신나 · 경화제 제품 — 잉크 마스터에 종류 신나 · 경화제로 등록한 것 중에서 배합 줄마다 고른다(규칙은 ink-rules.js).
 * 아카이브에만 저장한다 — 회사 DB(rdp_mixes)에는 제품 칸이 없다 */
const catInks = () => (App.inkCatalog && App.inkCatalog.inks) || [];
// 이번 편집에서 저절로 고른 제품 · 사람이 고르거나 지운 제품(배합 → 첨가제 이름 집합) · 새로 만든 배치
// — 기억만 하고 저장하지 않는다
const autoProd = new WeakMap();
const manualProd = new WeakMap();
const fresh = new WeakSet();
const prodOf = (m, k) => String((m && m[k + "Product"]) || "").trim();
const isAutoProd = (m, k) => !!(autoProd.get(m) && autoProd.get(m).has(k));
const isManualProd = (m, k) => !!(manualProd.get(m) && manualProd.get(m).has(k));
/** 제품 칸을 보일까(첨가제별) — 그 종류 제품이 잉크 마스터에 있거나, 이 컬러 배합에 이미 적힌 제품이 있을 때 */
function productCols(mixes) {
  const out = {};
  Object.entries(PRODUCT_KIND).forEach(([k, kind]) => {
    out[k] = catInks().some((i) => i.kind === kind) || (mixes || []).some((m) => prodOf(m, k));
  });
  return out;
}
/** 제품 고르기 칸의 선택지 — 업체별 묶음(이 줄 잉크의 업체가 먼저). 목록에 없는 저장값도 그대로 남긴다 */
function productOptions(m, k) {
  const kind = PRODUCT_KIND[k], cur = prodOf(m, k), cat = catInks();
  const hit = findProduct(cur, cat, kind);
  const vendors = mixVendors(m.inks, inkVendor);
  const opt = (i) => `<option value="${esc(i.name)}"${hit && hit.name === i.name ? " selected" : ""}>${esc(i.short_name || i.name)}</option>`;
  return '<option value="">제품 —</option>'
    + (cur && !hit ? `<option value="${esc(cur)}" selected>${esc(cur)}${App.inkCatalog ? " (목록에 없음)" : ""}</option>` : "")
    + productGroups(kind, cat, vendors).map((g) => `<optgroup label="${esc(g.vendor || NO_VENDOR)}${vendors.includes(g.vendor) ? " · 이 줄 잉크" : ""}">${g.items.map(opt).join("")}</optgroup>`).join("");
}
/** 제품 칸의 모양 · 설명 — 앞 배치와 다름(chg) · 이 줄 잉크와 다른 업체(warn) · 저절로 고름(auto) · 비었음(empty) */
function productState(m, k, diff) {
  const kind = PRODUCT_KIND[k], cur = prodOf(m, k), cat = catInks();
  const hit = findProduct(cur, cat, kind);
  const vendors = mixVendors(m.inks, inkVendor);
  const wrong = cur ? productMismatch(cur, kind, cat, vendors) : "";
  const auto = !!cur && isAutoProd(m, k);
  const what = !cur ? `${kind} 제품 — 잉크 마스터에 종류 '${kind}'로 등록한 것에서 골라요 (아카이브에만 저장 · 회사 DB에는 제품 칸이 없어요)`
    : hit ? `${kind} 제품 ${hit.name} · ${hit.vendor ? `업체 ${hit.vendor}` : "업체 미지정"}`
      : `${kind} 제품 ${cur} — 잉크 마스터 목록에 없는 이름이에요`;
  const tip = [
    wrong ? `⚠ 이 줄 잉크는 ${vendors.join(" · ")} 것인데 이 ${kind}는 ${wrong} 제품이에요 — 맞는지 확인해 주세요` : "",
    what,
    auto ? `이 줄 잉크 업체의 ${kind}라서 저절로 골랐어요 — 다르면 바꿔 주세요` : "",
  ].filter(Boolean).join(" · ");
  return { chg: !!(diff && diff.cells[k + "Product"]), warn: !!wrong, auto, empty: !cur, tip: chgTip(diff, k + "Product", tip) };
}
/**
 * 제품을 저절로 고른다 — 양이 적힌 첨가제만, 고를 것이 분명할 때(이 줄 잉크가 한 업체 것 · 그 업체 제품이 하나).
 * 빈 제품 칸은 fill 일 때만 채우고, 저절로 고른 것은 잉크가 바뀌면 따라간다.
 * 사람이 고르거나 '제품 —'으로 지운 칸, 저장돼 있던 제품은 건드리지 않는다.
 * @param only 이 첨가제만(없으면 신나 · 경화제 둘 다). 바꿨으면 true
 */
function autoProducts(m, fill, only) {
  let done = false;
  Object.entries(PRODUCT_KIND).forEach(([k, kind]) => {
    if (only && k !== only) return;
    const cur = prodOf(m, k);
    if (isManualProd(m, k) || (cur && !isAutoProd(m, k)) || (!cur && !fill) || !mixAddVal(m, k)) return;
    const pick = suggestProduct(kind, catInks(), mixVendors(m.inks, inkVendor));
    if (!pick || pick === cur) return;
    m[k + "Product"] = pick;
    autoProd.set(m, new Set([...(autoProd.get(m) || []), k]));
    done = true;
  });
  return done;
}
/** 앞 배치와 다른 칸의 설명 — 원래 설명(base) 뒤에 '앞 배치 B1: 5 → 지금 4' */
function chgTip(diff, mf, base) {
  const c = diff && diff.cells[mf];
  return c ? `${base ? base + " · " : ""}앞 배치 ${diff.prev}: ${c.from} → 지금 ${c.to}` : (base || "");
}
/** 변경 메모 칸의 흐린 안내 — 예전 메모(note) > 앞 배치와 바뀐 점 > 기본 안내 */
const memoHint = (m, diff) => m.note || (diff && diff.text ? `바뀐 점: ${diff.text}` : "무엇을 바꿨나");
/** 배합비 한 줄 — 칸 아래 작은 글씨(잉크: 잉크 합 대비 % · 첨가제: 다른 단위로 바꾼 값)와 잉크 합 · 총량 */
function rowCalc(m) {
  const sub = {};
  const sh = inkShares(m);
  Object.keys(sh).forEach((k) => { sub["ink:" + k] = fmtPct(sh[k]) + "%"; });
  ["matting", "thinner", "hardener"].forEach((k) => {
    const a = addAmount(m, k);
    sub[k + "G"] = !a ? "" : a.src === "pct" ? (a.g != null ? fmtG(a.g) + "g" : "") : (a.pct != null ? fmtPct(a.pct) + "%" : "");
  });
  const sum = inkSum(m), tot = mixTotal(m);
  return { sub, sum: sum ? String(sum) : "", total: tot && tot !== sum ? `총 ${fmtG(tot)}g` : "" };
}
/** 회사 DB 칸 — 공통 잉크 목록을 못 읽었으면 null(모름), 연결이 없으면 "" (서버 InkRegistry.db_code 와 같은 규칙) */
function inkDbCode(name) {
  const cat = App.inkCatalog;
  if (!cat) return null;
  const info = inkInfo(name);
  if (info) return info.db_ink || "";
  const legacy = String(name).trim().toUpperCase();
  return (cat.db_codes || []).includes(legacy) ? legacy : "";
}
/** 이 컬러 배합에 실제로 든(0g 초과) 잉크 중 DB 칸과 연결되지 않은 것 — 있으면 DB로 보내기가 멈춘다(server.plan_push) */
function noDbInks(v) {
  const used = new Set();
  (v.mixes || []).forEach((m) => Object.entries(m.inks || {}).forEach(([k, x]) => { if (Number(x) > 0) used.add(k); }));
  return inkOrder([...used].filter((k) => inkDbCode(k) === ""));
}

/* ---------- 잉크 태그 줄: 태그 · 업체 묶음 ---------- */
const NO_VENDOR = "업체 미지정";
function addTagHtml(t, inkCols) {
  const on = inkCols.includes(t);
  return `<button class="itag${on ? " on" : ""}" data-inkadd="${esc(t)}" title="${on ? "이 컬러에 사용 중 — 다시 누르면 열을 뺍니다" : "이 컬러에 열 추가 — 바로 그 칸에 적을 수 있어요"}">${inkLabel(t, { missing: true })}</button>`;
}
function sortTagHtml(t, inkCols, grouped) {
  return `<button type="button" class="itag${inkCols.includes(t) ? " on" : ""}" data-inksort="${esc(t)}" aria-describedby="ink-sort-hint" title="끌어서 옮기기 · ←→ 키로 한 칸씩 · Home/End 맨 앞/맨 끝${grouped ? " (같은 업체 안에서)" : ""}">${inkLabel(t)}</button>`;
}
/** 업체 묶음 하나 — 이름을 누르면 통째로 접고 편다. 그 업체의 신나 · 경화제는 끝에 투명 표시로만(열로는 안 넣는다).
 *  업체를 안 정한 신나 · 경화제는 업체 미지정 묶음에 */
function inkGroupHtml(g, gi, inkCols) {
  const shut = (App.prop.inkGroupsClosed || []).includes(g.key);
  const name = g.key || NO_VENDOR;
  const used = g.items.filter((t) => inkCols.includes(t)).length;
  const adds = sortAdditives(((App.inkCatalog && App.inkCatalog.inks) || [])
    .filter((i) => ADDITIVE_KINDS.includes(i.kind) && String(i.vendor || "").trim() === g.key));
  return `<div class="ink-group${shut ? " shut" : ""}${g.key ? "" : " nov"}" data-group="${esc(g.key)}">
    <button type="button" class="ig-head" data-igtog="${esc(g.key)}" aria-expanded="${shut ? "false" : "true"}" aria-controls="ig-${gi}" title="${shut ? "펼치기" : "접기"} — ${esc(name)} 잉크 ${g.items.length}개${used ? ` · 이 컬러에 쓰는 잉크 ${used}개` : ""}"><span class="ig-caret" aria-hidden="true">${shut ? "▸" : "▾"}</span><span class="ig-name">${esc(name)}</span><small class="ig-n">${g.items.length}${shut && used ? `<b> · 사용 ${used}</b>` : ""}</small></button>
    <span class="ig-tags" id="ig-${gi}"${shut ? " hidden" : ""}>${g.items.map((t) => addTagHtml(t, inkCols)).join("")}${adds.length ? `<span class="ig-add" title="이 업체의 신나 · 경화제 — 색값 없음(투명). 양은 표의 신나 · 경화 칸에 적어요">${adds.map((a) => `<span><i class="labsw clear"></i>${esc(a.kind)} ${esc(a.short_name || a.name)}</span>`).join("")}</span>` : ""}${g.key ? "" : '<button type="button" class="mini-btn ig-fix" data-ink-master="missing" title="이 잉크들의 업체 · 종류 · 색을 정해요">업체 정하기</button>'}</span>
  </div>`;
}
/** 순서 바꾸기 때의 업체 묶음 — 접지 않고, ‹ › 로 묶음 순서를 바꾼다(업체 미지정은 늘 맨 끝) */
function sortGroupHtml(g, groups, inkCols) {
  const named = groups.filter((x) => x.key);
  const ni = named.indexOf(g);
  const mv = (dir, ch, what) => `<button type="button" class="ig-mv" data-igmove="${esc(g.key)}" data-dir="${dir}"${(dir < 0 ? ni === 0 : ni === named.length - 1) ? " disabled" : ""} aria-label="${esc(g.key)} 묶음을 ${what}으로" title="업체 묶음을 ${what}으로">${ch}</button>`;
  return `<div class="ink-group sorting-g" data-group="${esc(g.key)}">
    <span class="ig-head ig-static"><span class="ig-name">${esc(g.key || NO_VENDOR)}</span>${g.key ? mv(-1, "‹", "앞") + mv(1, "›", "뒤") : ""}</span>
    <span class="ig-tags">${g.items.map((t) => sortTagHtml(t, inkCols, true)).join("")}</span>
  </div>`;
}

function fieldRow(label, key, opts) {
  const o = opts || {};
  const val = key.split(".").reduce((a, k) => (a == null ? "" : a[k]), E.draft) ?? "";
  const v = Array.isArray(val) ? val.join(", ") : val;
  if (o.type === "textarea") return `<div class="field-row"><label>${label}</label><textarea data-k="${key}" placeholder="${o.ph || ""}">${esc(v)}</textarea></div>`;
  if (o.type === "date") return `<div class="field-row"><label>${label}</label><input type="date" data-k="${key}" value="${esc(String(v).replace(/\./g, "-").slice(0, 10))}"></div>`;
  if (o.type === "select") return `<div class="field-row"><label>${label}</label><select data-k="${key}">${o.options.map((x) => `<option value="${esc(x)}"${x === v ? " selected" : ""}>${esc(x || "—")}</option>`).join("")}</select></div>`;
  return `<div class="field-row"><label>${label}</label><input data-k="${key}" value="${esc(v)}" placeholder="${o.ph || ""}" ${o.mono ? 'style="font-family:var(--mono);font-size:12px"' : ""}></div>`;
}

// 미리보기는 서버에 저장된 시편으로 계산한다 — 편집기가 보고 있는 버전과 다르면(다른 탭·PC에서 저장) 보내지 않는다
function staleDraft(pv) {
  if (!pv.rev || !E.baseRev || pv.rev === E.baseRev) return false;
  toast("다른 곳에서 이 시편이 바뀌었어요 — 편집기를 닫고 다시 열어 최신 내용을 확인한 뒤 보내세요");
  return true;
}

function pushPanel(pv) {
  if (pv.ink_errors && pv.ink_errors.length) {
    const link = pv.ink_errors.every((x) => x.spot) ? "" : `<a href="/lab/#/library" target="_blank" rel="noopener">컬러연구소에서 DB 연결 설정</a>`;
    return `<div class="push-panel"><div class="pp-blocked">${esc(pv.blocked)}</div><ul>${pv.ink_errors.map((x) => `<li>${esc(x.vid || "")} · ${esc(x.layer || "")} ${esc(x.batch || "-")}: ${esc(x.reason)}</li>`).join("")}</ul><div class="pp-actions"><button class="mini-btn" id="pp-cancel">닫기</button>${link}<button class="mini-btn" disabled>전체 전송 차단</button></div></div>`;
  }
  if (pv.blocked) {
    const rf = pv.renamedFrom || {};
    return `<div class="push-panel">
        <div class="pp-blocked">${esc(pv.blocked)}</div>
        <div class="pp-actions">
          <button class="mini-btn" id="pp-cancel">취소</button>
          <button class="mini-btn" id="pp-ignore" title="DB의 옛 행은 그대로 두고, 이 시편은 새 코드로 따로 보냅니다">옛 행은 두고 새 코드로</button>
          <button class="mini-btn danger" id="pp-renamedb" title="DB 백업 후 옛 코드 행을 새 코드로 바꿉니다">DB 코드도 변경 (${esc(rf.code || "")} 행 ${rf.rows || 0}개)</button>
          <button class="mini-btn danger" id="pp-ok" disabled>DB에 반영</button>
        </div>
      </div>`;
  }
  const upd = pv.updates || [], ins = pv.inserts || [], sk = pv.skipped || [], mv = pv.moves || [], sh = pv.shared || [];
  const multi = new Set([...upd, ...ins].map((x) => x.vid)).size > 1;
  const tag = (x) => (multi && x.vid ? `<span class="pp-skip">${esc(x.vid)}</span> ` : "");
  const rows = [];
  // 이동: 예전 코드·동판으로 들어간 DB 행을 새 행 대신 옮긴다 (코드와 동판이 함께 바뀌었으면 둘 다)
  const moveText = (x) => [x.from !== x.to ? `패턴 코드 ${esc(x.from)} → <b>${esc(x.to)}</b>` : "",
    x.fromPlate && x.fromPlate !== x.toPlate ? `동판 ${esc(x.fromPlate)} → <b>${esc(x.toPlate)}</b>` : ""].filter(Boolean).join(" · ");
  mv.forEach((x) => rows.push(`<li><b>${esc(x.batch)}</b> ${tag(x)}<span class="pp-f">${esc(x.layer || "")} ${moveText(x)} 이동</span></li>`));
  const fieldText = (f) => (f.name === "is_base" ? `기준 배합 ${f.from ? "기준" : "아님"} → <b>${f.to ? "기준" : "아님"}</b>`
    : `${esc(f.name)} ${esc(String(f.from))} → <b>${esc(String(f.to))}</b>`);
  upd.forEach((u) => rows.push(`<li><b>${esc(u.batch)}</b> ${tag(u)}<span class="pp-f">${u.fields.map(fieldText).join(", ")}</span></li>`));
  ins.forEach((i) => rows.push(`<li><b>${esc(i.batch)}</b> ${tag(i)}<span class="pp-f">신규 배합 (${esc(i.code || "")} · ${esc(i.layer || "")} · ${esc(i.plate)})</span></li>`));
  const n = rows.length;
  sh.forEach((x) => rows.push(`<li class="pp-skip"><b>${esc(x.batch || "-")}</b> ${esc(x.vid || "")} 공유 — ${esc(x.reason || "")}</li>`));
  sk.forEach((x) => rows.push(`<li class="pp-skip"><b>${esc(x.batch || "-")}</b> ${esc(x.vid || "")} 건너뜀 — ${esc(x.reason || "")}</li>`));
  const shown = rows.slice(0, 14).join("");
  const more = rows.length > 14 ? `<li class="pp-more">외 ${rows.length - 14}건</li>` : "";
  return `<div class="push-panel">
      <div class="pp-head">DB에 반영할 변경 — ${mv.length ? `이동 <b>${mv.length}</b> · ` : ""}수정 <b>${upd.length}</b> · 신규 <b>${ins.length}</b>${sh.length ? ` · 공유 배합 ${sh.length}` : ""}${sk.length ? ` · 건너뜀 ${sk.length}` : ""}</div>
      ${rows.length ? `<ul>${shown}${more}</ul>` : ""}${n ? "" : `<div class="pp-empty">반영할 변경이 없습니다</div>`}
      <div class="pp-actions">
        <button class="mini-btn" id="pp-cancel">취소</button>
        <button class="mini-btn danger" id="pp-ok" ${n ? "" : "disabled"}>DB에 반영</button>
      </div>
    </div>`;
}

function renderVars() {
  const el = $("#drawer-vars");
  if (!el) return;
  const d = E.draft;
  const vars = (d && d.variations) || [];
  if (vars.length < 2) { el.innerHTML = ""; return; }
  el.innerHTML = `<span class="dv-label">샘플</span>` + vars.map((x, i) =>
    `<button class="dv${i === E.vIdx ? " on" : ""}" data-vsw="${i}" title="${esc(vName(x))}">${esc(vName(x) || "샘플 " + (i + 1))}${x.colorCode && vName(x) !== x.colorCode ? `<i>${esc(x.colorCode)}</i>` : ""}</button>`).join("");
  $$("[data-vsw]").forEach((b) => (b.onclick = () => {
    const i = Number(b.dataset.vsw);
    if (i === E.vIdx || jsonBlocked()) return;
    E.vIdx = i;
    renderVars();
    renderDrawer();
  }));
}

/* 작업 정보 — 공통(패턴) | 이 컬러(베리에이션).
   장소·작업자·설비·수량은 컬러별로 다를 수 있다(같은 패턴이라도 다른 날·다른 곳에서 작업).
   SOP·엠보·패드·동판은 패턴 공통으로 남긴다. 작업일자는 이미 컬러별(v.date)이다. */
const WORK_LABELS = { place: "작업 장소", worker: "작업자", machine: "설비", volume: "생산 수량", sop: "양산 일정", emboss: "엠보", pad: "패드", plate: "동판" };

function workModeLabel() {
  if (E.workMode !== "var") return "";
  const v = (E.draft.variations || [])[E.vIdx];
  return `<span class="wm-note">· 이 컬러(${esc(v ? vName(v) : "")}) 값</span>`;
}

function workModeButtons() {
  const on = (m) => (E.workMode === m ? " on" : "");
  return `<div class="wm-seg" role="group" aria-label="작업 정보 범위">
      <button type="button" data-workmode="all" class="wm-btn${on("all")}">공통</button>
      <button type="button" data-workmode="var" class="wm-btn${on("var")}">이 컬러만</button>
    </div>`;
}

/** 'YYYY.MM.DD' · 'YYYY-MM-DD' → date 입력이 먹는 YYYY-MM-DD */
function dateInputValue(raw) {
  const t = String(raw || "").trim().replace(/\./g, "-").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : "";
}

/** 작업일자는 데이터상 컬러별(v.date) — 공통 모드에서는 한 번에, 이 컬러 모드에서는 그 컬러만. */
function workDateRow() {
  const vars = E.draft.variations || [];
  const v = vars[E.vIdx] || {};
  if (E.workMode === "var") {
    return `<div class="field-row"><label>작업일</label>
        <input type="date" data-k="variations.${E.vIdx}.date" value="${esc(dateInputValue(v.date))}"></div>`;
  }
  const vals = vars.map((x) => dateInputValue(x.date)).filter(Boolean);
  const uniq = Array.from(new Set(vals));
  const same = uniq.length <= 1;
  const shown = same ? (uniq[0] || "") : "";
  return `<div class="field-row"><label>작업일</label>
      <input type="date" id="work-date-all" value="${esc(shown)}" placeholder="${same ? "" : "컬러마다 다름"}"></div>
    <div class="field-note" id="work-date-note">${same
      ? (shown ? `컬러 ${vars.length}개 모두 적용` : "아직 없음 — 넣으면 모든 컬러에 들어갑니다")
      : `컬러마다 다름 — 값을 넣으면 컬러 ${vars.length}개가 모두 바뀝니다`}</div>`;
}

function workRows() {
  const d = E.draft;
  const v = (d.variations || [])[E.vIdx] || {};
  const base = d.work || {};
  const over = v.work || {};
  const head = workModeButtons();
  const dateRow = workDateRow();

  if (E.workMode === "var") {
    const rows = WORK_VAR_KEYS.map((k) => {
      const val = over[k] == null ? "" : String(over[k]);
      const inherited = base[k] == null ? "" : String(base[k]);
      const own = val.trim() !== "";
      return `<div class="field-row">
          <label>${WORK_LABELS[k] || k}</label>
          <input data-k="variations.${E.vIdx}.work.${k}" value="${esc(val)}"
                 placeholder="${esc(inherited || "공통값 없음")}">
          ${own ? `<button type="button" class="wm-clear" data-clearwork="${k}" title="이 컬러 값을 지우고 공통값을 씁니다">× 공통으로</button>` : ""}
        </div>`;
    }).join("");
    const fixed = WORK_PATTERN_KEYS.filter((k) => k !== "plate").map((k) => `<div class="field-row is-locked">
        <label>${WORK_LABELS[k] || k}</label><input value="${esc(base[k] || "")}" disabled>
      </div>`).join("");
    return `${head}${dateRow}<p class="wm-hint">비우면 공통값을 씁니다. 아래 항목은 패턴 공통입니다.</p>${rows}${fixed}
      <div class="field-row is-locked"><label>동판</label><input value="${esc((base.plate || []).join(", "))}" disabled></div>`;
  }

  // 공통 모드 — 지금 값 + 컬러가 덮어쓴 개수 안내
  const note = (k) => {
    const n = overrides([{ variations: (d.variations || []) }], k);
    return n ? `<div class="field-note">컬러 ${n}개는 다른 값</div>` : "";
  };
  return `${head}
    ${dateRow}
    ${fieldRow("작업 장소", "work.place")}${note("place")}
    ${fieldRow("작업자", "work.worker")}${note("worker")}
    ${fieldRow("설비", "work.machine")}${note("machine")}
    ${fieldRow("동판", "work.plate", { ph: "26_027, 26_045" })}
    <div class="field-row"><label>엠보</label><input data-k="work.emboss" list="emboss-list" value="${esc((d.work && d.work.emboss) || "")}" placeholder="평엠보 · 사용한 값은 다시 고를 수 있습니다"><datalist id="emboss-list">${Array.from(new Set(App.patterns.flatMap((pp) => [(pp.work || {}).emboss]).filter(Boolean))).map((x) => `<option value="${esc(x)}">`).join("")}</datalist></div>
    ${fieldRow("패드", "work.pad")}
    ${fieldRow("양산 일정", "work.sop", { ph: "2027-01" })}
    ${fieldRow("생산 수량", "work.volume")}${note("volume")}`;
}

/** 패턴 코드에서 읽은 개발 정보 (M-60213-F2 → 메테리얼 · 2026-02-13 · 분류 F) */
function devNote(d) {
  const c = parsePatternCode((d.pattern || {}).code);
  if (!c) return `<div class="field-note">패턴 코드가 G/M-숫자5자리-분류 규칙(예: M-60213-F2)이 아니면 아래 '개발 시점'을 적어 주세요 — 개발 실적 보고서에 씁니다.</div>`;
  return `<div class="field-note dev-note">코드에서 읽음: <b>${KIND_LABEL[c.kind]}</b> · ${c.year}-${String(c.month).padStart(2, "0")}-${String(c.day).padStart(2, "0")} 개발${c.cat ? ` · 분류 ${esc(c.cat)}${c.seq ? c.seq : ""}` : ""}</div>`;
}

export function renderDrawer() {
  const d = E.draft;
  // 배합 표는 열이 많다(도수·배치·잉크·첨가제·잉크 합·LAB·결과·기준·변경 메모) — 화면이 넓으면 서랍을 넓혀 가로 스크롤 없이
  $("#drawer").classList.toggle("wide", E.tab === "mixes");
  renderVars();
  let body = "";
  if (E.tab === "base") {
    body = `<div class="sec-label">패턴</div>
        ${fieldRow('대표 제안차종 <b class="req" title="필수">*</b>', "project", { ph: "HX5 — 차종 코드 1개 (파일 이름 · 라벨에 쓰입니다)" })}
        ${fieldRow("차종명", "projectName", { ph: "대표 제안차종의 이름" })}
        ${fieldRow("추가 제안차종", "pattern.vehicles", { ph: "KQ2, NQ5 — 대표 말고도 제안한 차종 (쉼표로)" })}
        <div class="field-row"><label>고객</label>
          <input data-k="client" list="client-list" value="${esc(d.client || "")}" placeholder="고객사" autocomplete="off">
          <datalist id="client-list">${valueCounts(App.patterns, (pp) => pp.client).map((x) => `<option value="${esc(x.val)}">`).join("")}</datalist>
        </div>
        <div class="field-note" id="client-note" hidden>기존에 없는 고객사입니다 — 그대로 저장하면 새 값이 됩니다.</div>
        ${fieldRow('패턴 코드 <b class="req" title="필수">*</b>', "pattern.code", { ph: "WB7", mono: true })}
        ${fieldRow("패턴명(영문)", "pattern.name", { ph: "Wood — 라벨의 Pattern Name" })}
        ${fieldRow("한글명", "pattern.nameKo", { ph: "우드" })}
        ${fieldRow("태그", "pattern.tags", { ph: "우드, 엠보, 도어" })}
        <div class="sec-label">개발 실적</div>
        ${devNote(d)}
        <div class="field-row"><label>개발 담당자</label>
          <input data-k="pattern.developer" list="dev-list" value="${esc((d.pattern || {}).developer || "")}" placeholder="담당자 이름" autocomplete="off">
          <datalist id="dev-list">${valueCounts(App.patterns, (pp) => (pp.pattern || {}).developer).map((x) => `<option value="${esc(x.val)}">`).join("")}</datalist>
        </div>
        ${parsePatternCode((d.pattern || {}).code) ? "" : fieldRow("개발 시점", "pattern.devDate", { ph: "2025-02 (코드 규칙에 안 맞을 때만)" })}
        <div class="sec-label">라벨</div>
        ${fieldRow("품목", "label.item", { ph: "Design Sample" })}
        ${fieldRow("구분", "label.type", { ph: "Padprint Layer 1" })}
        ${fieldRow("공급사", "label.supplier", { ph: "NIFCO KOREA" })}
        ${fieldRow("비고", "label.remark")}
        <div class="sec-label">작업 ${workModeLabel()}</div>
        ${workRows()}
        ${E.isNew ? "" : `<div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--line)"><button class="mini-btn danger" id="del-pattern">이 시편 삭제</button> <span style="font-size:11px;color:#8d9198">삭제하면 _trash로 이동합니다</span></div>`}`;
  }

  if (E.tab === "var") {
    const v = d.variations[E.vIdx];
    const list = d.variations.map((x, i) => `<div class="var-item${i === E.vIdx ? " on" : ""}" data-vidx="${i}">
        ${x.images && x.images.length ? `<img src="${imgUrl(d.id, x.images[0])}" alt="">` : '<div style="width:64px;height:26px;border-radius:5px;background:#eceae5"></div>'}
        <div class="vi-t"><b>${esc(x.id)}</b><span>${esc(vName(x))} ${x.colorCode ? "· " + esc(x.colorCode) : ""}</span></div>
      </div>`).join("");
    body = `<div class="sec-label">베리에이션 (${d.variations.length})</div>
        <div class="var-list">${list}</div>
        <div style="display:flex;gap:6px;margin-bottom:16px">
          <button class="mini-btn" id="add-var">+ 추가</button>
          <button class="mini-btn" id="dup-var">복제</button>
          <button class="mini-btn danger" id="del-var" ${d.variations.length <= 1 ? "disabled" : ""}>삭제</button>
        </div>
        <div class="sec-label">선택된 베리에이션 (${esc(v.id)})</div>
        ${fieldRow("컬러명", "variations." + E.vIdx + ".colorName", { ph: "다크 브라운" })}
        ${fieldRow("컬러코드", "variations." + E.vIdx + ".colorCode", { ph: "K-1116S", mono: true })}
        <div class="field-row"><label>상태</label>
          <input data-k="variations.${E.vIdx}.status" list="status-list" value="${esc(v.status || "")}" placeholder="고르거나 적기 — 가승인" autocomplete="off">
          <datalist id="status-list">${statusChoices(App.patterns).map((x) => `<option value="${esc(x)}">`).join("")}</datalist></div>
        ${fieldRow("추가 제안차종(이 컬러만)", "variations." + E.vIdx + ".vehicles", { ph: "이 컬러만 따로 제안한 차종 (쉼표로)" })}
        <div class="field-row is-locked"><label>작업일</label><input value="${esc(String(v.date || "").slice(0, 10))}" disabled></div>
        <div class="field-note"><button type="button" class="link-btn" id="goto-work-date">작업일은 「작업」에서 수정 →</button></div>
        ${fieldRow("Rev", "variations." + E.vIdx + ".rev", { ph: "0" })}
        ${fieldRow("메모", "variations." + E.vIdx + ".note", { type: "textarea", ph: "2도 톤 미세조정 단계" })}
        <div class="sec-label">이 샘플의 라벨 <span style="font-weight:400;color:#8d9198;font-size:10px">비우면 공통값을 씁니다 (패턴 코드·이름은 공통)</span></div>
        ${fieldRow("회사", "variations." + E.vIdx + ".label.company", { ph: d.client || "비우면 고객" })}
        ${fieldRow("라벨 제안차종", "variations." + E.vIdx + ".label.project", { ph: d.project || "비우면 대표 제안차종", mono: true })}
        ${fieldRow("품목", "variations." + E.vIdx + ".label.item", { ph: d.label.item || "Design Sample" })}
        ${fieldRow("구분", "variations." + E.vIdx + ".label.type", { ph: d.label.type || "Padprint Layer 1" })}
        ${fieldRow("공급사", "variations." + E.vIdx + ".label.supplier", { ph: d.label.supplier || "NIFCO KOREA" })}
        ${fieldRow("비고", "variations." + E.vIdx + ".label.remark", { ph: d.label.remark || "" })}
        <div class="sec-label">도장</div>
        ${(v.coating || []).map((c, ci) => `<div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:8px">
          <div class="field-row"><label>제조사</label><input data-c="${ci}" data-cf="maker" value="${esc(c.maker || "")}"></div>
          <div class="field-row"><label>도료코드</label><input data-c="${ci}" data-cf="code" value="${esc(c.code || "")}" style="font-family:var(--mono);font-size:12px"></div>
          <div class="field-row"><label>LOT</label><input data-c="${ci}" data-cf="lot" value="${esc(c.lot || "")}"></div>
          <button class="mini-btn danger" data-delcoat="${ci}">이 도장 삭제</button>
        </div>`).join("")}
        <button class="mini-btn" id="add-coat">+ 도장 추가</button>`;
  }

  if (E.tab === "mixes") {
    const v = d.variations[E.vIdx];
    const linkedVar = v.sameAs ? (d.variations || []).find((x) => x.id === v.sameAs) : null;
    // 화면용 순서만 따로 만든다 (데이터를 정렬하면 열기만 해도 '변경 있음'이 된다). data-mi는 원래 인덱스
    const order = mixOrder(v.mixes);
    const usedInk = Array.from(new Set((v.mixes || []).flatMap((m) => Object.keys(m.inks || {}))));
    const inkCols = inkOrder(Array.from(new Set([...usedInk, ...(v._inkCols || [])])));
    const pool = inkPool(inkCols);
    // 잉크 마스터에 업체가 하나라도 있으면 업체별로 묶어 보여 준다(묶음째 접기 · 펴기 — App.prop.inkGroupsClosed).
    // 별색 마스터의 별색은 '별색' 한 묶음
    const groups = groupInks(pool, inkGroup);
    const grouped = groups.some((g) => g.key);
    const showMatting = v._showMatting != null ? v._showMatting
      : (v.mixes || []).some((m) => m.mattingPct != null || m.mattingG != null);
    // 잉크 열이 아직 없으면 '잉크' 자리 한 칸(위 태그를 누르라는 안내)이 들어간다
    const ncols = 14 + Math.max(1, inkCols.length) + (showMatting ? 1 : 0);
    const issues = mixIssues(v.mixes);
    const diffs = mixDiffs(v.mixes);
    const layerNames = Array.from(new Set((v.mixes || []).map((m) => m.layer).filter(Boolean)));
    const nextLayer = Math.max(0, ...layerNames.map(layerNo)) + 1 + "도";
    // 별칭(약칭)으로 적힌 잉크가 있을 때만 [별칭 정리] — 정리할 것이 없으면 단추도 없다
    const aliasInks = usedInk.filter((n) => { const i = inkInfo(n); return i && i.name !== n; });
    const helpOpen = (() => { try { return localStorage.getItem(MIX_HELP_KEY) === "1"; } catch (e) { return false; } })();
    // 숫자 칸 — 아래 작은 글씨(잉크: 잉크 합 대비 % · 첨가제: 다른 단위). 앞 배치와 다른 칸은 파랗게(.chg)
    // extra: 칸 아래에 덧붙일 것(신나 · 경화 칸의 제품 고르기) — 있으면 입력칸이 칸 너비를 채운다
    const numCell = (mi, mf, val, label, base, width, sub, extra) => {
      const tip = chgTip(diffs[mi], mf, base);
      return `<td class="mx${extra ? " mx-wp" : ""}"><input data-mf="${esc(mf)}" inputmode="decimal" value="${esc(val)}"${diffs[mi] && diffs[mi].cells[mf] ? ' class="chg"' : ""} style="width:${extra ? "100%" : width + "px"}" aria-label="${esc(label)}" title="${esc(tip)}" data-tip="${esc(tip)}" data-base="${esc(base)}"><small class="mx-sub" data-sub="${esc(mf)}">${esc(sub || "")}</small>${extra || ""}</td>`;
    };
    // 신나 · 경화제 제품 — 그 종류 제품이 잉크 마스터에 있거나 이 컬러에 적힌 제품이 있을 때만 칸이 생긴다
    const prodOn = productCols(v.mixes);
    const prodSel = (m, mi, k) => {
      const st = productState(m, k, diffs[mi]);
      return `<select data-mf="${k}Product" class="mx-prod${st.empty ? " empty" : ""}${st.chg ? " chg" : ""}${st.warn ? " warn" : ""}${st.auto ? " auto" : ""}" aria-label="${esc(PRODUCT_KIND[k])} 제품" title="${esc(st.tip)}">${productOptions(m, k)}</select>`;
    };
    const addCell = (m, mi, k, label, calc) => numCell(mi, k + "G", mixAddVal(m, k), `${label} (g 또는 %)`, `${label} — g 또는 잉크 대비 %(예: 30%)`, 44, calc.sub[k + "G"], prodOn[k] ? prodSel(m, mi, k) : "");
    const addHead = (k, label) => `<th${prodOn[k] ? ` title="${label} 양(g 또는 잉크 대비 %) · 아래 칸: ${PRODUCT_KIND[k]} 제품(잉크 마스터)"` : ""}>${label}</th>`;
    const head = `<tr><th><span class="sr-only">고르기</span></th><th>도수</th><th title="이 배합이 DB에 들어가는 동판 · 패턴 코드 (도수 머리줄에서 정함)">동판·패턴</th><th>배치</th>${inkCols.length ? inkCols.map((c) => `<th>${inkLabel(c)}${inkDbCode(c) === "" ? `<i class="ink-nodb" title="${esc(isSpotInk(c) ? SPOT_NODB_TIP : NODB_TIP)}">DB✕</i>` : ""}</th>`).join("") : '<th class="ink-none">잉크</th>'}${showMatting ? "<th>소광</th>" : ""}${addHead("thinner", "신나")}${addHead("hardener", "경화")}<th title="잉크만 더한 g (아래 작은 글씨: 첨가제까지 더한 총량)">잉크 합</th><th>실측 LAB</th><th>예상색</th><th>결과</th><th>기준</th><th>변경 메모</th><th></th></tr>`;
    let prevLayer = null;
    const rows = order.map((mi) => {
      const m = v.mixes[mi];
      const lay = m.layer || "";
      let lhead = "";
      if (lay !== prevLayer) {
        prevLayer = lay;
        const n = (v.mixes || []).filter((x) => (x.layer || "") === lay).length;
        // 도수 머리줄 — 그 도수의 동판 · 패턴 코드를 배합 바로 위에서 정한다(DB 키)
        let plateHtml = "";
        if (lay) {
          const plate = layerPlate(v, lay);
          const list = plate ? platePatterns(plate) : [];
          plateHtml = `<span class="lp-row">
              <span class="lp-k">동판</span><input data-lp="${esc(lay)}" value="${esc(plate)}" placeholder="동판 번호" aria-label="${esc(lay)} 동판"${plate ? "" : ` class="warn" title="${esc(NOPLATE_TIP)}"`}>
              <span class="lp-k">패턴</span><input class="lp-pat" data-lpat="${esc(lay)}" value="${esc(((v.layerPatterns || {})[lay]) || "")}" placeholder="${esc(list.length ? list.map((x) => x.label).join(" · ") : (d.pattern.code || ""))}" aria-label="${esc(lay)} 패턴 코드" title="이 도수의 패턴 코드 — 이 도수 배합은 DB에 이 코드로 들어갑니다 (비우면 시편 코드)">
              <span class="lp-db" data-dbplate="${esc(plate)}" data-lplayer="${esc(lay)}"></span></span>`;
        }
        lhead = `<tr class="mix-lhead"><td colspan="${ncols}"><div class="lh"><b>${esc(lay || "도수 없음")}</b>${plateHtml}<span class="lh-n">배치 ${n}개</span>
          <button type="button" class="mini-btn" data-nextbatch="${esc(lay)}" title="이 도수의 마지막 배치를 복사해 다음 번호로 — 잉크·첨가제는 그대로, 결과·실측 LAB·기준은 비웁니다">+ 다음 배치</button>
          <button type="button" class="mini-btn" data-blankbatch="${esc(lay)}" title="이 도수에 빈 배치 한 줄 (이름만 다음 번호)">+ 빈 배치</button></div></td></tr>`;
      }
      const iss = batchIssues(issues[mi]);
      const set = mixSetCell(layerCodeOf(d, v, m.layer), m);
      const calc = rowCalc(m);
      const auto = !!m.change && autoMemo.get(m) === m.change;
      return lhead + `<tr data-mi="${mi}">
        <td class="ck"><input type="checkbox" data-pick="${mi}" aria-label="${esc(lay)} ${esc(m.batch || "")} 고르기" style="accent-color:#141517"></td>
        <td><input data-mf="layer" list="mix-layers" value="${esc(lay)}" style="width:44px" aria-label="도수" title="숫자만 적으면 '도'를 붙입니다 (2 → 2도)"></td>
        <td class="${set.cls}" title="${esc(set.title)}">${set.html}</td>
        <td><input data-mf="batch" class="${iss.length ? "warn" : ""}" value="${esc(m.batch || "")}" placeholder="배치 필요" title="${esc(batchTip(iss, m))}" style="width:72px" aria-label="배치"></td>
        ${inkCols.length ? inkCols.map((c) => numCell(mi, "ink:" + c, mixInkVal(m, c), `${c} g`, spotCellTip(c), 46, calc.sub["ink:" + c])).join("") : '<td class="ink-none">↑ 위 잉크 태그를 누르세요</td>'}
        ${showMatting ? addCell(m, mi, "matting", "소광", calc) : ""}
        ${addCell(m, mi, "thinner", "신나", calc)}
        ${addCell(m, mi, "hardener", "경화", calc)}
        <td class="mix-sum" data-sum="${mi}"><span data-sumv>${esc(calc.sum)}</span><small class="mx-sub" data-total>${esc(calc.total)}</small></td>
        <td class="lab-cell">${(() => {
        const sce = m.labSce, sci = m.labSci;
        if (!sce && !sci) return `<button class="lab-btn empty" data-lab="${mi}" title="LAB 값 입력">+ LAB</button>`;
        const line = (k, lab) => (lab ? `<span class="lab-line"><i class="labsw" style="background:${labToCss(lab)}"></i>${k} ${esc(labText(lab))}</span>` : "");
        return `<button class="lab-btn" data-lab="${mi}" title="클릭해서 수정">${line("SCE", sce)}${line("SCI", sci)}</button>`;
      })()}</td>
        <td><button class="mini-btn" type="button" data-recipe-preview="${mi}">예상색</button></td>
        <td><select data-mf="result" style="width:74px" aria-label="결과">${Object.keys(RESULT_LABEL).map((k) => `<option value="${k}"${k === (m.result || "") ? " selected" : ""}>${RESULT_LABEL[k]}</option>`).join("")}</select></td>
        <td class="ck"><input type="checkbox" data-mf="isReference" aria-label="기준 배합" ${m.isReference ? "checked" : ""}></td>
        <td><input data-mf="change" class="mix-change${auto ? " auto" : ""}" value="${esc(m.change || "")}" placeholder="${esc(memoHint(m, diffs[mi]))}" aria-label="변경 메모" title="${esc(auto ? AUTO_MEMO_TIP : MEMO_TIP)}"></td>
        <td class="act"><button class="mini-btn danger" data-delmix="${mi}" title="배합 삭제" aria-label="배합 삭제">✕</button></td></tr>` +
      (E.labOpen === mi ? `<tr class="lab-edit"><td colspan="${ncols}">
          <div class="lab-grid">
            ${["sce", "sci"].map((k) => {
            const lab = m["lab" + k[0].toUpperCase() + k.slice(1)] || {};
            return `<div class="lab-block">
                <span class="lab-k">${k.toUpperCase()}</span>
                <i class="labsw big" data-labsw="${mi}-${k}" style="background:${labToCss(lab) || "#eee"}"></i>
                <label>L<input data-labf="${mi}:${k}.L" value="${lab.L != null ? esc(lab.L) : ""}" inputmode="decimal" aria-label="${k.toUpperCase()} L" title="0~100"></label>
                <label>a<input data-labf="${mi}:${k}.a" value="${lab.a != null ? esc(lab.a) : ""}" aria-label="${k.toUpperCase()} a" title="−150~150 (음수는 앞에 -)"></label>
                <label>b<input data-labf="${mi}:${k}.b" value="${lab.b != null ? esc(lab.b) : ""}" aria-label="${k.toUpperCase()} b" title="−150~150 (음수는 앞에 -)"></label>
              </div>`;
          }).join("")}
            <button class="mini-btn" data-labclear="${mi}">LAB 지우기</button>
          </div></td></tr>` : "");
    }).join("");
    const issueMsg = issueText(issues, noDbInks(v));
    // 다른 컬러와 — 체크한 배합 이동·복제, 같은 배합으로 지정 (드물게 쓰므로 표 아래)
    const others = d.variations.length > 1 ? `<div class="mix-others">
          <div class="mo-row"><span class="mo-k">체크한 배합을</span>
            <select id="move-to" aria-label="옮기거나 복제할 컬러">${d.variations.filter((_, i) => i !== E.vIdx).map((x) => `<option value="${esc(x.id)}">${esc(vName(x))}</option>`).join("")}</select>
            <span class="mo-k">로</span>
            <button class="mini-btn" id="move-mix">이동</button>
            <button class="mini-btn" id="copy-mix">복제</button></div>
          <div class="mo-row"><span class="mo-k">배합이 같고 도장 컬러만 다르면 복제하지 말고</span>
            <select id="same-target" aria-label="같은 배합을 쓸 컬러">${d.variations.filter((x) => x.id !== v.id).map((x) => `<option value="${esc(x.id)}">${esc(vName(x))}</option>`).join("")}</select>
            <button class="mini-btn" id="link-same">동일 배합으로 지정</button></div>
        </div>` : "";
    body = `<div class="mix-top">
          <div class="mix-title">배합 <b>${esc(d.pattern.code || "")}</b> / ${esc(vName(v))}</div>
          <div class="rdp-bar">
            <button class="mini-btn" id="rdpdiff">DB와 비교</button>
            <button class="mini-btn" id="rdpsync">DB에서 가져오기</button>
            <button class="mini-btn" id="rdppush">DB로 보내기</button>
            <span class="hint" id="rdpstat">${App.rdpStatus ? (App.rdpStatus.exists ? "DB 연결됨 · " + (App.rdpStatus.total || 0) + "행" : "DB 경로 없음") : "확인 중…"}</span>
          </div>
        </div>
        ${E.push ? pushPanel(E.push) : ""}
        ${E.inkSort ? `<div class="ink-tags sorting${grouped ? " grouped" : ""}" role="group" aria-label="잉크 순서 바꾸기">
          <span class="it-head">잉크 순서</span>
          ${grouped ? groups.map((g) => sortGroupHtml(g, groups, inkCols)).join("") : pool.map((t) => sortTagHtml(t, inkCols, false)).join("")}
          <span class="it-hint" id="ink-sort-hint">${grouped ? "끌어서 놓거나 ←→ 키로 옮겨요(같은 업체 안에서) · ‹ › 업체 순서" : "끌어서 놓거나 ←→ 키로 옮겨요"} · 표의 잉크 열도 이 순서를 따라요</span>
          <button type="button" class="mini-btn" id="ink-sort-reset"${(App.prop.inkOrder || []).length ? "" : " disabled"} title="${grouped ? "업체별로 묶은 채 " : ""}rdp.db 7색 칸 순서 → 나머지 이름순">기본 순서로</button>
          <button type="button" class="mini-btn it-done" id="ink-sort-done">완료</button>
        </div>` : `<div class="ink-tags${grouped ? " grouped" : ""}">
          <span class="it-head">잉크</span>
          <button class="itag${showMatting ? " on" : ""}" data-matttog="1" title="소광(매트) 열 켜기/끄기">소광</button>
          <span class="it-sep"></span>
          ${grouped ? groups.map((g, gi) => inkGroupHtml(g, gi, inkCols)).join("") : pool.map((t) => addTagHtml(t, inkCols)).join("")}
          <input id="ink-new" placeholder="+ 정식명 또는 별칭" maxlength="80" autocomplete="off" list="shared-ink-names" aria-label="잉크 이름으로 열 추가 (Enter)">
          <datalist id="shared-ink-names">${((App.inkCatalog && App.inkCatalog.inks) || []).filter((i) => !ADDITIVE_KINDS.includes(i.kind)).flatMap((i) => [...new Set([i.name, i.short_name, ...i.aliases])].map((n) => `<option value="${esc(n)}" label="${esc(i.name)}"></option>`)).join("")}${((App.inkCatalog && App.inkCatalog.spots) || []).map((s) => `<option value="${esc(s.name)}" label="별색"></option>`).join("")}</datalist>
          ${aliasInks.length ? `<button type="button" class="mini-btn" id="normalize-ink-names" title="별칭 ${esc(aliasInks.join(", "))} 을 정식명으로 바꾸고 같은 잉크의 중량을 합칩니다">별칭 정리·중량 합산</button>` : ""}
          ${App.inkCatalogError ? `<span class="it-err">${esc(App.inkCatalogError)}</span><button type="button" class="mini-btn" data-reload-inks>다시 불러오기</button>` : ""}
          <span class="it-tools"><button type="button" class="mini-btn" id="ink-master" title="잉크마다 업체 · 종류(투명 잉크 · 신나 · 경화제) · 색(SCI LAB) — 업체를 정하면 잉크 태그가 업체별로 묶여요">잉크 마스터</button>
          <button type="button" class="mini-btn" id="spot-master" title="여러 잉크를 미리 섞어 만든 별색 — 이름 · 재료 비율 · 색을 등록하면 잉크 태그 '별색' 묶음에 나와요">별색 마스터</button>
          <button type="button" class="mini-btn" id="ink-sort" title="잉크 태그를 끌어서 원하는 순서로 — 표의 잉크 열 · 상세 배합표도 그 순서를 따릅니다">순서 바꾸기</button></span>
        </div>`}
        <div class="mix-issues" id="mix-issues" role="status"${issueMsg ? "" : " hidden"}>${esc(issueMsg)}</div>
        <div class="tbl-wrap" style="margin:8px -6px"><table class="mix-edit">${head}${rows}</table></div>
        <datalist id="mix-layers">${[...layerNames, nextLayer].map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <div class="mix-actions">
          <button class="mini-btn" id="add-layer" title="다음 도수(${esc(nextLayer)})를 만들고 첫 배치 한 줄을 넣습니다">${(v.mixes || []).length ? `+ 도수 추가 (${esc(nextLayer)})` : "+ 첫 배합 (1도)"}</button>
        </div>
        ${others}
        <details class="mix-help" id="mix-help"${helpOpen ? " open" : ""}><summary>배합 입력 도움말</summary>
          <ul>
            <li>잉크는 <b>g</b>, 소광·신나·경화는 <b>g</b> 또는 잉크 대비 <b>%</b>(예: 30%)로 적습니다. 1,5 처럼 쉼표 소수도 됩니다.</li>
            <li>칸 아래 작은 숫자 — 잉크: 잉크 합 대비 비율 · 첨가제: 다른 단위로 바꾼 값(30% → g, g → %) · 잉크 합 아래: 첨가제까지 더한 총량.</li>
            <li><b>파란 칸</b>은 같은 도수 바로 위 배치와 다른 값입니다(노란 칸은 고칠 곳). 이번에 숫자를 고친 배치는 <b>변경 메모</b>에 바뀐 점이 저절로 적힙니다 — 고쳐 쓰면 그대로 두고, 지우면 다시 적지 않습니다.</li>
            <li><b>Enter</b>·<b>↓</b> 아래 줄 같은 칸 · <b>Shift+Enter</b>·<b>↑</b> 위 줄. 결과는 합격/조정/NG/예정 중 선택.</li>
            <li>잉크 태그를 누르면 열이 생기고 바로 그 칸에 적을 수 있습니다. 한 번 쓴 잉크는 다음 시편에서도 태그로 나옵니다.
              약칭·별칭은 <a href="/lab/#/library" target="_blank" rel="noopener">컬러연구소 공통 잉크 목록</a>에서 관리합니다. <button type="button" class="mini-btn" data-reload-inks>잉크 목록 새로고침</button></li>
            <li>잉크 태그 줄 끝의 <b>순서 바꾸기</b>로 태그를 끌어서(←→ 키도 됩니다) 원하는 순서로 놓을 수 있습니다. 표의 잉크 열 · 상세 배합표 · 비교 화면도 그 순서를 따르고, 정한 순서는 저장됩니다. <b>기본 순서로</b>는 rdp.db 7색 칸 순서 → 이름순.</li>
            <li><b>잉크 마스터</b>에서 잉크마다 <b>업체</b> · 종류 · 색(SCI 은폐 도막 LAB)을 정합니다. 업체가 있으면 태그가 <b>업체별로 묶이고</b>, 업체 이름을 누르면 그 묶음을 통째로 접고 펼 수 있습니다(접힌 묶음의 '사용 n'은 이 컬러에 쓰는 잉크 수).
              투명 잉크 · 신나 · 경화제는 색값이 없는 투명으로 다룹니다 — 신나 · 경화제의 양은 표의 신나 · 경화 칸에 적습니다. 색상칩: 체크무늬 = 투명, 빈 동그라미 = 아직 색(LAB)이 없는 잉크.</li>
            <li><b>별색 마스터</b>에서 여러 잉크를 미리 섞어 만든 <b>별색</b>을 이름과 재료 비율로 등록합니다(예: ABC(8:2) = CL 80 : ABC 20).
              별색은 잉크 태그의 <b>별색</b> 묶음에 나오고, 표에는 잉크처럼 한 칸으로 g을 적습니다. 배합 예상색은 이 비율대로 재료 잉크로 나눠 계산합니다.
              회사 DB에는 별색 칸이 없어 별색이 든 배합은 DB로 보내기가 멈춥니다. 색상칩이 <b>동그라미</b>면 별색입니다(잰 색이 없으면 재료 비율로 나눈 원).</li>
            <li>신나 · 경화 칸 아래에서 <b>제품</b>을 고릅니다 — 잉크 마스터에 종류 신나 · 경화제로 등록한 것이 업체별로 나오고, 이 줄 잉크의 업체가 맨 위입니다.
              신나 · 경화 양을 적을 때 이 줄 잉크가 한 업체 것이고 그 업체 제품이 하나뿐이면 저절로 고르고(회색 칸 — 다르면 바꾸세요), 잉크와 다른 업체 제품이면 노랗게 알려 줍니다.
              [+ 다음 배치]는 제품도 이어받습니다. 제품은 아카이브에만 저장되고 회사 DB에는 가지 않습니다(DB에 제품 칸이 없어요). 새 제품은 <b>잉크 마스터</b> [+ 항목 추가]로 등록합니다.</li>
            <li>색상칩은 SCI 은폐 도막 측정색이며 배합 예상색과 다릅니다. <b>DB✕</b> 잉크는 회사 DB 칸과 연결되지 않아, 그 잉크가 든 배합이 있으면 DB로 보내기가 통째로 멈춥니다.</li>
            <li>배합은 도수 머리줄의 <b>동판 · 패턴 코드</b>에 속해서 DB에도 그 패턴 코드로 들어갑니다.</li>
          </ul>
        </details>`;
    if (linkedVar) {
      body = `<div class="sameas-bar"><b>${esc(vName(linkedVar))}</b> 컬러와 <b>같은 배합</b>으로 지정되어 있습니다.
            <span class="muted">DB에는 ${esc(vName(linkedVar))} 한 벌만 들어갑니다.</span>
            <button class="mini-btn" id="unlink-same">직접 입력하기</button></div>`
        + ((linkedVar.mixes || []).length ? mixTable(linkedVar.mixes) : '<p style="color:#8d9198;font-size:12px">참조한 컬러에 배합이 없습니다.</p>');
    }
  }

  if (E.tab === "images") {
    const v = d.variations[E.vIdx];
    const cells = (v.images || []).map((name, i) => `<div class="img-cell${i === 0 ? " primary" : ""}">
        <img src="${imgUrl(d.id, name)}" alt="">
        <div class="ic-bar"><span>${i === 0 ? "대표" : "#" + (i + 1)}</span>
          <div style="display:flex;gap:4px">
            <button class="mini-btn" data-reimg="${i}">교체</button>
            <button class="mini-btn danger" data-delimg="${i}">삭제</button>
          </div></div></div>`).join("");
    body = `<div class="sec-label">이미지 — ${esc(vName(v))}</div>
        <p style="font-size:11.5px;color:#8d9198;margin:0 0 12px">모든 이미지는 170:70으로 잘라서 저장됩니다. 첫 번째가 대표 이미지입니다.</p>
        <div class="img-grid">${cells}</div>
        <div class="drop" id="addimg" style="margin-top:12px">+ 이미지 추가 (클릭해서 파일 선택)</div>
        <input type="file" id="fileinput" accept="image/*" style="display:none">`;
  }

  if (E.tab === "json") {
    body = `<div class="sec-label">JSON 직접 편집</div>
        <p style="font-size:11.5px;color:#8d9198;margin:0 0 10px">폼에 없는 필드를 고칠 때만 사용하세요. 저장 시 검증합니다.</p>
        <textarea class="json-area" id="jsonarea" spellcheck="false">${esc(JSON.stringify(E.draft, null, 2))}</textarea>`;
  }

  $("#drawer-body").innerHTML = body;
  $$("#drawer-body [data-workmode]").forEach((b) => (b.onclick = () => {
    E.workMode = b.dataset.workmode;
    renderDrawer();
  }));
  // 공통 모드 작업일자 — 같은 값이면 그대로 보여 주고, 고치면 모든 컬러에 적용
  {
    const all = $("#work-date-all");
    if (all) all.onchange = async () => {
      const val = dateInputValue(all.value);
      const vars = E.draft.variations || [];
      if (!val) return;   // 비우면 아무것도 바꾸지 않는다
      if (!normDate(val)) {   // 입력기에 '99999'를 치면 '0999-09-09' — 모든 컬러에 퍼지기 전에 막는다
        toast(`작업일을 확인해 주세요 — ${val} (${YEAR_MIN}~${YEAR_MAX}년 날짜만 넣을 수 있어요)`, 4000);
        all.value = ""; return;
      }
      const uniq = Array.from(new Set(vars.map((x) => dateInputValue(x.date)).filter(Boolean)));
      if (uniq.length > 1 && !(await confirmDialog({ title: `컬러 ${vars.length}개의 작업일을 모두 바꿀까요?`, body: `${val} 로 바뀝니다.`, ok: "바꾸기" }))) {
        all.value = ""; return;
      }
      vars.forEach((x) => { x.date = val; });
      const note = $("#work-date-note");
      if (note) note.textContent = `컬러 ${vars.length}개 모두 적용`;
      toast(`작업일을 컬러 ${vars.length}개에 적용했습니다`);
    };
  }
  // 베리에이션 탭의 안내 링크 → 작업 섹션 '이 컬러만' 모드로 이동 + 초점
  {
    const go = $("#goto-work-date");
    if (go) go.onclick = () => {
      E.tab = "base"; E.workMode = "var";
      syncTabs(); renderDrawer();
      const el = $(`#drawer-body [data-k="variations.${E.vIdx}.date"]`);
      if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "center" }); }
    };
  }
  $$("#drawer-body [data-clearwork]").forEach((b) => (b.onclick = () => {
    const v = (E.draft.variations || [])[E.vIdx];
    if (!v || !v.work) return;
    delete v.work[b.dataset.clearwork];
    if (!Object.keys(v.work).length) delete v.work;
    renderDrawer();
  }));
  // 고객사: 기존 값이면 자동완성 후보, 없으면 안내(저장은 막지 않는다)
  {
    const clientInput = $('#drawer-body [data-k="client"]');
    if (clientInput) {
      const known = valueCounts(App.patterns, (pp) => pp.client).map((x) => x.val);
      const note = $("#client-note");
      const upd = () => { if (note) note.hidden = !isNewValue(clientInput.value, known); };
      clientInput.addEventListener("input", upd);
      clientInput.addEventListener("change", () => {
        const fixed = canonical(clientInput.value, known);   // hyundai → HYUNDAI
        // 초안은 oninput 으로만 바뀐다 — 입력칸 값만 고치면 화면은 맞는데 저장은 예전 표기로 됐다
        if (fixed !== clientInput.value) { clientInput.value = fixed; E.draft.client = fixed; }
        upd();
      });
      upd();
    }
  }
  // 태그 입력칸에 자동완성(기존 태그 + 지금 초안 태그). 입력칸은 fieldRow 가 data-k 로 만든다.
  if (E.tab === "base") bindTagInput($('#drawer-body [data-k="pattern.tags"]'), App.patterns.concat([E.draft]));
  if (E.tab === "mixes") {
    const variation = d.variations[E.vIdx];
    const source = variation.sameAs ? d.variations.find((x) => x.id === variation.sameAs) : variation;
    bindRecipePreviews($("#drawer-body"), source?.mixes || []);
    $$("[data-reload-inks]").forEach((b) => (b.onclick = async () => {
      try { await loadInkCatalog(); renderDrawer(); toast("공통 잉크 목록을 새로 불러왔습니다"); }
      catch (e) { renderDrawer(); toast(App.inkCatalogError); }      // 잉크 줄에 오류와 [다시 불러오기]가 보인다
    }));
    const help = $("#mix-help");
    if (help) help.addEventListener("toggle", () => {
      try { localStorage.setItem(MIX_HELP_KEY, help.open ? "1" : "0"); } catch (e) { /* 기억 못 해도 이번에는 펼쳐진다 */ }
    });
    const normalize = $("#normalize-ink-names");
    if (normalize) normalize.onclick = async () => {
      try {
        await loadInkCatalog();
        const changes = (variation.mixes || []).map((m) => {
          const inks = {};
          Object.entries(m.inks || {}).forEach(([n, g]) => {
            if (!Number.isFinite(Number(g)) || Number(g) < 0) throw new Error(`${n}: 중량을 확인하세요`);
            const key = inkInfo(n)?.name || n;
            inks[key] = (inks[key] || 0) + Number(g);
          });
          return inks;
        });
        if (!(await confirmDialog({ title: "별칭을 정식명으로 정리할까요?", body: "같은 잉크의 중량을 합산합니다. 시편 저장 전에는 원본이 바뀌지 않습니다.", ok: "정리" }))) return;
        variation.mixes.forEach((m, i) => { m.inks = changes[i]; });
        variation._inkCols = [...new Set((variation._inkCols || []).map((n) => inkInfo(n)?.name || n))];
        renderDrawer(); toast("별칭 정리 완료 — 저장을 눌러 반영하세요");
      } catch (e) { toast(e.message); }
    };
  }
  $("#drawer-msg").textContent = E.msg;
  $("#drawer-msg").className = "msg" + (E.msg && E.msg.indexOf("저장") === 0 ? "" : E.msg ? " err" : "");

  // bindings
  $$("[data-k]").forEach((el) => (el.oninput = () => {
    const path = el.dataset.k.split(".");
    let obj = E.draft;
    // 중간 객체가 없으면 만든다 (예: label이 없는 베리에이션의 variations.N.label.item)
    for (let i = 0; i < path.length - 1; i++) {
      if (obj[path[i]] == null || typeof obj[path[i]] !== "object") obj[path[i]] = {};
      obj = obj[path[i]];
    }
    const last = path[path.length - 1];
    let val = el.value;
    if (last === "tags" || last === "plate" || last === "vehicles") val = splitList(val);
    // 컬러 라벨은 비우면 키를 지워서 공통 라벨을 쓰게 한다
    if (path[0] === "variations" && path[2] === "label" && val.trim() === "") {
      delete obj[last];
      const vv = E.draft.variations[Number(path[1])];
      if (vv && vv.label && !Object.keys(vv.label).length) delete vv.label;
      return;
    }
    obj[last] = val;
    if (/^variations\.\d+\.colorCode$/.test(el.dataset.k) && String(val).trim()) {
      const vi = Number(String(el.dataset.k).split(".")[1]);
      const vv = (E.draft.variations || [])[vi];
      if (vv && !String(vv.colorName || "").trim()) {
        const nm = colorNameFor(val);
        if (nm) {
          vv.colorName = nm;
          const ni = document.querySelector(`[data-k="variations.${vi}.colorName"]`);
          if (ni) ni.value = nm;
        }
      }
    }
  }));

  if (E.tab === "var") {
    $$("[data-vidx]").forEach((el) => (el.onclick = () => { E.vIdx = Number(el.dataset.vidx); renderDrawer(); }));
    $("#add-var").onclick = () => {
      const src = d.variations[E.vIdx] || {};
      const nv = {
        id: nextVarId(d), colorName: "", colorCode: "", coating: [], status: "",
        date: todayLocal(), images: [], note: "",
        mixes: (src.mixes || []).map((m) => copyMixTo(m, [], todayLocal())),
        layerPlates: clone(src.layerPlates || {}),
        layerPatterns: clone(src.layerPatterns || {}),
      };
      if (src.label) nv.label = clone(src.label);
      d.variations.push(nv);
      E.vIdx = d.variations.length - 1; renderDrawer();
      toast("앞 컬러의 라벨·배합을 복사했습니다 — 값과 배치번호를 입력하세요");
    };
    $("#dup-var").onclick = () => {
      const src = clone(d.variations[E.vIdx]);
      src.id = nextVarId(d);
      src.images = [];
      src.colorName = (src.colorName || "기본") + " 복사";
      src.mixes = (src.mixes || []).map((m) => copyMixTo(m, [], todayLocal()));
      // 새 샘플이다 — 원래 컬러의 평가(별점·깃발)·승인 상태·Rev 는 따라오지 않는다(상세의 시편 복제와 같은 규칙)
      src.date = todayLocal(); src.status = "";
      delete src.rating; delete src.flag; delete src.rev;
      d.variations.push(src); E.vIdx = d.variations.length - 1; renderDrawer();
      toast("컬러를 복제했어요 — 컬러명·컬러코드를 고쳐 주세요 (사진·상태·별점은 비움)");
    };
    $("#del-var").onclick = async () => {
      if (d.variations.length <= 1) return;
      if (!(await confirmDialog({
        title: `${vName(d.variations[E.vIdx])} 컬러를 삭제할까요?`,
        body: "배합·라벨도 함께 사라집니다. 이미지는 유지됩니다.",
        ok: "삭제", danger: true,
      }))) return;
      d.variations.splice(E.vIdx, 1); E.vIdx = 0; renderDrawer();
    };
    $$("[data-c]").forEach((el) => (el.oninput = () => {
      d.variations[E.vIdx].coating[Number(el.dataset.c)][el.dataset.cf] = el.value;
    }));
    $$("[data-delcoat]").forEach((el) => (el.onclick = () => {
      d.variations[E.vIdx].coating.splice(Number(el.dataset.delcoat), 1); renderDrawer();
    }));
    $("#add-coat").onclick = () => {
      const v = d.variations[E.vIdx];
      v.coating = v.coating || []; v.coating.push({ maker: "", code: "", lot: "" }); renderDrawer();
    };
  }

  if (E.tab === "mixes") {
    const v = d.variations[E.vIdx];
    const rowEl = (mi) => document.querySelector(`table.mix-edit tr[data-mi="${mi}"]`);
    const setTip = (el, tip) => { el.dataset.tip = tip; if (!el.classList.contains("bad")) el.title = tip; };
    // 배합비 다시 계산 — 칸 아래 작은 글씨 · 잉크 합 · 총량 (다시 그리지 않는다: 입력 중인 칸 유지)
    const refreshCalc = (mi) => {
      const tr = rowEl(mi), m = v.mixes[mi];
      if (!tr || !m) return;
      const c = rowCalc(m);
      tr.querySelectorAll("[data-sub]").forEach((el) => { el.textContent = c.sub[el.dataset.sub] || ""; });
      const sv = tr.querySelector("[data-sumv]"), tv = tr.querySelector("[data-total]");
      if (sv) sv.textContent = c.sum;
      if (tv) tv.textContent = c.total;
    };
    // 앞 배치와 다른 칸(파랑) · 그 칸의 설명 · 변경 메모 안내
    let diffs = mixDiffs(v.mixes);
    const refreshDiff = (mi) => {
      const tr = rowEl(mi), m = v.mixes[mi];
      if (!tr || !m) return;
      const df = diffs[mi];
      tr.querySelectorAll('input[data-mf^="ink:"], input[data-mf$="G"]').forEach((inp) => {
        inp.classList.toggle("chg", !!(df && df.cells[inp.dataset.mf]));
        setTip(inp, chgTip(df, inp.dataset.mf, inp.dataset.base || ""));
      });
      // 제품 칸 — 앞 배치와 다름 · 잉크와 다른 업체 · 저절로 고름. 고르는 중이 아니면 선택지도 새로(이 줄 잉크의 업체가 맨 위)
      tr.querySelectorAll('select[data-mf$="Product"]').forEach((sel) => {
        const k = sel.dataset.mf.slice(0, -"Product".length);
        const st = productState(m, k, df);
        ["chg", "warn", "auto", "empty"].forEach((c) => sel.classList.toggle(c, st[c]));
        sel.title = st.tip;
        if (document.activeElement !== sel) sel.innerHTML = productOptions(m, k);
      });
      const memo = tr.querySelector('[data-mf="change"]');
      if (memo) memo.placeholder = memoHint(m, df);
    };
    // 이번에 숫자를 고친 배치의 변경 메모 — 비어 있거나 저절로 적은 그대로면 바뀐 점을 따라 적는다
    // (사람이 적은 메모 · 예전 메모(note)가 있는 줄 · 저절로 적은 것을 지운 줄은 건드리지 않는다)
    const syncMemo = (mi) => {
      const m = v.mixes[mi];
      if (!m || !touched.has(m) || declined.has(m) || m.note) return;
      const cur = String(m.change || "");
      if (cur && cur !== autoMemo.get(m)) return;
      const text = (diffs[mi] && diffs[mi].text) || "";
      if (text === cur) return;
      m.change = text;
      if (text) autoMemo.set(m, text); else autoMemo.delete(m);
      const tr = rowEl(mi);
      const inp = tr && tr.querySelector('[data-mf="change"]');
      if (inp) { inp.value = text; inp.classList.toggle("auto", !!text); inp.title = text ? AUTO_MEMO_TIP : MEMO_TIP; }
    };
    const memoEdited = (el, m) => {
      if (autoMemo.has(m)) { autoMemo.delete(m); if (!el.value.trim()) declined.add(m); }
      el.classList.remove("auto");
      el.title = MEMO_TIP;
    };
    // 숫자를 고친 뒤 — 그 줄과, 그 줄을 앞 배치로 둔 줄(같은 도수 바로 아래 배치)을 다시 본다
    const afterAmount = (mi) => {
      touched.add(v.mixes[mi]);
      diffs = mixDiffs(v.mixes);
      refreshCalc(mi);
      diffs.forEach((df, r) => { if (r === mi || (df && df.prevMi === mi)) { refreshDiff(r); syncMemo(r); } });
      markIssues();
    };
    $$("[data-lpat]").forEach((el) => {
      const h = () => {
        v.layerPatterns = v.layerPatterns || {};
        const val = el.value.trim();
        // 자동으로 잡힌 이름(placeholder)과 같으면 따로 저장하지 않는다 → 동판이 바뀌면 계속 따라감
        if (val && val !== el.placeholder) v.layerPatterns[el.dataset.lpat] = val;
        else delete v.layerPatterns[el.dataset.lpat];
      };
      el.oninput = h; el.onchange = h;
      // 비어 있으면 회색 안내 문구(자동 패턴명)를 실제 값으로 채워서 바로 고칠 수 있게
      el.onfocus = () => { if (!el.value.trim() && el.placeholder) { el.value = el.placeholder; el.select(); } };
      el.onblur = () => { if (el.value.trim() === el.placeholder) el.value = ""; h(); refreshMixSets(el.dataset.lpat); };
      el.addEventListener("input", () => refreshMixSets(el.dataset.lpat));
    });
    // 동판을 바꿔도 드로어 전체를 다시 그리지 않는다
    // (다시 그리면 바로 옆 패턴 칸을 클릭한 것이 사라져 입력이 막힌 것처럼 보였다) → 그 도수 줄만 갱신
    $$("[data-lp]").forEach((el) => (el.onchange = () => {
      const plate = el.value.trim();
      setLayerPlate(v, el.dataset.lp, plate);
      const row = el.closest(".lp-row");
      const pat = row && row.querySelector("[data-lpat]");
      if (pat) {
        const auto = (plate ? platePatterns(plate).map((x) => x.label) : []).join(" · ") || d.pattern.code || "";
        if (document.activeElement === pat && pat.value === pat.placeholder) pat.value = auto;
        pat.placeholder = auto;
      }
      const db = row && row.querySelector("[data-dbplate]");
      if (db) { db.dataset.dbplate = plate; loadDbPlate(db); }
      el.classList.toggle("warn", !plate);
      el.title = plate ? "" : NOPLATE_TIP;
      refreshMixSets(el.dataset.lp);
      markIssues();      // 동판을 적으면 '동판 없음' 경고와 표 위 요약도 바로 사라진다
    }));
    // 배합 행의 '동판·패턴' 칸만 갱신 (입력 중인 칸을 지우지 않게)
    function refreshMixSets(layer) {
      $$("table.mix-edit tr[data-mi]").forEach((tr) => {
        const m = v.mixes[Number(tr.dataset.mi)];
        if (!m || (layer && m.layer !== layer)) return;
        const td = tr.querySelector(".mix-set");
        if (!td) return;
        const set = mixSetCell(layerCodeOf(d, v, m.layer), m);
        td.className = set.cls; td.innerHTML = set.html; td.title = set.title;
      });
    }
    // 배치 칸의 경고(이름 없음 · 중복 · 대소문자만 다름)와 표 위 요약(동판 없음 포함) — 다시 그리지 않고 칸만 고친다(입력 중 초점 유지)
    const markIssues = () => {
      const iss = mixIssues(v.mixes);
      $$("table.mix-edit tr[data-mi]").forEach((tr) => {
        const mi = Number(tr.dataset.mi);
        const b = tr.querySelector('[data-mf="batch"]');
        if (!b || !v.mixes[mi]) return;
        const bi = batchIssues(iss[mi]);
        b.classList.toggle("warn", bi.length > 0);
        b.title = batchTip(bi, v.mixes[mi]);
      });
      const box = $("#mix-issues");
      if (box) {
        const t = issueText(iss, noDbInks(v));
        box.textContent = t; box.hidden = !t;
      }
    };
    // 숫자 칸이 틀렸으면 칸만 빨갛게 — 저장된 값은 그대로 둔다(예전에는 '1,5' 같은 값을 조용히 지웠다)
    const markBad = (el, why) => {
      if (el.dataset.tip == null) el.dataset.tip = el.title || "";
      el.classList.toggle("bad", !!why);
      el.title = why || el.dataset.tip;
      if (why) el.setAttribute("aria-invalid", "true"); else el.removeAttribute("aria-invalid");
    };
    const isAdd = (f) => /^(matting|thinner|hardener)G$/.test(f);
    const isProd = (f) => /^(thinner|hardener)Product$/.test(f);
    // 쓰는 중인 숫자(끝이 쉼표·점, 부호만) — 칸을 떠날 때 판단한다
    const typing = (t) => /^[+-]?$|[.,]$/.test(String(t).trim()) && String(t).trim() !== "";
    // 다시 그려도 입력하던 칸에 초점을 돌려준다(도수를 바꾸면 줄이 다른 묶음으로 옮겨 가 표를 다시 그린다)
    const rerenderKeepFocus = () => afterPointer(() => {
      if (E.tab !== "mixes" || !$("#drawer").classList.contains("on")) return;
      const ae = document.activeElement;
      const tr = ae && ae.closest ? ae.closest("table.mix-edit tr[data-mi]") : null;
      const sel = tr && ae.dataset.mf ? `table.mix-edit tr[data-mi="${tr.dataset.mi}"] [data-mf="${CSS.escape(ae.dataset.mf)}"]`
        : ae && ae.id && $("#drawer-body").contains(ae) ? "#" + CSS.escape(ae.id) : "";
      let range = null;
      try { if (sel && typeof ae.selectionStart === "number") range = [ae.selectionStart, ae.selectionEnd]; } catch (e) { /* 선택 없는 칸 */ }
      renderDrawer();
      const el = sel && document.querySelector(sel);
      if (!el) return;
      el.focus({ preventScroll: true });
      try { if (range) el.setSelectionRange(range[0], range[1]); } catch (e) { /* 선택 없는 칸 */ }
    });
    // 새 줄을 넣은 뒤 그 줄의 첫 잉크 칸으로 — 바로 숫자를 칠 수 있게.
    // 잉크 열이 아직 없으면 잉크 이름 칸(태그 옆)으로 — 이름을 적고 Enter 하면 열이 생기고 그 칸으로 간다
    const focusRow = (mi) => {
      const tr = rowEl(mi);
      if (!tr) return;
      tr.classList.add("flash");                    // 어느 줄이 새로 생겼는지 잠깐 보인다
      const cell = tr.querySelector('[data-mf^="ink:"]');
      const el = cell || $("#ink-new") || tr.querySelector('[data-mf="batch"]');
      if (!el) return;
      tr.scrollIntoView({ block: "nearest" });
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.focus({ preventScroll: true });
      if (el.select) el.select();
    };
    // 잉크 열을 더한 뒤 그 열의 칸으로 — 마지막으로 적던 줄(없으면 가장 최근에 넣은 배치)
    const focusInkCell = (name) => {
      const f = E.mixFocus;
      const mi = f && f.vid === v.id && v.mixes[f.mi] ? f.mi : (v.mixes || []).length - 1;
      const el = mi >= 0 ? document.querySelector(`table.mix-edit tr[data-mi="${mi}"] [data-mf="${CSS.escape("ink:" + name)}"]`) : null;
      if (!el) return false;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.focus({ preventScroll: true });
      el.select();
      return true;
    };
    const refocus = (sel) => { const el = document.querySelector(sel); if (el) el.focus({ preventScroll: true }); };
    // 엑셀처럼: Enter·↓ = 아래 줄 같은 칸, Shift+Enter·↑ = 위 줄. 한글 조합 중에는 건드리지 않는다.
    //   도수 칸은 목록(datalist)을 ↑↓·Enter 로 고르므로 제외
    const moveInTable = (e, el) => {
      if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || el.list) return;
      const dir = e.key === "ArrowDown" || (e.key === "Enter" && !e.shiftKey) ? 1 : e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      const trs = $$("table.mix-edit tr[data-mi]");
      const to = trs[trs.indexOf(el.closest("tr")) + dir];
      if (!to) return;
      const key = [to.dataset.mi, el.dataset.mf];
      el.blur();                                    // 이 칸의 change(값 확정)가 먼저 돈다
      const next = document.querySelector(`table.mix-edit tr[data-mi="${key[0]}"] [data-mf="${CSS.escape(key[1])}"]`);
      if (next) { next.focus(); if (next.select) next.select(); }
    };
    $$("[data-mi] input[data-mf], [data-mi] select[data-mf]").forEach((el) => {
      const rowOf = () => v.mixes[Number(el.closest("[data-mi]").dataset.mi)];
      const handler = () => {
        const mi = Number(el.closest("[data-mi]").dataset.mi);
        const f = el.dataset.mf;
        const m = v.mixes[mi];
        if (!m) return;
        if ((f.startsWith("ink:") || isAdd(f)) && typing(el.value)) return;   // 아직 쓰는 중
        if (f.startsWith("ink:")) {
          const r = parseAmount(el.value);
          markBad(el, r.bad);
          if (r.bad) return;
          m.inks = m.inks || {};
          const k = f.slice(4);
          const was = m.inks[k];
          if (r.empty) delete m.inks[k]; else m.inks[k] = r.value;
          if (was !== m.inks[k]) {
            autoProducts(m, fresh.has(m));    // 새로 만든 배치는 잉크 업체가 정해지면 제품을 고르고, 저절로 고른 제품은 따라간다
            afterAmount(mi);
          }
        } else if (f === "isReference") {
          m.isReference = el.checked;
          if (el.checked) v.mixes.forEach((x) => { if (x !== m && x.layer === m.layer) x.isReference = false; });
          // 같은 도수의 다른 '기준' 체크도 바로 끈다(다시 그리기 전까지 두 개가 켜져 보이지 않게)
          $$('table.mix-edit tr[data-mi] input[data-mf="isReference"]').forEach((cb) => {
            const x = v.mixes[Number(cb.closest("[data-mi]").dataset.mi)];
            cb.checked = !!(x && x.isReference);
          });
        } else if (isAdd(f)) {
          // g 또는 잉크 대비 % — 하나만 남긴다(둘 다 있으면 어느 쪽이 맞는지 알 수 없다)
          const r = parseAmount(el.value, true);
          markBad(el, r.bad);
          if (r.bad) return;
          const k = f.slice(0, -1);
          const was = mixAddVal(m, k);
          if (r.empty) { m[k + "G"] = null; delete m[k + "Pct"]; }
          else if (r.pct) { m[k + "Pct"] = r.value; delete m[k + "G"]; }
          else { m[k + "G"] = r.value; delete m[k + "Pct"]; }
          if (mixAddVal(m, k) !== was) {
            if (PRODUCT_KIND[k]) autoProducts(m, !was || fresh.has(m), k);   // 양을 처음 적으면 제품도 저절로(분명할 때만)
            afterAmount(mi);
          }
        } else if (isProd(f)) {
          // 신나 · 경화제 제품 — 사람이 고른 것은 잉크가 바뀌어도 그대로, '제품 —'으로 지우면 다시 채우지 않는다
          const k = f.slice(0, -"Product".length);
          const was = prodOf(m, k);
          if (el.value.trim()) m[f] = el.value.trim(); else delete m[f];
          if (autoProd.get(m)) autoProd.get(m).delete(k);
          manualProd.set(m, new Set([...(manualProd.get(m) || []), k]));
          if (prodOf(m, k) !== was) afterAmount(mi); else refreshDiff(mi);
        } else {
          m[f] = el.value;
          if (f === "batch") {
            markIssues();
            // 바로 아래 배치의 '앞 배치 B1: …' 설명도 새 이름으로
            diffs = mixDiffs(v.mixes);
            diffs.forEach((df, r) => { if (df && df.prevMi === mi) refreshDiff(r); });
          }
          if (f === "change") memoEdited(el, m);
        }
      };
      el.oninput = handler;
      el.onchange = () => {
        handler();
        const f = el.dataset.mf;
        const m = rowOf();
        if (!m) return;
        if (f.startsWith("ink:") || isAdd(f)) {
          const r = parseAmount(el.value, isAdd(f));
          if (r.bad) {
            // 틀린 값으로 칸을 떠나면 저장된 값으로 되돌리고 알린다(빨간 칸이 남아 저장된 값과 화면이 어긋나지 않게)
            toast(`${el.getAttribute("aria-label") || "값"}: ${r.bad} — 원래 값으로 되돌렸어요`, 2600);
          }
          markBad(el, "");
          // 화면 = 저장값 (1,5 → 1.5 · 12g → 12 · 30 % → 30%)
          el.value = f.startsWith("ink:") ? mixInkVal(m, f.slice(4)) : mixAddVal(m, f.slice(0, -1));
        }
        if (f === "batch") { m.batch = el.value.trim(); el.value = m.batch; markIssues(); }
        if (f === "change") m.change = el.value.trim();
        if (f === "layer") {
          m.layer = normLayer(el.value);       // 2 → 2도 (같은 도수가 '2'와 '2도'로 갈라지지 않게)
          // 도수를 옮기면 그 도수의 동판을 따라간다 (동판·패턴 세트) — 그 도수에 아직 동판이 없으면
          // 「+ 도수 추가」와 같은 규칙으로 작업 정보의 동판 목록 순서(2도 → 두 번째 동판)를 쓴다. 그것도 없으면 그대로 둔다
          const lp = (v.layerPlates || {})[m.layer]
            || ((v.mixes || []).find((x) => x !== m && x.layer === m.layer && x.plate) || {}).plate
            || (layerNo(m.layer) ? ((d.work && d.work.plate) || [])[layerNo(m.layer) - 1] : "");
          if (lp && lp !== m.plate) { m.plate = lp; toast(`${m.layer}로 옮기면서 동판도 바꿨어요 → ${lp}`); }
          rerenderKeepFocus();
        }
      };
      if (el.tagName === "INPUT" && el.type !== "checkbox") el.onkeydown = (e) => moveInTable(e, el);
    });
    async function loadDbPlate(el) {
      const plate = el.dataset.dbplate;
      el.textContent = ""; el.className = "lp-db";
      if (!plate) return;
      try {
        const info = await plateInfo(plate);
        if (el.dataset.dbplate !== plate) return;   // 기다리는 사이 동판이 또 바뀜
        if (!info) return;                          // DB 에 없는 동판(새 동판 · 동판 표가 없는 DB)
        const map = new Map();
        (info.usedBy || []).forEach((u) => {
          if (!map.has(u.code)) map.set(u.code, new Set());
          if (u.layer) map.get(u.code).add(u.layer);
        });
        if (!map.size) { el.textContent = "DB 기록 없음"; el.className = "lp-db empty"; return; }
        el.innerHTML = "DB " + Array.from(map.entries()).map(([code, layers]) =>
          `<b class="${code === d.pattern.code ? "cur" : ""}">${esc(code)}</b><i>${esc([...layers].join("·"))}</i>`).join(" · ");
        const patInput = el.closest(".lp-row")?.querySelector("[data-lpat]");
        if (patInput && !patInput.value.trim() && document.activeElement !== patInput) patInput.placeholder = Array.from(map.keys()).join(" · ");
      } catch (e) {
        el.textContent = "";
      }
    }
    $$("[data-dbplate]").forEach((el) => loadDbPlate(el));
    const mattBtn = document.querySelector("[data-matttog]");
    if (mattBtn) mattBtn.onclick = () => {
      const cur = v._showMatting != null ? v._showMatting
        : (v.mixes || []).some((m) => m.mattingPct != null || m.mattingG != null);
      v._showMatting = !cur;
      renderDrawer();
      refocus("[data-matttog]");
    };
    $$("[data-lab]").forEach((el) => (el.onclick = () => {
      const mi = Number(el.dataset.lab);
      E.labOpen = E.labOpen === mi ? null : mi;
      renderDrawer();
    }));
    $$("[data-labf]").forEach((el) => {
      const [miStr, rest] = el.dataset.labf.split(":");
      const mi = Number(miStr), [mode, comp] = rest.split(".");
      const key = mode === "sce" ? "labSce" : "labSci";
      const h = () => {
        const m = v.mixes[mi];
        if (!m || typing(el.value)) return;
        const r = parseLab(el.value, comp);
        markBad(el, r.bad);
        if (r.bad) return;
        if (r.empty) { if (m[key]) delete m[key][comp]; }
        else (m[key] = m[key] || {})[comp] = r.value;
        if (m[key] && Object.keys(m[key]).length === 0) delete m[key];
        const sw = document.querySelector(`[data-labsw="${mi}-${mode}"]`);
        if (sw) sw.style.background = labToCss(m[key]) || "#eee";
      };
      el.oninput = h;
      el.onchange = () => {
        h();
        const m = v.mixes[mi];
        if (!m) return;
        const r = parseLab(el.value, comp);
        if (r.bad) toast(`${mode.toUpperCase()} ${comp}: ${r.bad} — 원래 값으로 되돌렸어요`, 2600);
        markBad(el, "");
        el.value = m[key] && m[key][comp] != null ? String(m[key][comp]) : "";
      };
    });
    $$("[data-labclear]").forEach((el) => (el.onclick = () => {
      const m = v.mixes[Number(el.dataset.labclear)];
      delete m.labSce; delete m.labSci;
      renderDrawer();
    }));
    $$("[data-inkadd]").forEach((el) => (el.onclick = async () => {
      const t = el.dataset.inkadd;
      const hasVals = (v.mixes || []).some((m) => m.inks && m.inks[t] != null);
      const isOn = (v._inkCols || []).includes(t) || hasVals;
      if (isOn) {
        if (hasVals && !(await confirmDialog({ title: `${t} 값을 지울까요?`, body: "이 컬러의 배합에서 뺍니다.", ok: "지우기", danger: true }))) return;
        (v.mixes || []).forEach((m) => { if (m.inks) delete m.inks[t]; });
        v._inkCols = (v._inkCols || []).filter((x) => x !== t);
      } else {
        v._inkCols = v._inkCols || [];
        v._inkCols.push(t);
        addInkTag(t);
      }
      renderDrawer();
      // 열을 더했으면 그 칸으로 바로(값을 칠 수 있게), 뺐으면 누른 태그에 초점을 둔다
      if (isOn || !focusInkCell(t)) refocus(`[data-inkadd="${CSS.escape(t)}"]`);
    }));
    const inkNew = $("#ink-new");
    if (inkNew) inkNew.onkeydown = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (isAdditiveInk(inkNew.value)) {
        const k = inkInfo(inkNew.value).kind;
        toast(`${inkNew.value.trim()} 은(는) ${k}예요 — 양은 표의 ${k === "신나" ? "신나" : "경화"} 칸에 적어요 (색 없음 · 투명)`, 2600);
        return;
      }
      const t = addInkTag(inkNew.value);
      if (!t) return;
      v._inkCols = v._inkCols || [];
      if (!v._inkCols.includes(t)) v._inkCols.push(t);
      renderDrawer();
      if (!focusInkCell(t)) refocus("#ink-new");
    };
    // 잉크 태그 순서 바꾸기 — [순서 바꾸기] → 끌어서(마우스 · 터치) 또는 ←→ 키로 옮기고 [완료] · Esc.
    //   놓을 때마다 저장(App.prop.inkOrder — 이 브라우저와 서버 화면 상태)하고 표의 잉크 열도 그 순서로 다시 그린다.
    //   기본 순서와 같아지면 따로 저장하지 않는다(그래야 나중에 생긴 잉크도 기본 자리에 들어간다).
    // 잉크 마스터 — 업체 · 종류 · 색. 저장하면 공통 잉크 목록을 새로 읽은 뒤 다시 그린다(묶음이 바로 보인다)
    $$("#ink-master, [data-ink-master]").forEach((b) => (b.onclick = () => openInkMaster({
      onlyMissing: b.dataset.inkMaster === "missing",
      onSaved: () => { renderDrawer(); refocus("#ink-master"); },
    })));
    // 별색 마스터 — 여러 잉크를 미리 섞어 만든 별색(이름 · 재료 비율 · 색). 저장하면 공통 잉크 목록을 새로 읽고 다시 그린다
    const spotBtn = $("#spot-master");
    if (spotBtn) spotBtn.onclick = () => openSpotMaster({ onSaved: () => { renderDrawer(); refocus("#spot-master"); } });
    // 업체 묶음 접기 · 펴기 — 이 브라우저와 서버 화면 상태(App.prop.inkGroupsClosed)에 남는다
    $$("[data-igtog]").forEach((b) => (b.onclick = () => {
      const key = b.dataset.igtog;
      const shut = new Set(App.prop.inkGroupsClosed || []);
      if (shut.has(key)) shut.delete(key); else shut.add(key);
      App.prop.inkGroupsClosed = [...shut];
      saveLS();
      renderDrawer();
      refocus(`[data-igtog="${CSS.escape(key)}"]`);
    }));
    const sortOpen = $("#ink-sort");
    if (sortOpen) sortOpen.onclick = () => { E.inkSort = true; renderDrawer(); refocus(".ink-tags.sorting [data-inksort]"); };
    const sortBar = $(".ink-tags.sorting");
    if (sortBar) {
      const names = () => $$("[data-inksort]", sortBar).map((el) => el.dataset.inksort);
      const tagSel = (name) => `.ink-tags.sorting [data-inksort="${CSS.escape(name)}"]`;
      // focus: 다시 그린 뒤 초점을 둘 곳(선택자, 또는 선택자를 돌려주는 함수)
      const commit = (order, focus) => {
        App.prop.inkOrder = isDefaultInkOrder(order, { canon: inkCanon, group: inkGroup }) ? [] : order;
        E.inkOrderTouched = true;
        saveLS();
        renderDrawer();
        refocus(typeof focus === "function" ? focus() : focus);
      };
      const closeSort = () => { E.inkSort = false; renderDrawer(); refocus("#ink-sort"); };
      $("#ink-sort-done").onclick = closeSort;
      // Esc 는 편집기를 닫지 않고 순서 바꾸기만 끝낸다(main.js 는 defaultPrevented 면 건너뛴다)
      sortBar.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        closeSort();
      });
      $("#ink-sort-reset").onclick = async () => {
        if (!(await confirmDialog({ title: "잉크 순서를 기본으로 돌릴까요?", body: "rdp.db 7색 칸 순서 → 나머지 이름순으로 돌아갑니다(업체별 묶음은 그대로).", ok: "기본 순서로" }))) return;
        App.prop.inkOrder = [];   // 지우지 않고 비운다 — 다른 PC 의 화면 상태에도 '기본'이 덮어써지게
        E.inkOrderTouched = true;
        saveLS();
        renderDrawer();
        refocus("#ink-sort-done");
        toast("잉크 순서를 기본으로 돌렸어요", 1800);
      };
      $$("[data-inksort]", sortBar).forEach((el) => {
        // 끌기 — 문서 전체에서 포인터를 따라간다(태그를 옮기면 포인터 캡처가 풀리기 때문)
        el.onpointerdown = (e) => {
          if (e.button !== 0) return;
          const start = { id: e.pointerId, x: e.clientX, y: e.clientY, from: names().join("\n") };
          let moved = false;
          const move = (ev) => {
            if (ev.pointerId !== start.id) return;
            // 창 밖에서 단추를 놓아 pointerup 을 못 받았으면 — 거기서 놓은 것으로 (안 그러면 태그가 계속 따라다닌다)
            if (ev.pointerType === "mouse" && ev.buttons === 0) { end(ev); return; }
            if (!moved) {
              if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
              moved = true;
              el.classList.add("dragging");
              sortBar.classList.add("dragging");
            }
            ev.preventDefault();
            const over = document.elementFromPoint(ev.clientX, ev.clientY);
            const t = over && over.closest("[data-inksort]");
            if (!t || t === el || t.parentNode !== el.parentNode) return;
            const r = t.getBoundingClientRect();
            const after = ev.clientX > r.left + r.width / 2;
            if (after ? t.nextElementSibling !== el : t.previousElementSibling !== el) t.parentNode.insertBefore(el, after ? t.nextSibling : t);
          };
          const end = (ev) => {
            if (ev.pointerId !== start.id) return;
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", end);
            document.removeEventListener("pointercancel", end);
            el.classList.remove("dragging");
            sortBar.classList.remove("dragging");
            if (!moved || !el.isConnected) return;
            const order = names();
            if (order.join("\n") !== start.from) commit(order, tagSel(el.dataset.inksort));
            else refocus(tagSel(el.dataset.inksort));
          };
          document.addEventListener("pointermove", move);
          document.addEventListener("pointerup", end);
          document.addEventListener("pointercancel", end);
        };
        // 키보드 — ←↑ 앞으로 한 칸 · →↓ 뒤로 한 칸 · Home/End 맨 앞/맨 끝 (업체로 묶였으면 그 업체 안에서)
        el.onkeydown = (e) => {
          if (e.altKey || e.ctrlKey || e.metaKey) return;   // Alt+← (뒤로 가기) 같은 브라우저 단축키는 그대로
          const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
          if (!step && e.key !== "Home" && e.key !== "End") return;
          e.preventDefault();
          const sib = $$("[data-inksort]", el.parentNode).map((x) => x.dataset.inksort);
          const name = el.dataset.inksort, i = sib.indexOf(name);
          const to = e.key === "Home" ? 0 : e.key === "End" ? sib.length - 1 : i + step;
          if (to < 0 || to >= sib.length || to === i) return;
          commit(moveInkInGroup(names(), name, to, inkGroup), tagSel(name));
        };
      });
      // 업체 묶음 순서 — ‹ 앞으로 · › 뒤로 (업체 미지정은 늘 맨 끝)
      $$("[data-igmove]", sortBar).forEach((b) => (b.onclick = () => {
        const key = b.dataset.igmove, dir = Number(b.dataset.dir);
        const keys = $$("[data-group]", sortBar).map((g) => g.dataset.group).filter(Boolean);
        const sel = (d) => `.ink-tags.sorting [data-igmove="${CSS.escape(key)}"][data-dir="${d}"]`;
        commit(moveGroup(names(), key, keys.indexOf(key) + dir, inkGroup),
          () => ($(`${sel(dir)}:not([disabled])`) ? sel(dir) : sel(-dir)));
      }));
    }
    $$("[data-delmix]").forEach((el) => (el.onclick = async () => {
      const di = Number(el.dataset.delmix);
      const m = v.mixes[di];
      if (!m) return;
      const filled = Object.keys(m.inks || {}).length || m.labSce || m.labSci || m.result || String(m.change || "").trim();
      if (filled && !(await confirmDialog({ title: `${m.layer || ""} ${m.batch || "이름 없는"} 배치를 지울까요?`, body: "잉크·첨가제·결과·실측 LAB·변경 메모가 함께 지워집니다.", ok: "지우기", danger: true }))) return;
      v.mixes.splice(di, 1);
      // 열려 있던 LAB 입력 칸이 다른 줄 밑으로 옮겨 가지 않게
      if (E.labOpen === di) E.labOpen = null; else if (E.labOpen != null && E.labOpen > di) E.labOpen--;
      renderDrawer();
    }));
    const pp = $("#pp-cancel");
    if (pp) pp.onclick = () => { E.push = null; renderDrawer(); };
    const renameDb = async (mode) => {
      if (isDirty()) { toast("먼저 저장한 뒤 진행하세요"); return; }
      const rf = (E.push && E.push.renamedFrom) || {};
      const q = mode === "rename"
        ? `회사 DB(rdp.db)의 ${rf.project}-${rf.code} 행 ${rf.rows}개를 ${d.project}-${d.pattern.code}로 바꿉니다.\n(실행 전에 DB를 백업합니다) 진행할까요?`
        : `DB의 ${rf.project}-${rf.code} 행은 그대로 두고, 이 시편은 ${d.project}-${d.pattern.code}로 따로 보냅니다.\n(다음 보내기부터 같은 배합이 새 코드로 추가됩니다) 진행할까요?`;
      if (!(await confirmDialog({ title: mode === "rename" ? "DB 코드를 바꿀까요?" : "옛 코드로 따로 보낼까요?", body: q, ok: "진행", danger: mode === "rename" }))) return;
      try {
        const r = await apiPost(`/api/rdp/rename-db/${encodeURIComponent(d.id)}`, { mode }, E.baseRev);
        const p0 = byId(d.id);
        if (p0) { delete p0.renamedFrom; markSaved(p0, r); }
        delete d.renamedFrom; markSaved(d, r);
        E.baseRev = revOf(d); E.origJson = JSON.stringify(d);
        E.push = await apiGet(`/api/rdp/push-preview/${encodeURIComponent(d.id)}`);
        renderDrawer();
        toast(mode === "rename" ? `DB 코드 변경 ${r.renamed || 0}행` + (r.backup ? ` (백업 ${r.backup})` : "") : "옛 코드 표시를 지웠습니다");
      } catch (e) { toast("실패: " + e.message); }
    };
    const prn = $("#pp-renamedb");
    if (prn) prn.onclick = () => renameDb("rename");
    const pig = $("#pp-ignore");
    if (pig) pig.onclick = () => renameDb("ignore");
    const pok = $("#pp-ok");
    if (pok) pok.onclick = async () => {
      if (isDirty()) { toast("먼저 저장한 뒤 보내세요"); return; }
      pok.disabled = true; pok.textContent = "반영 중…";
      try {
        // 미리보기에서 본 계획 그대로일 때만 서버가 쓴다 (그사이 시편·잉크 연결·DB가 바뀌면 409 → 새 미리보기)
        const r = await apiPost(`/api/rdp/push/${encodeURIComponent(d.id)}`, { planHash: (E.push && E.push.planHash) || "" });
        E.push = null;
        renderDrawer();
        const nf = (r.failed || []).length;
        toast(`DB 반영 완료 · ${r.moved ? `이동 ${r.moved} · ` : ""}수정 ${r.updated || 0} · 신규 ${r.inserted || 0}`
          + (nf ? ` · 실패 ${nf}건 (${(r.failed || []).map((f) => `${f.layer} ${f.batch}: ${f.reason}`).join(", ")})` : "")
          + (r.backup ? ` (백업 ${r.backup})` : ""));
      } catch (e) {
        if (e.status === 409 && e.payload && e.payload.stale) {
          toast(e.message);
          try { E.push = await apiGet(`/api/rdp/push-preview/${encodeURIComponent(d.id)}`); } catch (e2) { E.push = null; }
          if (E.push && staleDraft(E.push)) E.push = null;
          renderDrawer();
          return;
        }
        toast("반영 실패: " + e.message);
        pok.disabled = false; pok.textContent = "DB에 반영";
      }
    };
    const pu = $("#rdppush");
    if (pu) pu.onclick = async () => {
      if (isDirty()) { toast("먼저 저장한 뒤 보내세요"); return; }
      try {
        const pv = await apiGet(`/api/rdp/push-preview/${encodeURIComponent(d.id)}`);
        if (staleDraft(pv)) return;
        E.push = pv; renderDrawer();
      } catch (e) { toast("미리보기 실패: " + e.message); }
    };
    const df = $("#rdpdiff");
    if (df) df.onclick = async () => {
      if (isDirty()) { toast("먼저 저장한 뒤 비교하세요"); return; }
      try {
        const r = await apiGet(`/api/rdp/diff/${encodeURIComponent(d.id)}`);
        const c = (r.changed || []).length, a = (r.archiveOnly || []).length, b = (r.dbOnly || []).length;
        const msg = (c + a + b) === 0
          ? "DB와 차이 없음 (" + r.same + "건 동일)"
          : `아카이브만 다름 ${c}건 · DB에만 있음 ${b}건 · DB에 없음 ${a}건`;
        toast(msg);
      } catch (e) { toast("비교 실패: " + e.message); }
    };
    const sy = $("#rdpsync");
    if (sy) sy.onclick = async () => {
      if (isDirty()) { toast("먼저 저장한 뒤 가져오세요"); return; }
      sy.disabled = true; sy.textContent = "가져오는 중…";
      try {
        const r = await fetch(`/api/rdp/sync/${encodeURIComponent(d.id)}`, { method: "POST" }).then((x) => x.json());
        if (!r.ok) throw new Error(r.error || "동기화 실패");
        const fresh = await apiGet("/api/patterns");
        const p2 = normalizeDoc((fresh.patterns || []).find((x) => x.id === d.id));
        if (p2) {
          const idx = App.patterns.findIndex((x) => x.id === d.id);
          if (idx >= 0) App.patterns[idx] = p2; else App.patterns.push(p2);
          E.draft = clone(p2);
          delete E.draft._file; delete E.draft._mtime;
          E.baseRev = revOf(p2);
          E.vIdx = Math.max(0, (p2.variations || []).findIndex((x) => x.id === r.variation));
          E.origJson = JSON.stringify(E.draft);
        }
        renderDrawer();
        toast(`DB에서 ${r.added}건 추가 · ${r.updated}건 갱신`);
      } catch (e) {
        toast("동기화 실패: " + e.message);
        sy.disabled = false; sy.textContent = "DB에서 가져오기";
      }
    };
    // 도수 묶음 머리의 [+ 다음 배치] — 그 도수의 마지막 배치를 복사해 다음 번호로(색을 맞춰 가는 흐름: B1 → B2 → B3)
    $$("[data-nextbatch]").forEach((b) => (b.onclick = () => {
      const layer = b.dataset.nextbatch;
      const src = (v.mixes || []).filter((x) => String(x.layer ?? "").trim() === String(layer ?? "").trim()).pop();
      const c = nextBatch(v.mixes, layer, layerPlate(v, layer), todayLocal());
      fresh.add(c);
      if (src && autoProd.get(src)) autoProd.set(c, new Set(autoProd.get(src)));   // 저절로 고른 제품은 이어받아도 잉크를 따라간다
      autoProducts(c, true);                          // 앞 배치에 제품이 없었으면 잉크 업체로 고를 수 있을 때만
      v.mixes.push(c);
      renderDrawer();
      focusRow(v.mixes.length - 1);
      toast(`${layer || "도수 없음"} ${c.batch} — 앞 배치를 복사했어요. 바꾼 칸은 파랗게 표시되고 변경 메모에 저절로 적혀요`, 2800);
    }));
    $$("[data-blankbatch]").forEach((b) => (b.onclick = () => {
      const layer = b.dataset.blankbatch;
      const names = (v.mixes || []).filter((x) => (x.layer || "") === layer).map((x) => x.batch);
      const c = blankMix(layer, layerPlate(v, layer), names, todayLocal());
      fresh.add(c);
      v.mixes.push(c);
      renderDrawer();
      focusRow(v.mixes.length - 1);
    }));
    const al = $("#add-layer");
    if (al) al.onclick = () => {
      const next = Math.max(0, ...(v.mixes || []).map((m) => layerNo(m.layer))) + 1;
      const layer = next + "도";
      const plates = (d.work && d.work.plate) || [];
      v.layerPlates = v.layerPlates || {};
      // 동판을 도수 수만큼 적어 두었으면 그 순서대로(2도 → 두 번째 동판), 아니면 첫 동판 — 위 「도수별 동판」에서 바꿀 수 있다
      if (!v.layerPlates[layer]) v.layerPlates[layer] = plates[next - 1] || plates[0] || "";
      const m = blankMix(layer, v.layerPlates[layer], [], todayLocal());
      delete m.mattingG; delete m.thinnerG; delete m.hardenerG;
      Object.assign(m, { mattingPct: 2, thinnerPct: 30, hardenerPct: 20 });   // 흔히 쓰는 첨가 비율 — 칸에 '30%'처럼 보인다
      fresh.add(m);                                   // 잉크를 적어 업체가 정해지면 신나 · 경화제 제품을 저절로
      v.mixes.push(m);
      renderDrawer();
      focusRow(v.mixes.length - 1);
      const inkCell = document.querySelector('table.mix-edit [data-mf^="ink:"]');
      toast(`${layer} 추가 — 동판 ${m.plate || "없음"} · 배치 ${m.batch}. ${inkCell ? "잉크 값을 적어 주세요" : "잉크 태그를 누르거나 이름을 적어 열을 만드세요"} (첨가제는 흔한 비율로 채워 뒀어요)`, 3200);
    };
    const linkBtn = $("#link-same");
    if (linkBtn) linkBtn.onclick = async () => {
      const t = $("#same-target").value;
      if (!t) return;
      if ((v.mixes || []).length && !(await confirmDialog({ title: "동일 배합으로 바꿀까요?", body: `이 샘플에 입력된 배합 ${v.mixes.length}건이 지워집니다(복구 불가).`, ok: "바꾸기", danger: true }))) return;
      v.mixes = [];
      v.sameAs = t;
      renderDrawer();
    };
    const unlinkBtn = $("#unlink-same");
    if (unlinkBtn) unlinkBtn.onclick = () => { delete v.sameAs; renderDrawer(); };
    const mv = $("#move-mix");
    if (mv) mv.onclick = () => {
      const targetId = $("#move-to").value;
      const tv = d.variations.find((x) => x.id === targetId);
      if (!tv) return;
      const picks = $$("[data-pick]").filter((el) => el.checked).map((el) => Number(el.dataset.pick)).sort((a, b) => b - a);
      if (!picks.length) { toast("이동할 배합을 체크하세요"); return; }
      picks.forEach((mi) => { const m = v.mixes.splice(mi, 1)[0]; tv.mixes = tv.mixes || []; tv.mixes.push(m); });
      E.labOpen = null;
      toast(picks.length + "건 이동");
      renderDrawer();
    };
    const cp = $("#copy-mix");
    if (cp) cp.onclick = () => {
      const targetId = $("#move-to").value;
      const tv = d.variations.find((x) => x.id === targetId);
      if (!tv) return;
      const picks = $$("[data-pick]").filter((el) => el.checked).map((el) => Number(el.dataset.pick));
      if (!picks.length) { toast("복제할 배합을 체크하세요"); return; }
      tv.mixes = tv.mixes || [];
      picks.slice().sort((a, b) => a - b).forEach((mi) => tv.mixes.push(copyMixTo(v.mixes[mi], tv.mixes, todayLocal())));
      E.labOpen = null;
      toast(picks.length + "건 복제 → " + vName(tv) + " · 배치번호를 새로 입력하세요");
      renderDrawer();
    };
    // 다시 그린 뒤에도(줄 삭제 · 도수 옮기기 · 열 빼기) 저절로 적은 변경 메모가 새 앞 배치를 따라가게
    (v.mixes || []).forEach((_, mi) => syncMemo(mi));
    // 잉크 열을 더할 때 갈 줄 — 마지막으로 적던 줄
    const tbl = $("table.mix-edit");
    if (tbl) tbl.addEventListener("focusin", (e) => {
      const tr = e.target.closest("tr[data-mi]");
      if (tr) E.mixFocus = { vid: v.id, mi: Number(tr.dataset.mi) };
    });
  }

  if (E.tab === "images") {
    const v = d.variations[E.vIdx];
    $("#addimg").onclick = () => $("#fileinput").click();
    $("#fileinput").onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) startCrop(f, { slot: (v.images || []).length + 1 });
    };
    $$("[data-reimg]").forEach((el) => (el.onclick = () => {
      const i = Number(el.dataset.reimg);
      const input = document.createElement("input");
      input.type = "file"; input.accept = "image/*";
      input.onchange = () => { const f = input.files[0]; if (f) startCrop(f, { slot: i + 1 }); };
      input.click();
    }));
    $$("[data-delimg]").forEach((el) => (el.onclick = async () => {
      const i = Number(el.dataset.delimg);
      if (!(await confirmDialog({
        title: "이 이미지를 뺄까요?",
        body: "저장하면 파일은 _trash로 정리됩니다.",
        ok: "빼기", danger: true,
      }))) return;
      v.images.splice(i, 1);
      renderDrawer();
      toast("이미지 제외 — 저장을 눌러 반영");
    }));
  }

  if (E.tab === "json") {
    $("#jsonarea").oninput = (e) => {
      try {
        const parsed = JSON.parse(e.target.value);
        const why = jsonShapeError(parsed);
        if (why) { E.jsonErr = why; return; }
        E.draft = normalizeDoc(parsed); E.jsonErr = null;
        E.vIdx = Math.min(E.vIdx, E.draft.variations.length - 1);
      } catch (err) { E.jsonErr = err.message; }
    };
  }

  const del = $("#del-pattern");
  if (del) del.onclick = async () => {
    const okDel = await confirmDialog({
      title: "시편을 삭제할까요?",
      body: `${[E.draft.project, (E.draft.pattern || {}).code].filter(Boolean).join(" ") || E.draft.id} · 컬러 ${(E.draft.variations || []).length}개\nJSON·이미지·업로드 원본이 _trash로 이동합니다(되돌릴 수 있음).`,
      ok: "삭제", danger: true,
    });
    if (!okDel) return;
    try {
      await apiDelete(`/api/patterns/${encodeURIComponent(E.draft.id)}`, revOf(byId(E.draft.id)));
      App.patterns = App.patterns.filter((x) => x.id !== E.draft.id);
      // 이미 지웠다 — '저장하지 않은 변경' 확인창을 띄우지 않고 닫는다([취소]를 누르면 지운 시편의 서랍이 남았다)
      closeEditor(true); location.hash = ""; renderCatalog(); renderCart();
      toast("삭제됨");
    } catch (e) { E.msg = "삭제 실패: " + e.message; renderDrawer(); }
  };
}

// JSON 탭: 편집기가 그릴 수 없는 모양은 탭 이동·저장 전에 막는다 (최상위 객체 + 컬러 1개 이상)
const jsonShapeError = (x) => (!x || typeof x !== "object" || Array.isArray(x) ? "최상위는 객체여야 합니다"
  : !Array.isArray(x.variations) || !x.variations.some((v) => v && typeof v === "object" && !Array.isArray(v))
    ? "variations에 컬러가 하나 이상 있어야 합니다" : "");

export async function saveDraft() {
  if (!E.draft) return;
  let d = E.draft;
  try {
    if (E.tab === "json" && $("#jsonarea")) {
      let parsed;
      try { parsed = JSON.parse($("#jsonarea").value); } catch (e) { parsed = e; }
      const why = parsed instanceof Error ? "JSON 문법 오류" : jsonShapeError(parsed);
      if (why) {
        const msg = $("#drawer-msg");
        if (msg) { msg.textContent = why + " — 고친 뒤 다시 저장하세요"; msg.className = "msg err"; }
        return;
      }
      d = E.draft = normalizeDoc(parsed);
      E.vIdx = Math.min(E.vIdx, d.variations.length - 1);
    }
    // 연 때의 대표 제안차종·패턴 코드 — 이번에 고쳤는지 본다
    let orig = {};
    try { orig = JSON.parse(E.origJson || "{}") || {}; } catch (e) { orig = {}; }
    const op = String(orig.project || ""), oc = String((orig.pattern || {}).code || "");
    d.pattern = d.pattern || {};
    // 이번에 고친 칸만 앞뒤 공백을 뗀다(고치지 않은 옛 값을 다듬으면 DB 키가 바뀐 것으로 잡힌다)
    if (E.isNew || String(d.project || "") !== op) d.project = String(d.project || "").trim();
    if (E.isNew || String(d.pattern.code || "") !== oc) d.pattern.code = String(d.pattern.code || "").trim();
    if (!d.pattern.code) { E.msg = "패턴 코드를 입력하세요"; E.tab = "base"; syncTabs(); renderDrawer(); return; }
    // 개발 시점(코드 규칙에 안 맞는 패턴만 칸이 보인다) — 2025.2 · 202502 도 2025-02 로. 못 읽는 값은 저장 전에 알린다
    if (!parsePatternCode(d.pattern.code) && String(d.pattern.devDate || "").trim()) {
      const dm = normMonth(d.pattern.devDate);
      if (!dm) { E.msg = "개발 시점은 2025-02 형식으로 적어 주세요"; E.tab = "base"; syncTabs(); renderDrawer(); return; }
      d.pattern.devDate = dm;
    }
    // 작업일 — 입력기에 '99999'를 치면 '0999-09-09'가 들어온다. 이번에 고친 컬러만 본다(옛 자료의 다른 적기 방식은 그대로 둔다)
    {
      const before = new Map(((orig && orig.variations) || []).map((x) => [x && x.id, String((x && x.date) || "")]));
      const bad = (d.variations || []).findIndex((x) => {
        const t = String((x && x.date) || "").trim();
        return t && t !== before.get(x.id) && !normDate(t);
      });
      if (bad >= 0) {
        const bv = d.variations[bad];
        E.msg = `작업일을 확인해 주세요 — ${vName(bv) || `${bad + 1}번째 컬러`}: ${bv.date} (${YEAR_MIN}~${YEAR_MAX}년 날짜)`;
        E.tab = "base"; E.workMode = "var"; E.vIdx = bad; syncTabs(); renderDrawer(); return;
      }
    }
    if (E.isNew) {
      if (!d.project) { E.msg = "대표 제안차종을 입력하세요"; E.tab = "base"; syncTabs(); renderDrawer(); return; }
      // 새 시편의 ID 는 저장할 때마다 다시 만든다 — 한 번 실패한 뒤 코드를 고쳐도 옛 ID 로 다시 보내던 문제
      const nid = deriveId(d.project, d.pattern.code);
      if (!nid) { E.msg = "대표 제안차종·패턴 코드에 영문/숫자를 넣어주세요 (ID를 만들 수 없습니다)"; E.tab = "base"; syncTabs(); renderDrawer(); return; }
      // 덮어쓰기는 서버가 막는다(새 시편 저장) — 묻지 않고 바로 알린다
      if (byId(nid)) { d.id = ""; E.msg = `'${nid}' 시편이 이미 있습니다 — 대표 제안차종이나 패턴 코드를 바꿔 주세요`; E.tab = "base"; syncTabs(); renderDrawer(); return; }
      d.id = nid;
    }
    const prevId = d.id;
    let targetId = d.id;
    const derived = deriveId(d.project, d.pattern.code);
    // ID(파일 이름)는 이번에 대표 제안차종·패턴 코드를 고쳤을 때만 따라 바꾼다.
    //   ID 가 원래 달랐던 시편(옛 자료)은 아무것도 안 고쳐도 저장할 때마다 물었고, [취소]면 저장이 막혔다
    const keyChanged = !E.isNew && (String(d.project || "") !== op || String(d.pattern.code || "") !== oc);
    if (keyChanged && d.id && derived && derived !== d.id) {
      if (byId(derived)) {
        E.msg = `'${derived}' 시편이 이미 있어 이 대표 제안차종·패턴 코드로 바꿀 수 없습니다`; E.tab = "base"; syncTabs(); renderDrawer(); return;
      }
      if (!(await confirmDialog({ title: "시편 ID를 바꿀까요?", body: `${d.id}  →  ${derived}\n(이미지·원본 폴더도 함께 옮겨집니다)`, ok: "바꾸기" }))) {
        E.msg = "저장 취소 — 대표 제안차종/패턴 코드를 되돌리세요"; renderDrawer(); return;
      }
      targetId = derived;
    }
    // 저장 전 정리(컬러별 작업값 · 도수 대표 동판 · 배합 순서 · 빈 라벨 덮어쓰기) — JSON 탭으로 고친 것에도
    prepareDoc(d);
    // 실제로 인쇄되는 값(컬러 라벨 우선) 기준으로 도수 숫자가 빠졌는지 본다
    if (layerNoMissing(d) && !(await confirmDialog({ title: "구분 표기를 확인해 주세요", body: "구분이 'Padprint Layer'로 끝나 있습니다 (도수 숫자 없음).\n그대로 저장할까요?", ok: "저장" }))) {
      E.msg = "저장 취소 — 구분에 도수 숫자를 넣으세요"; renderDrawer(); return;
    }
    E.labOpen = null;
    E.msg = "저장 중…"; renderDrawer();
    const payload = {};
    Object.keys(d).forEach((k) => { if (!k.startsWith("_")) payload[k] = d[k]; });
    payload.id = targetId;
    // 이름 변경은 저장과 한 요청으로 보낸다 (서버가 락 안에서 rev 확인 → 이동 → 저장, 실패 시 되돌림)
    const r = await apiPut(`/api/patterns/${encodeURIComponent(targetId)}`, payload, E.baseRev, E.isNew,
      targetId !== prevId ? prevId : "");
    d.id = targetId;
    if (prevId && prevId !== d.id) {
      App.patterns = App.patterns.filter((x) => x.id !== prevId);
      // 제안 바구니·코멘트·나란히 비교·선택·기준색이 옛 ID 를 들고 있으면 새 ID 로
      remapPid(prevId, d.id);
    }
    if (r.renamedFrom) d.renamedFrom = r.renamedFrom; else delete d.renamedFrom;
    const idx = App.patterns.findIndex((x) => x.id === d.id);
    const saved = markSaved(clone(d), r); saved._mtime = Date.now();
    E.baseRev = revOf(saved);
    if (idx >= 0) App.patterns[idx] = saved; else App.patterns.push(saved);
    const vids = new Set((d.variations || []).map((v) => v.id));
    App.cart = App.cart.filter((c) => c.pid !== d.id || vids.has(c.vid));
    if (App.prop.comments) {
      Object.keys(App.prop.comments).forEach((k) => {
        const [pid, vid] = k.split("::");
        if (pid === d.id && vid !== "all" && !vids.has(vid)) delete App.prop.comments[k];
      });
    }
    saveLS();
    E.msg = "저장됨 " + (r.savedAt || "");
    if (E.isNew) {                       // 새 시편이 만들어졌다 → 초안을 비우고 그 시편으로 이동
      // 저장 전에 고른 사진이 있으면 지금 올린다(사진 먼저 등록)
      if ((App.newPhotos || []).length) {
        try {
          const n = await flushNewPhotos(saved);
          if (n) {
            const doc2 = clone(saved);
            delete doc2._file; delete doc2._mtime;
            const r2 = await apiPut(`/api/patterns/${encodeURIComponent(saved.id)}`, doc2, revOf(saved));
            Object.assign(saved, markSaved(doc2, r2));
            const i2 = App.patterns.findIndex((x) => x.id === saved.id);
            if (i2 >= 0) App.patterns[i2] = saved;
            toast(`사진 ${n}장 함께 저장`);
          }
        } catch (e) { toast("사진 업로드 실패: " + e.message + " — 시편은 저장됐습니다"); }
      }
      App.newDraft = null;
      const firstVid = (d.variations && d.variations[0] && d.variations[0].id) || "v01";
      setTimeout(() => { location.hash = `#/p/${encodeURIComponent(d.id)}/${encodeURIComponent(firstVid)}`; }, 0);
    }
    E.isNew = false;
    E.origJson = JSON.stringify(saved);
    toast("저장됨");
    E.draft = clone(saved);
    E.origJson = JSON.stringify(saved);
    if (prevId && prevId !== d.id) {
      if (String(location.hash).includes("/p/")) {
        location.hash = `#/p/${encodeURIComponent(d.id)}/${encodeURIComponent((d.variations[0] || {}).id || "v01")}`;
      }
    }
    rerender();
    renderDrawer();
  } catch (e) {
    if (e.status === 409 && e.payload && e.payload.current) {
      const ok = await confirmDialog({ title: conflictText(e), body: "최신 내용을 불러올까요? 지금 편집 중인 내용은 사라집니다.", ok: "불러오기", danger: true });
      if (ok) {
        const cur = normalizeDoc(e.payload.current);
        const i = App.patterns.findIndex((x) => x.id === cur.id);
        if (i >= 0) App.patterns[i] = cur; else App.patterns.push(cur);
        closeEditor(); rerender(); toast("최신 내용을 불러왔습니다");
      } else {
        E.msg = "저장 취소 — 최신 내용을 확인하세요";
        renderDrawer();
      }
      return;
    }
    E.msg = "저장 실패: " + e.message;
    renderDrawer();
  }
}
