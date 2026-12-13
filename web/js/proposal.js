/* RDP 시편 아카이브 — 제안서 · 확정본 보관함 · 장바구니 바 */
import { FIELDS, LAYOUTS, BOARD_PER_PAGE, fieldsOf, layoutOf, fieldValue, modelSettings, extraVarValues, boardPages, cleanFields, cleanLayout } from "./proposal-layout.js";
import { $, $$, App, apiGet, apiPost, byId, confirmDialog, esc, html, raw, imgUrl, resetPropIdentity, saveLS, toast, todayLocal, vName, fmtDate } from "./core.js";
import { labOf, layerPlate } from "./detail.js";
import { rerender } from "./main.js";
import { groupOrder, movePattern, moveColor, normalizeOrder, movePatternTo, moveColorTo, sortPatterns } from "./cart-order.js";
import { createHistory, sameItems } from "./order-history.js";
import { workOf } from "./work.js";
import { FB, fbCountText, openFeedback } from "./feedback.js";
import { NOBODY, filterProposals, proposalPeople } from "./people-rules.js";
import { ART } from "./icons.js";

/* ---------------- 순서 레일 상태 ---------------- */
// 좁은 화면(1079px 이하)에서는 레일이 화면을 덮는 서랍이다 → 처음엔 접어 두고, 사용자가 고른 적이 있으면 그걸 따른다
let railOpen = !(typeof matchMedia === "function" && matchMedia("(max-width:1079px)").matches);
try { const v = localStorage.getItem("rdp.orderRail"); if (v === "0" || v === "1") railOpen = v === "1"; } catch (e) {}
const orderHistory = createHistory(20);
let lastCart = [];          // 항목 구성이 바뀌면 되돌리기 기록을 비운다

/* ---------------- 담긴 시편 ---------------- */
function cartItems() {
  return App.cart.map((c) => {
    const p = byId(c.pid);
    const v = p ? (p.variations || []).find((x) => x.id === c.vid) : null;
    return p && v ? { p, v } : null;
  }).filter(Boolean);
}

function grouped() {
  const out = [];
  cartItems().forEach((it) => {
    let g = out.find((x) => x.p.id === it.p.id);
    if (!g) { g = { p: it.p, vars: [] }; out.push(g); }
    g.vars.push(it.v);
  });
  return out;
}

function batchCodes(v) {
  const byLayer = {};
  (v.mixes || []).forEach((m) => {
    const l = m.layer || "";
    (byLayer[l] = byLayer[l] || []).push(m);
  });
  const out = [];
  Object.keys(byLayer).forEach((l) => {
    const list = byLayer[l];
    const ref = list.find((m) => m.isReference) || list[list.length - 1];
    if (ref && ref.batch) out.push(String(ref.batch).startsWith(l) ? ref.batch : (l ? l + "-" + ref.batch : ref.batch));
  });
  return out.join(" / ");
}

// 도수 = 배합 줄의 도수 + 도수별 동판에 적힌 도수(도수 번호 순). 예전에는 배합 줄의 도수만 봐서, 배합을 아직 안 적은
// 컬러는 그 컬러의 도수별 동판 대신 공통 동판이 제안서에 나갔다(표 · CSV · 쇼룸의 platesOf 와 달랐다).
const layerNum = (l) => { const m = /(\d+)/.exec(l); return m ? Number(m[1]) : 0; };
function remarkLine(p, v) {
  const layers = Array.from(new Set([...(v.mixes || []).map((m) => m.layer), ...Object.keys(v.layerPlates || {})]
    .map((l) => String(l || "").trim()).filter(Boolean))).sort((a, b) => layerNum(a) - layerNum(b) || a.localeCompare(b));
  const byLayer = layers.map((l) => ({ l, plate: layerPlate(v, l) })).filter((x) => x.plate);
  const uniq = Array.from(new Set(byLayer.map((x) => x.plate)));
  let platePart;
  if (!byLayer.length) platePart = ((p.work || {}).plate || []).filter(Boolean).join(", ");
  else if (uniq.length === 1) platePart = uniq[0];
  else platePart = byLayer.map((x) => `${x.plate}(${p.pattern.code} ${x.l})`).join(" · ");
  const codes = batchCodes(v);
  return [platePart, codes].filter(Boolean).join(" · ") || "—";
}

/* ---------------- 화면용 데이터 ----------------
   작성 중인 제안서와 확정본을 같은 모양의 데이터로 만들어 같은 함수로 그린다.
   확정할 때는 이 데이터(화면에 보인 값)와 원본 기록(source)을 함께 저장한다. */
const firstPageMax = () => Math.max(1, Number((App.config && App.config.firstPageMax) || 2));
const pageMax = () => Math.max(1, Number((App.config && App.config.pageMax) || 2));

function liveModel(withSource) {
  const comments = App.prop.comments || {};
  return {
    version: 2,
    title: App.prop.title || "RDP 패턴 제안",
    client: App.prop.client || "", by: App.prop.by || "",
    date: App.prop.date || todayLocal(),
    docNo: App.prop.docNo || "", rev: String(App.prop.rev || "0"),
    showComments: !!App.prop.showComments,
    ...modelSettings(App.prop),         // 레이아웃·보여줄 항목 — 기본값이면 아무것도 넣지 않는다(예전 확정본 지문 유지)
    brand: App.config.brand || "RDP", brandSub: App.config.proposalSub || "PATTERN PROPOSAL", company: App.config.company || "",
    firstPageMax: firstPageMax(), pageMax: pageMax(),
    items: grouped().map(({ p, vars }) => ({
      pattern: Object.assign({ id: p.id, code: p.pattern.code, name: p.pattern.name || "", nameKo: p.pattern.nameKo || "",
        project: p.project || "", projectName: p.projectName || "", client: p.client || "" },
      withSource ? { label: p.label, work: p.work } : {}),
      pageComment: comments[p.id + "::all"] || "",
      variations: vars.map((v) => {
        const lab = labOf(p, v);
        const same = v.sameAs ? (p.variations || []).find((x) => x.id === v.sameAs) : null;
        return Object.assign({
          id: v.id, name: vName(v), colorName: v.colorName || "", colorCode: v.colorCode || "",
          work: workOf(p, v),                 // 컬러별 유효 작업정보(확정본 원본에만)
          images: (v.images || []).slice(0, 1),
          item: lab.item || "", type: lab.type || "", remark: remarkLine(p, v),
          comment: comments[p.id + "::" + v.id] || "",
          ...extraVarValues(App.prop.fields, v),   // 켠 항목만 (상태·도장)
        }, withSource ? {
          // 확정 당시의 원본 기록 (나중에 시편이 바뀌어도 무엇을 보냈는지 알 수 있게)
          source: { label: v.label || null, layerPlates: v.layerPlates || null, layerPatterns: v.layerPatterns || null,
            sameAs: v.sameAs || null, sameAsMixes: same ? same.mixes || [] : null, note: v.note || "",
            coating: v.coating || [], status: v.status || "", date: v.date || "", rev: v.rev == null ? "" : v.rev,
            mixes: v.mixes || [], images: v.images || [] },
        } : {});
      }),
    })),
  };
}

// 예전 형식 확정본(화면 값 없이 원본만 저장)도 같은 모양으로 맞춘다
function normalizeModel(doc) {
  if (doc.version === 2) return doc;
  const items = (doc.items || []).map((it) => {
    const pt = it.pattern || {};
    const vars = it.variations || [];
    return {
      pattern: { id: pt.id, code: pt.code || "", name: pt.name || "", nameKo: pt.nameKo || "" },
      pageComment: (vars[0] && vars[0].pageComment) || "",
      variations: vars.map((v) => ({
        id: v.id, name: v.colorName || v.colorCode || "기본", colorCode: v.colorCode || "", images: (v.images || []).slice(0, 1),
        item: ((pt.label || {}).item) || "", type: ((pt.label || {}).type) || "", remark: "", comment: v.comment || "",
      })),
    };
  });
  return {
    version: 1, title: doc.title || "RDP 패턴 제안", client: doc.client || "", by: doc.by || "", date: doc.date || "",
    docNo: doc.docNo || "", rev: String(doc.rev || "0"),
    showComments: items.some((it) => it.pageComment || it.variations.some((v) => v.comment)),
    brand: App.config.brand || "RDP", brandSub: App.config.proposalSub || "PATTERN PROPOSAL", company: App.config.company || "",
    firstPageMax: firstPageMax(), pageMax: pageMax(), items,
  };
}

