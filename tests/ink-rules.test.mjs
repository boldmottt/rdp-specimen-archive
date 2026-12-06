/* 잉크 표시 순서 테스트 — node --test tests/ink-rules.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { ADDITIVE_KINDS, INK_PRIORITY, PRODUCT_KIND, applyMasterRows, findProduct, groupInks, isDefaultInkOrder, masterKind, mixVendors, moveGroup, moveInk, moveInkInGroup, parseLabTriple, productGroups, productMismatch, sortAdditives, sortInks, suggestProduct } from "../web/js/ink-rules.js";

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

// 잉크 마스터의 업체 흉내 — 지어낸 이름. 없는 잉크는 업체 미지정("")
const VENDOR = { "800MT": "가", "100WH": "가", "300RD": "나", AA: "나", BB: "가" };
const vendor = (n) => VENDOR[canon(n)] || "";

test("groupInks — 받은 순서를 지키며 업체별로, 업체 순서는 처음 나온 자리 · 미지정은 맨 끝", () => {
  const g = groupInks(["ZZ", "300RD", "800MT", "AA", "100WH"], vendor);
  assert.deepEqual(g, [{ key: "나", items: ["300RD", "AA"] }, { key: "가", items: ["800MT", "100WH"] }, { key: "", items: ["ZZ"] }]);
  assert.deepEqual(groupInks(["A", "B"], () => ""), [{ key: "", items: ["A", "B"] }]);
  assert.deepEqual(groupInks(["A"], () => "  나  "), [{ key: "나", items: ["A"] }]);   // 앞뒤 공백은 같은 업체
  assert.deepEqual(groupInks(null, vendor), []);
});

test("sortInks — 업체를 주면 기본 · 사용자 순서 뒤에 같은 업체끼리 붙인다", () => {
  // 기본 순서 800MT, 100WH, 300RD, AA, BB, ZZ → 가(800MT 100WH BB) · 나(300RD AA) · 미지정(ZZ)
  assert.deepEqual(sortInks(["ZZ", "BB", "AA", "300RD", "100WH", "800MT"], { group: vendor }),
    ["800MT", "100WH", "BB", "300RD", "AA", "ZZ"]);
  // 사용자 순서가 나 업체를 먼저 두면 나 묶음이 앞으로
  assert.deepEqual(sortInks(["800MT", "AA", "300RD", "100WH"], { custom: ["AA", "800MT", "300RD", "100WH"], group: vendor }),
    ["AA", "300RD", "800MT", "100WH"]);
  // 약칭으로 적혀도 정식명의 업체로
  assert.deepEqual(sortInks(["RD", "MT", "WH"], { canon, group: vendor }), ["MT", "WH", "RD"]);
  // 업체가 하나도 없으면 묶지 않은 것과 같다
  assert.deepEqual(sortInks(["ZZ", "800MT"], { group: () => "" }), sortInks(["ZZ", "800MT"]));
});

test("isDefaultInkOrder — 업체로 묶은 기본 순서와 비교", () => {
  assert.equal(isDefaultInkOrder(["800MT", "100WH", "300RD", "AA"], { group: vendor }), true);
  assert.equal(isDefaultInkOrder(["800MT", "300RD", "100WH", "AA"], { group: vendor }), false);   // 묶음이 쪼개짐
  assert.equal(isDefaultInkOrder(["300RD", "AA", "800MT", "100WH"], { group: vendor }), false);   // 업체 순서가 바뀜
});

test("moveInkInGroup — 같은 업체 안에서만 옮기고 업체 순서는 그대로", () => {
  const o = ["800MT", "100WH", "BB", "300RD", "AA", "ZZ"];
  assert.deepEqual(moveInkInGroup(o, "BB", 0, vendor), ["BB", "800MT", "100WH", "300RD", "AA", "ZZ"]);
  assert.deepEqual(moveInkInGroup(o, "300RD", 1, vendor), ["800MT", "100WH", "BB", "AA", "300RD", "ZZ"]);
  assert.deepEqual(moveInkInGroup(o, "800MT", 99, vendor), ["100WH", "BB", "800MT", "300RD", "AA", "ZZ"]);   // 묶음 끝까지만
  assert.deepEqual(moveInkInGroup(o, "XX", 0, vendor), o);
  assert.deepEqual(o, ["800MT", "100WH", "BB", "300RD", "AA", "ZZ"]);
});

test("moveGroup — 업체 묶음을 통째로, 미지정은 늘 맨 끝", () => {
  const o = ["800MT", "100WH", "300RD", "AA", "ZZ"];
  assert.deepEqual(moveGroup(o, "나", 0, vendor), ["300RD", "AA", "800MT", "100WH", "ZZ"]);
  assert.deepEqual(moveGroup(o, "가", 1, vendor), ["300RD", "AA", "800MT", "100WH", "ZZ"]);
  assert.deepEqual(moveGroup(o, "가", 99, vendor), ["300RD", "AA", "800MT", "100WH", "ZZ"]);    // 미지정 뒤로는 안 간다
  assert.deepEqual(moveGroup(o, "", 0, vendor), o);                                                  // 미지정은 옮기지 않는다
  assert.deepEqual(moveGroup(o, "없음", 0, vendor), o);
  // 받은 순서가 쪼개져 있어도 묶어서 돌려준다
  assert.deepEqual(moveGroup(["800MT", "300RD", "100WH"], "나", 1, vendor), ["800MT", "100WH", "300RD"]);
});

test("ADDITIVE_KINDS — 신나 · 경화제는 투명 종류", () => {
  assert.deepEqual(ADDITIVE_KINDS, ["신나", "경화제"]);
});

test("sortAdditives — 업체 → 신나 · 경화제 → 이름, 받은 배열은 그대로", () => {
  const list = [
    { name: "가경화제 H", vendor: "B사", kind: "경화제" },
    { name: "하신나 T-2", vendor: "A사", kind: "신나" },
    { name: "가경화제 H-1", vendor: "A사", kind: "경화제" },
    { name: "나신나 T-1", vendor: "A사", kind: "신나" },
    { name: "업체 없는 신나", vendor: "", kind: "신나" },
    { name: "다신나", vendor: " A사 ", kind: "신나" },
  ];
  const before = JSON.stringify(list);
  assert.deepEqual(sortAdditives(list).map((i) => i.name),
    ["업체 없는 신나", "나신나 T-1", "다신나", "하신나 T-2", "가경화제 H-1", "가경화제 H"]);
  assert.equal(JSON.stringify(list), before);
  assert.deepEqual(sortAdditives(null), []);
  assert.deepEqual(sortAdditives([{ name: "x" }, null]).length, 2);   // 모르는 종류 · 빈 줄도 지우지 않는다
});

test("parseLabTriple — 여러 적는 법 · 범위", () => {
  assert.deepEqual(parseLabTriple("52.1 3.2 -1"), { value: [52.1, 3.2, -1] });
  assert.deepEqual(parseLabTriple("L=52.1, a=3.2, b=-1"), { value: [52.1, 3.2, -1] });
  assert.deepEqual(parseLabTriple("52,1 3,2 -1,0"), { value: [52.1, 3.2, -1] });   // 소수점 쉼표
  assert.deepEqual(parseLabTriple("52,3,-1"), { value: [52, 3, -1] });              // 쉼표 구분
  assert.deepEqual(parseLabTriple("52 \u22123 4"), { value: [52, -3, 4] });          // 유니코드 빼기 부호
  assert.deepEqual(parseLabTriple("  "), { empty: true });
  assert.ok(parseLabTriple("52 3").bad);
  assert.ok(parseLabTriple("101 0 0").bad);
  assert.ok(parseLabTriple("50 0 151").bad);
});

test("masterKind — 라이브러리 한 줄의 종류", () => {
  assert.equal(masterKind({ name: "A" }), "ink");
  assert.equal(masterKind({ name: "CL", clear: true }), "clear");
  assert.equal(masterKind({ name: "T", kind: "신나", clear: true }), "신나");
  assert.equal(masterKind({ name: "H", kind: "경화제" }), "경화제");     // clear 가 없어도 투명 종류
  assert.equal(masterKind(null), "ink");
});

test("applyMasterRows — 업체 · 종류 · 색을 라이브러리에, 받은 문서는 그대로", () => {
  const lib = { updatedAt: "r1", settings: { cards: { white: { sci: [94, 0, 2] } } }, inks: [
    { name: "MT", vendor: "", clear: false, db_ink: "MT", cal: { solid: { sci: [60, 0, 0] }, on_white: { sci: [70, 0, 0] } } },
    { name: "CL", vendor: "가", clear: true },
    { name: "BK", vendor: "가", clear: false, cal: { solid: {} } },
  ] };
  const before = JSON.stringify(lib);
  const { doc, changed } = applyMasterRows(lib, [
    { name: "MT", idx: 0, vendor: "  가  잉크 ", kind: "ink", lab: null },     // 업체만
    { name: "CL", idx: 1, vendor: "가", kind: "clear", lab: null },             // 그대로 — 안 바뀜
    { name: "BK", idx: 2, vendor: "가", kind: "ink", lab: [20, 0.5, -1] },      // 측정 없던 잉크에 색
    { name: "800MT", idx: -1, vendor: "", kind: "ink", lab: null },             // 미등록 · 아무것도 안 적음 → 그대로
    { name: "700BK", idx: -1, vendor: "나", kind: "ink", lab: [25, 0, 0] },     // 미등록 → 새로 등록
    { name: "MT", idx: -1, vendor: "나", kind: "ink", lab: null, isNew: true }, // 이름만 같은 새 항목(화면이 막지만) — DB 칸은 이미 MT 가 씀
    { name: "T-1", idx: -1, vendor: "가", kind: "신나", lab: [50, 0, 0], isNew: true },   // 신나 — 색값 · DB 없음
    { name: "", idx: -1, vendor: "", kind: "ink", lab: null, isNew: true },     // 빈 새 줄은 무시
  ], { dbCodes: ["MT", "BK", "CL"], cards: lib.settings.cards });
  assert.equal(JSON.stringify(lib), before);
  assert.deepEqual(changed, ["MT", "BK", "700BK", "MT", "T-1"]);
  assert.equal(doc.inks[0].vendor, "가 잉크");
  assert.deepEqual(doc.inks[0].cal.on_white, { sci: [70, 0, 0] });            // 측정값은 그대로
  assert.deepEqual(doc.inks[2].cal.solid, { sci: [20, 0.5, -1] });
  const bk = doc.inks.find((i) => i.name === "700BK");
  assert.deepEqual([bk.vendor, bk.kind, bk.clear, bk.cal.solid, bk.cal.white_bg, "db_ink" in bk], ["나", "", false, { sci: [25, 0, 0] }, { sci: [94, 0, 2] }, false]);
  const dup = doc.inks.filter((i) => i.name === "MT")[1];
  assert.equal(dup.db_ink, "");
  const t = doc.inks.find((i) => i.name === "T-1");
  assert.deepEqual([t.kind, t.clear, t.db_ink, "cal" in t], ["신나", true, "", false]);
  assert.equal(doc.inks.length, 6);
});

test("applyMasterRows — 종류 바꾸기: 투명 → 유색은 빈 측정 칸, 유색 → 경화제는 DB 연결을 끊는다", () => {
  const lib = { inks: [{ name: "CL", clear: true }, { name: "X", clear: false, db_ink: "BK", cal: { solid: {} } }] };
  const { doc } = applyMasterRows(lib, [
    { name: "CL", idx: 0, vendor: "", kind: "ink", lab: null },
    { name: "X", idx: 1, vendor: "", kind: "경화제", lab: [1, 2, 3] },   // 투명 종류에는 색을 넣지 않는다
  ], { cards: { black: { sci: [27, 0, 0] } } });
  assert.deepEqual([doc.inks[0].clear, doc.inks[0].kind, doc.inks[0].cal.black_bg], [false, "", { sci: [27, 0, 0] }]);
  assert.deepEqual([doc.inks[1].clear, doc.inks[1].kind, doc.inks[1].db_ink, doc.inks[1].cal.solid], [true, "경화제", "", {}]);
});

/* ---------------- 신나 · 경화제 제품 ---------------- */
// 공통 잉크 목록 흉내 — 업체 둘(가 · 나), 업체마다 신나 · 경화제
const CAT = [
  { name: "WH", short_name: "WH", aliases: ["흰"], vendor: "가", kind: "" },
  { name: "BL", short_name: "BL", aliases: [], vendor: "나", kind: "" },
  { name: "가신나 T-1", short_name: "T-1", aliases: ["t1"], vendor: "가", kind: "신나" },
  { name: "가경화제 H-1", short_name: "H-1", aliases: [], vendor: "가", kind: "경화제" },
  { name: "나신나 N-7", short_name: "N-7", aliases: [], vendor: "나", kind: "신나" },
  { name: "나신나 N-9", short_name: "N-9", aliases: [], vendor: "나", kind: "신나" },
  { name: "무명 신나", short_name: "", aliases: [], vendor: "", kind: "신나" },
];
const PVENDOR = { WH: "가", 흰: "가", BL: "나" };
const vendorOf = (n) => PVENDOR[n] || "";

