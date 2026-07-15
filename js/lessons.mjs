// js/lessons.mjs — lesson content + validation + hole parsing. Imports nothing.
//
// A lesson:
//   {
//     id, title, prompt,                     // required
//     mode: "trace" | "pygame",              // required
//     starter: "x = ⟦0⟧\n…",                 // required; ⟦placeholder⟧ holes, single-line only
//     locked: "none" | "all-but-holes",      // default "none"
//     autotrace: true,                       // trace mode only: trace on lesson open
//     holeQuestions: [{ hole, ask: "type"|"value"|"meaning", question,
//                       choices: [{text, correct?, why}]      // exactly one correct
//                       | accept: ["regex", …], acceptHint }],
//     tooltips: [{ line (1-based), from, to (cols), html }],
//     animation: { steps: [...] },           // reserved for the sequence player (validated shape only)
//   }
//
// validateLessons throws with a precise message on the first malformed lesson:
// this file HATES silent no-ops. Content bugs should die at page load, not in
// front of a student.

// "x = ⟦0⟧" -> { code: "x = 0", holes: [{index, from, to, placeholder}] }
// from/to are absolute offsets into the cleaned code. A ⟦ with no matching ⟧
// on the same parse (or a multi-line placeholder) is treated as literal text.
export function parseHoles(starter) {
  const holes = [];
  let code = "";
  let i = 0;
  while (i < starter.length) {
    if (starter[i] === "⟦") {
      const end = starter.indexOf("⟧", i + 1);
      const ph = end === -1 ? null : starter.slice(i + 1, end);
      if (ph !== null && !ph.includes("\n")) {
        holes.push({ index: holes.length, from: code.length, to: code.length + ph.length, placeholder: ph });
        code += ph;
        i = end + 1;
        continue;
      }
    }
    code += starter[i];
    i++;
  }
  return { code, holes };
}

export function validateLessons(lessons) {
  if (!Array.isArray(lessons) || lessons.length === 0)
    throw new Error("lessons: expected a non-empty array");
  const ids = new Set();
  for (const l of lessons) {
    const where = `lesson '${l?.id ?? "?"}'`;
    if (!l.id || typeof l.id !== "string") throw new Error("lessons: every lesson needs a string id");
    if (ids.has(l.id)) throw new Error(`${where}: duplicate id`);
    ids.add(l.id);
    if (!l.title) throw new Error(`${where}: missing title`);
    if (typeof l.prompt !== "string") throw new Error(`${where}: missing prompt`);
    if (l.mode !== "trace" && l.mode !== "pygame") throw new Error(`${where}: mode must be "trace" or "pygame"`);
    if (typeof l.starter !== "string") throw new Error(`${where}: missing starter`);
    if (l.locked && l.locked !== "none" && l.locked !== "all-but-holes")
      throw new Error(`${where}: locked must be "none" or "all-but-holes"`);
    if (l.autotrace && l.mode !== "trace") throw new Error(`${where}: autotrace is only valid in trace mode`);

    const { code, holes } = parseHoles(l.starter);

    for (const q of l.holeQuestions || []) {
      const qw = `${where} holeQuestion[hole=${q.hole}]`;
      if (!Number.isInteger(q.hole) || q.hole < 0 || q.hole >= holes.length)
        throw new Error(`${qw}: references a hole that does not exist (starter has ${holes.length})`);
      if (!["type", "value", "meaning"].includes(q.ask)) throw new Error(`${qw}: ask must be type|value|meaning`);
      if (!q.question) throw new Error(`${qw}: missing question text`);
      const hasChoices = Array.isArray(q.choices), hasAccept = Array.isArray(q.accept);
      if (hasChoices === hasAccept) throw new Error(`${qw}: needs exactly one of choices / accept`);
      if (hasChoices) {
        if (q.choices.length < 2 || q.choices.length > 6) throw new Error(`${qw}: 2..6 choices`);
        if (q.choices.filter((c) => c.correct).length !== 1) throw new Error(`${qw}: exactly one choice must be correct`);
        for (const c of q.choices) {
          if (!c.text) throw new Error(`${qw}: every choice needs text`);
          if (!c.why) throw new Error(`${qw}: every choice needs a why (feedback)`);
        }
      } else {
        if (q.accept.length === 0) throw new Error(`${qw}: accept list is empty`);
        for (const a of q.accept) new RegExp(a);   // throws on malformed regex
        if (!q.acceptHint) throw new Error(`${qw}: free-entry questions need an acceptHint`);
      }
    }

    const lines = code.split("\n");
    for (const t of l.tooltips || []) {
      const tw = `${where} tooltip[line=${t?.line}]`;
      if (!Number.isInteger(t.line) || t.line < 1 || t.line > lines.length)
        throw new Error(`${tw}: line out of range (code has ${lines.length})`);
      const len = lines[t.line - 1].length;
      if (!(Number.isInteger(t.from) && Number.isInteger(t.to) && t.from >= 0 && t.from < t.to && t.to <= len))
        throw new Error(`${tw}: bad column range ${t.from}..${t.to} (line length ${len})`);
      if (!t.html) throw new Error(`${tw}: missing html`);
    }

    if (l.animation !== undefined && !Array.isArray(l.animation?.steps))
      throw new Error(`${where}: animation, if present, needs steps[]`);
  }
  return lessons;
}

// ---- demo lessons (Unit 0: the two-table memory model) ----------------------