const docLabel = (m) => (m.docNo ? `${m.docNo} Rev.${m.rev}` : `Rev.${m.rev}`);
const docKey = (m) => `${m.docNo}#${m.rev}`;

// 확정 뒤 내용이 바뀌었는지 비교하는 짧은 지문 (원본 기록은 빼고 화면에 보이는 값만)
function signature(m) {
  const s = JSON.stringify(m);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ":" + s.length;
}

/* ---------------- 그리기 ---------------- */
function splitVars(m, vars) {
  const n = vars.length;
  if (n <= m.firstPageMax) return [vars];
  const count = Math.ceil(n / m.pageMax);
  const base = Math.floor(n / count), rem = n % count;
  const out = []; let i = 0;
  for (let k = 0; k < count; k++) {
    const size = base + (k < rem ? 1 : 0);
    out.push(vars.slice(i, i + size)); i += size;
  }
  return out;
}

const pname = (pt) => [pt.name, pt.nameKo].filter(Boolean).join(" · ");

// ctx: { img(pid, name) → 주소, editable: 제안 포인트를 고칠 수 있는지 }
function imgTag(ctx, pt, v, cls, empty) {
  return v.images && v.images.length
    ? html`<img${cls ? raw(` class="${cls}"`) : ""} src="${ctx.img(pt.id, v.images[0])}" alt="${pt.code} ${v.name}">`
    : raw(empty);
}

function commentBox(ctx, m, key, text) {
  if (!m.showComments) return "";
  if (!ctx.editable && !String(text || "").trim()) return "";
  return html`<div class="p-comment${String(text || "").trim() ? "" : " empty"}"><h4>제안 포인트</h4>
        ${ctx.editable
    ? html`<div class="c" contenteditable="true" data-comment="${key}">${text || ""}</div>`
    : html`<div class="c">${text}</div>`}
      </div>`;
}

// 회사 로고 — 설정(config.logo)에서. 확정본 지문에 넣지 않는다(로고를 바꿔도 '확정 후 수정됨'이 뜨지 않게)
const companyLogo = () => String((App.config && App.config.logo) || "").trim();
const logoHTML = (cls) => (companyLogo() ? html`<img class="${cls}" src="${companyLogo()}" alt="${App.config.company || "logo"}" onerror="this.remove()">` : "");

const foot = (m, right) => html`<div class="p-foot"><span>${logoHTML("foot-logo")}${m.company} · <span class="docno">${docLabel(m)}</span></span><span class="ruler"><i></i>30mm</span><span>${right}</span></div>`;

function coverSheet(m, ctx) {
  const flat = m.items.reduce((a, it) => a.concat(it.variations.map((v) => ({ pt: it.pattern, v }))), []);
  // 표지 썸네일 칸 수 — 개수가 적을수록 크게(한 장에 다 들어가게): ≤6개 2칸 · ≤12개 3칸 · ≤24개 4칸 · 그 이상 5칸
  const cols = flat.length <= 1 ? 1 : flat.length <= 6 ? 2 : flat.length <= 12 ? 3 : flat.length <= 24 ? 4 : 5;
  return html`<section class="sheet s-cover">
      <div class="cov-top">${logoHTML("cov-logo")}<div class="cov-brand${companyLogo() ? " has-logo" : ""}">${m.brand}<span>${m.brandSub}</span></div>
      <div class="dt">${fmtDate(m.date)}<br><span class="docno">${docLabel(m)}</span></div></div>
      <h1>${m.title}</h1>
      <div class="cov-sub">패턴 ${m.items.length}종 · 컬러 ${flat.length}종</div>
      ${m.client || m.by ? html`<div class="cov-client">
        ${m.client ? html`<div><dt>Client</dt><dd>${m.client}</dd></div>` : ""}
        ${m.by ? html`<div><dt>Prepared by</dt><dd>${m.by}</dd></div>` : ""}
      </div>` : ""}
      <div class="cov-list cols-${cols}"><div class="cl-h">SELECTED PATTERNS</div>
        <div class="cov-thumbs" style="grid-template-columns:repeat(${cols},1fr)">${flat.map(({ pt, v }) => html`<figure>
      ${imgTag(ctx, pt, v, "", '<div style="aspect-ratio:170/70;background:#efede8"></div>')}
      <figcaption><b>${pt.code}</b>${v.name && v.name !== "기본" ? html`<span>${v.name}</span>` : ""}</figcaption></figure>`)}</div></div>
      <div class="cov-foot"><span>${logoHTML("foot-logo")}${m.company} · <span class="docno">${docLabel(m)}</span></span><span class="ruler"><i></i>30mm</span><span>${flat.length} VARIATIONS</span></div>
    </section>`;
}

const fieldLabel = (k) => (FIELDS.find((f) => f.key === k) || { label: k }).label;

// 한 컬러 페이지의 스펙 줄 — COLOR + 켠 항목, 칸 수만큼 한 줄로 나눈다
function specHTML(m, v) {
  const keys = fieldsOf(m);
  return html`<div class="p-spec" style="grid-template-columns:repeat(${keys.length + 1},minmax(0,1fr))">
        <div><span>COLOR</span>${v.name}</div>
        ${keys.map((k) => html`<div><span>${fieldLabel(k)}</span>${fieldValue(v, k) || "—"}</div>`)}
      </div>`;
}

// 보드 한 장 — 컬러 8개를 2칸 × 4줄로 (사진은 축소본)
function pageBoard(m, ctx, cells, idx, total, nColors) {
  const keys = fieldsOf(m);
  const from = idx * BOARD_PER_PAGE + 1, to = idx * BOARD_PER_PAGE + cells.length;
  return html`<section class="sheet s-board" data-pids="${Array.from(new Set(cells.map((c) => c.it.pattern.id))).join(" ")}">
      <div class="p-head"><div class="pn">${String(idx + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}</div></div>
      <div class="p-title">
        <span>COLOR BOARD</span>
        <h2 class="b-title">${m.title}</h2>
        <div class="pname">컬러 ${from}–${to} / ${nColors}</div>
      </div>
      <div class="b-grid">${cells.map(({ it, v }) => {
        const pt = it.pattern;
        const meta = keys.map((k) => fieldValue(v, k)).filter(Boolean);
        return html`<figure class="b-cell" data-pid="${pt.id}">
          ${imgTag(ctx, pt, v, "b-img", '<div class="b-img"></div>')}
          <figcaption><div class="b-name"><b>${pt.code}</b><span>${v.name}</span></div>
          ${meta.length ? html`<div class="b-meta">${meta.join(" · ")}</div>` : ""}
          ${m.showComments && (ctx.editable || String(v.comment || "").trim())
            ? (ctx.editable
              ? html`<div class="b-comment c" contenteditable="true" data-comment="${pt.id}::${v.id}">${v.comment || ""}</div>`
              : html`<div class="b-comment c">${v.comment}</div>`)
            : ""}</figcaption></figure>`;
      })}</div>
      <div class="caution">* 보드의 사진은 축소본입니다(실물 크기 아님). 색상은 실물 시편 기준이며 인쇄물은 참고용입니다.</div>
      ${foot(m, "BOARD")}
    </section>`;
}

function pageSingle(m, ctx, it, v, idx, total) {
  const pt = it.pattern;
  return html`<section class="sheet s-page" data-pid="${it.pattern.id}">
      <div class="p-head"><div class="pn">${String(idx + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}</div></div>
      <div class="p-title">
        <span>PATTERN</span>
        <h2>${pt.code}</h2>
        <div class="pname">${pname(pt)}</div>
      </div>
      ${imgTag(ctx, pt, v, "p-img", '<div class="p-img"></div>')}
      ${specHTML(m, v)}
      ${commentBox(ctx, m, `${pt.id}::${v.id}`, v.comment)}
      <div class="caution">* 색상은 실물 시편 기준이며 인쇄물은 참고용입니다.</div>
      ${foot(m, pt.code)}
    </section>`;
}

