import { test } from "node:test";
import assert from "node:assert/strict";
import { createStepPlayer } from "../js/player.mjs";

function make(length) {
  const calls = [];
  const p = createStepPlayer({ length, apply: (i) => calls.push(i) });
  return { p, calls };
}

test("starts at -1; first goTo applies", () => {
  const { p, calls } = make(5);
  assert.equal(p.index, -1);
  p.goTo(2);
  assert.equal(p.index, 2);
  assert.deepEqual(calls, [2]);
});

test("goTo clamps to range", () => {
  const { p, calls } = make(3);
  p.goTo(99);
  assert.equal(p.index, 2);
  p.goTo(-5);
  assert.equal(p.index, 0);
  assert.deepEqual(calls, [2, 0]);
});

test("goTo to the same index does NOT re-apply", () => {
  const { p, calls } = make(3);
  p.goTo(1);
  p.goTo(1);
  assert.deepEqual(calls, [1]);
});

test("next/prev respect bounds", () => {
  const { p, calls } = make(2);
  p.first();               // 0
  p.prev();                // stays 0, no apply
  p.next();                // 1
  p.next();                // stays 1, no apply
  assert.deepEqual(calls, [0, 1]);
});

test("first/last", () => {
  const { p } = make(10);
  p.last();
  assert.equal(p.index, 9);
  p.first();
  assert.equal(p.index, 0);
});

test("onChange fires after apply, unsubscribes cleanly", () => {
  const { p } = make(4);
  const seen = [];
  const un = p.onChange((i, n) => seen.push([i, n]));
  p.goTo(1);
  un();
  p.goTo(2);
  assert.deepEqual(seen, [[1, 4]]);
});

test("zero-length player is inert", () => {
  const { p, calls } = make(0);
  p.goTo(0); p.next(); p.last();
  assert.equal(p.index, -1);
  assert.deepEqual(calls, []);
});

test("bad construction throws", () => {
  assert.throws(() => createStepPlayer({ length: -1, apply: () => {} }));
  assert.throws(() => createStepPlayer({ length: 3, apply: null }));
});
