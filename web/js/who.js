/* RDP 시편 아카이브 — '나' (누가 쓰는지) · 최근 활동
 *
 * 이름은 서버가 정한다: 터널 로그인 이메일 · LAN 개인 PIN 으로 들어오면 그 사람으로 고정,
 * 아니면 여기서 고른 이름(이 브라우저의 쿠키). 정한 이름은 시편 '추가한 사람 · 마지막 저장',
 * 제안서 '확정한 사람', 고객 피드백, 최근 활동에 남는다. 제안서 초안(담은 시편 · 제목)도 사람마다 따로 저장된다.
 * 규칙(목록 만들기 · 거르기)은 people-rules.js 에 있다.
 */
import { $, App, apiGet, esc, flushUiState, toast } from "./core.js";
import {
  ACT_LABEL, NOBODY, activityHref, activityPeople, cleanName, filterActivity, groupByDay, pickerNames,
} from "./people-rules.js";

const LS_WHO = "rdp2-who";
const LOCK = '<svg class="who-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
// 이름을 아직 안 정했을 때 칩의 사람 모양 (좁은 화면에서는 이름 글자 없이 이것만 보인다 — '?'는 도움말 버튼과 헷갈렸다)
const PERSON = '<svg class="who-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20c1.4-3.4 4.3-5 7.5-5s6.1 1.6 7.5 5"/></svg>';
const first = (name) => (Array.from(String(name || "").trim())[0] || "?").toUpperCase();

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
  const nm = `<b>${esc(me.name)}</b>`;
  if (me.via === "tunnel") return `<p class="who-now">${esc(me.email || "")} 로그인으로 들어와서 ${nm}(으)로 기록돼요.</p>`;
  if (me.via === "pin") return `<p class="who-now">개인 PIN 으로 들어와서 ${nm}(으)로 기록돼요. 다른 사람으로 쓰려면 그 사람 PIN 으로 다시 들어오세요.</p>`;
  if (me.name) return `<p class="who-now">지금 ${nm}(으)로 기록돼요 <span class="muted">— 이 브라우저에만 적용돼요</span></p>`;
  return `<p class="who-now">이름을 정하면 새로 추가하거나 고친 시편 · 확정한 제안서 · 고객 피드백에 누가 했는지 남고, 제안서 초안도 사람마다 따로 저장돼요.</p>`;
}

