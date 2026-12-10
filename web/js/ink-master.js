/* RDP 시편 아카이브 — 잉크 마스터 대화상자 (업체 · 종류 · 색)
 *
 * 배합 탭 잉크 태그 줄의 [잉크 마스터] · 업체 미지정 묶음의 [업체 정하기]가 연다.
 * 컬러연구소 라이브러리(아카이브와 컬러연구소가 함께 쓰는 공통 잉크 마스터)의 잉크마다
 *   · 업체 — 정하면 잉크 태그 · 배합표 잉크 열이 업체별로 묶인다
 *   · 종류 — 유색 잉크 · 투명 잉크 · 신나 · 경화제. 투명 잉크 · 신나 · 경화제는 색값이 없다(투명으로 계산)
 *   · 색 — SCI 은폐 도막 L a b. 측정값이 아직 없는 잉크만 여기서 적고, 있는 값(분광 · SCE 포함)은 컬러연구소에서 고친다
 * 를 한 화면에서 적는다. 아카이브에만 있던 잉크(컬러연구소 미등록)는 무엇이든 적으면 새로 등록된다.
 * 저장은 컬러연구소와 같은 길(PUT /api/lab/library — 백업 · 동시 저장 확인 · 서버 검사)로 간다.
 * 바꾸는 규칙은 ink-rules.js 의 applyMasterRows(테스트 있음).
 */
import { $, $$, App, apiGet, apiPut, confirmDialog, esc, firstSaver, toast } from "./core.js";
import { inkInfo, inkLabel, inkPool, isSpotInk, labToCss, loadInkCatalog, spotInfo } from "./detail.js";
import { ADDITIVE_KINDS, MASTER_KINDS, applyMasterRows, masterKind, parseLabTriple, sortAdditives } from "./ink-rules.js";

// 잉크 자체를 잰 값 — 투명 종류로 바꾸면 서버가 지운다(바탕 카드값은 기본값이라 세지 않는다)
const OWN_MEAS = ["solid", "on_white", "on_black"];
const hasMeas = (ink) => !!(ink && ink.cal && OWN_MEAS.some((k) => ink.cal[k] && Object.keys(ink.cal[k]).length));
const n1 = (x) => Number(x).toFixed(1);

/**
 * 잉크 마스터 열기.
 * @param opt.onlyMissing 업체를 안 정한 줄만 보기로 시작
 * @param opt.onSaved     저장한 뒤(잉크 목록을 새로 읽은 다음) 부른다 — 배합 탭을 다시 그린다
 */
