/* RDP 시편 아카이브 — 배합 입력 규칙 (화면을 모르는 순수 함수)
 *
 * 편집기 배합 탭(editor.js)이 쓰는 계산만 모았다 — tests/mix-rules.test.mjs 가 검사한다.
 *   · 다음 배치 이름(B3 → B4, A → B, 가 → 나)
 *   · 이어서 만드는 배치(앞 배치를 복사하되 결과·실측·기준은 비운다)
 *   · 숫자 칸 읽기(쉼표 소수 1,5 도 받는다 · 음수·글자는 틀림) · 실측 LAB 칸 읽기(음수 · 범위)
 *   · 도수 이름 맞추기(2 → 2도)
 *   · 저장 전에 알려 줄 문제(배치 이름 없음 · 같은 도수·배치·동판 중복 — DB 로 보낼 때 건너뛰게 되는 줄)
 *   · 배합비: 잉크 비율(잉크 합 대비 %) · 첨가제 g ↔ % 환산 · 배치 총량
 *   · 앞 배치와 바뀐 점(같은 도수에서 화면상 바로 위 배치와 칸마다 비교 · 변경 메모용 한 줄 요약)
 *
 * DB 키는 (도수 패턴 코드, 도수, 배치, 동판)이다(server.py _plan_push). 같은 컬러 안에서 이 넷이 겹치면
 * 한 줄만 DB 에 들어가고 나머지는 '중복'으로 건너뛴다 — 입력하는 자리에서 미리 보여 준다.
 */

const s = (x) => String(x == null ? "" : x).trim();

/** 도수 이름 — 숫자만 적으면 '도'를 붙인다(2 → 2도). 다른 표기는 앞뒤 공백만 뗀다 */
export function normLayer(x) {
  const t = s(x).replace(/\s+/g, "");
  return /^\d+$/.test(t) ? `${Number(t)}도` : s(x);
}

/** 도수 번호(정렬용) — '2도' → 2, 숫자 없으면 0 */
export const layerNo = (l) => { const m = /(\d+)/.exec(s(l)); return m ? Number(m[1]) : 0; };

/**
 * 화면 · 저장 순서 — 도수 번호순, 같은 번호면 도수 이름순, 그 안에서는 원래 순서(안정 정렬).
 * 배합 배열의 인덱스 순서를 돌려준다(데이터를 바로 정렬하지 않는다 — 열기만 해도 '변경 있음'이 되지 않게).
 */
export function mixOrder(mixes) {
  const ms = mixes || [];
  return ms.map((_, i) => i).sort((a, b) => layerNo(ms[a].layer) - layerNo(ms[b].layer)
    || s(ms[a].layer).localeCompare(s(ms[b].layer)) || a - b);
}

const HANGUL_SEQ = "가나다라마바사아자차카타파하";

/** 이름 하나를 '다음'으로 — 끝 숫자 +1(자릿수 유지), 끝 글자 A→B · 가→나, 그 밖에는 -2 */
function bump(name) {
  const m = /^(.*?)(\d+)$/.exec(name);
  if (m) {
    const n = String(Number(m[2]) + 1);
    return m[1] + (n.length < m[2].length ? n.padStart(m[2].length, "0") : n);
  }
  const lat = /^(.*?[^A-Za-z]|)([A-Ya-y])$/.exec(name);   // 끝이 글자 하나(앞은 글자가 아님): A · 2-C · 1도B
  if (lat) return lat[1] + String.fromCharCode(lat[2].charCodeAt(0) + 1);
  const ko = HANGUL_SEQ.indexOf(name.slice(-1));
  if (ko >= 0 && ko < HANGUL_SEQ.length - 1 && !/[가-힣]$/.test(name.slice(0, -1))) return name.slice(0, -1) + HANGUL_SEQ[ko + 1];
  return null;
}

/**
 * 다음 배치 이름. last: 이어 갈 배치 이름(보통 그 도수의 마지막 배치), names: 이미 쓰는 이름(같은 도수).
 * 이미 있는 이름은 건너뛴다(대소문자 무시). last 가 없으면 B1 부터.
 */
export function nextBatchName(names, last) {
  const taken = new Set((names || []).map((x) => s(x).toLowerCase()));
  const free = (x) => !taken.has(x.toLowerCase());
  let cur = s(last);
  if (!cur) { let n = 1; while (!free("B" + n)) n++; return "B" + n; }
  let next = bump(cur);
  if (next == null) {               // 끝에 숫자·글자 순번이 없다 → 이름-2, 이름-3 …
    let n = 2;
    while (!free(`${cur}-${n}`)) n++;
    return `${cur}-${n}`;
  }
  for (let guard = 0; guard < 500 && !free(next); guard++) {
    const b = bump(next);
    if (b == null) break;
    next = b;
  }
  if (!free(next)) { let n = 2; while (!free(`${cur}-${n}`)) n++; return `${cur}-${n}`; }
  return next;
}

