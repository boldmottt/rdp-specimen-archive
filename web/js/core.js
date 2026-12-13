/* RDP 시편 아카이브 — 공통 유틸 · 앱 상태 · 서버 API · 데이터 헬퍼 */
import { createUiSync, lostFolders, adoptMessage } from "./ui-sync.js";
import { keepDraft } from "./people-rules.js";

export const $ = (s, r) => (r || document).querySelector(s);
export const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
/** 주소 조각 풀기 — 깨진 % 인코딩(손으로 고친 주소 · 잘린 링크)이면 그대로 쓴다(예외로 화면이 멈추지 않게) */
export function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return String(s); } }

export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// 안전한 HTML 조립: html`<b>${값}</b>`은 값을 자동으로 이스케이프한다 (esc를 빠뜨려도 안전).
// 이미 만들어진 HTML 조각은 raw()로 감싸 그대로 넣고, 배열은 이어 붙인다. null·undefined·false는 빈칸.
class SafeHtml {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new SafeHtml(s == null ? "" : String(s));
const part = (v) => (v instanceof SafeHtml ? v.s : Array.isArray(v) ? v.map(part).join("")
  : v == null || v === false ? "" : esc(v));
export const html = (strings, ...vals) => new SafeHtml(strings.reduce((a, s, i) => a + s + (i < vals.length ? part(vals[i]) : ""), ""));
export const dash = (v) => (v == null || v === "" || v === "-" ? "—" : v);
export const fmtDate = (d) => (d ? String(d).replace(/-/g, ".") : "—");
export const todayLocal = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };
export const clone = (o) => JSON.parse(JSON.stringify(o));

export const RESULT_LABEL = { ok: "합격", warn: "조정", ng: "NG", plan: "예정", "": "—" };

// 제안서 초안의 처음 값 — 다른 사람의 초안을 비울 때도 쓴다
function propDefaults() {
  return { title: "RDP 패턴 제안", client: "", date: "", by: "", comments: {}, showMix: false, showComments: false, note: "", inkTags: [] };
}

export const App = {
  patterns: [],
  inkCatalog: null, inkCatalogError: "",
  config: {},
  q: "", project: "all", sort: "recent",
  cart: [],
  // 저장된 검색(스마트 폴더) — sfRev 는 서버와 맞추는 버전. sfDirty 는 "폴더가 바뀌어 저장이 필요" 표시
  smartFolders: [], sfRev: 0, sfDirty: false,
  // 2단계: 편집용 선택(패턴 id 집합). 장바구니(cart)와는 별개 축이다
  sel: new Set(),
  // 3단계: 색 정렬 기준색과 컬러별 ΔE
  refColor: null, colors: null, de: null,
  prop: propDefaults(),
  // 지금 사람 — GET /api/me ({name, via, locked, users, known, here, protected}). 못 물으면 null (이름 기능 없이 예전처럼)
  me: null,
  edit: null,
  meeting: false,
  view: "catalog",
  // 새 시편 등록 전에 고른 사진 — 아직 ID 가 없어도 담아 두고, 저장할 때 올린다
  //   [{file, rect, url}]  rect 는 자르기 결과(없으면 가운데 자동)
  newPhotos: [],
};

const LS_CART = "rdp2-cart";
const LS_PROP = "rdp2-prop";
const LS_SMART = "rdp2-smart";
const LS_SFREV = "rdp2-sfrev";
const LS_WHO = "rdp2-who";        // 이 브라우저의 초안(LS_CART · LS_PROP) 주인 — 이름을 바꾸면 다른 사람 초안이 섞이지 않게

export function loadLS() {
  try { App.cart = JSON.parse(localStorage.getItem(LS_CART)) || []; } catch (e) { App.cart = []; }
  try { App.prop = Object.assign(App.prop, JSON.parse(localStorage.getItem(LS_PROP)) || {}); } catch (e) {}
  try { App.meeting = !!JSON.parse(localStorage.getItem("rdp2-meeting") || "false"); } catch (e) {}
  try { App.smartFolders = JSON.parse(localStorage.getItem(LS_SMART)) || []; } catch (e) { App.smartFolders = []; }
  try { App.sfRev = Number(localStorage.getItem(LS_SFREV) || 0) || 0; } catch (e) { App.sfRev = 0; }
}

