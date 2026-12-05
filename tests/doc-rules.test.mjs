/* 저장 전 정리 테스트 — node --test tests/doc-rules.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { layerNoMissing, prepareDoc, tidyLabels } from "../web/js/doc-rules.js";

const doc = () => ({
  project: "SV1", pattern: { code: "G-1" },
  work: { place: "A동", worker: "홍길동" },
  label: { type: " Padprint Layer 1 " },
  variations: [
    { id: "v01", work: { place: "A동", worker: "" }, label: { item: "", type: "" },
      mixes: [{ layer: "2도", batch: "B1", plate: "26_002" }, { layer: "1도", batch: "B1", plate: "26_001" }, { layer: "1도", batch: "B2", plate: "26_001" }] },
    { id: "v02", work: { place: "B동" }, label: { remark: "급함" } },
  ],
});

test("prepareDoc — 공통값과 같은 컬러별 작업값은 지운다", () => {
  const d = prepareDoc(doc());
  assert.ok(!("work" in d.variations[0]), "공통값과 같거나 빈 값뿐이면 키째 지운다");
  assert.deepEqual(d.variations[1].work, { place: "B동" });
});

test("prepareDoc — 배합은 1도 → 2도, 같은 도수 안에서는 넣은 순서", () => {
  const d = prepareDoc(doc());
  assert.deepEqual(d.variations[0].mixes.map((m) => `${m.layer} ${m.batch}`), ["1도 B1", "1도 B2", "2도 B1"]);
});

test("prepareDoc — 도수 대표 동판을 기억한다(배합 줄은 그대로)", () => {
  const d = prepareDoc(doc());
  assert.deepEqual(d.variations[0].layerPlates, { "1도": "26_001", "2도": "26_002" });
});

test("tidyLabels — 빈 덮어쓰기는 키째, 구분은 앞뒤 공백", () => {
  const d = doc();
  tidyLabels(d);
  assert.equal(d.label.type, "Padprint Layer 1");
  assert.ok(!("label" in d.variations[0]), "빈 칸뿐인 컬러 라벨은 지운다");
  assert.deepEqual(d.variations[1].label, { remark: "급함" });
});

test("layerNoMissing — 실제로 찍히는 구분(컬러 라벨 우선)에 도수 숫자가 없으면", () => {
  assert.equal(layerNoMissing({ label: { type: "Padprint Layer 1" }, variations: [{}] }), false);
  assert.equal(layerNoMissing({ label: { type: "Padprint Layer" }, variations: [{}] }), true);
  assert.equal(layerNoMissing({ label: { type: "Padprint Layer" }, variations: [{ label: { type: "Padprint Layer 2" } }] }), false, "컬러 라벨이 우선");
  assert.equal(layerNoMissing({ label: { type: "Padprint Layer 1" }, variations: [{ label: { type: " padprint layer " } }] }), true);
  assert.equal(layerNoMissing({ label: { type: "Padprint Layer" }, variations: [{ label: { type: "" } }] }), true, "빈 덮어쓰기는 공통값을 쓴다");
});

test("쉼표 목록 — 공백 · 빈 칸 · 겹치는 값 빼기(처음 나온 순서), 저장 전 정리도 같은 규칙", async () => {
  const { splitList } = await import("../web/js/doc-rules.js");
  assert.deepEqual(splitList(" 태그01, 새태그,, 태그01 ,새태그 "), ["태그01", "새태그"]);
  assert.deepEqual(splitList(""), []);
  assert.deepEqual(splitList(["a", " a", "", null, "b"]), ["a", "b"]);
  const d = { pattern: { tags: ["우드", "우드 ", "엠보"], vehicles: ["KQ2", "KQ2"] }, work: { plate: ["26_001", "26_001", ""] },
    variations: [{ id: "v01", vehicles: ["NQ5", " NQ5"] }] };
  prepareDoc(d);
  assert.deepEqual([d.pattern.tags, d.pattern.vehicles, d.work.plate, d.variations[0].vehicles],
    [["우드", "엠보"], ["KQ2"], ["26_001"], ["NQ5"]]);
});
