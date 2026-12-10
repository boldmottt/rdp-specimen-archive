/* 목차 검색 문법 단위 테스트 — 브라우저 없이 돈다.
 *   실행: node --test tests/search.test.mjs      (CI의 js-syntax 작업에서도 돌린다)
 *
 * 이 테스트가 지키는 것 (여기가 깨지면 검색이 예전과 달라졌다는 뜻)
 *   1. 문법을 안 쓴 검색은 예전과 똑같이 "부분 문자열 하나"로 동작한다
 *   2. #태그 · @프로젝트 · plate: · color: · status: 와 -제외가 의도대로 걸린다
 *   3. 컬러 문법이 있으면 "걸린 컬러만" 남는다 (담기·CSV 범위가 여기서 결정된다)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { parseQuery, matchVars, patternHay, tagToken, withoutToken, tokenize, fieldToken } from "../web/js/search.js";

/* 실제 데이터 모양을 줄인 고정 시편들 */
const mk = (id, code, project, tags, vars) => ({
  id, project, client: "현대자동차", projectName: project,
  pattern: { code, name: "", nameKo: "", tags },
  label: { type: "Padprint Layer 1" },
  work: { plate: ["26_012"] },
  variations: vars,
});
const P1 = mk("G-1", "G-101", "MQ5", ["컬러세미나", "메탈 브라운"], [
  { id: "v01", colorCode: "B3961", colorName: "블랙", status: "가승인", layerPlates: { "1도": "26_015" } },
  { id: "v02", colorCode: "F3024", colorName: "실버", status: "작업중", layerPlates: { "1도": "26_015" } },
]);
const P2 = mk("G-2", "G-202", "GL3", ["멜란지"], [
  { id: "v01", colorCode: "E3940", colorName: "메탈 브라운", status: "가승인", layerPlates: { "1도": "26_103" },
    mixes: [{ plate: "25_188" }] },
]);
const ALL = [P1, P2];
const run = (q) => {
  const Q = parseQuery(q);
  const out = new Map();
  ALL.forEach((p) => { const v = matchVars(p, Q); if (v) out.set(p.id, v); });
  return out;
};

test("문법이 없으면 예전처럼 부분 문자열 하나로 찾는다", () => {
  assert.deepEqual([...run("G-101").keys()], ["G-1"]);
  assert.deepEqual([...run("g-101").keys()], ["G-1"], "대소문자 무시");
  assert.deepEqual([...run("  g-101  ").keys()], ["G-1"], "앞뒤 공백 무시");
  assert.deepEqual([...run("E3940").keys()], ["G-2"], "컬러 코드도 전문 검색에 걸린다");
  assert.deepEqual([...run("없는말").keys()], []);
});

test("여러 단어는 한 덩어리로 이어 붙여 찾는다(예전과 같게)", () => {
  const Q = parseQuery("메탈  브라운");
  assert.equal(Q.text, "메탈 브라운", "공백은 하나로 정리된다");
});

test("#태그", () => {
  assert.deepEqual([...run("#컬러세미나").keys()], ["G-1"]);
  assert.deepEqual([...run("#멜란지").keys()], ["G-2"]);
  assert.deepEqual([...run("#없는태그").keys()], []);
});

test("공백 있는 태그는 따옴표로", () => {
  assert.deepEqual([...run('#"메탈 브라운"').keys()], ["G-1"]);
  assert.equal(tagToken("메탈 브라운"), '#"메탈 브라운"');
  assert.equal(tagToken("멜란지"), "#멜란지");
});

test("@프로젝트 와 -제외", () => {
  assert.deepEqual([...run("@MQ5").keys()], ["G-1"]);
  assert.deepEqual([...run("-@MQ5").keys()], ["G-2"], "제외도 된다");
  assert.deepEqual([...run("#컬러세미나 -@MQ5").keys()], [], "걸리고 제외되면 탈락");
});

test("color: 는 걸린 컬러만 남긴다", () => {
  assert.deepEqual(run("color:E3940").get("G-2"), ["v01"]);
  assert.deepEqual(run("color:실버").get("G-1"), ["v02"], "컬러 이름으로도");
  assert.deepEqual(run("color:B3961").get("G-1"), ["v01"]);
});

