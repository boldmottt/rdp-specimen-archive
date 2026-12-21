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
import { quadsFromGray, quadOutSize, quadPixels, sampleQuad, orderQuad, nextVariationId, hitEdge, rotateData90, rotatedSize, rotateQuad } from "./cutout-rules.js";

const CS = { queue: [], work: null, pending: [], busy: false, edge: -1, zoom: 2 };

/* ---------------- 자동 사각형 검출 (미리보기 축소본에서) ---------------- */
/**
 * 사진 안의 시편 네 점(quad)들을 정규화 좌표(0~1) 로 돌려준다 (한 장에 여러 개면 전부).
 * 기울어 찍힌 시편도 방향(모멘트)을 보고 기울어진 사각형으로 잡는다.
 * 계산은 cutout-rules.js 에 있다(브라우저 없이 테스트한다). 여기서는 축소본 캔버스만 만든다.
 */
/** 현재 작업 사진의 총 회전 각도(도) — 90도 회전 + 미세 회전 */
function totalDeg(wk) {
  return ((wk && wk.rot) || 0) * 90 + ((wk && wk.fine) || 0);
}

/** img(또는 ImageBitmap)를 deg(도, 시계방향)만큼 돌려 w×h 영역에 맞춘다 */
function drawRotated(ctx, img, deg, w, h) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const rad = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const rw = iw * c + ih * s, rh = iw * s + ih * c;
  const scale = Math.min(w / Math.max(1, rw), h / Math.max(1, rh));
  const dw = iw * scale, dh = ih * scale;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  if (rad) ctx.rotate(rad);
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

function previewGray(img, deg = 0) {
  const maxSide = 600;
  const { w: natW, h: natH } = rotatedSize(img.naturalWidth, img.naturalHeight, deg);
  const s = Math.min(1, maxSide / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * s));
  const h = Math.max(1, Math.round(natH * s));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  drawRotated(ctx, img, deg, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < w * h; i += 4, j++) g[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
  return { gray: g, w, h };
}

export function detectQuads(img, deg = 0) {
  const { gray, w, h } = previewGray(img, deg);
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
  const deg = totalDeg(wk);
  drawRotated(ctx, wk.img, deg, W, H);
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
    drawRotated(ctx, wk.img, deg, W, H);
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
  const dim = $("#cut-dim");
  if (dim) {
    const q = wk.quads[wk.sel];
    if (q) {
      const sz = quadOutSize(q, wk.natW, wk.natH);
      dim.textContent = `${wk.natW}×${wk.natH} 사진 · 상자 ${wk.sel + 1}/${wk.quads.length} — 펼칠 크기 ${sz.w}×${sz.h}px (원본 해상도 기준)`;
    } else {
      dim.textContent = `${wk.natW}×${wk.natH} 사진 · 상자 없음 — + 상자 추가로 만드세요`;
    }
  }
  const btn = $("#cut-confirm");
  if (btn) btn.textContent = wk.quads.length > 1 ? `상자 ${wk.quads.length}개 잘라 등록 대기에 넣기` : "잘라 등록 대기에 넣기";
}