function pageCompare(m, ctx, it, vars, idx, total, part, parts) {
  const pt = it.pattern;
  const letters = "ABCDEFGH";
  const on = fieldsOf(m);
  const legendKeys = on.filter((k) => k !== "item" && k !== "type");   // ITEM·TYPE 은 아래 한 줄(같으면 한 번만)
  const legendCols = `8mm 50mm${legendKeys.map(() => " minmax(0,1fr)").join("")}`;
  const strip = ["item", "type"].filter((k) => on.includes(k)).map((k) => {
    // 컬러마다 값이 다르면 A/B로 나눠 표기
    const vals = vars.map((v) => v[k] || "");
    const uniq = Array.from(new Set(vals));
    if (!uniq.some(Boolean)) return "";
    const txt = uniq.length === 1 ? uniq[0] : vals.map((x, i) => `${letters[i]} ${x || "—"}`).join(" · ");
    return html`<div><span>${k.toUpperCase()}</span>${txt}</div>`;
  });
  return html`<section class="sheet s-page" data-pid="${it.pattern.id}">
      <div class="p-head"><div class="pn">${String(idx + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}</div></div>
      <div class="p-title">
        <span>PATTERN</span>
        <h2>${pt.code}</h2>
        <div class="pname">${pname(pt)}${parts > 1 ? ` (계속 ${part}/${parts})` : ""}</div>
      </div>
      <div class="cmp-stack">${vars.map((v, i) => html`<div class="cmp-cell">
        ${imgTag(ctx, pt, v, "", '<div class="cmp-ph"></div>')}
        <span class="ab">${letters[i]}</span>
      </div>`)}</div>
      <div class="cmp-legend">
        <div class="lg-head" style="grid-template-columns:${legendCols}"><b></b><span>COLOR</span>${legendKeys.map((k) => html`<span>${fieldLabel(k)}</span>`)}</div>
        ${vars.map((v, i) => html`<div style="grid-template-columns:${legendCols}">
        <b>${letters[i]}</b>
        <span class="cn">${v.name}</span>
        ${legendKeys.map((k) => html`<span${k === "colorCode" || k === "remark" ? raw(' class="mono"') : ""}>${fieldValue(v, k) || "—"}</span>`)}
      </div>`)}
      </div>
      <div class="p-strip">${strip}</div>
      ${commentBox(ctx, m, `${pt.id}::all`, it.pageComment)}
      <div class="caution">* 색상은 실물 시편 기준이며 인쇄물은 참고용입니다. A~${letters[vars.length - 1]}는 실물 크기(170×70mm)로 인쇄됩니다.</div>
      ${foot(m, pt.code)}
    </section>`;
}

function sheetsHTML(m, ctx) {
  if (layoutOf(m) === "board") {
    const chunks = boardPages(m.items);
    const nColors = chunks.reduce((a, c) => a + c.length, 0);
    return String(html`<div class="sheets is-board">${coverSheet(m, ctx)}${chunks.map((c, i) => pageBoard(m, ctx, c, i, chunks.length, nColors))}</div>`);
  }
  const plan = m.items.map((it) => (it.variations.length === 1
    ? { type: "single", it }
    : { type: "compare", it, chunks: splitVars(m, it.variations) }));
  const total = plan.reduce((a, x) => a + (x.type === "single" ? 1 : x.chunks.length), 0);
  let n = 0;
  const pages = [];
  plan.forEach((x) => {
    if (x.type === "single") pages.push(pageSingle(m, ctx, x.it, x.it.variations[0], n++, total));
    else x.chunks.forEach((ch, ci) => pages.push(pageCompare(m, ctx, x.it, ch, n++, total, ci + 1, x.chunks.length)));
  });
  return String(html`<div class="sheets">${coverSheet(m, ctx)}${pages}</div>`);
}

const liveCtx = { img: imgUrl, editable: true };

/* ---------------- 작성 중인 제안서 ---------------- */
function confirmedState(m) {
  const c = App.prop.confirmed;
  if (!c || c.key !== docKey(m)) return null;
  return c.sig === signature(m) ? { ...c, same: true } : { ...c, same: false };
}

function statusHTML(m) {
  const st = confirmedState(m);
  if (!st) return "";
  return st.same
    ? html`<a class="prop-status ok" href="#/proposals/${encodeURIComponent(st.slug)}" title="보관함에서 확정본 보기">✓ 확정됨</a>`
    : html`<span class="prop-status warn" title="다시 확정하면 개정본(Rev+1)이나 새 번호로 저장합니다">확정 후 수정됨</span>`;
}

let pfieldsOutsideBound = false;

/** 패턴 pid 가 처음 나오는 쪽 번호(0부터, 표지 제외) — 상세는 시트의 data-pid, 보드는 칸의 data-pid */
function pageIndexFor(pid) {
  const pages = Array.from(document.querySelectorAll(".sheet.s-page, .sheet.s-board"));
  return pages.findIndex((pg) => pg.dataset.pid === pid || !!pg.querySelector(`[data-pid="${CSS.escape(pid)}"]`));
}

export function renderProposal() {
  document.body.classList.add("prop-mode");
  if (!App.prop.docNo) {
    App.prop.docNo = "RDP-P-" + String(App.prop.date || todayLocal()).replace(/-/g, "") + "-01";
    saveLS();
  }
  $("#cartbar").className = "cartbar"; $("#cartbar").innerHTML = "";   // 화면 밖에 숨은 버튼도 남기지 않기
  const m = liveModel(false);
  if (!m.items.length) {
    $("#view").innerHTML = `<div class="wrap"><div class="empty-state">${ART.cartEmpty}<h2>담긴 시편이 없습니다</h2>
        <p>목차에서 카드의 컬러 칩을 눌러 담아보세요. 확정한 제안서는 보관함에 있습니다.</p>
        <button class="btn-dark" id="golist">시편 보러 가기</button> <button class="btn-line" id="goarch">제안서 보관함</button></div></div>`;
    $("#golist").onclick = () => (location.hash = "");
    $("#goarch").onclick = () => (location.hash = "#/proposals");
    return;
  }

  $("#view").innerHTML = String(html`<div class="prop-toolbar"><div class="prop-toolbar-in">
        <button class="btn-line" id="pback">← 목차</button>
        <div class="field"><label for="f-title">제목</label><input class="w-lg" id="f-title" value="${App.prop.title || ""}"></div>
        <div class="field"><label for="f-client">고객</label><input class="w-md" id="f-client" value="${App.prop.client || ""}" placeholder="고객사"></div>
        <div class="field"><label for="f-date">날짜</label><input class="w-sm" id="f-date" value="${App.prop.date || todayLocal()}"></div>
        <div class="field"><label for="f-by">작성</label><input class="w-sm" id="f-by" value="${App.prop.by || ""}"></div>
        <label class="chk-inline" title="켜면 각 페이지에 '제안 포인트' 칸이 생깁니다"><input type="checkbox" id="f-comments"${App.prop.showComments ? raw(" checked") : ""}> 제안 포인트</label>
        <div class="seg" role="radiogroup" aria-label="레이아웃">${LAYOUTS.map((l) => html`<label class="segbtn${layoutOf(m) === l.key ? " on" : ""}" title="${l.hint}"><input type="radio" name="playout" value="${l.key}"${layoutOf(m) === l.key ? raw(" checked") : ""}>${l.label}</label>`)}</div>
        <div class="more"><button type="button" class="btn-line" id="pfieldsbtn" aria-haspopup="true" aria-expanded="false" title="페이지에 보여줄 항목 (컬러명은 항상)">항목 ▾ <small>${fieldsOf(m).length + 1}</small></button>
          <div class="menu p-fields" id="pfields" hidden>${FIELDS.map((f) => html`<label><input type="checkbox" data-pfield="${f.key}"${fieldsOf(m).includes(f.key) ? raw(" checked") : ""}> ${f.ko} <small>${f.label}</small></label>`)}
            <div class="pf-note">컬러명은 항상 보입니다 · 확정 저장하면 이 설정도 함께 남아요</div></div></div>
        <div class="grow"></div>
        <span id="pstatus">${statusHTML(m)}</span>
        <button class="btn-line" id="porder" aria-controls="order-rail" aria-expanded="${railOpen ? "true" : "false"}" title="순서 레일 접기/펴기">순서</button>
        <button class="btn-line" id="parchive">보관함</button>
        <button class="btn-line" id="psnapshot">확정 저장</button>
        <button class="btn-dark" id="pprint">인쇄 / PDF</button>
      </div></div>
      <div class="prop-layout">
        <aside class="order-rail${railOpen ? "" : " is-hidden"}" id="order-rail" aria-label="제안서 순서">${raw(railHTML())}</aside>
        <div class="wrap">${raw(sheetsHTML(m, liveCtx))}</div>
      </div>`);

  const refreshStatus = () => { const el = $("#pstatus"); if (el) el.innerHTML = String(statusHTML(liveModel(false))); };
  $("#pback").onclick = () => (location.hash = "");
  $("#parchive").onclick = () => (location.hash = "#/proposals");
  $("#pprint").onclick = () => window.print();
  // 항목 구성이 바뀌었으면(담기·빼기) 되돌리기 기록을 비운다 — 이미 뺀 항목이 되살아나지 않게
  if (!sameItems(lastCart, App.cart)) { orderHistory.clear(); lastCart = App.cart.map((c) => ({ ...c })); }
  bindRail();
  $("#porder").onclick = toggleRail;
  $("#psnapshot").onclick = saveSnapshot;
  $("#psnapshot").disabled = snapBusy;
  const bindField = (id, key) => {
    const el = $(id);
    el.oninput = () => {
      App.prop[key] = el.value; saveLS();
      const c = $(".s-cover"); if (c) c.outerHTML = String(coverSheet(liveModel(false), liveCtx));
      refreshStatus();
    };
  };
  bindField("#f-title", "title"); bindField("#f-client", "client"); bindField("#f-date", "date"); bindField("#f-by", "by");
  const chkC = $("#f-comments");
  if (chkC) chkC.onchange = (e) => { App.prop.showComments = e.target.checked; saveLS(); renderProposal(); };
  $$('input[name="playout"]').forEach((el) => (el.onchange = () => { App.prop.layout = cleanLayout(el.value); saveLS(); renderKeepView(); }));
  const fb = $("#pfieldsbtn"), fm = $("#pfields");
  if (fb && fm) {
    fb.onclick = (e) => { e.stopPropagation(); fm.hidden = !fm.hidden; fb.setAttribute("aria-expanded", String(!fm.hidden)); };
    fm.onclick = (e) => e.stopPropagation();
    if (!pfieldsOutsideBound) {                                    // 바깥을 누르면 닫기 — 한 번만 단다
      pfieldsOutsideBound = true;
      document.addEventListener("click", () => {
        const menu = $("#pfields"), btn = $("#pfieldsbtn");
        if (menu && !menu.hidden) { menu.hidden = true; if (btn) btn.setAttribute("aria-expanded", "false"); }
      });
    }
    $$("[data-pfield]", fm).forEach((el) => (el.onchange = () => {
      App.prop.fields = cleanFields($$("[data-pfield]", fm).filter((x) => x.checked).map((x) => x.dataset.pfield));
      saveLS(); renderKeepView();
      const b = $("#pfieldsbtn"), mm = $("#pfields");             // 다시 그린 뒤에도 메뉴를 연 채로
      if (b && mm) { mm.hidden = false; b.setAttribute("aria-expanded", "true"); }
    }));
  }
  $$("[data-comment]").forEach((el) => (el.oninput = () => {
    App.prop.comments = App.prop.comments || {};
    App.prop.comments[el.dataset.comment] = el.innerText;
    const box = el.closest(".p-comment");
    if (box) box.classList.toggle("empty", !el.innerText.trim());
    saveLS(); refreshStatus();
  }));
}

