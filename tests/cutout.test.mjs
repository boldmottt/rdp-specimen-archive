/* 사진 정리 규칙 (cutout-rules.js) 단위 테스트 — 브라우저 없이 돈다 */
import test from "node:test";
import assert from "node:assert/strict";
import { otsu, biggestBlob, rectFromGray, rectsFromGray, nextVariationId } from "../web/js/cutout-rules.js";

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
