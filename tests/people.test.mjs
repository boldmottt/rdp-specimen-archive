/* 사람 구분 규칙 테스트 — 누가 추가 · 저장 · 확정했는지 보여 주고 거르는 규칙 (브라우저 없이)
 *   실행: node --test tests/people.test.mjs
 *
 * 이 테스트가 지키는 것
 *   1. '이 컬러를 추가한 사람'은 컬러에 적힌 이름, 없으면 시편을 만든 사람 (검색 · 칩 · 표 · 묶기가 같은 값을 쓴다)
 *   2. 검색 추가:이름 · 추가:나 · 고친사람:이름 이 걸린 컬러만 남긴다
 *   3. 이름을 바꾸면 이 브라우저의 다른 사람 초안은 이어 쓰지 않는다
 *   4. 보관함 · 최근 활동을 사람별로 거른다
 *   5. 다 같이 쓰는 저장된 검색은 만든 사람을 보여 주고, 남이 만든 것을 지울 때 알린다
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  ACT_LABEL, NOBODY, activityHref, activityPeople, activityTarget, addedBy, changedBy, cleanName, filterActivity, filterProposals,
  folderByTitle, folderDeleteNote, groupByDay, keepDraft, peopleIn, pickerNames, proposalPeople, whoLines,
} from "../web/js/people-rules.js";
import { parseQuery, matchVars, fieldToken } from "../web/js/search.js";
import { autoFacets } from "../web/js/facets.js";
import { COL, GROUP, groupRows, hiddenColumns, DEFAULT_HIDDEN, tableRows } from "../web/js/table-rules.js";
import { historyRows } from "../web/js/history-rules.js";

const P = {
  id: "A", project: "P", pattern: { code: "W01", tags: [] }, work: {}, label: {},
  createdBy: "김철수", createdAt: "2026-11-02T09:10:00", updatedBy: "이영희", updatedAt: "2026-12-01T14:05:09",
  variations: [{ id: "v01", colorCode: "K-1" }, { id: "v02", colorCode: "K-2", createdBy: "이영희" }],
};
const OLD = { id: "B", project: "P", pattern: { code: "M01", tags: [] }, work: {}, label: {}, variations: [{ id: "v01", colorCode: "K-9" }] };

test("추가한 사람 — 컬러에 적힌 이름, 없으면 시편을 만든 사람 · 예전 시편은 모름", () => {
  assert.equal(addedBy(P, P.variations[0]), "김철수");
  assert.equal(addedBy(P, P.variations[1]), "이영희");
  assert.equal(addedBy(OLD, OLD.variations[0]), "");
  assert.equal(changedBy(P), "이영희");
  assert.equal(changedBy(OLD), "");
  assert.equal(addedBy({ createdBy: "  김철수 " }, {}), "김철수");
  assert.equal(addedBy(null, null), "");
});

test("시편 정보의 사람 줄 — 같은 사람이면 '이 컬러 추가'는 빼고, 모르는 건 안 보인다", () => {
  assert.deepEqual(whoLines(P, P.variations[0]).map((x) => [x.label, x.name, x.when]), [
    ["추가한 사람", "김철수", "2026.11.02"],
    ["마지막 저장", "이영희", "2026.12.01 14:05"],
  ]);
  assert.deepEqual(whoLines(P, P.variations[1]).map((x) => x.key), ["made", "color", "changed"]);
  assert.deepEqual(whoLines(OLD, OLD.variations[0]), []);
});

test("이름 정리 — 서버(clean_name)와 같은 규칙", () => {
  assert.equal(cleanName("  홍  길동 "), "홍 길동");
  assert.equal(cleanName(""), "");
  assert.equal(cleanName("   "), "");
  assert.equal(cleanName("a".repeat(30)), "a".repeat(30));
  assert.equal(cleanName("a".repeat(31)), null);
  for (const bad of ['따옴"표', "<b>", "역\\슬래시", "줄\u0007바꿈"]) assert.equal(cleanName(bad), null, bad);
  assert.equal(cleanName(null), null);
  assert.equal(cleanName("한"), "한");     // NFD → NFC
});

test("사람 목록 — 많이 나온 순, 시편을 만든 사람과 같은 컬러 이름은 한 번만", () => {
  assert.deepEqual(peopleIn([P, OLD]), [{ name: "이영희", n: 2 }, { name: "김철수", n: 1 }]);
});

test("이름 고르기 목록 — 설정 → 최근 → 시편 순, 겹치면 앞의 것 · 로그인 전용 이름은 서버 PC 에서만", () => {
  const list = pickerNames({ users: ["김철수", "박민수"], known: ["최지우", "김철수"], patterns: [P], protectedNames: ["김철수"] });
  assert.deepEqual(list.map((x) => [x.name, x.from, x.locked]), [
    ["김철수", "users", true], ["박민수", "users", false], ["최지우", "known", false], ["이영희", "data", false],
  ]);
  assert.equal(pickerNames({ users: ["김철수"], protectedNames: ["김철수"], here: true })[0].locked, false);
  assert.deepEqual(pickerNames(), []);
});

test("초안 주인 — 주인 없음 · 같은 사람이면 이어 쓰고, 다른 사람 것이면 버린다", () => {
  assert.equal(keepDraft(null, "김철수"), true);       // 예전 초안(주인 기록 전)
  assert.equal(keepDraft("", "김철수"), true);         // 이름 없이 쓰던 초안 → 이름을 정한 사람이 이어 쓴다
  assert.equal(keepDraft("김철수", "김철수"), true);
  assert.equal(keepDraft("김철수", "이영희"), false);
  assert.equal(keepDraft("김철수", ""), false);        // 이름을 지웠다 → 김철수 초안은 서버에 그대로
  assert.equal(keepDraft(null, ""), true);
});

test("검색 — 추가:이름 은 그 사람이 추가한 컬러만, 추가:나 는 지금 사람, 고친사람: 은 시편 단위", () => {
  const vids = (q, me, p = P) => matchVars(p, parseQuery(q, { me }));
  assert.deepEqual(vids("추가:김철수"), ["v01"]);
  assert.deepEqual(vids("추가:이영희"), ["v02"]);
  assert.deepEqual(vids("by:이영희"), ["v02"]);
  assert.deepEqual(vids("만든사람:김철수"), ["v01"]);
  assert.deepEqual(vids("-추가:이영희"), ["v01"]);
  assert.deepEqual(vids("추가:나", "이영희"), ["v02"]);
  assert.deepEqual(vids("by:me", "김철수"), ["v01"]);
  assert.equal(vids("추가:나", ""), null);           // 이름이 없으면 '나'로는 아무것도 안 걸린다
  assert.deepEqual(vids("고친사람:이영희"), ["v01", "v02"]);
  assert.equal(vids("고친사람:김철수"), null);
  assert.equal(vids("추가:김철수", "", OLD), null);  // 예전 시편은 누가 추가했는지 모른다
  // 칩이 넣는 토큰(공백 있는 이름은 따옴표)도 같은 뜻
  assert.deepEqual(vids(fieldToken("by", "김철수")), ["v01"]);
  const sp = { ...P, createdBy: "홍 길동", variations: [{ id: "v01" }] };
  assert.deepEqual(vids(fieldToken("by", "홍 길동"), "", sp), ["v01"]);
  // '수정:7' (N일 이내)은 그대로 수정 시각 조건 — 사람 조건과 헷갈리지 않는다
  assert.equal(parseQuery("수정:7").terms[0].key, "updated");
});

test("자동 칩 '추가한 사람' — 이름이 2명 이상일 때만, 시편 수와 컬러 수", () => {
  const rows = autoFacets([P, OLD], null);
  const by = rows.find((r) => r.kind === "by");
  assert.ok(by, "추가한 사람 칩 줄");
  assert.deepEqual(by.values.map((v) => [v.val, v.n, v.colors]), [["김철수", 1, 1], ["이영희", 1, 1]]);
  assert.equal(autoFacets([OLD], null).find((r) => r.kind === "by"), undefined);
  const solo = { ...P, variations: [{ id: "v01" }] };
  assert.equal(autoFacets([solo, OLD], null).find((r) => r.kind === "by"), undefined);   // 한 사람뿐이면 숨김
});

test("표 — 추가한 사람 · 마지막 저장 열, 사람별 묶기(연출 보기에는 안 나감)", () => {
  const rows = tableRows([P, OLD]);
  assert.deepEqual(rows.map((r) => COL.addedBy.get(r.p, r.v)), ["김철수", "이영희", ""]);
  assert.deepEqual(rows.map((r) => COL.changedBy.get(r.p, r.v)), ["이영희", "이영희", ""]);
  assert.deepEqual(groupRows(rows, "addedBy").map((g) => [g.label, g.rows.length]), [["김철수", 1], ["이영희", 1], ["추가한 사람 없음", 1]]);
  assert.equal(GROUP.addedBy.internal, true);
});

test("열 숨김 — 새 열은 예전 설정을 쓰던 표에서도 기본 숨김대로 시작", () => {
  assert.deepEqual(hiddenColumns(null, null), DEFAULT_HIDDEN);
  // 예전 설정(어떤 열까지 알고 저장했는지 기록 없음) — 사람 열은 숨긴 채로
  assert.deepEqual(hiddenColumns(["note"], null), ["note", "addedBy", "changedBy"]);
  // 사람 열을 알고 난 뒤 켠 설정은 그대로
  const all = Object.keys(COL);
  assert.deepEqual(hiddenColumns(["note"], all), ["note"]);
  assert.deepEqual(hiddenColumns([], all), []);
});

test("이력 — 저장한 사람은 그 저장이 만든 상태에 적힌 이름", () => {
  const v1 = { id: "A", pattern: { code: "W01" }, variations: [], updatedBy: "김철수", updatedAt: "2026-11-01T10:00:00" };
  const v2 = { ...v1, client: "가", updatedBy: "이영희", updatedAt: "2026-11-02T10:00:00" };
  const cur = { ...v2, client: "나", updatedAt: "2026-11-03T10:00:00" };   // 마지막 저장은 이름 없이
  delete cur.updatedBy;
  const rows = historyRows([{ stamp: "20261102-100000-000", doc: v2 }, { stamp: "20261101-100000-000", doc: v1 }], cur);
  assert.deepEqual(rows.map((r) => r.savedBy), ["", "이영희"]);
});

test("제안서 보관함 — 확정한 사람별 개수 · 거르기 · 찾기에 이름도", () => {
  const list = [
    { slug: "a", docNo: "P-1", title: "가", createdBy: "김철수" },
    { slug: "b", docNo: "P-2", title: "나", createdBy: "이영희", by: "디자인팀" },
    { slug: "c", docNo: "P-3", title: "다", createdBy: "김철수" },
    { slug: "d", docNo: "P-4", title: "라" },
  ];
  assert.deepEqual(proposalPeople(list), [{ name: "김철수", n: 2 }, { name: "이영희", n: 1 }]);
  const slugs = (o) => filterProposals(list, o).map((x) => x.slug);
  assert.deepEqual(slugs({}), ["a", "b", "c", "d"]);
  assert.deepEqual(slugs({ who: "김철수" }), ["a", "c"]);
  assert.deepEqual(slugs({ who: NOBODY }), ["d"]);
  assert.deepEqual(slugs({ q: "이영희" }), ["b"]);
  assert.deepEqual(slugs({ q: "디자인" }), ["b"]);
  assert.deepEqual(slugs({ who: "김철수", q: "p-3" }), ["c"]);
});

test("최근 활동 — 사람 · 종류로 거르기, 날짜별 묶음, 가리키는 화면", () => {
  const items = [
    { at: "2026-12-02T10:00:00", who: "김철수", act: "edit", id: "A", text: "P W01" },
    { at: "2026-12-02T09:00:00", who: "", act: "create", id: "B", text: "P M01" },
    { at: "2026-12-01T18:00:00", who: "이영희", act: "confirm", id: "20261201-P-1-r0", text: "P-1 Rev.0 가" },
    { at: "2026-12-01T17:00:00", who: "김철수", act: "delete", id: "C", text: "P X01" },
    { at: "2026-12-01T16:00:00", who: "김철수", act: "lab", id: "lab", text: "잉크 · 바탕 · 시료 라이브러리" },
  ];
  assert.deepEqual(filterActivity(items, { who: "김철수" }).map((x) => x.id), ["A", "C", "lab"]);
  assert.deepEqual(filterActivity(items, { who: NOBODY }).map((x) => x.id), ["B"]);
  assert.deepEqual(filterActivity(items, { act: "confirm" }).map((x) => x.who), ["이영희"]);
  assert.deepEqual(activityPeople(items), [{ name: "김철수", n: 3 }, { name: "이영희", n: 1 }]);
  assert.deepEqual(groupByDay(items).map((g) => [g.day, g.items.length]), [["2026.12.02", 2], ["2026.12.01", 3]]);
  assert.deepEqual(items.map(activityHref), ["#/p/A", "#/p/B", "#/proposals/20261201-P-1-r0", "", "/lab/"]);
  assert.ok(items.every((x) => ACT_LABEL[x.act]), "모든 종류에 이름표");
  // 줄에 보이는 '무엇' — 코드(고정폭)와 설명
  assert.deepEqual(items.map(activityTarget), [
    { code: "P W01", label: "" }, { code: "P M01", label: "" }, { code: "P-1", label: "Rev.0 가" },
    { code: "P X01", label: "" }, { code: "", label: "잉크 · 바탕 · 시료 라이브러리" }]);
  assert.deepEqual(activityTarget({ act: "push", id: "A", text: "P W01 · 고침 2 · 추가 1" }), { code: "P W01", label: "고침 2 · 추가 1" });
  assert.deepEqual(activityTarget({ act: "edit", id: "A", text: "" }), { code: "A", label: "" }, "글자가 없으면 id");
  assert.deepEqual(activityTarget({ act: "edit" }), { code: "", label: "" });
});

test("한글 접두 뒤 따옴표 값 — 추가:\"홍 길동\" 도 한 조건 · # · @ 가 붙은 건 예전처럼", () => {
  const sp = { ...P, createdBy: "홍 길동", variations: [{ id: "v01" }] };
  assert.deepEqual(matchVars(sp, parseQuery('추가:"홍 길동"')), ["v01"]);
  assert.deepEqual(parseQuery('고객:"현대 자동차"').terms, [{ key: "client", val: "현대 자동차", neg: false }]);
  assert.deepEqual(parseQuery("추가한사람:가").terms, [{ key: "by", val: "가", neg: false }]);
  assert.deepEqual(parseQuery("-상태:보류").terms, [{ key: "status", val: "보류", neg: true }]);
  assert.deepEqual(parseQuery("#상태:보류").terms, [{ key: "tag", val: "상태:보류", neg: false }]);    // 태그 그룹
  assert.deepEqual(parseQuery("@차종:HX5").terms, [{ key: "project", val: "차종:hx5", neg: false }]);
  const q = parseQuery("신규추가:x 메모:중요");                                                          // 별칭이 아닌 한글 접두는 그냥 단어
  assert.deepEqual([q.terms, q.text], [[], "신규추가:x 메모:중요"]);
});

test("저장된 검색: 만든 사람 툴팁 · 남이 만든 것을 지울 때만 알림", () => {
  assert.equal(folderByTitle({ by: " 데모 A " }), "만든 사람 데모 A · ");
  assert.equal(folderByTitle({ by: "" }), "");
  assert.equal(folderByTitle({}), "");
  assert.equal(folderByTitle(null), "");
  assert.equal(folderDeleteNote({ by: "데모 A" }, "데모 B"), " · 데모 A님이 만든 검색이에요 — 모두 같이 쓰는 목록에서 지워져요");
  assert.equal(folderDeleteNote({ by: "데모 A" }, "데모 A"), "");          // 내가 만든 것
  assert.equal(folderDeleteNote({ by: "데모 A" }, ""), " · 데모 A님이 만든 검색이에요 — 모두 같이 쓰는 목록에서 지워져요");
  assert.equal(folderDeleteNote({}, "데모 B"), "");                       // 예전 것(모름)
});