test("status: 는 상태가 같은 컬러만", () => {
  assert.deepEqual(run("status:가승인").get("G-1"), ["v01"]);
  assert.deepEqual([...run("status:없는상태").keys()], []);
});

test("plate: 는 작업 동판·도수별 동판·배합 동판을 모두 본다", () => {
  assert.deepEqual([...run("plate:26_012").keys()], ["G-1", "G-2"], "work.plate");
  assert.deepEqual(run("plate:26_103").get("G-2"), ["v01"], "layerPlates");
  assert.deepEqual(run("plate:25_188").get("G-2"), ["v01"], "mixes[].plate");
});

test("컬러 문법이 없으면 컬러는 전부 남는다", () => {
  assert.deepEqual(run("#컬러세미나").get("G-1"), ["v01", "v02"]);
});

test("토큰 지우기 — 칩을 다시 누르면 그 태그만 빠진다", () => {
  const q = "#컬러세미나 @MQ5";
  assert.equal(withoutToken(q, (t) => t.sigil === "#"), "@MQ5");
  assert.equal(tokenize("#컬러세미나 @MQ5").length, 2);
});

test("patternHay 는 태그·도수 패턴·배합 동판까지 훑는다", () => {
  const h = patternHay(P2);
  assert.ok(h.includes("멜란지"));
  assert.ok(h.includes("26_103"));
  assert.ok(h.includes("25_188"));
});

/* --- 3차 지적: 고객사 · 계열 · 작업장소 · 도수 축 ------------------------- */
const P3 = {
  id: "G-3", project: "NKO", client: "현대자동차", projectName: "NKO",
  pattern: { code: "G-60813-L1", name: "", nameKo: "", tags: [] },
  work: { place: "미성통상" },
  variations: [
    { id: "v01", colorCode: "A1", status: "가승인", layerPlates: { "1도": "26_1", "2도": "26_2" } },
    { id: "v02", colorCode: "A2", status: "가승인", layerPlates: { "1도": "26_1" }, work: { place: "API" } },
  ],
};
const P4 = {
  id: "M-4", project: "X", client: "HYUNDAI",
  pattern: { code: "M-50527-W6", name: "", nameKo: "", tags: [] },
  work: {}, variations: [{ id: "v01", colorCode: "B1" }],
};
const run2 = (q, list) => {
  const Q = parseQuery(q);
  const out = new Map();
  (list || [P3, P4]).forEach((p) => { const v = matchVars(p, Q); if (v) out.set(p.id, v); });
  return out;
};

test("client: — 대소문자를 무시한다", () => {
  assert.deepEqual([...run2("client:현대자동차").keys()], ["G-3"]);
  assert.equal(run2("client:hyundai").size, 1, "다른 시편(HYUNDAI)도 걸린다");
});

test("-client: — 제외도 된다", () => {
  assert.deepEqual([...run2("-client:현대자동차").keys()], ["M-4"]);
});

test("code: — 앞부분 일치(계열 묶음)", () => {
  assert.deepEqual([...run2("code:G").keys()], ["G-3"]);
  assert.deepEqual([...run2("code:M-50").keys()], ["M-4"]);
});

test("place: — 컬러별 유효값으로 걸러 같은 패턴의 다른 컬러는 남는다", () => {
  assert.deepEqual(run2("place:API").get("G-3"), ["v02"], "덮어쓴 컬러만");
  assert.deepEqual(run2("place:미성통상").get("G-3"), ["v01"], "공통값을 물려받은 컬러만");
});

test("layers: — 인쇄 도수 개수", () => {
  assert.deepEqual(run2("layers:2").get("G-3"), ["v01"]);
  assert.deepEqual(run2("layers:1").get("G-3"), ["v02"]);
});

test("fieldToken — 공백이 있으면 따옴표로 감싼다", () => {
  assert.equal(fieldToken("client", "현대자동차"), "client:현대자동차");
  assert.equal(fieldToken("place", "미성 통상"), 'place:"미성 통상"');
});

test("key: 로 따옴표 값도 한 토큰으로 처리한다", () => {
  const Q = parseQuery('client:"Other Motors"');
  assert.deepEqual(Q.terms, [{ key: "client", val: "other motors", neg: false }]);
  assert.equal(Q.text, "", "따옴표 값이 본문 검색으로 새지 않는다");
});

