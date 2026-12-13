/* RDP 시편 아카이브 — 시편 상세 · 배합표 · 예상색 */
import { $, $$, App, adoptServerCopy, apiGet, apiPost, apiPut, byId, clearNewPhotos, clone, confirmDialog, conflictText, dash, deriveId, esc, fmtDate, html, imgUrl, inCart, layers, markSaved, paintDots, raw, RESULT_LABEL, revOf, saveLS, toast, toggleCart, todayLocal, vName, varOf } from "./core.js";
import { inlineSave, inlineSettled, startInline } from "./inline.js";
import { focusMissingRequired, saveNewPattern } from "./catalog.js";
import { showPlate } from "./plates.js";
import { renderCart } from "./proposal.js";
import { workOf, workSource } from "./work.js";
import { newDoc, openEditor } from "./editor.js";
import { startCropForDraft } from "./crop.js";
import { parsePhotoName, describeParse } from "./photo-intake.js";
import { openHistory } from "./history.js";
import { batchCompare, deltaText } from "./mix-compare.js";
import { devInfo, vehicleInfo } from "./report-rules.js";
// 잉크 합(편집기와 같은 계산) · 복제할 때 배합 사본(결과·실측은 비움)
import { copyMixTo, fmtPct, inkSum } from "./mix-rules.js";
import { ADDITIVE_KINDS, INK_PRIORITY, sortInks } from "./ink-rules.js";
import { SPOT_GROUP, spotKey, spotRecipeText, spotShares } from "./spot-rules.js";
import { loadMixCheck, loadWorklogs } from "./worklog-link.js";
import { loadProposalHistory } from "./feedback.js";
import { whoLines } from "./people-rules.js";
import { fieldToken } from "./search.js";
import { noPhotoHTML } from "./icons.js";
import { compareList, inCompare, toggleCompareItem } from "./compare-page.js";
import { openWorklogPicker } from "./from-worklog.js";
import { bindRate, rateHTML } from "./rating.js";

/* ---------------- detail ---------------- */
export const labOf = (p, v) => Object.assign({}, (p && p.label) || {}, (v && v.label) || {});

export function platePatterns(plate) {
  const out = new Map();
  App.patterns.forEach((pp) => (pp.variations || []).forEach((vv) => {
    const lp = vv.layerPlates || {};
    Object.keys(lp).forEach((l) => {
      if (lp[l] === plate) {
        const key = pp.id;
        if (!out.has(key)) out.set(key, { id: pp.id, label: pp.pattern.code, name: pp.pattern.name || pp.pattern.nameKo || "", project: pp.project, layers: new Set() });
        out.get(key).layers.add(l);
      }
    });
  }));
  return Array.from(out.values());
}

const sampleOwn = (v, key) => !!(v && v.label && v.label[key] != null && String(v.label[key]).trim() !== "");
function sampleVal(p, v, key) {
  if (sampleOwn(v, key)) return v.label[key];
  if (key === "company") return p.client || "";
  if (key === "project") return p.project || "";
  return ((p.label || {})[key]) || "";
}

export function layerPlate(v, layer) {
  const lp = v.layerPlates || {};
  if (lp[layer]) return lp[layer];
  const hit = (v.mixes || []).find((m) => m.layer === layer && m.plate);
  return hit ? hit.plate : "";
}

// 배합이 DB에 들어가는 패턴 코드: 그 도수의 패턴(layerPatterns)이 있으면 그것, 없으면 시편 코드 (server.layer_code와 같음)
export function layerCodeOf(p, v, layer) {
  const lp = String(((v && v.layerPatterns) || {})[layer] || "").trim();
  return lp || ((p && p.pattern && p.pattern.code) || "");
}

// 도수 대표 동판을 바꾸면 그 동판을 따르던 줄(같은 동판이거나 비어 있던 줄)만 함께 바꾼다.
// 다른 동판에서 찍은 예외 줄은 그대로 두고, 그대로 둔 줄 수를 돌려준다.
// (바뀐 줄은 저장할 때 서버가 옛 동판을 plateFrom에 남겨서, DB 전송 때 새 행 대신 옛 동판 행을 옮긴다)
export function setLayerPlate(v, layer, plate) {
  const old = layerPlate(v, layer);
  v.layerPlates = v.layerPlates || {};
  v.layerPlates[layer] = plate;
  let kept = 0;
  (v.mixes || []).forEach((m) => {
    if (m.layer !== layer) return;
    if (!m.plate || m.plate === old) m.plate = plate; else if (m.plate !== plate) kept++;
  });
  return kept;
}

// 표시용으로만 도수 대표 동판을 기억한다(배합 행의 plate는 추측해서 채우지 않는다) — 규칙은 mix-rules.js
export { syncLayerPlates } from "./mix-rules.js";

