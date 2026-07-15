// js/shell.mjs — composition root. The ONLY module that touches DOM ids.
//
// Wires: lessons (content) → cm (editor) → runtime (python) → player/memmodel
// (trace playback). Everything else is dumb parts; this file is the glue.

import { LESSONS, parseHoles } from "./lessons.mjs";
import { createLessonEditor, tooltipsToOffsets } from "./cm.mjs";
import { createRuntime } from "./runtime.mjs";
import { createStepPlayer } from "./player.mjs";
import { createMemoryModel } from "./memmodel.mjs";

const $ = (id) => document.getElementById(id);

const el = {
  status: $("status"), nav: $("nav"), prompt: $("prompt"),
  questionPanel: $("questionPanel"), stepControls: $("stepControls"),
  btnFirst: $("btnFirst"), btnPrev: $("btnPrev"), btnNext: $("btnNext"),
  btnLast: $("btnLast"), scrubber: $("scrubber"),
  stepLabel: $("stepLabel"), stepCaption: $("stepCaption"),
  btnRun: $("btnRun"), btnTrace: $("btnTrace"), btnStop: $("btnStop"),
  editorHost: $("editorHost"),
  stage: $("stage"), mm: $("mm"), console: $("console"), canvas: $("canvas"),
  mmNames: $("mmNames"), mmObjects: $("mmObjects"), mmArrows: $("mmArrows"),
  mmDiscarded: $("mmDiscarded"), mmDiscardedTable: $("mmDiscardedTable"),
  mmDiscardedToggle: $("mmDiscardedToggle"),
  banner: $("banner"),
};

function setStatus(state, detail) {
  el.status.className = state;
  el.status.textContent = detail ? `${state} · ${detail}` : state;
}

function banner(kind, text) {
  el.banner.className = kind ? `visible ${kind}` : "";
  el.banner.textContent = text || "";
}

function consoleWrite(stream, text) {
  const span = document.createElement("span");
  if (stream === "err") span.className = "err";
  span.textContent = text + "\n";
  el.console.appendChild(span);
  el.console.scrollTop = el.console.scrollHeight;
}

// ---- parts ---------------------------------------------------------------------

let currentLesson = null;
let player = null;

const editor = createLessonEditor({
  parent: el.editorHost,
  doc: "",
  onHoleFocus: (i) => showQuestion(i),
  // Any edit invalidates a finished playback: the timeline no longer matches
  // the text, so drop it rather than mis-highlight. The student re-traces.
  onDocChange: () => { if (player) invalidatePlayback(); },
});

function invalidatePlayback() {
  player = null;
  el.stepControls.classList.remove("visible");
  el.stepCaption.textContent = "";
  editor.setCurrentLine(null);
}

const memmodel = createMemoryModel({
  root: el.mm, namesTable: el.mmNames, objectsTable: el.mmObjects, svg: el.mmArrows,
  discardedTable: el.mmDiscardedTable, discardedGroup: el.mmDiscarded,
  discardedToggle: el.mmDiscardedToggle,
});

const runtime = createRuntime({
  canvas: el.canvas,
  onStatus: (state, detail) => {
    setStatus(state, detail);
    const ready = state === "ready";
    el.btnRun.disabled = !ready;
    el.btnTrace.disabled = !ready;
    el.btnStop.disabled = state !== "running";
    if (ready && pendingAutotrace) { pendingAutotrace = false; doTrace(); }
  },
  onOutput: consoleWrite,
});

let pendingAutotrace = false;

// ---- trace playback --------------------------------------------------------------

function stepCaption(step, timeline) {
  if (step.event === "line") return `next line to run: ${step.line}`;
  if (step.event === "exception") return `✗ ${timeline.error.type}: ${timeline.error.msg}`;
  return "finished — final state";
}

async function doTrace() {
  if (!currentLesson || currentLesson.mode !== "trace") return;
  banner(null);
  el.console.textContent = "";
  const timeline = await runtime.trace(editor.getValue());

  if (timeline.error && timeline.steps.length === 0) {   // SyntaxError: nothing ran
    banner("bad", `SyntaxError: ${timeline.error.msg} (line ${timeline.error.line})`);
    editor.setCurrentLine(timeline.error.line);
    el.stepControls.classList.remove("visible");
    return;
  }
  if (timeline.truncated)
    banner("warn", `Stopped after ${timeline.steps.length} steps — this program runs a long time. (Infinite loop?)`);
  else if (timeline.error)
    banner("bad", `${timeline.error.type}: ${timeline.error.msg} (line ${timeline.error.line})`);

  memmodel.clear();

  player = createStepPlayer({
    length: timeline.steps.length,
    apply: (i) => {
      const step = timeline.steps[i];
      editor.setCurrentLine(step.line);
      memmodel.render(step);
      el.console.textContent = "";
      if (step.stdout) consoleWrite("out", step.stdout.replace(/\n$/, ""));
      el.stepCaption.textContent = stepCaption(step, timeline);
    },
  });
  player.onChange((i, n) => {
    el.stepLabel.textContent = `step ${i + 1} / ${n}`;
    el.scrubber.value = i;
    el.btnPrev.disabled = el.btnFirst.disabled = i === 0;
    el.btnNext.disabled = el.btnLast.disabled = i === n - 1;
  });
  el.scrubber.max = timeline.steps.length - 1;
  el.stepControls.classList.add("visible");
  player.first();
}

