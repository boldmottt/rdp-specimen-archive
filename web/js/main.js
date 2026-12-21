/* RDP 시편 아카이브 — 라우터 · 부팅 (진입점) */
import { $, $$, App, apiGet, bindDraftSync, claimDraft, clearNewPhotos, esc, loadLS, normalizeDoc, safeDecode, saveLS, saveSmart, toast, writeLocalDraft } from "./core.js";
import { bindWhoSync, loadMe, paintWho } from "./who.js";
import { renderCatalog, saveNewPattern } from "./catalog.js";
import { setShow, paintShowSeg } from "./showroom.js";
import { loadInkCatalog, renderDetail } from "./detail.js";
import { renderArchive, renderArchived, renderCart, renderProposal } from "./proposal.js";
import { renderBoard } from "./board.js";
import { renderPlates } from "./plates-page.js";
import { renderCompare } from "./compare-page.js";
import { renderTidy } from "./tidy-page.js";
import { renderCutout } from "./cutout-page.js";
import { renderReport } from "./report-page.js";
import { E, closeEditor, editorDirty, jsonBlocked, newDoc, openEditor, renderDrawer, saveDraft, syncTabs } from "./editor.js";
import { bindCrop, closeCrop } from "./crop.js";
import { draftHasContent } from "./worklog-draft.js";
import { ART } from "./icons.js";