/* --- 4차 지적(A·B·C) --- */
test("layers — '2도'와 '2' 가 같은 컬러를 건다", () => {
  assert.deepEqual(run2("layers:2도").get("G-3"), ["v01"]);
  assert.deepEqual(run2("layers:2").get("G-3"), ["v01"]);
});

test("모르는 접두 단어는 본문 검색으로 남는다 (RAL:9005)", () => {
  const Q = parseQuery("RAL:9005");
  assert.equal(Q.terms.length, 0, "문법 조건으로 새지 않는다");
  assert.equal(Q.text, "ral:9005", "예전처럼 부분 문자열로 검색된다");
});

test("code:M 은 MX-1 을 걸지 않고, code:MX 는 건다", () => {
  const P5 = { id: "MX", client: "", pattern: { code: "MX-1" }, work: {}, variations: [{ id: "v01" }] };
  const P6 = { id: "M6", client: "", pattern: { code: "M-9" }, work: {}, variations: [{ id: "v01" }] };
  const m = (q) => { const Q = parseQuery(q); const out = []; [P5, P6].forEach((p) => { if (matchVars(p, Q)) out.push(p.id); }); return out; };
  assert.deepEqual(m("code:M"), ["M6"]);
  assert.deepEqual(m("code:MX"), ["MX"]);
  assert.deepEqual(m("code:M-9"), ["M6"], "값이 영문자만이 아니면 앞부분 일치");
});

/* ---- 검색 조건 확장 (has · date · 수정 · 별점 · 깃발) ---- */
const PX = {
  id: "P-X", project: "P", pattern: { code: "X1", tags: ["우드"] }, work: { plate: [] }, label: {},
  updatedAt: "2026-10-28T10:00:00",
  variations: [
    { id: "v1", colorCode: "A", images: ["a.jpg"], mixes: [{ layer: "1도" }], date: "2026-09-15", rating: 4, flag: true, note: "메모" },
    { id: "v2", colorCode: "B", images: [], mixes: [], date: "2026-10-02", layerPlates: { "1도": "26_001" } },
    { id: "v3", colorCode: "C", images: [], mixes: [], date: "" , rating: 2 },
  ],
};
const ids = (q, now) => { const Q = parseQuery(q); if (now) Q.now = now; return matchVars(PX, Q); };

test("has: — 사진·배합·동판·메모, 앞에 - 면 없는 것", () => {
  assert.deepEqual(ids("has:사진"), ["v1"]);
  assert.deepEqual(ids("-has:사진"), ["v2", "v3"]);
  assert.deepEqual(ids("있음:배합"), ["v1"]);
  assert.deepEqual(ids("has:동판"), ["v2"]);
  assert.deepEqual(ids("has:메모"), ["v1"]);
  assert.deepEqual(ids("has:태그"), ["v1", "v2", "v3"], "태그는 패턴 단위");
});

test("date: — 앞부분 일치 · 부등호 · 점 표기", () => {
  assert.deepEqual(ids("date:2026-10"), ["v2"]);
  assert.deepEqual(ids("날짜:2026.09"), ["v1"]);
  assert.deepEqual(ids("date:>=2026-10-01"), ["v2"]);
  assert.deepEqual(ids("date:<2026-10"), ["v1"], "날짜 없는 컬러는 비교에서 빠진다");
  assert.equal(ids("date:>2027"), null);
});

test("수정: N일 이내 (패턴 updatedAt)", () => {
  const now = Date.parse("2026-11-01T00:00:00");
  assert.deepEqual(ids("수정:7", now), ["v1", "v2", "v3"]);
  assert.equal(ids("수정:3일", now), null);
  assert.equal(ids("-updated:7", now), null);
});

test("별점·깃발 — ★3 · ★3+ · rating:2 · flag:on/off", () => {
  assert.deepEqual(ids("★4"), ["v1"]);
  assert.deepEqual(ids("★2+"), ["v1", "v3"]);
  assert.deepEqual(ids("rating:2"), ["v3"]);
  assert.deepEqual(ids("별점:0"), ["v2"], "0 = 별점 없음");
  assert.deepEqual(ids("flag:on"), ["v1"]);
  assert.deepEqual(ids("깃발:off"), ["v2", "v3"]);
  assert.deepEqual(ids("-flag:on ★2+"), ["v3"]);
});