el.btnFirst.onclick = () => player?.first();
el.btnPrev.onclick = () => player?.prev();
el.btnNext.onclick = () => player?.next();
el.btnLast.onclick = () => player?.last();
el.scrubber.oninput = (e) => player?.goTo(Number(e.target.value));
document.addEventListener("keydown", (e) => {
  if (!player || !el.stepControls.classList.contains("visible")) return;
  if (e.target.closest?.(".cm-editor") || e.target.tagName === "INPUT" && e.target.type !== "range") return;
  if (e.key === "ArrowRight") { e.preventDefault(); player.next(); }
  if (e.key === "ArrowLeft") { e.preventDefault(); player.prev(); }
});

// ---- pygame flow ------------------------------------------------------------------

async function doRun() {
  if (!currentLesson || currentLesson.mode !== "pygame") return;
  banner(null);
  el.console.textContent = "";
  el.canvas.focus();
  const kind = await runtime.runGame(editor.getValue());
  if (kind === "error") banner("bad", "The program crashed — see the console below the canvas.");
}

el.btnRun.onclick = doRun;
el.btnTrace.onclick = doTrace;
el.btnStop.onclick = () => runtime.stop();
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    e.preventDefault();
    if (currentLesson?.mode === "pygame") doRun(); else doTrace();
  }
});

// ---- lesson switching --------------------------------------------------------------

function openLesson(lesson) {
  currentLesson = lesson;
  player = null;
  banner(null);
  el.console.textContent = "";
  runtime.stop();

  for (const b of el.nav.querySelectorAll("button"))
    b.classList.toggle("active", b.dataset.id === lesson.id);
  el.prompt.textContent = lesson.prompt;

  const { code, holes } = parseHoles(lesson.starter);
  const badges = (lesson.holeQuestions || []).map((q) => q.hole);
  editor.setDoc(code, {
    holes,
    locked: lesson.locked || "none",
    tooltips: tooltipsToOffsets(code, lesson.tooltips),
    badges,
  });
  editor.setReadOnly(false);

  el.stage.classList.toggle("visible", lesson.mode === "pygame");
  el.mm.classList.toggle("visible", lesson.mode === "trace");
  memmodel.clear();
  el.stepControls.classList.remove("visible");
  el.questionPanel.classList.remove("visible");
  el.stepCaption.textContent = "";
  el.btnRun.style.display = lesson.mode === "pygame" ? "" : "none";
  el.btnTrace.style.display = lesson.mode === "trace" ? "" : "none";

  if (lesson.autotrace) {
    if (runtime.state === "ready") doTrace();
    else pendingAutotrace = true;
  }
}

function renderNav() {
  el.nav.textContent = "";
  for (const lesson of LESSONS) {
    const b = document.createElement("button");
    b.dataset.id = lesson.id;
    b.textContent = lesson.title;
    b.onclick = () => openLesson(lesson);
    el.nav.appendChild(b);
  }
}

// ---- hole questions (graded in JS; no Python) ---------------------------------------

const answered = new Map();   // lessonId -> Set(holeIndex)

function questionFor(holeIndex) {
  return (currentLesson.holeQuestions || []).find((q) => q.hole === holeIndex) || null;
}

function showQuestion(holeIndex) {
  const q = holeIndex == null ? null : questionFor(holeIndex);
  if (!q) { el.questionPanel.classList.remove("visible"); return; }

  const done = answered.get(currentLesson.id)?.has(q.hole);
  el.questionPanel.classList.add("visible");
  el.questionPanel.textContent = "";

  const h3 = document.createElement("h3");
  h3.textContent = { type: "What type?", value: "What value?", meaning: "What does it mean?" }[q.ask];
  const qt = document.createElement("div");
  qt.className = "qtext";
  qt.textContent = q.question;
  const fb = document.createElement("div");
  fb.className = "qfeedback";
  if (done) { fb.classList.add("good"); fb.textContent = "✓ answered"; }
  el.questionPanel.append(h3, qt);

  const markDone = () => {
    if (!answered.has(currentLesson.id)) answered.set(currentLesson.id, new Set());
    answered.get(currentLesson.id).add(q.hole);
    editor.markHoleAnswered(q.hole);
    const qs = currentLesson.holeQuestions || [];
    if (qs.every((qq) => answered.get(currentLesson.id).has(qq.hole)))
      banner("good", "All questions answered — nicely done.");
  };

  if (q.choices) {
    for (const c of q.choices) {
      const cb = document.createElement("button");
      cb.className = "choice";
      cb.textContent = c.text;
      cb.onclick = () => {
        fb.textContent = c.why;
        fb.className = "qfeedback " + (c.correct ? "good" : "bad");
        cb.classList.add(c.correct ? "correct" : "wrong");
        if (c.correct) markDone();
      };
      el.questionPanel.appendChild(cb);
    }
  } else {
    const wrap = document.createElement("div");
    wrap.className = "qfree";
    const input = document.createElement("input");
    input.placeholder = "your answer…";
    const submit = document.createElement("button");
    submit.className = "act";
    submit.textContent = "Check";
    const grade = () => {
      const holeText = editor.getHoleValues()[q.hole]?.trim() ?? "";
      const given = input.value.trim() || holeText;   // typed answer, else the hole's content
      const ok = q.accept.some((rx) => new RegExp(rx).test(given));
      fb.textContent = ok ? "✓ that's it." : `Not quite — hint: ${q.acceptHint}.`;
      fb.className = "qfeedback " + (ok ? "good" : "bad");
      if (ok) markDone();
    };
    submit.onclick = grade;
    input.onkeydown = (e) => { if (e.key === "Enter") grade(); };
    wrap.append(input, submit);
    el.questionPanel.appendChild(wrap);
  }
  el.questionPanel.appendChild(fb);
}

// ---- boot -----------------------------------------------------------------------

renderNav();
openLesson(LESSONS[0]);
setStatus("booting", "loading Python…");