test("PRODUCT_KIND — 첨가제 칸 → 잉크 마스터 종류", () => {
  assert.deepEqual(PRODUCT_KIND, { thinner: "신나", hardener: "경화제" });
  assert.ok(Object.values(PRODUCT_KIND).every((k) => ADDITIVE_KINDS.includes(k)));
});

test("findProduct — 정식명 먼저, 약칭 · 별칭은 대소문자 무시, 종류가 다르면 없음", () => {
  assert.equal(findProduct("가신나 T-1", CAT, "신나").vendor, "가");
  assert.equal(findProduct(" T-1 ", CAT, "신나").name, "가신나 T-1");
  assert.equal(findProduct("T1", CAT, "신나").name, "가신나 T-1");
  assert.equal(findProduct("가신나 T-1", CAT, "경화제"), null);
  assert.equal(findProduct("없는 신나", CAT, "신나"), null);
  assert.equal(findProduct("", CAT, "신나"), null);
  assert.equal(findProduct("T-1", null, "신나"), null);
});

test("mixVendors — 양이 있는 잉크의 업체만, 처음 나온 순서 · 겹치지 않게", () => {
  assert.deepEqual(mixVendors({ BL: 3, WH: 5, 흰: 1 }, vendorOf), ["나", "가"]);
  assert.deepEqual(mixVendors({ WH: 0, BL: "" , ZZ: 4 }, vendorOf), [], "0g · 빈 칸 · 업체 모르는 잉크는 뺀다");
  assert.deepEqual(mixVendors(null, vendorOf), []);
});

