/* RDP 시편 아카이브 — 사진 정리 규칙 (화면을 모르는 순수 함수)
 *
 * 사진에서 시편 사각형을 찾는 계산만 여기 둔다 — 브라우저 없이 tests/cutout.test.mjs 로 검사한다.
 *   otsu(hist)              밝기 히스토그램에서 임계값
 *   biggestBlob(mask, w, h) 이진 마스크에서 가장 큰 덩어리의 바운딩 박스
 *   rectFromGray(gray, w, h) 회색조 픽셀 → 시편 사각형(정규화 0~1) 또는 null
 */

export function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = -1, thr = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = i; }
  }
  return thr;
}

/** mask(0/1) 의 덩어리 전부의 바운딩 박스 [{area,x0,x1,y0,y1}] — 큰 것부터 */
export function allBlobs(mask, w, h) {
  const out = [];
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue;
    let sp = 0; stack[sp++] = i; seen[i] = 1;
    let area = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p / w) | 0;
      area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    out.push({ area, x0, x1, y0, y1, sx, sy, sxx, syy, sxy });
  }
  out.sort((a, b) => b.area - a.area);
  return out;
}

/** mask(0/1) 에서 가장 큰 덩어리의 바운딩 박스 {area,x0,x1,y0,y1} (없으면 null) */
export function biggestBlob(mask, w, h) {
  return allBlobs(mask, w, h)[0] || null;
}

function _iou(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  const uni = a.w * a.h + b.w * b.h - inter;
  return uni > 0 ? inter / uni : 0;
}

/**
 * 회색조(gray, 0~255) → 시편 사각형들 [{x,y,w,h} 정규화 0~1] (큰 것부터).
 * 한 사진에 시편이 여러 개면 전부 나온다. 밝은 물체/어두운 물체 둘 다 시도하고,
 * 가장자리에 닿은 덩어리(배경)는 뺀다. 점수 = 박스가 덩어리로 꽉 찬 정도(fill) + 작은 면적 보정.
 */
export function rectsFromGray(gray, w, h, opt = {}) {
  const max = opt.max || 8;
  const minArea = opt.minArea == null ? 0.02 : opt.minArea;
  const maxArea = opt.maxArea == null ? 0.97 : opt.maxArea;
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i] & 255]++;
  const thr = otsu(hist, w * h);
  const cand = [];
  for (const inv of [false, true]) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) mask[i] = (inv ? gray[i] <= thr : gray[i] > thr) ? 1 : 0;
    for (const b of allBlobs(mask, w, h)) {
      if (b.x0 <= 1 || b.y0 <= 1 || b.x1 >= w - 2 || b.y1 >= h - 2) continue;   // 배경(테두리에 닿음)
      const areaRatio = b.area / (w * h);
      if (areaRatio < minArea || areaRatio > maxArea) continue;
      const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
      const fill = b.area / (bw * bh);
      if (fill < 0.45) continue;                 // 사각형이라기엔 너무 성긴 덩어리
      const pad = 0.006;
      const x = Math.max(0, b.x0 / w - pad);
      const y = Math.max(0, b.y0 / h - pad);
      const x2 = Math.min(1, (b.x1 + 1) / w + pad);
      const y2 = Math.min(1, (b.y1 + 1) / h + pad);
      cand.push({ score: fill + Math.min(areaRatio, 0.5), area: b.area, rect: { x, y, w: x2 - x, h: y2 - y } });
    }
  }
  cand.sort((a, b) => b.area - a.area);
  const out = [];
  for (const c of cand) {
    if (out.some((r) => _iou(r, c.rect) > 0.5)) continue;    // 같은 시편이 두 극성에서 겹쳐 나온 것
    out.push(c.rect);
    if (out.length >= max) break;
  }
  return out;
}

/** 가장 그럴듯한 사각형 하나(없으면 null). 예전 자리 이름 유지. */
export function rectFromGray(gray, w, h) {
  return rectsFromGray(gray, w, h)[0] || null;
}

/** 이 시편에 새 컬러(베리에이션) id — v01, v02 … (기존 최댓값 + 1) */
export function nextVariationId(doc) {
  const seq = Math.max(0,
    ...((doc && doc.variations) || []).map((v) => Number((/^v(\d+)$/.exec(v.id || "") || [])[1] || 0)),
    Number((doc && doc.nextVarSeq) || 1) - 1) + 1;
  return "v" + String(seq).padStart(2, "0");
}

