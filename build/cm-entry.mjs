// build/cm-entry.mjs — entry for the one-time CodeMirror 6 vendor bundle.
// Rebuild instructions in the repo README. js/cm.mjs is the ONLY site module
// allowed to import the resulting vendor/codemirror.mjs.
export { EditorState, StateField, StateEffect, Compartment, EditorSelection,
         RangeSet, RangeSetBuilder, Transaction, Annotation } from "@codemirror/state";
export { EditorView, Decoration, WidgetType, ViewPlugin,
         keymap, lineNumbers, drawSelection, highlightActiveLine,
         hoverTooltip, tooltips } from "@codemirror/view";
export { syntaxHighlighting, defaultHighlightStyle, HighlightStyle,
         indentUnit, bracketMatching, syntaxTree } from "@codemirror/language";
export { python } from "@codemirror/lang-python";
export { tags } from "@lezer/highlight";
export { history, historyKeymap, defaultKeymap, indentWithTab } from "@codemirror/commands";
export { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