export function openWho() {
  const me = App.me;
  if (!me) return;
  const names = pickerNames({ users: me.users, known: me.known, patterns: App.patterns, protectedNames: me.protected, here: me.here });
  const dlg = document.createElement("dialog");
  dlg.className = "recipe-preview who-dialog";
  dlg.innerHTML = `<button class="mini-btn recipe-close" type="button">닫기</button>
    <h3>나 <small>누가 쓰는지</small></h3>
    ${statusHTML(me)}
    ${me.locked ? "" : `<div class="who-pick">
      ${names.length ? `<div class="who-names" role="group" aria-label="이름 고르기">${names.map((x) => `<button type="button" class="chip who-chip${x.name === me.name ? " on" : ""}" data-name="${esc(x.name)}"${x.locked ? ` disabled title="개인 PIN · 로그인 이메일로 들어오면 저절로 정해지는 이름이에요"` : ""}><span class="who-dot" aria-hidden="true">${esc(first(x.name))}</span>${esc(x.name)}${x.locked ? LOCK : ""}</button>`).join("")}</div>` : ""}
      <form class="who-new"><input id="who-input" maxlength="30" autocomplete="off" placeholder="${names.length ? "목록에 없으면 새 이름" : "이름 (예: 홍길동)"}" aria-label="새 이름">
        <button class="btn-dark" type="submit">이 이름으로</button>
        ${me.name ? `<button class="btn-line" type="button" id="who-clear">이름 지우기</button>` : ""}</form>
      <p class="recipe-help">이름을 바꾸면 화면을 새로 불러와 그 사람의 제안서 초안을 열어요. 같은 브라우저의 다른 탭도 같은 이름을 써요.</p>
    </div>`}
    <div class="who-foot"><button class="btn-line" type="button" id="who-activity">최근 활동 보기</button></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector(".recipe-close").onclick = () => dlg.close();
  dlg.addEventListener("close", () => dlg.remove());
  const go = async (name) => {
    try { await setName(name); } catch (e) { toast(e.message, 4000); }
  };
  dlg.querySelectorAll(".who-chip:not([disabled])").forEach((b) => (b.onclick = () => {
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

export async function openActivity() {
  let items = [];
  try { items = (await apiGet("/api/activity")).items || []; } catch (e) { toast("최근 활동을 불러오지 못했어요"); return; }
  const me = (App.me && App.me.name) || "";
  const people = activityPeople(items).filter((x) => x.name !== me);
  const anon = items.some((x) => !String(x.who || "").trim());
  const kinds = Object.keys(ACT_LABEL).filter((k) => items.some((x) => x.act === k));
  const dlg = document.createElement("dialog");
  dlg.className = "recipe-preview activity-dialog";
  dlg.innerHTML = `<button class="mini-btn recipe-close" type="button">닫기</button>
    <h3>최근 활동 <small id="act-n">${items.length}건</small></h3>
    <p class="recipe-help">누가 시편을 추가 · 고치고 · 지웠는지, 제안서를 확정하고 DB로 보냈는지. 같은 사람이 같은 시편을 이어서 고친 건 한 줄로 모아요(30분 쉬면 새 줄).</p>
    <div class="act-filters">
      <label>사람 <select id="act-who"><option value="">모두</option>${me ? `<option value="${esc(me)}">나 (${esc(me)})</option>` : ""}${
        people.map((x) => `<option value="${esc(x.name)}">${esc(x.name)} · ${x.n}</option>`).join("")}${anon ? `<option value="${NOBODY}">이름 없음</option>` : ""}</select></label>
      <label>종류 <select id="act-kind"><option value="">모두</option>${kinds.map((k) => `<option value="${k}">${esc(ACT_LABEL[k])}</option>`).join("")}</select></label>
    </div>
    <div id="act-body"></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector(".recipe-close").onclick = () => dlg.close();
  dlg.addEventListener("close", () => dlg.remove());
  const paint = () => {
    const rows = filterActivity(items, { who: dlg.querySelector("#act-who").value, act: dlg.querySelector("#act-kind").value });
    dlg.querySelector("#act-n").textContent = rows.length === items.length ? `${items.length}건` : `${rows.length}건 / 전체 ${items.length}건`;
    const body = dlg.querySelector("#act-body");
    if (!rows.length) {
      body.innerHTML = `<p class="muted act-empty">${items.length ? "고른 조건에 맞는 활동이 없어요" : "아직 기록된 활동이 없어요 — 시편을 추가하거나 고치면 여기에 쌓여요"}</p>`;
      return;
    }
    body.innerHTML = groupByDay(rows).map((g) => `<h4 class="act-day">${esc(g.day)}</h4><ol class="act-list">${g.items.map((x) => {
      const href = activityHref(x);
      const what = esc(x.text || x.id || "");
      return `<li><span class="act-t">${esc(hm(x.at))}</span><b class="act-who${x.who ? "" : " is-anon"}">${esc(x.who || "이름 없음")}</b>
        <span class="act-k act-${esc(x.act)}">${esc(ACT_LABEL[x.act] || x.act)}</span>
        ${href ? `<a href="${esc(href)}" class="act-what">${what}</a>` : `<span class="act-what">${what}</span>`}</li>`;
    }).join("")}</ol>`).join("");
    body.querySelectorAll("a.act-what").forEach((a) => (a.onclick = () => dlg.close()));
  };
  dlg.querySelector("#act-who").onchange = paint;
  dlg.querySelector("#act-kind").onchange = paint;
  paint();
  dlg.showModal();
}