/* ---------------- router ---------------- */
// 목차 스크롤 위치 — 상세를 보고 [← 목차]·Esc로 돌아오면 보던 자리로 (전에는 맨 위로 튕겼다)
let lastRoute = null;
let catScroll = 0;
let searchNav = false;
export function rerender() {
  const h = location.hash.replace(/^#/, "");
  const prev = lastRoute;
  if (prev === "" && h !== "") catScroll = window.scrollY;
  // 검색창에 쳐서 목차로 온 것이면 결과가 바뀌었으니 맨 위부터
  const restore = h === "" && prev != null && prev !== "" && !searchNav;
  lastRoute = h;
  searchNav = false;
  document.body.classList.remove("board-mode");   // 컬러 보드 전용 인쇄 규칙은 이 화면에서만
  document.body.classList.remove("compare-mode");  // 비교 화면 인쇄 규칙(가로)도 그 화면에서만
  document.body.classList.remove("report-mode");   // 개발 실적 보고서 인쇄 규칙(A4 세로)도 그 화면에서만
  document.body.classList.remove("show-mode");     // 연출 보기는 목차에서만 (renderCatalog 가 다시 켠다)
  const nav = $("#navhome");
  if (nav) nav.style.display = h ? "" : "none";
  if (h === "/new") {
    if (!App.newDraft) App.newDraft = newDoc();
    renderDetail("__new__", null, App.newDraft);
    renderCart();
  } else if (h.indexOf("/p/") === 0) {
    const parts = h.slice(3).split("/");
    renderDetail(safeDecode(parts[0]), parts[1] ? safeDecode(parts[1]) : null);
    renderCart();
  } else if (h === "/compare") {
    renderCompare();
  } else if (h === "/report") {
    renderReport();
  } else if (h === "/tidy") {
    renderTidy();
  } else if (h === "/cutout") {
    renderCutout();
  } else if (h === "/plates") {
    renderPlates();
  } else if (h.indexOf("/board/") === 0) {
    renderBoard(safeDecode(h.slice("/board/".length)));
  } else if (h === "/proposal") {
    renderProposal();
  } else if (h === "/proposals") {
    renderArchive();
  } else if (h.indexOf("/proposals/") === 0) {
    renderArchived(safeDecode(h.slice("/proposals/".length)));
  } else {
    renderCatalog();
    renderCart();
  }
  // 같은 화면을 다시 그린 것(저장·선택 해제 등)이면 보던 자리 그대로
  if (h === prev) return;
  window.scrollTo(0, restore ? catScroll : 0);
}

/* ---------------- boot ---------------- */
async function boot() {
  loadLS();
  // 누가 쓰는지 먼저 — 이 브라우저의 초안이 다른 사람 것이면 비운다(서버의 내 초안을 받기 전에, 무엇이든 저장하기 전에)
  const me = await loadMe();
  if (me) claimDraft(me.name || "");
  paintWho();
  bindWhoSync();
  bindCrop();
  $("#brand").onclick = () => (location.hash = "");
  $("#navhome").onclick = () => (location.hash = "");
  // 기본 보기 ↔ 연출 보기 — 다른 화면에서 눌러도 목차로 가서 그 보기로 연다
  paintShowSeg();
  document.querySelectorAll('#showseg input[name="showmode"]').forEach((r) => (r.onchange = () => {
    setShow(r.value === "1");
    paintShowSeg();
    if (location.hash && location.hash !== "#") location.hash = "";
    else { renderCatalog(); window.scrollTo(0, 0); }
  }));
  $("#cartbtn").onclick = () => (location.hash = "#/proposal");
  // [새 시편] — 작성하다 만 초안(적은 칸 · 담아 둔 사진)이 있으면 이어서 연다. 예전에는 초안만 말없이 새로 만들고
  //   담아 둔 사진은 남겨, 적던 내용이 사라지거나 이전 사진이 새 시편에 따라왔다. 처음부터 하려면 그 화면의 [취소].
  $("#newbtn").onclick = () => {
    if (App.newDraft && (draftHasContent(App.newDraft) || (App.newPhotos || []).length)) {
      const was = location.hash === "#/new";
      location.hash = "#/new";
      toast(was ? "작성 중인 새 시편이에요 — 처음부터 하려면 [취소]를 누르세요" : "작성하던 새 시편을 이어서 열었어요 — 처음부터 하려면 [취소]를 누르세요", 3500);
      return;
    }
    clearNewPhotos();
    App.newDraft = newDoc();
    location.hash = "#/new";
  };
  // 서랍을 닫으면 '새 시편' 화면은 초안(App.newDraft)으로 다시 그린다 — 방금 채운 사진·배합이 보이게
  const closeAndRefresh = async () => {
    await closeEditor();
    if (location.hash === "#/new" && App.newDraft) renderDetail("__new__", null, App.newDraft);
  };
  $("#drawer-close").onclick = () => closeAndRefresh();
  $("#drawer-cancel").onclick = () => closeAndRefresh();
  $("#drawer-scrim").onclick = () => closeAndRefresh();
  // '새 시편' 화면의 [편집] — 초안을 그대로 서랍에서 편집한다(사진·배합 미리 입력)
  window.addEventListener("rdp:edit-new", () => {
    if (!App.newDraft) App.newDraft = newDoc();
    openEditor(null, null, App.newDraft);
  });
  $("#drawer-save").onclick = saveDraft;
  $$("#drawer-tabs button").forEach((b) => (b.onclick = () => {
    if (jsonBlocked()) return;   // 고치던 JSON 글은 그대로 두고 안내만
    E.tab = b.dataset.tab; syncTabs(); renderDrawer();
  }));

  try { await loadInkCatalog(); } catch (e) { /* 아카이브는 목록 없이도 열 수 있다 */ }
  try { App.rdpStatus = await apiGet("/api/rdp/status"); } catch (e) {}

  try {
    const ui = await apiGet("/api/ui");
    if (ui && ui.state) {
      const localTs = Number(App.prop.ts || 0);
      const serverTs = Number(ui.state.ts || 0);
      if (serverTs >= localTs) {
        if (Array.isArray(ui.state.cart)) App.cart = ui.state.cart;
        if (ui.state.prop) App.prop = Object.assign(App.prop, ui.state.prop);
        writeLocalDraft();          // 이 브라우저 사본도 맞춘다(서버를 못 읽는 다음 부팅에도 내 초안이 열리게)
      } else if (localTs) {
        // 이 브라우저 초안이 더 새것 — 이름을 정하며 이어 쓴 초안 · 서버에 못 보낸 변경. 서버의 내 몫으로 올려 둔다
        //   (안 올리면 다른 이름으로 갔다 돌아왔을 때 이 초안이 사라졌다)
        saveLS();
      }
      // 저장된 검색은 서버가 정본(여러 탭·다른 PC 와 맞추기 위해). rev 가 더 크면 서버 것을 쓴다.
      const sfServerRev = Number(ui.state.smartFoldersRev || 0);
      if (Array.isArray(ui.state.smartFolders) && sfServerRev > Number(App.sfRev || 0)) {
        App.smartFolders = ui.state.smartFolders;
        App.sfRev = sfServerRev;
        localStorage.setItem("rdp2-smart", JSON.stringify(App.smartFolders));
        localStorage.setItem("rdp2-sfrev", String(App.sfRev));
      } else if (!Array.isArray(ui.state.smartFolders) && (App.smartFolders || []).length) {
        // 서버에 저장된 검색이 아예 없다(state.json 초기화·새 데이터 폴더) → 이 브라우저의 목록을 다시 올린다.
        //   rev 를 서버 값으로 맞춰야 한다 — 내 rev 가 더 크면 저장할 때마다 409 가 났다.
        App.sfRev = sfServerRev;
        saveSmart();
      } else if (sfServerRev > Number(App.sfRev || 0)) {
        App.sfRev = sfServerRev;
      }
    }
  } catch (e) {}

  try {
    const health = await apiGet("/api/health");
    App.config = health;
    $("#brand-name").textContent = health.brand || "RDP";
    $("#brand-sub").textContent = health.brandSub || "SPECIMEN ARCHIVE";
    document.title = (health.brand || "RDP") + " 시편 아카이브";
    const others = health.otherServers || [];
    if (others.length) {
      toast(`다른 PC(${others.map((o) => o.host).join(", ")})에서도 아카이브 서버가 켜져 있어요 — 같은 시편을 동시에 고치면 저장이 엇갈릴 수 있어요`, 8000);
    }
  } catch (e) {}

  // 저장된 검색이 다른 곳과 맞춰졌을 때(409 복구) 목차의 폴더 칩을 다시 그린다
  window.addEventListener("rdp:folders-changed", () => {
    if (!location.hash || location.hash === "#") renderCatalog();
  });

  // 시편이 많으면(표 보기 수백 줄) 글자마다 다시 그리면 한글 입력이 끊긴다(한 글자에 입력 이벤트가 여러 번) → 잠깐 모아서 그린다
  let qTimer = 0;
  $("#search").addEventListener("input", (e) => {
    App.q = e.target.value;
    clearTimeout(qTimer);
    if (location.hash && location.hash !== "#") { searchNav = true; location.hash = ""; }
    else if (App.patterns.length > 150) qTimer = setTimeout(() => { if (!location.hash || location.hash === "#") renderCatalog(); }, 120);
    else renderCatalog();
  });
  // 검색창 Enter — 결과가 하나면 바로 열고, 여럿이면 첫 결과로 포커스(전에는 아무 일도 없어 Tab 을 40번 넘게 눌러야 했다).
  //   한글 조합 중 Enter 는 글자를 확정하는 것이라 건드리지 않는다
  $("#search").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
    if (location.hash && location.hash !== "#") return;
    const links = $$('#view .card a.media, #view td[data-col="code"] a, #view a.kc-t').filter((a) => a.offsetParent !== null);
    if (!links.length) return;
    e.preventDefault();
    const hrefs = new Set(links.map((a) => a.getAttribute("href")));
    if (hrefs.size === 1) { location.hash = links[0].getAttribute("href"); return; }
    links[0].focus();
    links[0].scrollIntoView({ block: "nearest" });
  });
  // 같은 브라우저의 다른 탭이 바구니 · 제안서 초안을 고치면 이 탭 화면도 맞춘다.
  //   입력 중이면(제안서 칸 · 인라인 칸) 다시 그리지 않는다 — 값은 이미 맞춰졌고 다음 화면부터 보인다
  bindDraftSync(() => {
    renderCart();
    const ae = document.activeElement;
    const typing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable);
    if (typing || $("#drawer").classList.contains("on") || document.querySelector("dialog[open]")) return;
    const h = location.hash;
    if (!h || h === "#" || h === "#/proposal" || h.indexOf("#/p/") === 0) rerender();
  });
  document.addEventListener("keydown", (e) => {
    const ae = document.activeElement;
    const typing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable);
    if (e.key === "/" && !typing) { e.preventDefault(); $("#search").focus(); }
    // Ctrl/⌘+S = 저장 — 편집 서랍이 열려 있으면 서랍을, 새 시편 화면이면 새 시편을 (브라우저 '페이지 저장' 대신)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "s" || e.key === "S")) {
      if (document.querySelector("dialog[open]")) return;
      if ($("#drawer").classList.contains("on")) { e.preventDefault(); saveDraft(); return; }
      if (location.hash === "#/new") {
        e.preventDefault();
        if (typing) ae.blur();   // 쓰던 칸을 먼저 확정(인라인 칸은 blur 때 반영)
        setTimeout(() => saveNewPattern(), 0);
        return;
      }
      if (typing && ae.classList.contains("inline-input")) { e.preventDefault(); ae.blur(); }
      return;
    }
    // 편집 서랍이 열려 있으면 Tab 이 서랍 안에서만 돈다 — 전에는 Shift+Tab 한 번에 가려진 뒤 화면으로 초점이 빠져
    //   보이지 않는 버튼(별점·깃발)을 Enter 로 누를 수 있었다. 확인창 · 자르기 창이 떠 있으면 그쪽이 맡는다
    if (e.key === "Tab" && $("#drawer").classList.contains("on") && !document.querySelector("dialog[open]") && !$("#crop-modal").classList.contains("on")) {
      const items = $$("#drawer button, #drawer input, #drawer select, #drawer textarea, #drawer a[href], #drawer [tabindex]:not([tabindex='-1'])")
        .filter((x) => !x.disabled && x.offsetParent !== null);
      if (items.length) {
        const first = items[0], last = items[items.length - 1];
        const inside = $("#drawer").contains(ae);
        if (!inside || (e.shiftKey && ae === first)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
        else if (!e.shiftKey && ae === last) { e.preventDefault(); first.focus(); }
      }
    }
    if (e.key === "Escape") {
      // Esc는 '지금 하던 것 취소'다 — 인라인 편집·대화상자가 이미 처리했거나 입력 중이면 목차로 나가지 않는다
      if (e.defaultPrevented) return;
      if ($("#crop-modal").classList.contains("on")) return closeCrop();
      if (document.querySelector("dialog[open]")) return;   // 배합 미리보기·확정 저장 대화상자는 스스로 닫힌다
      if ($("#drawer").classList.contains("on")) {
        // 확인 대화상자가 이 Esc 를 받아 바로 닫히지 않게 다음 차례에 연다 (전에는 고친 뒤 Esc 를 눌러도 아무 일도 없었다)
        e.preventDefault();
        setTimeout(() => closeEditor(), 0);
        return;
      }
      // 검색창: 첫 Esc 는 검색어를 지우고 목록도 되돌린다(전에는 글자만 지워지고 목록은 걸러진 채였다), 다음 Esc 는 빠져나오기
      if (ae && ae.id === "search" && ae.value) {
        e.preventDefault();
        ae.value = "";
        App.q = "";
        if (!location.hash || location.hash === "#") renderCatalog();
        return;
      }
      if (typing) { ae.blur(); return; }
      if (location.hash) location.hash = "";
    }
  });

  // 새로고침 · 탭 닫기 — 새 시편 초안(메모리에만 있다)이나 편집 서랍의 저장 안 한 변경이 있으면 브라우저가 한 번 묻는다
  //   (전에는 칸을 채우다 F5 를 누르면 아무 경고 없이 사라졌다)
  window.addEventListener("beforeunload", (e) => {
    if (!(editorDirty() || draftHasContent(App.newDraft) || (App.newPhotos || []).length)) return;
    e.preventDefault();
    e.returnValue = "";   // 옛 브라우저는 이 값이 있어야 묻는다
  });

  try {
    const data = await apiGet("/api/patterns");
    App.patterns = (data.patterns || []).map((pp) => {
      normalizeDoc(pp);
      pp.variations.forEach((vv) => vv.mixes.forEach((mm) => {
        if (mm && mm.result === "planned") mm.result = "plan";
      }));
      return pp;
    });
    App.loadErrors = data.errors || [];
    if (data.errors && data.errors.length) {
      console.warn("load errors", data.errors);
      toast("읽지 못한 시편 파일 " + data.errors.length + "건 — 목차 위 안내를 확인하세요", 5000);
    }
  } catch (e) {
    $("#view").innerHTML = `<div class="wrap"><div class="empty-state">${ART.offline}<h2>서버에 연결할 수 없습니다</h2>
        <p>터미널에서 <code>python3 server.py</code> 를 실행하거나, 폴더의 <b>RDP Archive.command</b> 를 더블클릭하세요.</p>
        <p style="font-size:12px;color:#8d9198">${esc(e.message)}</p></div></div>`;
    return;
  }
  // 부팅이 끝나기 전에(시편 목록을 받는 동안) 검색창에 쳐 둔 글자도 반영한다 — 그때는 입력 처리기가 아직 없었다
  const typed = $("#search").value;
  if (typed && typed !== App.q) App.q = typed;
  renderCart();
  rerender();
}

// 같은 파일이 다른 주소(main.js?v=…)로 한 번 더 실행되면 모든 이벤트가 두 번씩 걸린다
// (Esc가 입력 취소 뒤 목차 이동까지 하던 원인) → 부팅은 한 번만
if (!window.__rdpBooted) {
  window.__rdpBooted = true;
  window.addEventListener("hashchange", rerender);
  boot();
}