/* 세 가지 중 고르는 작은 대화상자. 고른 값(또는 null)을 돌려준다 */
function choose(title, message, options) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "recipe-preview choose-dialog";
    dlg.innerHTML = String(html`<h3>${title}</h3><p class="recipe-help">${message}</p>
      <div class="choose-actions">${options.map((o, i) => html`<button type="button" class="${o.primary ? "btn-dark" : "btn-line"}" data-i="${i}">${o.label}</button>`)}
      <button type="button" class="btn-line" data-i="-1">취소</button></div>`);
    document.body.appendChild(dlg);
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); done(null); });
    $$("[data-i]", dlg).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.i); done(i < 0 ? null : options[i].value); }));
    dlg.showModal();
  });
}

async function nextDocNo() {
  const prefix = "RDP-P-" + String(App.prop.date || todayLocal()).replace(/-/g, "") + "-";
  try { return (await apiGet(`/api/proposals/next-no?prefix=${encodeURIComponent(prefix)}`)).docNo; } catch (e) { return ""; }
}

// 확정 저장은 한 번에 하나만 — 두 번 누르면 두 번째가 '이미 확정된 번호' 대화상자를 띄우고 보관함에 두 번 들어갔다
let snapBusy = false;
async function saveSnapshot() {
  if (snapBusy) return;
  snapBusy = true;
  const btn = $("#psnapshot");
  if (btn) btn.disabled = true;
  try { await doSaveSnapshot(); } finally {
    snapBusy = false;
    const b = $("#psnapshot");
    if (b) b.disabled = false;
  }
}

// 기다리는 사이 다른 화면으로 갔으면 제안서 화면으로 덮어쓰지 않는다 (상태만 바꿔 둔다)
const refreshProposal = () => { if (location.hash === "#/proposal") renderProposal(); };

async function doSaveSnapshot() {
  if (!App.prop.date) { App.prop.date = todayLocal(); saveLS(); }   // 날짜가 바뀌어도 확정 내용과 비교되게 고정
  let m = liveModel(false);
  // 예전 방식(confirmedDocNo)으로 확정한 기록도 같은 번호로 취급
  if (!App.prop.confirmed && App.prop.confirmedDocNo && App.prop.confirmedDocNo === App.prop.docNo) {
    App.prop.confirmed = { key: docKey(m), sig: "", slug: "" };
  }
  const st = confirmedState(m);
  if (st && st.same) { toast("이미 확정된 내용과 같습니다 — 보관함에서 볼 수 있어요"); return; }
  if (st && !st.same) {
    // 확정한 번호로 내용이 바뀌었다: 같은 번호의 개정본으로 낼지, 새 번호로 낼지 고른다
    const nextRev = String((Number(m.rev) || 0) + 1);
    const fresh = await nextDocNo();
    const pick = await choose("확정 후 내용이 바뀌었어요", `${docLabel(m)}는 이미 확정되어 보관함에 있습니다. 바뀐 내용을 어떻게 저장할까요?`, [
      { label: `개정본 ${m.docNo} Rev.${nextRev}`, value: "rev", primary: true },
      ...(fresh ? [{ label: `새 번호 ${fresh}`, value: "new" }] : []),
    ]);
    if (!pick) return;
    if (pick === "rev") App.prop.rev = nextRev;
    else { App.prop.docNo = fresh; App.prop.rev = "0"; }
    App.prop.date = todayLocal();   // 개정본·새 번호는 오늘 날짜로 다시 낸다
    saveLS(); refreshProposal();
    m = liveModel(false);
  }
  const noImage = m.items.flatMap((it) => it.variations.filter((v) => !v.images.length).map((v) => `${it.pattern.code} ${v.name}`));
  if (noImage.length && !(await confirmDialog({ title: `이미지가 없는 컬러가 ${noImage.length}개 있습니다`, body: `${noImage.join("\n")}\n\n빈 칸으로 확정할까요?`, ok: "확정" }))) return;

  const snap = liveModel(true);
  const doc = Object.assign({}, snap, {
    slug: `${snap.date}_${(snap.client || "proposal").replace(/[^\w가-힣-]/g, "")}`,
    createdAt: new Date().toISOString(),
  });
  let body = doc, j = null;
  while (!j) {
    try { j = await apiPost("/api/proposals", body); } catch (e) {
      const x = e.payload || {};
      if (e.status === 409 && x.missing && !body.allowMissing) {
        if (!(await confirmDialog({ title: `원본 이미지 ${x.missing.length}장을 찾을 수 없습니다`, body: `${x.missing.join("\n")}\n\n이 이미지 없이 확정할까요?`, ok: "이미지 없이 확정" }))) return;
        body = Object.assign({}, doc, { allowMissing: true });
        continue;
      }
      if (e.status === 409 && x.duplicate) {
        // 개정본을 만들던 중이면 다음 Rev를, 새 문서면 새 번호를 먼저 권한다 (전에는 새 번호뿐이라 개정이 막다른 길)
        const opts = [];
        if ((Number(m.rev) || 0) > 0 && x.nextRev) opts.push({ label: `개정본 ${m.docNo} Rev.${x.nextRev}로 확정`, value: "rev", primary: true });
        if (x.suggest) opts.push({ label: `새 번호 ${x.suggest}로 확정`, value: "new", primary: !opts.length });
        const pick = await choose("이미 확정된 번호예요", `${docLabel(m)}는 보관함에 이미 있습니다 (다른 PC에서 확정했을 수 있어요).`, opts);
        if (!pick) return;
        if (pick === "rev") App.prop.rev = x.nextRev; else { App.prop.docNo = x.suggest; App.prop.rev = "0"; }
        saveLS(); refreshProposal();
        return doSaveSnapshot();
      }
      toast("확정 실패: " + e.message);
      return;
    }
  }
  App.prop.confirmed = { key: docKey(m), sig: signature(m), slug: j.slug };
  delete App.prop.confirmedDocNo;
  saveLS(); refreshProposal();
  const miss = (j.missing || []).length;
  toast(`${docLabel(m)} 확정 저장됨 · 이미지 ${j.images || 0}장` + (miss ? ` · 이미지 ${miss}장 없음` : ""));
}

