/* RDP 시편 아카이브 — 동판 정보 팝오버 */
import { $, $$, App, apiGet, byId, esc, fmtDate } from "./core.js";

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
  pop.dataset.lot = lot;
  pop.innerHTML = '<div class="pp-load">불러오는 중…</div>';
  pop.style.left = Math.max(12, Math.min(window.innerWidth - 320, r.left)) + "px";
  pop.style.top = "0px";
  pop.classList.add("on");
  const ph = pop.offsetHeight || 200;
  const below = r.bottom + 8;
  const top = below + ph > window.innerHeight - 12 ? Math.max(12, r.top - ph - 8) : below;
  pop.style.top = top + "px";
  const info = await plateInfo(lot);
  if (pop.dataset.lot !== lot) return;          // 기다리는 사이 다른 동판을 눌렀다
  if (!info) { pop.innerHTML = '<div class="pp-load">동판 정보가 없습니다</div>'; return; }
  const curPid = decodeURIComponent((location.hash.match(/#\/p\/([^/]+)/) || [])[1] || "");
  const rowsMap = new Map();
  (info.usedBy || []).forEach((u) => rowsMap.set(u.id + "|" + (u.layer || ""), { id: u.id, project: u.project, code: u.code, layer: u.layer || "" }));
  App.patterns.forEach((pp) => (pp.variations || []).forEach((vv) => {
    const lp = vv.layerPlates || {};
    Object.keys(lp).forEach((l) => {
      if (lp[l] === lot) rowsMap.set(pp.id + "|" + l, { id: pp.id, project: pp.project, code: pp.pattern.code, layer: l });
    });
  }));
  const rowsArr = Array.from(rowsMap.values()).sort((a, b) => (a.code + a.layer).localeCompare(b.code + b.layer));
  const used = rowsArr.map((u) => {
    const p2 = byId(u.id);
    const vid = p2 && p2.variations && p2.variations[0] ? p2.variations[0].id : "";
    const href = `#/p/${encodeURIComponent(u.id)}${vid ? "/" + encodeURIComponent(vid) : ""}`;
    const here = curPid === u.id;
    return `<li${here ? ' class="here"' : ""}><a href="${href}" data-goto="1">${esc(u.project)} ${esc(u.code)}</a><span>${esc(u.layer)}${here ? " · 현재" : ""}</span></li>`;
  }).join("");
  pop.innerHTML = `<div class="pp-title">${esc(info.lot)}</div>
      <div class="pp-meta">${esc([info.type, info.size].filter(Boolean).join(" · ") || "—")}</div>
      ${info.note ? `<div class="pp-note">${esc(info.note)}</div>` : ""}
      ${info.created ? `<div class="pp-date">${esc(fmtDate(info.created))}</div>` : ""}
      ${used ? `<div class="pp-sub">이 동판에 들어간 패턴</div><ul>${used}</ul>` : ""}
      ${location.hash === "#/plates" ? "" : `<a class="pp-all" href="#/plates" data-goto="1">동판 대장 전체 보기 →</a>`}`;
  $$("[data-goto]", pop).forEach((a) => (a.onclick = () => pop.classList.remove("on")));
}

document.addEventListener("click", (e) => {
  const pop = $("#plate-pop");
  if (!pop || !pop.classList.contains("on")) return;
  if (pop.contains(e.target) || e.target.closest("[data-plate]")) return;
  pop.classList.remove("on");
});
