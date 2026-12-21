/* 사진 정리 규칙 (cutout-rules.js) 단위 테스트 — 브라우저 없이 돈다 */
import test from "node:test";
import assert from "node:assert/strict";
import { otsu, biggestBlob, rectFromGray, rectsFromGray, nextVariationId, orderQuad, quadsFromGray, quadOutSize, homography, sampleQuad, pointToSegDist, hitEdge, refineQuadFromGray, rotateData90 } from "../web/js/cutout-rules.js";

/** w×h 회색조: 어두운 배경 + 가운데 밝은 사각형 */
function scene(w, h, rect, bg = 40, fg = 210) {
  const g = new Uint8Array(w * h).fill(bg);
  if (rect) {
    for (let y = rect.y; y < rect.y + rect.h; y++)
      for (let x = rect.x; x < rect.x + rect.w; x++) g[y * w + x] = fg;
  }
  return g;
}

test("otsu — 두 봉우리 사이의 임계값을 고른다", () => {
  const hist = new Uint32Array(256);
  hist[40] = 900; hist[210] = 100;
  const t = otsu(hist, 1000);
  assert.ok(t >= 40 && t < 210, `임계값 ${t}`);
});

test("biggestBlob — 가장 큰 덩어리의 박스", () => {
  const w = 10, h = 8;
  const mask = new Uint8Array(w * h);
  mask[2 * w + 2] = 1; mask[2 * w + 3] = 1;
  const b = biggestBlob(mask, w, h);
  assert.equal(b.area, 2);
  assert.deepEqual([b.x0, b.x1, b.y0, b.y1], [2, 3, 2, 2]);
});

test("rectFromGray — 가운데 시편을 찾는다", () => {
  const w = 200, h = 120;
  const g = scene(w, h, { x: 30, y: 20, w: 120, h: 60 });
  const r = rectFromGray(g, w, h);
  assert.ok(r, "못 찾음");
  assert.ok(Math.abs(r.x - 30 / w) < 0.02, `x=${r.x}`);
  assert.ok(Math.abs(r.y - 20 / h) < 0.02, `y=${r.y}`);
  assert.ok(Math.abs(r.w - 120 / w) < 0.03, `w=${r.w}`);
  assert.ok(Math.abs(r.h - 60 / h) < 0.03, `h=${r.h}`);
});

test("rectFromGray — 가장자리에 닿은 덩어리(배경)는 시편이 아니다", () => {
  const w = 100, h = 80;
  const g = new Uint8Array(w * h).fill(40);
  // 왼쪽 벽에 붙은 밝은 띠 — 사진 밖으로 이어지는 것은 시편 후보에서 빠진다
  for (let y = 0; y < h; y++) for (let x = 0; x < 30; x++) g[y * w + x] = 210;
  const r = rectFromGray(g, w, h);
  assert.equal(r, null);
});

test("rectFromGray — 단색 사진이면 null", () => {
  assert.equal(rectFromGray(new Uint8Array(50 * 40).fill(120), 50, 40), null);
});

test("nextVariationId — 기존 최댓값 다음 번호", () => {
  assert.equal(nextVariationId({ variations: [{ id: "v01" }, { id: "v02" }] }), "v03");
  assert.equal(nextVariationId({ variations: [], nextVarSeq: 4 }), "v04");
  assert.equal(nextVariationId({ variations: [{ id: "v09" }], nextVarSeq: 2 }), "v10");
  assert.equal(nextVariationId(null), "v01");
});


test("rectsFromGray — 한 사진에 시편이 둘이면 상자도 둘", () => {
  const w = 300, h = 200;
  const g = new Uint8Array(w * h).fill(40);
  for (let y = 20; y < 90; y++) for (let x = 20; x < 140; x++) g[y * w + x] = 210;
  for (let y = 110; y < 180; y++) for (let x = 160; x < 280; x++) g[y * w + x] = 210;
  const rs = rectsFromGray(g, w, h);
  assert.equal(rs.length, 2);
  const xs = rs.map((r) => Math.round(r.x * w)).sort((a, b) => a - b);
  // 가장자리를 살짝 넉넉하게 잡으므로(pad 0.006) 2px 안쪽까지 허용
  assert.ok(Math.abs(xs[0] - 20) <= 3, `첫 상자 x=${xs[0]}`);
  assert.ok(Math.abs(xs[1] - 160) <= 3, `둘째 상자 x=${xs[1]}`);
  assert.ok(Math.abs(rs[0].w * w - 120) <= 5, `상자 너비=${Math.round(rs[0].w * w)}`);
});