export async function openInkMaster({ onlyMissing = false, onSaved } = {}) {
  let dlg = $("#ink-master-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "ink-master-dlg";
    document.body.appendChild(dlg);
  }
  dlg.className = "ink-master";
  dlg.setAttribute("aria-labelledby", "im-title");
  const back = dlg.open ? null : document.activeElement;
  dlg.innerHTML = `<div class="im-body"><h3 id="im-title">잉크 마스터</h3><p class="im-hint">컬러연구소 라이브러리를 읽는 중…</p></div>`;
  dlg.oncancel = null;
  if (!dlg.open) dlg.showModal();
  dlg.onclose = () => { if (back && back.isConnected) back.focus({ preventScroll: true }); };

  let lib;
  try {
    await loadInkCatalog().catch(() => {});      // 표시 색 · 이름 풀이를 저장된 그대로
    lib = (await apiGet("/api/lab/library")).library || {};
  } catch (e) {
    dlg.innerHTML = `<div class="im-body"><h3 id="im-title">잉크 마스터</h3>
      <p class="im-err" role="alert">컬러연구소 라이브러리를 읽지 못했어요 — ${esc(e.message || "")}</p>
      <div class="im-actions"><span class="grow"></span><button type="button" class="btn-line" id="im-cancel">닫기</button></div></div>`;
    $("#im-cancel", dlg).onclick = () => dlg.close();
    return;
  }
  const rev = lib.updatedAt || "";
  const libInks = Array.isArray(lib.inks) ? lib.inks : [];
  const at = new Map(libInks.map((x, i) => [x.name, i]));
  // 잉크 태그와 같은 순서(업체별) → 그 뒤에 신나 · 경화제(업체 → 신나 · 경화제 → 이름, 태그 줄의 투명 표시와 같은 순서)
  const adds = sortAdditives(libInks.filter((x) => ADDITIVE_KINDS.includes(x.kind))).map((x) => x.name);
  // 별색(여러 잉크를 섞어 만든 잉크)은 별색 마스터에서 — 여기 줄에는 넣지 않는다
  const rows = [...inkPool().filter((n) => !isSpotInk(n)), ...adds].map((name) => {
    const idx = at.has(name) ? at.get(name) : -1;
    const ink = idx >= 0 ? libInks[idx] : null;
    const info = inkInfo(name);
    const kind = ink ? masterKind(ink) : "ink";
    const vendor = (ink && ink.vendor) || "";
    return { name, idx, vendor0: vendor, kind0: kind, vendor, kind, labIn: "", sw: idx >= 0 && info ? info.swatches.sci : null, meas: hasMeas(ink), isNew: false };
  });
  let only = !!onlyMissing && rows.some((r) => !r.vendor0);
  let dirty = false;
  const label = (r) => r.name || "새 항목";
  const hide = (r) => only && !r.isNew && !!r.vendor0;

  const labCell = (r, i) => {
    if (r.kind !== "ink") return `<span class="im-clear"><i class="labsw clear"></i>색값 없음 (투명)</span>`;
    if (r.sw) {
      return `<span class="im-ro" title="측정값이 있어요 — 고칠 때는 컬러연구소에서"><i class="labsw" style="background:${esc(r.sw.hex)}"></i>${r.sw.lab.map(n1).join("  ")}</span>`;
    }
    const pv = parseLabTriple(r.labIn);
    const css = pv.value ? labToCss({ L: pv.value[0], a: pv.value[1], b: pv.value[2] }) : "";
    return `<i class="labsw${css ? "" : " none"}" data-imsw="${i}"${css ? ` style="background:${esc(css)}"` : ""}></i><input data-imf="lab" data-imi="${i}" value="${esc(r.labIn)}" placeholder="L a b" inputmode="decimal" autocomplete="off"${pv.bad ? ' class="bad"' : ""} aria-label="${esc(label(r))} SCI 은폐 도막 L a b" title="SCI 은폐 도막 L a b (예: 52.1 3.2 -1.0)">`;
  };
  const rowHtml = (r, i) => `<tr data-imrow="${i}"${hide(r) ? " hidden" : ""}${r.vendor0 || r.isNew ? "" : ' class="im-novendor"'}>
    <th scope="row">${r.isNew
      ? `<input data-imf="name" data-imi="${i}" value="${esc(r.name)}" placeholder="이름 (예: 업체 신나 제품명)" maxlength="80" autocomplete="off" aria-label="새 항목 이름">`
      : `${inkLabel(r.name, { missing: true })}${r.idx < 0 ? '<em class="im-tag" title="아카이브 배합에만 있는 잉크 — 무엇이든 적고 저장하면 컬러연구소에 등록돼요">미등록</em>' : ""}`}</th>
    <td><input data-imf="vendor" data-imi="${i}" value="${esc(r.vendor)}" list="im-vendors" maxlength="40" placeholder="업체" autocomplete="off" aria-label="${esc(label(r))} 업체"></td>
    <td><select data-imf="kind" data-imi="${i}" aria-label="${esc(label(r))} 종류">${MASTER_KINDS.map(([k, t]) => `<option value="${k}"${r.kind === k ? " selected" : ""}>${t}</option>`).join("")}</select></td>
    <td class="im-lab" data-imlab="${i}">${labCell(r, i)}</td></tr>`;
  const vendors = [...new Set(libInks.map((x) => String(x.vendor || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const missing = rows.filter((r) => !r.vendor0).length;

  dlg.innerHTML = `<form method="dialog" class="im-body" novalidate>
      <div class="im-top"><h3 id="im-title">잉크 마스터 <small>업체 · 종류 · 색</small></h3>
        <label class="im-only"><input type="checkbox" id="im-only"${only ? " checked" : ""}${missing ? "" : " disabled"}> 업체 없는 것만 (${missing})</label></div>
      <p class="im-hint">업체를 정하면 배합 탭의 잉크 태그가 <b>업체별로 묶여</b> 통째로 접고 펼 수 있어요.
        <b>투명 잉크 · 신나 · 경화제</b>는 색값이 없어요 — 색 계산에서도 투명으로 다룹니다(신나 · 경화제의 양은 표의 신나 · 경화 칸에).
        색은 SCI 은폐 도막 L a b — 측정값이 아직 없는 잉크만 여기서 적고, 있는 값은 <a href="/lab/#/library" target="_blank" rel="noopener">컬러연구소</a>에서 고쳐요.
        저장하면 컬러연구소 라이브러리(공통 잉크 마스터)에 들어갑니다.</p>
      <div class="im-scroll"><table class="im-table"><thead><tr><th scope="col">잉크</th><th scope="col">업체</th><th scope="col">종류</th><th scope="col">색 · SCI 은폐 도막 L a b</th></tr></thead>
        <tbody id="im-rows">${rows.map(rowHtml).join("")}</tbody></table>
        <p class="im-none" id="im-none"${rows.some((r) => !hide(r)) ? " hidden" : ""}>업체를 안 정한 잉크가 없어요 ✓</p></div>
      <datalist id="im-vendors">${vendors.map((v) => `<option value="${esc(v)}"></option>`).join("")}</datalist>
      <p class="im-err" id="im-err" role="alert" hidden></p>
      <div class="im-actions">
        <button type="button" class="btn-line" id="im-add" title="업체의 신나 · 경화제나 아직 안 쓴 잉크를 마스터에 더해요">+ 항목 추가</button>
        <span class="grow"></span>
        <button type="button" class="btn-line" id="im-cancel">닫기</button>
        <button type="button" class="btn-dark" id="im-save">저장</button>
      </div>
    </form>`;

  const tbody = $("#im-rows", dlg);
  const err = $("#im-err", dlg);
  const showErr = (msg) => { err.textContent = msg; err.hidden = !msg; };
  const syncEmpty = () => { $("#im-none", dlg).hidden = rows.some((r) => !hide(r)); };

  tbody.addEventListener("input", (e) => {
    const el = e.target, i = Number(el.dataset.imi), r = rows[i];
    if (!r || !el.dataset.imf) return;
    dirty = true;
    if (el.dataset.imf === "vendor") r.vendor = el.value;
    else if (el.dataset.imf === "name") r.name = el.value;
    else if (el.dataset.imf === "lab") {
      r.labIn = el.value;
      const pv = parseLabTriple(el.value);
      el.classList.toggle("bad", !!pv.bad);
      const sw = $(`[data-imsw="${i}"]`, tbody);
      const css = pv.value ? labToCss({ L: pv.value[0], a: pv.value[1], b: pv.value[2] }) : "";
      if (sw) { sw.style.background = css; sw.classList.toggle("none", !css); }
    }
  });
  tbody.addEventListener("change", (e) => {
    const el = e.target, i = Number(el.dataset.imi), r = rows[i];
    if (!r || el.dataset.imf !== "kind") return;
    r.kind = el.value;
    dirty = true;
    $(`[data-imlab="${i}"]`, tbody).innerHTML = labCell(r, i);
  });
  $("#im-only", dlg).onchange = (e) => {
    only = e.target.checked;
    $$("tr[data-imrow]", tbody).forEach((tr) => { tr.hidden = hide(rows[Number(tr.dataset.imrow)]); });
    syncEmpty();
  };
  $("#im-add", dlg).onclick = () => {
    const i = rows.push({ name: "", idx: -1, vendor0: "", kind0: "ink", vendor: "", kind: "ink", labIn: "", sw: null, meas: false, isNew: true }) - 1;
    tbody.insertAdjacentHTML("beforeend", rowHtml(rows[i], i));
    syncEmpty();
    dirty = true;
    const inp = $(`[data-imf="name"][data-imi="${i}"]`, tbody);
    inp.scrollIntoView({ block: "nearest" });
    inp.focus();
  };

  const close = async () => {
    if (dirty && !(await confirmDialog({ title: "저장하지 않고 닫을까요?", body: "잉크 마스터에 적은 내용이 사라집니다.", ok: "닫기", danger: true }))) return;
    dlg.close();
  };
  $("#im-cancel", dlg).onclick = close;
  dlg.oncancel = (e) => { e.preventDefault(); close(); };   // Esc — 적은 것이 있으면 묻는다

  $("#im-save", dlg).onclick = async () => {
    showErr("");
    const errs = [];
    const lookup = (App.inkCatalog && App.inkCatalog.lookup) || {};
    const seen = new Set(rows.filter((r) => !r.isNew).map((r) => r.name.trim().toLowerCase()));
    const prepared = rows.map((r) => {
      const name = String(r.name || "").trim();
      const pv = r.kind === "ink" && !r.sw ? parseLabTriple(r.labIn) : { empty: true };
      if (pv.bad) errs.push(`${label(r)}: ${pv.bad}`);
      if (r.isNew && (name || r.vendor.trim() || pv.value || r.kind !== "ink")) {
        const k = name.toLowerCase();
        if (!name) errs.push("새 항목의 이름을 적어 주세요");
        else if (/[,;+\t\r\n]/.test(name)) errs.push(`${name}: 이름에 쉼표 · 세미콜론 · + 는 쓸 수 없어요`);
        else if (lookup[k] || seen.has(k)) errs.push(`${name}: 이미 있는 이름(또는 별칭)이에요`);
        else if (spotInfo(name)) errs.push(`${name}: 별색 마스터에 있는 별색 이름이에요`);
        seen.add(k);
      }
      return { name, idx: r.idx, vendor: r.vendor, kind: r.kind, lab: pv.value || null, isNew: r.isNew };
    });
    if (errs.length) { showErr(errs.join(" · ")); return; }
    const lose = rows.filter((r) => r.meas && r.kind !== "ink" && r.kind0 === "ink");
    if (lose.length && !(await confirmDialog({
      title: "측정값이 지워져요",
      body: `${lose.map((r) => r.name).join(", ")} — 투명(투명 잉크 · 신나 · 경화제)으로 바꾸면 컬러연구소에 적힌 이 잉크의 측정값(은폐 도막 · 얇게 찍은 값)이 지워집니다.`,
      ok: "바꾸고 저장", danger: true,
    }))) return;
    const { doc, changed } = applyMasterRows(lib, prepared, {
      dbCodes: (App.inkCatalog && App.inkCatalog.db_codes) || [],
      cards: (lib.settings && lib.settings.cards) || {},
    });
    if (!changed.length) { dirty = false; dlg.close(); toast("바뀐 것이 없어요"); return; }
    delete doc.updatedAt;
    const btn = $("#im-save", dlg);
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
        err.innerHTML = `그사이 ${by ? `${esc(by)}님이` : "컬러연구소에서"} 라이브러리를 바꿨어요 — <button type="button" class="mini-btn" id="im-reload">다시 불러오기</button> 를 누르고 다시 적어 주세요.`;
        $("#im-reload", dlg).onclick = () => { dirty = false; openInkMaster({ onlyMissing: only, onSaved }); };
      } else showErr(`저장하지 못했어요 — ${e.message || "다시 시도해 주세요"}`);
      return;
    }
    dirty = false;
    await loadInkCatalog().catch(() => {});      // 못 읽으면 배합 탭 잉크 줄이 오류와 [다시 불러오기]를 보여 준다
    dlg.close();
    toast(`잉크 마스터를 저장했어요 — ${changed.length}개`, 2200);
    if (onSaved) onSaved(changed);
  };
}
