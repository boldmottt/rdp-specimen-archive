/* RDP 시편 아카이브 — '나' (누가 쓰는지) · 최근 활동
 *
 * 이름은 서버가 정한다: 터널 로그인 이메일 · LAN 개인 PIN 으로 들어오면 그 사람으로 고정,
 * 아니면 여기서 고른 이름(이 브라우저의 쿠키). 정한 이름은 시편 '추가한 사람 · 마지막 저장',
 * 제안서 '확정한 사람', 고객 피드백, 최근 활동에 남는다. 제안서 초안(담은 시편 · 제목)도 사람마다 따로 저장된다.
 * 규칙(목록 만들기 · 거르기)은 people-rules.js 에 있다.
 */
import { $, App, apiGet, esc, flushUiState, toast } from "./core.js";
import {
  ACT_LABEL, NOBODY, activityHref, activityPeople, activityTarget, cleanName, filterActivity, groupByDay, pickerNames,
} from "./people-rules.js";
import { ACT_ICON, ART, ICON } from "./icons.js";

const LS_WHO = "rdp2-who";
const LOCK = '<svg class="who-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
// 이름을 아직 안 정했을 때 칩의 사람 모양 (좁은 화면에서는 이름 글자 없이 이것만 보인다 — '?'는 도움말 버튼과 헷갈렸다)
const PERSON = ICON.person;
const first = (name) => (Array.from(String(name || "").trim())[0] || "?").toUpperCase();
// '나' · '최근 활동' 창 아이콘 — Juice 시안의 선 아이콘 (24px 격자, currentColor)
const svg = (inner, w = 1.75) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const I = {
  close: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
  check: svg('<polyline points="20 6 9 17 4 12"/>', 2.2),
  lock: svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  next: svg('<polyline points="9 18 15 12 9 6"/>'),
  chevron: svg('<polyline points="6 9 12 15 18 9"/>'),
  go: svg('<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>'),
};

/** 지금 사람 — 서버에 묻는다(못 물으면 null: 이름 기능 없이 예전처럼 쓴다) */
export async function loadMe() {
  try {
    const me = await apiGet("/api/me");
    App.me = me && me.ok !== false ? me : null;
  } catch (e) { App.me = null; }
  return App.me;
}

/** 머리줄의 '나' 칩 */
export function paintWho() {
  const b = $("#whobtn");
  if (!b) return;
  const me = App.me;
  if (!me) { b.hidden = true; return; }
  b.hidden = false;
  const name = me.name || "";
  b.classList.toggle("is-unset", !name);
  b.innerHTML = name
    ? `<span class="who-dot" aria-hidden="true">${esc(first(name))}</span><span class="who-name">${esc(name)}</span>${me.locked ? LOCK : ""}`
    : `<span class="who-dot" aria-hidden="true">${PERSON}</span><span class="who-name">이름 정하기</span>`;
  b.title = me.locked
    ? (me.via === "tunnel" ? `${me.email || "로그인"} 으로 정해진 이름이에요 — 눌러서 최근 활동 보기` : "개인 PIN 으로 정해진 이름이에요 — 눌러서 최근 활동 보기")
    : name ? "나 — 눌러서 이름 바꾸기 · 최근 활동 보기" : "누가 쓰는지 이름을 정하면 시편 · 제안서에 남아요";
  b.setAttribute("aria-label", name ? `나: ${name}` : "이름 정하기");
  b.onclick = () => openWho();
}

/**
 * 같은 브라우저의 다른 탭에서 이름을 바꾸면 쿠키도 같이 바뀐다 → 이 탭도 맞춘다.
 * 편집 중이면 새로고침하지 않고 알려만 준다(적던 내용이 사라지지 않게).
 */
export function bindWhoSync() {
  window.addEventListener("storage", (e) => {
    if (e.key !== LS_WHO || !App.me) return;
    const now = e.newValue || "";
    if (now === (App.me.name || "")) return;
    const drawer = document.getElementById("drawer");
    if ((drawer && drawer.classList.contains("on")) || location.hash === "#/new") {
      toast(`다른 탭에서 이름을 '${now || "없음"}'(으)로 바꿨어요 — 지금 저장하면 그 이름으로 남아요. 새로고침하면 화면도 맞춰져요`, 8000);
      return;
    }
    location.reload();
  });
}

/** 이름 정하기 — 서버가 쿠키를 굽는다. 끝나면 새로 불러와 그 사람의 초안을 연다 */
async function setName(name) {
  await flushUiState();                       // 지금 사람의 초안을 먼저 저장(바뀐 이름 몫으로 섞이지 않게)
  const r = await fetch("/api/me", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || "이름을 정하지 못했어요");
  location.reload();
}