/**
 * 이 브라우저에 남은 제안서 초안의 주인 확인 (부팅 때 GET /api/ui 보다 먼저).
 *   주인이 없거나(예전 초안 · 이름 없이 쓰던 것) 같은 사람이면 이어 쓰고, 다른 사람 것이면 비운다 —
 *   그 사람 몫은 서버에 따로 저장돼 있다. 비운 것은 서버로 보내지 않는다(곧 서버의 내 초안을 받는다).
 */
export function claimDraft(me) {
  let owner = null;
  try { owner = localStorage.getItem(LS_WHO); } catch (e) {}
  if (!keepDraft(owner, me)) {
    App.cart = [];
    Object.keys(App.prop).forEach((k) => delete App.prop[k]);
    Object.assign(App.prop, propDefaults());
    try {
      localStorage.setItem(LS_CART, "[]");
      localStorage.setItem(LS_PROP, JSON.stringify(App.prop));
    } catch (e) {}
  }
  try { localStorage.setItem(LS_WHO, me || ""); } catch (e) {}
}

/**
 * 같은 브라우저의 다른 탭에서 제안 바구니 · 제안서 초안을 고치면 이 탭도 따라간다.
 *   안 따라가면 이 탭의 옛 바구니가 다음 저장 때 다른 탭의 변경을 덮었다(뺀 컬러가 되살아남).
 *   서버로 다시 보내지 않는다 — 고친 탭이 이미 보냈다. onChange("cart" | "prop") 로 화면을 맞춘다.
 */
export function bindDraftSync(onChange) {
  window.addEventListener("storage", (e) => {
    if ((e.key !== LS_CART && e.key !== LS_PROP) || e.newValue == null) return;
    let v;
    try { v = JSON.parse(e.newValue); } catch (err) { return; }
    if (e.key === LS_CART) {
      if (!Array.isArray(v)) return;
      App.cart = v;
    } else {
      if (!v || typeof v !== "object" || Array.isArray(v)) return;
      Object.keys(App.prop).forEach((k) => delete App.prop[k]);
      Object.assign(App.prop, v);
    }
    onChange(e.key === LS_CART ? "cart" : "prop");
  });
}

/** 초안을 이 브라우저에만 적는다(서버로는 안 보낸다 — 서버에서 받은 것을 그대로 다시 올리지 않게) */
export function writeLocalDraft() {
  try {
    localStorage.setItem(LS_CART, JSON.stringify(App.cart));
    localStorage.setItem(LS_PROP, JSON.stringify(App.prop));
  } catch (e) {}
}

let uiTimer = null;
export function saveLS() {
  try { localStorage.setItem(LS_CART, JSON.stringify(App.cart)); } catch (e) {}
  try { localStorage.setItem(LS_PROP, JSON.stringify(App.prop)); } catch (e) {}
  try { localStorage.setItem("rdp2-meeting", JSON.stringify(!!App.meeting)); } catch (e) {}
  try { localStorage.setItem(LS_SMART, JSON.stringify(App.smartFolders)); } catch (e) {}
  try { localStorage.setItem(LS_SFREV, String(App.sfRev || 0)); } catch (e) {}
  clearTimeout(uiTimer);
  uiTimer = setTimeout(() => { uiTimer = null; pushUiState(); }, 400);
}

/** 기다리던 저장을 지금 보내고 끝날 때까지 기다린다 — 이름을 바꾸기 전에(내 초안이 바뀐 이름 몫으로 저장되지 않게) */
export async function flushUiState() {
  if (uiTimer) { clearTimeout(uiTimer); uiTimer = null; await uiSync.push(); }
  for (let i = 0; i < 40 && uiSync.isInflight(); i++) await new Promise((r) => setTimeout(r, 50));
}

/* ---------- 화면 상태 저장 큐 ----------
 * 요청이 오가는 동안 폴더를 또 고치면 변경이 사라지던 문제를 ui-sync.js 가 막는다
 * (한 번에 하나만 보내고, 변경 세대를 비교한다). 여기서는 그 큐에 필요한 것만 주입한다. */
