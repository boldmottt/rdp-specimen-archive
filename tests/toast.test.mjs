// 알림이 떠 있는 시간 — 짧은 알림은 그대로, 긴 안내는 읽을 만큼 (web/js/core.js toastMs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { toastMs } from "../web/js/core.js";

test("짧은 '저장됨'은 기본 1.8초 그대로", () => {
  assert.equal(toastMs("저장됨"), 1800);
});

test("부른 쪽이 더 길게 정했으면 그 값", () => {
  assert.equal(toastMs("저장됨", 3500), 3500);
});

test("긴 안내는 글자 수만큼 더 — 최대 9초", () => {
  const long = "복제됨 — 패턴 코드를 새로 넣고 저장하세요 (사진·별점·상태·배합 결과는 비웠어요)";
  assert.ok(toastMs(long) > 3500);
  assert.equal(toastMs("가".repeat(500)), 9000);
});
