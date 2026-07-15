// js/tracer.mjs — the memory-model tracer. Imports nothing.
//
// TRACE_PY installs _tr_run() into the (already-booted) interpreter: it runs a
// SIMPLE sequential program — untransformed, so editor line N === Python line N
// — under sys.settrace and records, per executed line, a full snapshot of the
// two-table memory model: Names (name → object id) and Objects (id, type,
// value). The whole timeline comes back as one JSON string.
//
// Semantics the UI must respect:
//   - each "line" step is the state BEFORE that line runs → caption it
//     "next line to run: N";
//   - serial ids (o1, o2, …) are stable across the whole trace: a keep-alive
//     list holds a strong reference to every object we've named, so CPython
//     can never recycle an id() mid-trace;
//   - aliasing falls out for free: two names → same id → one object row;
//   - small-int/str interning means `a = 1; b = 1` shows ONE shared row.
//     Accepted and taught ("Python reuses small numbers — harmless, because
//     numbers can't be edited");
//   - the step cap doubles as the freeze guard: `while True: pass` fires a
//     line event per iteration and trips the cap in milliseconds.
//
// Timeline schema (version 1):
// {
//   version: 1, truncated: bool,
//   error: null | { type, msg, line },
//   steps: [{
//     i, line,                    // line is null on the final "end" step
//     event: "line" | "exception" | "end",
//     stdout,                     // cumulative — scrubbing backwards just works
//     frames: [{ name: "module", names: [[name, objId], …] }],   // insertion order
//     objects: {                 // reachable from a live name (or container) NOW
//       o1: { type: "int", v: "3" },                              // scalar
//       o2: { type: "list", elems: [{repr:"1"}|{ref:"o3"}, …], trunc: bool },
//       o4: { type: "dict", entries: [[keyRepr, {repr}|{ref}], …], trunc: bool },
//     },
//     discarded: { o0: { type: "int", v: "1" }, … },   // once shown, now unreachable
//   }],
// }
//
// discarded objects were created and then abandoned by reassignment. They keep
// their serial ids (never reused) and their last frozen value; the UI shows
// them greyed-out and collapsible so the "reassignment makes a NEW object and
// orphans the old one" idea is visible rather than a mysterious gap in ids.

export const TRACE_PY = `
import sys as _tr_sys, io as _tr_io, json as _tr_json, contextlib as _tr_ctx

class _TrLimit(Exception):
    pass

def _tr_run(src, max_steps=500, max_repr=80, max_elems=12):
    try:
        code = compile(src, "<lesson>", "exec")
    except SyntaxError as e:
        return _tr_json.dumps({"version": 1, "truncated": False,
                               "error": {"type": "SyntaxError", "msg": e.msg or str(e), "line": e.lineno},
                               "steps": []})

    glb = {"__name__": "__main__", "__builtins__": __builtins__}
    baseline = set(glb)
    steps, serial, keepalive = [], {}, []
    seen_rows = {}          # serial -> last reachable snapshot row (accumulates)
    counter = [0]
    truncated = [False]
    error = [None]
    buf = _tr_io.StringIO()

    def _short(v):
        r = repr(v)
        return r if len(r) <= max_repr else r[:max_repr] + "\\u2026"

    def _oid(obj):
        key = id(obj)
        s = serial.get(key)
        if s is None:
            counter[0] += 1
            s = "o%d" % counter[0]
            serial[key] = s
            keepalive.append(obj)        # strong ref: id() can never be recycled mid-trace
        return s

    def _snap_elem(obj, objects, depth):
        # collection member: nested containers get a ref + their own row (up to
        # depth 2); everything else renders inline as a repr
        if isinstance(obj, (list, tuple, dict, set)) and depth < 2:
            return {"ref": _snap_obj(obj, objects, depth)}
        return {"repr": _short(obj)}

    def _snap_obj(obj, objects, depth=0):
        s = _oid(obj)
        if s in objects:
            return s
        t = type(obj).__name__
        if isinstance(obj, (list, tuple, set)):
            row = {"type": t, "elems": [], "trunc": False}
            objects[s] = row               # row registered BEFORE recursing: cycles terminate
            items = list(obj)
            row["elems"] = [_snap_elem(e, objects, depth + 1) for e in items[:max_elems]]
            row["trunc"] = len(items) > max_elems
        elif isinstance(obj, dict):
            row = {"type": t, "entries": [], "trunc": False}
            objects[s] = row
            items = list(obj.items())
            row["entries"] = [[_short(k), _snap_elem(v, objects, depth + 1)] for k, v in items[:max_elems]]
            row["trunc"] = len(items) > max_elems
        else:
            objects[s] = {"type": t, "v": _short(obj)}
        return s

    def _snapshot(line, event):
        objects = {}
        names = []
        for k, v in glb.items():
            if k in baseline or k.startswith("_"):
                continue
            names.append([k, _snap_obj(v, objects)])
        # Anything we've ever shown but that no live name (or container) reaches
        # now is DISCARDED: created, then abandoned by reassignment. Its last
        # reachable value is frozen (immutables can't change; an unreferenced
        # mutable can't be mutated), so the stored row stays correct.
        for s, row in objects.items():
            seen_rows[s] = row
        discarded = {s: row for s, row in seen_rows.items() if s not in objects}
        steps.append({"i": len(steps), "line": line, "event": event,
                      "stdout": buf.getvalue(),
                      "frames": [{"name": "module", "names": names}],
                      "objects": objects, "discarded": discarded})

    def _tracer(frame, event, arg):
        if frame.f_code.co_filename != "<lesson>":
            return None                    # never descend into stdlib/Pyodide frames
        if frame.f_code.co_name != "<module>":
            return None                    # v1: module frame only; a call is one step
        if event == "line":
            if len(steps) >= max_steps:
                truncated[0] = True
                raise _TrLimit()
            _snapshot(frame.f_lineno, "line")
        return _tracer

    _tr_sys.settrace(_tracer)
    try:
        with _tr_ctx.redirect_stdout(buf):
            exec(code, glb)
    except _TrLimit:
        pass
    except BaseException as e:
        line = None
        tb = e.__traceback__
        while tb is not None:
            if tb.tb_frame.f_code.co_filename == "<lesson>":
                line = tb.tb_lineno
            tb = tb.tb_next
        error[0] = {"type": type(e).__name__, "msg": str(e), "line": line}
    finally:
        _tr_sys.settrace(None)

    if error[0] is not None:
        _snapshot(error[0]["line"], "exception")
    elif not truncated[0]:
        _snapshot(None, "end")             # terminal state after the last line ran

    return _tr_json.dumps({"version": 1, "truncated": truncated[0],
                           "error": error[0], "steps": steps})
`;

// Run a trace. `src` travels via a global (never string-interpolated into
// Python). The synchronous exec briefly blocks the main thread; the step cap
// bounds the block.
export async function runTrace(pyodide, src, { maxSteps = 500, maxRepr = 80, maxElems = 12 } = {}) {
  pyodide.globals.set("_tr_src", String(src));
  try {
    const out = pyodide.runPython(`_tr_run(_tr_src, ${Number(maxSteps)}, ${Number(maxRepr)}, ${Number(maxElems)})`);
    return JSON.parse(out);
  } finally {
    try { pyodide.runPython("del _tr_src"); } catch { /* already gone */ }
  }
}