/* ---------------- 네 점(사각형) 과 원근 변환 ----------------
 * 시편은 축에 딱 맞게 찍히지 않는다 — 위에서 비스듬히 찍으면 사다리꼴이 된다.
 * 그래서 상자를 "축에 맞춘 사각형"이 아니라 자유로운 네 점(quad)으로 다루고,
 * 그 네 점을 직사각형으로 펴는 원근 변환(호모그래피)을 쓴다. */

/** 점 넷을 시계방향으로 돌리고, 맨 앞을 좌상단(가장 왼쪽 위)으로 맞춘다. */
export function orderQuad(pts) {
  const P = pts.map(([x, y]) => [x, y]);
  const cx = (P[0][0] + P[1][0] + P[2][0] + P[3][0]) / 4;
  const cy = (P[0][1] + P[1][1] + P[2][1] + P[3][1]) / 4;
  P.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0;
  for (let i = 1; i < 4; i++) if (P[i][0] + P[i][1] < P[k][0] + P[k][1]) k = i;
  return [P[k], P[(k + 1) % 4], P[(k + 2) % 4], P[(k + 3) % 4]];
}

/** 덩어리(모멘트) → 기울어진 최소 사각형의 네 꼭짓점 (정규화 0~1). 균일한 직사각형이면 정확하다. */
export function quadFromBlob(b, w, h) {
  const n = Math.max(1, b.area);
  const cx = b.sx / n, cy = b.sy / n;
  const mxx = b.sxx / n - cx * cx;
  const myy = b.syy / n - cy * cy;
  const mxy = b.sxy / n - cx * cy;
  const th = 0.5 * Math.atan2(2 * mxy, mxx - myy);
  const T = (mxx + myy) / 2, D = Math.sqrt(Math.pow((mxx - myy) / 2, 2) + mxy * mxy);
  const l1 = Math.max(1e-6, T + D), l2 = Math.max(1e-6, T - D);
  const W = Math.sqrt(12 * l1), H = Math.sqrt(12 * l2);
  const ux = Math.cos(th), uy = Math.sin(th), vx = -Math.sin(th), vy = Math.cos(th);
  const hw = W / 2, hh = H / 2;
  const pad = 1.012;         // 가장자리를 살짝 넉넉하게
  const raw = [
    [cx - hw * ux - hh * vx, cy - hw * uy - hh * vy],
    [cx + hw * ux - hh * vx, cy + hw * uy - hh * vy],
    [cx + hw * ux + hh * vx, cy + hw * uy + hh * vy],
    [cx - hw * ux + hh * vx, cy - hw * uy + hh * vy],
  ];
  const ex = (p) => [cx + (p[0] - cx) * pad, cy + (p[1] - cy) * pad];
  return orderQuad(raw.map(ex)).map(([x, y]) => [Math.max(0, Math.min(1, x / w)), Math.max(0, Math.min(1, y / h))]);
}

/** 회색조 → 시편 quad 들 (큰 것부터). 한 사진에 여러 개면 전부. */
export function quadsFromGray(gray, w, h, opt = {}) {
  const max = opt.max || 8;
  const minArea = opt.minArea == null ? 0.02 : opt.minArea;
  const maxArea = opt.maxArea == null ? 0.97 : opt.maxArea;
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i] & 255]++;
  const thr = otsu(hist, w * h);
  const cand = [];
  for (const inv of [false, true]) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) mask[i] = (inv ? gray[i] <= thr : gray[i] > thr) ? 1 : 0;
    for (const b of allBlobs(mask, w, h)) {
      if (b.x0 <= 1 || b.y0 <= 1 || b.x1 >= w - 2 || b.y1 >= h - 2) continue;   // 배경(테두리에 닿음)
      const areaRatio = b.area / (w * h);
      if (areaRatio < minArea || areaRatio > maxArea) continue;
      const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
      const fill = b.area / (bw * bh);
      if (fill < 0.45) continue;
      const q = quadFromBlob(b, w, h);
      cand.push({ area: b.area, q });
    }
  }
  cand.sort((a, b) => b.area - a.area);
  const out = [];
  for (const c of cand) {
    if (out.some((q) => quadIoU(q, c.q) > 0.5)) continue;
    out.push(c.q);
    if (out.length >= max) break;
  }
  return out;
}

