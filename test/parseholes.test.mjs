import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHoles } from "../js/lessons.mjs";

test("no holes: text passes through", () => {
  const r = parseHoles("x = 1\ny = 2\n");
  assert.equal(r.code, "x = 1\ny = 2\n");
  assert.deepEqual(r.holes, []);
});

test("one hole: cleaned text + exact offsets", () => {
  const r = parseHoles("x = ⟦0⟧\n");
  assert.equal(r.code, "x = 0\n");
  assert.deepEqual(r.holes, [{ index: 0, from: 4, to: 5, placeholder: "0" }]);
});

test("many holes on one line", () => {
  const r = parseHoles("color = (⟦255⟧, ⟦0⟧, ⟦0⟧)");
  assert.equal(r.code, "color = (255, 0, 0)");
  assert.deepEqual(r.holes.map((h) => [h.from, h.to]), [[9, 12], [14, 15], [17, 18]]);
  assert.equal(r.code.slice(9, 12), "255");
});

test("adjacent holes", () => {
  const r = parseHoles("⟦a⟧⟦b⟧");
  assert.equal(r.code, "ab");
  assert.deepEqual(r.holes.map((h) => [h.from, h.to]), [[0, 1], [1, 2]]);
});

test("holes on later lines get absolute offsets", () => {
  const r = parseHoles("x = 1\ny = ⟦2⟧\n");
  assert.deepEqual(r.holes, [{ index: 0, from: 10, to: 11, placeholder: "2" }]);
});

test("unmatched ⟦ is literal", () => {
  const r = parseHoles("weird ⟦ text");
  assert.equal(r.code, "weird ⟦ text");
  assert.deepEqual(r.holes, []);
});

test("multi-line placeholder is literal, not a hole", () => {
  const r = parseHoles("a ⟦x\ny⟧ b");
  assert.equal(r.code, "a ⟦x\ny⟧ b");
  assert.deepEqual(r.holes, []);
});

test("empty placeholder makes a zero-width hole", () => {
  const r = parseHoles("x = ⟦⟧");
  assert.equal(r.code, "x = ");
  assert.deepEqual(r.holes, [{ index: 0, from: 4, to: 4, placeholder: "" }]);
});