const BALL = `import pygame

pygame.init()
screen = pygame.display.set_mode((640, 480))
clock = pygame.time.Clock()

x = 100
y = 240
vx = 4

running = True
while running:
    for event in pygame.event.get():
        if event.type == pygame.QUIT:
            running = False

    x = x + vx
    if x > 620 or x < 20:
        vx = -vx

    screen.fill((10, 12, 18))
    pygame.draw.circle(screen, (255, 80, 80), (int(x), int(y)), 20)
    pygame.display.flip()
    clock.tick(60)
`;

export const LESSONS = validateLessons([
  {
    id: "assign-drill",
    title: "1 · Names and arrows",
    mode: "trace",
    autotrace: true,
    prompt:
      "Every name is an arrow pointing at an object. Step through with ▶ and " +
      "watch the tables: the RIGHT side of = runs first (read the arrows), " +
      "then the left side's arrow re-aims. Predict both tables before each step.",
    starter: "x = 1\ny = 2\nx = y\nx = x + y\ny += x\nx *= y\n",
  },
  {
    id: "aliasing",
    title: "2 · Two arrows, one object",
    mode: "trace",
    autotrace: true,
    prompt:
      "Before you step: after line 2, how many LIST OBJECTS exist? " +
      "Then: what does line 3 do to the object b points at — and what will " +
      "print(a) show? Step through and check your prediction against the arrows.",
    starter: "a = [1, 2, 3]\nb = a\nb.append(4)\nprint(a)\n",
  },
  {
    id: "color-holes",
    title: "3 · A color is three numbers",
    mode: "trace",
    locked: "all-but-holes",
    prompt:
      "This tuple is a color: (red, green, blue), each 0–255. Right now it is " +
      "BLACK. Change the boxes to make PURE RED, answer each box's ? question, " +
      "and trace it to see the tuple appear in the objects table.",
    starter: "color = (⟦0⟧, ⟦0⟧, ⟦0⟧)\nprint(color)\n",
    holeQuestions: [
      {
        hole: 0, ask: "type",
        question: "What TYPE of value belongs in this first slot?",
        choices: [
          { text: "int — a whole number", correct: true, why: "Right: color channels are whole numbers from 0 to 255." },
          { text: "str — text like \"red\"", why: "Python won't accept words here: pygame reads a number, not a name." },
          { text: "float — like 0.5", why: "Close, but channels are whole numbers 0–255, not fractions." },
        ],
      },
      {
        hole: 1, ask: "meaning",
        question: "Semantically, what does this middle slot control?",
        choices: [
          { text: "How much GREEN is in the color", correct: true, why: "Yes — the slots are (red, green, blue), in that order. Order is meaning." },
          { text: "How bright the color is", why: "No single slot is brightness; brightness comes from all three together." },
          { text: "How transparent the color is", why: "Transparency (alpha) would be a 4th slot — this tuple only has 3." },
        ],
      },
      {
        hole: 2, ask: "value",
        question: "For PURE RED, what value goes in the last (blue) slot?",
        accept: ["^0$"],
        acceptHint: "pure red means no blue at all",
      },
    ],
    tooltips: [
      { line: 1, from: 8, to: 17, html: "<b>a tuple</b> — several values traveling together as one object. Order carries meaning: (red, green, blue)." },
    ],
  },
  {
    id: "bounce",
    title: "4 · The bouncing ball",
    mode: "pygame",
    prompt:
      "Press Run. The ball is three names — x, y, vx — being re-assigned 60 " +
      "times a second. Hover the dotted spans in the code to inspect the parts. " +
      "Try changing vx or the color, then Run again.",
    starter: BALL,
    tooltips: [
      { line: 17, from: 4, to: 14, html: "<b>x = x + vx</b> — this IS motion: re-aim x's arrow 60 times a second and the circle drifts." },
      { line: 21, from: 4, to: 29, html: "<b>screen.fill(color)</b> — erases the whole frame. Without it, every old circle would still be visible." },
      { line: 22, from: 31, to: 44, html: "<b>(255, 80, 80)</b> — a color tuple: lots of red, a little green and blue." },
      { line: 24, from: 4, to: 18, html: "<b>clock.tick(60)</b> — 'wait until this frame has lasted 1/60 s'. The heartbeat of every game." },
    ],
  },
  {
    id: "bounce-fix",
    title: "5 · Fix the bounce",
    mode: "pygame",
    locked: "all-but-holes",
    prompt:
      "This ball escapes the RIGHT edge — the boundary check is wrong, and the " +
      "speed is 0 so nothing moves. Fill both boxes: give it a speed, and fix " +
      "the condition so the ball turns around before leaving the screen.",
    starter: BALL
      .replace("vx = 4", "vx = ⟦0⟧")
      .replace("if x > 620 or x < 20:", "if x > ⟦9999⟧ or x < 20:"),
    holeQuestions: [
      {
        hole: 0, ask: "value",
        question: "Pick a speed: how many pixels should x change per frame? (Try a small whole number — negative moves left.)",
        accept: ["^-?[1-9][0-9]?$"],
        acceptHint: "a small non-zero whole number, like 4",
      },
      {
        hole: 1, ask: "meaning",
        question: "The screen is 640 wide and the ball's radius is 20. When should 'too far right' trigger?",
        accept: ["^6[01][0-9]$", "^620$"],
        acceptHint: "somewhere near 640 minus the radius",
      },
    ],
  },
]);
