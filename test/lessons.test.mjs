import { test } from "node:test";
import assert from "node:assert/strict";
import { LESSONS, validateLessons } from "../js/lessons.mjs";

const base = {
  id: "t", title: "T", prompt: "p", mode: "trace", starter: "x = ⟦1⟧\n",
};

test("shipped LESSONS validate (module import already ran them)", () => {
  assert.ok(LESSONS.length >= 5);
  validateLessons(LESSONS);   // idempotent
});

const reject = (patch, msgPart) => {
  assert.throws(() => validateLessons([{ ...base, ...patch }]), new RegExp(msgPart));
};

test("duplicate ids rejected", () => {
  assert.throws(() => validateLessons([{ ...base }, { ...base }]), /duplicate id/);
});

test("bad mode rejected", () => reject({ mode: "quiz" }, "mode must be"));

test("missing starter rejected", () => reject({ starter: undefined }, "missing starter"));

test("autotrace on pygame rejected", () =>
  reject({ mode: "pygame", autotrace: true }, "autotrace is only valid in trace mode"));

test("holeQuestion referencing missing hole rejected", () =>
  reject({ holeQuestions: [{ hole: 3, ask: "type", question: "?", accept: ["x"], acceptHint: "h" }] },
    "does not exist"));

test("holeQuestion with both choices and accept rejected", () =>
  reject({ holeQuestions: [{ hole: 0, ask: "type", question: "?", accept: ["x"], acceptHint: "h",
    choices: [{ text: "a", correct: true, why: "w" }, { text: "b", why: "w" }] }] },
    "exactly one of choices / accept"));

test("choices with zero correct rejected", () =>
  reject({ holeQuestions: [{ hole: 0, ask: "type", question: "?",
    choices: [{ text: "a", why: "w" }, { text: "b", why: "w" }] }] },
    "exactly one choice must be correct"));

test("choices with two correct rejected", () =>
  reject({ holeQuestions: [{ hole: 0, ask: "type", question: "?",
    choices: [{ text: "a", correct: true, why: "w" }, { text: "b", correct: true, why: "w" }] }] },
    "exactly one choice must be correct"));

test("choice missing why rejected", () =>
  reject({ holeQuestions: [{ hole: 0, ask: "type", question: "?",
    choices: [{ text: "a", correct: true }, { text: "b", why: "w" }] }] },
    "needs a why"));

test("free-entry without acceptHint rejected", () =>
  reject({ holeQuestions: [{ hole: 0, ask: "value", question: "?", accept: ["^1$"] }] },
    "acceptHint"));

test("malformed accept regex rejected", () => {
  assert.throws(() => validateLessons([{ ...base,
    holeQuestions: [{ hole: 0, ask: "value", question: "?", accept: ["("], acceptHint: "h" }] }]));
});

test("tooltip line out of range rejected", () =>
  reject({ tooltips: [{ line: 9, from: 0, to: 1, html: "x" }] }, "line out of range"));

test("tooltip bad column range rejected", () =>
  reject({ tooltips: [{ line: 1, from: 4, to: 99, html: "x" }] }, "bad column range"));

test("bad ask rejected", () =>
  reject({ holeQuestions: [{ hole: 0, ask: "vibe", question: "?", accept: ["x"], acceptHint: "h" }] },
    "ask must be"));