/* ---- 태그 그룹 (그룹:값) ---- */
test("그룹 태그 검색 — 한글·영문 그룹 모두 태그로", async () => {
  const { splitTagGroups } = await import("../web/js/search.js");
  const P = { id: "P-T", project: "P", pattern: { code: "T", tags: ["질감:우드", "finish:matte", "기타"] }, work: {}, label: {}, variations: [{ id: "v1" }] };
  for (const q of ["#질감:우드", "#finish:matte", "#기타"]) assert.deepEqual(matchVars(P, parseQuery(q)), ["v1"], q);
  assert.equal(matchVars(P, parseQuery("#finish:gloss")), null);
  const g = splitTagGroups([["질감:우드", 3], ["기타", 2], ["질감:메탈", 1], ["finish:matte", 1], [":이상", 1]]);
  assert.deepEqual(g.plain, [["기타", 2], [":이상", 1]]);
  assert.deepEqual(g.groups.map((x) => [x.name, x.items.map((i) => [i.tag, i.value, i.n])]),
    [["질감", [["질감:우드", "우드", 3], ["질감:메탈", "메탈", 1]]], ["finish", [["finish:matte", "matte", 1]]]]);
});

test("한글 접두 — 상태·고객·동판·컬러·장소·계열·도수·태그·프로젝트", async () => {
  const { parseQuery } = await import("../web/js/search.js");
  const keys = (q) => parseQuery(q).terms.map((t) => `${t.neg ? "-" : ""}${t.key}=${t.val}`);
  assert.deepEqual(keys("상태:보류 -고객:가온 동판:26_015"), ["status=보류", "-client=가온", "plate=26_015"]);
  assert.deepEqual(keys("컬러:블랙 장소:1공장 계열:G 도수:2"), ["color=블랙", "place=1공장", "code=g", "layers=2"]);
  assert.deepEqual(keys("태그:우드 프로젝트:HX5 작업일:2026-10"), ["tag=우드", "project=hx5", "date=2026-10"]);
  assert.deepEqual(keys("#용도:도어"), ["tag=용도:도어"]);            // # 을 붙이면 그룹 태그 그대로
  assert.deepEqual(parseQuery("RAL:9005").terms, []);                // 모르는 접두는 그냥 단어
});

test("태그 여러 개 — 기본은 모두(AND), tagMode=or 면 하나라도(OR)", () => {
  const a = mk("A", "G-1", "P", ["컬러세미나", "이경실 책임"], [{ id: "v01", layerPlates: { "1도": "26_012" } }]);
  const b = mk("B", "G-2", "P", ["컬러세미나"], [{ id: "v01", layerPlates: { "1도": "26_012" } }]);
  const c = mk("C", "G-3", "P", ["이경실 책임"], [{ id: "v01", layerPlates: { "1도": "26_012" } }]);
  const q = '#컬러세미나 #"이경실 책임"';

  const and = parseQuery(q);
  assert.equal(and.tagMode, "and");
  assert.deepEqual([a, b, c].map((p) => !!matchVars(p, and)), [true, false, false]);

  const or = parseQuery(q, { tagMode: "or" });
  assert.equal(or.tagMode, "or");
  assert.deepEqual([a, b, c].map((p) => !!matchVars(p, or)), [true, true, true]);
  // 태그 항목은 terms 에 그대로 남는다(칩 강조·필터 수 표시가 이 목록을 읽는다)
  assert.equal(or.terms.filter((t) => t.key === "tag").length, 2);
});

test("태그 하나면 AND/OR 결과가 같다 · 제외 태그는 OR 에서도 제외", () => {
  const a = mk("A", "G-1", "P", ["컬러세미나"], [{ id: "v01", layerPlates: { "1도": "26_012" } }]);
  assert.ok(matchVars(a, parseQuery("#컬러세미나", { tagMode: "or" })));
  const q = parseQuery('#컬러세미나 -#이경실', { tagMode: "or" });
  const b = mk("B", "G-2", "P", ["컬러세미나", "이경실"], [{ id: "v01", layerPlates: { "1도": "26_012" } }]);
  assert.equal(matchVars(b, q), null);
});