function _bbox(q) {
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { x0, y0, x1, y1, area: (x1 - x0) * (y1 - y0) };
}

/** 두 quad 의 겹침(바운딩 박스 기준 IoU) — 같은 시편이 두 극성에서 겹쳐 나온 것 거르기용 */
export function quadIoU(a, b) {
  const A = _bbox(a), B = _bbox(b);
  const ix = Math.max(0, Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0));
  const iy = Math.max(0, Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0));
  const inter = ix * iy;
  const uni = A.area + B.area - inter;
  return uni > 0 ? inter / uni : 0;
}

/** 정규화 quad → 픽셀 좌표 quad */
export function quadPixels(q, sw, sh) {
  return q.map(([x, y]) => [x * sw, y * sh]);
}

/** quad 를 펼쳐 낼 크기(px) — 마주보는 두 변 길이의 평균 */
export function quadOutSize(q, sw, sh) {
  const p = quadPixels(q, sw, sh);
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = (d(p[0], p[1]) + d(p[3], p[2])) / 2;
  const h = (d(p[0], p[3]) + d(p[1], p[2])) / 2;
  return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
}

/** from(네 점) → to(네 점) 원근 변환 계수 8개 (a,b,c,d,e,f,g,h).
 *  x' = (a x + b y + c) / (g x + h y + 1),  y' = (d x + e y + f) / (g x + h y + 1) */
export function homography(from, to) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [X, Y] = to[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
  }
  // 가우스 소거(부분 피벗)
  const n = 8;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (piv !== c) { [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]]; }
    const d = A[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
    x[i] = s / (A[i][i] || 1e-12);
  }
  return x;
}

/** 원근 변환된 이미지를 만든다 — outW×outH 직사각형의 각 픽셀을 quad 안 대응점에서 이중선형 샘플링.
 *  src: 소스 이미지의 RGBA 픽셀(Uint8ClampedArray), sw×sh. quad: 소스 픽셀 좌표의 네 점(좌상→시계). */