test("rectsFromGray — 비슷하게 겹치는 후보는 한 번만", () => {
  const w = 200, h = 120;
  const g = scene(w, h, { x: 30, y: 20, w: 120, h: 60 });
  const rs = rectsFromGray(g, w, h);
  assert.equal(rs.length, 1);
});


/* ---------------- 네 점(quad) · 원근 변환 ---------------- */

test("orderQuad — 어느 순서로 줘도 좌상단부터 시계방향", () => {
  const q = orderQuad([[1, 1], [0, 1], [1, 0], [0, 0]]);
  assert.deepEqual(q, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  // 마름모꼴 — 시작점은 x+y 가 가장 작은 꼭짓점(동점이면 어느 쪽이든), 나머지는 시계방향
  const tilted = orderQuad([[0.5, 0.1], [0.9, 0.5], [0.5, 0.9], [0.1, 0.5]]);
  assert.ok(tilted[0][0] + tilted[0][1] <= 0.61);
  // 연속한 세 점의 외적이 모두 같은 부호 = 볼록하고 한 방향으로 돈다
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const signs = [0, 1, 2, 3].map((i) => Math.sign(cross(tilted[i], tilted[(i + 1) % 4], tilted[(i + 2) % 4])));
  assert.equal(new Set(signs).size, 1);
});

test("quadsFromGray — 기울어진 시편도 기울어진 사각형으로 잡는다", () => {
  const w = 300, h = 200;
  const g = new Uint8Array(w * h).fill(30);
  // 30도 돌린 직사각형을 채운다
  const cx = 150, cy = 100, a = 30 * Math.PI / 180, hw = 80, hh = 40;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - cx, dy = y - cy;
    const u = dx * Math.cos(a) + dy * Math.sin(a);
    const v = -dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(u) <= hw && Math.abs(v) <= hh) g[y * w + x] = 220;
  }
  const qs = quadsFromGray(g, w, h);
  assert.equal(qs.length, 1);
  const q = qs[0].map(([x, y]) => [x * w, y * h]);
  // 기울어진 사각형이므로 축에 맞춘 박스보다 좁아야 한다
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const bboxW = Math.max(...xs) - Math.min(...xs), bboxH = Math.max(...ys) - Math.min(...ys);
  assert.ok(bboxW < 80 * 2 * Math.cos(a) + 40 * 2 * Math.sin(a) + 12, `bboxW=${bboxW}`);
  assert.ok(bboxH < 80 * 2 * Math.sin(a) + 40 * 2 * Math.cos(a) + 12, `bboxH=${bboxH}`);
});

test("homography — 단위 사각형을 네 점으로 정확히 보낸다", () => {
  const quad = [[10, 20], [210, 0], [230, 90], [0, 110]];
  const h = homography([[0, 0], [1, 0], [1, 1], [0, 1]], quad);
  const f = (x, y) => [(h[0] * x + h[1] * y + h[2]) / (h[6] * x + h[7] * y + 1), (h[3] * x + h[4] * y + h[5]) / (h[6] * x + h[7] * y + 1)];
  quad.forEach(([X, Y], i) => {
    const [x, y] = f([[0, 0], [1, 0], [1, 1], [0, 1]][i][0], [[0, 0], [1, 0], [1, 1], [0, 1]][i][1]);
    assert.ok(Math.abs(x - X) < 1e-6 && Math.abs(y - Y) < 1e-6, `꼭짓점 ${i}: (${x},${y}) vs (${X},${Y})`);
  });
});

test("quadOutSize — 마주보는 변의 평균 길이", () => {
  const sz = quadOutSize([[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]], 200, 100);
  assert.deepEqual(sz, { w: 100, h: 50 });       // 0.5×200 = 100, 0.5×100 = 50
});

test("sampleQuad — 원본과 같은 사각형이면 픽셀이 그대로", () => {
  const sw = 6, sh = 4;
  const src = new Uint8ClampedArray(sw * sh * 4);
  for (let i = 0; i < sw * sh; i++) { src[i * 4] = i * 7; src[i * 4 + 1] = 255 - i; src[i * 4 + 2] = 100; src[i * 4 + 3] = 255; }
  const out = sampleQuad(src, sw, sh, [[0, 0], [sw, 0], [sw, sh], [0, sh]], sw, sh);
  for (let i = 0; i < sw * sh * 4; i++) assert.equal(out[i], src[i]);
});

