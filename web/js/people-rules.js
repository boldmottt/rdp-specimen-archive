/* RDP 시편 아카이브 — 사람 구분 규칙 (화면을 모르는 순수 함수)
 *
 * 누가 시편 · 컬러를 추가했고 누가 마지막으로 저장했는지, 제안서를 누가 확정했는지, 최근에 누가 무엇을 했는지.
 * 이름은 서버가 정해 문서에 적는다(터널 로그인 이메일 · LAN 개인 PIN · 화면 위 '나'에서 고른 이름) —
 * 화면은 보여 주고 거르기만 한다. 이름이 없는 예전 시편 · 이름 없이 저장한 것은 '' (모름)이다.
 * tests/people.test.mjs 가 검사한다.
 */

const t = (x) => (typeof x === "string" ? x.trim() : "");

/** 서버(clean_name)와 같은 규칙 — 30자까지, 따옴표 · <> · 역슬래시 · 제어 문자 없이.
 *  맞으면 정리한 이름('' = 비우기), 틀리면 null */
export const NAME_MAX = 30;
export function cleanName(x) {
  if (typeof x !== "string") return null;
  let s = x.replace(/\s+/g, " ").trim();
  if (s.normalize) s = s.normalize("NFC");
  if (!s) return "";
  // eslint-disable-next-line no-control-regex
  if (s.length > NAME_MAX || /["<>\\\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

/** 이 컬러를 추가한 사람 — 컬러에 적힌 이름, 없으면 시편을 만든 사람 */
export const addedBy = (p, v) => t(v && v.createdBy) || t(p && p.createdBy);

/** 시편을 마지막으로 저장한 사람 */
export const changedBy = (p) => t(p && p.updatedBy);

const day = (x) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t(x)); return m ? `${m[1]}.${m[2]}.${m[3]}` : ""; };
const minute = (x) => { const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(t(x)); return m ? `${m[1]}.${m[2]}.${m[3]} ${m[4]}:${m[5]}` : day(x); };

/**
 * 시편 정보에 보여 줄 사람 줄 — [{key, label, name, when}] (모르는 건 뺀다)
 *   추가한 사람(시편) · 이 컬러 추가(시편을 만든 사람과 다를 때만) · 마지막 저장
 */
export function whoLines(p, v) {
  const out = [];
  const made = t(p && p.createdBy);
  if (made) out.push({ key: "made", label: "추가한 사람", name: made, when: day(p.createdAt) });
  const vb = t(v && v.createdBy);
  if (vb && vb !== made) out.push({ key: "color", label: "이 컬러 추가", name: vb, when: "" });
  const ch = changedBy(p);
  if (ch) out.push({ key: "changed", label: "마지막 저장", name: ch, when: minute(p.updatedAt) });
  return out;
}

/** 시편 · 컬러에 적힌 사람 — 많이 나온 순 [{name, n}] (추가 · 마지막 저장 모두 센다) */
export function peopleIn(patterns) {
  const m = new Map();
  const add = (x) => { x = t(x); if (x) m.set(x, (m.get(x) || 0) + 1); };
  (patterns || []).forEach((p) => {
    if (!p) return;
    add(p.createdBy); add(p.updatedBy);
    (p.variations || []).forEach((v) => { if (v && t(v.createdBy) !== t(p.createdBy)) add(v.createdBy); });
  });
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "ko"));
}

/**
 * '나' 고르기 목록 — 설정의 사용자 → 최근에 쓴 이름 → 시편에 적힌 이름 (겹치면 앞의 것만)
 *   locked: 로그인(이메일 · 개인 PIN)으로만 쓰는 이름 — 서버 PC 에서 직접 연 화면(here)이 아니면 고를 수 없다
 * @returns [{name, from: 'users'|'known'|'data', locked}]
 */
export function pickerNames({ users = [], known = [], patterns = [], protectedNames = [], here = false } = {}) {
  const prot = new Set((protectedNames || []).map(t));
  const seen = new Set(), out = [];
  const push = (name, from) => {
    name = t(name);
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push({ name, from, locked: prot.has(name) && !here });
  };
  (users || []).forEach((n) => push(n, "users"));
  (known || []).forEach((n) => push(n, "known"));
  peopleIn(patterns).forEach((x) => push(x.name, "data"));
  return out;
}

/**
 * 이 브라우저에 남은 제안서 초안(담은 시편 · 제목)을 지금 사람이 이어 써도 되나.
 *   주인이 없거나(예전 초안 · 이름 없이 쓰던 것) 같은 사람이면 이어 쓴다 —
 *   다른 사람 것이면 버린다(그 사람 몫은 서버에 따로 저장돼 있다).
 */
export const keepDraft = (owner, me) => owner == null || t(owner) === "" || t(owner) === t(me);

/* ---------- 제안서 보관함 ---------- */