/* ---------------- 확정본 보관함 ---------------- */
const archCtx = (slug) => ({
  img: (pid, name) => `/proposal-img/${encodeURIComponent(slug)}/${encodeURIComponent(pid)}/${encodeURIComponent(name)}`,
  editable: false,
});
const stamp = (s) => { const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(String(s || "")); return m ? `${m[1]}.${m[2]}.${m[3]} ${m[4]}:${m[5]}` : String(s || "").slice(0, 16).replace("T", " "); };

// 보관함 아이콘 — 아이콘 · 그래픽 소스 시안의 선 아이콘 (24px 격자, 선 1.75, currentColor)
const ARCH_ICON = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',
  revise: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  rejected: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
};
const firstChar = (name) => (Array.from(String(name || "").trim())[0] || "?").toUpperCase();

export async function renderArchive() {
  document.body.classList.add("prop-mode");
  $("#cartbar").className = "cartbar"; $("#cartbar").innerHTML = "";
  $("#view").innerHTML = `<div class="wrap"><div class="empty-state"><p>보관함을 불러오는 중…</p></div></div>`;
  let list = [];
  try { list = (await apiGet("/api/proposals")).proposals || []; } catch (e) { toast("보관함을 불러오지 못했습니다"); }
  if (location.hash !== "#/proposals") return;   // 기다리는 사이 다른 화면으로 이동
  App.archList = list;
  $("#view").innerHTML = String(html`<div class="arch-shell">
      <section class="arch-toolbar" aria-label="제안서 보관함 도구 줄">
        <div class="arch-tl">
          <button type="button" class="arch-back" id="aback">${raw(ARCH_ICON.back)}<span>목차</span></button>
          <h1 class="arch-h1">제안서 보관함</h1>
          <span class="arch-cnt" id="arch-n">${list.length}건</span>
        </div>
        <div class="arch-tr">
          <label class="arch-search">${raw(ARCH_ICON.search)}<input type="search" id="arch-q" value="${App.archQ || ""}" placeholder="문서번호 · 제목 · 고객 · 사람" autocomplete="off" aria-label="제안서 찾기"></label>
          ${archWhoHTML(list)}
          <button type="button" class="arch-drafts" id="adraft"><span class="arch-dot" aria-hidden="true"></span><span>작성 중인 제안서</span></button>
        </div>
      </section>
      <section class="arch-card" id="arch-body" aria-label="확정된 제안서 목록"></section>
    </div>`);
  $("#aback").onclick = () => (location.hash = "");
  $("#adraft").onclick = () => (location.hash = "#/proposal");
  const qi = $("#arch-q");
  // 찾기: 입력 칸은 그대로 두고 받아 둔 목록만 다시 그린다 (한글 조합이 끊기지 않고, 글자마다 서버에 묻지 않음)
  qi.oninput = () => { App.archQ = qi.value; paintArchive(); };
  const wi = $("#arch-who");
  if (wi) wi.onchange = () => { App.archWho = wi.value; paintArchive(); };
  paintArchive(true);
}

/**
 * 확정한 사람 고르기 — 모두 · 내가 확정한 것 · 사람별 · 이름 없음.
 * 이름이 적힌 확정본이 하나도 없으면(사람 구분을 쓰기 전) 숨긴다.
 */
function archWhoHTML(list) {
  const me = (App.me && App.me.name) || "";
  const people = proposalPeople(list);
  if (!people.length) { App.archWho = ""; return ""; }
  const mine = people.find((x) => x.name === me);
  const anon = list.filter((x) => !String(x.createdBy || "").trim()).length;
  const cur = App.archWho || "";
  const opt = (value, label) => html`<option value="${value}"${cur === value ? raw(" selected") : ""}>${label}</option>`;
  return html`<div class="arch-select"><select id="arch-who" aria-label="확정한 사람 고르기" title="확정한 사람">
      ${opt("", `모두 ${list.length}`)}
      ${me ? opt(me, `나 (${me}) ${mine ? mine.n : 0}`) : ""}
      ${people.filter((x) => x.name !== me).map((x) => opt(x.name, `${x.name} ${x.n}`))}
      ${anon ? opt(NOBODY, `이름 없음 ${anon}`) : ""}
    </select>${raw(ARCH_ICON.chevron)}</div>`;
}

// 고객 반응 칩 — 채택은 초록, 수정 요청 · 반려는 주황(아이콘으로 구분)
const archSignals = (x) => {
  const fb = x.feedback || {};
  const chips = FB.filter(([k]) => fb[k] > 0).map(([k, label]) =>
    html`<span class="arch-chip is-${k}">${ARCH_ICON[k] ? raw(ARCH_ICON[k]) : ""}${label} ${fb[k]}</span>`);
  if (x.missing) chips.push(html`<span class="arch-missing">${raw(ARCH_ICON.info)}이미지 ${x.missing}장 없음</span>`);
  return chips.length ? html`<div class="arch-signals">${chips}</div>` : "";
};

function paintArchive(intro = false) {
  const body = $("#arch-body");
  if (!body) return;
  const list = App.archList || [];
  const rows = filterProposals(list, { who: App.archWho || "", q: App.archQ || "" });
  const n = $("#arch-n");
  if (n) n.textContent = rows.length === list.length ? `${list.length}건` : `${rows.length} / ${list.length}건`;
  // 처음 그릴 때만 줄이 하나씩 올라온다 — 찾는 글자마다 깜빡이지 않게
  body.innerHTML = String(html`${rows.length ? html`<div class="arch-list${intro ? " arch-intro" : ""}">${rows.map((x) => {
      const party = [x.client, x.by].filter(Boolean);
      return html`<a class="arch-row" href="#/proposals/${encodeURIComponent(x.slug)}">
          <span class="arch-thumb">${x.thumb ? html`<img src="${archCtx(x.slug).img(x.thumb.pid, x.thumb.name)}?w=480" alt="" loading="lazy">` : ""}</span>
          <span class="arch-main"><span class="arch-row-title">${x.title || "제안서"}</span>
            <span class="arch-party">${party.length ? party.map((t, i) => html`${i ? html`<span class="arch-sep" aria-hidden="true">·</span>` : ""}<span>${t}</span>`) : "—"}</span></span>
          <span class="arch-spec">
            <span class="arch-docline"><span class="arch-doc">${x.docNo || "—"}</span><span class="arch-rev">Rev.${x.rev}</span></span>
            <span class="arch-n">패턴 ${x.patterns} · 컬러 ${x.variations}</span>
            ${archSignals(x)}
          </span>
          <span class="arch-meta">
            ${x.date ? html`<span class="arch-dl"><span class="arch-dk">제안</span><span class="arch-mono">${fmtDate(x.date)}</span></span>` : ""}
            <span class="arch-dl"><span class="arch-dk">확정</span><span class="arch-mono">${stamp(x.createdAt)}</span></span>
            ${x.createdBy ? html`<span class="arch-by" title="확정한 사람"><span>${x.createdBy}</span><span class="arch-avatar" aria-hidden="true">${firstChar(x.createdBy)}</span></span>` : ""}
          </span>
        </a>`;
    })}</div>`
    : html`<div class="arch-empty" role="status">${raw(ART.archiveEmpty)}<p class="arch-empty-title">${list.length ? "찾는 제안서가 없습니다" : "아직 확정한 제안서가 없습니다"}</p>
        <p class="arch-empty-desc">${list.length ? "검색어나 확정한 사람을 바꿔 보세요." : "제안서 화면에서 [확정 저장]을 누르면 여기에 보관됩니다."}</p></div>`}`);
}

