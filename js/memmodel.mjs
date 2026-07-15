// js/memmodel.mjs — the two-table memory model renderer. Zero imports.
//
// Renders one timeline step (see tracer.mjs schema) as:
//   Names table   name │ (anchor)          — one row per name, insertion order
//   Objects table id │ type │ value        — one row per reachable object
// plus an SVG overlay of arrows: name → object, and ref-chip → object for
// containers holding other containers.
//
// Rows are KEYED and REUSED across renders (Map<key, tr>): persistent DOM
// nodes mean CSS transitions/FLIP animation come free later, and changed rows
// can flash. Arrows are redrawn on rAF after every render and on resize.

export function createMemoryModel({ root, namesTable, objectsTable, svg,
                                    discardedTable, discardedGroup, discardedToggle }) {
  const nameRows = new Map();    // name -> tr
  const objRows = new Map();     // oid  -> tr  (reachable)
  const discRows = new Map();    // oid  -> tr  (discarded)
  const rowSig = new Map();      // key  -> serialized content (for change flash)
  let lastStep = null;
  let collapsed = true;          // discarded group starts collapsed; user-controlled

  let discCount = 0;             // remembered so the toggle can relabel without a re-render

  const ro = new ResizeObserver(() => { if (lastStep) drawArrows(lastStep); });
  ro.observe(root);

  discardedToggle?.addEventListener("click", () => {
    collapsed = !collapsed;
    applyCollapse();
    if (lastStep) requestAnimationFrame(() => drawArrows(lastStep));
  });
  function applyCollapse() {
    discardedGroup?.classList.toggle("collapsed", collapsed);
    if (discardedToggle) discardedToggle.textContent = `${collapsed ? "▸" : "▾"} unreferenced (${discCount})`;
  }

  function chip(elem) {
    const s = document.createElement("span");
    if (elem.ref) {
      s.className = "mm-chip ref";
      s.dataset.ref = elem.ref;
      s.textContent = elem.ref;
    } else {
      s.className = "mm-chip";
      s.textContent = elem.repr;
    }
    return s;
  }

  function fillValueCell(td, o) {
    td.textContent = "";
    if (o.v !== undefined) { td.textContent = o.v; return; }
    if (o.elems) {
      for (const e of o.elems) td.appendChild(chip(e));
      if (o.trunc) td.appendChild(Object.assign(document.createElement("span"), { className: "mm-chip", textContent: "…" }));
      return;
    }
    if (o.entries) {
      for (const [k, v] of o.entries) {
        const pair = document.createElement("span");
        pair.className = "mm-chip";
        pair.append(k + ": ");
        if (v.ref) { const r = chip(v); pair.appendChild(r); } else pair.append(v.repr);
        td.appendChild(pair);
      }
      if (o.trunc) td.appendChild(Object.assign(document.createElement("span"), { className: "mm-chip", textContent: "…" }));
    }
  }

  // Reconcile a table against desired keys; build/reuse/move rows in order.
  function reconcile(table, keys, rows, buildRow, updateRow) {
    for (const [key, tr] of rows) if (!keys.includes(key)) { tr.remove(); rows.delete(key); rowSig.delete(table.id + key); }
    let prev = null;
    for (const key of keys) {
      let tr = rows.get(key);
      if (!tr) { tr = buildRow(key); rows.set(key, tr); }
      const sig = updateRow(key, tr);
      const sigKey = table.id + key;
      const changed = rowSig.get(sigKey) !== undefined && rowSig.get(sigKey) !== sig;
      const isNew = rowSig.get(sigKey) === undefined;
      rowSig.set(sigKey, sig);
      // ordered insert
      if (prev ? prev.nextSibling !== tr : table.firstChild !== tr)
        table.insertBefore(tr, prev ? prev.nextSibling : table.firstChild);
      if (changed || isNew) {
        tr.classList.remove("mm-flash");
        void tr.offsetWidth;             // restart the flash animation
        tr.classList.add("mm-flash");
      }
      prev = tr;
    }
  }

  function render(step) {
    lastStep = step;
    const names = step.frames?.[0]?.names || [];
    const objects = step.objects || {};

    reconcile(
      namesTable,
      names.map(([n]) => n),
      nameRows,
      () => {
        const tr = document.createElement("tr");
        // The blue SVG arrow (drawn in drawArrows) IS the "points to" mark; the
        // anchor cell is just its launch point, deliberately empty.
        tr.innerHTML = `<td class="mm-name"></td><td class="mm-anchor"></td>`;
        return tr;
      },
      (name, tr) => {
        const oid = names.find(([n]) => n === name)[1];
        tr.firstChild.textContent = name;
        tr.dataset.target = oid;
        return name + "→" + oid;
      },
    );

    const buildObjRow = () => {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="mm-oid"></td><td class="mm-type"></td><td class="mm-value"></td>`;
      return tr;
    };
    const updateObjRow = (source) => (oid, tr) => {
      const o = source[oid];
      tr.dataset.oid = oid;
      tr.children[0].textContent = oid;
      tr.children[1].textContent = o.type;
      fillValueCell(tr.children[2], o);
      return JSON.stringify(o);
    };

    reconcile(objectsTable, Object.keys(objects), objRows, buildObjRow, updateObjRow(objects));

    // discarded: once shown, now unreachable. Greyed-out, collapsible, no arrows.
    const discarded = step.discarded || {};
    const discKeys = Object.keys(discarded);
    if (discardedGroup) {
      discCount = discKeys.length;
      discardedGroup.style.display = discCount ? "" : "none";
      applyCollapse();
      reconcile(discardedTable, discKeys, discRows, buildObjRow, updateObjRow(discarded));
    }

    requestAnimationFrame(() => drawArrows(step));
  }

  function drawArrows(step) {
    const rootRect = root.getBoundingClientRect();
    const ox = root.scrollLeft - rootRect.left;
    const oy = root.scrollTop - rootRect.top;
    svg.setAttribute("width", root.scrollWidth);
    svg.setAttribute("height", root.scrollHeight);
    svg.textContent = "";

    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    defs.innerHTML =
      `<marker id="mmHead" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
         <path d="M0,0 L8,4 L0,8 z" fill="currentColor"/>
       </marker>`;
    svg.appendChild(defs);

    const objTarget = (oid) => {
      const tr = objRows.get(oid);
      if (!tr) return null;
      const r = tr.getBoundingClientRect();
      return { x: r.left + ox - 6, y: r.top + oy + r.height / 2 };
    };

    const draw = (from, to, cls) => {
      const dx = Math.max(24, (to.x - from.x) * 0.45);
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`);
      if (cls) p.setAttribute("class", cls);
      p.setAttribute("marker-end", "url(#mmHead)");
      svg.appendChild(p);
    };

    for (const [, tr] of nameRows) {
      const to = objTarget(tr.dataset.target);
      if (!to) continue;
      const a = tr.children[1].getBoundingClientRect();   // start just after the name
      draw({ x: a.left + ox + 2, y: a.top + oy + a.height / 2 }, to, "");
    }
    for (const [, tr] of objRows) {
      for (const chipEl of tr.querySelectorAll(".mm-chip.ref")) {
        const to = objTarget(chipEl.dataset.ref);
        if (!to) continue;
        const c = chipEl.getBoundingClientRect();
        draw({ x: c.right + ox, y: c.top + oy + c.height / 2 }, to, "ref");
      }
    }
  }

  function clear() {
    lastStep = null;
    nameRows.clear(); objRows.clear(); discRows.clear(); rowSig.clear();
    namesTable.textContent = ""; objectsTable.textContent = ""; svg.textContent = "";
    if (discardedTable) discardedTable.textContent = "";
    if (discardedGroup) discardedGroup.style.display = "none";
  }

  return { render, clear };
}
