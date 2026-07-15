// js/runtime.mjs — the Python runtime facade. One Pyodide interpreter, two
// mutually exclusive run modes:
//
//   pygame mode — engine.start(src): the vendored engine AST-transforms the
//     source (loops become cooperative async) and runs it as a cancellable
//     task rendering to the canvas.
//   trace mode — trace(src): stops any live game first, then runs the source
//     UNTRANSFORMED under sys.settrace (tracer.mjs) so editor line numbers
//     match exactly. Returns the timeline for playback.
//
// The host (this module) owns the Pyodide CDN pin; the engine only receives
// loadPyodide/canvas/sinks per its boot contract (vendor/engine.mjs header).

import { createEngine } from "../vendor/engine.mjs";
import { TRACE_PY, runTrace } from "./tracer.mjs";

const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";

export function createRuntime({ canvas, onStatus, onOutput }) {
  let pyodide = null;
  let state = "booting";
  let liveTask = null;

  const engine = createEngine({ getPyodide: () => pyodide });
  const set = (s, detail = null) => { state = s; onStatus?.(s, detail); };

  const ready = (async () => {
    await engine.boot({
      loadPyodide: async () =>
        (await import(PYODIDE_BASE + "pyodide.mjs")).loadPyodide({ indexURL: PYODIDE_BASE }),
      setPyodide: (inst) => { pyodide = inst; },
      canvas,
      // the engine's own "ready" is premature for us — TRACE_PY isn't in yet
      setStatus: (cls, token) => { if (cls === "boot") onStatus?.("booting", token); },
      logSink: { out: (s) => onOutput?.("out", s), err: (s) => onOutput?.("err", s) },
      hydrateAssets: async () => {},   // no uploaded assets in lessons (v1)
    });
    await pyodide.runPythonAsync(TRACE_PY);   // additive _tr_* names only
    set("ready");
  })();
  ready.catch((e) => { console.error("runtime boot failed", e); set("error", String(e)); });

  // One live program at a time: stop whatever runs and wait for it to settle.
  async function settleLive() {
    if (!liveTask) return;
    try { engine.stop(); } catch { /* not running */ }
    try { await liveTask; } catch { /* stopped/error — either way it settled */ }
    liveTask = null;
  }

  return {
    ready,
    get state() { return state; },

    // -> "ok" | "error" | "stopped" | "exit"
    async runGame(src) {
      await ready;
      await settleLive();
      set("running");
      const task = engine.start(String(src));
      liveTask = task;
      let kind;
      try { kind = await task; } catch { kind = "stopped"; }
      if (liveTask === task) liveTask = null;
      set("ready");
      return kind;
    },

    stop() { try { engine.stop(); } catch { /* not running */ } },
    pause() { return engine.pause(); },
    resume() { return engine.resume(); },
    isPaused() { return engine.isPaused(); },

    // -> Timeline (see tracer.mjs schema)
    async trace(src, opts) {
      await ready;
      await settleLive();
      set("tracing");
      try {
        return await runTrace(pyodide, src, opts);
      } finally {
        set("ready");
      }
    },
  };
}
