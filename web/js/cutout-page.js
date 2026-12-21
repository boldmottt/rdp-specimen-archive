/* RDP 시편 아카이브 — 사진 정리 (#/cutout)
 *
 * 왜 있나
 *   시편을 찍은 사진에는 배경이 같이 들어와서, 아카이브에 넣기 전에 시편만 잘라내는 일을
 *   매번 손으로 반복해야 했다. 여기서는
 *     1) 사진을 여러 장 떨어뜨리면 시편 사각형을 자동으로 찾아 주고(미리보기는 낮은 해상도),
 *        네 모서리를 끌어 고칠 수 있다.
 *     2) "잘라 넣기" 를 누르면 원본 해상도 그대로 잘라 서버의 등록 대기(_intake/)에 넣는다.
 *     3) 등록 대기 목록에서 패턴 코드·컬러를 적고 [기존 패턴에 컬러로] 또는 [새 패턴으로] 보낸다.
 *   자르기와 정보 넣기를 나눈 이유: 한 사진에 시편이 여러 개일 수 있어서.
 *
 * 되돌리기: main.js 의 #/cutout 라우트 · catalog.js 의 버튼 · 이 파일과 cutout.css 를 지우면 된다.
 *   서버 쪽은 intake_store.py + server.py 의 /api/intake 네 줄.
 */
import { $, $$, App, apiGet, apiPut, apiUpload, confirmDialog, esc, normalizeDoc, revOf, toast } from "./core.js";
import { newDoc } from "./editor.js";
import { quadsFromGray, quadOutSize, quadPixels, sampleQuad, orderQuad, nextVariationId, hitEdge, refineQuadFromGray, rotateData90 } from "./cutout-rules.js";

const CS = { queue: [], work: null, pending: [], busy: false, edge: -1, pick: null };

/* ---------------- 자동 사각형 검출 (미리보기 축소본에서) ---------------- */
/**
 * 사진 안의 시편 네 점(quad)들을 정규화 좌표(0~1) 로 돌려준다 (한 장에 여러 개면 전부).
 * 기울어 찍힌 시편도 방향(모멘트)을 보고 기울어진 사각형으로 잡는다.
 * 계산은 cutout-rules.js 에 있다(브라우저 없이 테스트한다). 여기서는 축소본 캔버스만 만든다.
 */
function previewGray(img) {
  const maxSide = 600;
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * s));
  const h = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < w * h; i += 4, j++) g[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
  return { gray: g, w, h };
}

export function detectQuads(img) {
  const { gray, w, h } = previewGray(img);
  return quadsFromGray(gray, w, h);
}

/* ---------------- 미리보기 (낮은 해상도) + 모서리 끌기 ---------------- */
const MAX_PREVIEW = 760;

