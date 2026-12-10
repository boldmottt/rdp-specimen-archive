/* CSV 일괄 등록 규칙 테스트 — 실행: node --test tests/csv-import.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, buildImport, normDate, normMonth, parsePlates, sniffDelim, TEMPLATE_HEAD, TEMPLATE_ROW } from "../web/js/csv-import.js";
import { CSV_HEAD, csvRows, csvText } from "../web/js/bulk-rules.js";
import { workOf } from "../web/js/work.js";

const deriveId = (p, c) => `${p}-${c}`.replace(/[^\w.-]+/g, "-").replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
const newDoc = () => ({ id: "", project: "", projectName: "", client: "", nextVarSeq: 2, pattern: { code: "", name: "", nameKo: "", tags: [] },
  label: { item: "Design Sample", type: "", supplier: "" }, work: { plate: [] }, variations: [], history: [] });
const opt = { deriveId, newDoc };

test("CSV 파서 — 따옴표·쉼표·줄바꿈·BOM·CRLF", () => {
  const rows = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","줄\n바꿈"\r\n\r\n1,2,3');
  assert.deepEqual(rows, [["a", "b", "c"], ["x, y", 'say "hi"', "줄\n바꿈"], ["1", "2", "3"]]);
});

test("날짜·동판 칸", () => {
  assert.equal(normDate("2026.1.5"), "2026-01-05");
  assert.equal(normDate(""), "");
  assert.equal(normDate("2026-02-30"), null);
  assert.equal(normDate("내일"), null);
  assert.deepEqual(parsePlates("1도=26_001 / 2도=26_002"), { layerPlates: { "1도": "26_001", "2도": "26_002" }, plates: [] });
  assert.deepEqual(parsePlates("26_001, 26_002"), { layerPlates: {}, plates: ["26_001", "26_002"] });
});

test("같은 대표 제안차종+코드는 한 시편 — 컬러마다 v01, v02 … (예전 '프로젝트' 머리줄도 받는다)", () => {
  const rows = parseCsv("프로젝트,패턴코드,패턴명,컬러코드,컬러명,작업일,동판(도수별),태그\nP,W01,우드,K-1,브라운,2026.10.1,1도=26_001,\"우드, 엠보\"\nP,W01,우드,K-2,베이지,,1도=26_001,");
  const r = buildImport(rows, [], opt);
  assert.deepEqual(r.errors, []);
  assert.equal(r.plans.length, 1);
  const d = r.plans[0].doc;
  assert.equal(r.plans[0].isNew, true);
  assert.equal(d.id, "P-W01");
  assert.deepEqual([d.pattern.name, d.pattern.nameKo], ["", "우드"], "한글만 적힌 패턴명은 한글명으로");
  assert.deepEqual(d.pattern.tags, ["우드", "엠보"]);
  assert.deepEqual(d.variations.map((v) => [v.id, v.colorCode, v.date]), [["v01", "K-1", "2026-10-01"], ["v02", "K-2", ""]]);
  assert.deepEqual(d.variations[0].layerPlates, { "1도": "26_001" });
  assert.equal(d.nextVarSeq, 3);
  assert.equal(d.label.item, "Design Sample", "적지 않은 칸은 기본값");
});

test("이미 있는 시편 — 새 컬러만 더하고 있는 컬러는 건너뛴다(덮어쓰지 않음)", () => {
  const ex = [{ id: "P-W01", project: "P", pattern: { code: "W01" }, nextVarSeq: 4, variations: [{ id: "v01", colorCode: "K-1" }, { id: "v03", colorCode: "K-3" }] }];
  const rows = parseCsv("프로젝트,패턴코드,컬러코드,컬러명\nP,w01,k-1,브라운\nP,W01,K-9,새컬러");
  const r = buildImport(rows, ex, opt);
  const p = r.plans[0];
  assert.equal(p.isNew, false);
  assert.deepEqual(p.skipped, [{ line: 2, color: "k-1" }]);
  assert.deepEqual(p.add.map((v) => v.id), ["v04"], "기존 번호·nextVarSeq 다음부터");
  assert.equal(p.nextVarSeq, 5);
});

test("이미 있는 시편 — 도수 없이 적은 새 동판은 버려지는 대신 알린다(도수별 동판은 그 컬러에 들어간다)", () => {
  const ex = [{ id: "P-W01", project: "P", pattern: { code: "W01" }, work: { plate: ["26_001"] }, nextVarSeq: 2, variations: [{ id: "v01", colorCode: "K-1" }] }];
  const r = buildImport(parseCsv("대표 제안차종,패턴코드,컬러코드,동판\nP,W01,K-2,26_001\nP,W01,K-3,26_009\nP,W01,K-4,1도=26_010"), ex, opt);
  assert.deepEqual(r.plans[0].add.map((v) => v.layerPlates || null), [null, null, { "1도": "26_010" }]);
  assert.deepEqual(r.warnings.map((w) => w.line), [3], "공통 목록에 이미 있는 동판(26_001)은 알릴 것 없음");
  assert.match(r.warnings[0].msg, /^동판 26_009: .*1도=26_009/);
});

test("컬러 메모 — 내보내기 머리줄은 화면과 같은 '메모', 예전 파일의 '비고'도 메모로 읽는다", () => {
  assert.ok(CSV_HEAD.includes("메모") && !CSV_HEAD.includes("비고"), "화면의 '비고'는 라벨 비고 — 컬러 메모와 헷갈리지 않게");
  const r = buildImport(parseCsv("대표 제안차종,패턴코드,컬러코드,비고\nP,W01,K-1,옛 메모"), [], opt);
  assert.equal(r.plans[0].add[0].note, "옛 메모");
  assert.deepEqual(r.unknown, []);
});

test("줄별 오류 — 필수 칸·컬러 없음·날짜·파일 안 중복·머리줄", () => {
  const rows = parseCsv("프로젝트,패턴코드,컬러코드,컬러명,작업일\n,W01,K-1,,\nP,W01,,,\nP,W01,K-1,,2026-13-01\nP,W02,K-1,,\nP,W02,k-1,,\n가,나,K-1,,");
  const r = buildImport(rows, [], opt);
  assert.deepEqual(r.errors.map((e) => e.line).sort((a, b) => a - b), [2, 3, 4, 6, 7]);
  assert.equal(r.plans.length, 1);
  assert.deepEqual(buildImport(parseCsv("이름,값\na,b"), [], opt).errors[0].line, 1);
});

test("내보낸 CSV 를 그대로 다시 올리면 오류 없이 모두 '이미 있음'", () => {
  const pats = [{ id: "P-W01", project: "P", client: "A", pattern: { code: "W01", name: "Wood", nameKo: "우드", tags: ["t"] }, work: { plate: ["26_001"] },
    variations: [{ id: "v01", colorCode: "=K-1", colorName: "브라운", date: "2026-10-01", layerPlates: { "1도": "26_001" }, mixes: [] }] }];
  const text = csvText(csvRows(pats, null, (v) => v.colorName));
  const r = buildImport(parseCsv(text), pats, opt);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.plans[0].skipped.map((s) => s.color), ["=K-1"], "수식 방지 ' 를 떼고 비교");
  assert.equal(r.plans[0].add.length, 0);
});

test("작업일 — 스프레드시트가 흔히 쓰는 꼴도 받는다", () => {
  assert.equal(normDate("2026. 10. 31"), "2026-10-31");     // 구글 시트 한국어
  assert.equal(normDate("2026. 1. 5."), "2026-01-05");
  assert.equal(normDate("2026-10-31 0:00"), "2026-10-31");   // 엑셀 날짜+시간
  assert.equal(normDate("2026-10-31T09:30:00"), "2026-10-31");
  assert.equal(normDate("20261031"), "2026-10-31");
  assert.equal(normDate("2026-02-30"), null);
  assert.equal(normDate("10/31/2026"), null);
});

test("내보낸 CSV 를 빈 아카이브에 올리면 값이 그대로 돌아온다 — 패턴명·한글명·고객·차종·담당자·컬러별 작업정보", () => {
  const pats = [{ id: "PJ1-W01", project: "PJ1", projectName: "샘플 차종", client: "고객사",
    pattern: { code: "W01", name: "Wood", nameKo: "우드", tags: ["우드", "엠보"], vehicles: ["PJ2", "PJ3"], developer: "홍길동", devDate: "2026-09" },
    work: { place: "1공장", worker: "김철수", machine: "1호기", volume: "100", plate: ["26_001", "26_002"] },
    variations: [
      { id: "v01", colorCode: "K-1", colorName: "브라운", status: "샘플", date: "2026-10-01", rev: "0",
        layerPlates: { "1도": "26_001", "2도": "26_002" }, mixes: [{}], note: "메모, 쉼표" },
      { id: "v02", colorCode: "K-2", colorName: "", status: "가승인", date: "", rev: "1", vehicles: ["PJ9"], work: { worker: "이영희" }, mixes: [] },
    ] }];
  const r = buildImport(parseCsv(csvText(csvRows(pats, null, workOf))), [], opt);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.unknown, [], "배합수는 보기용 칸이라 모르는 칸으로 치지 않는다");
  const d = r.plans[0].doc;
  assert.deepEqual([d.id, d.project, d.projectName, d.client], ["PJ1-W01", "PJ1", "샘플 차종", "고객사"]);
  assert.deepEqual(d.pattern, { code: "W01", name: "Wood", nameKo: "우드", tags: ["우드", "엠보"], vehicles: ["PJ2", "PJ3"], developer: "홍길동", devDate: "2026-09" });
  assert.deepEqual([d.work.place, d.work.worker, d.work.machine, d.work.volume], ["1공장", "김철수", "1호기", "100"]);
  assert.deepEqual(d.work.plate, ["26_001", "26_002"], "동판 목록은 줄마다 적힌 동판(도수별 포함)에서");
  const [a, b] = d.variations;
  assert.deepEqual([a.colorCode, a.colorName, a.status, a.date, a.rev, a.note], ["K-1", "브라운", "샘플", "2026-10-01", "0", "메모, 쉼표"]);
  assert.deepEqual(a.layerPlates, { "1도": "26_001", "2도": "26_002" });
  assert.equal(a.work, undefined, "공통값과 같으면 컬러 덮어쓰기를 만들지 않는다");
  assert.equal(b.colorName, "", "빈 컬러명을 컬러코드로 채우지 않는다");
  assert.deepEqual(b.vehicles, ["PJ9"]);
  assert.deepEqual(b.work, { worker: "이영희" }, "그 컬러만 다른 작업자");
});

test("이미 있는 시편 — 패턴 칸은 바꾸지 않고 다르면 알린다 · 새 컬러는 공통값과 다른 작업정보만 갖는다", () => {
  const ex = [{ id: "P-W01", project: "P", client: "고객A", pattern: { code: "W01", name: "Wood", tags: ["우드", "엠보"] },
    work: { worker: "홍길동", place: "1공장" }, nextVarSeq: 2, variations: [{ id: "v01", colorCode: "K-1" }] }];
  const r = buildImport(parseCsv("대표 제안차종,패턴코드,패턴명,고객,태그,컬러코드,작업자,작업장소\nP,W01,Wood,고객B,\"엠보, 우드\",K-2,김철수,1공장"), ex, opt);
  const p = r.plans[0];
  assert.equal(p.isNew, false);
  assert.deepEqual(p.add.map((v) => [v.id, v.work]), [["v02", { worker: "김철수" }]]);
  assert.equal(r.warnings.length, 1, "태그 순서만 다른 것은 같은 값");
  assert.match(r.warnings[0].msg, /^고객: 이미 있는 시편이라 바꾸지 않습니다 \(지금 '고객A', 파일 '고객B'\)/);
});

test("머리줄 — 같은 칸을 가리키는 머리줄이 둘이면 멈춘다", () => {
  const r = buildImport(parseCsv("대표 제안차종,패턴코드,컬러코드,수량,생산 수량\nP,W01,K-1,1,2"), [], opt);
  assert.equal(r.plans.length, 0);
  assert.equal(r.errors[0].line, 1);
  assert.match(r.errors[0].msg, /'수량'와 '생산 수량'가 같은 칸\(수량\)/);
});

test("개발 시점 · 상태 — 꼴을 맞추고, 낯선 상태는 그대로 넣되 알린다", () => {
  assert.equal(normMonth("2025.2"), "2025-02");
  assert.equal(normMonth("202502"), "2025-02");
  assert.equal(normMonth("2025. 2."), "2025-02");
  assert.equal(normMonth("2025-02-14"), "2025-02");
  assert.equal(normMonth(""), "");
  assert.equal(normMonth("2025-13"), null);
  const r = buildImport(parseCsv("대표 제안차종,패턴코드,컬러코드,상태,개발 시점\nP,W01,K-1,승인됨,2025.2\nP,W02,K-1,승인,25년"), [], opt);
  assert.equal(r.plans[0].doc.pattern.devDate, "2025-02");
  assert.equal(r.plans[0].doc.variations[0].status, "승인됨");
  assert.deepEqual(r.warnings.map((w) => w.line), [2, 3]);
  assert.match(r.warnings[0].msg, /상태 '승인됨'/);
  assert.match(r.warnings[1].msg, /개발 시점 형식이 틀려/);
  assert.equal(r.plans[1].doc.pattern.devDate, undefined);
});

test("양식 파일 — 머리줄과 예시 줄이 맞고, 그대로 올리면 오류·알림 없이 새 시편 1개", () => {
  assert.equal(TEMPLATE_HEAD.length, TEMPLATE_ROW.length);
  assert.ok(!TEMPLATE_HEAD.includes("배합수"));
  const r = buildImport([TEMPLATE_HEAD, TEMPLATE_ROW], [], opt);
  assert.deepEqual([r.errors, r.warnings, r.unknown], [[], [], []]);
  const d = r.plans[0].doc;
  assert.deepEqual([d.project, d.pattern.developer, d.pattern.devDate, d.label.item], ["PJ01", "홍길동", "2026-10", "도어 가니시"]);
});

test("날짜 연도는 1900~2100 — 날짜 입력기에 '99999'를 치면 들어오는 '0999-09-09' 같은 오타를 막는다", () => {
  assert.equal(normDate("0999-09-09"), null);
  assert.equal(normDate("1899-12-31"), null);
  assert.equal(normDate("2101-01-01"), null);
  assert.equal(normDate("1900-01-01"), "1900-01-01");
  assert.equal(normDate("2100-12-31"), "2100-12-31");
  assert.equal(normDate("2026.10.31"), "2026-10-31");
  assert.equal(normMonth("0999-09"), null);
  assert.equal(normMonth("0999-09-09"), null);
  assert.equal(normMonth("2026-10"), "2026-10");
  const r = buildImport(parseCsv("대표 제안차종,패턴코드,컬러코드,작업일\nP,W01,K-1,0999-09-09"), [], opt);
  assert.equal(r.plans.length, 0);
  assert.match(r.errors[0].msg, /작업일 형식이 틀립니다: 0999-09-09/);
});

test("구분자 자동 판별 — 세미콜론(유럽식 엑셀) · 탭(유니코드 텍스트 · 시트 복사) · 쉼표", () => {
  assert.equal(sniffDelim("a;b;c\n1;2;3"), ";");
  assert.equal(sniffDelim("a\tb\tc\n1\t2\t3"), "\t");
  assert.equal(sniffDelim("a,b,c"), ",");
  assert.equal(sniffDelim('"a;b;c",d\n1;2;3'), ",", "따옴표 안의 세미콜론은 세지 않는다");
  assert.equal(sniffDelim("한 칸"), ",");
  assert.deepEqual(parseCsv("대표 제안차종;패턴코드;컬러코드\r\nP;W01;\"K;1\""), [["대표 제안차종", "패턴코드", "컬러코드"], ["P", "W01", "K;1"]]);
  assert.deepEqual(parseCsv("대표 제안차종\t패턴코드\t컬러코드\nP\tW01\tK, 1"), [["대표 제안차종", "패턴코드", "컬러코드"], ["P", "W01", "K, 1"]]);
  const r = buildImport(parseCsv("대표 제안차종;패턴코드;컬러코드;컬러명\nP;W01;K-1;브라운"), [], opt);
  assert.deepEqual(r.errors, []);
  assert.equal(r.plans[0].doc.variations[0].colorName, "브라운");
});

test("한 줄 칸의 셀 줄바꿈(Alt+Enter) — 목록 칸은 쉼표, 나머지는 공백, 메모만 줄바꿈 그대로", () => {
  const rows = parseCsv('대표 제안차종,패턴코드,한글명,태그,컬러코드,메모,동판\nP,W01,"줄\r\n바꿈","우드\n엠보",K-1,"첫 줄\n둘째 줄","26_001\n26_002"');
  const r = buildImport(rows, [], opt);
  assert.deepEqual(r.errors, []);
  const d = r.plans[0].doc;
  assert.equal(d.pattern.nameKo, "줄 바꿈");
  assert.deepEqual(d.pattern.tags, ["우드", "엠보"]);
  assert.equal(d.variations[0].note, "첫 줄\n둘째 줄");
  assert.deepEqual(d.work.plate, ["26_001", "26_002"]);
});