function statusHTML(me) {
  const nm = `<span class="who-status-name">${esc(me.name)}</span>`;
  if (me.via === "tunnel") return `${esc(me.email || "")} 로그인으로 들어와서 ${nm}(으)로 기록돼요.`;
  if (me.via === "pin") return `개인 PIN 으로 들어와서 ${nm}(으)로 기록돼요. 다른 사람으로 쓰려면 그 사람 PIN 으로 다시 들어오세요.`;
  if (me.name) return `지금 ${nm}(으)로 기록돼요 — 이 브라우저에만 적용돼요`;
  return "이름을 정하면 새로 추가하거나 고친 시편 · 확정한 제안서 · 고객 피드백에 누가 했는지 남고, 제안서 초안도 사람마다 따로 저장돼요.";
}

const LOCKED_TIP = "개인 PIN · 로그인 이메일로 들어오면 저절로 정해지는 이름이에요";

function personHTML(x, me) {
  const on = x.name === me.name;
  return `<button type="button" class="who-person${on ? " is-selected" : ""}" data-name="${esc(x.name)}" aria-pressed="${on}"${
    x.locked ? ` disabled title="${LOCKED_TIP}" aria-label="${esc(x.name)} (잠금: ${LOCKED_TIP})"` : ""}>
      <span class="who-person-left"><span class="who-avatar" aria-hidden="true">${esc(first(x.name))}</span><span class="who-person-name">${esc(x.name)}</span></span>
      ${x.locked ? `<span class="who-person-lock">${I.lock}</span>` : `<span class="who-person-check">${I.check}</span>`}
    </button>`;
}