function paintWork() {
  const wk = CS.work;
  if (!wk) return;
  const cv = $("#cut-canvas"), ctx = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(wk.img, 0, 0, W, H);
  // 상자 바깥은 어둡게 — 상자 안만 다시 그려 밝게 남긴다 (한 장에 여러 개일 때도 같다)
  ctx.fillStyle = "rgba(12,14,18,0.56)";
  ctx.fillRect(0, 0, W, H);
  wk.quads.forEach((q) => {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(q[0][0] * W, q[0][1] * H);
    for (let i = 1; i < 4; i++) ctx.lineTo(q[i][0] * W, q[i][1] * H);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(wk.img, 0, 0, W, H);
    ctx.restore();
  });
  wk.quads.forEach((q, i) => {
    const pts = q.map(([x, y]) => [x * W, y * H]);
    const on = i === wk.sel;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < 4; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.closePath();
    ctx.strokeStyle = on ? "#ff7a1a" : "#8fb7ff";
    ctx.lineWidth = on ? 2.5 : 1.5;
    ctx.stroke();
    // 번호 배지 (어느 상자가 몇 번째로 잘라질지)
    const bx = Math.min(...pts.map((p) => p[0])) + 4, by = Math.min(...pts.map((p) => p[1])) + 4;
    ctx.fillStyle = on ? "#ff7a1a" : "#8fb7ff";
    ctx.fillRect(bx, by, 22, 20);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), bx + 7, by + 11);
    if (on) {
      // 현재 잡았거나 가리키는 변(선분) 강조 표시
      if (CS.edge >= 0 && CS.edge < 4) {
        const a = pts[CS.edge], b = pts[(CS.edge + 1) % 4];
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.strokeStyle = "#ffe066";
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }
      ctx.fillStyle = "#fff"; ctx.strokeStyle = "#ff7a1a"; ctx.lineWidth = 2;
      pts.forEach(([hx, hy]) => {
        ctx.fillRect(hx - 6, hy - 6, 12, 12);
        ctx.strokeRect(hx - 6, hy - 6, 12, 12);
      });
    }
  });
  // 대략 찍기 모드: 사용자가 찍은 점과 연결선 표시
  if (CS.pick && CS.pick.length) {
    const pp = CS.pick.map(([x, y]) => [x * W, y * H]);
    ctx.beginPath();
    ctx.moveTo(pp[0][0], pp[0][1]);
    for (let i = 1; i < pp.length; i++) ctx.lineTo(pp[i][0], pp[i][1]);
    ctx.strokeStyle = "#00d4ff";
    ctx.lineWidth = 2;
    ctx.stroke();
    pp.forEach(([px, py]) => {
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#00d4ff";
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }
  const dim = $("#cut-dim");
  if (dim) {
    const q = wk.quads[wk.sel];
    const sz = q ? quadOutSize(q, wk.natW, wk.natH) : { w: 0, h: 0 };
    dim.textContent = `${wk.natW}×${wk.natH} 사진 · 상자 ${wk.sel + 1}/${wk.quads.length} — 펼칠 크기 ${sz.w}×${sz.h}px (원본 해상도 기준)`;
  }
  const btn = $("#cut-confirm");
  if (btn) btn.textContent = wk.quads.length > 1 ? `상자 ${wk.quads.length}개 잘라 등록 대기에 넣기` : "잘라 등록 대기에 넣기";
}

/** 꼭짓점 드래그 중 원본 이미지에서 5배 확대한 루페를 반대편에 표시 */
function drawLoupe(nx, ny) {
  const wk = CS.work, cv = $("#cut-canvas"), lp = $("#cut-loupe");
  if (!wk || !cv || !lp) return;
  const SIZE = lp.width, ZOOM = 5;
  const lctx = lp.getContext("2d");
  // 미리보기 1px 당 원본 픽셀 수 — 원본(wk.img)에서 직접 잘라 선명하게 확대
  const scale = wk.natW / Math.max(1, cv.width);
  const sw = (SIZE / ZOOM) * scale, sh = (SIZE / ZOOM) * scale;
  const cx = nx * wk.natW, cy = ny * wk.natH;
  lctx.fillStyle = "#111";
  lctx.fillRect(0, 0, SIZE, SIZE);
  lctx.drawImage(wk.img, cx - sw / 2, cy - sh / 2, sw, sh, 0, 0, SIZE, SIZE);
  // 십자선 + 현재 꼭짓점 위치
  const mid = SIZE / 2;
  lctx.strokeStyle = "rgba(255,255,255,0.85)";
  lctx.lineWidth = 1;
  lctx.beginPath();
  lctx.moveTo(mid, 0); lctx.lineTo(mid, SIZE);
  lctx.moveTo(0, mid); lctx.lineTo(SIZE, mid);
  lctx.stroke();
  lctx.beginPath();
  lctx.arc(mid, mid, 5, 0, Math.PI * 2);
  lctx.strokeStyle = "#ff7a1a";
  lctx.lineWidth = 2;
  lctx.stroke();
  // 작업 중인 쪽의 반대편에 띄운다
  lp.classList.toggle("right", nx < 0.5);
  lp.classList.toggle("left", nx >= 0.5);
  lp.hidden = false;
}

function hideLoupe() {
  const lp = $("#cut-loupe");
  if (lp) lp.hidden = true;
}

function setPickMode(on) {
  CS.pick = on ? [] : null;
  const btn = $("#cut-rough");
  if (btn) btn.classList.toggle("active", Boolean(on));
  if (on) toast("시편 네 모서리를 대략 찍어 주세요 (0/4)");
  paintWork();
}

function bindCanvas() {
  const cv = $("#cut-canvas");
  let drag = null;       // {kind:"corner", i} | {kind:"edge", e, ox, oy, q0} | {kind:"move", ox, oy, q0}
  const local = (e) => {
    const b = cv.getBoundingClientRect();
    return { x: (e.clientX - b.left) * (cv.width / b.width), y: (e.clientY - b.top) * (cv.height / b.height) };
  };
  const inside = (q, px, py, W, H) => {          // 점-다각형 (사각형이 기울어도 들어오나)
    let c = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const xi = q[i][0] * W, yi = q[i][1] * H, xj = q[j][0] * W, yj = q[j][1] * H;
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  };

  cv.addEventListener("pointerdown", (e) => {
    const wk = CS.work;
    if (!wk || CS.busy) return;
    const p = local(e), W = cv.width, H = cv.height;
    // 0) 대략 찍기 모드 — 네 점을 찍으면 주변 경계로 자동 맞춤
    if (CS.pick) {
      e.preventDefault();
      CS.pick.push([Math.min(1, Math.max(0, p.x / W)), Math.min(1, Math.max(0, p.y / H))]);
      if (CS.pick.length < 4) {
        toast(`모서리 찍기 (${CS.pick.length}/4)`);
        paintWork();
        return;
      }
      if (!wk.gray) wk.gray = previewGray(wk.img);
      const snapped = refineQuadFromGray(wk.gray.gray, wk.gray.w, wk.gray.h, CS.pick);
      wk.quads.push(snapped);
      wk.sel = wk.quads.length - 1;
      setPickMode(false);
      toast("경계에 맞춰 상자를 추가했습니다");
      return;
    }
    // 1) 지금 고른 상자의 꼭짓점을 잡았나 — 자유롭게 옮긴다(기울이기 · 투시)
    const cur = wk.quads[wk.sel];
    if (cur) {
      let hit = -1;
      cur.forEach(([x, y], i) => { if (Math.hypot(x * W - p.x, y * H - p.y) <= 14) hit = i; });
      if (hit >= 0) {
        drag = { kind: "corner", i: hit };
        drawLoupe(cur[hit][0], cur[hit][1]);
      } else {
        // 2) 꼭짓점이 아니면 변(선분) 8px 이내인지 확인 — 변 평행이동
        const edge = hitEdge(cur, p.x, p.y, W, H, 8);
        if (edge >= 0) {
          CS.edge = edge;
          drag = { kind: "edge", e: edge, ox: p.x, oy: p.y, q0: cur.map(([x, y]) => [x, y]) };
          paintWork();
        }
      }
    }
    // 3) 아니면 안을 누른 상자를 고른다 (위에 있는 것부터) — 고른 채로 끌면 통째로 옮긴다
    if (!drag) {
      for (let i = wk.quads.length - 1; i >= 0; i--) {
        if (inside(wk.quads[i], p.x, p.y, W, H)) {
          wk.sel = i;
          CS.edge = -1;
          drag = { kind: "move", ox: p.x, oy: p.y, q0: wk.quads[i].map(([x, y]) => [x, y]) };
          paintWork();
          break;
        }
      }
    }
    if (drag) { cv.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  cv.addEventListener("pointermove", (e) => {
    const wk = CS.work;
    if (!wk) return;
    const W = cv.width, H = cv.height, p = local(e);
    if (!drag) {
      // 호버 시 가까운 변 표시
      if (CS.pick || !wk.quads[wk.sel]) return;
      const cur = wk.quads[wk.sel];
      const onCorner = cur.some(([x, y]) => Math.hypot(x * W - p.x, y * H - p.y) <= 14);
      const nextEdge = onCorner ? -1 : hitEdge(cur, p.x, p.y, W, H, 8);
      if (nextEdge !== CS.edge) { CS.edge = nextEdge; paintWork(); }
      return;
    }
    if (!wk.quads[wk.sel]) return;
    if (drag.kind === "corner") {
      const nx = Math.min(1, Math.max(0, p.x / W)), ny = Math.min(1, Math.max(0, p.y / H));
      wk.quads[wk.sel][drag.i] = [nx, ny];
      drawLoupe(nx, ny);
    } else if (drag.kind === "edge") {
      const i0 = drag.e, i1 = (drag.e + 1) % 4;
      const dx = (p.x - drag.ox) / W, dy = (p.y - drag.oy) / H;
      const xs = [drag.q0[i0][0], drag.q0[i1][0]], ys = [drag.q0[i0][1], drag.q0[i1][1]];
      const ddx = Math.min(1 - Math.max(...xs), Math.max(-Math.min(...xs), dx));
      const ddy = Math.min(1 - Math.max(...ys), Math.max(-Math.min(...ys), dy));
      const next = drag.q0.map(([x, y]) => [x, y]);
      next[i0] = [drag.q0[i0][0] + ddx, drag.q0[i0][1] + ddy];
      next[i1] = [drag.q0[i1][0] + ddx, drag.q0[i1][1] + ddy];
      wk.quads[wk.sel] = next;
    } else {
      const dx = (p.x - drag.ox) / W, dy = (p.y - drag.oy) / H;
      const xs = drag.q0.map((a) => a[0]), ys = drag.q0.map((a) => a[1]);
      const ddx = Math.min(1 - Math.max(...xs), Math.max(-Math.min(...xs), dx));
      const ddy = Math.min(1 - Math.max(...ys), Math.max(-Math.min(...ys), dy));
      wk.quads[wk.sel] = drag.q0.map(([x, y]) => [x + ddx, y + ddy]);
    }
    paintWork();
  });
  const end = () => {
    drag = null;
    CS.edge = -1;
    hideLoupe();
    paintWork();
  };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
  cv.addEventListener("pointerleave", () => { if (!drag && CS.edge !== -1) { CS.edge = -1; paintWork(); } });
}

/* ---------------- 사진 한 장 → 미리보기 ---------------- */
function showWork(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, MAX_PREVIEW / Math.max(img.naturalWidth, img.naturalHeight));
      const W = Math.max(1, Math.round(img.naturalWidth * s)), H = Math.max(1, Math.round(img.naturalHeight * s));
      const cv = $("#cut-canvas");
      cv.width = W; cv.height = H;
      // 한 사진에 시편이 여러 개면 전부 상자로 잡는다. 못 찾으면 사진 전체 하나로 시작
      const found = detectQuads(img);
      const quads = found.length ? found : [[[0, 0], [1, 0], [1, 1], [0, 1]]];
      CS.work = { file, name: file.name, url, img, natW: img.naturalWidth, natH: img.naturalHeight, quads, sel: 0 };
      $("#cut-work").hidden = false;
      $("#cut-name").textContent = file.name;
      $("#cut-count2").textContent = CS.pending.length ? `남은 사진 ${CS.pending.length}장` : "";
      paintWork();
      resolve();
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast(`사진을 열지 못했습니다: ${file.name}`); resolve(); };
    img.src = url;
  });
}

