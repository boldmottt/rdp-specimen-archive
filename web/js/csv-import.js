/* RDP 시편 아카이브 — CSV 일괄 등록 규칙 (화면을 모르는 순수 함수)
 *
 * 한 줄 = 컬러 하나. 대표 제안차종+패턴코드가 같은 줄은 한 시편으로 묶는다.
 * 머리줄은 'CSV로 내보내기'(bulk-rules.js CSV_HEAD)와 같다 — 내보낸 파일을 고쳐서 그대로 다시 올릴 수 있다.
 * 이미 있는 컬러는 덮어쓰지 않고 건너뛴다(같은 컬러코드, 없으면 같은 컬러명).
 * 이미 있는 시편의 패턴 칸(고객·차종명 …)도 바꾸지 않는다 — 파일 값이 다르면 '확인할 점'으로 알려 준다.
 * tests/csv-import.test.mjs 가 검사.
 *
 * 되돌리기: ⋯ 메뉴 'CSV 가져오기'와 이 파일·import-csv.js 를 지우면 된다.
 */
import { CSV_HEAD, CSV_WORK_HEAD } from "./bulk-rules.js";
import { STATUS_ORDER } from "./table-rules.js";
import { cleanVarWork, WORK_VAR_KEYS } from "./work.js";

/**
 * 구분자 — 첫 줄(머리줄)에서 따옴표 밖의 쉼표 · 탭 · 세미콜론을 세어 가장 많은 것.
 * 유럽식 엑셀은 ';', 엑셀 '유니코드 텍스트'와 시트에서 복사한 표는 탭이다(전에는 '모르는 머리줄'로 거부했다)
 */
export function sniffDelim(text) {
  const s = String(text || "");
  const n = { ",": 0, "\t": 0, ";": 0 };
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') q = !q;
    else if (!q && (c === "\n" || c === "\r")) break;
    else if (!q && c in n) n[c]++;
  }
  return n["\t"] > n[","] && n["\t"] >= n[";"] ? "\t" : n[";"] > n[","] ? ";" : ",";
}

/** RFC 4180 CSV — 따옴표 안 쉼표·줄바꿈·"" 처리, BOM·CRLF 허용 · 구분자는 sniffDelim */
export function parseCsv(text) {
  const s = String(text || "").replace(/^\uFEFF/, "");
  const delim = sniffDelim(s);
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}

/* 머리줄 이름 → 칸. 첫 이름이 내보내기·양식의 이름(화면의 칸 이름과 같다), 나머지는 흔한 다른 표기.
 * '프로젝트'는 예전 내보내기 머리줄 — 예전 파일도 그대로 올릴 수 있게 받는다. */
const COLS = {
  project: ["대표 제안차종", "프로젝트", "project"], code: ["패턴코드", "패턴 코드", "code"], name: ["패턴명", "영문명", "name"],
  nameKo: ["한글명", "패턴명(한글)"], client: ["고객", "고객사", "client"], projectName: ["차종명", "차종"],
  vehicles: ["추가 제안차종", "vehicles"], developer: ["개발 담당자", "담당자", "developer"], devDate: ["개발 시점", "개발 년월"],
  tags: ["태그", "tags"],
  colorCode: ["컬러코드", "컬러 코드", "colorcode"], colorName: ["컬러명", "컬러 이름", "colorname"],
  colorVehicles: ["추가 제안차종(이 컬러만)", "이 컬러만"],
  status: ["상태", "status"], date: ["작업일", "작업일자", "date"], rev: ["rev"], plates: ["동판(도수별)", "동판", "plate"],
  note: ["메모", "비고", "note"], place: ["작업장소", "작업 장소"], worker: ["작업자"],   // '비고'는 예전 내보내기 머리줄(컬러 메모)
  machine: ["설비"], volume: ["수량", "생산 수량", "생산수량"], emboss: ["엠보"], pad: ["패드"], sop: ["양산 일정", "양산일정"],
  item: ["품목"], type: ["구분"], supplier: ["공급사"],
};
const key = (h) => String(h || "").replace(/\s+/g, "").toLowerCase();
const LOOKUP = Object.fromEntries(Object.entries(COLS).flatMap(([f, names]) => names.map((n) => [key(n), f])));
/** 칸의 화면 이름(알림에 쓴다) */
const LABEL = Object.fromEntries(Object.entries(COLS).map(([f, names]) => [f, names[0]]));
/** 내보내기에만 있는 보기용 칸 — 다시 올릴 때 조용히 넘긴다 */
const VIEW_ONLY = new Set(["배합수"].map(key));

