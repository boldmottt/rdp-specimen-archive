/* 아이콘 · 빈 화면 그림(icons.js) 테스트 — 브라우저 없이 돈다.
 *   실행: node --test tests/icons.test.mjs
 *
 * 지키는 것
 *   - 기본 상태 7종 · 활동 종류마다 아이콘이 있다(새 종류를 더하면 여기서 알려 준다)
 *   - 직접 만든 상태 · '상태 없음'은 배지 없이 글자만
 *   - 모든 그림은 장식(aria-hidden) · 크기는 CSS 가 정한다(width/height 속성 없음) · 색은 currentColor
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ACT_ICON, ART, ICON, STATUS_ICON, STATUS_KEY, noPhotoHTML, statusChipHTML } from "../web/js/icons.js";
import { STATUS_ORDER } from "../web/js/table-rules.js";
import { ACT_LABEL } from "../web/js/people-rules.js";

const all = () => [...Object.values(ICON), ...Object.values(STATUS_ICON), ...Object.values(ACT_ICON), ...Object.values(ART)];

test("기본 상태 7종마다 아이콘 · 배지 색이 있다", () => {
  for (const s of STATUS_ORDER) {
    assert.ok(STATUS_ICON[s], `상태 '${s}' 아이콘`);
    assert.ok(STATUS_KEY[s], `상태 '${s}' 배지 색`);
  }
  assert.deepEqual(Object.keys(STATUS_ICON).sort(), [...STATUS_ORDER].sort());
});

test("활동 종류마다 아이콘이 있다", () => {
  for (const k of Object.keys(ACT_LABEL)) assert.ok(ACT_ICON[k], `활동 '${k}' 아이콘`);
});

test("상태 배지 — 기본 상태만, 나머지는 글자 그대로", () => {
  const chip = statusChipHTML("승인", "승인");
  assert.match(chip, /^<span class="st-chip st-approve"><svg class="ico"[^>]*>.*<\/svg>승인<\/span>$/);
  assert.equal(statusChipHTML("테스트", "테스트"), "테스트");
  assert.equal(statusChipHTML("", "상태 없음"), "상태 없음");
  // 글자는 부르는 쪽이 이스케이프해서 넘긴 그대로 쓴다
  assert.ok(statusChipHTML("보류", "&lt;b&gt;").endsWith("&lt;b&gt;</span>"));
});

test("그림은 장식 · 크기는 CSS · 색은 currentColor", () => {
  for (const s of all()) {
    assert.match(s, /^<svg class="(ico|art|art art-photo)" viewBox="[\d ]+"/);
    assert.ok(s.includes('aria-hidden="true"') && s.includes('focusable="false"'));
    assert.ok(s.includes('stroke="currentColor"'));
    assert.ok(!/<svg[^>]*\s(width|height)=/.test(s), "svg 에 width/height 속성 없음");
    assert.ok(s.endsWith("</svg>"));
  }
});

test("사진 없음 조각 — 읽어 주는 이름 + 170:70 그림", () => {
  const np = noPhotoHTML("empty");
  assert.match(np, /^<div class="no-photo empty" role="img" aria-label="사진 없음"><svg class="art art-photo"/);
  assert.match(noPhotoHTML(), /^<div class="no-photo" role="img"/);
});