function nextPhoto() {
  if (CS.work || CS.busy) return;
  if (!CS.pending.length) { $("#cut-work").hidden = true; return; }
  const f = CS.pending.shift();
  showWork(f);
}

/* ---------------- 원본 해상도로 잘라 등록 대기로 ---------------- */
async function cutAndSend() {
  const wk = CS.work;
  if (!wk || CS.busy) return;
  CS.busy = true;
  let done = 0;
  try {
    let bmp;
    try { bmp = await createImageBitmap(wk.file); } catch (e) { throw new Error("이 사진을 브라우저가 열지 못했습니다"); }
    // 원근 변환은 픽셀을 직접 샘플링하므로 원본 픽셀을 한 번 읽어 둔다
    const sc = document.createElement("canvas");
    sc.width = bmp.width; sc.height = bmp.height;
    const sctx = sc.getContext("2d", { willReadFrequently: true });
    sctx.drawImage(bmp, 0, 0);
    const srcData = sctx.getImageData(0, 0, bmp.width, bmp.height).data;
    const n = wk.quads.length;
    const sizes = [];
    for (let i = 0; i < n; i++) {
      const q = wk.quads[i];
      const sz = quadOutSize(q, bmp.width, bmp.height);
      let outW = sz.w, outH = sz.h;
      let outData = sampleQuad(srcData, bmp.width, bmp.height, quadPixels(q, bmp.width, bmp.height), outW, outH);
      // 시편은 가로가 길다 — 세로로 나오면 시계방향 90도 돌려 가로로 맞춘다
      if (outH > outW) {
        const r = rotateData90(outData, outW, outH);
        outData = r.data; outW = r.w; outH = r.h;
      }
      const oc = document.createElement("canvas");
      oc.width = outW; oc.height = outH;
      oc.getContext("2d").putImageData(new ImageData(outData, outW, outH), 0, 0);
      const blob = await new Promise((res) => oc.toBlob(res, "image/jpeg", 0.95));
      if (!blob) throw new Error("잘라낸 이미지를 만들지 못했습니다");
      const src = n > 1 ? `${wk.name} #${i + 1}` : wk.name;
      const r2 = await fetch(`/api/intake?src=${encodeURIComponent(src)}&w=${outW}&h=${outH}`, {
        method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob,
      });
      const j = await r2.json().catch(() => ({}));
      if (!r2.ok || j.ok === false) throw new Error(j.error || "등록 대기에 넣지 못했습니다");
      done++;
      sizes.push(`${outW}×${outH}`);
    }
    if (bmp.close) bmp.close();
    URL.revokeObjectURL(wk.url);
    CS.work = null;
    toast(n > 1 ? `상자 ${n}개를 등록 대기에 넣었습니다 (${sizes.join(", ")})` : `등록 대기에 넣었습니다 (${sizes[0]}px)`);
    await loadQueue();
  } catch (e) {
    // 일부만 들어갔으면 그 상자는 뺀다 — 다시 누를 때 같은 것이 두 번 들어가지 않게
    if (done && CS.work) {
      CS.work.quads.splice(0, done);
      CS.work.sel = 0;
      paintWork();
      await loadQueue();
    }
    toast((done ? `${done}개는 넣고 ` : "") + (e.message || "잘라내기 실패"));
  } finally {
    CS.busy = false;
    nextPhoto();          // 남은 사진이 있으면 이어서, 없으면 작업칸을 접는다
  }
}

