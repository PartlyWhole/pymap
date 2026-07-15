// js/cm.mjs — the lesson editor. SOLE importer of vendor/codemirror.mjs.
//
// Everything the rest of the site needs from CodeMirror flows through the
// handle returned by createLessonEditor(). No other module may import the
// bundle: two copies of @codemirror/state on one page break CM6 silently
// (facets compare by object identity).
//
// Offsets everywhere: holes and tooltip spans are ABSOLUTE character offsets
// into the document (CM6 is offset-based). lessons.mjs authors tooltips as
// {line, from, to} for readability; the shell converts via tooltipsToOffsets.

import {
  EditorState, StateField, StateEffect, Compartment, Annotation,
  EditorView, Decoration, WidgetType,
  keymap, lineNumbers, drawSelection, highlightActiveLine, hoverTooltip,
  syntaxHighlighting, HighlightStyle, indentUnit, bracketMatching,
  python, tags,
  history, historyKeymap, defaultKeymap, indentWithTab,
  closeBrackets, closeBracketsKeymap,
} from "../vendor/codemirror.mjs";

// ---- theme ------------------------------------------------------------------

const darkTheme = EditorView.theme({
  "&": { backgroundColor: "var(--code-bg, #14161b)", color: "#d6dae0", fontSize: "14px", height: "100%" },
  ".cm-content": { fontFamily: "'SF Mono', Menlo, Consolas, monospace", caretColor: "#7fd0ff", padding: "10px 0" },
  ".cm-cursor": { borderLeftColor: "#7fd0ff" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#2b3a55" },
  ".cm-gutters": { backgroundColor: "var(--code-bg, #14161b)", color: "#4a5261", border: "none" },
  ".cm-activeLine": { backgroundColor: "#ffffff08" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#8a93a5" },
  // holes
  ".cm-hole": {
    backgroundColor: "#1d2a3a", border: "1px solid #3a5a8a", borderRadius: "4px",
    padding: "0 3px", margin: "0 1px",
  },
  ".cm-hole-ok": { borderColor: "#3f8a5a", backgroundColor: "#1d3a28" },
  ".cm-hole-badge": {
    display: "inline-block", cursor: "pointer", color: "#7fd0ff",
    fontSize: "11px", verticalAlign: "super", padding: "0 2px", userSelect: "none",
  },
  // trace current line
  ".cm-current-step": { backgroundColor: "#1f3a2a66", outline: "1px solid #2f7a4a55" },
  // authored spans
  ".cm-hl": { backgroundColor: "#3a2f1d", outline: "1px solid #8a6a2a", borderRadius: "3px" },
  ".cm-dim": { opacity: "0.35", filter: "blur(0.6px)", transition: "opacity .3s" },
  // hover tooltip
  ".cm-tooltip": {
    backgroundColor: "#1c2028", border: "1px solid #3a4254", borderRadius: "6px",
    color: "#d6dae0", padding: "8px 10px", maxWidth: "340px", fontSize: "13px",
    boxShadow: "0 4px 16px #0008",
  },
  ".cm-tipSpan": { borderBottom: "1px dotted #6a7690" },
}, { dark: true });

const pyHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: "#c792ea" },
  { tag: tags.string, color: "#c3e88d" },
  { tag: tags.number, color: "#f78c6c" },
  { tag: tags.comment, color: "#5b6472", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#82aaff" },
  { tag: tags.propertyName, color: "#89b8d4" },
  { tag: [tags.bool, tags.null], color: "#ff9cac" },
  { tag: tags.operator, color: "#89ddff" },
  { tag: tags.className, color: "#ffcb6b" },
]);

// ---- helpers ---------------------------------------------------------------

// Convert authored tooltip spans {line (1-based), from, to (cols), html}
// to absolute-offset spans {from, to, html} against a document string.
export function tooltipsToOffsets(doc, authored) {
  const lineStarts = [0];
  for (let i = 0; i < doc.length; i++) if (doc[i] === "\n") lineStarts.push(i + 1);
  return (authored || []).map((t) => {
    const base = lineStarts[t.line - 1];
    if (base === undefined) throw new Error(`tooltip line ${t.line} out of range`);
    return { from: base + t.from, to: base + t.to, html: t.html };
  });
}