/**
 * 배합 사본 — 결과·실측 LAB·기준 표시는 그 배치의 것이라 비운다(아직 찍어 보지 않은 새 배치).
 * 날짜는 오늘. DB 에서 가져온 줄의 흔적(_id · plateFrom)도 뗀다.
 */
export function freshMix(m, today) {
  const c = JSON.parse(JSON.stringify(m || {}));
  c.isReference = false; c.result = ""; c.date = today || "";
  delete c.labSce; delete c.labSci; delete c._id; delete c.plateFrom;
  return c;
}

/**
 * 다른 컬러로 복사하는 배합 — 배치 이름은 그대로 두되, 받는 컬러에 같은 도수·이름이 있으면 -2, -3 …
 * (같은 배합을 여러 컬러가 같이 쓰면 DB 에는 한 벌만 간다 — server.py 의 '공유 배합')
 * 실측 LAB 은 컬러(도장) 위에서 잰 값이라 옮기지 않는다.
 */
export function copyMixTo(m, existing, today) {
  const c = freshMix(m, today);
  const list = Array.isArray(existing) ? existing : [];
  const same = (x, b) => s(x.layer) === s(c.layer) && s(x.batch) === b;
  if (s(c.batch) && list.some((x) => same(x, s(c.batch)))) {
    const base = s(c.batch);
    let n = 2;
    while (list.some((x) => same(x, `${base}-${n}`))) n++;
    c.batch = `${base}-${n}`;
  }
  return c;
}

/**
 * '+ 다음 배치' — 그 도수의 마지막 배치를 이어서(잉크·첨가제는 그대로, 이름은 다음 번호).
 * 그 도수에 배합이 없으면 빈 줄. plate: 그 도수의 대표 동판.
 */
export function nextBatch(mixes, layer, plate, today) {
  const same = (mixes || []).filter((m) => s(m.layer) === s(layer));
  const last = same[same.length - 1];
  const names = same.map((m) => m.batch);
  if (!last) return blankMix(layer, plate, names, today);
  const c = freshMix(last, today);
  c.batch = nextBatchName(names, last.batch);
  c.change = ""; c.note = "";
  if (plate) c.plate = plate;
  return c;
}

/**
 * 도수 대표 동판 기억(표시용) — 그 도수 배합들이 한 동판만 쓰면 그 동판을 대표로 적어 둔다.
 * 배합 줄의 plate 는 절대 추측해서 채우지 않는다(DB 키가 바뀐다).
 */
export function syncLayerPlates(v) {
  const layers = Array.from(new Set((v.mixes || []).map((m) => m.layer).filter(Boolean)));
  v.layerPlates = v.layerPlates || {};
  layers.forEach((l) => {
    if (!v.layerPlates[l]) {
      const used = Array.from(new Set((v.mixes || []).filter((m) => m.layer === l && m.plate).map((m) => m.plate)));
      if (used.length === 1) v.layerPlates[l] = used[0];
    }
  });
}

/** 빈 배합 한 줄 — 이름만 다음 번호로 채운다 */
export function blankMix(layer, plate, names, today) {
  const list = names || [];
  return { layer, batch: nextBatchName(list, list[list.length - 1]), plate: plate || "", inks: {},
    mattingG: null, thinnerG: null, hardenerG: null, result: "", isReference: false, note: "", change: "", date: today || "" };
}

/**
 * 숫자 칸 읽기. 빈 칸 → {empty:true}, 숫자 → {value}, 틀림 → {bad:'이유'}.
 *   · 1,5 처럼 쉼표 소수도 받는다(쉼표 뒤 1~2자리). 1,000 처럼 세 자리씩 끊은 쉼표는 천 단위로 본다.
 *   · 끝의 g 는 떼고 읽는다(12g). allowPct 면 30% 처럼 % 로 적은 값은 {value, pct:true}
 *     (첨가제 칸은 g 와 잉크 대비 % 를 둘 다 받는다 — 잉크 칸은 g 만)
 */