/** 꼭짓점 드래그 중 원본 이미지에서 5배 확대한 루페를 반대편에 표시 */
function drawLoupe(nx, ny) {
  const wk = CS.work, cv = $("#cut-canvas"), lp = $("#cut-loupe");
  if (!wk || !cv || !lp) return;
  const SIZE = lp.width, ZOOM = Math.max(0.5, Number(CS.zoom) || 2);
  const lctx = lp.getContext("2d");
  // 미리보기 1px 당 원본 픽셀 수 — 원본(wk.img)에서 직접 잘라 회전 반영해 선명하게 확대
  const scale = wk.natW / Math.max(1, cv.width);
  const sw = (SIZE / ZOOM) * scale, sh = (SIZE / ZOOM) * scale;
  const rad = (totalDeg(wk) * Math.PI) / 180;
  // 회전된 좌표(nx, ny) → 원본 이미지 픽셀 좌표(cx, cy)
  const dx = (nx - 0.5) * wk.natW, dy = (ny - 0.5) * wk.natH;
  const c = Math.cos(-rad), s = Math.sin(-rad);
  const cx = wk.origW / 2 + dx * c - dy * s;
  const cy = wk.origH / 2 + dx * s + dy * c;
  const mid = SIZE / 2;
  const pad = Math.SQRT2, sw2 = sw * pad, sh2 = sh * pad, dest = SIZE * pad;
  lctx.fillStyle = "#111";
  lctx.fillRect(0, 0, SIZE, SIZE);
  lctx.save();
  lctx.translate(mid, mid);
  if (rad) lctx.rotate(rad);
  lctx.drawImage(wk.img, cx - sw2 / 2, cy - sh2 / 2, sw2, sh2, -dest / 2, -dest / 2, dest, dest);
  lctx.restore();
  // 십자선 + 현재 꼭짓점 위치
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
      if (!wk.quads[wk.sel]) return;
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
      // 한 사진에 시편이 여러 개면 전부 상자로 잡는다. 못 찾으면 0개로 시작
      const quads = detectQuads(img);
            CS.work = { file, name: file.name, url, img, rot: 0, fine: 0, origW: img.naturalWidth, origH: img.naturalHeight, natW: img.naturalWidth, natH: img.naturalHeight, quads, sel: quads.length ? 0 : -1 };
      const fineIn = $("#cut-fine-in");
      if (fineIn) fineIn.value = "0";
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

/** 현재 사진의 회전 상태(rot, fine)를 적용하고 캔버스 크기와 상자 좌표를 함께 갱신한다 */
function applyRotation(nextRot, nextFine) {
  const wk = CS.work;
  if (!wk || CS.busy) return;
  const oldDeg = totalDeg(wk), oldW = wk.natW, oldH = wk.natH;
  wk.rot = ((nextRot % 4) + 4) % 4;
  wk.fine = Math.round(Math.max(-45, Math.min(45, nextFine)) * 10) / 10;
  const newDeg = totalDeg(wk);
  const { w: newW, h: newH } = rotatedSize(wk.origW, wk.origH, newDeg);
  wk.natW = newW; wk.natH = newH;
  const s = Math.min(1, MAX_PREVIEW / Math.max(newW, newH));
  const cv = $("#cut-canvas");
  cv.width = Math.max(1, Math.round(newW * s));
  cv.height = Math.max(1, Math.round(newH * s));
  const delta = newDeg - oldDeg;
  if (delta) wk.quads = wk.quads.map((q) => rotateQuad(q, oldW, oldH, newW, newH, delta));
  const fineIn = $("#cut-fine-in");
  if (fineIn) fineIn.value = String(wk.fine);
  CS.edge = -1;
  paintWork();
}

/** 현재 사진을 90도 회전(dir: -1 왼쪽, +1 오른쪽)하고 상자 좌표도 같이 돌린다 */
function rotateWork(dir) {
  const wk = CS.work;
  if (!wk || CS.busy) return;
  applyRotation((wk.rot || 0) + (dir >= 0 ? 1 : -1), wk.fine || 0);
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
  if (!wk.quads.length) { toast("잘라낼 상자가 없습니다 — + 상자 추가로 만드세요"); return; }
  CS.busy = true;
  let done = 0;
  let bmp = null;
  try {
    try { bmp = await createImageBitmap(wk.file); } catch (e) { throw new Error("이 사진을 브라우저가 열지 못했습니다"); }
    // 원근 변환은 픽셀을 직접 샘플링하므로 원본 픽셀을 한 번 읽어 둔다
    const sc = document.createElement("canvas");
    const deg = totalDeg(wk);
    const { w: rw, h: rh } = rotatedSize(bmp.width, bmp.height, deg);
    sc.width = rw;
    sc.height = rh;
    const sctx = sc.getContext("2d", { willReadFrequently: true });
    drawRotated(sctx, bmp, deg, sc.width, sc.height);
    const srcData = sctx.getImageData(0, 0, sc.width, sc.height).data;
    const n = wk.quads.length;
    const sizes = [];
    for (let i = 0; i < n; i++) {
      const q = wk.quads[i];
      const sz = quadOutSize(q, sc.width, sc.height);
      let outW = sz.w, outH = sz.h;
      let outData = sampleQuad(srcData, sc.width, sc.height, quadPixels(q, sc.width, sc.height), outW, outH);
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
    URL.revokeObjectURL(wk.url);
    CS.work = null;
    toast(n > 1 ? `상자 ${n}개를 등록 대기에 넣었습니다 (${sizes.join(", ")})` : `등록 대기에 넣었습니다 (${sizes[0]}px)`);
    await loadQueue();
  } catch (e) {
    // 일부만 들어갔으면 그 상자는 뺀다 — 다시 누를 때 같은 것이 두 번 들어가지 않게
    if (done && CS.work) {
      CS.work.quads.splice(0, done);
      CS.work.sel = CS.work.quads.length ? 0 : -1;
      paintWork();
      await loadQueue();
    }
    toast((done ? `${done}개는 넣고 ` : "") + (e.message || "잘라내기 실패"));
  } finally {
    // 예외가 나더라도 ImageBitmap 메모리를 반드시 해제한다
    if (bmp && bmp.close) bmp.close();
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

/** 항목의 도수 배열을 정리해 돌려준다 (비어 있으면 기본 1도 행 하나) */
function layersOf(it) {
  if (Array.isArray(it && it.layers) && it.layers.length) {
    return it.layers.map((r, i) => ({
      layer: String((r && r.layer) || `${i + 1}도`),
      plate: String((r && r.plate) || ""),
      pattern: String((r && r.pattern) || ""),
    }));
  }
  return [{ layer: "1도", plate: "", pattern: "" }];
}

/** 도수 배열 → variation 에 넣을 layerPlates / layerPatterns 맵 (빈 값 제외) */
function layersToMaps(layers) {
  const layerPlates = {}, layerPatterns = {};
  (layers || []).forEach((r, i) => {
    const key = String((r && r.layer) || `${i + 1}도`).trim();
    const plate = String((r && r.plate) || "").trim();
    const pattern = String((r && r.pattern) || "").trim();
    if (key && plate) layerPlates[key] = plate;
    if (key && pattern) layerPatterns[key] = pattern;
  });
  return { layerPlates, layerPatterns };
}

function renderLayerRows(layers) {
  return layers.map((r, i) => `
    <div class="cut-layer-row" data-lidx="${i}">
      <span class="cut-layer-tag">${esc(r.layer || `${i + 1}도`)}</span>
      <input data-lf="plate" value="${esc(r.plate || "")}" placeholder="동판 번호 (예: 26_136)">
      <input data-lf="pattern" value="${esc(r.pattern || "")}" placeholder="패턴 정보">
      ${layers.length > 1 ? `<button type="button" class="btn-line cut-layer-del" data-act="del-layer" title="이 도수 빼기">×</button>` : `<span class="cut-layer-pad"></span>`}
    </div>`).join("");
}

// 행별 저장 요청 순차화·디바운스 상태 (id -> { timer, inflight, dirty, latest })
const _saveState = new Map();

/** 행별 최신 입력값을 서버에 순차 저장 (이전 요청이 최신 값을 덮지 않도록 보장) */
async function _flushItemRow(id) {
  const st = _saveState.get(id);
  if (!st || st.inflight) {
    if (st) st.dirty = true;
    return;
  }
  st.inflight = true;
  st.dirty = false;
  const payload = st.latest;
  try {
    await fetch(`/api/intake/${encodeURIComponent(id)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
  } catch (e) {
    toast("저장 실패");
  } finally {
    st.inflight = false;
    if (st.dirty) {
      _flushItemRow(id);
    } else if (!st.timer) {
      _saveState.delete(id);
    }
  }
}

/** 등록 대기 항목 1개의 입력값을 서버에 저장 (같은 행은 디바운스·순차화) */
function saveItemRow(row) {
  const id = row.dataset.id;
  const body = {};
  row.querySelectorAll("input[data-f]").forEach((x) => { body[x.dataset.f] = x.value; });
  body.layers = [...row.querySelectorAll(".cut-layer-row")].map((lr, i) => ({
    layer: `${i + 1}도`,
    plate: (lr.querySelector('input[data-lf="plate"]') || {}).value || "",
    pattern: (lr.querySelector('input[data-lf="pattern"]') || {}).value || "",
  }));
  const it = CS.queue.find((x) => x.id === id);
  if (it) Object.assign(it, body);
  let st = _saveState.get(id);
  if (!st) {
    st = { timer: null, inflight: false, dirty: false, latest: body };
    _saveState.set(id, st);
  }
  st.latest = body;
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    st.timer = null;
    _flushItemRow(id);
  }, 150);
}

/** 썸네일 더블클릭 시 큰 이미지 보기 창 */
function openImageModal(src, title) {
  let dlg = document.getElementById("cut-img-dlg");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "cut-img-dlg";
    dlg.className = "confirm-dialog cut-img-dlg";
    dlg.innerHTML = `<div class="cut-img-head"><span id="cut-img-title"></span><button type="button" class="btn-line" id="cut-img-close">닫기</button></div><img id="cut-img-full" alt="">`;
    document.body.appendChild(dlg);
    dlg.querySelector("#cut-img-close").onclick = () => dlg.close();
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }
  dlg.querySelector("#cut-img-title").textContent = title || "";
  dlg.querySelector("#cut-img-full").src = src;
  dlg.showModal();
}

function paintQueue() {
  const box = $("#cut-list");
  if (!box) return;
  $("#cut-count").textContent = CS.queue.length ? `${CS.queue.length}개` : "";
  if (!CS.queue.length) {
    box.innerHTML = `<p class="cut-empty">등록 대기가 비어 있습니다. 사진을 넣고 잘라 넣으면 여기에 쌓입니다.</p>`;
    return;
  }
  box.innerHTML = CS.queue.map((it) => {
    const layers = layersOf(it);
    return `
    <div class="cut-item" data-id="${esc(it.id)}">
      <img class="cut-thumb" src="/api/intake/${encodeURIComponent(it.id)}/img" alt="" title="마우스를 올리면 크게 보이고, 더블클릭하면 전체 창으로 봅니다" loading="lazy">
      <div class="cut-meta">
        <label>패턴 코드<input data-f="code" list="cut-codes" value="${esc(it.code || "")}" placeholder="예: M-01120-M1"></label>
        <label>컬러 코드<input data-f="colorCode" value="${esc(it.colorCode || "")}" placeholder="예: BK"></label>
        <label>컬러명<input data-f="colorName" value="${esc(it.colorName || "")}" placeholder="예: 블랙"></label>
        <div class="cut-layers">
          <div class="cut-layers-head">
            <span>동판 번호 · 패턴 정보</span>
            <button type="button" class="btn-line cut-layer-add" data-act="add-layer">+ 도수 추가</button>
          </div>
          <div class="cut-layers-body">${renderLayerRows(layers)}</div>
        </div>
        <div class="cut-src">${esc(it.src || "")} · ${it.w || "?"}×${it.h || "?"}px</div>
      </div>
      <div class="cut-acts">
        <button type="button" class="btn" data-act="merge">기존 패턴에 컬러로</button>
        <button type="button" class="btn-line" data-act="new">새 패턴으로</button>
        <button type="button" class="btn-line" data-act="del">지우기</button>
      </div>
    </div>`;
  }).join("");
  // 패턴 코드 자동완성 — 이미 있는 시편 코드
  let dl = $("#cut-codes");
  if (!dl) { dl = document.createElement("datalist"); dl.id = "cut-codes"; document.body.appendChild(dl); }
  dl.innerHTML = App.patterns.map((p) => `<option value="${esc((p.pattern || {}).code || "")}">${esc(p.project)} · ${esc((p.pattern || {}).nameKo || (p.pattern || {}).name || "")}</option>`).join("");
  box.querySelectorAll(".cut-item").forEach((row) => {
    row.addEventListener("change", (e) => {
      if (e.target.matches("input[data-f], input[data-lf]")) saveItemRow(row);
    });
  });
}
function itemOf(el) {
  const row = el.closest(".cut-item");
  const it = CS.queue.find((x) => x.id === row.dataset.id);
  if (it) {
    // 칸에 방금 친 값이 CS.queue 에는 아직 없다(저장은 change 때) — 화면 값을 먼저 읽는다
    row.querySelectorAll("input[data-f]").forEach((x) => { it[x.dataset.f] = x.value; });
    it.layers = [...row.querySelectorAll(".cut-layer-row")].map((lr, i) => ({
      layer: `${i + 1}도`,
      plate: (lr.querySelector('input[data-lf="plate"]') || {}).value || "",
      pattern: (lr.querySelector('input[data-lf="pattern"]') || {}).value || "",
    }));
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
    // 사진을 먼저 패턴 폴더로 올린다 — 업로드 실패 시 이미지 없는 변형이 남지 않게
    const blob = await (await fetch(`/api/intake/${encodeURIComponent(it.id)}/img`)).blob();
    const up = await apiUpload(pick.pid, vid, 1, blob);
    doc.variations = doc.variations || [];
    const { layerPlates, layerPatterns } = layersToMaps(it.layers);
    const vNew = { id: vid, colorName: pick.colorName, colorCode: pick.colorCode, coating: [], status: "", date: "", images: [up.file], mixes: [], note: "" };
    if (Object.keys(layerPlates).length) vNew.layerPlates = layerPlates;
    if (Object.keys(layerPatterns).length) vNew.layerPatterns = layerPatterns;
    doc.variations.push(vNew);
    doc.nextVarSeq = seq + 1;
    await apiPut(`/api/patterns/${encodeURIComponent(pick.pid)}`, doc, revOf(src));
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
  const { layerPlates, layerPatterns } = layersToMaps(it.layers);
  if (Object.keys(layerPlates).length) v0.layerPlates = layerPlates;
  if (Object.keys(layerPatterns).length) v0.layerPatterns = layerPatterns;
  const blob = await (await fetch(`/api/intake/${encodeURIComponent(it.id)}/img`)).blob();
  const f = new File([blob], `${it.id}.jpg`, { type: "image/jpeg" });
  App.newDraft = d;
  App.newPhotos = [{ file: f, rect: null, url: URL.createObjectURL(blob) }];
  location.hash = "#/new";
}

/* ---------------- 화면 ---------------- */
export function renderCutout() {
  // 다른 라우트에서 돌아왔을 때 이전 작업 상태가 남아 새 사진을 막지 않도록 초기화
  if (CS.work && CS.work.url) URL.revokeObjectURL(CS.work.url);
  CS.work = null;
  CS.pending = [];
  CS.busy = false;
  CS.edge = -1;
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
            <button type="button" class="btn-line" id="cut-rot-l">↺ 왼쪽 90°</button>
            <button type="button" class="btn-line" id="cut-rot-r">↻ 오른쪽 90°</button>
          </div>
          <div class="cut-fine" id="cut-fine">
            <span>미세</span>
            <button type="button" class="btn-line" data-df="-1">-1°</button>
            <button type="button" class="btn-line" data-df="-0.1">-0.1°</button>
            <input type="number" id="cut-fine-in" min="-45" max="45" step="0.1" value="0" aria-label="미세 회전 각도(도)">
            <button type="button" class="btn-line" data-df="0" title="미세 회전 초기화">0°</button>
            <button type="button" class="btn-line" data-df="0.1">+0.1°</button>
            <button type="button" class="btn-line" data-df="1">+1°</button>
          </div>
          <div class="cut-boxbtns">
            <button type="button" class="btn-line" id="cut-add">+ 상자 추가</button>
            <button type="button" class="btn-line" id="cut-remove">이 상자 빼기</button>
            <button type="button" class="btn-line" id="cut-square">수평수직으로 펴기</button>
          </div>
          <div class="cut-zoom" id="cut-zoom">
            <span>확대</span>
            ${[1.5, 2, 3].map((z) => `<button type="button" class="btn-line${CS.zoom === z ? " active" : ""}" data-z="${z}">×${z}</button>`).join("")}
            <input type="number" id="cut-zoom-in" min="0.5" max="30" step="0.5" value="${CS.zoom}" aria-label="루페 배수 직접 입력">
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
      <div id="cut-hover-pop" class="cut-hover-pop" hidden><img alt=""></div>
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
  $("#cut-rot-l").onclick = () => rotateWork(-1);
  $("#cut-rot-r").onclick = () => rotateWork(1);
  $("#cut-fine").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-df]");
    if (!b || !CS.work) return;
    const df = parseFloat(b.dataset.df);
    applyRotation(CS.work.rot || 0, df === 0 ? 0 : (CS.work.fine || 0) + df);
  });
  $("#cut-fine-in").addEventListener("change", (e) => {
    if (!CS.work) return;
    const v = parseFloat(e.target.value);
    applyRotation(CS.work.rot || 0, Number.isFinite(v) ? v : 0);
  });
  $("#cut-reset").onclick = () => {
    if (!CS.work) return;
    const qs = detectQuads(CS.work.img, totalDeg(CS.work));
    CS.work.quads = qs;
    CS.work.sel = qs.length ? 0 : -1;
    CS.edge = -1;
    paintWork();
  };
  $("#cut-add").onclick = () => {
    const wk = CS.work;
    if (!wk) return;
    const base = wk.quads[wk.sel];
    const hit = (q, cand) => {
      const xs1 = q.map((p) => p[0]), ys1 = q.map((p) => p[1]);
      const xs2 = cand.map((p) => p[0]), ys2 = cand.map((p) => p[1]);
      return Math.min(...xs1) < Math.max(...xs2) && Math.max(...xs1) > Math.min(...xs2) &&
             Math.min(...ys1) < Math.max(...ys2) && Math.max(...ys1) > Math.min(...ys2);
    };
    let next;
    if (base) {
      // 지금 골라 둔 상자와 같은 모양(크기·각도·왜곡)을 복사해 겹치지 않게 비켜 놓는다
      const xs = base.map((p) => p[0]), ys = base.map((p) => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const bw = maxX - minX, bh = maxY - minY, gap = 0.02;
      const shift = (dx, dy) => {
        const cdx = Math.min(1 - maxX, Math.max(-minX, dx));
        const cdy = Math.min(1 - maxY, Math.max(-minY, dy));
        return base.map(([x, y]) => [x + cdx, y + cdy]);
      };
      const tries = [
        [bw + gap, 0], [-(bw + gap), 0], [0, bh + gap], [0, -(bh + gap)],
        [bw + gap, bh + gap], [-(bw + gap), bh + gap], [0.06, 0.06], [-0.06, 0.06], [0.06, -0.06], [-0.06, -0.06],
      ];
      next = tries.map(([dx, dy]) => shift(dx, dy)).find((cand) => !wk.quads.some((q) => hit(q, cand))) || shift(0.05, 0.05);
    } else {
      let x = 0.30, y = 0.30, w = 0.34, h = 0.34, k = 0;
      const mk = () => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      while (wk.quads.some((q) => hit(q, mk())) && k++ < 12) { x = Math.min(0.60, x + 0.05); y = Math.min(0.60, y + 0.05); }
      next = mk();
    }
    wk.quads.push(next);
    wk.sel = wk.quads.length - 1;
    paintWork();
  };
  $("#cut-remove").onclick = () => {
    const wk = CS.work;
    if (!wk || !wk.quads.length) return;
    wk.quads.splice(wk.sel, 1);
    wk.sel = wk.quads.length ? Math.min(wk.sel, wk.quads.length - 1) : -1;
    CS.edge = -1;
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

  const syncZoomUI = (z) => {
    const inpZ = $("#cut-zoom-in");
    if (inpZ && Number(inpZ.value) !== z) inpZ.value = z;
    $$("#cut-zoom button[data-z]").forEach((x) => x.classList.toggle("active", Number(x.dataset.z) === z));
  };
  $("#cut-zoom").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-z]");
    if (!b) return;
    CS.zoom = Number(b.dataset.z) || 2;
    syncZoomUI(CS.zoom);
  });
  $("#cut-zoom-in").addEventListener("input", (e) => {
    const v = parseFloat(e.target.value);
    if (v > 0) { CS.zoom = v; syncZoomUI(CS.zoom); }
  });
  const listEl = $("#cut-list");
  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const row = btn.closest(".cut-item");
    if (btn.dataset.act === "add-layer") {
      const it = itemOf(btn);
      const layers = layersOf(it);
      if (layers.length >= 12) { toast("도수는 최대 12개까지 추가할 수 있습니다"); return; }
      layers.push({ layer: `${layers.length + 1}도`, plate: "", pattern: "" });
      row.querySelector(".cut-layers-body").innerHTML = renderLayerRows(layers);
      saveItemRow(row);
      return;
    }
    if (btn.dataset.act === "del-layer") {
      const it = itemOf(btn);
      const idx = Number(btn.closest(".cut-layer-row").dataset.lidx);
      const layers = layersOf(it);
      if (layers.length <= 1) return;
      layers.splice(idx, 1);
      layers.forEach((r, i) => { r.layer = `${i + 1}도`; });
      row.querySelector(".cut-layers-body").innerHTML = renderLayerRows(layers);
      saveItemRow(row);
      return;
    }
    const it = itemOf(btn);
    if (!it) return;
    if (btn.dataset.act === "del") deleteItem(it);
    else if (btn.dataset.act === "merge") mergeInto(it);
    else if (btn.dataset.act === "new") toNewPattern(it);
  });
  // 썸네일 마우스 호버 시 큰 오버레이(약 720px) + 더블클릭 시 큰 이미지 창
  const pop = $("#cut-hover-pop");
  const popImg = pop.querySelector("img");
  const placePop = (e) => {
    const pad = 16, pw = Math.min(720, window.innerWidth - pad * 2);
    let left = e.clientX + 20;
    if (left + pw > window.innerWidth - pad) left = Math.max(pad, e.clientX - pw - 20);
    const estH = Math.min(540, window.innerHeight * 0.72);
    let top = Math.max(pad, Math.min(window.innerHeight - estH - pad, e.clientY - 160));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  };
  listEl.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const img = e.target.closest(".cut-thumb");
    if (!img) return;
    popImg.src = img.src;
    pop.hidden = false;
    placePop(e);
  });
  listEl.addEventListener("pointermove", (e) => {
    if (!pop.hidden && e.pointerType !== "touch") placePop(e);
  });
  listEl.addEventListener("pointerout", (e) => {
    if (e.target.closest(".cut-thumb")) pop.hidden = true;
  });
  listEl.addEventListener("dblclick", (e) => {
    const img = e.target.closest(".cut-thumb");
    if (!img) return;
    pop.hidden = true;
    const it = itemOf(img);
    openImageModal(img.src, it ? `${it.src || ""} (${it.w || "?"}×${it.h || "?"}px)` : "");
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