test("productGroups — 업체별 묶음, 이 줄 잉크 업체가 먼저 · 업체 미지정은 맨 끝", () => {
  const g = productGroups("신나", CAT, ["나"]);
  assert.deepEqual(g.map((x) => x.vendor), ["나", "가", ""]);
  assert.deepEqual(g[0].items.map((i) => i.name), ["나신나 N-7", "나신나 N-9"]);
  assert.deepEqual(productGroups("신나", CAT).map((x) => x.vendor), ["가", "나", ""], "잉크 업체를 모르면 이름순");
  assert.deepEqual(productGroups("경화제", CAT, ["나"]).map((x) => [x.vendor, x.items.length]), [["가", 1]]);
  assert.deepEqual(productGroups("신나", []), []);
});

test("suggestProduct — 잉크가 한 업체 것이고 그 업체 제품이 하나일 때만", () => {
  assert.equal(suggestProduct("신나", CAT, ["가"]), "가신나 T-1");
  assert.equal(suggestProduct("경화제", CAT, ["가"]), "가경화제 H-1");
  assert.equal(suggestProduct("신나", CAT, ["나"]), "", "그 업체 신나가 둘 — 사람이 고른다");
  assert.equal(suggestProduct("경화제", CAT, ["나"]), "", "그 업체 경화제가 없다");
  assert.equal(suggestProduct("신나", CAT, ["가", "나"]), "", "업체가 섞인 배합");
  assert.equal(suggestProduct("신나", CAT, []), "", "잉크 업체를 모른다");
});

test("productMismatch — 이 줄 잉크와 다른 업체 제품이면 그 업체", () => {
  assert.equal(productMismatch("나신나 N-7", "신나", CAT, ["가"]), "나");
  assert.equal(productMismatch("N-7", "신나", CAT, ["가", "나"]), "", "잉크 업체 중 하나와 같으면 괜찮다");
  assert.equal(productMismatch("가신나 T-1", "신나", CAT, ["가"]), "");
  assert.equal(productMismatch("무명 신나", "신나", CAT, ["가"]), "", "제품 업체를 모르면 따지지 않는다");
  assert.equal(productMismatch("나신나 N-7", "신나", CAT, []), "", "잉크 업체를 모르면 따지지 않는다");
  assert.equal(productMismatch("목록에 없음", "신나", CAT, ["가"]), "");
});
