/* RDP 시편 아카이브 — 별색 마스터 대화상자 (여러 잉크를 미리 섞어 만든 잉크)
 *
 * 배합 탭 잉크 태그 줄의 [별색 마스터]가 연다. 별색마다
 *   · 이름 — 배합표에 적는 이름(예: ABC(8:2)). 잉크 이름 · 약칭 · 별칭 · 회사 DB 칸 이름과 겹칠 수 없다
 *   · 재료 — 잉크와 비율 2~12가지(80 : 20 과 8 : 2 는 같다). 약칭 · 별칭으로 적어도 정식명으로 저장한다
 *   · 색 — 섞은 별색을 잰 SCI 은폐 도막 L a b (선택). 없으면 색상칩은 재료 비율로 나눈 원
 *   · 메모
 * 를 적는다. 등록한 별색은 잉크 태그 '별색' 묶음에 나오고, 배합표에는 잉크처럼 한 칸(g)으로 적는다.
 * 예상색은 이 비율대로 재료 잉크로 나눠 계산하고(서버 expand_spots), 회사 DB에는 별색 칸이 없다.
 * 저장은 잉크 마스터와 같은 길(PUT /api/lab/library — 백업 · 동시 저장 확인 · 서버 검사).
 * 검사 규칙은 spot-rules.js 의 prepareSpots(테스트 있음).
 */
import { $, App, apiGet, apiPut, confirmDialog, esc, firstSaver, toast } from "./core.js";
import { inkInfo, inkPool, inkShort, isClearInk, isSpotInk, labToCss, loadInkCatalog, spotDotHtml } from "./detail.js";
import { ICON } from "./icons.js";
import { ADDITIVE_KINDS, parseLabTriple } from "./ink-rules.js";
import { fmtPct } from "./mix-rules.js";
import { SPOT_MAX_PARTS, fmtParts, parseParts, prepareSpots, sameSpots, spotKey, spotUsage } from "./spot-rules.js";

const n1 = (x) => Number(x).toFixed(1);
const labOf = (color) => (color && Array.isArray(color.sci) ? color.sci.map(n1).join(" ") : "");
const blankComp = () => ({ ink: "", parts: "" });
const blankRow = () => ({ name0: "", name: "", note: "", comps: [blankComp(), blankComp()], color0: undefined, lab0: "", labText: "" });
/** 아무것도 안 적은 새 별색 — 저장할 때 건너뛴다 */
const isBlank = (r) => !r.name0 && !r.name.trim() && !r.labText.trim() && !r.note.trim()
  && r.comps.every((c) => !c.ink.trim() && !String(c.parts).trim());

/** 재료 잉크 색상칩 — 마스터 색 · 투명(체크무늬) · 색 모름(빈 동그라미) */
function inkDot(name) {
  const t = String(name || "").trim();
  const i = t ? inkInfo(t) : null;
  const sw = i && i.swatches.sci;
  const title = !t ? "" : i ? `${i.name}${i.vendor ? ` · ${i.vendor}` : ""}${sw ? "" : isClearInk(t) ? " · 투명" : " · 색(LAB) 없음"}`
    : isSpotInk(t) ? `${t} — 별색은 재료로 넣을 수 없어요` : `${t} — 공통 잉크 목록에 없는 이름 (그대로 저장돼요 · 예상색 계산은 등록해야 돼요)`;
  const dot = sw ? `<i class="labsw" style="background:${esc(sw.hex)}"></i>` : isClearInk(t) ? '<i class="labsw clear"></i>' : '<i class="labsw none"></i>';
  return `<span class="sm-cdot" title="${esc(title)}">${dot}</span>`;
}

/** 재료 몫(%) — 비율을 아직 안 적었거나 틀린 재료는 null */
function shares(r) {
  const vals = r.comps.map((c) => parseParts(c.parts).value || 0);
  const tot = vals.reduce((a, b) => a + b, 0);
  return vals.map((v) => (tot && v ? v / tot * 100 : null));
}

/**
 * 별색 마스터 열기.
 * @param opt.onSaved 저장한 뒤(잉크 목록을 새로 읽은 다음) 부른다 — 배합 탭을 다시 그린다
 */