export function parseAmount(text, allowPct) {
  let t = s(text).replace(/\s+/g, "");
  if (!t) return { empty: true };
  let pct = false;
  if (/%$/.test(t)) { if (!allowPct) return { bad: "잉크는 g 로 적어 주세요" }; pct = true; t = t.slice(0, -1); }
  else t = t.replace(/g$/i, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");        // 1,000 · 12,345.5
  else if (/^-?\d*,\d{1,2}$/.test(t)) t = t.replace(",", ".");                // 1,5 · ,5 · 12,25
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return { bad: "숫자로 적어 주세요" };
  const n = Number(t);
  if (!Number.isFinite(n)) return { bad: "숫자로 적어 주세요" };
  if (n < 0) return { bad: "0 이상으로 적어 주세요" };
  if (pct && n > 100) return { bad: "% 는 100 이하로 적어 주세요" };
  return pct ? { value: n, pct: true } : { value: n };
}

/**
 * 실측 LAB 한 칸 읽기 — L 은 0~100, a·b 는 −150~150. 음수와 쉼표 소수(−1,5)를 받는다.
 * 빈 칸 → {empty:true}, 숫자 → {value}, 틀림 → {bad:'이유'}
 */
export function parseLab(text, comp) {
  let t = s(text).replace(/\s+/g, "").replace(/[\u2212\u2013]/g, "-");
  if (!t) return { empty: true };
  if (/^[+-]?\d*,\d+$/.test(t)) t = t.replace(",", ".");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return { bad: "숫자로 적어 주세요" };
  const n = Number(t);
  if (comp === "L") { if (n < 0 || n > 100) return { bad: "L 은 0~100 사이로 적어 주세요" }; }
  else if (Math.abs(n) > 150) return { bad: `${comp} 는 −150~150 사이로 적어 주세요` };
  return { value: n };
}

/** 잉크 합(g) — 칸이 비면 0 */
export function inkSum(m) {
  const t = Object.values((m && m.inks) || {}).reduce((a, x) => a + (Number(x) || 0), 0);
  return Math.round(t * 1000) / 1000;
}

/**
 * 저장 전에 알려 줄 것 — 줄 번호(원래 순서)마다 문제 목록. 서버의 DB 전송 계획(server._plan_push)과 같은 기준이다.
 *   plate: 동판 없음(DB 로 보낼 때 '동판 없음'으로 건너뜀)
 *   batch: 배치 이름 없음(DB 로 보낼 때 '배치번호 필요'로 건너뜀)
 *   dup:   같은 도수·배치·동판이 이 컬러에 또 있음(한 줄만 DB 에 들어감)
 *   case:  배치 이름이 대소문자만 다름(B1 · b1) — DB 키는 대소문자를 가려서 둘 다 따로 들어간다(오타일 때가 많아 알려만 준다)
 * plateOf(m) 는 그 줄이 DB 에 들어갈 동판(없으면 m.plate)
 */
export function mixIssues(mixes, plateOf) {
  const pl = plateOf || ((m) => m.plate);
  const key = (m, fold) => [s(m.layer), fold ? s(m.batch).toLowerCase() : s(m.batch), s(pl(m))].join("\u0001");
  const exact = new Map(), loose = new Map();
  const bump = (map, k) => map.set(k, (map.get(k) || 0) + 1);
  (mixes || []).forEach((m) => { if (s(m.batch)) { bump(exact, key(m)); bump(loose, key(m, true)); } });
  return (mixes || []).map((m) => {
    const out = [];
    if (!s(pl(m))) out.push("plate");
    if (!s(m.batch)) out.push("batch");
    else if (exact.get(key(m)) > 1) out.push("dup");
    else if (loose.get(key(m, true)) > 1) out.push("case");
    return out;
  });
}

/* ---------------- 배합비 — 잉크 비율 · 첨가제 g ↔ % · 앞 배치와 바뀐 점 ---------------- */

const num = (x) => (x === "" || x == null || typeof x === "boolean" || !Number.isFinite(Number(x)) ? null : Number(x));
const plain = (x) => String(Math.round(x * 1000) / 1000);        // 0.1+0.2 같은 부동소수 흔적 없이

/** 칸 아래 작은 글씨용 g — 10g 미만은 소수 둘째 자리, 그 이상은 첫째 자리까지(끝의 0 은 뗀다). 숫자가 아니면 "" */
export function fmtG(x) {
  const n = num(x);
  if (n == null) return "";
  const d = Math.abs(n) < 10 ? 100 : 10;
  return String(Math.round(n * d) / d || 0);
}
/** 칸 아래 작은 글씨용 % — 소수 첫째 자리까지. 숫자가 아니면 "" */
export function fmtPct(x) {
  const n = num(x);
  return n == null ? "" : String(Math.round(n * 10) / 10 || 0);
}

/**
 * 첨가제(소광 · 신나 · 경화) 한 칸 — 적은 단위와 다른 단위로 바꾼 값.
 *   g 로 적었으면 {src:"g", g, pct: 잉크 합 대비 %}, % 로 적었으면 {src:"pct", pct, g: 잉크 합 × % ÷ 100}.
 *   잉크 합이 0 이면 바꾼 값은 null. 비어 있으면 null. (편집기 칸과 같은 순서 — g 가 있으면 g)
 * @param k "matting" | "thinner" | "hardener"
 */
export function addAmount(m, k) {
  if (!m) return null;
  const sum = inkSum(m);
  const g = num(m[k + "G"]), p = num(m[k + "Pct"]);
  if (g != null) return { src: "g", g, pct: sum > 0 ? (g / sum) * 100 : null };
  if (p != null) return { src: "pct", pct: p, g: sum > 0 ? (sum * p) / 100 : null };
  return null;
}

/**
 * 잉크 비율(잉크 합 대비 %) — 값이 있는 잉크가 둘 이상일 때만 돌려준다(하나뿐이면 늘 100% 라 보일 것이 없다).
 * @returns {이름: %} (반올림하지 않은 값)
 */
export function inkShares(m) {
  const vals = Object.entries((m && m.inks) || {}).map(([k, x]) => [k, num(x)]).filter(([, x]) => x != null && x >= 0);
  const sum = vals.reduce((a, [, x]) => a + x, 0);
  if (!(sum > 0) || vals.filter(([, x]) => x > 0).length < 2) return {};
  return Object.fromEntries(vals.map(([k, x]) => [k, (x / sum) * 100]));
}

/** 배치 총량(g) — 잉크 합 + g 로 바꿀 수 있는 첨가제. 잉크가 없으면 0 */
export function mixTotal(m) {
  const sum = inkSum(m);
  if (!(sum > 0)) return 0;
  const add = ["matting", "thinner", "hardener"].reduce((a, k) => {
    const x = addAmount(m, k);
    return a + (x && x.g != null ? x.g : 0);
  }, 0);
  return Math.round((sum + add) * 1000) / 1000;
}

/**
 * 같은 도수에서 화면상 바로 위 배치(앞 배치)의 인덱스 — 첫 배치는 -1. 화면 순서(mixOrder)를 따른다.
 */
export function prevInLayer(mixes) {
  const ms = mixes || [];
  const prev = ms.map(() => -1);
  const last = new Map();
  mixOrder(ms).forEach((i) => {
    const l = s(ms[i] && ms[i].layer);
    if (last.has(l)) prev[i] = last.get(l);
    last.set(l, i);
  });
  return prev;
}

const ADD_LABEL = { matting: "소광", thinner: "신나", hardener: "경화" };
const PRODUCT_LABEL = { thinner: "신나 제품", hardener: "경화제 제품" };

/**
 * 앞 배치와 바뀐 점 — 칸마다 {from, to} 와 변경 메모용 한 줄 요약.
 *   잉크: 없던 잉크는 0 에서, 뺀 잉크는 0 으로(BK 5→4 · WH 0→3 · RD 2→0)
 *   첨가제: 적은 단위 그대로(신나 30%→25% · 경화 10g→12g) — 단위만 바뀌어도 바뀐 것으로 본다
 *   신나 · 경화제 제품: 두 배치 모두 적혀 있고 다를 때만(신나 제품 T-1→T-2) — 앞 배치에 안 적었던 제품을
 *     이번에 적은 것은 기록이 늘어난 것이지 배합을 바꾼 것이 아니다
 * @param prev 앞 배치(없으면 바뀐 점 없음)
 * @param opt  {order(names): 잉크 표시 순서, name(n): 잉크 · 제품 표시 이름}
 * @returns {cells, text} — cells 의 키는 편집기 입력칸 이름(data-mf: "ink:BK" · "thinnerG" · "thinnerProduct")과 같다
 */
export function batchDiff(prev, m, opt) {
  const o = opt || {};
  const cells = {}, parts = [];
  if (!prev || !m) return { cells, text: "" };
  const a = prev.inks || {}, b = m.inks || {};
  const names0 = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
  (o.order ? o.order(names0) : names0).forEach((k) => {
    const x = num(a[k]) || 0, y = num(b[k]) || 0;
    if (x === y) return;
    cells["ink:" + k] = { from: plain(x), to: plain(y) };
    parts.push(`${o.name ? o.name(k) : k} ${plain(x)}→${plain(y)}`);
  });
  const t = (v) => (v == null ? "0" : v.src === "pct" ? `${plain(v.pct)}%` : `${plain(v.g)}g`);
  const nm = (v) => (o.name ? o.name(v) : v);
  ["matting", "thinner", "hardener"].forEach((k) => {
    const x = t(addAmount(prev, k)), y = t(addAmount(m, k));
    if (x !== y) {
      cells[k + "G"] = { from: x, to: y };
      parts.push(`${ADD_LABEL[k]} ${x}→${y}`);
    }
    if (!PRODUCT_LABEL[k]) return;
    const p = s(prev[k + "Product"]), q = s(m[k + "Product"]);
    if (!p || !q || p === q) return;
    // 표시 이름(약칭)이 같으면 헷갈리지 않게 정식명으로
    const [from, to] = nm(p) === nm(q) ? [p, q] : [nm(p), nm(q)];
    cells[k + "Product"] = { from, to };
    parts.push(`${PRODUCT_LABEL[k]} ${from}→${to}`);
  });
  return { cells, text: parts.join(" · ") };
}
