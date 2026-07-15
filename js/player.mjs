// js/player.mjs — generic step player. Zero imports, zero DOM, zero timers.
//
// One rule: apply(index) is the ONLY writer of visual state. Controls
// (buttons, arrow keys, the scrubber) call player methods and never touch
// decorations/tables directly. The later authored-animation phase reuses this
// contract unchanged: {length: steps.length, apply: i => applyOps(steps[i].ops)}.

export function createStepPlayer({ length, apply }) {
  if (!Number.isInteger(length) || length < 0) throw new Error("createStepPlayer: bad length");
  if (typeof apply !== "function") throw new Error("createStepPlayer: apply must be a function");

  let index = -1;                       // -1 until the first goTo
  const listeners = new Set();

  function goTo(i) {
    if (length === 0) return;
    const clamped = Math.max(0, Math.min(length - 1, i | 0));
    if (clamped === index) return;
    index = clamped;
    apply(index);
    for (const fn of listeners) fn(index, length);
  }

  return {
    goTo,
    next: () => goTo(index + 1),
    prev: () => goTo(index - 1),
    first: () => goTo(0),
    last: () => goTo(length - 1),
    get index() { return index; },
    get length() { return length; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