/* ---------------- 등록 대기 목록 ---------------- */
async function loadQueue() {
  try {
    const j = await apiGet("/api/intake");
    CS.queue = j.items || [];
  } catch (e) {
    CS.queue = [];
  }
  paintQueue();
}

function paintQueue() {
  const box = $("#cut-list");
  if (!box) return;
  $("#cut-count").textContent = CS.queue.length ? `${CS.queue.length}개` : "";
  if (!CS.queue.length) {
    box.innerHTML = `<p class="cut-empty">등록 대기가 비어 있습니다. 사진을 넣고 잘라 넣으면 여기에 쌓입니다.</p>`;
    return;
  }
  box.innerHTML = CS.queue.map((it) => `
    <div class="cut-item" data-id="${esc(it.id)}">
      <img class="cut-thumb" src="/api/intake/${encodeURIComponent(it.id)}/img" alt="" loading="lazy">
      <div class="cut-meta">
        <label>패턴 코드<input data-f="code" list="cut-codes" value="${esc(it.code || "")}" placeholder="예: M-01120-M1"></label>
        <label>컬러 코드<input data-f="colorCode" value="${esc(it.colorCode || "")}" placeholder="예: BK"></label>
        <label>컬러명<input data-f="colorName" value="${esc(it.colorName || "")}" placeholder="예: 블랙"></label>
        <div class="cut-src">${esc(it.src || "")} · ${it.w || "?"}×${it.h || "?"}px</div>
      </div>
      <div class="cut-acts">
        <button type="button" class="btn" data-act="merge">기존 패턴에 컬러로</button>
        <button type="button" class="btn-line" data-act="new">새 패턴으로</button>
        <button type="button" class="btn-line" data-act="del">지우기</button>
      </div>
    </div>`).join("");
  // 패턴 코드 자동완성 — 이미 있는 시편 코드
  let dl = $("#cut-codes");
  if (!dl) { dl = document.createElement("datalist"); dl.id = "cut-codes"; document.body.appendChild(dl); }
  dl.innerHTML = App.patterns.map((p) => `<option value="${esc((p.pattern || {}).code || "")}">${esc(p.project)} · ${esc((p.pattern || {}).nameKo || (p.pattern || {}).name || "")}</option>`).join("");
  box.querySelectorAll("input[data-f]").forEach((inp) => {
    inp.addEventListener("change", async () => {
      const item = inp.closest(".cut-item");
      const body = {};
      item.querySelectorAll("input[data-f]").forEach((x) => { body[x.dataset.f] = x.value; });
      try {
        await fetch(`/api/intake/${encodeURIComponent(item.dataset.id)}`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
      } catch (e) { toast("저장 실패"); }
    });
  });
}

function itemOf(el) {
  const row = el.closest(".cut-item");
  const it = CS.queue.find((x) => x.id === row.dataset.id);
  if (it) {
    // 칸에 방금 친 값이 CS.queue 에는 아직 없다(저장은 change 때) — 화면 값을 먼저 읽는다
    row.querySelectorAll("input[data-f]").forEach((x) => { it[x.dataset.f] = x.value; });
  }
  return it;
}

async function deleteItem(it) {
  const ok = await confirmDialog({ title: "등록 대기에서 지우기", body: `${it.src || "사진"} 을(를) 지울까요?`, ok: "지우기", danger: true });
  if (!ok) return;
  await fetch(`/api/intake/${encodeURIComponent(it.id)}`, { method: "DELETE" });
  await loadQueue();
}

/* ---------------- 기존 패턴에 컬러로 합치기 ---------------- */
function mergeDialog(it) {
  return new Promise((resolve) => {
    const opts = App.patterns.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    let dlg = document.getElementById("cut-merge-dlg");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "cut-merge-dlg"; dlg.className = "confirm-dialog cut-merge-dlg"; document.body.appendChild(dlg); }
    dlg.innerHTML = `<form method="dialog">
      <h3>기존 패턴에 컬러로 넣기</h3>
      <p class="cut-merge-sub">${esc(it.src || "")} · ${it.w || "?"}×${it.h || "?"}px</p>
      <label class="cut-merge-row">대상 패턴
        <input id="cut-merge-filter" placeholder="패턴 코드·이름으로 좁히기" autocomplete="off">
      </label>
      <select id="cut-merge-pid" size="6" class="cut-merge-list"></select>
      <div class="cut-merge-grid">
        <label>컬러 코드<input id="cut-merge-cc" value="${esc(it.colorCode || "")}" placeholder="예: BK"></label>
        <label>컬러명<input id="cut-merge-cn" value="${esc(it.colorName || "")}" placeholder="예: 블랙"></label>
      </div>
      <div class="cf-btns"><button type="button" data-ans="0" class="btn-line">취소</button><button type="button" data-ans="1" class="btn">넣기</button></div>
    </form>`;
    const sel = dlg.querySelector("#cut-merge-pid");
    const flt = dlg.querySelector("#cut-merge-filter");
    const fill = () => {
      const q = flt.value.trim().toLowerCase();
      const list = opts.filter((p) => !q || String(p.id).toLowerCase().includes(q) || String((p.pattern || {}).code || "").toLowerCase().includes(q) || String((p.pattern || {}).nameKo || "").toLowerCase().includes(q));
      sel.innerHTML = list.map((p) => `<option value="${esc(p.id)}">${esc(p.project)} · ${esc((p.pattern || {}).code || "")} ${esc((p.pattern || {}).nameKo || (p.pattern || {}).name || "")} (${(p.variations || []).length}색)</option>`).join("") || `<option disabled>없음</option>`;
      // 패턴 코드를 적어 두었으면 그 코드가 들어간 패턴을 먼저 고른다
      if (it.code) {
        const hit = list.find((p) => String((p.pattern || {}).code || "").toLowerCase() === it.code.toLowerCase()) || list.find((p) => String((p.pattern || {}).code || "").toLowerCase().includes(it.code.toLowerCase()));
        if (hit) sel.value = hit.id;
      }
    };
    fill();
    flt.addEventListener("input", fill);
    dlg.querySelectorAll("[data-ans]").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.ans === "1" ? { pid: sel.value, colorCode: dlg.querySelector("#cut-merge-cc").value.trim(), colorName: dlg.querySelector("#cut-merge-cn").value.trim() } : null;
      dlg.close(); resolve(v);
    }));
    dlg.showModal();
  });
}