export function openWho() {
  const me = App.me;
  if (!me) return;
  const names = pickerNames({ users: me.users, known: me.known, patterns: App.patterns, protectedNames: me.protected, here: me.here });
  const dlg = document.createElement("dialog");
  dlg.className = "ds-dialog who-dialog";
  dlg.setAttribute("aria-labelledby", "who-title");
  dlg.innerHTML = `<div class="ds-head">
      <div class="ds-title-group"><h2 class="ds-title" id="who-title">나</h2><span class="ds-sub">누가 쓰는지</span></div>
      <button type="button" class="ds-close" aria-label="닫기">${I.close}</button>
    </div>
    <div class="ds-body">
      <div class="who-status${me.name ? " is-active" : ""}" role="status">${statusHTML(me)}</div>
      ${me.locked ? "" : `${names.length ? `<div>
        <span class="who-label">이름 고르기</span>
        <div class="who-grid" role="group" aria-label="이름 고르기">${names.map((x) => personHTML(x, me)).join("")}</div>
        ${names.some((x) => x.locked) ? `<p class="who-locknote">${I.lock}<span>자물쇠가 붙은 이름은 개인 PIN · 로그인 이메일로 들어오면 저절로 정해져요.</span></p>` : ""}
      </div>` : ""}
      <div class="who-custom${names.length ? "" : " is-first"}">
        <form class="who-new"><input id="who-input" class="who-text" maxlength="30" autocomplete="off" placeholder="${names.length ? "목록에 없으면 새 이름" : "이름 (예: 홍길동)"}" aria-label="${names.length ? "목록에 없으면 새 이름" : "이름"}">
          <button class="who-primary" type="submit">이 이름으로</button></form>
        ${me.name ? `<div class="who-secondary"><button class="who-clear" type="button" id="who-clear">이름 지우기</button></div>` : ""}
      </div>
      <p class="who-help">이름을 바꾸면 화면을 새로 불러와 그 사람의 제안서 초안을 열어요. 같은 브라우저의 다른 탭도 같은 이름을 써요.</p>`}
    </div>
    <div class="ds-foot"><button class="who-activity" type="button" id="who-activity"><span>최근 활동 보기</span>${I.next}</button></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector(".ds-close").onclick = () => dlg.close();
  dlg.addEventListener("close", () => dlg.remove());
  const go = async (name) => {
    try { await setName(name); } catch (e) { toast(e.message, 4000); }
  };
  dlg.querySelectorAll(".who-person:not([disabled])").forEach((b) => (b.onclick = () => {
    if (b.dataset.name === me.name) { dlg.close(); return; }
    go(b.dataset.name);
  }));
  const form = dlg.querySelector(".who-new");
  if (form) form.onsubmit = (e) => {
    e.preventDefault();
    const name = cleanName($("#who-input", dlg).value);
    if (name == null) { toast("이름은 30자까지, 따옴표 · <> · 역슬래시 없이 적어 주세요", 4000); return; }
    if (!name) { toast("이름을 적어 주세요"); return; }
    if (name === me.name) { dlg.close(); return; }
    go(name);
  };
  const clr = dlg.querySelector("#who-clear");
  if (clr) clr.onclick = () => go("");
  dlg.querySelector("#who-activity").onclick = () => { dlg.close(); openActivity(); };
  dlg.showModal();
  const inp = dlg.querySelector("#who-input");
  if (inp && !names.length) inp.focus();
}

/* ---------------- 최근 활동 ---------------- */

const hm = (at) => { const m = /T(\d{2}):(\d{2})/.exec(String(at || "")); return m ? `${m[1]}:${m[2]}` : ""; };

// 활동 종류 칩 색 — 새 시편 초록 · 확정 · 지움 주황 · DB 쪽은 테두리 · 나머지 회색
const ACT_TONE = { create: "accept", confirm: "warn", delete: "warn", push: "strong", "rename-db": "strong" };

function activityRowHTML(x) {
  const href = activityHref(x);
  const { code, label } = activityTarget(x);
  const what = `${code ? `<span class="act-code">${esc(code)}</span>` : ""}${label ? `<span class="act-label">${esc(label)}</span>` : ""}`;
  const anon = !String(x.who || "").trim();
  return `<li class="act-row">
      <span class="act-time">${esc(hm(x.at))}</span>
      <span class="act-person${anon ? " is-anon" : ""}"><span class="act-avatar${anon ? " is-anon" : ""}" aria-hidden="true">${anon ? "?" : esc(first(x.who))}</span><span class="act-person-name">${esc(anon ? "이름 없음" : x.who)}</span></span>
      <span class="act-type"><span class="act-chip is-${ACT_TONE[x.act] || "neutral"}">${ACT_ICON[x.act] || ""}${esc(ACT_LABEL[x.act] || x.act)}</span></span>
      <span class="act-target-wrap">${href
        ? `<a href="${esc(href)}" class="act-target">${what}<span class="act-go">${I.go}</span></a>`
        : `<span class="act-target is-static">${what}</span>`}</span>
    </li>`;
}

export async function openActivity() {
  let items = [];
  try { items = (await apiGet("/api/activity")).items || []; } catch (e) { toast("최근 활동을 불러오지 못했어요"); return; }
  const me = (App.me && App.me.name) || "";
  const people = activityPeople(items).filter((x) => x.name !== me);
  const anon = items.some((x) => !String(x.who || "").trim());
  const kinds = Object.keys(ACT_LABEL).filter((k) => items.some((x) => x.act === k));
  const dlg = document.createElement("dialog");
  dlg.className = "ds-dialog activity-dialog";
  dlg.setAttribute("aria-labelledby", "act-title");
  dlg.setAttribute("aria-describedby", "act-desc");
  dlg.innerHTML = `<header class="act-head">
      <div class="act-title-row">
        <div class="ds-title-group"><h2 class="act-title" id="act-title">최근 활동</h2><span class="act-count" id="act-n">${items.length}건</span></div>
        <button type="button" class="ds-close act-close" aria-label="닫기">${I.close}</button>
      </div>
      <p class="act-desc" id="act-desc">누가 시편을 추가 · 고치고 · 지웠는지, 제안서를 확정하고 DB로 보냈는지. 같은 사람이 같은 시편을 이어서 고친 건 한 줄로 모아요(30분 쉬면 새 줄).</p>
      <div class="act-filters">
        <div class="ds-select"><select id="act-who" aria-label="사람 고르기" title="사람"><option value="">모든 사람</option>${me ? `<option value="${esc(me)}">나 (${esc(me)})</option>` : ""}${
          people.map((x) => `<option value="${esc(x.name)}">${esc(x.name)} · ${x.n}</option>`).join("")}${anon ? `<option value="${NOBODY}">이름 없음</option>` : ""}</select>${I.chevron}</div>
        <div class="ds-select"><select id="act-kind" aria-label="활동 종류 고르기" title="종류"><option value="">모든 종류</option>${kinds.map((k) => `<option value="${k}">${esc(ACT_LABEL[k])}</option>`).join("")}</select>${I.chevron}</div>
      </div>
    </header>
    <div class="act-body" id="act-body"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector(".ds-close").onclick = () => dlg.close();
  dlg.addEventListener("close", () => dlg.remove());
  const paint = () => {
    const rows = filterActivity(items, { who: dlg.querySelector("#act-who").value, act: dlg.querySelector("#act-kind").value });
    dlg.querySelector("#act-n").textContent = rows.length === items.length ? `${items.length}건` : `${rows.length}건 / 전체 ${items.length}건`;
    const body = dlg.querySelector("#act-body");
    if (!rows.length) {
      body.innerHTML = `<div class="act-empty" role="status">${ART.activityEmpty}
        <p class="act-empty-text">${items.length ? "고른 조건에 맞는 활동이 없어요" : "아직 기록된 활동이 없어요"}</p>
        <p class="act-empty-desc">${items.length ? "사람이나 종류를 바꿔 보세요." : "시편을 추가하거나 고치면 여기에 쌓여요"}</p></div>`;
      return;
    }
    body.innerHTML = groupByDay(rows).map((g) => `<section class="act-daygroup"><h3 class="act-day">${esc(g.day)}</h3>
      <ul class="act-list">${g.items.map(activityRowHTML).join("")}</ul></section>`).join("");
    body.querySelectorAll("a.act-target").forEach((a) => (a.onclick = () => dlg.close()));
  };
  dlg.querySelector("#act-who").onchange = paint;
  dlg.querySelector("#act-kind").onchange = paint;
  paint();
  dlg.showModal();
}