const clean = (x) => String(x == null ? "" : x).replace(/^'(?=[=+\-@\t\r])/, "").trim();   // 내보내기의 수식 방지 ' 를 뗀다
const low = (x) => clean(x).toLowerCase();
/* 한 줄 칸에 엑셀 셀 줄바꿈(Alt+Enter)이 들어오면 편집기 입력칸에서 줄이 조용히 사라진다 —
   목록 칸(태그 · 차종 · 동판)은 쉼표로, 나머지는 공백으로 바꾼다. 메모만 줄바꿈을 살린다 */
const LIST_CELLS = new Set(["tags", "vehicles", "colorVehicles", "plates"]);
const oneLine = (f, x) => (f === "note" ? x : x.replace(/\s*[\r\n]+\s*/g, LIST_CELLS.has(f) ? ", " : " "));

/** 받아 주는 연도 — 날짜 입력기에 '99999'를 치면 '0999-09-09'가 되는 것 같은 오타를 막는다(표 · 시편 화면 · 편집기 · CSV 같은 규칙) */
export const YEAR_MIN = 1900, YEAR_MAX = 2100;
const okYear = (y) => y >= YEAR_MIN && y <= YEAR_MAX;

/**
 * 'YYYY-MM-DD' · 'YYYY.MM.DD' · 'YYYY/M/D' → 'YYYY-MM-DD', 빈 값은 "", 틀리면 null.
 * 스프레드시트가 흔히 내보내는 꼴도 받는다: '2026. 10. 31'(구글 시트 한국어) · '2026-10-31 0:00'(엑셀 날짜+시간) · '20261031'.
 * 표 보기 · 시편 화면 · 편집기의 작업일 칸도 이 함수로 읽는다(연도 1900~2100).
 */
export function normDate(x) {
  const t = clean(x);
  if (!t) return "";
  const m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?(?:[ T].*)?$/.exec(t) || /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!okYear(y)) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * 개발 시점(년월) → 'YYYY-MM'. 2025-02 · 2025.2 · 202502 · 2025-02-14(날까지 적어도 달만 쓴다)를 받는다.
 * 빈 값은 "", 틀리면 null. 시편 화면의 '개발 시점' 칸(inline.js)도 이 함수로 읽는다.
 */
export function normMonth(x) {
  const t = clean(x);
  if (!t) return "";
  const d = normDate(t);
  if (d) return d.slice(0, 7);
  const m = /^(\d{4})\s*[-./]?\s*(\d{1,2})\.?$/.exec(t);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || !okYear(Number(m[1]))) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}`;
}

/** '1도=26_001 / 2도=26_002' → {layerPlates}, '26_001, 26_002' → {plates} */
export function parsePlates(x) {
  const t = clean(x);
  if (!t) return { layerPlates: {}, plates: [] };
  const parts = t.split(/\s*[/,;]\s*/).filter(Boolean);
  if (parts.every((p) => p.includes("="))) {
    return { layerPlates: Object.fromEntries(parts.map((p) => p.split("=").map((s) => s.trim()))), plates: [] };
  }
  return { layerPlates: {}, plates: parts };
}

const HANGUL = /[가-힣]/, LATIN = /[A-Za-z]/;
const listOf = (x) => [...new Set(clean(x).split(/\s*,\s*/).filter(Boolean))];

/** 패턴명 칸 — 한글만 적혀 있으면 한글명으로 옮긴다(예전 내보내기는 두 이름을 한 칸에 썼다) */
function names(o) {
  let name = o.name || "", nameKo = o.nameKo || "";
  if (name && !nameKo && HANGUL.test(name) && !LATIN.test(name)) { nameKo = name; name = ""; }
  return { name, nameKo };
}

/* 시편 한 벌에 하나인 칸(패턴 칸) — 파일 값과 이미 있는 시편 값을 같은 꼴로 맞춰 비교한다 */
const PATTERN_FIELDS = {
  name: (p) => (p.pattern || {}).name, nameKo: (p) => (p.pattern || {}).nameKo,
  client: (p) => p.client, projectName: (p) => p.projectName,
  vehicles: (p) => ((p.pattern || {}).vehicles || []).join(", "), developer: (p) => (p.pattern || {}).developer,
  devDate: (p) => (p.pattern || {}).devDate, tags: (p) => ((p.pattern || {}).tags || []).join(", "),
  emboss: (p) => (p.work || {}).emboss, pad: (p) => (p.work || {}).pad, sop: (p) => (p.work || {}).sop,
  item: (p) => (p.label || {}).item, type: (p) => (p.label || {}).type, supplier: (p) => (p.label || {}).supplier,
};
const LIST_FIELDS = new Set(["vehicles", "tags"]);
const same = (f, a, b) => (LIST_FIELDS.has(f) ? listOf(a).sort().join(",") === listOf(b).sort().join(",")
  : f === "devDate" ? normMonth(a) === normMonth(b) : clean(a) === clean(b));
/** 한 줄의 패턴 칸 값(파일에서 읽은 꼴 그대로, 패턴명은 한글명 옮김을 거친 뒤) */
const rowPattern = (o) => ({ ...o, ...names(o) });

/**
 * @param rows      parseCsv 결과(첫 줄은 머리줄)
 * @param patterns  지금 아카이브 시편들(App.patterns)
 * @param opt       {deriveId(project, code), newDoc()}
 * @returns {plans:[{id, project, code, isNew, doc?, target?, add:[variation], skipped:[{line, color}]}], errors:[{line, msg}], warnings:[…], unknown:[머리줄]}
 */
export function buildImport(rows, patterns, opt) {
  const errors = [], warnings = [];
  if (!rows || rows.length < 2) return { plans: [], errors: [{ line: 1, msg: "머리줄과 데이터 줄이 필요합니다" }], warnings, unknown: [] };
  const head = rows[0].map((h) => LOOKUP[key(h)] || null);
  const unknown = rows[0].filter((h, i) => !head[i] && clean(h) && !VIEW_ONLY.has(key(h)));
  if (!head.includes("project") || !head.includes("code")) {
    return { plans: [], errors: [{ line: 1, msg: "머리줄에 '대표 제안차종'(또는 '프로젝트')과 '패턴코드'가 있어야 합니다" }], warnings, unknown };
  }
  // 같은 칸을 가리키는 머리줄이 둘이면(수량 · 생산 수량 …) 어느 값을 쓸지 알 수 없다 — 하나만 남기게 한다
  const twice = head.findIndex((f, i) => f && head.indexOf(f) !== i);
  if (twice >= 0) {
    const f = head[twice];
    return { plans: [], errors: [{ line: 1, msg: `'${clean(rows[0][head.indexOf(f)])}'와 '${clean(rows[0][twice])}'가 같은 칸(${LABEL[f]})입니다 — 하나만 남겨 주세요` }], warnings, unknown };
  }
  const knownStatus = new Set(STATUS_ORDER);
  const groups = new Map();
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const o = {};
    head.forEach((f, k) => { if (f) o[f] = oneLine(f, clean(r[k])); });
    if (!o.project || !o.code) { errors.push({ line, msg: "대표 제안차종·패턴코드는 꼭 있어야 합니다" }); return; }
    if (!o.colorCode && !o.colorName) { errors.push({ line, msg: "컬러코드나 컬러명 중 하나는 있어야 합니다" }); return; }
    const date = normDate(o.date);
    if (date === null) { errors.push({ line, msg: `작업일 형식이 틀립니다: ${o.date} (예: 2026-10-31 · ${YEAR_MIN}~${YEAR_MAX}년)` }); return; }
    o.date = date;
    const id = opt.deriveId(o.project, o.code);
    if (!id) { errors.push({ line, msg: "대표 제안차종·패턴코드에 영문이나 숫자가 하나는 있어야 합니다(파일 이름)" }); return; }
    if (o.status && !knownStatus.has(o.status)) warnings.push({ line, msg: `상태 '${o.status}'는 보통 쓰는 값(${STATUS_ORDER.join("·")})이 아니에요 — 적힌 그대로 넣습니다` });
    const gk = low(o.project) + "|" + low(o.code);                 // 대소문자만 다른 코드는 같은 시편
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push({ line, o, id });
  });

  const plans = [];
  groups.forEach((items) => {
    const first = rowPattern(items[0].o);
    const id = items[0].id;
    const existing = (patterns || []).find((p) => p.id === id
      || (low(p.project) === low(first.project) && low((p.pattern || {}).code) === low(first.code)));
    const seen = new Set();
    const known = existing ? (existing.variations || []) : [];
    const plan = { id: existing ? existing.id : id, project: first.project, code: first.code, isNew: !existing, add: [], skipped: [] };
    let seq = Math.max(0, ...known.map((v) => Number((/^v(\d+)$/.exec(v.id || "") || [])[1] || 0)),
      Number(existing && existing.nextVarSeq ? existing.nextVarSeq - 1 : 0));
    // 작업장소·작업자·설비·수량은 컬러마다 다를 수 있다 — 시편 공통값(새 시편은 첫 줄)과 다른 값만 그 컬러에 적는다
    const baseWork = existing ? (existing.work || {}) : Object.fromEntries(WORK_VAR_KEYS.map((k) => [k, first[k] || ""]));
    const plates = [];          // 새 시편의 동판 목록 = 줄마다 적힌 동판(도수별 포함)을 처음 나온 순서로
    items.forEach(({ line, o }) => {
      const ck = low(o.colorCode) || "name:" + low(o.colorName);
      if (seen.has(ck)) { errors.push({ line, msg: `같은 파일에 같은 컬러가 두 번 있습니다 (${o.colorCode || o.colorName})` }); return; }
      seen.add(ck);
      const dup = known.find((v) => (o.colorCode ? low(v.colorCode) === low(o.colorCode) : low(v.colorName) === low(o.colorName)));
      if (dup) { plan.skipped.push({ line, color: o.colorCode || o.colorName }); return; }
      const pl = parsePlates(o.plates);
      pl.plates.concat(Object.values(pl.layerPlates)).forEach((x) => { if (x && !plates.includes(x)) plates.push(x); });
      if (existing) {
        // 도수 없이 적은 동판은 시편 공통 동판 목록(work.plate)에 들어갈 값 — 이미 있는 시편은 패턴 정보를 바꾸지 않으므로
        // 목록에 없는 동판이면 조용히 버리지 말고 알린다(도수별로 적으면 이 컬러의 도수별 동판으로 들어간다)
        const have = new Set([].concat((existing.work || {}).plate || []).map((x) => clean(x)));
        const lost = pl.plates.filter((x) => !have.has(x));
        if (lost.length) warnings.push({ line, msg: `동판 ${lost.join(", ")}: 이미 있는 시편의 공통 동판 목록은 바꾸지 않습니다 — 이 컬러에 넣으려면 도수별로 적어 주세요 (예: 1도=${lost[0]})` });
      }
      seq += 1;
      const v = { id: "v" + String(seq).padStart(2, "0"), colorName: o.colorName || "", colorCode: o.colorCode || "", coating: [],
        status: o.status || "", date: o.date || "", images: [], mixes: [], note: o.note || "" };
      if (o.rev) v.rev = o.rev;
      if (Object.keys(pl.layerPlates).length) v.layerPlates = pl.layerPlates;
      const cv = listOf(o.colorVehicles);
      if (cv.length) v.vehicles = cv;
      const w = cleanVarWork(Object.fromEntries(WORK_VAR_KEYS.map((k) => [k, o[k] || ""])), baseWork);
      if (w) v.work = w;
      plan.add.push(v);
      // 새 시편: 패턴 칸이 줄마다 다르면 첫 줄 값을 쓰고 알린다
      if (!existing) {
        const r = rowPattern(o);
        Object.keys(PATTERN_FIELDS).forEach((f) => {
          if (r[f] && first[f] && !same(f, r[f], first[f])) warnings.push({ line, msg: `${LABEL[f]} 값이 첫 줄(${first[f]})과 달라 첫 줄 값을 씁니다` });
        });
      }
    });
    if (!plan.add.length && !plan.skipped.length) return;
    if (plan.isNew) {
      const d = opt.newDoc();
      d.id = id; d.project = first.project; d.pattern.code = first.code;
      if (first.client) d.client = first.client;
      if (first.projectName) d.projectName = first.projectName;
      d.pattern.name = first.name; d.pattern.nameKo = first.nameKo;
      if (first.tags) d.pattern.tags = listOf(first.tags);
      if (first.vehicles) d.pattern.vehicles = listOf(first.vehicles);
      if (first.developer) d.pattern.developer = first.developer;
      if (first.devDate) {
        const dm = normMonth(first.devDate);
        if (dm) d.pattern.devDate = dm;
        else warnings.push({ line: items[0].line, msg: `개발 시점 형식이 틀려 비워 둡니다: ${first.devDate} (예: 2026-10)` });
      }
      WORK_VAR_KEYS.concat(["emboss", "pad", "sop"]).forEach((f) => { if (first[f]) d.work[f] = first[f]; });
      if (plates.length) d.work.plate = plates;
      ["item", "type", "supplier"].forEach((f) => { if (first[f]) d.label[f] = first[f]; });
      d.variations = plan.add;
      d.nextVarSeq = seq + 1;
      plan.doc = d;
    } else {
      // 이미 있는 시편: 패턴 칸은 바꾸지 않는다 — 파일 값이 다르면 그렇다고 알린다(조용히 버리지 않게)
      Object.entries(PATTERN_FIELDS).forEach(([f, get]) => {
        const cur = get(existing);
        if (first[f] && !same(f, first[f], cur)) {
          warnings.push({ line: items[0].line, msg: `${LABEL[f]}: 이미 있는 시편이라 바꾸지 않습니다 (지금 '${clean(cur) || "빈 칸"}', 파일 '${first[f]}') — 시편 화면이나 일괄 편집에서 고쳐 주세요` });
        }
      });
      plan.target = existing;
      plan.nextVarSeq = seq + 1;
    }
    plans.push(plan);
  });
  return { plans, errors, warnings, unknown };
}

/** 양식 파일 — 내보내기와 같은 머리줄(보기용 '배합수' 빼고) + 작업정보 + 라벨 칸, 예시 한 줄(가짜 값) */
export const TEMPLATE_HEAD = CSV_HEAD.filter((h) => !VIEW_ONLY.has(key(h))).concat(CSV_WORK_HEAD, ["품목", "구분"]);
const EXAMPLE = {
  "대표 제안차종": "PJ01", 패턴코드: "W01", 패턴명: "Wood", 한글명: "우드", 고객: "고객사", 차종명: "샘플 차종",
  "추가 제안차종": "PJ02, PJ03", "개발 담당자": "홍길동", "개발 시점": "2026-10", 태그: "우드, 엠보",
  컬러코드: "K-1001", 컬러명: "다크 브라운", 상태: "샘플", 작업일: "2026-10-31", Rev: "0", "동판(도수별)": "1도=26_001 / 2도=26_002",
  품목: "도어 가니시", 구분: "2도 인쇄",
};
export const TEMPLATE_ROW = TEMPLATE_HEAD.map((h) => EXAMPLE[h] || "");