test("sampleQuad — 사다리꼴(투시)도 직사각형으로 펴진다", () => {
  const sw = 20, sh = 20;
  const src = new Uint8ClampedArray(sw * sh * 4).fill(0);
  // 왼쪽 절반 빨강, 오른쪽 절반 파랑
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = (y * sw + x) * 4;
    src[i] = x < sw / 2 ? 250 : 10; src[i + 2] = x < sw / 2 ? 10 : 250; src[i + 3] = 255;
  }
  // 위가 좁고 아래가 넓은 사다리꼴
  const quad = [[5, 0], [15, 0], [20, 20], [0, 20]];
  const out = sampleQuad(src, sw, sh, quad, 20, 20);
  const at = (x, y) => out[(y * 20 + x) * 4];
  assert.ok(at(8, 0) > 150, "왼쪽 위는 빨강");
  assert.ok(at(11, 0) < 100, "오른쪽 위는 파랑");
  assert.ok(at(2, 19) > 200, "왼쪽 아래는 빨강");
});


/* ---------------- 변 집기 · 대략 찍기 자동 맞춤 ---------------- */

test("pointToSegDist — 선분까지의 최단 거리", () => {
  assert.equal(Math.round(pointToSegDist(0, 5, 0, 0, 10, 0)), 5);
  assert.equal(Math.round(pointToSegDist(15, 0, 0, 0, 10, 0)), 5);   // 끝을 넘으면 끝점까지
});

test("hitEdge — 꼭짓점이 아닌 변 근처를 누르면 그 변(0~3)을 돌려준다", () => {
  const q = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];   // 100×100 px 로 보면 10~90
  const W = 100, H = 100;
  assert.equal(hitEdge(q, 50, 12, W, H, 8), 0);     // 위 변
  assert.equal(hitEdge(q, 88, 50, W, H, 8), 1);     // 오른 변
  assert.equal(hitEdge(q, 50, 50, W, H, 8), -1);    // 한가운데는 어느 변도 아님
});

test("refineQuadFromGray — 러프한 네 점을 실제 경계에 맞춘다", () => {
  const w = 200, h = 150;
  const g = new Uint8Array(w * h).fill(30);
  for (let y = 30; y < 120; y++) for (let x = 40; x < 160; x++) g[y * w + x] = 220;
  // 실제보다 조금 큰(바깥) 러프 quad
  const rough = [[0.15, 0.15], [0.85, 0.15], [0.85, 0.85], [0.15, 0.85]];
  const q = refineQuadFromGray(g, w, h, rough);
  const px = q.map(([x, y]) => [Math.round(x * w), Math.round(y * h)]);
  for (const [x, y] of px) {
    assert.ok(Math.abs(x - 40) <= 6 || Math.abs(x - 160) <= 6, `x=${x}`);
    assert.ok(Math.abs(y - 30) <= 6 || Math.abs(y - 120) <= 6, `y=${y}`);
  }
});

test("refineQuadFromGray — 경계가 없으면 러프한 그대로", () => {
  const w = 100, h = 100;
  const g = new Uint8Array(w * h).fill(128);
  const rough = [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]];
  const q = refineQuadFromGray(g, w, h, rough);
  assert.deepEqual(q.map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)]), [[20, 20], [80, 20], [80, 80], [20, 80]]);
});


test("rotateData90 — 시계방향 90도, 가로세로가 바뀐다", () => {
  // 3×2 (w=3, h=2): 왼쪽 위(0,0)=1, 오른쪽 위(2,0)=3 …
  const w = 3, h = 2;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = i + 1; data[i * 4 + 3] = 255; }
  const r = rotateData90(data, w, h);
  assert.equal(r.w, 2);
  assert.equal(r.h, 3);
  const red = (x, y) => r.data[(y * r.w + x) * 4];
  // 원래 (0,0) → (h-1-0, 0) = (1,0)
  assert.equal(red(1, 0), 1);
  // 원래 (2,0) → (1,2)
  assert.equal(red(1, 2), 3);
  // 원래 (0,1) → (0,0)
  assert.equal(red(0, 0), 4);
});