async function mergeInto(it) {
  const pick = await mergeDialog(it);
  if (!pick || !pick.pid) return;
  try {
    const data = await apiGet("/api/patterns");
    const src = (data.patterns || []).find((p) => p.id === pick.pid);
    if (!src) throw new Error("대상 패턴을 찾지 못했습니다 (그 사이 지워졌을 수 있습니다)");
    normalizeDoc(src);
    const doc = JSON.parse(JSON.stringify(src));
    const cc = String(pick.colorCode || "").trim();
    if (cc && (doc.variations || []).some((v) => String(v.colorCode || "").trim().toLowerCase() === cc.toLowerCase())) {
      const ok = await confirmDialog({ title: "같은 컬러 코드가 이미 있습니다", body: `${doc.pattern.code} 에 '${cc}' 컬러가 이미 있습니다.\n그래도 새 컬러로 추가할까요?`, ok: "추가" });
      if (!ok) return;
    }
    const vid = nextVariationId(doc);
    const seq = Number(vid.slice(1));
    doc.variations = doc.variations || [];
    doc.variations.push({ id: vid, colorName: pick.colorName, colorCode: pick.colorCode, coating: [], status: "", date: "", images: [], mixes: [], note: "" });
    doc.nextVarSeq = seq + 1;
    let r = await apiPut(`/api/patterns/${encodeURIComponent(pick.pid)}`, doc, revOf(src));
    // 사진을 패턴 폴더로 올린다 — 성공해야 등록 대기에서 지운다 (실패하면 다시 시도할 수 있게)
    const blob = await (await fetch(`/api/intake/${encodeURIComponent(it.id)}/img`)).blob();
    const up = await apiUpload(pick.pid, vid, 1, blob);
    const v = doc.variations.find((x) => x.id === vid);
    v.images = [up.file];
    await apiPut(`/api/patterns/${encodeURIComponent(pick.pid)}`, doc, r.rev || "");
    await fetch(`/api/intake/${encodeURIComponent(it.id)}`, { method: "DELETE" });
    await loadQueue();
    // 목록 화면도 새 컬러를 알도록 다시 받는다
    try {
      const fresh = await apiGet("/api/patterns");
      App.patterns = (fresh.patterns || []).map((p) => normalizeDoc(p));
    } catch (e) {}
    toast(`${doc.pattern.code} 에 ${pick.colorCode || pick.colorName || "새 컬러"} 를 넣었습니다`);
  } catch (e) {
    toast("합치지 못했습니다: " + (e.message || e));
  }
}

