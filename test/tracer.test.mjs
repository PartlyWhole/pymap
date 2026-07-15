// TRACE_PY is plain Python with no Pyodide dependencies, so the timeline
// contract can be tested against the system python3. Skips if python3 is
// missing (CI without Python still runs the pure-JS suites).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TRACE_PY } from "../js/tracer.mjs";

let python = null;
try { execFileSync("python3", ["--version"]); python = "python3"; } catch { /* skip all */ }

function trace(src, maxSteps = 500) {
  const dir = mkdtempSync(join(tmpdir(), "tr-"));
  const file = join(dir, "t.py");
  writeFileSync(file, TRACE_PY + `
import json, sys
print(_tr_run(sys.argv[1], ${maxSteps}))
`);
  return JSON.parse(execFileSync(python, [file, src], { encoding: "utf8" }));
}

test("assignment chain: steps, ids, reassignment", { skip: !python }, () => {
  const t = trace("x = 1\ny = 2\nx = y\n");
  assert.equal(t.version, 1);
  assert.equal(t.error, null);
  assert.equal(t.truncated, false);
  // 3 line steps + 1 end step
  assert.deepEqual(t.steps.map((s) => s.event), ["line", "line", "line", "end"]);
  assert.deepEqual(t.steps.map((s) => s.line), [1, 2, 3, null]);
  // before line 1: no names
  assert.deepEqual(t.steps[0].frames[0].names, []);
  // final: x and y share ONE object (the int 2)
  const names = Object.fromEntries(t.steps[3].frames[0].names);
  assert.equal(names.x, names.y);
  assert.deepEqual(t.steps[3].objects[names.x], { type: "int", v: "2" });
});

test("aliasing: two names, one list row; mutation visible", { skip: !python }, () => {
  const t = trace("a = [1, 2]\nb = a\nb.append(3)\n");
  const last = t.steps.at(-1);
  const names = Object.fromEntries(last.frames[0].names);
  assert.equal(names.a, names.b);
  const row = last.objects[names.a];
  assert.equal(row.type, "list");
  assert.deepEqual(row.elems.map((e) => e.repr), ["1", "2", "3"]);
  // before the append (step for line 3), the shared row had 2 elems
  const before = t.steps.find((s) => s.line === 3);
  assert.deepEqual(before.objects[Object.fromEntries(before.frames[0].names).a].elems.length, 2);
});

test("stdout is cumulative per step", { skip: !python }, () => {
  const t = trace('print("a")\nprint("b")\n');
  assert.equal(t.steps[0].stdout, "");          // before line 1
  assert.equal(t.steps[1].stdout, "a\n");       // before line 2
  assert.equal(t.steps.at(-1).stdout, "a\nb\n");
});

test("exception: error recorded with line; exception step appended", { skip: !python }, () => {
  const t = trace("x = 1\ny = x / 0\n");
  assert.equal(t.error.type, "ZeroDivisionError");
  assert.equal(t.error.line, 2);
  const last = t.steps.at(-1);
  assert.equal(last.event, "exception");
  assert.equal(last.line, 2);
  // state survives to the exception step
  assert.equal(Object.fromEntries(last.frames[0].names).x !== undefined, true);
});

test("syntax error: zero steps, error populated", { skip: !python }, () => {
  const t = trace("def broken(:\n");
  assert.equal(t.steps.length, 0);
  assert.equal(t.error.type, "SyntaxError");
  assert.equal(t.error.line, 1);
});

test("infinite loop truncates at the cap", { skip: !python }, () => {
  const t = trace("n = 0\nwhile True:\n    n = n + 1\n", 50);
  assert.equal(t.truncated, true);
  assert.equal(t.steps.length, 50);
});

test("nested mutable gets a ref + its own row; scalars inline", { skip: !python }, () => {
  const t = trace("inner = [1]\nouter = [inner, 2]\n");
  const last = t.steps.at(-1);
  const names = Object.fromEntries(last.frames[0].names);
  const outerRow = last.objects[names.outer];
  assert.ok(outerRow.elems[0].ref, "nested list is a ref");
  assert.equal(outerRow.elems[0].ref, names.inner, "ref points at inner's own id");
  assert.equal(outerRow.elems[1].repr, "2", "scalar renders inline");
});

test("dict rows use entries", { skip: !python }, () => {
  const t = trace("d = {'a': 1}\n");
  const last = t.steps.at(-1);
  const names = Object.fromEntries(last.frames[0].names);
  const row = last.objects[names.d];
  assert.equal(row.type, "dict");
  assert.deepEqual(row.entries, [["'a'", { repr: "1" }]]);
});

test("function def + call appear as module-level steps only", { skip: !python }, () => {
  const t = trace("def f():\n    return 40 + 2\n\nx = f()\n");
  // no step should have a line inside f's body executing repeatedly in a sub-frame;
  // the call itself is one step at line 4
  assert.equal(t.error, null);
  const last = t.steps.at(-1);
  const names = Object.fromEntries(last.frames[0].names);
  assert.deepEqual(last.objects[names.x], { type: "int", v: "42" });
  assert.ok(names.f, "the function object gets a row too");
});

test("reassigned-away objects become discarded, ids never reused", { skip: !python }, () => {
  const t = trace("x = 1\ny = 2\nx = y\nx = x + y\ny += x\nx *= y\n");
  const last = t.steps.at(-1);
  const names = Object.fromEntries(last.frames[0].names);
  // final live objects
  assert.deepEqual(last.objects[names.x], { type: "int", v: "24" });
  assert.deepEqual(last.objects[names.y], { type: "int", v: "6" });
  // the three abandoned ints show up as discarded, with their frozen values
  const disc = Object.values(last.discarded).map((o) => o.v).sort();
  assert.deepEqual(disc, ["1", "2", "4"]);
  // discarded ids are disjoint from live ids (never reused)
  const liveIds = new Set(Object.keys(last.objects));
  assert.ok(Object.keys(last.discarded).every((id) => !liveIds.has(id)));
});

test("discarded is empty when nothing is abandoned", { skip: !python }, () => {
  const t = trace("a = 1\nb = 2\n");
  assert.deepEqual(t.steps.at(-1).discarded, {});
});

test("a re-referenced object leaves the discarded set", { skip: !python }, () => {
  // int 1 is abandoned at line 2, then referenced again at line 3
  const t = trace("x = 1\nx = 2\ny = 1\n");
  const last = t.steps.at(-1);
  const names = Object.fromEntries(last.frames[0].names);
  assert.equal(last.objects[names.y].v, "1");     // int 1 is live again via y
  assert.equal(names.y in last.discarded, false); // and NOT in discarded
});

test("underscore names and baseline builtins are hidden", { skip: !python }, () => {
  const t = trace("_secret = 1\nvisible = 2\n");
  const names = t.steps.at(-1).frames[0].names.map(([n]) => n);
  assert.deepEqual(names, ["visible"]);
});