test("도수는 layerPlates 와 배합 도수의 합집합 — 동판이 비어도 2도로 센다", () => {
  // 실제 데이터(G-60813-L1): 배합은 1도·2도인데 layerPlates 에는 2도만 있다
  const p = mk("A", "G-1", "P", [], [{ id: "v01", layerPlates: { "2도": "26_012" },
    mixes: [{ layer: "1도", plate: "26_012" }, { layer: "2도", plate: "26_012" }] }]);
  assert.ok(matchVars(p, parseQuery("layers:2")));
  assert.equal(matchVars(p, parseQuery("layers:1")), null);
});

test("속성 태그도 같은 종류끼리 하나라도(OR) — 다른 종류는 그대로 모두", () => {
  const vars = [{ id: "v01", layerPlates: { "1도": "26_012" } }];
  const a = Object.assign(mk("A", "G-1", "P", [], vars), { client: "현대자동차", work: { plate: ["26_012"], place: "API" } });
  const b = Object.assign(mk("B", "M-1", "P", [], vars), { client: "기아자동차", work: { plate: ["26_012"], place: "API" } });
  const c = Object.assign(mk("C", "T-1", "P", [], vars), { client: "현대자동차", work: { plate: ["26_012"], place: "미성통상" } });

  const q = "client:현대자동차 client:기아자동차";
  // AND 는 한 시편이 두 고객사를 동시에 가질 수 없으니 아무것도 안 남는다(그래서 OR 토글이 필요하다)
  assert.deepEqual([a, b, c].map((p) => !!matchVars(p, parseQuery(q))), [false, false, false]);
  assert.deepEqual([a, b, c].map((p) => !!matchVars(p, parseQuery(q, { tagMode: "or" }))), [true, true, true]);

  // 종류가 다르면 OR 모드에서도 모두 만족해야 한다 — (현대 또는 기아) 이고 장소=API
  const mixed = "client:현대자동차 client:기아자동차 place:API";
  assert.deepEqual([a, b, c].map((p) => !!matchVars(p, parseQuery(mixed, { tagMode: "or" }))), [true, true, false]);
});

test("도수 두 개를 하나라도(OR) — 1도 또는 2도 컬러가 남는다", () => {
  const p = mk("A", "G-1", "P", [], [
    { id: "v01", layerPlates: { "1도": "26_012" } },
    { id: "v02", layerPlates: { "1도": "26_012", "2도": "26_013" } },
    { id: "v03", layerPlates: { "1도": "26_012", "2도": "26_013", "3도": "26_014" } },
  ]);
  assert.deepEqual(matchVars(p, parseQuery("layers:1도 layers:2도", { tagMode: "or" })), ["v01", "v02"]);
  assert.equal(matchVars(p, parseQuery("layers:1도 layers:2도")), null);   // AND 는 1도이면서 2도 = 없음
});

test("제안 차종 — @차종 · 차종: 은 프로젝트와 제안 차종(패턴·컬러)을 모두 본다", async () => {
  const { parseQuery, matchVars } = await import("../web/js/search.js");
  const p = { id: "X", project: "HX5", pattern: { code: "G50223F1", vehicles: ["NQ5"], developer: "담당자A" }, work: {},
    variations: [{ id: "v1", vehicles: ["SP3"] }, { id: "v2" }] };
  const hit = (q) => !!matchVars(p, parseQuery(q));
  assert.equal(hit("@HX5"), true);
  assert.equal(hit("@NQ5"), true);
  assert.equal(hit("차종:SP3"), true);
  assert.equal(hit("@KQ2"), false);
  assert.equal(hit("담당자A"), true);                    // 글자 검색에 담당자도
});