const uiSync = createUiSync({
  send: (body) => fetch("/api/ui", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) })),

  // 못 읽으면 null — 서버가 정말 비어 있는 것({})과 구분해야 초기화된 서버를 복구할 수 있다
  fetchState: async () => {
    try { const ui = await apiGet("/api/ui"); return ui && ui.state && typeof ui.state === "object" ? ui.state : null; } catch (e) { return null; }
  },

  getBody: (withFolders) => {
    const body = { cart: App.cart, prop: App.prop, ts: (App.prop.ts = Date.now()) };
    if (withFolders) { body.smartFolders = App.smartFolders; body.smartFoldersRev = App.sfRev || 0; }
    return body;
  },

  // 성공 응답의 새 rev 반영 — 다음 요청이 이 rev 를 써야 자기 자신과 409 가 나지 않는다
  onRev: (json) => {
    const rev = Number((json && json.state && json.state.smartFoldersRev) || 0) || 0;
    if (rev) App.sfRev = rev;
    try { localStorage.setItem(LS_SFREV, String(App.sfRev)); } catch (e) {}
  },

  // 서버에 저장된 검색이 없다(state.json 초기화·새 데이터 폴더) → 서버 rev 로 맞춰 내 목록을 다시 올린다
  onRebase: (state) => {
    App.sfRev = Number(state.smartFoldersRev || 0) || 0;
    try { localStorage.setItem(LS_SFREV, String(App.sfRev)); } catch (e) {}
  },

  // 다른 곳에서 먼저 바뀌었다(409) → 서버 목록을 받아들이고 화면에 알린다
  onAdopt: (state) => {
    // 받아들이기 전에 '내가 방금 만든 폴더 중 버려지는 것'을 먼저 계산한다(이름을 알려 주려고)
    const lost = lostFolders(App.smartFolders, state.smartFolders || []);
    if (Array.isArray(state.smartFolders)) App.smartFolders = state.smartFolders;
    App.sfRev = Number(state.smartFoldersRev || 0) || 0;
    try {
      localStorage.setItem(LS_SMART, JSON.stringify(App.smartFolders));
      localStorage.setItem(LS_SFREV, String(App.sfRev));
    } catch (e) {}
    // 화면(목차)의 폴더 칩도 다시 그리게 알린다 — core 는 catalog 를 import 하지 않는다(순환)
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("rdp:folders-changed"));
    toast(adoptMessage(lost), lost.length ? 6000 : 1800);
  },
});

/* 폴더를 바꿨을 때만 부른다 — 장바구니 저장이 남의 폴더 목록을 덮지 않게 하려고
   smartFolders 는 "바뀐 경우에만" 서버로 보낸다. */
export function saveSmart() {
  uiSync.markDirty();
  App.sfDirty = true;
  saveLS();
}

function pushUiState() {
  uiSync.push().finally(() => { App.sfDirty = uiSync.isDirty(); });
}