export async function openSpotMaster({ onSaved } = {}) {
  let dlg = $("#spot-master-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "spot-master-dlg";
    document.body.appendChild(dlg);
  }
  dlg.className = "ink-master spot-master";
  dlg.setAttribute("aria-labelledby", "sm-title");
  const back = dlg.open ? null : document.activeElement;
  dlg.innerHTML = `<div class="im-body"><h3 id="sm-title">별색 마스터</h3><p class="im-hint">컬러연구소 라이브러리를 읽는 중…</p></div>`;
  dlg.oncancel = null;
  if (!dlg.open) dlg.showModal();
  dlg.onclose = () => { if (back && back.isConnected) back.focus({ preventScroll: true }); };

  let lib;
  try {
    await loadInkCatalog().catch(() => {});      // 재료 색 · 이름 풀이를 저장된 그대로
    lib = (await apiGet("/api/lab/library")).library || {};
  } catch (e) {
    dlg.innerHTML = `<div class="im-body"><h3 id="sm-title">별색 마스터</h3>
      <p class="im-err" role="alert">컬러연구소 라이브러리를 읽지 못했어요 — ${esc(e.message || "")}</p>
      <div class="im-actions"><span class="grow"></span><button type="button" class="btn-line" id="sm-cancel">닫기</button></div></div>`;
    $("#sm-cancel", dlg).onclick = () => dlg.close();
    return;
  }
  const rev = lib.updatedAt || "";
  const saved = Array.isArray(lib.spots) ? lib.spots : [];
  const use = spotUsage(App.patterns, saved.map((s) => s.name));
  const rows = saved.map((s) => ({
    name0: s.name, name: s.name, note: s.note || "", color0: s.color, lab0: labOf(s.color), labText: labOf(s.color),
    comps: (s.components || []).map((c) => ({ ink: inkShort(c.ink), parts: fmtParts(c.parts) })),
  }));
  if (!rows.length) rows.push(blankRow());       // 처음이면 빈 칸 하나 — 적지 않으면 저장할 때 건너뛴다
  let dirty = false;
  const label = (r) => r.name.trim() || "새 별색";

  // 재료 이름 후보 — 공통 잉크(신나 · 경화제 빼고) 이름 · 약칭 · 별칭 + 아카이브 배합에 쓴 잉크(별색 빼고)
  const cat = App.inkCatalog || {};
  const names = new Set();
  (cat.inks || []).filter((i) => !ADDITIVE_KINDS.includes(i.kind)).forEach((i) => [i.short_name, i.name, ...(i.aliases || [])].forEach((n) => n && names.add(n)));
  inkPool().filter((n) => !isSpotInk(n)).forEach((n) => names.add(inkShort(n)));

  const headDot = (r) => {
    const pv = parseLabTriple(r.labText);
    const css = pv.value ? labToCss({ L: pv.value[0], a: pv.value[1], b: pv.value[2] }) : "";
    return spotDotHtml(css, r.comps.map((c) => ({ ink: c.ink.trim(), parts: parseParts(c.parts).value || 0 })), "big");
  };
  const barHtml = (r) => {
    const sh = shares(r);
    return r.comps.map((c, j) => {
      if (!sh[j]) return "";
      const i = inkInfo(c.ink.trim());
      const sw = i && i.swatches.sci;
      const cls = sw ? "" : isClearInk(c.ink.trim()) ? " clear" : " none";
      return `<i class="sm-seg${cls}" style="width:${sh[j].toFixed(2)}%${sw ? `;background:${esc(sw.hex)}` : ""}" title="${esc(c.ink.trim() || "재료")} ${fmtPct(sh[j])}%"></i>`;
    }).join("");
  };
  const compHtml = (r, i, c, j) => {
    const p = parseParts(c.parts);
    const pct = shares(r)[j];
    return `<div class="sm-comp">
      <span data-smcdot="${i}:${j}">${inkDot(c.ink)}</span>
      <input class="sm-ink" data-smf="ink" data-smi="${i}" data-smj="${j}" value="${esc(c.ink)}" list="sm-inks" placeholder="재료 잉크 (예: CL)" maxlength="80" autocomplete="off" aria-label="${esc(label(r))} 재료 ${j + 1} 잉크">
      <input class="sm-parts${p.bad ? " bad" : ""}" data-smf="parts" data-smi="${i}" data-smj="${j}" value="${esc(c.parts)}" placeholder="비율" inputmode="decimal" autocomplete="off" aria-label="${esc(label(r))} 재료 ${j + 1} 비율" title="${esc(p.bad || "비율 — 80 · 80% · 8 모두 됩니다 (80 : 20 과 8 : 2 는 같아요)")}">
      <span class="sm-pct" data-smpct="${i}:${j}">${pct ? `${fmtPct(pct)}%` : ""}</span>
      <button type="button" class="sm-x" data-smx="${i}:${j}" aria-label="${esc(label(r))} 재료 ${j + 1} 빼기" title="이 재료 빼기">${ICON.close}</button>
    </div>`;
  };
  const cardHtml = (r, i) => {
    const n = r.name0 ? use.get(spotKey(r.name0)) || 0 : 0;
    const pv = parseLabTriple(r.labText);
    const css = pv.value ? labToCss({ L: pv.value[0], a: pv.value[1], b: pv.value[2] }) : "";
    return `<section class="sm-card" data-smrow="${i}">
      <div class="sm-head">
        <span class="sm-dot" data-smdot="${i}" title="잰 색이 없으면 재료 비율로 나눈 원">${headDot(r)}</span>
        <input class="sm-name" data-smf="name" data-smi="${i}" value="${esc(r.name)}" placeholder="별색 이름 (예: ABC(8:2))" maxlength="80" autocomplete="off" aria-label="별색 이름">
        ${r.name0 ? (n ? `<small class="sm-use" title="이 이름으로 g을 적은 배합 줄 — 이름을 바꾸거나 지우면 그 배합은 별색 마스터와 이어지지 않아요">배합 ${n}줄에 사용</small>` : "") : '<em class="im-tag">새 별색</em>'}
        <span class="grow"></span>
        <button type="button" class="mini-btn danger" data-smdel="${i}" aria-label="${esc(label(r))} 지우기">지우기</button>
      </div>
      <div class="sm-comps" role="group" aria-label="${esc(label(r))} 재료 · 비율">${r.comps.map((c, j) => compHtml(r, i, c, j)).join("")}</div>
      <div class="sm-bar" data-smbar="${i}" aria-hidden="true">${barHtml(r)}</div>
      <div class="sm-foot">
        <button type="button" class="mini-btn" data-smadd="${i}"${r.comps.length >= SPOT_MAX_PARTS ? " disabled" : ""}>+ 재료</button>
        <label class="sm-lab"><span>색 · SCI 은폐 도막</span><i class="labsw${css ? "" : " none"}" data-smsw="${i}"${css ? ` style="background:${esc(css)}"` : ""}></i>
          <input data-smf="lab" data-smi="${i}" value="${esc(r.labText)}" placeholder="L a b (선택)" inputmode="decimal" autocomplete="off"${pv.bad ? ' class="bad"' : ""} aria-label="${esc(label(r))} 색 SCI 은폐 도막 L a b" title="섞은 별색을 꾸덕하게 발라 잰 SCI L a b (예: 62.1 38.0 9.5)"></label>
        <label class="sm-note"><span>메모</span><input data-smf="note" data-smi="${i}" value="${esc(r.note)}" placeholder="선택" maxlength="200" autocomplete="off" aria-label="${esc(label(r))} 메모"></label>
      </div>
    </section>`;
  };

  dlg.innerHTML = `<div class="im-body">
      <div class="im-top"><h3 id="sm-title">별색 마스터 <small>여러 잉크를 섞어 만든 잉크</small></h3></div>
      <p class="im-hint">미리 섞어 쓰는 별색을 <b>이름</b>과 <b>재료 비율</b>로 등록해요 — 예: ABC(8:2) = CL 80 : ABC 20 (8 : 2 로 적어도 같아요).
        등록한 별색은 배합 탭 잉크 태그의 <b>별색</b> 묶음에 나오고, 배합표에는 잉크처럼 한 칸으로 g을 적어요.
        예상색은 이 비율대로 재료 잉크로 나눠 계산합니다. 회사 DB에는 별색 칸이 없어, 별색이 든 배합은 DB로 보내기가 멈춰요.
        저장하면 컬러연구소 라이브러리(공통 잉크 마스터)에 들어갑니다.</p>
      <div class="sm-list" id="sm-list"></div>
      <datalist id="sm-inks">${[...names].sort((a, b) => a.localeCompare(b)).map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
      <p class="im-err" id="sm-err" role="alert" hidden></p>
      <div class="im-actions">
        <button type="button" class="btn-line" id="sm-add">+ 별색 추가</button>
        <span class="grow"></span>
        <button type="button" class="btn-line" id="sm-cancel">닫기</button>
        <button type="button" class="btn-dark" id="sm-save">저장</button>
      </div>
    </div>`;

  const list = $("#sm-list", dlg);
  const err = $("#sm-err", dlg);
  const showErr = (msg) => { err.textContent = msg; err.hidden = !msg; };
  const render = () => {
    list.innerHTML = rows.length ? rows.map(cardHtml).join("")
      : '<p class="im-none">등록한 별색이 없어요 — [+ 별색 추가]로 이름과 재료 비율을 적어 주세요.</p>';
  };
  const focusAt = (sel) => { const el = $(sel, list); if (el) { el.scrollIntoView({ block: "nearest" }); el.focus(); } };
  const refreshCard = (i) => {          // 재료 몫 · 막대 · 칩만 새로(입력칸은 그대로 — 초점이 안 끊긴다)
    const r = rows[i];
    const sh = shares(r);
    r.comps.forEach((c, j) => {
      const pct = $(`[data-smpct="${i}:${j}"]`, list);
      if (pct) pct.textContent = sh[j] ? `${fmtPct(sh[j])}%` : "";
    });
    const bar = $(`[data-smbar="${i}"]`, list);
    if (bar) bar.innerHTML = barHtml(r);
    const dot = $(`[data-smdot="${i}"]`, list);
    if (dot) dot.innerHTML = headDot(r);
  };
  render();

  list.addEventListener("input", (e) => {
    const el = e.target, i = Number(el.dataset.smi), r = rows[i];
    if (!r || !el.dataset.smf) return;
    dirty = true;
    const j = Number(el.dataset.smj);
    switch (el.dataset.smf) {
      case "name": r.name = el.value; break;
      case "note": r.note = el.value; break;
      case "ink": {
        r.comps[j].ink = el.value;
        const d = $(`[data-smcdot="${i}:${j}"]`, list);
        if (d) d.innerHTML = inkDot(el.value);
        refreshCard(i);
        break;
      }
      case "parts": {
        r.comps[j].parts = el.value;
        const p = parseParts(el.value);
        el.classList.toggle("bad", !!p.bad);
        el.title = p.bad || "비율 — 80 · 80% · 8 모두 됩니다 (80 : 20 과 8 : 2 는 같아요)";
        refreshCard(i);
        break;
      }
      case "lab": {
        r.labText = el.value;
        const pv = parseLabTriple(el.value);
        el.classList.toggle("bad", !!pv.bad);
        const sw = $(`[data-smsw="${i}"]`, list);
        const css = pv.value ? labToCss({ L: pv.value[0], a: pv.value[1], b: pv.value[2] }) : "";
        if (sw) { sw.style.background = css; sw.classList.toggle("none", !css); }
        refreshCard(i);
        break;
      }
      default:
    }
  });
  // Enter — 재료 잉크 → 그 비율 → 다음 재료(마지막이면 재료 한 줄 더). 한글 조합 중에는 넘기지 않는다
  list.addEventListener("keydown", (e) => {
    const el = e.target;
    if (e.key !== "Enter" || e.isComposing || !el.dataset || !el.dataset.smf) return;
    const i = Number(el.dataset.smi), j = Number(el.dataset.smj), r = rows[i];
    if (!r) return;
    if (el.dataset.smf === "name") { e.preventDefault(); focusAt(`[data-smf="ink"][data-smi="${i}"][data-smj="0"]`); }
    else if (el.dataset.smf === "ink") { e.preventDefault(); focusAt(`[data-smf="parts"][data-smi="${i}"][data-smj="${j}"]`); }
    else if (el.dataset.smf === "parts") {
      e.preventDefault();
      if (j + 1 < r.comps.length) focusAt(`[data-smf="ink"][data-smi="${i}"][data-smj="${j + 1}"]`);
      else if (r.comps.length < SPOT_MAX_PARTS && String(r.comps[j].ink).trim()) {
        r.comps.push(blankComp());
        dirty = true;
        render();
        focusAt(`[data-smf="ink"][data-smi="${i}"][data-smj="${j + 1}"]`);
      }
    }
  });
  list.addEventListener("click", (e) => {
    const add = e.target.closest("[data-smadd]"), x = e.target.closest("[data-smx]"), del = e.target.closest("[data-smdel]");
    if (add) {
      const i = Number(add.dataset.smadd), r = rows[i];
      if (!r || r.comps.length >= SPOT_MAX_PARTS) return;
      r.comps.push(blankComp());
      dirty = true;
      render();
      focusAt(`[data-smf="ink"][data-smi="${i}"][data-smj="${r.comps.length - 1}"]`);
    } else if (x) {
      const [i, j] = x.dataset.smx.split(":").map(Number), r = rows[i];
      if (!r) return;
      if (r.comps.length > 1) r.comps.splice(j, 1); else r.comps[0] = blankComp();
      dirty = true;
      render();
      focusAt(`[data-smf="ink"][data-smi="${i}"][data-smj="${Math.min(j, r.comps.length - 1)}"]`);
    } else if (del) {
      const i = Number(del.dataset.smdel);
      if (!rows[i]) return;
      rows.splice(i, 1);
      dirty = true;
      render();
      if (rows.length) focusAt(`[data-smdel="${Math.min(i, rows.length - 1)}"]`);
      else $("#sm-add", dlg).focus();
    }
  });
  $("#sm-add", dlg).onclick = () => {
    rows.push(blankRow());
    dirty = true;
    render();
    focusAt(`[data-smf="name"][data-smi="${rows.length - 1}"]`);
  };

  const close = async () => {
    if (dirty && !(await confirmDialog({ title: "저장하지 않고 닫을까요?", body: "별색 마스터에 적은 내용이 사라집니다.", ok: "닫기", danger: true }))) return;
    dlg.close();
  };
  $("#sm-cancel", dlg).onclick = close;
  dlg.oncancel = (e) => { e.preventDefault(); close(); };   // Esc — 적은 것이 있으면 묻는다

  $("#sm-save", dlg).onclick = async () => {
    showErr("");
    const lookup = cat.lookup || {};
    const kinds = new Map((cat.inks || []).map((i) => [i.name, i.kind || ""]));
    const filled = rows.filter((r) => !isBlank(r));
    const { spots, errors } = prepareSpots(filled.map((r) => ({ ...r, lab: parseLabTriple(r.labText) })), {
      resolve: (n) => lookup[spotKey(n)] || "",
      kindOf: (n) => (ADDITIVE_KINDS.includes(kinds.get(n)) ? kinds.get(n) : ""),
      dbCodes: cat.db_codes || [],
    });
    if (errors.length) { showErr(errors.join(" · ")); return; }
    if (sameSpots(spots, saved)) { dirty = false; dlg.close(); toast("바뀐 것이 없어요"); return; }
    // 배합에 쓴 별색을 지우거나 이름을 바꾸면 — 배합에 적힌 이름은 그대로 남고 별색 마스터와 이어지지 않는다
    const used = (n) => use.get(spotKey(n)) || 0;
    const kept = new Set(filled.filter((r) => r.name0).map((r) => spotKey(r.name0)));
    const warn = [
      ...saved.filter((s) => !kept.has(spotKey(s.name)) && used(s.name)).map((s) => `${s.name} 지움 (배합 ${used(s.name)}줄)`),
      ...filled.filter((r) => r.name0 && spotKey(r.name0) !== spotKey(r.name) && used(r.name0)).map((r) => `${r.name0} → ${r.name.trim()} (배합 ${used(r.name0)}줄)`),
    ];
    if (warn.length && !(await confirmDialog({
      title: "배합에 쓴 별색이에요",
      body: `${warn.join(", ")} — 배합에 적힌 이름은 그대로 남지만 별색 마스터와 이어지지 않아요(재료 비율 · 색을 모르는 잉크가 됩니다).`,
      ok: "그래도 저장", danger: true,
    }))) return;
    const doc = JSON.parse(JSON.stringify(lib));
    doc.spots = spots;
    delete doc.updatedAt;
    const btn = $("#sm-save", dlg);
    btn.disabled = true;
    btn.textContent = "저장 중…";
    try {
      await apiPut("/api/lab/library", doc, rev);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "저장";
      if (e.status === 409) {
        err.hidden = false;
        const by = firstSaver(e);
        err.innerHTML = `그사이 ${by ? `${esc(by)}님이` : "컬러연구소에서"} 라이브러리를 바꿨어요 — <button type="button" class="mini-btn" id="sm-reload">다시 불러오기</button> 를 누르고 다시 적어 주세요.`;
        $("#sm-reload", dlg).onclick = () => { dirty = false; openSpotMaster({ onSaved }); };
      } else showErr(`저장하지 못했어요 — ${e.message || "다시 시도해 주세요"}`);
      return;
    }
    dirty = false;
    await loadInkCatalog().catch(() => {});      // 못 읽으면 배합 탭 잉크 줄이 오류와 [다시 불러오기]를 보여 준다
    dlg.close();
    toast(`별색 마스터를 저장했어요 — 별색 ${spots.length}개`, 2200);
    if (onSaved) onSaved();
  };
  // 처음(등록한 별색이 없을 때)이면 빈 칸의 이름에 바로 적을 수 있게
  if (!saved.length) focusAt('[data-smf="name"][data-smi="0"]');
}