export async function renderArchived(slug) {
  document.body.classList.add("prop-mode");
  $("#cartbar").className = "cartbar"; $("#cartbar").innerHTML = "";
  const here = () => location.hash === `#/proposals/${encodeURIComponent(slug)}` || location.hash === `#/proposals/${slug}`;
  let res;
  try { res = await apiGet(`/api/proposals/${encodeURIComponent(slug)}`); } catch (e) {
    if (!here()) return;   // 기다리는 사이 다른 화면으로 갔으면 덮어쓰지 않는다
    $("#view").innerHTML = `<div class="wrap"><div class="empty-state"><h2>확정본을 찾을 수 없습니다</h2><button class="btn-line" id="aback">보관함으로</button></div></div>`;
    $("#aback").onclick = () => (location.hash = "#/proposals");
    return;
  }
  if (!here()) return;
  const doc = res.proposal || {};
  const m = normalizeModel(doc);
  const snap = doc._snapshot || {};
  $("#view").innerHTML = String(html`<div class="prop-toolbar"><div class="prop-toolbar-in">
        <button class="btn-line" id="aback">← 보관함</button>
        <span class="arch-badge">확정본</span>
        <strong class="arch-title">${docLabel(m)}</strong>
        <span class="arch-count">${m.title} · 확정 ${stamp(snap.createdAt || doc.createdAt)}${snap.createdBy ? ` · ${snap.createdBy}` : ""}${(snap.missing || []).length ? ` · 이미지 ${(snap.missing || []).length}장 없음` : ""}</span>
        <div class="grow"></div>
        <button class="btn-line" id="afeedback" title="컬러마다 고객 반응(채택·수정 요청·반려)과 의견을 남깁니다">고객 피드백${fbCountText(feedbackCounts(doc)) ? html` <small>${fbCountText(feedbackCounts(doc))}</small>` : ""}</button>
        <button class="btn-line" id="arevise" title="이 확정본 내용을 작성 중인 제안서로 불러와 개정본(Rev+1)을 만듭니다">개정본 만들기</button>
        <button class="btn-dark" id="aprint">인쇄 / PDF</button>
      </div></div>
      <div class="wrap">${raw(sheetsHTML(m, archCtx(slug)))}</div>`);
  $("#aback").onclick = () => (location.hash = "#/proposals");
  $("#aprint").onclick = () => window.print();
  $("#arevise").onclick = () => reviseFrom(m);
  $("#afeedback").onclick = () => openFeedback(slug, doc, m, archCtx(slug).img, (counts) => {
    const b = $("#afeedback");
    if (b) b.innerHTML = "고객 피드백" + (fbCountText(counts) ? ` <small>${esc(fbCountText(counts))}</small>` : "");
    const row = (App.archList || []).find((x) => x.slug === slug);
    if (row) row.feedback = counts;                         // 보관함 목록 숫자도 맞춘다
  });
}

const feedbackCounts = (doc) => {
  const out = {};
  Object.values(doc.feedback || {}).forEach((f) => { if (f && f.status) out[f.status] = (out[f.status] || 0) + 1; });
  return out;
};

// 확정본을 작성 중인 제안서로 불러와 같은 번호의 다음 Rev로 고칠 수 있게 한다
async function reviseFrom(m) {
  if (App.cart.length && !(await confirmDialog({ title: "확정본을 작성 중인 제안서로 불러올까요?", body: "지금 작성 중인 제안서(담긴 시편·제목·코멘트)가 이 확정본 내용으로 바뀝니다.", ok: "불러오기" }))) return;
  const cart = [], gone = [], comments = {};
  m.items.forEach((it) => {
    const p = byId(it.pattern.id);
    if (it.pageComment) comments[it.pattern.id + "::all"] = it.pageComment;
    it.variations.forEach((v) => {
      if (p && (p.variations || []).some((x) => x.id === v.id)) cart.push({ pid: it.pattern.id, vid: v.id });
      else gone.push(`${it.pattern.code} ${v.name}`);
      if (v.comment) comments[it.pattern.id + "::" + v.id] = v.comment;
    });
  });
  App.cart = cart;
  Object.assign(App.prop, {
    title: m.title, client: m.client, by: m.by, date: todayLocal(), docNo: m.docNo,
    rev: String((Number(m.rev) || 0) + 1), showComments: m.showComments, comments, confirmed: null,
    layout: layoutOf(m), fields: fieldsOf(m),
  });
  delete App.prop.confirmedDocNo;
  saveLS();
  location.hash = "#/proposal";
  toast(gone.length ? `개정본으로 불러왔습니다 · 아카이브에 없는 컬러 ${gone.length}개는 빠졌어요` : `개정본 Rev.${App.prop.rev}로 불러왔습니다`);
}

/* ---------------- cart bar ---------------- */
function pruneCart() {
  if (App.loadErrors && App.loadErrors.length) return;
  const before = App.cart.length;
  App.cart = App.cart.filter((c) => {
    const p = byId(c.pid);
    return p && (p.variations || []).some((v) => v.id === c.vid);
  });
  if (App.cart.length !== before) saveLS();
}

export function renderCart() {
  pruneCart();
  const bar = $("#cartbar");
  $("#cartbtn-n").textContent = App.cart.length;
  const onCatalog = !location.hash || location.hash === "#";
  if (!App.cart.length || !onCatalog) { bar.className = "cartbar"; bar.innerHTML = ""; return; }
  const items = cartItems();
  bar.className = "cartbar show";
  bar.innerHTML = String(html`<div class="cartbar-in">
      <div class="cart-count">선택 <b>${App.cart.length}</b>종</div>
      <div class="cart-thumbs">${items.slice(0, 4).map(({ p, v }) => (v.images && v.images.length ? html`<img src="${imgUrl(p.id, v.images[0])}" alt="">` : ""))}</div>
      <button class="btn-ghost2" id="clearcart">비우기</button>
      <button class="btn-light" id="mkprop">제안서 만들기</button></div>`);
  // 한 번 누르면 담은 컬러 · 문서번호 · Rev 가 다 사라지고 되돌릴 방법이 없었다(바로 옆이 [제안서 만들기]) → 한 번 묻는다
  $("#clearcart").onclick = async () => {
    const n = App.cart.length;
    const rev = App.prop && App.prop.docNo && Number(App.prop.rev) > 0 ? `\n불러온 개정본(${App.prop.docNo} Rev.${App.prop.rev || 0})의 문서번호도 함께 비워집니다.` : "";
    if (!(await confirmDialog({ title: "담은 컬러를 비울까요?", body: `제안서에 담은 컬러 ${n}개가 모두 빠집니다.${rev}`, ok: "비우기", danger: true }))) return;
    App.cart = []; resetPropIdentity(); saveLS(); renderCart(); rerender();
  };
  $("#mkprop").onclick = () => (location.hash = "#/proposal");
}

/* ---------------- 순서 레일 ----------------
 * 모달 대신 시트 옆에 사진 목록을 상시 둔다(보면서 고친다). 넓은 화면 sticky · 중간은 서랍 · 좁으면 전체 화면.
 * 인쇄에서는 .order-rail 을 숨긴다(시트 안에는 아무것도 넣지 않는다).
 */
function railThumb(p, vid, cls) {
  const v = p && (p.variations || []).find((x) => x.id === vid);
  const n = v && v.images && v.images.length ? v.images[0] : "";
  return n ? `<img class="${cls}" src="${imgUrl(p.id, n)}" alt="" loading="lazy">` : `<span class="${cls} or-no"></span>`;
}

function railRowsHTML() {
  const groups = groupOrder(App.cart);
  if (!groups.length) return `<p class="or-empty">담긴 시편이 없습니다.</p>`;
  return groups.map((g, gi) => {
    const p = byId(g.pid);
    const code = (p && p.pattern.code) || g.pid;
    const cols = g.vids.map((vid, ci) => {
      const v = p && (p.variations || []).find((x) => x.id === vid);
      const nm = v ? (v.colorName || v.colorCode || vid) : vid;
      return `<div class="or-col" data-kind="col" data-pid="${g.pid}" data-vid="${vid}" data-index="${ci}">
          <button type="button" class="or-grip" data-grip="col" aria-label="${esc(nm)} 손잡이">⠿</button>
          ${railThumb(p, vid, "or-th or-th-sm")}
          <span class="or-nm">${esc(nm)}</span>
          <button type="button" class="or-more" data-more="col" aria-label="${esc(nm)} 더보기">⋯</button>
        </div>`;
    }).join("");
    return `<div class="or-pat" data-kind="pat" data-pid="${g.pid}" data-index="${gi}">
        <div class="or-head">
          <button type="button" class="or-grip" data-grip="pat" aria-label="${esc(code)} 손잡이">⠿</button>
          ${railThumb(p, g.vids[0], "or-th")}
          <b class="or-code">${esc(code)}</b>
          <span class="or-page" data-page-for="${g.pid}"></span>
          <span class="or-n">${g.vids.length}색</span>
          <button type="button" class="or-more" data-more="pat" aria-label="${esc(code)} 더보기">⋯</button>
        </div>
        ${cols}
      </div>`;
  }).join("");
}