export function labToCss(lab) {
  if (!lab || lab.L == null || lab.a == null || lab.b == null) return "";
  const L = Number(lab.L), A = Number(lab.a), B = Number(lab.b);
  if ([L, A, B].some((v) => isNaN(v))) return "";
  const fy = (L + 16) / 116, fx = fy + A / 500, fz = fy - B / 200;
  const f = (t) => { const t3 = t * t * t; return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787; };
  const X = 0.95047 * f(fx), Y = 1.0 * f(fy), Z = 1.08883 * f(fz);
  const lin = [X * 3.2406 + Y * -1.5372 + Z * -0.4986, X * -0.9689 + Y * 1.8758 + Z * 0.0415, X * 0.0557 + Y * -0.2040 + Z * 1.0570];
  const gam = (u) => {
    const v = u <= 0.0031308 ? 12.92 * u : 1.055 * Math.pow(Math.max(u, 0), 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  };
  return `rgb(${gam(lin[0])},${gam(lin[1])},${gam(lin[2])})`;
}

export function labText(lab) {
  if (!lab || lab.L == null) return "";
  const n = (v) => (v == null || v === "" ? "-" : Number(v).toFixed(1));
  return `${n(lab.L)} ${n(lab.a)} ${n(lab.b)}`;
}

export async function loadInkCatalog() {
  try {
    App.inkCatalog = await apiGet("/api/lab/inks");
    App.inkCatalogError = "";
  } catch (e) {
    App.inkCatalog = null;
    App.inkCatalogError = "공통 잉크 목록을 읽지 못했습니다. 컬러연구소에서 라이브러리를 확인하세요.";
    throw e;
  }
}

export function inkInfo(name) {
  const catalog = App.inkCatalog;
  const canonical = catalog && catalog.lookup[String(name).trim().toLowerCase()];
  return canonical ? catalog.inks.find((i) => i.name === canonical) : null;
}

/* 잉크 마스터(컬러연구소 라이브러리) — 업체 · 종류. 신나 · 경화제는 늘 투명이고 잉크 열로 넣지 않는다 */
export const inkVendor = (n) => (inkInfo(n) && inkInfo(n).vendor) || "";
/** 짧은 이름(약칭) — 잉크 · 신나 · 경화제. 마스터에 없으면 받은 이름 그대로 */
export const inkShort = (n) => (inkInfo(n) && inkInfo(n).short_name) || n;
export const isAdditiveInk = (n) => ADDITIVE_KINDS.includes((inkInfo(n) || {}).kind);
/** 색값이 없는 항목인가 — 투명 잉크 · 신나 · 경화제 */
export const isClearInk = (n) => { const i = inkInfo(n); return !!(i && (i.clear || ADDITIVE_KINDS.includes(i.kind))); };

/**
 * 별색(여러 잉크를 미리 섞어 만든 잉크 — 컬러연구소 라이브러리 spots, 배합 탭 [별색 마스터]에서 고친다) 한 줄 · 없으면 null.
 * 이름은 대소문자 · 앞뒤 공백을 무시한다. 등록된 잉크가 먼저다(별색 이름은 잉크 이름 · 별칭과 겹칠 수 없다)
 */
export function spotInfo(name) {
  const spots = (App.inkCatalog && App.inkCatalog.spots) || [];
  const k = spotKey(name);
  return (k && !inkInfo(name) && spots.find((s) => spotKey(s.name) === k)) || null;
}
export const isSpotInk = (n) => !!spotInfo(n);
/** 잉크 태그 묶음 열쇠 — 별색은 '별색' 한 묶음, 나머지는 업체(안 정했으면 "") */
export const inkGroup = (n) => (isSpotInk(n) ? SPOT_GROUP : inkVendor(n));

const CHECKER = "repeating-conic-gradient(#d8d4cc 0 25%,#fff 0 50%) 0 0/6px 6px";   // 투명 — .labsw.clear 와 같은 무늬
/**
 * 별색 색상칩(동그라미) — color(css 색)가 있으면 그 색(섞은 별색을 잰 색), 없으면 재료 몫대로 나눈 원
 * (투명 재료 = 체크무늬 · 색을 모르는 재료 = 회색). components 의 잉크는 약칭 · 별칭이어도 된다. cls: 'big' 등
 */
export function spotDotHtml(color, components, cls = "") {
  const c = cls ? ` ${cls}` : "";
  if (color) return `<i class="labsw spot${c}" style="background:${esc(color)}"></i>`;
  let at = 0;
  const segs = spotShares({ components }).map((x) => {
    const i = inkInfo(x.ink);
    const col = i && i.swatches.sci ? i.swatches.sci.hex : isClearInk(x.ink) ? "transparent" : "#A1A1AA";
    const seg = `${col} ${at.toFixed(2)}% ${(at + x.pct).toFixed(2)}%`;
    at += x.pct;
    return seg;
  });
  return segs.length ? `<i class="labsw spot${c}" style="background:conic-gradient(${esc(segs.join(","))}),${CHECKER}"></i>`
    : `<i class="labsw spot none${c}"></i>`;
}

/**
 * 잉크 이름 + 마스터 색(SCI 은폐 도막). 투명(투명 잉크 · 신나 · 경화제)은 체크무늬 — 색값이 없다.
 * opt.missing: 색을 모르는 잉크(측정 없음 · 미등록)에 빈 동그라미를 그린다 — 잉크 태그 · 잉크 마스터에서만
 */
export function inkLabel(name, opt = {}) {
  const info = inkInfo(name);
  const spot = !info && spotInfo(name);
  if (spot) {
    const sw = spot.swatches && spot.swatches.sci;
    const n1 = (x) => Number(x).toFixed(1);
    const title = [`${spot.name} · 별색(여러 잉크를 섞어 만든 잉크)`,
      `재료 ${spotRecipeText(spot, inkShort)} (${spotShares(spot).map((x) => `${fmtPct(x.pct)}%`).join(" : ")})`,
      sw ? `SCI L ${n1(sw.lab[0])} · a ${n1(sw.lab[1])} · b ${n1(sw.lab[2])} (섞은 별색을 잰 색, 화면은 근사${sw.in_gamut ? "" : " · 화면 색역 밖"})` : "잰 색 없음 — 칩은 재료 비율",
      "예상색은 재료로 나눠 계산 · 회사 DB에 별색 칸 없음"].join(" · ");
    return `<span class="ink-identity spot-identity" title="${esc(title)}">${spotDotHtml(sw ? sw.hex : "", spot.components)}${esc(spot.name)}${name !== spot.name ? `<small> (${esc(name)})</small>` : ""}</span>`;
  }
  const label = info ? info.short_name : name;
  const sw = info && info.swatches.sci;
  const clear = isClearInk(name);
  const additive = !!(info && ADDITIVE_KINDS.includes(info.kind));
  const n1 = (x) => Number(x).toFixed(1);
  const color = sw ? `SCI L ${n1(sw.lab[0])} · a ${n1(sw.lab[1])} · b ${n1(sw.lab[2])} (은폐 도막 측정색, 화면은 근사${sw.in_gamut ? "" : " · 화면 색역 밖"})`
    : clear ? `${additive ? info.kind : "투명 잉크"} — 색값 없음` : "LAB 측정 없음";
  const title = info
    ? [info.name, info.vendor ? `업체 ${info.vendor}` : "업체 미지정", color,
      additive ? `양은 배합의 ${info.kind === "신나" ? "신나" : "경화"} 칸에` : `DB ${info.db_ink || "연결 없음"}`].join(" · ")
    : `${name} · 컬러연구소 미등록 (업체 · 색 없음)`;
  const dot = sw ? `<i class="labsw" style="background:${esc(sw.hex)}"></i>`
    : clear ? '<i class="labsw clear"></i>' : opt.missing ? '<i class="labsw none"></i>' : "";
  return `<span class="ink-identity" title="${esc(title)}">${dot}${esc(label)}${info && name !== info.name && name !== label ? `<small> (${esc(name)})</small>` : ""}</span>`;
}

// 배합표를 바꾸지 않고 한 행의 조건부 예상색을 계산한다.
async function openRecipePreview(mix) {
  const source = clone(mix);
  const previousFocus = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "recipe-preview";
  dialog.innerHTML = '<button class="mini-btn recipe-close" type="button">닫기</button><h3>배합 예상색</h3><div class="recipe-content">공통 잉크 목록을 불러오는 중…</div>';
  document.body.appendChild(dialog);
  dialog.querySelector(".recipe-close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { dialog.remove(); if (previousFocus && previousFocus.isConnected) previousFocus.focus(); });
  dialog.showModal();
  const content = dialog.querySelector(".recipe-content");
  try {
    await loadInkCatalog();
    if (!dialog.isConnected) return;
    const catalog = App.inkCatalog;
    const total = Object.values(source.inks || {}).reduce((sum, n) => sum + Number(n), 0);
    const grams = (key) => source[`${key}G`] != null ? source[`${key}G`] : source[`${key}Pct`] != null ? total * source[`${key}Pct`] / 100 : (key === "matting" ? 0 : "");
    content.innerHTML = `<p class="recipe-help">${esc(source.layer || "")} ${esc(source.batch || "")} · 이 배합 한 도를 선택한 바탕 위에 찍는 예상입니다. 2도 배합도 겹침색이 아니라 단독 전사색입니다. 실측 LAB는 변경하지 않습니다.</p>
        <div class="recipe-ingredients">${Object.entries(source.inks || {}).map(([n, g]) => `<span>${inkLabel(n)} <b>${esc(g)}g</b></span>`).join("")}</div>
        <p class="recipe-help">잉크 옆 색상칩은 SCI 은폐 도막 측정색의 화면 근사입니다. 배합색이 아닙니다.${Object.keys(source.inks || {}).some(isSpotInk) ? " 동그라미 칩은 별색입니다 — 예상색은 별색 마스터의 재료 비율대로 나눠 계산해요." : ""}</p>
        <form class="recipe-form">
          <label>측정 모드<select name="mode"><option value="sci">SCI</option><option value="sce">SCE</option></select></label>
          <label>바탕<select name="substrate" required><option value="">바탕 선택</option>${catalog.substrates.map((x) => `<option value="${esc(x.ref)}">${esc(x.ref)} (${x.modes.map((m) => m.toUpperCase()).join("/")})</option>`).join("")}</select></label>
          <label>동판<select name="plate"><option value="">기본 ×1.00 (가정)</option>${catalog.plates.map((x) => `<option value="${esc(x)}"${source.plate === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label>설계 망점 %<input name="tone" type="number" min="0.01" max="100" step="any" required placeholder="예: 70" value="${esc(source.tone ?? "")}"></label>
          ${[["thinner", "신나"], ["hardener", "경화제"], ["matting", "소광제"]].map(([key, label]) => `<label>${label} g<input name="${key}" type="number" min="0" step="any" required value="${esc(grams(key))}" placeholder="실제 사용량"></label>`).join("")}
          <button class="btn-dark" type="submit">예상색 계산</button>
        </form>
        ${source.plate && !catalog.plates.includes(source.plate) ? `<p class="recipe-help">배합의 동판 ${esc(source.plate)}은 컬러연구소에 없습니다. 기본 계수를 쓰거나 동판을 등록하세요.</p>` : ""}
        <div class="recipe-result" aria-live="polite">바탕·망점·첨가량을 확인한 뒤 계산하세요.</div>
        <a href="/lab/#/library" target="_blank" rel="noopener">컬러연구소에서 잉크·별칭·보정 관리</a>`;
    const form = content.querySelector("form"), output = content.querySelector(".recipe-result");
    let sequence = 0;
    form.addEventListener("input", () => { sequence++; output.textContent = "조건이 바뀌었습니다. 다시 계산하세요."; });
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const ticket = ++sequence;
      const values = new FormData(form);
      const recipe = { inks: source.inks };
      ["thinner", "hardener", "matting"].forEach((key) => { recipe[key] = { g: Number(values.get(key)) }; });
      output.textContent = "계산 중…";
      try {
        const result = await apiPost("/api/lab/recipe-preview", { recipe, mode: values.get("mode"), substrate: values.get("substrate"), plate: values.get("plate"), tone: Number(values.get("tone")) });
        if (!dialog.isConnected || ticket !== sequence) return;
        const swatch = result.average;
        const measured = source[result.mode === "sci" ? "labSci" : "labSce"];
        output.innerHTML = `<div class="recipe-color"><i style="background:${esc(swatch.hex)}"></i><div><b>모델 예상색 · ${esc(result.mode.toUpperCase())}</b><p>L* a* b*: ${swatch.lab.map((n) => Number(n).toFixed(2)).join(" / ")}</p><small>${esc(result.space === "spec" ? "분광 31채널" : "3채널 " + result.space.toUpperCase())} · 상대 두께 ×${Number(result.plate).toFixed(3)} (µm 아님)</small></div></div>
            ${measured ? `<p>별도 저장된 실측 LAB: ${esc(labText(measured))} (실측 조건과 일치하는지 확인)</p>` : ""}
            <p>${result.ingredients.map((i) => `${esc(i.name)} ${Number(i.g).toFixed(2)}g (${Number(i.pct).toFixed(1)}%)`).join(" · ")}</p>
            <ul>${[result.note, ...(result.warnings || [])].filter(Boolean).map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
      } catch (e) {
        if (dialog.isConnected && ticket === sequence) output.textContent = "계산할 수 없습니다: " + e.message;
      }
    };
  } catch (e) {
    if (dialog.isConnected) content.textContent = App.inkCatalogError || e.message;
  }
}

export function bindRecipePreviews(root, mixes) {
  $$("[data-recipe-preview]", root).forEach((button) => {
    button.onclick = () => { const mix = mixes[Number(button.dataset.recipePreview)]; if (mix) openRecipePreview(mix); };
  });
}

/* 잉크 이름은 정식 코드(800MT)로 통일한다. 표시 순서는 rdp.db 7색 칼럼 순서 → 이름순이 기본이고,
   배합 탭 [순서 바꾸기]로 정한 순서(App.prop.inkOrder — 서버 화면 상태에도 저장)가 있으면 그것을 따른다.
   잉크 마스터에 업체가 있으면 같은 업체끼리 붙인다(업체를 안 정한 잉크는 맨 끝). 별색은 '별색' 한 묶음으로.
   잉크 태그 · 배합표 열 · 상세 배합표 · 배치 비교 · 비교 화면이 모두 이 함수를 쓴다(규칙은 ink-rules.js). */
export const inkCanon = (n) => inkInfo(n)?.name || spotInfo(n)?.name || n;   // 옛 약칭(MT)이 섞여 있어도 정식명으로 줄 세운다

export function inkOrder(list) {
  return sortInks(list, { canon: inkCanon, custom: App.prop.inkOrder, group: inkGroup });
}

// rdp.db 7색은 쓴 적이 없어도 늘 태그로 보인다
const DEFAULT_INKS = INK_PRIORITY;

/** 잉크 태그 후보 — 신나 · 경화제(마스터 종류)는 빼고(양은 신나 · 경화 칸에), keep 에 든 것(이 컬러의 열)은 남긴다.
 *  별색 마스터의 별색도 들어간다(잉크처럼 한 칸으로 적는다) */
export function inkPool(keep = []) {
  const set = new Set(DEFAULT_INKS.concat(App.prop.inkTags || []));
  App.patterns.forEach((p) => (p.variations || []).forEach((v) => (v.mixes || []).forEach((m) => {
    Object.keys(m.inks || {}).forEach((k) => set.add(k));
  })));
  ((App.inkCatalog && App.inkCatalog.inks) || []).forEach((i) => set.add(i.name));
  ((App.inkCatalog && App.inkCatalog.spots) || []).forEach((s) => set.add(s.name));   // 별색 마스터에 등록한 별색
  const stay = new Set((keep || []).map(inkCanon));
  return inkOrder(Array.from(new Set(Array.from(set).map(inkCanon))).filter((n) => stay.has(n) || !isAdditiveInk(n)));
}

export function addInkTag(tag) {
  const raw = String(tag || "").trim();
  const t = inkInfo(raw)?.name || spotInfo(raw)?.name || raw.toUpperCase();
  if (!t) return "";
  App.prop.inkTags = App.prop.inkTags || [];
  if (!App.prop.inkTags.includes(t)) { App.prop.inkTags.push(t); saveLS(); }
  return t;
}

export function mixTable(mixes) {
  const used = inkOrder(Array.from(new Set(mixes.flatMap((m) => Object.keys(m.inks || {})))));
  const hasMatting = mixes.some((m) => m.mattingPct != null || m.mattingG != null);
  const hasLab = mixes.some((m) => m.labSce || m.labSci);
  const amount = (g, pct) => (g != null ? `${g}g` : pct != null ? `${pct}%` : "—");
  // 신나 · 경화제 제품(잉크 마스터) — 양 아래 작게. 마스터에서 지운 이름은 그대로 보인다
  const prod = (x) => {
    const p = String(x ?? "").trim();
    if (!p) return "";
    const i = inkInfo(p);
    return html`<small class="mprod" title="${i ? `${i.name} · ${i.vendor ? `업체 ${i.vendor}` : "업체 미지정"}` : `${p} · 잉크 마스터에 없는 이름`}">${(i && i.short_name) || p}</small>`;
  };
  const head = html`<tr><th>배치</th>${used.map((c) => html`<th>${raw(inkLabel(c))}</th>`)}${hasMatting ? raw("<th>소광</th>") : ""}<th>신나</th><th>경화</th>${hasLab ? raw("<th>LAB</th>") : ""}<th>잉크 합</th><th>예상색</th><th>결과</th><th>변경 메모</th></tr>`;
  // 배치 만든 날(편집기 [+ 다음 배치]가 적는다) — 이름 밑에 작게 월.일
  const md = (d) => { const x = /^\d{4}-(\d{2})-(\d{2})/.exec(String(d || "")); return x ? `${x[1]}.${x[2]}` : ""; };
  const body = mixes.map((m, mi) => html`<tr>
      <td${m.date ? raw(` title="만든 날 ${esc(fmtDate(m.date))}"`) : ""}>${m.batch}${m.isReference ? " *" : ""}${md(m.date) ? html`<small class="bdate">${md(m.date)}</small>` : ""}</td>
      ${used.map((c) => html`<td>${m.inks && m.inks[c] != null ? m.inks[c] : "—"}</td>`)}
      ${hasMatting ? html`<td>${amount(m.mattingG, m.mattingPct)}</td>` : ""}
      <td>${amount(m.thinnerG, m.thinnerPct)}${prod(m.thinnerProduct)}</td>
      <td>${amount(m.hardenerG, m.hardenerPct)}${prod(m.hardenerProduct)}</td>
      ${hasLab ? html`<td>${m.labSce || m.labSci ? html`<span class="lab-line"><i class="labsw" style="background:${labToCss(m.labSce || m.labSci)}"></i>${labText(m.labSce || m.labSci)}</span>` : "—"}</td>` : ""}
      <td>${inkSum(m) || "—"}</td>
      <td><button type="button" class="mini-btn" data-recipe-preview="${mi}">예상색</button></td>
      <td class="res res-${m.result || ""}">${RESULT_LABEL[m.result] || "—"}</td>
      <td class="note">${m.change || m.note || ""}</td></tr>`);
  return String(html`<div class="tbl-wrap"><table class="mix">${head}${body}</table></div>`);
}
/* 같은 도수 배치끼리 나란히 — 바로 앞 배치보다 늘었으면 +, 줄었으면 − (규칙은 mix-compare.js) */
function openBatchCompare(title, rows) {
  const r = batchCompare(rows, inkOrder, inkShort);
  const cell = (c, unit) => c.v == null
    ? `<td class="${c.changed ? "bc-chg" : ""}">${c.changed ? "없앰" : "—"}</td>`
    : `<td class="${c.changed ? "bc-chg" : ""}">${esc(c.v)}${unit === "%" ? "%" : ""}${c.d ? `<small class="${c.d > 0 ? "up" : "down"}">${esc(deltaText(c.d))}</small>` : ""}</td>`;
  const dlg = document.createElement("dialog");
  dlg.className = "recipe-preview batch-compare";
  dlg.innerHTML = `<button class="mini-btn recipe-close" type="button">닫기</button>
    <h3>배치 비교 <small>${esc(title)}</small></h3>
    <p class="recipe-help">왼쪽부터 배합표 순서입니다. 칸의 작은 숫자는 바로 앞 배치보다 늘거나 준 양이고, 바뀐 칸은 색으로 표시합니다.</p>
    <div class="tbl-wrap"><table class="mix bc">
      <tr><th></th>${r.batches.map((b) => `<th>${esc(b.batch)}${b.isReference ? " *" : ""}${b.plate ? `<small>${esc(b.plate)}</small>` : ""}</th>`).join("")}</tr>
      ${r.rows.map((x) => `<tr class="${x.changedAny ? "" : "bc-same"}"><th>${x.key.startsWith("ink:") ? inkLabel(x.label) : esc(x.label)}</th>${x.cells.map((c) => cell(c, x.unit)).join("")}</tr>`).join("")}
      <tr><th>결과</th>${r.batches.map((b) => `<td class="res res-${esc(b.result)}">${esc(RESULT_LABEL[b.result] || "—")}</td>`).join("")}</tr>
      <tr><th>변경 메모</th>${r.batches.map((b) => `<td class="note">${esc(b.change)}</td>`).join("")}</tr>
    </table></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector(".recipe-close").onclick = () => dlg.close();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

/** 상세 「패턴 정보」 — 편집기 「기본」의 칸과 같은 이름 · 같은 자리(data-f 로 바로 고친다) */
function patternInfoHTML(p, v) {
  const pat = p.pattern || {};
  const chips = (arr) => ((arr || []).length ? `<span class="chipline">${arr.map((x) => `<span class="mini">${esc(x)}</span>`).join("")}</span>` : "—");
  const di = devInfo(p);
  const ym = di.year ? `${di.year}.${String(di.month).padStart(2, "0")}` : "";
  // 개발 시점: 패턴 코드에서 읽히면 그 값(고칠 것 없음), 아니면 개발 시점 칸(pattern.devDate)
  const dev = di.source === "code"
    ? `<dd data-tip="패턴 코드에서 읽었습니다">${esc(ym)}</dd>`
    : `<dd data-f="pattern.devDate" data-tip="패턴 코드 규칙에 안 맞을 때만 적습니다 — 예: 2025-02${di.source === "date" ? " (비우면 가장 이른 작업일 기준)" : ""}">${pat.devDate ? esc(pat.devDate) : di.source === "date" ? `<span class="is-empty">${esc(ym)} (작업일 기준)</span>` : "—"}</dd>`;
  return `<dl class="kv kv-side">
      <dt>차종명</dt><dd data-f="projectName" data-tip="대표 제안차종의 이름">${esc(dash(p.projectName))}</dd>
      <dt>추가 제안차종</dt><dd data-f="pattern.vehicles" data-tip="대표 말고도 제안한 차종 — 쉼표로 여러 개">${chips(pat.vehicles)}</dd>
      <dt>이 컬러만</dt><dd data-f="v.vehicles" data-tip="이 컬러만 따로 제안한 차종 — 쉼표로 여러 개">${chips(v && v.vehicles)}</dd>
      <dt>한글명</dt><dd data-f="pattern.nameKo">${esc(dash(pat.nameKo))}</dd>
      <dt>태그</dt><dd data-f="pattern.tags" data-tip="쉼표로 여러 개 — 목차 왼쪽 태그로 거를 수 있습니다">${chips(pat.tags)}</dd>
      <dt>개발 담당자</dt><dd data-f="pattern.developer" data-tip="이 패턴을 맡은 사람 — 개발 실적 보고서에 쓰입니다 (실제 인쇄한 사람은 「작업 정보」의 작업자)">${esc(dash(pat.developer))}</dd>
      <dt>개발 시점</dt>${dev}
      ${whoHTML(p, v)}
    </dl>`;
}

// 누가 — 추가한 사람 · (다르면) 이 컬러 추가 · 마지막 저장. 서버가 적은 값이라 고칠 수 없다(누르면 그 사람 것만 찾기).
//   고객 미팅 모드에서는 숨긴다(.kv-who)
function whoHTML(p, v) {
  return whoLines(p, v).map((x) => {
    const tok = fieldToken(x.key === "changed" ? "editor" : "by", x.name);
    return `<dt class="kv-who">${esc(x.label)}</dt><dd class="kv-who"><button type="button" class="link-btn who-find" data-who-q="${esc(tok)}" title="${esc(x.key === "changed" ? `${x.name} 님이 마지막으로 저장한 시편 찾기` : `${x.name} 님이 추가한 컬러 찾기`)}">${esc(x.name)}</button>${x.when ? ` <span class="muted">${esc(x.when)}</span>` : ""}</dd>`;
  }).join("");
}

export function renderDetail(pid, vid, override) {
  document.body.classList.remove("prop-mode");
  const isNew = !!override;
  const p = override || byId(pid);
  if (!p) {
    // 이름이 바뀌었거나 지운 시편의 링크 — 말없이 목차로 가면 왜 왔는지 모른다
    if (pid) toast(`'${pid}' 시편을 찾을 수 없어요 — 이름이 바뀌었거나 지워졌을 수 있어요`, 5000);
    location.hash = ""; return;
  }
  const v = varOf(p, vid) || p.variations[0];
  p._sel = v.id;
  const vars = p.variations || [];
  const chips = vars.length > 1 ? vars.map((x) => `
      <button class="vchip${x.id === v.id ? " on" : ""}" data-vsel="${esc(x.id)}" title="${esc(vName(x))}">
        ${x.images && x.images.length ? `<img class="th" src="${imgUrl(p.id, x.images[0])}" alt="">` : '<span class="plus">·</span>'}
        <span class="nm">${esc(vName(x))}</span>
      </button>`).join("") : "";
  const images = v.images || [];
  const pendingPhotos = isNew ? (App.newPhotos || []) : [];   // 저장 전에 고른 사진(아직 업로드 안 됨)
  // 새 시편은 아직 저장 전이라 ID 가 없다 — 저장 때 쓸 ID(deriveId)로 사진을 올리고 읽는다
  const imgPid = isNew ? deriveId(p.project, p.pattern.code) : p.id;
  const mixes = v.mixes || [];
  const sameAsVar = (v && v.sameAs) ? (p.variations || []).find((x) => x.id === v.sameAs) : null;
  const sameAsMixCount = sameAsVar ? ((sameAsVar.mixes || []).length) : 0;
  const byLayer = layers(v).map((layer) => {
    const rows = mixes.filter((m) => m.layer === layer);
    const plate = layerPlate(v, layer);
    const extra = Array.from(new Set(rows.map((m) => m.plate).filter(Boolean))).filter((x) => x !== plate);
    return `<div class="mixgroup"><h4>${esc(layer)}
        <button class="plate-chip" data-layer-plate="${esc(layer)}" title="이 도수의 동판 — 클릭해서 변경">${plate ? "동판 " + esc(plate) : "동판 지정"}</button>
        ${plate ? `<span class="plate-pats">${((v.layerPatterns || {})[layer]) ? `<b class="cur">${esc(v.layerPatterns[layer])}</b>` : (platePatterns(plate).map((x) => `<b class="${x.id === p.id ? "cur" : ""}">${esc(x.label)}</b>`).join(" · ") || `<b class="cur">${esc(p.pattern.code)}</b>`)}</span>` : ""}
        ${plate ? `<button class="plate-info" data-plate="${esc(plate)}" title="동판 정보" aria-label="동판 ${esc(plate)} 정보">i</button>` : ""}
        <span>${rows.length} 배합${extra.length ? " · 예외 " + extra.map(esc).join(", ") : ""}</span>
        ${rows.length > 1 ? `<button type="button" class="mini-btn" data-batch-compare="${esc(layer)}" title="같은 도수의 배치끼리 무엇을 바꿨는지 나란히">배치 비교</button>` : ""}</h4>${mixTable(rows)}</div>`;
  }).join("");

  $("#view").innerHTML = `<div class="wrap">

      <div class="detail${App.meeting ? " meeting" : ""}">
        <div class="span2 d-head-row">
          <div>
            <div class="kicker">${p.projectName || p.client ? `<span class="proj">${esc(p.projectName)}</span><span class="mini">${esc(p.client)}</span>` : `<span class="proj">${isNew ? "NEW SPECIMEN" : esc(p.project || "")}</span>`}</div>
            <h1>${esc(p.pattern.code || "새 시편")}</h1>
            <div class="sub">${esc([p.pattern.name, p.pattern.nameKo].filter(Boolean).join(" · ") || p.label.type || "")}</div>
            ${isNew ? '<div class="new-hint">값을 클릭해 채우세요 — <b>Tab</b> 으로 다음 칸, <b>Ctrl+S</b> 로 저장. <b class="req">*</b> 대표 제안차종과 패턴 코드는 필수예요. <button type="button" class="mini-btn" id="new-req">필수 칸 채우기</button></div>' : ""}
          </div>
          <div class="d-actions">
            ${isNew
            ? `<button class="btn-dark" id="newsave">저장</button><button class="btn-line" id="newedit" title="사진·배합·라벨을 여기서 미리 채웁니다 (저장은 한 번)">편집</button><button class="btn-line" id="newfromwl" title="작업일지의 작업 하나로 칸을 채웁니다">작업일지에서 불러오기</button><button class="btn-line" id="newcancel">취소</button>`
            : `<button class="btn-dark${inCart(p.id, v.id) ? " on" : ""}" id="addbtn">${inCart(p.id, v.id) ? "✓ 담김" : "제안서에 담기"}</button>
                 <button class="btn-line${App.meeting ? " on" : ""}" id="meetingbtn" title="고객 미팅용: 메모·배합·작업일지·동판 숨김">${App.meeting ? "미팅 모드 ON" : "미팅 모드"}</button>
                 <button class="btn-line${inCompare(p.id, v.id) ? " on" : ""}" id="cmpbtn" title="이 컬러를 나란히 비교에 담기/빼기 (최대 4개)">${inCompare(p.id, v.id) ? "✓ 비교" : "비교 +"}</button>
                 ${compareList().length ? `<a class="btn-line" id="cmpopen" href="#/compare" title="담은 컬러 나란히 보기">비교 보기 ${compareList().length}</a>` : ""}
                 <button class="btn-line" id="histbtn" title="저장할 때마다 남은 이전 상태 보기·되돌리기">이력</button>
                 <button class="btn-line" id="dupebtn" title="이 시편을 복제해 새 시편을 만듭니다 (패턴 코드만 바꿔 등록)">복제</button>
                 <button class="btn-line" id="editbtn">편집</button>`}
          </div>
        </div>

        <div class="gallery">
          <div class="main" id="mainimg">${images.length ? `<img src="${imgUrl(imgPid, images[0])}" alt="${esc(p.pattern.code + " " + vName(v))}">`
            : pendingPhotos.length ? `<img src="${esc(pendingPhotos[0].url)}" alt="저장 전 사진">`
            : (isNew ? '<div class="empty-new" id="newimgadd" role="button" tabindex="0"><span><b>사진을 먼저 넣어도 됩니다</b> — 클릭하거나 끌어다 놓으세요<br><small>파일명에서 시편 코드·컬러를 읽어 채웁니다 · 170:70 으로 저장</small></span></div>' : noPhotoHTML("empty"))}</div>
          ${isNew ? `<input type="file" id="newimgfile" accept="image/*" hidden>
            <div class="new-imgrow"><button type="button" class="mini-btn" id="newimgbtn">+ 사진 추가</button>
            ${pendingPhotos.length ? `<span class="muted">${pendingPhotos.length}장 — 저장하면 함께 올라갑니다</span>` : `<span class="muted">저장 전에도 넣을 수 있습니다</span>`}
            <button type="button" class="mini-btn" id="newimgclear" ${pendingPhotos.length ? "" : "hidden"}>비우기</button></div>
            ${pendingPhotos.length ? `<div class="pending-photos">${pendingPhotos.map((ph, i) => `<img src="${esc(ph.url)}" alt="대기 사진 ${i + 1}">`).join("")}</div>` : ""}`
            : ""}
          ${images.length > 1 ? `<div class="thumbs">${images.map((im, i) => `<img src="${imgUrl(imgPid, im)}" class="${i === 0 ? "on" : ""}" data-img="${esc(imgUrl(imgPid, im))}" alt="${esc(p.pattern.code + " " + vName(v))} 이미지 ${i + 1}">`).join("")}</div>` : ""}
          ${chips ? `<div class="vchips" style="margin-top:14px">${chips}</div>` : ""}
        </div>

        <div class="side">
          <div class="colorcard">
            <div class="eyebrow" style="margin:0">Color</div>
            <div class="cc-name${v.colorName || v.colorCode ? (v.colorName ? "" : " is-code") : " is-empty"}" data-f="v.colorName" title="클릭해서 컬러명 수정">${esc(v.colorName || v.colorCode || "컬러명")}</div>
            ${v.colorName || (!v.colorName && !v.colorCode) ? `<div class="cc-code${v.colorCode ? "" : " is-empty"}" data-f="v.colorCode" title="클릭해서 컬러코드 수정">${esc(v.colorCode || "컬러코드")}</div>` : ""}
            <div class="cc-row">
              <span class="${v.status ? "" : "is-empty"}" data-f="v.status">${esc(v.status || "상태")}</span>
              <span data-f="v.date">${esc(v.date ? fmtDate(v.date) : "날짜")}</span>
              ${App.meeting ? "" : `<span>${mixes.length} 배합</span>`}
            </div>
            ${isNew || App.meeting ? "" : `<div class="cc-rate">${rateHTML(p.id, v.id)}</div>`}
          </div>
          <section class="sec sec-tight"><h3>도장</h3>
            ${(v.coating || []).length ? (v.coating || []).map((c) => `<div style="margin-bottom:8px;font-size:12.5px"><b style="font-family:var(--mono);font-weight:600">${esc(c.code || "—")}</b><div style="color:#8d9198;font-size:11.5px">${esc([c.maker, c.lot].filter(Boolean).join(" · ") || "")}</div></div>`).join("") : '<p style="color:#8d9198;font-size:12.5px">—</p>'}
          </section>
          <section class="sec sec-plate"><h3>동판</h3>
            <div class="plate-edit" data-f="work.plate">${(p.work.plate || []).length ? `<span class="chipline">${p.work.plate.map((x) => `<span class="mini">${esc(x)}</span>`).join("")}</span>` : '<span class="is-empty">동판</span>'}</div>
          </section>
          <section class="sec sec-tight sec-pat"><h3>패턴 정보</h3>${patternInfoHTML(p, v)}</section>
          <div class="d-note" data-f="v.note">${esc(v.note || "메모 추가")}</div>
        </div>

        <div class="span2 split2">
          <section class="sec"><h3>라벨 정보 <span class="lab-hint">샘플(컬러) 기준 — 패턴 코드·이름만 공통</span></h3>
            <dl class="kv">
              ${[["회사", "company", "Company"], ["제안차종", "project", "Proposed Model"]].map(([t, k, en]) => {
              const own = sampleOwn(v, k);
              const f = own ? "v.label." + k : (k === "company" ? "client" : "project");
              const req = isNew && k === "project";
              const shown = sampleVal(p, v, k);
              // 제안차종은 여러 개일 수 있다. 라벨에 인쇄되는 칸은 대표 1개라, 나머지는 「외 N」으로 알린다
              const extra = k === "project" ? vehicleInfo(p, v).all.filter((x) => x !== shown) : [];
              const more = extra.length ? ` <span class="mini" title="추가 제안차종: ${esc(extra.join(", "))}">외 ${extra.length}</span>` : "";
              const hint = k === "project" ? ' data-tip="라벨에 인쇄되는 대표 제안차종 — 차종이 여러 개면 편집기의 「추가 제안차종」에 적습니다"' : (own ? ' data-tip="이 샘플 전용 값 — 비우면 공통값을 씁니다"' : "");
              return `<dt>${t}${req ? ' <b class="req">*</b>' : ""}<small>${en}</small>${own ? ' <span class="lab-own" title="이 샘플 전용">샘플</span>' : ""}</dt><dd data-f="${f}"${hint}>${req && !shown ? '<span class="is-empty req-empty">필수 — 클릭해 입력</span>' : esc(dash(shown)) + more}</dd>`;
            }).join("")}
              <dt>패턴 코드${isNew ? ' <b class="req">*</b>' : ""}<small>Pattern Code</small></dt><dd class="mono" data-f="pattern.code" data-tip="패턴 코드 — 바꾸면 파일 ID도 함께 바뀝니다 (편집기에서 변경)">${isNew && !p.pattern.code ? '<span class="is-empty req-empty">필수 — 클릭해 입력 (예: M-60213-F2)</span>' : esc(p.pattern.code)}</dd>
              <dt>패턴명<small>Pattern Name</small></dt><dd data-f="pattern.name">${esc(dash(p.pattern.name))}</dd>
              <dt>컬러 코드<small>Color Code</small></dt><dd class="mono" data-f="v.colorCode">${esc(dash(v && v.colorCode))}</dd>
              ${[["품목", "item", "Item"], ["구분", "type", "Type"]].map(([t, k, en]) => {
              // 화면에 보이는 값(labOf: 컬러 라벨 우선)과 같은 곳을 고치도록 data-f를 고른다
              const own = v && v.label && v.label[k] != null && String(v.label[k]).trim() !== "";
              return `<dt>${t}<small>${en}</small>${own ? ' <span class="lab-own" title="이 컬러 전용 라벨">컬러</span>' : ""}</dt><dd data-f="${own ? "v.label." + k : "label." + k}"${own ? ' data-tip="이 컬러 전용 라벨 — 비우면 공통 라벨을 씁니다"' : ""}>${esc(dash(labOf(p, v)[k]))}</dd>`;
            }).join("")}
              <dt>날짜<small>Date(Rev)</small></dt><dd><span data-f="v.date">${esc(v && v.date ? fmtDate(v.date) : "—")}</span> <span class="revtag" data-f="v.rev" title="Rev 번호 — 클릭해서 수정">Rev.${esc(String((v && v.rev) != null && v.rev !== "" ? v.rev : "0"))}</span></dd>
              ${[["공급사", "supplier", "Supplier"], ["비고", "remark", "Remark"]].map(([t, k, en]) => {
              const own = sampleOwn(v, k);
              return `<dt>${t}<small>${en}</small>${own ? ' <span class="lab-own" title="이 샘플 전용">샘플</span>' : ""}</dt><dd data-f="${own ? "v.label." + k : "label." + k}"${own ? ' data-tip="이 샘플 전용 값 — 비우면 공통값을 씁니다"' : ""}>${esc(dash(sampleVal(p, v, k)))}</dd>`;
            }).join("")}
            </dl>
          </section>
          <section class="sec"><h3>작업 정보</h3>
            <dl class="kv">
              <dt>작업일</dt><dd data-f="v.date" data-tip="이 샘플의 작업일 — 라벨 Date(Rev)·편집기 작업일과 같은 값">${esc(v && v.date ? fmtDate(v.date) : "—")}</dd>
              ${[["작업 장소", "place"], ["작업자", "worker"], ["설비", "machine"], ["생산 수량", "volume"]].map(([label, key]) => {
                // 컬러가 덮어쓴 값이면 「컬러」 배지 + 공통값을 title 로. 클릭하면 그 자리(컬러 값)를 고친다.
                const src = workSource(p, v, key);
                const val = workOf(p, v)[key];
                const base = (p.work || {})[key];
                const tip = src === "color" ? `공통값: ${base || "—"}` : "";
                const f = src === "color" ? `v.work.${key}` : `work.${key}`;
                return `<dt>${label}${src === "color" ? ' <span class="lab-own" title="이 컬러만 다른 값">컬러</span>' : ""}</dt>` +
                  `<dd data-f="${f}"${tip ? ` data-tip="${esc(tip)}"` : ""}>${esc(dash(val))}</dd>`;
              }).join("")}
              <dt>양산 일정</dt><dd data-f="work.sop">${esc(dash(p.work.sop))}</dd>
              <dt>엠보</dt><dd data-f="work.emboss">${esc(dash(p.work.emboss))}</dd>
              <dt>패드</dt><dd data-f="work.pad">${esc(dash(p.work.pad))}</dd>
            </dl>
          </section>
        </div>

        <div class="span2">
          <section class="sec sec-mix"><h3>배합 정보 <span class="cnt">${mixes.length} 배합${sameAsVar ? " · " + esc(vName(sameAsVar)) + "과 동일" : ""}</span></h3>${isNew || !mixes.length ? "" : `<div id="mixchk" data-pid="${esc(p.id)}" data-vid="${esc(v.id)}" hidden></div>`}${
          sameAsVar
            ? `<div class="sameas">${esc(vName(sameAsVar))} 컬러와 <b>같은 배합</b>입니다${sameAsMixCount ? ` (${sameAsMixCount}건)` : ""} — 별도 배합을 넣지 않습니다.</div>${sameAsMixCount ? mixTable(sameAsVar.mixes) : ""}`
            : (byLayer || '<p style="color:#8d9198;font-size:12.5px">등록된 배합이 없습니다.</p>')}</section>
          ${(p.history || []).length ? `<section class="sec sec-hist"><h3>작업일지 <span class="cnt">${p.history.length}</span></h3><ul class="timeline">
            ${p.history.map((h) => `<li><span class="d">${esc(fmtDate(h.date))}</span><div><div>${esc(h.title)}</div>${h.summary ? `<div style="color:#8d9198;font-size:11.5px">${esc(h.summary)}</div>` : ""}</div></li>`).join("")}
          </ul></section>` : ""}
          ${isNew ? "" : `<section class="sec sec-hist sec-fb" id="fb-sec" data-pid="${esc(p.id)}" hidden></section>`}
          ${isNew ? "" : `<section class="sec sec-hist sec-wl" id="wl-sec" data-pid="${esc(p.id)}" hidden></section>`}
        </div>
      </div>
    </div>`;

  $$(".mixgroup", $("#view")).forEach((group, index) => {
    const layer = layers(v)[index];
    bindRecipePreviews(group, mixes.filter((m) => m.layer === layer));
  });
  if (!isNew && mixes.length) loadMixCheck(p, v);   // 작업일지에 적힌 같은 배치와 값이 다른지
  if (!isNew) bindRate($("#view"));
  if (!isNew) loadProposalHistory(p, v);   // 이 시편이 들어간 확정본과 고객 반응
  // 사람 이름 → 목차에서 그 사람이 추가한(마지막으로 저장한) 것만
  $$("[data-who-q]").forEach((b) => (b.onclick = () => {
    App.q = b.dataset.whoQ;
    const box = $("#search"); if (box) box.value = App.q;
    location.hash = "";
  }));
  if (!isNew) loadWorklogs(p);      // 작업일지(PCCS3)에서 이 시편과 관련된 작업 — 비동기, 없으면 칸을 숨긴 채로
  $$("[data-batch-compare]").forEach((b) => (b.onclick = () => {
    const layer = b.dataset.batchCompare;
    openBatchCompare(`${p.pattern.code} · ${vName(v)} · ${layer}`, mixes.filter((m) => m.layer === layer));
  }));
  if (sameAsVar) bindRecipePreviews($("#view .sec-mix"), sameAsVar.mixes || []);
  if (isNew) {
    $("#newsave").onclick = () => saveNewPattern();
    const reqBtn = $("#new-req");
    if (reqBtn) reqBtn.onclick = () => { if (!focusMissingRequired()) toast("필수 칸이 모두 채워졌어요 — [저장]을 누르세요"); };
    $("#newfromwl").onclick = () => openWorklogPicker();
    $("#newedit").onclick = () => window.dispatchEvent(new CustomEvent("rdp:edit-new"));
    // 사진 먼저 — 고르면 파일명에서 정보를 읽어 칸을 채우고, 이미 있는 시편이면 그 시편으로 연결한다.
    //   아직 ID 가 없어도 담아 두고(App.newPhotos) 저장할 때 올린다.
    const applyParsed = (parsed) => {
      const d0 = App.newDraft;
      if (!d0) return;
      d0.pattern = d0.pattern || {};
      const v0 = (d0.variations || [])[0] || {};
      let filled = false;
      if (parsed.code && !String(d0.pattern.code || "").trim()) { d0.pattern.code = parsed.code; filled = true; }
      if (parsed.colorCode && !String(v0.colorCode || "").trim()) { v0.colorCode = parsed.colorCode; filled = true; }
      if (parsed.colorName && !String(v0.colorName || "").trim()) { v0.colorName = parsed.colorName; filled = true; }
      if (parsed.plate) {
        d0.work = d0.work || {};
        const plates = Array.isArray(d0.work.plate) ? d0.work.plate.slice() : [];
        if (!plates.includes(parsed.plate)) { plates.push(parsed.plate); d0.work.plate = plates; filled = true; }
      }
      if (filled) saveLS();
      return filled;
    };

    const stagePhoto = (file, parsed) => {
      const d0 = App.newDraft || (App.newDraft = newDoc());
      const vi = Math.max(0, (d0.variations || []).findIndex((x) => x.id === v.id));
      startCropForDraft(d0, vi, file, {
        stage: true,
        onCropped: (f, rect, preview) => {
          App.newPhotos = App.newPhotos || [];
          // url 은 '잘린 모습' 미리보기(확대·위치·기울기 반영) — 올리는 건 원본 + rect(서버가 같은 영역을 자른다)
          App.newPhotos.push({ file: f, rect, url: preview || URL.createObjectURL(f) });
          applyParsed(parsed);
          renderDetail("__new__", null, App.newDraft);
          const what = describeParse(parsed);
          toast(what ? `사진 담김 · 파일명에서 ${what}` : "사진 담김 — 저장하면 함께 올라갑니다");
        },
      });
    };

    // 이미 있는 시편이면 그 시편에 사진만 붙인다 (새 시편을 또 만들지 않는다)
    //   파일명에서 읽은 컬러코드·컬러명과 같은 컬러가 있으면 그 컬러에, 없으면 첫 컬러에 붙인다.
    //   사본에 붙여 저장하고, 저장이 되면 서버의 새 버전(rev)을 받아 화면 사본을 바꾼다
    //   (예전에는 화면 사본을 직접 고치고 새 버전을 받지 않아, 바로 그 시편을 고치면 '먼저 저장됨' 충돌이 났다)
    const attachToExisting = async (pidTarget, file, parsed) => {
      const target = byId(pidTarget);
      if (!target) return false;
      const vs = target.variations || [];
      const up = (x) => String(x == null ? "" : x).trim().toUpperCase();
      const byCode = parsed && parsed.colorCode ? vs.findIndex((x) => up(x.colorCode) === up(parsed.colorCode)) : -1;
      const byName = parsed && parsed.colorName ? vs.findIndex((x) => String(x.colorName || "").trim() === parsed.colorName) : -1;
      const vi = byCode >= 0 ? byCode : byName >= 0 ? byName : 0;
      const tv = vs[vi];
      if (!tv) return false;
      const ok = await confirmDialog({
        title: "이미 있는 시편입니다",
        body: `${target.pattern.code} · ${vName(tv)} — 이 컬러에 사진을 추가할까요?\n(취소하면 새 시편으로 등록합니다)`,
        ok: "이 컬러에 추가",
      });
      if (!ok) return false;
      const draft = clone(target);
      delete draft._file; delete draft._mtime;
      const nextSlot = ((tv.images || []).length) + 1;   // 기존 사진은 그대로 두고 뒤에 붙인다
      startCropForDraft(draft, vi, file, { slot: nextSlot }, async () => {
          savelsSafe();
          const payload = {};
          Object.keys(draft).forEach((k) => { if (!k.startsWith("_")) payload[k] = draft[k]; });
          try {
            const r = await apiPut(`/api/patterns/${encodeURIComponent(target.id)}`, payload, revOf(target));
            const saved = markSaved(draft, r);
            saved._mtime = Date.now();
            const i = App.patterns.findIndex((x) => x.id === target.id);
            if (i >= 0) App.patterns[i] = saved;
          } catch (e) {
            if (e.status === 409) { adoptServerCopy(e); toast(conflictText(e) + " — 최신 내용으로 바꿨어요, 사진을 다시 넣어 주세요", 3500); }
            else toast("저장 실패: " + e.message);
            return;
          }
          toast(`사진을 추가했습니다 — ${vName(tv)}`);
          location.hash = `#/p/${encodeURIComponent(target.id)}/${encodeURIComponent(tv.id)}`;
      });
      return true;
    };
    const savelsSafe = () => { try { saveLS(); } catch (e) {} };

    // 자르기 창은 한 번에 한 장이다 — 예전에는 여러 장을 한꺼번에 끌어 놓으면 창이 마지막 장으로 바뀌어
    // 앞의 사진이 조용히 사라졌다 → 첫 장만 열고, 나머지는 다시 넣으라고 알린다
    const intake = async (files) => {
      const list = Array.from(files || []);
      if (!list.length) return;
      const f = list[0];
      if (list.length > 1) toast(`사진은 한 장씩 넣어요 — 첫 장(${f.name})만 열었어요. 나머지는 자르기를 마친 뒤 다시 넣어 주세요`, 4500);
      const parsed = parsePhotoName(f.name, App.patterns);
      if (parsed.matchId && await attachToExisting(parsed.matchId, f, parsed)) return;   // 기존 시편에 붙였으면 끝
      stagePhoto(f, parsed);
    };

    const pickImg = () => $("#newimgfile")?.click();
    const fileEl = $("#newimgfile");
    if (fileEl) fileEl.onchange = () => {
      const files = Array.from(fileEl.files || []);   // value 비우기 전에 복사 — FileList 는 살아 있는 목록이다
      fileEl.value = "";
      intake(files);
    };
    const addBtnEl = $("#newimgbtn");
    if (addBtnEl) addBtnEl.onclick = pickImg;
    const clearBtn = $("#newimgclear");
    if (clearBtn) clearBtn.onclick = () => { clearNewPhotos(); renderDetail("__new__", null, App.newDraft); };
    const dz = $("#newimgadd");
    if (dz) {
      dz.onclick = pickImg;
      dz.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickImg(); } };
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("is-over"); };
      dz.ondragleave = () => dz.classList.remove("is-over");
      dz.ondrop = (e) => {
        e.preventDefault(); dz.classList.remove("is-over");
        intake(e.dataTransfer?.files);
      };
    }
    // 대기 사진 자체도 드롭 대상 (이미 한 장 있으면 큰 영역이 사진으로 바뀌므로)
    const galleryEl = $("#mainimg");
    if (galleryEl) {
      galleryEl.ondragover = (e) => { e.preventDefault(); galleryEl.classList.add("is-over"); };
      galleryEl.ondragleave = () => galleryEl.classList.remove("is-over");
      galleryEl.ondrop = (e) => { e.preventDefault(); galleryEl.classList.remove("is-over"); intake(e.dataTransfer?.files); };
    }
    $("#newcancel").onclick = async () => {
      if (await confirmDialog({ title: "작성을 취소할까요?", body: "지금 채운 내용과 담아 둔 사진이 사라집니다.", ok: "취소하기", danger: true })) { clearNewPhotos(); App.newDraft = null; location.hash = ""; }
    };
  } else {
    const addBtn = $("#addbtn");
    if (addBtn) addBtn.onclick = () => { toggleCart(p.id, v.id); renderDetail(pid, v.id); renderCart(); };
    const editBtn = $("#editbtn");
    if (editBtn) editBtn.onclick = async () => { await inlineSettled(pid); openEditor(pid, v.id); };
    // 복제 — 이 시편을 초안으로 떠서 '새 시편' 화면을 연다. 패턴 코드만 새로 입력하면 등록 끝.
    const dupeBtn = $("#dupebtn");
    if (dupeBtn) dupeBtn.onclick = () => {
      const src = clone(byId(pid) || p);
      delete src._file; delete src._mtime; delete src._sel;
      delete src.id; delete src.renamedFrom; delete src.createdAt; delete src.updatedAt; delete src.rev;
      delete src.createdBy; delete src.updatedBy;                      // 누가 — 저장할 때 서버가 새로 적는다
      src.history = [];                                                // 작업일지 기록은 원본 시편의 것
      src.pattern = Object.assign({}, src.pattern, { code: "" });     // 코드는 새로 (같으면 저장이 막힌다)
      const today = todayLocal();
      (src.variations || []).forEach((vv) => {
        vv.images = [];                                                // 사진은 원본 폴더 것이라 복사하지 않는다
        delete vv.rating; delete vv.flag; delete vv.rev;               // 별점·깃발·Rev 는 원본을 평가한 것
        delete vv.createdBy;
        vv.status = ""; vv.date = today;
        vv.mixes = (vv.mixes || []).map((m) => copyMixTo(m, [], today));   // 배합은 출발점으로 — 결과·실측 LAB·기준은 비움
      });
      clearNewPhotos();
      App.newDraft = src;
      location.hash = "#/new";
      toast("복제됨 — 패턴 코드를 새로 넣고 저장하세요 (사진·별점·상태·배합 결과는 비웠어요)", 3500);
    };
    const cmpBtn = $("#cmpbtn");
    if (cmpBtn) cmpBtn.onclick = () => { toggleCompareItem(p.id, v.id); renderDetail(p.id, v.id); };
    const histBtn = $("#histbtn");
    // 고치던 메모(인라인 저장)가 끝난 뒤 열어야 '지금 상태'와 rev 가 맞는다
    if (histBtn) histBtn.onclick = async () => { await inlineSettled(pid); openHistory(pid, (saved) => renderDetail(pid, (saved.variations || []).some((x) => x.id === v.id) ? v.id : null)); };
    const meetBtn = $("#meetingbtn");
    if (meetBtn) meetBtn.onclick = () => { App.meeting = !App.meeting; saveLS(); renderDetail(pid, v.id); };
  }
  paintDots();
  $$("[data-layer-plate]").forEach((el) => (el.onclick = (e) => {
    e.stopPropagation();
    if (el.dataset.editing) return;
    const layer = el.dataset.layerPlate;
    const cur = layerPlate(v, layer);
    const prev = el.innerHTML;
    el.dataset.editing = "1";
    el.innerHTML = '<input class="inline-input" style="width:118px;font-size:11px">';
    const inp = el.firstElementChild;
    inp.value = cur || "";
    inp.placeholder = "동판";
    inp.focus(); inp.select();
    const restore = () => { delete el.dataset.editing; el.innerHTML = prev; };
    const commit = async () => {
      if (!el.dataset.editing) return;
      const val = inp.value.trim();
      restore();
      if (val === (cur || "")) return;
      let kept = 0;
      await inlineSave(pid, (d2) => {
        const v2 = (d2.variations || []).find((x) => x.id === v.id);
        if (!v2) return false;
        kept = setLayerPlate(v2, layer, val);
        return true;
      });
      if (kept) toast(`다른 동판에서 찍은 ${layer} 배합 ${kept}줄은 그대로 뒀어요`);
      renderDetail(pid, v.id);
    };
    inp.onblur = commit;
    inp.onkeydown = (e2) => {
      if (e2.key === "Enter") { e2.preventDefault(); inp.blur(); }
      if (e2.key === "Escape") { e2.preventDefault(); inp.onblur = null; restore(); }
    };
  }));
  $$("[data-plate]").forEach((el) => (el.onclick = (e) => { e.stopPropagation(); showPlate(el.dataset.plate, el); }));
  $$("[data-f]").forEach((el) => {
    el.title = el.dataset.tip || "클릭해서 수정";
    el.onclick = (e) => { e.stopPropagation(); startInline(el, pid, v.id); };
    // 키보드로도 — 전에는 마우스로만 열 수 있어 Tab 이 사진 버튼 다음에 맨 위로 돌아갔다.
    //   Tab 으로 닿고 Enter · Space 로 연다(열린 뒤의 Tab 은 inline.js 가 다음 칸으로 넘긴다)
    if (!el.hasAttribute("tabindex")) el.tabIndex = 0;
    el.setAttribute("role", "button");
    const dt = el.closest("dd")?.previousElementSibling;
    const NAMES = { "v.colorName": "컬러명", "v.colorCode": "컬러코드", "v.status": "상태", "v.date": "날짜", "v.rev": "Rev", "work.plate": "동판", "v.note": "메모" };
    const label = (dt && dt.firstChild && dt.firstChild.nodeType === 3 ? dt.firstChild.textContent.trim() : "") || NAMES[el.dataset.f] || el.dataset.f;
    if (!el.hasAttribute("aria-label")) el.setAttribute("aria-label", `${label}: ${el.textContent.trim().replace(/^—$/, "") || "비어 있음"} — 눌러서 수정`);
    el.onkeydown = (e) => {
      if (el.dataset.editing || e.target !== el) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startInline(el, pid, v.id); }
    };
  });
  $$("[data-vsel]").forEach((el) => (el.onclick = () => { location.hash = `#/p/${encodeURIComponent(pid)}/${encodeURIComponent(el.dataset.vsel)}`; }));
  $$(".thumbs img").forEach((el) => (el.onclick = () => {
    const m = $("#mainimg img"); if (m) m.src = el.dataset.img;
    $$(".thumbs img").forEach((t) => t.classList.remove("on")); el.classList.add("on");
  }));
}
