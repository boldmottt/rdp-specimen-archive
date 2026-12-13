/* RDP 시편 아카이브 — 상세 화면 인라인 편집 */
import { App, adoptServerCopy, apiPut, byId, clone, colorNameFor, conflictText, esc, markSaved, revOf, toast, varOf } from "./core.js";
import { valueCounts } from "./facets.js";
import { statusChoices } from "./table-rules.js";
import { YEAR_MAX, YEAR_MIN, normDate, normMonth } from "./csv-import.js";
import { cleanVarWork } from "./work.js";
import { splitList } from "./doc-rules.js";
import { renderDetail } from "./detail.js";
import { openEditor } from "./editor.js";

/* ---------------- inline edit ---------------- */
// 쉼표로 여러 개를 적는 칸 — 편집기(editor.js)와 같은 규칙: 동판 · 태그 · 추가 제안차종
const LIST_KEY = /(^|\.)(plate|tags|vehicles)$/;
const toList = (val) => splitList(val);   // 빈 것 · 겹치는 것 빼기(편집기 · 표와 같은 규칙)
const saveChain = new Map();
function queueSave(pid, fn) {
  const prev = saveChain.get(pid) || Promise.resolve();
  const next = prev.then(fn, fn);
  saveChain.set(pid, next.catch(() => {}));
  return next;
}

/**
 * 같은 시편의 저장을 한 줄로 세운다 — 인라인 편집·별점·표 칸·칸반·정리 도구(saveMany)가 같은 줄을 쓴다.
 * 줄을 안 서면 같은 시편을 거의 동시에 두 번 저장할 때 둘 다 옛 버전 기준이라 하나가 409 로 사라졌다.
 * fn 은 차례가 오면 불린다(그때 byId 로 최신 사본을 읽어야 한다).
 */
export function withSaveQueue(pid, fn) {
  return queueSave(pid, () => fn());
}

export async function inlineSave(pid, mutate) {
  return queueSave(pid, () => doInlineSave(pid, mutate));
}

// 그 시편의 인라인 저장이 끝날 때까지 기다린다 — 메모를 고치다 바로 [편집]을 누르면
// 편집기가 저장 전 버전으로 열려, 편집기에서 저장할 때 내 저장과 '충돌'(409)이 났다
export function inlineSettled(pid) {
  return saveChain.get(pid) || Promise.resolve();
}

// 저장이 실패하면 false — 부른 쪽이 방금 친 값을 되살릴 수 있게(전에는 실패해도 화면을 다시 그려 친 글이 사라졌다)
async function doInlineSave(pid, mutate) {
  const p = byId(pid);
  if (!p) return false;
  const draft = clone(p);
  delete draft._file; delete draft._mtime;
  if (mutate(draft) === false) return true;   // 바꿀 것이 없음 — 실패가 아니다
  const payload = {};
  Object.keys(draft).forEach((k) => { if (!k.startsWith("_")) payload[k] = draft[k]; });
  try {
    const r = await apiPut(`/api/patterns/${encodeURIComponent(pid)}`, payload, revOf(p));
    const saved = markSaved(draft, r);
    saved._mtime = Date.now();
    const i = App.patterns.findIndex((x) => x.id === pid);
    if (i >= 0) App.patterns[i] = saved;
    toast("저장됨");
    return true;
  } catch (e) {
    if (e.status === 409) {
      adoptServerCopy(e);
      toast(conflictText(e) + " — 최신 내용으로 바꿨어요, 다시 해 주세요", 3500);
    }
    else toast("저장 실패: " + e.message, 5000);
    return false;
  }
}

/** 입력 도우미(datalist) — 고를 값이 정해져 있거나 같은 값을 되풀이해 적는 칸. 상태는 기본 순서가 먼저 */
function suggestions(rel) {
  const used = (get) => valueCounts(App.patterns, get).map((x) => x.val);
  if (rel === "status") return statusChoices(App.patterns);
  if (rel === "client") return used((p) => p.client);
  if (rel === "projectName") return used((p) => p.projectName);
  if (rel === "pattern.developer") return used((p) => (p.pattern || {}).developer);
  const w = /^work\.(place|worker|machine)$/.exec(rel);     // 공통값과 컬러 덮어쓰기에서 모두
  if (w) return used((p) => [(p.work || {})[w[1]], ...(p.variations || []).map((x) => (x.work || {})[w[1]])]);
  return [];
}