test("개발년도 · 담당자 · 도장 컬러 조건", async () => {
  const { parseQuery, matchVars } = await import("../web/js/search.js");
  const p = { id: "X", project: "HX5", pattern: { code: "M-60213-F2", developer: "담당자A" }, work: {},
    variations: [{ id: "v1", coating: [{ code: "C-1001" }] }, { id: "v2", coating: [{ code: "C-2002" }] }] };
  const m = (q) => matchVars(p, parseQuery(q));
  assert.deepEqual(m("개발년도:2026"), ["v1", "v2"]);
  assert.deepEqual(m("devyear:2026년"), ["v1", "v2"]);
  assert.equal(m("개발년도:2025"), null);
  assert.deepEqual(m("담당자:담당자A"), ["v1", "v2"]);
  assert.equal(m("담당자:담당자B"), null);
  assert.deepEqual(m("도장:C-2002"), ["v2"]);                   // 컬러 단위
  assert.deepEqual(m("coat:c-1001"), ["v1"]);
});

test("그냥 단어로 찾아도 그 단어가 컬러 코드·이름이면 그 컬러로 좁힌다", () => {
  const p = mk("A", "G-1", "P", [], [
    { id: "v01", colorCode: "B3961", colorName: "블랙", layerPlates: { "1도": "26_012" } },
    { id: "v02", colorCode: "F3024", colorName: "실버", layerPlates: { "1도": "26_012" } },
  ]);
  // 코드만 입력 (color: 접두 없이)
  assert.deepEqual(matchVars(p, parseQuery("F3024")), ["v02"]);
  // 이름만 입력
  assert.deepEqual(matchVars(p, parseQuery("실버")), ["v02"]);
  // 컬러와 무관한 단어는 좁히지 않는다
  assert.deepEqual(matchVars(p, parseQuery("G-1")), ["v01", "v02"]);
  // color: 문법은 예전과 같다
  assert.deepEqual(matchVars(p, parseQuery("color:F3024")), ["v02"]);
});

test("이름이 붙은 컬러도 코드로 찾으면 그 컬러가 걸린다 (현장 사례 F3024·실버)", () => {
  const p = mk("A", "G-2", "P", [], [
    { id: "v01", colorCode: "B3961", colorName: "블랙", layerPlates: { "1도": "26_012" } },
    { id: "v02", colorCode: "E3940", colorName: "메탈 브라운", layerPlates: { "1도": "26_012" } },
    { id: "v03", colorCode: "F3024", colorName: "실버", layerPlates: { "1도": "26_012" } },
  ]);
  assert.deepEqual(matchVars(p, parseQuery("F3024")), ["v03"]);
  assert.deepEqual(matchVars(p, parseQuery("color:F3024")), ["v03"]);
});

test("일반 검색어로 대표 제안차종도 찾는다 — 추가 제안차종만 찾아지던 불일치", () => {
  const p = { id: "X", project: "HX5", projectName: "", client: "", pattern: { code: "G50223F1", vehicles: ["NQ5"] }, work: {}, label: {},
    variations: [{ id: "v01", colorName: "블랙" }] };
  assert.deepEqual(matchVars(p, parseQuery("hx5")), ["v01"]);
  assert.deepEqual(matchVars(p, parseQuery("nq5")), ["v01"]);
});

test("치기 시작한 기호(# · @ · - · \" 만)는 아직 조건이 아니다 — 결과 0으로 깜빡이지 않게", () => {
  for (const q of ["#", "@", "-", '"', '#"', '@"', '-#', '-"', "우드 #", "@ 우드"]) {
    const Q = parseQuery(q);
    assert.deepEqual(Q.terms, [], q);
    assert.deepEqual(Q.notText, [], q);
  }
  assert.equal(parseQuery("우드 #").text, "우드");
  assert.equal(parseQuery("#").text, "");
});

test("닫지 않은 따옴표는 끝까지 한 값 — @\"메탈 브라운 을 치는 중에도 두 낱말로 갈라지지 않는다", () => {
  assert.deepEqual(parseQuery('@"메탈 브라운').terms, [{ key: "project", val: "메탈 브라운", neg: false }]);
  assert.deepEqual(parseQuery('#"메탈 브라운"').terms, [{ key: "tag", val: "메탈 브라운", neg: false }]);
  assert.equal(parseQuery('"메탈 브라운').text, "메탈 브라운");
  assert.equal(tokenize('"우드" 엠보').length, 2, "닫은 따옴표 뒤는 따로");
  assert.deepEqual(parseQuery('-"메탈 브라운"').notText, ["메탈 브라운"]);
});