/* ---------------- api ---------------- */
export async function apiGet(path) {
  const r = await fetch(path, { cache: "no-store" });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
export function colorNameFor(code) {
  const key = String(code || "").trim().toUpperCase();
  if (!key) return "";
  for (const p of App.patterns) {
    for (const v of (p.variations || [])) {
      const cc = String(v.colorCode || "").trim().toUpperCase();
      const nm = String(v.colorName || "").trim();
      if (cc === key && nm) return nm;
    }
  }
  return "";
}

export function deriveId(project, code) {
  let x = `${project || ""}-${code || ""}`;
  x = x.replace(/[^\w.-]+/g, "-").replace(/-{2,}/g, "-");
  x = x.replace(/^[^A-Za-z0-9]+/, "").replace(/[^A-Za-z0-9]+$/, "");
  return x.slice(0, 80);
}

export async function apiPost(path, body, rev) {
  const headers = { "Content-Type": "application/json" };
  if (rev) headers["X-Base-Rev"] = rev;
  const r = await fetch(path, { method: "POST", headers, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) {
    const err = new Error(j.error || "요청 실패");
    err.status = r.status; err.payload = j; throw err;
  }
  return j;
}

export async function apiPut(path, body, rev, create, renameFrom) {
  const headers = { "Content-Type": "application/json" };
  if (rev) headers["X-Base-Rev"] = rev;
  if (create) headers["X-Create"] = "1";
  if (renameFrom) headers["X-Rename-From"] = renameFrom;
  const r = await fetch(path, { method: "PUT", headers, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) {
    const err = new Error(j.message || "다른 곳에서 먼저 저장되었습니다");
    err.status = 409; err.payload = j; throw err;
  }
  if (!r.ok || j.ok === false) throw new Error((j.errors || [j.error || "저장 실패"]).join(", "));
  // 시편 저장으로 이미지 목록이 바뀌었을 수 있다(사진 빼기·교체). 색 캐시를 버려 다음에 다시 받는다.
  // (apiPut 은 편집기 저장의 단일 통로다 — editor.js 를 건드리지 않고 여기서 처리한다)
  if (String(path).startsWith("/api/patterns/")) invalidateColors(decodeURIComponent(String(path).slice("/api/patterns/".length)));
  return j;
}
/**
 * 확인 대화상자 — 브라우저 confirm() 대신 앱 안에서 묻는다.
 *   브라우저가 "이 페이지에서 추가 대화상자를 표시하지 않음" 으로 막아 두면 confirm() 은
 *   아무것도 보여 주지 않고 바로 false/true 를 돌려줘, 삭제 확인이 사라진 것처럼 보인다.
 *   기본 초점은 안전한 쪽(취소).
 */
export function confirmDialog({ title = "확인", body = "", ok = "확인", cancel = "취소", danger = false } = {}) {
  return new Promise((resolve) => {
    let dlg = document.getElementById("confirm-dlg");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "confirm-dlg";
      dlg.className = "confirm-dialog";
      document.body.appendChild(dlg);
    }
    dlg.innerHTML = `<form method="dialog">
      <h3>${esc(title)}</h3>
      ${body ? `<p>${esc(body)}</p>` : ""}
      <div class="cf-actions">
        <button type="button" class="btn-line" data-cf="no">${esc(cancel)}</button>
        <button type="button" class="btn-dark${danger ? " cf-danger" : ""}" data-cf="yes">${esc(ok)}</button>
      </div>
    </form>`;
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      try { dlg.close(); } catch (e) {}
      resolve(v);
    };
    dlg.querySelector('[data-cf="no"]').onclick = () => finish(false);
    dlg.querySelector('[data-cf="yes"]').onclick = () => finish(true);
    dlg.oncancel = (e) => { e.preventDefault(); finish(false); };   // Esc = 취소
    // close 이벤트는 닫은 다음 차례(task)에 온다. 확인창 두 개가 잇달아 뜨면(ID 변경 → 구분 표기 확인 등)
    // 첫째 창의 늦은 close 가 둘째 창의 이 처리기로 들어와 둘째 창이 보이지도 않고 '취소'로 끝났다 —
    // 창이 다시 열려 있으면 앞 창의 이벤트이니 무시한다
    dlg.onclose = () => { if (!dlg.open) finish(false); };
    dlg.showModal();
    dlg.querySelector('[data-cf="no"]').focus();
  });
}

/**
 * 입력 대화상자 — 브라우저 prompt() 대신 앱 안에서 묻는다.
 *   확인 → 입력한 문자열, 취소/Esc → null (prompt() 와 같은 규약)
 */
export function promptDialog({ title = "입력", body = "", value = "", ok = "확인", cancel = "취소", placeholder = "" } = {}) {
  return new Promise((resolve) => {
    let dlg = document.getElementById("prompt-dlg");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "prompt-dlg";
      dlg.className = "confirm-dialog";
      document.body.appendChild(dlg);
    }
    dlg.innerHTML = `<form method="dialog">
      <h3>${esc(title)}</h3>
      ${body ? `<p>${esc(body)}</p>` : ""}
      <input class="cf-input" data-cf="input" value="${esc(value)}" placeholder="${esc(placeholder)}">
      <div class="cf-actions">
        <button type="button" class="btn-line" data-cf="no">${esc(cancel)}</button>
        <button type="button" class="btn-dark" data-cf="yes">${esc(ok)}</button>
      </div>
    </form>`;
    const input = dlg.querySelector('[data-cf="input"]');
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      try { dlg.close(); } catch (e) {}
      resolve(v);
    };
    dlg.querySelector('[data-cf="no"]').onclick = () => finish(null);
    dlg.querySelector('[data-cf="yes"]').onclick = () => finish(input.value);
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    dlg.onclose = () => finish(null);
    input.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); finish(input.value); } };
    dlg.showModal();
    input.focus();
    input.select();
  });
}