class BadgeWidget extends WidgetType {
  constructor(holeIndex, onClick, answered) {
    super();
    this.holeIndex = holeIndex;
    this.onClick = onClick;
    this.answered = answered;
  }
  eq(other) { return other.holeIndex === this.holeIndex && other.answered === this.answered; }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-hole-badge";
    el.textContent = this.answered ? "✓" : "?";
    el.title = this.answered ? "answered" : "this slot has a question — click";
    el.onmousedown = (e) => { e.preventDefault(); this.onClick(this.holeIndex); };
    return el;
  }
  ignoreEvent() { return true; }
}

// ---- the editor ------------------------------------------------------------

export function createLessonEditor(opts) {
  const { parent } = opts;

  // Mutable per-lesson config, replaced by setDoc. The extensions below close
  // over `cfg`, so a full setState per lesson swap keeps everything coherent.
  let cfg = {
    holes: [],           // [{from, to}] absolute offsets
    locked: "none",
    tooltips: [],        // [{from, to, html}] absolute offsets
    badges: new Map(),   // holeIndex -> {answered: bool}
    onHoleFocus: opts.onHoleFocus || (() => {}),
    onDocChange: opts.onDocChange || (() => {}),
  };

  const progEdit = Annotation.define();       // programmatic-edit bypass for the lock filter
  const setHoles = StateEffect.define();      // replace hole ranges wholesale
  const setLine = StateEffect.define();       // number | null
  const setSpansFx = StateEffect.define();    // [{from, to, kind}]
  const refreshDeco = StateEffect.define();   // force hole-deco rebuild (badge state changed)

  const roCompartment = new Compartment();

  // Hole ranges: map through every change; edits at either edge grow the hole
  // (assoc -1 on from keeps it before text inserted at the start; +1 on to
  // keeps it after text inserted at the end).
  const holesField = StateField.define({
    create: () => cfg.holes.map((h) => ({ ...h })),
    update(holes, tr) {
      let v = holes;
      if (tr.docChanged)
        v = v.map((h) => ({ from: tr.changes.mapPos(h.from, -1), to: tr.changes.mapPos(h.to, 1) }));
      for (const e of tr.effects) if (e.is(setHoles)) v = e.value.map((h) => ({ ...h }));
      return v;
    },
  });

  function buildHoleDeco(holes) {
    const decos = [];
    holes.forEach((h, i) => {
      const badge = cfg.badges.get(i);
      const cls = badge?.answered ? "cm-hole cm-hole-ok" : "cm-hole";
      if (h.to > h.from) decos.push(Decoration.mark({ class: cls }).range(h.from, h.to));
      if (badge)
        decos.push(Decoration.widget({
          widget: new BadgeWidget(i, (idx) => { focusHole(idx); cfg.onHoleFocus(idx); }, !!badge.answered),
          side: 1,
        }).range(h.to));
    });
    return Decoration.set(decos, true);
  }

  const holeDecoField = StateField.define({
    create: (state) => buildHoleDeco(state.field(holesField)),
    update(deco, tr) {
      if (tr.docChanged || tr.effects.some((e) => e.is(setHoles) || e.is(refreshDeco)))
        return buildHoleDeco(tr.state.field(holesField));
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  // Lock: when "all-but-holes", every change of a user transaction must fall
  // inside some hole. Programmatic transactions carry the progEdit annotation.
  const lockFilter = EditorState.transactionFilter.of((tr) => {
    if (cfg.locked !== "all-but-holes" || !tr.docChanged) return tr;
    if (tr.annotation(progEdit)) return tr;
    const holes = tr.startState.field(holesField);
    let ok = true;
    tr.changes.iterChanges((fromA, toA) => {
      if (!holes.some((h) => fromA >= h.from && toA <= h.to)) ok = false;
    });
    return ok ? tr : [];
  });

  const lineDecoField = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      if (tr.docChanged) deco = deco.map(tr.changes);
      for (const e of tr.effects) if (e.is(setLine)) {
        if (e.value == null || e.value < 1 || e.value > tr.state.doc.lines) return Decoration.none;
        const line = tr.state.doc.line(e.value);
        return Decoration.set([Decoration.line({ class: "cm-current-step" }).range(line.from)]);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  const spanDecoField = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      if (tr.docChanged) deco = deco.map(tr.changes);
      for (const e of tr.effects) if (e.is(setSpansFx)) {
        const marks = e.value
          .filter((s) => s.to > s.from)
          .map((s) => Decoration.mark({ class: s.kind === "dim" ? "cm-dim" : "cm-hl" }).range(s.from, s.to));
        return Decoration.set(marks, true);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  // Faint underline on tooltip-bearing spans so learners know where to hover.
  const tipDecoField = StateField.define({
    create: () => Decoration.set(
      cfg.tooltips.filter((t) => t.to > t.from)
        .map((t) => Decoration.mark({ class: "cm-tipSpan" }).range(t.from, t.to)), true),
    update(deco, tr) { return tr.docChanged ? deco.map(tr.changes) : deco; },
    provide: (f) => EditorView.decorations.from(f),
  });

  const tipHover = hoverTooltip((view, pos) => {
    const span = cfg.tooltips.find((t) => pos >= t.from && pos <= t.to);
    if (!span) return null;
    return {
      pos: span.from, end: span.to,
      create: () => {
        const dom = document.createElement("div");
        dom.innerHTML = span.html;         // first-party authored content
        return { dom };
      },
    };
  });

  // Which hole contains the selection head? Reported on change.
  let lastHole = null;
  const holeWatcher = EditorView.updateListener.of((u) => {
    if (u.docChanged) cfg.onDocChange();
    if (!u.selectionSet && !u.docChanged) return;
    const head = u.state.selection.main.head;
    const holes = u.state.field(holesField);
    let hit = null;
    holes.forEach((h, i) => { if (head >= h.from && head <= h.to) hit = i; });
    if (hit !== lastHole) { lastHole = hit; cfg.onHoleFocus(hit); }
  });

  function buildState(doc) {
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(), history(), drawSelection(), highlightActiveLine(),
        bracketMatching(), closeBrackets(),
        python(), syntaxHighlighting(pyHighlight), indentUnit.of("    "),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        darkTheme,
        holesField, holeDecoField, lockFilter, lineDecoField, spanDecoField,
        tipDecoField, tipHover, holeWatcher,
        roCompartment.of([]),
      ],
    });
  }

  function applyLessonCfg({ holes = [], locked = "none", tooltips = [], badges = [] } = {}) {
    cfg.holes = holes.map((h) => ({ from: h.from, to: h.to }));
    cfg.locked = locked;
    cfg.tooltips = tooltips;
    cfg.badges = new Map(badges.map((i) => [i, { answered: false }]));
  }

  applyLessonCfg(opts);                 // must precede buildState: field create() reads cfg
  const view = new EditorView({ state: buildState(opts.doc || ""), parent });

  function focusHole(index) {
    const h = view.state.field(holesField)[index];
    if (!h) return;
    view.dispatch({ selection: { anchor: h.from, head: h.to }, scrollIntoView: true });
    view.focus();
  }

  return {
    view,

    getValue: () => view.state.doc.toString(),

    getHoleValues: () =>
      view.state.field(holesField).map((h) => view.state.doc.sliceString(h.from, h.to)),

    setDoc(doc, lessonCfg = {}) {
      lastHole = null;
      applyLessonCfg(lessonCfg);
      view.setState(buildState(doc));    // fresh state: history reset, fields rebuilt from cfg
    },

    setCurrentLine(lineNo) {
      const effects = [setLine.of(lineNo)];
      if (lineNo != null && lineNo >= 1 && lineNo <= view.state.doc.lines)
        effects.push(EditorView.scrollIntoView(view.state.doc.line(lineNo).from, { y: "center" }));
      view.dispatch({ effects });
    },

    setSpans: (spans) => view.dispatch({ effects: setSpansFx.of(spans) }),
    clearSpans: () => view.dispatch({ effects: setSpansFx.of([]) }),

    setReadOnly(ro) {
      view.dispatch({
        effects: roCompartment.reconfigure(ro ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
      });
    },

    markHoleAnswered(index) {
      const b = cfg.badges.get(index);
      if (b) { b.answered = true; view.dispatch({ effects: refreshDeco.of(null) }); }
    },

    focusHole,
  };
}
