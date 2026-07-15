# PyMap

*Program Python by mapping it.* An interactive Python/pygame teaching website. Fully static — no build step at
serve time, no backend — hosted on GitHub Pages.

The pedagogy centers on a **two-table
memory model** of Python: a Names table (name → arrow to object) and an
Objects table (id, type, value), traced step-by-step as code runs. Lessons can
also run real pygame on a canvas, present fill-in-the-blank holes with
questions, and show hover popups over code.

## Run locally

```sh
python3 -m http.server 8000    # then open http://localhost:8000
```

(Needs http, not `file://`. First load pulls Pyodide from a CDN, ~15 MB, then
cached.)

## Layout

```
index.html          shell page: layout, DOM, CSS
js/
  shell.mjs         the only DOM-wiring module; composes everything below
  cm.mjs            sole importer of vendor/codemirror.mjs; the lesson editor
  runtime.mjs       Pyodide boot + engine facade + tracer install
  tracer.mjs        TRACE_PY (sys.settrace tracer) + timeline JSON
  player.mjs        generic step player (index → apply)
  memmodel.mjs      two-table memory model renderer (tables + SVG arrows)
  lessons.mjs       lesson content + validation + parseHoles
vendor/
  engine.mjs        cooperative pygame engine (vendored, see below)
  codemirror.mjs    CodeMirror 6 bundle (built once, see below)
build/              dev-only: esbuild setup for the CM6 bundle (never served)
test/               node --test suites for the pure modules
```

Two run modes share one Pyodide interpreter, mutually exclusive:

- **pygame mode** — source goes through the engine's AST transform (loops
  become cooperative async) and runs as a cancellable task on the canvas.
- **trace mode** — source runs *untransformed* under `sys.settrace`, capped at
  500 steps, recording a per-line timeline of the two tables; the shell plays
  it back with step controls.

## Vendored dependencies

- `vendor/engine.mjs` — copied **verbatim** from
  [pygame-playground](https://github.com/PartlyWhole/pygame-playground)
  `vendor/engine.mjs` @ `a8d3016` (2026-07-14). Never edit it here; to update,
  re-copy the whole file and record the new commit.
- `vendor/codemirror.mjs` — CodeMirror 6, bundled once via `build/`:

  ```sh
  cd build
  npm install
  npm ls @codemirror/state   # MUST show exactly one copy — abort if not
  npx esbuild cm-entry.mjs --bundle --format=esm --target=es2022 --minify \
      --outfile=../vendor/codemirror.mjs
  ```

  `js/cm.mjs` is the only module allowed to import this bundle (two copies of
  `@codemirror/state` on one page break CM6 silently).

## Test

```sh
node --test "test/*.test.mjs"
```

The tracer suite cross-checks TRACE_PY against the system `python3` (skipped
if none is installed); everything else is pure JS.