export async function apiDelete(path, rev) {
  const r = await fetch(path, { method: "DELETE", headers: rev ? { "X-Base-Rev": rev } : {} });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || j.error || "삭제 실패");
  return j;
}
/* 사진이 바뀌면(추가·교체·삭제) 서버 대표색도 바뀐다 → 받아 둔 색·ΔE 를 버린다.
   업로드는 apiUpload, 삭제·교체는 시편 저장(PUT) 뒤에 확정되므로 성공한 뒤에 부른다.
   기준색이 그 사진이었으면 기준색도 지운다(없는 사진으로 정렬하면 순서가 무의미해진다). */
export function invalidateColors(pid, vid) {
  App.colors = null;
  App.de = null;
  // 기준색(refColor)은 지우지 않는다 — 그 색은 Lab 값으로 따로 들고 있어 사진이 바뀌어도 유효하다.
  // 여기서 지우면 시편을 하나 저장할 때마다 '색 가까운 순'이 조용히 풀린다.
}

/**
 * 시편 ID 가 바뀌었을 때(대표 제안차종·패턴 코드를 고쳐 파일 이름이 바뀜) 옛 ID 를 들고 있는 곳을 모두 새 ID 로.
 *   제안 바구니 · 제안 코멘트(pid::vid) · 나란히 비교 목록 · 편집 선택 · 기준색
 * 예전에는 바구니·코멘트만 옮겨, 비교 목록과 기준색이 없는 시편을 가리켰다.
 */
export function remapPid(prevId, newId) {
  if (!prevId || !newId || prevId === newId) return;
  (App.cart || []).forEach((c) => { if (c.pid === prevId) c.pid = newId; });
  const cm = (App.prop && App.prop.comments) || {};
  Object.keys(cm).forEach((k) => {
    const i = k.indexOf("::");
    if (i < 0 || k.slice(0, i) !== prevId) return;
    cm[newId + k.slice(i)] = cm[k];
    delete cm[k];
  });
  if (App.sel && App.sel.has(prevId)) { App.sel.delete(prevId); App.sel.add(newId); }
  if (App.refColor && App.refColor.pid === prevId) App.refColor = { ...App.refColor, pid: newId };
  try {
    const list = JSON.parse(localStorage.getItem("rdp2-compare"));   // compare-page.js 의 목록
    if (Array.isArray(list) && list.some((x) => x && x.pid === prevId)) {
      localStorage.setItem("rdp2-compare", JSON.stringify(list.map((x) => (x && x.pid === prevId ? { ...x, pid: newId } : x))));
    }
  } catch (e) { /* 저장소를 못 쓰면 비교 목록만 그대로 */ }
  invalidateColors();
  saveLS();
}

export async function apiUpload(pid, vid, slot, blob, crop) {
  const q = crop ? `?slot=${slot}&x=${crop.x}&y=${crop.y}&w=${crop.w}&h=${crop.h}` : `?slot=${slot}`;
  const r = await fetch(`/api/image/${encodeURIComponent(pid)}/${encodeURIComponent(vid)}${q}`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: blob,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || "업로드 실패");
  invalidateColors(pid, vid);        // 성공한 뒤에 버린다 — 업로드 중에 받은 색을 다시 캐시하지 않게
  return j;
}