/** 확정한 사람별 개수 — 많은 순 [{name, n}] (이름 없는 확정본은 뺀다) */
export function proposalPeople(list) {
  const m = new Map();
  (list || []).forEach((x) => { const n = t(x && x.createdBy); if (n) m.set(n, (m.get(n) || 0) + 1); });
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "ko"));
}

/** 보관함 거르기 — who: '' 모두 · 이름 · NOBODY(이름 없이 확정한 것) / q: 문서번호 · 제목 · 고객 · 작성 · 확정한 사람 · 날짜 */
export const NOBODY = "\u0000";
export function filterProposals(list, { who = "", q = "" } = {}) {
  const qq = t(q).toLowerCase();
  return (list || []).filter((x) => {
    if (!x) return false;
    if (who === NOBODY ? t(x.createdBy) !== "" : who && t(x.createdBy) !== who) return false;
    return !qq || [x.docNo, x.title, x.client, x.by, x.createdBy, x.date].map((y) => t(String(y == null ? "" : y))).join(" ").toLowerCase().includes(qq);
  });
}

/* ---------- 최근 활동 ---------- */

export const ACT_LABEL = {
  create: "새 시편", edit: "고침", rename: "ID 바꿈", delete: "지움",
  confirm: "제안서 확정", push: "DB로 보냄", "rename-db": "DB 코드 바꿈", lab: "컬러연구소",
};

/** 최근 활동 거르기 — who: '' 모두 · 이름 · NOBODY(이름 없이 한 것) / act: '' 모두 · 종류 */
export function filterActivity(items, { who = "", act = "" } = {}) {
  return (items || []).filter((x) => x
    && (who === NOBODY ? t(x.who) === "" : !who || t(x.who) === who)
    && (!act || x.act === act));
}

/** 최근 활동에 나온 사람 — 많이 나온 순 [{name, n}] */
export function activityPeople(items) {
  const m = new Map();
  (items || []).forEach((x) => { const n = t(x && x.who); if (n) m.set(n, (m.get(n) || 0) + 1); });
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, "ko"));
}

/** 날짜별로 묶기 — [{day: '2026.12.01', items}] (받은 순서 그대로 — 서버가 최근 것부터 준다) */
export function groupByDay(items) {
  const out = [];
  (items || []).forEach((x) => {
    const d = day(x && x.at) || "날짜 모름";
    const last = out[out.length - 1];
    if (last && last.day === d) last.items.push(x);
    else out.push({ day: d, items: [x] });
  });
  return out;
}

/**
 * 활동 줄의 '무엇' — {code: 고정폭 글꼴로 보일 코드, label: 그 뒤의 설명}
 * 확정: 'P-1 Rev.0 제목' → P-1 · 'Rev.0 제목' / DB로 보냄: 'P W01 · 고침 1 · 추가 0' → P W01 · '고침 1 · 추가 0'
 * 컬러연구소: 설명만 / 그 밖(새 시편 · 고침 · ID 바꿈 · 지움 …): 글자 전체가 코드
 */
export function activityTarget(x) {
  const text = t(x && x.text) || t(x && x.id);
  if (!text) return { code: "", label: "" };
  if (x.act === "lab") return { code: "", label: text };
  if (x.act === "confirm") {
    const i = text.indexOf(" ");
    return i < 0 ? { code: text, label: "" } : { code: text.slice(0, i), label: text.slice(i + 1).trim() };
  }
  if (x.act === "push") {
    const [code, ...rest] = text.split(" · ");
    return { code: code.trim(), label: rest.join(" · ").trim() };
  }
  return { code: text, label: "" };
}

/** 활동이 가리키는 화면 — 시편이면 그 시편, 확정이면 그 확정본, 컬러연구소면 그 화면, 지운 것은 없음('') */
export function activityHref(x) {
  if (!x || !t(x.id) || x.act === "delete") return "";
  if (x.act === "lab") return "/lab/";
  if (x.act === "confirm") return `#/proposals/${encodeURIComponent(t(x.id))}`;
  return `#/p/${encodeURIComponent(t(x.id))}`;
}

/* ---------- 저장된 검색(다 같이 쓰는 목록) — 만든 사람은 서버가 적는다 ---------- */

/** 칩 툴팁 앞에 붙일 말 ('만든 사람 X · ') — 모르면 '' */
export const folderByTitle = (f) => (t(f && f.by) ? `만든 사람 ${t(f.by)} · ` : "");

/** 지우기 확인에 덧붙일 말 — 다른 사람이 만든 것일 때만 (모두의 목록에서 지워진다는 것을 알린다) */
export function folderDeleteNote(f, me) {
  const by = t(f && f.by);
  return by && by !== t(me) ? ` · ${by}님이 만든 검색이에요 — 모두 같이 쓰는 목록에서 지워져요` : "";
}