function railHTML() {
  const groups = groupOrder(App.cart);
  return `<div class="or-top">
      <span class="or-title">순서<small>${groups.length}개 패턴 · 자동 저장</small></span>
      <button type="button" class="or-close" id="or-close" aria-label="순서 닫기">✕</button>
      <select id="or-sort" aria-label="순서 정렬">
        <option value="">정렬…</option>
        <option value="code">코드순</option>
        <option value="proj">대표 제안차종→코드순</option>
      </select>
    </div>
    <div class="or-undo" id="or-undo">${orderHistory.canUndo() ? `방금 순서 변경 · <button type="button" id="or-undo-btn">되돌리기</button>` : ""}</div>
    <div class="or-list" id="or-list">${railRowsHTML()}</div>`;
}

function toggleRail() {
  railOpen = !railOpen;
  try { localStorage.setItem("rdp.orderRail", railOpen ? "1" : "0"); } catch (e) {}
  renderProposal();
  const btn = $("#porder");
  if (btn) btn.setAttribute("aria-expanded", String(railOpen));
}

/* 순서를 바꿀 때 화면이 맨 위로 튀지 않게, 보고 있던 위치(페이지·레일)를 기억했다가 되돌린다 */
function renderKeepView() {
  const y = window.scrollY;
  const railEl = document.getElementById("order-rail");
  const railTop = railEl ? railEl.scrollTop : 0;
  const active = document.activeElement;
  const key = active && active.dataset ? active.dataset.k || active.dataset.grip || "" : "";

  renderProposal();

  const restore = () => {
    const r2 = document.getElementById("order-rail");
    if (r2) r2.scrollTop = railTop;
    window.scrollTo({ top: y, behavior: "instant" });
  };
  // 다시 그린 직후에는 높이가 아직 확정되지 않아 scrollTo 가 위로 잘린다.
  //  → 즉시 · 다음 프레임 · 잠깐 뒤(이미지 로드) 세 번 시도한다.
  restore();
  requestAnimationFrame(restore);
  setTimeout(restore, 60);
  setTimeout(restore, 240);

  // 손잡이 초점도 되돌린다(키보드로 이어서 옮길 수 있게)
  if (key) {
    const again = document.querySelector(`.or-grip[data-grip="${CSS.escape(key)}"]`);
    if (again) again.focus({ preventScroll: true });
  }
}

/* 순서만 바뀌었을 때는 페이지를 다시 그리지 않고 DOM 노드만 옮긴다.
   다시 그리면(innerHTML) 스크롤이 0 이 되고 이미지도 다시 물어오기 때문에, 아래쪽 항목을 고칠 때마다
   화면이 튀었다. 시트 내용은 순서와 무관하므로 노드를 재배치하는 것만으로 충분하다. */
function applyOrderInPlace() {
  const groups = groupOrder(App.cart);
  const sheets = document.querySelector(".sheets");
  const list = document.querySelector("#or-list");
  if (!sheets || !list || sheets.classList.contains("is-board")) { renderKeepView(); return; }   // 보드는 칸이 쪽을 넘나들어 다시 그린다

  // 큰 시트를 위아래로 옮기면 브라우저의 '스크롤 앵커링'이 화면을 다른 곳으로 옮긴다(5200 → 1920 실측).
  // 노드를 옮기는 동안 앵커링을 끄고, 끝난 뒤 보던 위치로 되돌린다.
  const y = window.scrollY;
  const root = document.documentElement;
  root.style.overflowAnchor = "none";

  groups.forEach((g) => {
    const pid = CSS.escape(g.pid);
    Array.from(sheets.querySelectorAll(`.sheet[data-pid="${pid}"]`)).forEach((el) => sheets.appendChild(el));   // 시트(패턴 페이지들) 순서
    const row = list.querySelector(`.or-pat[data-pid="${pid}"]`);
    if (!row) return;
    list.appendChild(row);                                                                                      // 레일 행 순서
    g.vids.forEach((vid) => {
      const c = row.querySelector(`.or-col[data-vid="${CSS.escape(vid)}"]`);
      if (c) row.appendChild(c);                                                                                // 컬러 행 순서
    });
  });

  // 끌어 놓을 자리(data-index)도 새 순서로 — 안 고치면 두 번째로 끌 때 옛 번호로 엉뚱한 자리에 들어갔다
  $$(".or-pat", list).forEach((row, gi) => {
    row.dataset.index = gi;
    $$(".or-col", row).forEach((c, ci) => { c.dataset.index = ci; });
  });

  // 쪽 번호 다시 계산
  $$("[data-page-for]", list).forEach((el) => {
    const i = pageIndexFor(el.dataset.pageFor);
    el.textContent = i >= 0 ? `${i + 1}쪽` : "";
  });
  root.style.overflowAnchor = "";
  window.scrollTo({ top: y, behavior: "instant" });
  requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));

  // 되돌리기 표시 갱신
  const undo = $("#or-undo");
  if (undo) undo.innerHTML = orderHistory.canUndo() ? `방금 순서 변경 · <button type="button" id="or-undo-btn">되돌리기</button>` : "";
  const undoBtn = $("#or-undo-btn");
  if (undoBtn) undoBtn.onclick = doUndo;
}

/** 순서를 바꾸는 모든 조작의 공통 통로 — 기록 → 적용 → 저장 → (다시 그리지 않고) 반영 */
function applyOrder(next) {
  // 손잡이를 눌렀다 그 자리에 놓는 등 순서가 그대로면 아무것도 하지 않는다('되돌리기'만 생기던 문제)
  const key = (cart) => cart.map((c) => `${c.pid}/${c.vid}`).join("|");
  if (key(next) === key(App.cart)) return;
  orderHistory.push(App.cart);
  App.cart = next;
  saveLS();
  applyOrderInPlace();
}

/** 되돌리기 — 항목 구성이 그대로면 DOM 만 옮긴다(스크롤 유지) */
function doUndo() {
  const prev = orderHistory.undo();
  if (!prev) return;
  const same = sameItems(prev, App.cart);
  App.cart = prev;
  saveLS();
  if (same && document.querySelector(".sheets")) applyOrderInPlace();
  else renderKeepView();      // 항목이 달라졌으면 전체를 다시 그린다
}

function bindRail() {
  const rail = $("#order-rail");
  if (!rail || rail.classList.contains("is-hidden")) return;

  // 쪽 번호 — 실제 시트 위치에서 계산(커버 제외)
  $$("[data-page-for]", rail).forEach((el) => {
    const i = pageIndexFor(el.dataset.pageFor);
    el.textContent = i >= 0 ? `${i + 1}쪽` : "";
  });

  // 행 클릭 → 그 시트로 스크롤 + 잠깐 테두리
  $$(".or-head, .or-col", rail).forEach((row) => {
    row.onclick = (e) => {
      if (e.target.closest(".or-more") || e.target.closest(".or-grip") || e.target.closest(".or-menu")) return;
      const pid = row.closest("[data-kind]")?.dataset.pid || row.dataset.pid;   // .or-head 는 부모에 있다
      const pg = document.querySelector(`.sheet[data-pid="${CSS.escape(pid)}"]`);
      if (!pg) return;
      pg.scrollIntoView({ block: "start", behavior: "smooth" });
      pg.classList.add("ord-flash");
      setTimeout(() => pg.classList.remove("ord-flash"), 1200);
    };
  });

  // ⋯ 메뉴 — 맨 위로 / 맨 아래로
  $$(".or-more", rail).forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      $$(".or-menu", rail).forEach((m) => m.remove());
      const row = btn.closest("[data-kind]");
      const isPat = row.dataset.kind === "pat";
      const menu = document.createElement("div");
      menu.className = "or-menu";
      menu.innerHTML = isPat
        ? `<button type="button" data-act="top">맨 위로</button><button type="button" data-act="bottom">맨 아래로</button>`
        : `<button type="button" data-act="ctop">맨 위로</button><button type="button" data-act="cbottom">맨 아래로</button>`;
      row.appendChild(menu);
      menu.querySelector('[data-act="top"]')?.addEventListener("click", () => applyOrder(movePatternTo(App.cart, row.dataset.pid, 0)));
      menu.querySelector('[data-act="bottom"]')?.addEventListener("click", () => applyOrder(movePatternTo(App.cart, row.dataset.pid, 999)));
      menu.querySelector('[data-act="ctop"]')?.addEventListener("click", () => applyOrder(moveColorTo(App.cart, row.dataset.pid, row.dataset.vid, 0)));
      menu.querySelector('[data-act="cbottom"]')?.addEventListener("click", () => applyOrder(moveColorTo(App.cart, row.dataset.pid, row.dataset.vid, 999)));
      setTimeout(() => {
        const close = () => { menu.remove(); document.removeEventListener("click", close); };
        document.addEventListener("click", close);
      }, 0);
    };
  });

  // 정렬
  const sel = $("#or-sort");
  if (sel) sel.onchange = () => {
    if (!sel.value) return;
    const keyOf = (pid) => {
      const p = byId(pid);
      const code = (p && p.pattern.code) || pid;
      return sel.value === "proj" ? `${(p && p.project) || ""} ${code}` : code;
    };
    applyOrder(sortPatterns(App.cart, keyOf));
  };

  bindRailDrag(rail);
  bindRailKeys();

  // 닫기(좁은 화면 서랍·전체 화면에서 필요)
  const closeBtn = $("#or-close");
  if (closeBtn) closeBtn.onclick = () => toggleRail();

  // 되돌리기
  const undoBtn = $("#or-undo-btn");
  if (undoBtn) undoBtn.onclick = doUndo;
}