/** 새 시편 대기 사진을 실제로 올리고 문서의 첫 컬러 images 에 붙인다 (저장 성공 뒤에 부른다) */
export async function flushNewPhotos(doc) {
  const list = App.newPhotos || [];
  const v = (doc && doc.variations || [])[0];
  if (!list.length || !v || !doc.id) return 0;
  v.images = v.images || [];
  let slot = v.images.length;
  for (const ph of list) {
    const res = await apiUpload(doc.id, v.id, ++slot, ph.file, ph.rect || null);
    v.images.push(res.file);
  }
  list.forEach((ph) => { try { URL.revokeObjectURL(ph.url); } catch (e) {} });
  App.newPhotos = [];
  return list.length;
}

/** 대기 사진 비우기(취소·복제 등) */
export function clearNewPhotos() {
  (App.newPhotos || []).forEach((ph) => { try { URL.revokeObjectURL(ph.url); } catch (e) {} });
  App.newPhotos = [];
}

/* ---------------- helpers ---------------- */
export const byId = (pid) => App.patterns.find((p) => p.id === pid);
// 서버 충돌 검사용 버전 (rev가 없는 예전 파일은 updatedAt)
export const revOf = (p) => (p && (p.rev || p.updatedAt)) || "";

// 서버 normalize_shape와 같은 뼈대: label·work는 객체, 동판·태그·도장은 목록.
// 손으로 고친 문서 하나가 목차·상세 전체를 멈추게 하지 않도록, 화면에 들어오는 문서는 모두 이걸 거친다.
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const asList = (x) => (Array.isArray(x) ? x : typeof x === "string" ? x.split(",").map((s) => s.trim()).filter(Boolean) : []);
export function normalizeDoc(p) {
  if (!isObj(p)) return p;
  ["pattern", "label", "work"].forEach((k) => { if (!isObj(p[k])) p[k] = {}; });
  if ("plate" in p.work) p.work.plate = asList(p.work.plate);
  if ("tags" in p.pattern) p.pattern.tags = asList(p.pattern.tags);
  if ("vehicles" in p.pattern) p.pattern.vehicles = asList(p.pattern.vehicles);
  if (p.history != null && !Array.isArray(p.history)) p.history = [];
  p.variations = (Array.isArray(p.variations) ? p.variations : []).filter(isObj);
  p.variations.forEach((v) => {
    ["coating", "images", "mixes"].forEach((k) => { if (!Array.isArray(v[k])) v[k] = []; });
    if ("vehicles" in v) v.vehicles = asList(v.vehicles);
    ["label", "layerPlates", "layerPatterns"].forEach((k) => { if (k in v && !isObj(v[k])) delete v[k]; });
  });
  return p;
}
// 서버가 정한 값(저장 시각 · rev · 만든 날 · 누가)을 화면 사본에 — 만든 날은 새 시편이면 서버가 찍는다(목차 '이번 달 추가')
//   이름은 서버가 정한다(화면이 보낸 값은 무시) — 빈 값이면 지운다(이름 없이 저장한 것)
const setName = (o, k, x) => { if (typeof x === "string" && x.trim()) o[k] = x.trim(); else delete o[k]; };
export const markSaved = (doc, r) => {
  if (r.savedAt) doc.updatedAt = r.savedAt;
  if (r.rev) doc.rev = r.rev;
  if (r.createdAt) doc.createdAt = r.createdAt;
  if ("createdBy" in r) setName(doc, "createdBy", r.createdBy);
  if ("updatedBy" in r) setName(doc, "updatedBy", r.updatedBy);
  if (r.varBy && typeof r.varBy === "object") {
    (doc.variations || []).forEach((v) => { if (v && v.id != null && String(v.id) in r.varBy) setName(v, "createdBy", r.varBy[String(v.id)]); });
  }
  return normalizeDoc(doc);
};
/** 409(먼저 저장됨)를 일으킨 사람 — 서버가 알려 준 이름이 내가 아니면 그 이름, 아니면 '' (같은 사람의 다른 탭 · 모름) */
export function firstSaver(e) {
  const by = e && e.payload && typeof e.payload.by === "string" ? e.payload.by.trim() : "";
  return by && by !== ((App.me && App.me.name) || "") ? by : "";
}
export const conflictText = (e) => { const by = firstSaver(e); return by ? `${by}님이 먼저 저장했어요` : "다른 곳에서 먼저 저장됐어요"; };
/**
 * 저장이 409(다른 곳에서 먼저 저장)로 막혔을 때 서버가 함께 보낸 최신본으로 화면 사본을 바꾼다.
 * 안 바꾸면 화면이 옛 버전을 들고 있어 새로고침 전까지 같은 시편 저장이 계속 409 가 났다.
 * @returns 바꾼 문서 (최신본이 없으면 null)
 */
