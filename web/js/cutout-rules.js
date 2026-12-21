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

/** mask(0/1) 에서 가장 큰 덩어리의 바운딩 박스 {area,x0,x1,y0,y1} (없으면 null) */
export function biggestBlob(mask, w, h) {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let best = null;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue;
    let sp = 0; stack[sp++] = i; seen[i] = 1;
    let area = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p / w) | 0;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    if (!best || area > best.area) best = { area, x0, x1, y0, y1 };
  }
  return best;
}

/**
 * 회색조(gray, 0~255) → 시편 사각형({x,y,w,h} 정규화 0~1). 못 찾으면 null.
 * 밝은 물체/어두운 물체 둘 다 시도하고, 가장자리에 닿은 덩어리(배경)는 뺀다.
 * 점수 = 박스가 덩어리로 꽉 찬 정도(fill) + 작은 면적 보정.
 */
export function rectFromGray(gray, w, h) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i] & 255]++;
  const thr = otsu(hist, w * h);
  let best = null;
  for (const inv of [false, true]) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) mask[i] = (inv ? gray[i] <= thr : gray[i] > thr) ? 1 : 0;
    const b = biggestBlob(mask, w, h);
    if (!b) continue;
    if (b.x0 <= 1 || b.y0 <= 1 || b.x1 >= w - 2 || b.y1 >= h - 2) continue;  // 배경
    const areaRatio = b.area / (w * h);
    if (areaRatio < 0.02 || areaRatio > 0.97) continue;
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
    const fill = b.area / (bw * bh);
    const score = fill + Math.min(areaRatio, 0.5);
    if (!best || score > best.score) best = { score, b };
  }
  if (!best) return null;
  const { b } = best;
  const pad = 0.006;
  return {
    x: Math.max(0, b.x0 / w - pad),
    y: Math.max(0, b.y0 / h - pad),
    w: Math.min(1, (b.x1 + 1) / w + pad) - Math.max(0, b.x0 / w - pad),
    h: Math.min(1, (b.y1 + 1) / h + pad) - Math.max(0, b.y0 / h - pad),
  };
}

/** 이 시편에 새 컬러(베리에이션) id — v01, v02 … (기존 최댓값 + 1) */
export function nextVariationId(doc) {
  const seq = Math.max(0,
    ...((doc && doc.variations) || []).map((v) => Number((/^v(\d+)$/.exec(v.id || "") || [])[1] || 0)),
    Number((doc && doc.nextVarSeq) || 1) - 1) + 1;
  return "v" + String(seq).padStart(2, "0");
}