/* 인쇄해도 레일이 나오지 않게 — 화면용 grid 래퍼도 인쇄에서는 블록으로 */

/* ---------------- 레일 드래그 · 키보드 ----------------
 * 손잡이(⠿)에서만 끌기 시작한다(Pointer Events). 행 본문을 밀면 그냥 스크롤된다.
 * 놓을 때 한 번만 반영해 시트를 한 번만 다시 그린다.
 * 키보드: 손잡이에 초점 → Space 로 집기 → ↑↓ 로 이동 → Space 로 놓기, Esc 로 되돌리기.
 */
/* 키보드 조작은 문서 캡처 단계에서 받는다 — 앱 전역 Esc(목차로 나가기)보다 먼저 잡아야 하기 때문 */
function bindRailKeys() {
  if (document._railKeysBound) return;
  document._railKeysBound = true;
  let grab = null;      // {pid, vid, kind}

  document.addEventListener("keydown", (e) => {
    const grip = e.target && e.target.closest ? e.target.closest(".or-grip") : null;
    if (!grip) {
      // 손잡이에 초점이 없어도, 좁은 화면에서 서랍이 열려 있으면 Esc 로 닫는다
      const ae = document.activeElement;
      const typing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
      // 열린 대화상자(확정 저장 등)·입력 중이면 그쪽 Esc 가 먼저다 — 여기서 막으면 대화상자가 안 닫혔다
      if (e.key === "Escape" && !typing && !document.querySelector("dialog[open]")
        && window.matchMedia("(max-width:1079px)").matches) {
        const rail = document.getElementById("order-rail");
        if (rail && !rail.classList.contains("is-hidden")) {
          e.preventDefault(); e.stopPropagation();
          toggleRail();
        }
      }
      return;
    }
    const row = grip.closest("[data-kind]");
    if (!row) return;
    const pid = row.dataset.pid, vid = row.dataset.vid, kind = row.dataset.kind;

    // 일부 환경(자동화·일부 IME)은 Space 를 key="" code="Space" 로 보낸다 — 둘 다 받는다
    const isSpace = e.key === " " || e.key === "Spacebar" || e.code === "Space";
    if (isSpace || e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      const order = (cart) => cart.map((c) => `${c.pid}/${c.vid}`).join("|");
      if (!grab) {
        grab = { pid, vid, kind, before: order(App.cart) };
        orderHistory.push(App.cart);           // Esc 로 되돌릴 수 있게 집을 때 한 번만 기록
        row.classList.add("is-dragging");
      } else {
        // 집었다가 그 자리에 놓았으면 집을 때 남긴 기록을 거둔다 — 바뀐 게 없는데 '되돌리기'가 생기지 않게(끌어 놓기와 같다)
        if (grab.before === order(App.cart)) orderHistory.undo();
        grab = null;
        row.classList.remove("is-dragging");
      }
      return;
    }
    if (!grab) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault(); e.stopPropagation();
      const d = e.key === "ArrowUp" ? -1 : 1;
      App.cart = kind === "pat" ? movePattern(App.cart, grab.pid, d) : moveColor(App.cart, grab.pid, grab.vid, d);
      App.cart = normalizeOrder(App.cart);
      saveLS(); applyOrderInPlace();
      const again = grab.kind === "pat"
        ? document.querySelector(`.or-pat[data-pid="${CSS.escape(grab.pid)}"] .or-head .or-grip`)
        : document.querySelector(`.or-col[data-pid="${CSS.escape(grab.pid)}"][data-vid="${CSS.escape(grab.vid)}"] .or-grip`);
      if (again) { again.focus({ preventScroll: true }); again.closest("[data-kind]").classList.add("is-dragging"); }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (grab) {                       // 집고 있으면 원래 자리로
        grab = null;
        const prev = orderHistory.undo();
        if (prev) { App.cart = prev; saveLS(); renderKeepView(); }
        return;
      }
      // 집고 있지 않으면 좁은 화면 서랍을 닫는다(넓은 화면은 툴바 토글이 보인다)
      if (window.matchMedia("(max-width:1079px)").matches) toggleRail();
    }
  }, true);
}

function bindRailDrag(rail) {
  let drag = null;

  const idxOf = (el) => Number(el?.dataset?.index ?? -1);
  const dropIndex = (e, kind) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const row = el && el.closest(kind === "pat" ? ".or-pat" : ".or-pat");
    if (!row) return null;
    if (kind === "col" && row.dataset.pid !== drag.pid) return null;   // 컬러는 패턴 밖으로 못 나간다
    const target = el.closest(".or-col");
    // 컬러를 자기 패턴의 머리줄(컬러 줄이 아닌 곳)에 놓으면 맨 위로 — 예전에는 패턴 번호(몇 번째 패턴)를
    // 컬러 자리로 써서 엉뚱한 자리로 갔다
    const idx = kind === "pat" ? idxOf(row) : target && target.dataset.pid === drag.pid ? idxOf(target) : 0;
    return { idx, row };
  };

  $$(".or-grip", rail).forEach((grip) => {
    const row = grip.closest("[data-kind]");
    const kind = row.dataset.kind;

    grip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      drag = { pid: row.dataset.pid, vid: row.dataset.vid, kind, el: row };
      row.classList.add("is-dragging");
      grip.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });

    grip.addEventListener("pointermove", (e) => {
      if (!drag) return;
      $$(".or-drop", rail).forEach((x) => x.classList.remove("or-drop"));
      const hit = dropIndex(e, kind);
      if (hit && hit.row) hit.row.classList.add("or-drop");
      drag.hit = hit;
    });

    grip.addEventListener("pointerup", (e) => {
      if (!drag) return;
      const { pid, vid } = drag;
      const hit = drag.hit || dropIndex(e, kind);
      row.classList.remove("is-dragging");
      $$(".or-drop", rail).forEach((x) => x.classList.remove("or-drop"));
      drag = null;
      if (!hit || hit.idx < 0) return;
      if (kind === "pat") applyOrder(movePatternTo(App.cart, pid, hit.idx));
      else applyOrder(moveColorTo(App.cart, pid, vid, hit.idx));
      const again = kind === "pat"
        ? document.querySelector(`.or-pat[data-pid="${CSS.escape(pid)}"] .or-head .or-grip`)
        : document.querySelector(`.or-col[data-pid="${CSS.escape(pid)}"][data-vid="${CSS.escape(vid)}"] .or-grip`);
      if (again) again.focus({ preventScroll: true });   // 옮긴 그 줄의 손잡이로(예전에는 맨 첫 손잡이로 갔다)
    });

    grip.addEventListener("pointercancel", () => {
      if (!drag) return;
      drag.el.classList.remove("is-dragging");
      $$(".or-drop", rail).forEach((x) => x.classList.remove("or-drop"));
      drag = null;
    });

  });
}
