/* 잉크 표시 순서 테스트 — node --test tests/ink-rules.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { INK_PRIORITY, isDefaultInkOrder, moveInk, sortInks } from "../web/js/ink-rules.js";

// 공통 잉크 목록 흉내 — 약칭 · 별칭을 정식명으로
const ALIAS = { MT: "800MT", BK: "700BK", WH: "100WH", RD: "300RD" };
const canon = (n) => ALIAS[n] || n;

test("sortInks — 기본: rdp.db 7색 칼럼 순서 → 나머지 이름순", () => {
  assert.deepEqual(sortInks(["ZZ", "300RD", "800MT", "AA", "100WH"]), ["800MT", "100WH", "300RD", "AA", "ZZ"]);
  assert.deepEqual(sortInks(INK_PRIORITY.slice().reverse()), INK_PRIORITY);
  // 받은 배열은 그대로
  const list = ["100WH", "800MT"];
  sortInks(list);
  assert.deepEqual(list, ["100WH", "800MT"]);
  assert.deepEqual(sortInks(null), []);
});

test("sortInks — 약칭 · 별칭도 정식명 자리로", () => {
  assert.deepEqual(sortInks(["WH", "AA", "MT"], { canon }), ["MT", "WH", "AA"]);
});

test("sortInks — 사용자 순서가 먼저, 거기 없는 잉크는 뒤에 기본 순서로", () => {
  const custom = ["100WH", "AA", "800MT"];
  assert.deepEqual(sortInks(["800MT", "AA", "100WH"], { custom }), ["100WH", "AA", "800MT"]);
  // 새로 생긴 잉크(ZZ · 700BK)는 사용자 순서 뒤 — 그 둘끼리는 기본 순서(7색 먼저)
  assert.deepEqual(sortInks(["ZZ", "800MT", "700BK", "100WH"], { custom }), ["100WH", "800MT", "700BK", "ZZ"]);
  // 별칭으로 적힌 배합도 사용자 순서를 따른다
  assert.deepEqual(sortInks(["MT", "WH"], { canon, custom }), ["WH", "MT"]);
  // 비었거나 이상한 값이면 기본 순서
  assert.deepEqual(sortInks(["AA", "800MT"], { custom: [] }), ["800MT", "AA"]);
  assert.deepEqual(sortInks(["AA", "800MT"], { custom: "800MT" }), ["800MT", "AA"]);
  // 사용자 순서에 같은 이름이 두 번 있으면 앞의 것
  assert.deepEqual(sortInks(["AA", "BB"], { custom: ["BB", "AA", "BB"] }), ["BB", "AA"]);
});

test("isDefaultInkOrder — 기본 순서와 같은지", () => {
  assert.equal(isDefaultInkOrder(["800MT", "700BK", "AA"]), true);
  assert.equal(isDefaultInkOrder(["700BK", "800MT", "AA"]), false);
  assert.equal(isDefaultInkOrder(["MT", "WH"], { canon }), true);
  assert.equal(isDefaultInkOrder([]), true);
});

test("moveInk — 한 칸 · 맨 앞 · 맨 끝, 없는 이름은 그대로", () => {
  const o = ["A", "B", "C", "D"];
  assert.deepEqual(moveInk(o, "C", 1), ["A", "C", "B", "D"]);
  assert.deepEqual(moveInk(o, "B", 2), ["A", "C", "B", "D"]);
  assert.deepEqual(moveInk(o, "D", 0), ["D", "A", "B", "C"]);
  assert.deepEqual(moveInk(o, "A", 3), ["B", "C", "D", "A"]);
  assert.deepEqual(moveInk(o, "A", Infinity), ["B", "C", "D", "A"]);
  assert.deepEqual(moveInk(o, "D", -Infinity), ["D", "A", "B", "C"]);
  assert.deepEqual(moveInk(o, "B", -5), ["B", "A", "C", "D"]);
  assert.deepEqual(moveInk(o, "B", NaN), o);
  assert.deepEqual(moveInk(o, "X", 0), o);
  assert.deepEqual(o, ["A", "B", "C", "D"]);   // 받은 배열은 그대로
});
