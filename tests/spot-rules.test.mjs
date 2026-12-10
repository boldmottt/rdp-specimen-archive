/* 별색(여러 잉크를 미리 섞어 만든 잉크) 규칙 테스트 — node --test tests/spot-rules.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { SPOT_GROUP, SPOT_MAX_PARTS, fmtParts, parseParts, prepareSpots, sameSpots, splitSpot, spotKey, spotRecipeText, spotShares, spotUsage } from "../web/js/spot-rules.js";
import { groupInks } from "../web/js/ink-rules.js";
import { parseLabTriple } from "../web/js/ink-rules.js";

// 공통 잉크 목록 흉내 — 이름 · 약칭 · 별칭(대소문자 무시) → 정식명, 종류
const LOOKUP = { "800cl": "800CL", cl: "800CL", "200ye-d": "200YE-D", "ye-d": "200YE-D", "yellow d": "200YE-D", "데모신나 t-1": "데모신나 T-1" };
const KIND = { "데모신나 T-1": "신나" };
const ctx = { resolve: (n) => LOOKUP[spotKey(n)] || "", kindOf: (n) => KIND[n] || "", dbCodes: ["MT", "BK", "WH", "YE", "RD", "CL", "YE-D"] };
const row = (name, comps, extra = {}) => ({ name, comps: comps.map(([ink, parts]) => ({ ink, parts })), lab: parseLabTriple(extra.labText || ""), labText: extra.labText || "", lab0: extra.lab0 ?? "", color0: extra.color0, note: extra.note || "" });

test("parseParts — 80 · 80% · 1,5 를 비율로, 0 · 음수 · 글자는 안내", () => {
  assert.deepEqual(parseParts("80"), { value: 80 });
  assert.deepEqual(parseParts(" 80% "), { value: 80 });
  assert.deepEqual(parseParts("1,5"), { value: 1.5 });
  assert.deepEqual(parseParts(""), { empty: true });
  assert.ok(parseParts("0").bad);
  assert.match(parseParts("-5").bad, /0보다/);
  assert.match(parseParts("많이").bad, /숫자/);
  assert.match(parseParts("120%").bad, /100/);
  assert.ok(parseParts("2000000").bad);
});

test("spotShares · spotRecipeText · splitSpot — 비율 → 몫(%) · g 나누기", () => {
  const spot = { name: "SP(8:2)", components: [{ ink: "800CL", parts: 80 }, { ink: "NEW", parts: 20 }] };
  assert.deepEqual(spotShares(spot), [{ ink: "800CL", parts: 80, pct: 80 }, { ink: "NEW", parts: 20, pct: 20 }]);
  // 8 : 2 도 같은 몫
  assert.deepEqual(spotShares({ components: [{ ink: "A", parts: 8 }, { ink: "B", parts: "2" }] }).map((c) => c.pct), [80, 20]);
  assert.equal(spotRecipeText(spot, (n) => (n === "800CL" ? "CL" : n)), "CL 80 : NEW 20");
  assert.deepEqual(splitSpot(spot, 50), { "800CL": 40, NEW: 10 });
  assert.deepEqual(splitSpot(spot, 0), {});
  assert.deepEqual(splitSpot(spot, "x"), {});
  assert.deepEqual(spotShares(null), []);
  // 비율이 0 이하 · 숫자가 아닌 재료는 몫 계산에서 뺀다
  assert.deepEqual(spotShares({ components: [{ ink: "A", parts: 1 }, { ink: "B", parts: 0 }, { ink: "C", parts: "?" }] }), [{ ink: "A", parts: 1, pct: 100 }]);
  assert.equal(fmtParts(12.3456), "12.35");
  assert.equal(fmtParts("x"), "");
});

test("prepareSpots — 정식명으로 바꾸고, 빈 재료 줄은 건너뛴다", () => {
  const { spots, errors } = prepareSpots([row(" SP-1(8:2) ", [["cl", "80"], ["", ""], ["NEW", "20%"]], { note: " 메모 " })], ctx);
  assert.deepEqual(errors, []);
  assert.deepEqual(spots, [{ name: "SP-1(8:2)", components: [{ ink: "800CL", parts: 80 }, { ink: "NEW", parts: 20 }], note: "메모" }]);
});

test("prepareSpots — 색: 그대로면 원래 값(SCE 포함) · 고치면 SCI 만 · 지우면 없음", () => {
  const color0 = { sci: [60, 1, 2], sce: [58, 1, 2] };
  const keep = prepareSpots([row("SP", [["CL", 1], ["NEW", 1]], { labText: "60.0 1.0 2.0", lab0: "60.0 1.0 2.0", color0 })], ctx);
  assert.deepEqual(keep.spots[0].color, color0);
  assert.notEqual(keep.spots[0].color, color0);              // 사본
  const changed = prepareSpots([row("SP", [["CL", 1], ["NEW", 1]], { labText: "61 1 2", lab0: "60.0 1.0 2.0", color0 })], ctx);
  assert.deepEqual(changed.spots[0].color, { sci: [61, 1, 2] });
  const cleared = prepareSpots([row("SP", [["CL", 1], ["NEW", 1]], { labText: "", lab0: "60.0 1.0 2.0", color0 })], ctx);
  assert.equal("color" in cleared.spots[0], false);
  const bad = prepareSpots([row("SP", [["CL", 1], ["NEW", 1]], { labText: "1 2" })], ctx);
  assert.match(bad.errors.join(), /SP: 색/);
});

test("prepareSpots — 서버와 같은 규칙으로 막는다", () => {
  const ok = [["CL", 80], ["YE-D", 20]];
  const cases = {
    "이름 없음": [row(" ", ok)],
    "이름 쉼표": [row("SP,1", ok)],
    "잉크 별칭과 겹침": [row("yellow D", ok)],
    "DB 칸 이름": [row("bk", ok)],
    "이름 중복": [row("SP", ok), row(" sp ", ok)],
    "재료 하나": [row("SP", ok.slice(0, 1))],
    "재료 너무 많음": [row("SP", Array.from({ length: SPOT_MAX_PARTS + 1 }, (_, i) => [`I${i}`, 1]))],
    "같은 재료(약칭)": [row("SP", [["CL", 1], ["800cl", 1]])],
    "신나": [row("SP", [["CL", 1], ["데모신나 T-1", 1]])],
    "별색 재료": [row("SP", ok), row("SP2", [["CL", 1], ["sp", 1]])],
    "비율 없음": [row("SP", [["CL", 1], ["YE-D", ""]])],
    "비율 0": [row("SP", [["CL", 1], ["YE-D", "0"]])],
    "잉크 없음": [row("SP", [["CL", 1], ["", "5"]])],
  };
  for (const [what, rows] of Object.entries(cases)) {
    assert.ok(prepareSpots(rows, ctx).errors.length, what);
  }
  assert.match(prepareSpots([row("yellow D", ok)], ctx).errors[0], /200YE-D/);
  // 잉크 이름과 겹친 새 별색(CL) 때문에, CL 을 재료로 쓴 다른 별색까지 '별색 재료'로 막지는 않는다 — 오류는 그 줄 하나
  assert.deepEqual(prepareSpots([row("SP", ok), row("800cl", ok)], ctx).errors, ["800cl: 잉크 800CL의 이름 · 약칭 · 별칭과 겹쳐요"]);
  assert.deepEqual(prepareSpots([row("SP", ok), row("bk", [["CL", 1], ["BK", 1]])], ctx).errors, ["bk: 회사 DB 잉크 칸 이름은 별색 이름으로 쓸 수 없어요"]);
  assert.match(prepareSpots([row("SP", ok), row("SP2", [["CL", 1], ["sp", 1]])], ctx).errors.join(), /SP2: 별색 SP/);
  assert.deepEqual(prepareSpots([], ctx), { spots: [], errors: [] });
});

test("sameSpots — 순서 · 비율 · 색 · 메모까지 같아야 같다", () => {
  const a = [{ name: "SP", components: [{ ink: "CL", parts: 80 }, { ink: "N", parts: 20 }], note: "" }];
  assert.ok(sameSpots(a, [{ name: "SP", components: [{ ink: "CL", parts: 80.0 }, { ink: "N", parts: 20 }], note: "", color: {} }]));
  assert.ok(!sameSpots(a, [{ name: "SP", components: [{ ink: "CL", parts: 8 }, { ink: "N", parts: 2 }], note: "" }]));
  assert.ok(!sameSpots(a, [{ ...a[0], note: "메모" }]));
  assert.ok(!sameSpots(a, [{ ...a[0], color: { sci: [1, 2, 3] } }]));
  assert.ok(!sameSpots(a, []));
  assert.ok(sameSpots(undefined, []));
});

test("spotUsage — 0g 초과로 적힌 배합 줄 수(대소문자 무시)", () => {
  const patterns = [{ variations: [{ mixes: [{ inks: { "SP(8:2)": 50, CL: 3 } }, { inks: { "sp(8:2)": 10 } }, { inks: { "SP(8:2)": 0 } }] }] },
    { variations: [{ mixes: [{ inks: { OTHER: 5 } }] }, {}] }, {}];
  const use = spotUsage(patterns, ["SP(8:2)", "UNUSED"]);
  assert.equal(use.get(spotKey("SP(8:2)")), 2);
  assert.equal(use.get("unused"), undefined);
  assert.equal(spotUsage(null, ["X"]).size, 0);
});

test("SPOT_GROUP — 잉크 태그 묶음 하나로 모인다(업체 묶음 사이, 업체 미지정은 맨 끝)", () => {
  const spots = new Set(["SP-1", "SP-2"]);
  const vendor = { "800CL": "데모잉크 A", BL: "데모잉크 B" };
  const group = (n) => (spots.has(n) ? SPOT_GROUP : vendor[n] || "");
  assert.deepEqual(groupInks(["800CL", "SP-1", "NEW", "BL", "SP-2"], group).map((g) => [g.key, g.items]),
    [["데모잉크 A", ["800CL"]], [SPOT_GROUP, ["SP-1", "SP-2"]], ["데모잉크 B", ["BL"]], ["", ["NEW"]]]);
});