export function sampleQuad(src, sw, sh, quad, outW, outH) {
  const out = new Uint8ClampedArray(outW * outH * 4);
  const dst = [[0, 0], [outW, 0], [outW, outH], [0, outH]];
  const h = homography(dst, quad);      // 출력 → 소스
  let o = 0;
  for (let v = 0; v < outH; v++) {
    const py = v + 0.5;
    for (let u = 0; u < outW; u++) {
      const px = u + 0.5;
      const den = h[6] * px + h[7] * py + 1 || 1e-12;
      const sx = (h[0] * px + h[1] * py + h[2]) / den;
      const sy = (h[3] * px + h[4] * py + h[5]) / den;
      let fx = sx - 0.5, fy = sy - 0.5;
      let x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      let x1 = x0 + 1, y1 = y0 + 1;
      x0 = x0 < 0 ? 0 : x0 >= sw ? sw - 1 : x0;
      x1 = x1 < 0 ? 0 : x1 >= sw ? sw - 1 : x1;
      y0 = y0 < 0 ? 0 : y0 >= sh ? sh - 1 : y0;
      y1 = y1 < 0 ? 0 : y1 >= sh ? sh - 1 : y1;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      out[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      out[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      out[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      out[o + 3] = 255;
      o += 4;
    }
  }
  return out;
}

/** 점 (px, py) 에서 선분 (ax, ay)-(bx, by) 까지의 최단 거리(px) */
export function pointToSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * quad 의 네 변(0:0-1, 1:1-2, 2:2-3, 3:3-0) 중 (px, py) 에 tol(px) 이내로
 * 가장 가까운 변의 인덱스를 돌려준다. 없으면 -1.
 */
export function hitEdge(q, px, py, W, H, tol = 8) {
  let best = -1, bestD = tol;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const d = pointToSegDist(px, py, a[0] * W, a[1] * H, b[0] * W, b[1] * H);
    if (d <= bestD) { bestD = d; best = i; }
  }
  return best;
}

/** 점 목록 [[x,y], ...] 에 직교 최소제곱 직선 ax + by + c = 0 (a^2 + b^2 = 1) 피팅 */
function _fitLine(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let cx = 0, cy = 0;
  for (const [x, y] of pts) { cx += x; cy += y; }
  cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) {
    const dx = x - cx, dy = y - cy;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const a = -Math.sin(th), b = Math.cos(th);
  return { a, b, c: -(a * cx + b * cy) };
}

/** 두 점 A, B 를 지나는 정규화 직선 ax + by + c = 0 */
function _lineFromPts(A, B) {
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  const a = -dy / len, b = dx / len;
  return { a, b, c: -(a * A[0] + b * A[1]) };
}

/** 두 직선의 교점 [x, y] (평행에 가까우면 null) */
function _intersect(L1, L2) {
  const det = L1.a * L2.b - L2.a * L1.b;
  if (Math.abs(det) < 1e-5) return null;
  return [(L1.b * L2.c - L2.b * L1.c) / det, (L2.a * L1.c - L1.a * L2.c) / det];
}

/**
 * 러프 quad(정규화 0~1) 의 각 변 주변에서 회색조 그라디언트가 가장 큰 경계점을
 * 여러 개 샘플링해 직선을 피팅하고, 네 직선의 교점으로 정밀 quad 를 만든다.
 * 경계를 찾지 못하거나 교점이 비정상이면 roughQuad 를 그대로 돌려준다.
 */
export function refineQuadFromGray(gray, w, h, roughQuad, opt = {}) {
  if (!roughQuad || roughQuad.length !== 4) return roughQuad;
  const q = orderQuad(roughQuad);
  const P = q.map(([x, y]) => [x * w, y * h]);
  const samples = opt.samples || 24;
  const minGrad = opt.minGrad == null ? 10 : opt.minGrad;
  const at = (x, y) => {
    const xi = Math.max(0, Math.min(w - 1, Math.round(x)));
    const yi = Math.max(0, Math.min(h - 1, Math.round(y)));
    return gray[yi * w + xi];
  };

  const lines = [];
  let fittedCount = 0;
  for (let i = 0; i < 4; i++) {
    const A = P[i], B = P[(i + 1) % 4];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (len < 8) return q;
    const tx = (B[0] - A[0]) / len, ty = (B[1] - A[1]) / len;
    const nx = -ty, ny = tx;
    const band = opt.band != null ? opt.band : Math.max(8, Math.min(28, Math.round(len * 0.14)));
    const pts = [];
    for (let s = 0; s < samples; s++) {
      const u = 0.1 + 0.8 * (s / Math.max(1, samples - 1));
      const mx = A[0] + (B[0] - A[0]) * u;
      const my = A[1] + (B[1] - A[1]) * u;
      let bestG = 0, bestD = 0;
      for (let d = -band; d <= band; d++) {
        const g = Math.abs(at(mx + nx * (d + 1), my + ny * (d + 1)) - at(mx + nx * (d - 1), my + ny * (d - 1)));
        if (g > bestG) { bestG = g; bestD = d; }
      }
      if (bestG >= minGrad) pts.push([mx + nx * bestD, my + ny * bestD]);
    }
    let L = null;
    if (pts.length >= 4) {
      L = _fitLine(pts);
      // 1회 아웃라이어 제거 후 재피팅
      if (L) {
        const dists = pts.map(([x, y]) => Math.abs(L.a * x + L.b * y + L.c));
        const sorted = dists.slice().sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)];
        const inliers = pts.filter((_, k) => dists[k] <= Math.max(2.5, med * 2.2));
        if (inliers.length >= 3) L = _fitLine(inliers) || L;
      }
    }
    if (L) fittedCount++;
    lines.push(L || _lineFromPts(A, B));
  }
  if (!fittedCount || lines.some((l) => !l)) return q;

  const corners = [];
  for (let i = 0; i < 4; i++) {
    const pt = _intersect(lines[(i + 3) % 4], lines[i]);
    if (!pt || pt[0] < -w * 0.15 || pt[0] > w * 1.15 || pt[1] < -h * 0.15 || pt[1] > h * 1.15) return q;
    corners.push([Math.max(0, Math.min(1, pt[0] / w)), Math.max(0, Math.min(1, pt[1] / h))]);
  }
  return orderQuad(corners);
}

/** RGBA 픽셀 배열을 시계방향으로 90도 돌린다 (가로·세로가 바뀐다). */
export function rotateData90(data, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      const di = (x * h + (h - 1 - y)) * 4;    // (x, y) → (h-1-y, x)
      out[di] = data[si]; out[di + 1] = data[si + 1]; out[di + 2] = data[si + 2]; out[di + 3] = data[si + 3];
    }
  }
  return { data: out, w: h, h: w };
}