/* ---------------- 새 패턴으로 ---------------- */
async function toNewPattern(it) {
  const d = newDoc();
  d.pattern.code = it.code || "";
  const v0 = d.variations[0];
  v0.colorCode = it.colorCode || "";
  v0.colorName = it.colorName || "";
  const blob = await (await fetch(`/api/intake/${encodeURIComponent(it.id)}/img`)).blob();
  const f = new File([blob], `${it.id}.jpg`, { type: "image/jpeg" });
  App.newDraft = d;
  App.newPhotos = [{ file: f, rect: null, url: URL.createObjectURL(blob) }];
  location.hash = "#/new";
}

/* ---------------- 화면 ---------------- */
export function renderCutout() {
  document.body.classList.remove("prop-mode");
  $("#view").innerHTML = `<div class="wrap cut-page">
      <div class="pl-head"><h1>사진 정리</h1>
        <span class="pl-sub">사진을 떨어뜨리면 시편만 잘라 등록 대기에 넣습니다 — 미리보기는 낮은 해상도, 잘라낸 파일은 원본 해상도 그대로</span></div>
      <div id="cut-drop" class="cut-drop">
        <input type="file" id="cut-file" accept="image/*" multiple hidden>
        <button type="button" class="btn" id="cut-pick">사진 고르기</button>
        <span>또는 여기로 끌어다 놓기 · 여러 장 한 번에</span>
      </div>
      <div id="cut-work" class="cut-work" hidden>
        <div class="cut-stage">
          <canvas id="cut-canvas"></canvas>
          <canvas id="cut-loupe" class="cut-loupe" width="180" height="180" hidden></canvas>
        </div>
        <div class="cut-side">
          <div id="cut-name" class="cut-name"></div>
          <div id="cut-count2" class="cut-dim"></div>
          <div id="cut-dim" class="cut-dim"></div>
          <div class="cut-boxbtns">
            <button type="button" class="btn-line" id="cut-add">+ 상자 추가</button>
            <button type="button" class="btn-line" id="cut-remove">이 상자 빼기</button>
            <button type="button" class="btn-line" id="cut-square">수평수직으로 펴기</button>
            <button type="button" class="btn-line" id="cut-rough">대략 찍기 → 자동으로 잡기</button>
          </div>
          <button type="button" class="btn" id="cut-confirm">잘라 등록 대기에 넣기</button>
          <button type="button" class="btn-line" id="cut-skip">건너뛰기</button>
          <button type="button" class="btn-line" id="cut-reset">자동으로 다시 잡기</button>
          <p class="cut-tip">모서리 네 점은 각각 자유롭게 끌 수 있습니다 — 기울이거나 사다리꼴(투시)이 돼도
            네 점을 시편 꼭짓점에 맞추면 반듯한 직사각형으로 펴집니다. 상자 안을 누르면 그 상자가 골라지고(주황색),
            안을 끌면 통째로 옮겨집니다. 빠진 시편은 <b>+ 상자 추가</b>, 기울어진 것을 축에 맞추려면 <b>수평수직으로 펴기</b>.</p>
        </div>
      </div>
      <h2 class="cut-h2">등록 대기 <span id="cut-count"></span></h2>
      <div id="cut-list" class="cut-list"></div>
      <datalist id="cut-codes"></datalist>
    </div>`;

  bindCanvas();
  const inp = $("#cut-file");
  $("#cut-pick").onclick = () => inp.click();
  inp.onchange = () => { addFiles(inp.files); inp.value = ""; };
  const drop = $("#cut-drop");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
  $("#cut-confirm").onclick = cutAndSend;
  $("#cut-skip").onclick = () => { if (CS.work) { URL.revokeObjectURL(CS.work.url); CS.work = null; nextPhoto(); } };
  $("#cut-reset").onclick = () => {
    if (!CS.work) return;
    const qs = detectQuads(CS.work.img);
    CS.work.quads = qs.length ? qs : [[[0, 0], [1, 0], [1, 1], [0, 1]]];
    CS.work.sel = 0;
    paintWork();
  };
  $("#cut-add").onclick = () => {
    const wk = CS.work;
    if (!wk) return;
    // 새 상자 — 가운데쯤에 만든 뒤 이미 있는 상자와 겹치면 조금씩 비켜 놓는다
    let x = 0.30, y = 0.30, w = 0.34, h = 0.34;
    const hit = (q) => {
      const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
      return Math.min(...xs) < x + w && Math.max(...xs) > x && Math.min(...ys) < y + h && Math.max(...ys) > y;
    };
    let k = 0;
    while (wk.quads.some(hit) && k++ < 12) { x = Math.min(0.60, x + 0.05); y = Math.min(0.60, y + 0.05); }
    wk.quads.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    wk.sel = wk.quads.length - 1;
    paintWork();
  };
  $("#cut-remove").onclick = () => {
    const wk = CS.work;
    if (!wk) return;
    if (wk.quads.length <= 1) { toast("상자가 하나뿐입니다 — 모서리를 끌어 고치세요"); return; }
    wk.quads.splice(wk.sel, 1);
    wk.sel = Math.max(0, Math.min(wk.sel, wk.quads.length - 1));
    paintWork();
  };
  $("#cut-square").onclick = () => {          // 기울어진 상자를 축에 맞춘 사각형으로 되돌리기
    const wk = CS.work;
    if (!wk || !wk.quads[wk.sel]) return;
    const q = orderQuad(wk.quads[wk.sel]);
    const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys), x2 = Math.max(...xs), y2 = Math.max(...ys);
    wk.quads[wk.sel] = [[x, y], [x2, y], [x2, y2], [x, y2]];
    paintWork();
  };

  $("#cut-rough").onclick = () => {
    if (!CS.work) return;
    setPickMode(!CS.pick);
  };
  $("#cut-list").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const it = itemOf(btn);
    if (!it) return;
    if (btn.dataset.act === "del") deleteItem(it);
    else if (btn.dataset.act === "merge") mergeInto(it);
    else if (btn.dataset.act === "new") toNewPattern(it);
  });
  loadQueue();
  nextPhoto();
}

function addFiles(list) {
  const files = [...list].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  if (!files.length) { toast("사진 파일이 없습니다"); return; }
  CS.pending.push(...files);
  nextPhoto();
}
