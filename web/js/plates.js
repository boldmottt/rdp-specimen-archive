/* RDP 시편 아카이브 — 동판 정보 팝오버 */
import { $, $$, App, apiGet, byId, esc, fmtDate, safeDecode, vName } from "./core.js";
import { archivePlateUse } from "./plate-rules.js";

/* ---------------- 동판 DB 정보 (잠깐 기억) ----------------
 * 배합 탭은 다시 그릴 때마다 도수별 동판의 DB 기록을 보여 준다 — 같은 동판을 매번 묻지 않게 1분 기억한다.
 * DB 에 없는 동판(새 동판 · 동판 표가 없는 DB)은 null. DB 로 보낸 뒤 바뀌는 것도 1분 뒤에는 다시 묻는다. */
const plateCache = new Map();   // lot → {at, p: Promise<info|null>}
const PLATE_TTL = 60000;
export function plateInfo(lot) {
  const hit = plateCache.get(lot);
  if (hit && Date.now() - hit.at < PLATE_TTL) return hit.p;
  const p = apiGet(`/api/plate/${encodeURIComponent(lot)}`).then((x) => (x && x.ok !== false ? x : null), () => null);
  plateCache.set(lot, { at: Date.now(), p });
  return p;
}

/* ---------------- plate popover ---------------- */
export async function showPlate(lot, anchor) {
  const pop = $("#plate-pop");
  if (!pop) return;
  if (pop.dataset.lot === lot && pop.classList.contains("on")) { pop.classList.remove("on"); return; }
  const r = anchor.getBoundingClientRect();
  // 버튼 아래(자리가 모자라면 위)에 둔다 — 불러온 뒤 내용이 길어지면 다시 맞춘다
  const place = () => {
    const ph = pop.offsetHeight || 200;
    const below = r.bottom + 8;
    pop.style.top = (below + ph > window.innerHeight - 12 ? Math.max(12, r.top - ph - 8) : below) + "px";
  };
  pop.dataset.lot = lot;
  pop.innerHTML = '<div class="pp-load">불러오는 중…</div>';
  pop.style.left = Math.max(12, Math.min(window.innerWidth - 320, r.left)) + "px";
  pop.style.top = "0px";
  pop.classList.add("on");
  place();
  const info = await plateInfo(lot);
  if (pop.dataset.lot !== lot) return;          // 기다리는 사이 다른 동판을 눌렀다
  const curPid = safeDecode((location.hash.match(/#\/p\/([^/]+)/) || [])[1] || "");
  // 아카이브 쪽은 동판 대장과 같은 규칙(archivePlateUse: 작업 정보 동판 · 도수별 동판 · 배합 줄의 동판) —
  // 팝오버와 대장이 다른 시편 목록을 보이지 않게. DB 에만 있는 등록(usedBy)은 덧붙인다.
  const rows = new Map();
  (archivePlateUse(App.patterns, vName).get(String(lot).trim()) || [])
    .forEach((a) => rows.set(a.pid, { id: a.pid, vid: a.vid, project: a.project, code: a.code, layers: new Set(a.layers) }));
  ((info && info.usedBy) || []).forEach((u) => {
    if (!rows.has(u.id)) rows.set(u.id, { id: u.id, vid: "", project: u.project, code: u.code, layers: new Set() });
    if (u.layer) rows.get(u.id).layers.add(u.layer);
  });
  if (!info && !rows.size) { pop.innerHTML = '<div class="pp-load">동판 정보가 없습니다</div>'; place(); return; }
  const used = [...rows.values()].sort((a, b) => `${a.project} ${a.code}`.localeCompare(`${b.project} ${b.code}`, "ko", { numeric: true })).map((u) => {
    const vs = (byId(u.id) || {}).variations || [];
    const v = vs.find((x) => x.id === u.vid) || vs[0];   // 그 동판을 쓰는 컬러로 연다(공통 동판만 쓰면 첫 컬러)
    const href = `#/p/${encodeURIComponent(u.id)}${v ? "/" + encodeURIComponent(v.id) : ""}`;
    const here = curPid === u.id;
    const layers = [...u.layers].sort((a, b) => a.localeCompare(b, "ko", { numeric: true })).join("·");
    return `<li${here ? ' class="here"' : ""}><a href="${href}" data-goto="1">${esc(u.project)} ${esc(u.code)}</a><span>${esc(layers)}${here ? `${layers ? " · " : ""}현재` : ""}</span></li>`;
  }).join("");
  // rdp.db 에 없는 동판(새 동판 · 동판 표가 없는 DB)이어도 아카이브에서 쓰는 시편은 보여 준다 — 동판 대장과 같게
  const meta = info
    ? `<div class="pp-meta">${esc([info.type, info.size].filter(Boolean).join(" · ") || "—")}</div>
      ${info.note ? `<div class="pp-note">${esc(info.note)}</div>` : ""}
      ${info.created ? `<div class="pp-date">${esc(fmtDate(info.created))}</div>` : ""}`
    : `<div class="pp-meta">rdp.db 에 이 동판 정보가 없습니다</div>`;
  pop.innerHTML = `<div class="pp-title">${esc(info ? info.lot : lot)}</div>
      ${meta}
      ${used ? `<div class="pp-sub">이 동판에 들어간 패턴</div><ul>${used}</ul>` : ""}
      ${location.hash === "#/plates" ? "" : `<a class="pp-all" href="#/plates" data-goto="1">동판 대장 전체 보기 →</a>`}`;
  $$("[data-goto]", pop).forEach((a) => (a.onclick = () => pop.classList.remove("on")));
  place();
}

document.addEventListener("click", (e) => {
  const pop = $("#plate-pop");
  if (!pop || !pop.classList.contains("on")) return;
  if (pop.contains(e.target) || e.target.closest("[data-plate]")) return;
  pop.classList.remove("on");
});