export function startInline(el, pid, vid) {
  if (el.dataset.editing) return;
  const path = el.dataset.f;
  if ((path === "project" || path === "pattern.code") && pid !== "__new__") {
    // 인라인으로 바꾸면 파일 ID·DB 키와 어긋난다 → ID 변경 흐름이 있는 편집기로 보낸다
    toast("대표 제안차종/패턴 코드는 편집기에서 바꿉니다 (파일 ID도 함께 변경)");
    openEditor(pid, vid);
    return;
  }
  const isVar = path.startsWith("v.");
  const rel = isVar ? path.slice(2) : path;
  const isNewMode = !!App.newDraft && pid === "__new__";
  const p = isNewMode ? App.newDraft : byId(pid);
  const v = isNewMode ? (p.variations || [])[0] : varOf(p, vid);
  const src = isVar ? v : p;
  if (!src) return;
  let cur = rel.split(".").reduce((a, k) => (a == null ? null : a[k]), src);
  if (Array.isArray(cur)) cur = cur.join(", ");
  const prev = el.innerHTML;
  const multi = /note|remark/.test(rel);
  const isDate = /(^|\.)date$/.test(rel);   // "v.date" → rel="date" 도 잡는다
  el.dataset.editing = "1";
  const sugg = multi || isDate ? [] : suggestions(rel).slice(0, 40);
  const dl = sugg.length ? `<datalist id="inline-dl">${sugg.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>` : "";
  el.innerHTML = multi ? '<textarea class="inline-input" rows="3"></textarea>'
    : (isDate ? '<input type="date" class="inline-input">' : `<input class="inline-input"${dl ? ' list="inline-dl" autocomplete="off"' : ""}>${dl}`);
  const inp = el.firstElementChild;
  // date 입력기는 YYYY-MM-DD만 받는다 (예전에 점으로 적은 값도 받아 준다)
  inp.value = isDate ? String(cur == null ? "" : cur).replace(/\./g, "-").slice(0, 10) : (cur == null ? "" : String(cur));
  if (path === "v.colorName") inp.placeholder = "컬러명 (비우면 컬러코드로 표시)";
  if (path === "v.colorCode") inp.placeholder = "컬러코드";
  inp.focus();
  if (isDate) {
    // date 입력기는 select()·setSelectionRange()를 지원하지 않는다
  } else if (/label\.type$/.test(path) && inp.setSelectionRange) {
    const n = inp.value.length;
    inp.setSelectionRange(n, n);   // 접두어 뒤에 바로 숫자만 치도록 커서를 끝에
  } else if (inp.select) inp.select();

  const restore = () => { delete el.dataset.editing; el.innerHTML = prev; };
  const commit = async () => {
    if (!el.dataset.editing) return;
    const val = inp.value.trim();
    restore();
    if ((cur == null ? "" : String(cur)) === val) return;
    // 값 맞추기 — 새 시편 화면과 저장된 시편이 같은 규칙(날짜 · 개발 시점 · 쉼표 목록 · 빈 컬러 라벨)
    let out = val;
    // 날짜 — 입력기에 '99999'를 치면 '0999-09-09'가 들어온다. 표 · CSV 와 같은 규칙(normDate)으로 연도까지 본다
    if (isDate && val) {
      const nd = normDate(val);
      if (!nd) { toast(`날짜는 2026-10-22 형식으로 입력하세요 (${YEAR_MIN}~${YEAR_MAX}년)`); return; }
      out = nd;
    }
    // 개발 시점(코드 규칙에 안 맞는 패턴만) — 2025-02 · 2025.2 · 202502 를 받는다(CSV 가져오기와 같은 규칙)
    if (/(^|\.)devDate$/.test(rel) && val) {
      const dm = normMonth(val);
      if (!dm) { toast("개발 시점은 2025-02 형식으로 입력하세요"); return; }
      out = dm;
    }
    if (LIST_KEY.test(rel)) out = toList(val);
    // 컬러 라벨을 비우면 키를 지워 공통 라벨을 쓴다
    const clearLabel = isVar && rel.startsWith("label.") && val === "";
    const apply = (tgt) => {
      const keys = rel.split(".");
      let o = tgt;
      for (let i = 0; i < keys.length - 1; i++) {
        if (o[keys[i]] == null || typeof o[keys[i]] !== "object") o[keys[i]] = {};
        o = o[keys[i]];
      }
      if (clearLabel) {
        delete o[keys[keys.length - 1]];
        if (tgt.label && !Object.keys(tgt.label).length) delete tgt.label;
      } else o[keys[keys.length - 1]] = out;
    };
    // 컬러코드를 넣었는데 컬러명이 비어 있으면 아는 이름으로 채운다
    const autoName = (tgt) => {
      if (!(isVar && rel === "colorCode" && val && !String(tgt.colorName || "").trim())) return "";
      const nm = colorNameFor(val);
      if (nm) tgt.colorName = nm;
      return nm || "";
    };
    if (/label\.type$/.test(rel) && /^Padprint Layer$/i.test(val)) toast("구분에 도수 숫자가 없습니다 (Padprint Layer)");
    if (isNewMode) {
      const tgt = isVar ? (p.variations || [])[0] : p;
      if (!tgt) return;
      apply(tgt);
      autoName(tgt);
      renderDetail("__new__", null, App.newDraft);
      return;
    }
    const ok = await inlineSave(pid, (d) => {
      const tgt = isVar ? (d.variations || []).find((x) => x.id === v.id) : d;
      if (!tgt) return false;
      apply(tgt);
      // 컬러 작업값을 비우거나 공통값과 같게 고치면 덮어쓰기를 지운다(편집기 저장과 같은 정리)
      if (isVar && rel.startsWith("work.")) {
        const w = cleanVarWork(tgt.work, d.work);
        if (w) tgt.work = w; else delete tgt.work;
      }
      const nm = autoName(tgt);
      if (nm) toast(`컬러명 자동 입력: ${nm}`);
      return true;
    });
    renderDetail(pid, v.id);
    // 저장 실패(서버 꺼짐 · 드라이브 끊김 · 먼저 저장됨) — 그 칸을 다시 열고 친 글을 그대로 넣어 둔다.
    //   다시 Enter 로 재시도하거나 복사해 둘 수 있다(전에는 메모 몇 줄이 말없이 사라졌다)
    if (ok === false) {
      const again = document.querySelector(`#view [data-f="${path}"]`);
      if (again) {
        startInline(again, pid, v.id);
        const inp2 = again.querySelector(".inline-input");
        if (inp2) { inp2.value = inp.value; toast("저장하지 못했어요 — 친 내용은 칸에 남겨 뒀어요 — 칸 밖을 누르면 다시 저장, Esc 는 버리기", 6000); }
      }
    }
  };
  inp.onblur = commit;
  inp.onkeydown = async (e) => {
    if (e.key === "Enter" && !multi) {
      // 입력 도우미 목록(datalist)에서 Enter 로 고른 값이 먼저 들어오게 — 그때는 기본 동작을 두고 다음 차례에 확정
      if (inp.list) setTimeout(() => inp.blur(), 0);
      else { e.preventDefault(); inp.blur(); }
    }
    if (e.key === "Escape") { e.preventDefault(); inp.onblur = null; restore(); }
    if (e.key === "Tab") {
      // Tab = 확정하고 다음(Shift+Tab 은 이전) 칸 — 칸마다 마우스로 다시 누르지 않아도 된다
      e.preventDefault();
      const order = editableFields(pid);
      const i = order.indexOf(el);
      const j = i + (e.shiftKey ? -1 : 1);
      inp.onblur = null;
      await commit();
      const next = editableFields(pid)[j];   // 저장 뒤 화면을 다시 그리므로 순서로 다시 찾는다
      if (i >= 0 && next) { next.scrollIntoView({ block: "nearest" }); next.click(); }
    }
  };
}

// Tab 으로 돌 수 있는 칸(화면 순서) — 저장된 시편의 프로젝트·패턴 코드는 편집기로 넘어가므로 건너뛴다
function editableFields(pid) {
  return [...document.querySelectorAll("#view [data-f]")].filter((x) =>
    x.offsetParent && (pid === "__new__" || (x.dataset.f !== "project" && x.dataset.f !== "pattern.code")));
}
