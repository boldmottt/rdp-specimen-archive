/* 배합 입력 규칙 테스트 — node --test tests/mix-rules.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import {
  normLayer, layerNo, mixOrder, nextBatchName, freshMix, copyMixTo, nextBatch, blankMix, parseAmount, parseLab, inkSum, mixIssues,
} from "../web/js/mix-rules.js";

test("normLayer — 숫자만 적으면 '도'를 붙인다", () => {
  assert.equal(normLayer("2"), "2도");
  assert.equal(normLayer(" 3 "), "3도");
  assert.equal(normLayer("02"), "2도");
  assert.equal(normLayer("2도"), "2도");
  assert.equal(normLayer(" 1도 "), "1도");
  assert.equal(normLayer("베이스"), "베이스");
  assert.equal(normLayer(""), "");
  assert.equal(layerNo("12도"), 12);
  assert.equal(layerNo(""), 0);
});

test("nextBatchName — 끝 번호 +1 · 글자 순번 · 이미 있는 이름은 건너뛴다", () => {
  assert.equal(nextBatchName(["B1", "B2", "B3"], "B3"), "B4");
  assert.equal(nextBatchName(["B09"], "B09"), "B10", "자릿수를 넘으면 늘린다");
  assert.equal(nextBatchName(["B01"], "B01"), "B02", "앞자리 0 은 유지");
  assert.equal(nextBatchName(["1", "2"], "2"), "3");
  assert.equal(nextBatchName(["1-2"], "1-2"), "1-3");
  assert.equal(nextBatchName(["Z9"], "Z9"), "Z10");
  assert.equal(nextBatchName(["A"], "A"), "B");
  assert.equal(nextBatchName(["a"], "a"), "b");
  assert.equal(nextBatchName(["2-C"], "2-C"), "2-D");
  assert.equal(nextBatchName(["가", "나"], "나"), "다");
  assert.equal(nextBatchName(["기준"], "기준"), "기준-2", "순번이 없으면 -2");
  assert.equal(nextBatchName(["기준", "기준-2"], "기준"), "기준-3");
  assert.equal(nextBatchName(["Z"], "Z"), "Z-2", "Z 다음 글자는 없다");
  assert.equal(nextBatchName(["B1", "B2", "B3"], "B1"), "B4", "이미 있는 B2·B3 은 건너뛴다");
  assert.equal(nextBatchName(["b2"], "B1"), "B3", "대소문자만 다른 이름도 같은 것으로 본다");
  assert.equal(nextBatchName([], ""), "B1");
  assert.equal(nextBatchName(["B1"], ""), "B2");
});

test("freshMix — 결과·실측·기준은 비우고 날짜는 오늘, 잉크·첨가제는 그대로", () => {
  const m = { layer: "1도", batch: "B2", plate: "26_001", inks: { MT: 10 }, thinnerG: 3, result: "ok", isReference: true,
    labSci: { L: 50, a: 1, b: 2 }, labSce: { L: 51, a: 1, b: 2 }, date: "2026-01-01", _id: 7, plateFrom: ["26_000"] };
  const c = freshMix(m, "2026-12-05");
  assert.deepEqual(c.inks, { MT: 10 });
  assert.equal(c.thinnerG, 3);
  assert.equal(c.result, "");
  assert.equal(c.isReference, false);
  assert.equal(c.date, "2026-12-05");
  assert.ok(!("labSci" in c) && !("labSce" in c) && !("_id" in c) && !("plateFrom" in c));
  c.inks.MT = 99;
  assert.equal(m.inks.MT, 10, "원본은 그대로(깊은 복사)");
});

test("copyMixTo — 받는 컬러에 같은 도수·이름이 있으면 -2, -3", () => {
  const m = { layer: "1도", batch: "B1", inks: { MT: 1 } };
  assert.equal(copyMixTo(m, [], "d").batch, "B1");
  assert.equal(copyMixTo(m, [{ layer: "1도", batch: "B1" }], "d").batch, "B1-2");
  assert.equal(copyMixTo(m, [{ layer: "1도", batch: "B1" }, { layer: "1도", batch: "B1-2" }], "d").batch, "B1-3");
  assert.equal(copyMixTo(m, [{ layer: "2도", batch: "B1" }], "d").batch, "B1", "다른 도수면 그대로");
  // Array.map 에 그대로 넘겨도(두 번째 인자가 숫자) 깨지지 않는다 — 예전 freshCopy 버그
  assert.deepEqual([m, { layer: "1도", batch: "B2" }].map((x, i) => copyMixTo(x, i, "d").batch), ["B1", "B2"]);
});

test("nextBatch — 그 도수의 마지막 배치를 이어서, 이름은 다음 번호", () => {
  const mixes = [
    { layer: "1도", batch: "B1", inks: { MT: 10 }, thinnerPct: 30, result: "warn", change: "MT +2" },
    { layer: "2도", batch: "A", inks: { BK: 3 } },
    { layer: "1도", batch: "B2", inks: { MT: 12 }, thinnerPct: 30, result: "ok", isReference: true, change: "MT +2", labSci: { L: 1, a: 2, b: 3 } },
  ];
  const n = nextBatch(mixes, "1도", "26_001", "2026-12-05");
  assert.equal(n.batch, "B3");
  assert.deepEqual(n.inks, { MT: 12 });
  assert.equal(n.thinnerPct, 30);
  assert.equal(n.result, "");
  assert.equal(n.isReference, false);
  assert.equal(n.change, "", "변경 메모는 새 배치에서 새로 적는다");
  assert.equal(n.plate, "26_001");
  assert.ok(!n.labSci);
  assert.equal(nextBatch(mixes, "2도", "", "d").batch, "B");
  const empty = nextBatch(mixes, "3도", "26_009", "d");
  assert.deepEqual([empty.layer, empty.batch, empty.plate, Object.keys(empty.inks).length], ["3도", "B1", "26_009", 0]);
});

test("blankMix — 빈 줄도 이름은 다음 번호로", () => {
  assert.equal(blankMix("1도", "", ["B1", "B2"], "d").batch, "B3");
  assert.equal(blankMix("1도", "", [], "d").batch, "B1");
});

test("parseAmount — 쉼표 소수 · g 붙임 · % (첨가제만) · 음수·글자는 틀림", () => {
  assert.deepEqual(parseAmount(""), { empty: true });
  assert.deepEqual(parseAmount("  "), { empty: true });
  assert.deepEqual(parseAmount("12"), { value: 12 });
  assert.deepEqual(parseAmount("12.5"), { value: 12.5 });
  assert.deepEqual(parseAmount(".5"), { value: 0.5 });
  assert.deepEqual(parseAmount("1,5"), { value: 1.5 });
  assert.deepEqual(parseAmount("12,25"), { value: 12.25 });
  assert.deepEqual(parseAmount("1,000"), { value: 1000 });
  assert.deepEqual(parseAmount("12g"), { value: 12 });
  assert.deepEqual(parseAmount("12 G"), { value: 12 });
  assert.deepEqual(parseAmount("30%", true), { value: 30, pct: true });
  assert.ok(parseAmount("30%").bad, "잉크 칸은 % 를 받지 않는다");
  assert.ok(parseAmount("120%", true).bad);
  assert.ok(parseAmount("-1").bad);
  assert.ok(parseAmount("abc").bad);
  assert.ok(parseAmount("1.2.3").bad);
  assert.ok(parseAmount("1e3").bad, "지수 표기는 실수로 본다");
});

test("inkSum — 잉크 합(g)", () => {
  assert.equal(inkSum({ inks: { MT: 10, BK: 2.5 } }), 12.5);
  assert.equal(inkSum({ inks: {} }), 0);
  assert.equal(inkSum({}), 0);
  assert.equal(inkSum({ inks: { a: 0.1, b: 0.2 } }), 0.3, "소수 오차를 다듬는다");
});

test("mixIssues — 배치 이름 없음 · 같은 도수·배치·동판 중복 · 대소문자만 다름 · 동판 없음", () => {
  const mixes = [
    { layer: "1도", batch: "B1", plate: "26_001" },
    { layer: "1도", batch: "b1", plate: "26_001" },
    { layer: "1도", batch: "B1", plate: "26_002" },
    { layer: "2도", batch: "B1", plate: "26_001" },
    { layer: "1도", batch: "", plate: "26_001" },
  ];
  // B1 · b1 은 DB 키(대소문자를 가린다)로는 다른 배치 — 한 줄만 들어가는 '중복'이 아니라 따로 들어간다고 알린다
  assert.deepEqual(mixIssues(mixes), [["case"], ["case"], [], [], ["batch"]]);
  // 똑같은 이름이면 중복(DB에는 한 줄만), 대소문자만 다른 줄이 함께 있으면 그 줄은 'case'
  assert.deepEqual(mixIssues([
    { layer: "1도", batch: "B1", plate: "26_001" },
    { layer: "1도", batch: "B1", plate: "26_001" },
    { layer: "1도", batch: "b1", plate: "26_001" },
  ]), [["dup"], ["dup"], ["case"]]);
  // 동판이 없으면 DB로 보낼 때 건너뛴다(server._plan_push 의 '동판 없음') — 배치 문제와 함께 알린다
  assert.deepEqual(mixIssues([
    { layer: "1도", batch: "B1", plate: "" },
    { layer: "1도", batch: "", plate: " " },
    { layer: "1도", batch: "B2" },
  ]), [["plate"], ["plate", "batch"], ["plate"]]);
  // 동판은 그 도수의 대표 동판으로 따져 볼 수 있다
  const lp = { "1도": "26_001" };
  assert.deepEqual(mixIssues([{ layer: "1도", batch: "B1" }, { layer: "1도", batch: "B1", plate: "26_001" }], (m) => m.plate || lp[m.layer]), [["dup"], ["dup"]]);
});

test("mixOrder — 도수 번호순, 같은 도수 안에서는 넣은 순서", () => {
  const mixes = [{ layer: "2도" }, { layer: "1도" }, { layer: "10도" }, { layer: "1도" }, { layer: "" }, { layer: "2도" }];
  assert.deepEqual(mixOrder(mixes), [4, 1, 3, 0, 5, 2]);
  assert.deepEqual(mixOrder([]), []);
  assert.deepEqual(mixOrder(undefined), []);
  const before = JSON.stringify(mixes);
  mixOrder(mixes);
  assert.equal(JSON.stringify(mixes), before, "배열은 그대로 둔다(열기만 해도 '변경 있음'이 되지 않게)");
});

test("parseLab — 음수 · 쉼표 소수 · 범위", () => {
  assert.deepEqual(parseLab("", "L"), { empty: true });
  assert.deepEqual(parseLab("52.3", "L"), { value: 52.3 });
  assert.deepEqual(parseLab("52,3", "L"), { value: 52.3 });
  assert.deepEqual(parseLab("-1,5", "a"), { value: -1.5 });
  assert.deepEqual(parseLab("\u22122.5", "b"), { value: -2.5 }, "유니코드 빼기 기호");
  assert.deepEqual(parseLab("+3", "b"), { value: 3 });
  assert.ok(parseLab("-1", "L").bad, "L 은 음수가 없다");
  assert.ok(parseLab("101", "L").bad);
  assert.ok(parseLab("151", "a").bad);
  assert.ok(parseLab("abc", "a").bad);
  assert.ok(parseLab("1.2.3", "b").bad);
});