export function adoptServerCopy(err) {
  const cur = err && err.status === 409 && err.payload && err.payload.current;
  if (!isObj(cur) || !cur.id) return null;
  const doc = normalizeDoc(JSON.parse(JSON.stringify(cur)));
  doc._mtime = Date.now();
  const i = App.patterns.findIndex((x) => x.id === doc.id);
  if (i < 0) return null;
  if (App.patterns[i]._sel) doc._sel = App.patterns[i]._sel;
  App.patterns[i] = doc;
  invalidateColors(doc.id);          // 다른 곳에서 사진을 바꿨을 수도 있다
  return doc;
}
export const varOf = (p, vid) => (p ? (p.variations || []).find((v) => v.id === vid) || (p.variations || [])[0] : null);
export const imgUrl = (pid, name) => `/img/${encodeURIComponent(pid)}/${encodeURIComponent(name)}`;
export const thumbUrl = (pid, name, w) => `/api/thumb/${encodeURIComponent(pid)}/${encodeURIComponent(name)}?w=${w}`;
export const vName = (v) => (v && (v.colorName || v.colorCode)) || "기본";
export const vImg = (pid, v) => (v && v.images && v.images.length ? imgUrl(pid, v.images[0]) : "");
export const layers = (v) => Array.from(new Set((v && v.mixes ? v.mixes : []).map((m) => m.layer).filter(Boolean)))
  .sort((a, b) => { const na = parseInt(String(a), 10) || 0, nb = parseInt(String(b), 10) || 0; return na - nb; });
export const inCart = (pid, vid) => App.cart.some((c) => c.pid === pid && c.vid === vid);
export function toggleCart(pid, vid) {
  const i = App.cart.findIndex((c) => c.pid === pid && c.vid === vid);
  if (i >= 0) App.cart.splice(i, 1); else App.cart.push({ pid, vid });
  if (!App.cart.length) resetPropIdentity();
  saveLS();
}

// 담은 시편을 다 비우면 새 제안서로 본다: 문서 번호·날짜·확정 상태를 새로 (지난 확정의 날짜·번호가 남지 않게)
export function resetPropIdentity() {
  Object.assign(App.prop, { date: "", docNo: "", rev: "0", confirmed: null });
  delete App.prop.confirmedDocNo;
}

const colorCache = new Map();
function avgColor(url) {
  if (colorCache.has(url)) return Promise.resolve(colorCache.get(url));
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 8;
        const x = c.getContext("2d");
        x.drawImage(im, 0, 0, 8, 8);
        const d = x.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4;
        const col = `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})`;
        colorCache.set(url, col); res(col);
      } catch (e) { res(null); }
    };
    im.onerror = () => res(null);
    im.src = url;
  });
}
export function paintDots(root) {
  $$(".vdot[data-src]", root || document).forEach(async (el) => {
    const c = await avgColor(el.dataset.src);
    if (c) el.style.background = c;
  });
}

/** 읽을 시간 — 짧은 '저장됨'은 1.8초 그대로, 긴 안내·실패 이유는 글자 수만큼 더(한 글자 60ms, 최대 9초).
 *  전에는 '복제됨 — 패턴 코드를 새로 넣고…'처럼 긴 안내도 1.8초 만에 사라져 끝까지 읽을 수 없었다 */
export function toastMs(msg, ms = 1800) {
  const need = 1200 + String(msg || "").length * 60;
  return Math.max(ms, Math.min(9000, need));
}
export function toast(msg, ms = 1800) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("on");
  clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("on"), toastMs(msg, ms));
}
