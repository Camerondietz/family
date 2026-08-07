/*
 * tree.js — Hourglass family-tree layout with pan / zoom / pinch.
 *
 * FamilyTree.render(stageEl, data, { onSelect, focusId, getAvatar })
 *
 * The chart is centered on a FOCUS couple:
 *   - ANCESTORS fan upward. Each person is centered above their two parents,
 *     so both the paternal and maternal lines stay balanced (no drift to one
 *     side). This is a classic pedigree fan.
 *   - DESCENDANTS fan downward as a tidy descendant chart.
 *   - SIBLINGS of the focus (and their spouses) sit alongside on the focus row.
 *
 * Click any person's "View in tree" to re-center the whole chart on them
 * (the app routes to #/tree/<id>, which becomes the focusId here).
 *
 * The layout is forgiving: missing parents, single parents, and people with
 * only ancestors or only descendants all render without crashing.
 */
(function () {
  "use strict";

  // Geometry (px, in content coordinates)
  const CARD_W = 150;
  const CARD_H = 150;
  const SPOUSE_GAP = 26;   // gap between two people in a couple
  const COUPLE_GAP = 46;   // gap between adjacent couples/leaves
  const ROW_H = 232;       // vertical distance between generations

  function buildIndex(people) {
    const byId = new Map();
    const childrenOf = new Map();  // parentId -> [childId]
    people.forEach((p) => byId.set(p.id, p));
    people.forEach((p) => {
      (p.parents || []).forEach((par) => {
        if (!byId.has(par)) return;
        if (!childrenOf.has(par)) childrenOf.set(par, []);
        childrenOf.get(par).push(p.id);
      });
    });
    return { byId, childrenOf };
  }

  // ---------------------------------------------------------------------
  // Layout
  // ---------------------------------------------------------------------
  function layoutTree(data, focusId) {
    const people = data.people || [];
    const { byId, childrenOf } = buildIndex(people);
    const pos = new Map();

    const spouseIdsOf = (id) =>
      (byId.get(id)?.spouses || []).map((s) => s.id).filter((x) => byId.has(x));
    const primarySpouse = (id) => spouseIdsOf(id)[0] || null;
    const parentsOf = (id) => (byId.get(id)?.parents || []).filter((x) => byId.has(x));

    // Choose a focus person: the one with the most ancestors + descendants,
    // so the default view shows as much of the family as possible.
    function reachCount(id, dir, seen) {
      seen = seen || new Set();
      let n = 0;
      const next = dir === "up" ? parentsOf(id) : (childrenOf.get(id) || []);
      next.forEach((x) => { if (!seen.has(x)) { seen.add(x); n += 1 + reachCount(x, dir, seen); } });
      return n;
    }
    let focus = focusId && byId.has(focusId) ? focusId : null;
    if (!focus) {
      let best = -1;
      people.forEach((p) => {
        const score = reachCount(p.id, "up") + reachCount(p.id, "down");
        if (score > best) { best = score; focus = p.id; }
      });
      focus = focus || (people[0] && people[0].id);
    }
    if (!focus) return { pos, byId };

    const fSpouse = primarySpouse(focus);
    const focusMembers = fSpouse ? [focus, fSpouse] : [focus];
    const isFocusMember = (id) => focusMembers.includes(id);

    // ---- Ancestors: fan upward from each focus member ----
    const av = new Set();
    let ax = 0;
    function ancestors(id, depth) {
      if (av.has(id)) return pos.get(id).x + CARD_W / 2;
      av.add(id);
      const par = parentsOf(id).filter((p) => !av.has(p));
      const y = -depth * ROW_H;
      let x;
      if (par.length === 0) {
        x = ax; ax += CARD_W + COUPLE_GAP;
      } else {
        const cs = par.map((p) => ancestors(p, depth + 1));
        x = (Math.min(...cs) + Math.max(...cs)) / 2 - CARD_W / 2;
      }
      pos.set(id, { x, y });
      return x + CARD_W / 2;
    }
    focusMembers.forEach((m) => ancestors(m, 0));
    const coupleMid =
      focusMembers.reduce((s, m) => s + pos.get(m).x + CARD_W / 2, 0) / focusMembers.length;

    // ---- Descendants: tidy chart downward from the focus couple ----
    const placedD = new Set(focusMembers);
    let dx = 0;
    function childrenOfCouple(members) {
      const set = new Set();
      members.forEach((m) => (childrenOf.get(m) || []).forEach((k) => set.add(k)));
      return [...set];
    }
    function desc(id, depth) {
      if (placedD.has(id)) return null;
      placedD.add(id);
      const sp = spouseIdsOf(id).find((s) => !placedD.has(s) && !isFocusMember(s));
      const members = sp ? [id, sp] : [id];
      if (sp) placedD.add(sp);
      const kids = childrenOfCouple(members).filter((k) => !placedD.has(k) && !isFocusMember(k));
      const subStart = dx;
      const infos = [];
      kids.forEach((k) => { const r = desc(k, depth + 1); if (r) infos.push(r); });

      const w = members.length * CARD_W + (members.length - 1) * SPOUSE_GAP;
      const y = depth * ROW_H;
      const ids = [...members];
      infos.forEach((i) => i.ids.forEach((x) => ids.push(x)));

      let left;
      if (!infos.length) {
        left = dx; dx = left + w + COUPLE_GAP;
      } else {
        const c = (infos[0].center + infos[infos.length - 1].center) / 2;
        left = c - w / 2;
        if (left < subStart) {
          const shift = subStart - left;
          infos.forEach((i) => { i.ids.forEach((x) => (pos.get(x).x += shift)); i.center += shift; });
          dx += shift; left = subStart;
        }
        dx = Math.max(dx, left + w + COUPLE_GAP);
      }
      members.forEach((m, i) => pos.set(m, { x: left + i * (CARD_W + SPOUSE_GAP), y }));
      return { center: left + w / 2, ids };
    }
    const topKids = childrenOfCouple(focusMembers).filter((k) => !isFocusMember(k));
    const kidInfos = [];
    topKids.forEach((k) => { const r = desc(k, 1); if (r) kidInfos.push(r); });
    if (kidInfos.length) {
      const blockCenter = (kidInfos[0].center + kidInfos[kidInfos.length - 1].center) / 2;
      const shift = coupleMid - blockCenter;
      kidInfos.forEach((i) => i.ids.forEach((x) => (pos.get(x).x += shift)));
    }

    // ---- Siblings of the focus (+ their spouses), on the focus row ----
    // Placed just outside the focus couple; keeps close family visible without
    // pulling whole collateral branches in. Re-center on someone to explore
    // their line in full.
    function siblingsOf(id) {
      const set = new Set();
      parentsOf(id).forEach((p) => (childrenOf.get(p) || []).forEach((c) => { if (c !== id) set.add(c); }));
      return [...set];
    }
    const sibPlaced = new Set([...placedD, ...av]);
    let leftEdge = Math.min(...focusMembers.map((m) => pos.get(m).x));
    let rightEdge = Math.max(...focusMembers.map((m) => pos.get(m).x + CARD_W));
    function placeSibling(sib, side) {
      if (sibPlaced.has(sib)) return;
      sibPlaced.add(sib);
      const sp = spouseIdsOf(sib).find((s) => !sibPlaced.has(s));
      const members = sp ? [sib, sp] : [sib];
      if (sp) sibPlaced.add(sp);
      const w = members.length * CARD_W + (members.length - 1) * SPOUSE_GAP;
      let left;
      if (side === "left") { left = leftEdge - COUPLE_GAP - w; leftEdge = left; }
      else { left = rightEdge + COUPLE_GAP; rightEdge = left + w; }
      members.forEach((m, i) => pos.set(m, { x: left + i * (CARD_W + SPOUSE_GAP), y: 0 }));
    }
    // member0's siblings to the left, last member's siblings to the right
    siblingsOf(focusMembers[0]).forEach((s) => placeSibling(s, "left"));
    if (focusMembers.length > 1)
      siblingsOf(focusMembers[focusMembers.length - 1]).forEach((s) => placeSibling(s, "right"));

    return { pos, byId, focus };
  }

  // ---------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------
  function fmtYears(p) {
    const b = (p.birthDate || "").slice(0, 4);
    const d = (p.deathDate || "").slice(0, 4);
    if (!b && !d) return "";
    if (p.living === false || d) return `${b || "?"} – ${d || "?"}`;
    return b ? `b. ${b}` : "";
  }

  function render(stage, data, opts) {
    opts = opts || {};
    const onSelect = opts.onSelect || function () {};
    const getAvatar = opts.getAvatar || (() => "");
    const { pos, byId, focus } = layoutTree(data, opts.focusId);
    const focusId = opts.focusId && byId.has(opts.focusId) ? opts.focusId : focus;

    stage.innerHTML = "";
    const canvas = document.createElement("div");
    canvas.className = "tree-canvas";
    stage.appendChild(canvas);

    // Normalize so the top-left of the content is at (PAD, PAD) — the fan puts
    // ancestors at negative y and left-siblings at negative x.
    const PAD = 70;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pos.forEach((p) => {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + CARD_W); maxY = Math.max(maxY, p.y + CARD_H);
    });
    if (!isFinite(minX)) { minX = minY = 0; maxX = maxY = 100; }
    pos.forEach((p) => { p.x += PAD - minX; p.y += PAD - minY; });
    const contentW = (maxX - minX) + PAD * 2;
    const contentH = (maxY - minY) + PAD * 2;

    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "tree-links");
    svg.setAttribute("width", contentW);
    svg.setAttribute("height", contentH);
    canvas.appendChild(svg);

    const center = (id) => ({ x: pos.get(id).x + CARD_W / 2, y: pos.get(id).y + CARD_H / 2 });

    // Marriage links (each placed couple once)
    const drawnPair = new Set();
    pos.forEach((_, id) => {
      (byId.get(id).spouses || []).forEach((s) => {
        if (!pos.has(s.id)) return;
        const key = [id, s.id].sort().join("|");
        if (drawnPair.has(key)) return;
        drawnPair.add(key);
        const a = center(id), b = center(s.id);
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", `M ${a.x} ${a.y} L ${b.x} ${b.y}`);
        path.setAttribute("class", "spouse");
        svg.appendChild(path);
      });
    });

    // Parent -> child links, grouped by the child's set of placed parents.
    const linkGroups = new Map();
    pos.forEach((_, id) => {
      const pp = (byId.get(id).parents || []).filter((x) => pos.has(x));
      if (!pp.length) return;
      const key = pp.slice().sort().join("|");
      if (!linkGroups.has(key)) linkGroups.set(key, { parents: pp, kids: [] });
      linkGroups.get(key).kids.push(id);
    });
    linkGroups.forEach((g) => {
      const pcs = g.parents.map((id) => center(id));
      const px = pcs.reduce((s, c) => s + c.x, 0) / pcs.length;
      const parentBottom = Math.max(...g.parents.map((id) => pos.get(id).y)) + CARD_H;
      const kidTop = Math.min(...g.kids.map((id) => pos.get(id).y));
      const busY = parentBottom + Math.max(24, (kidTop - parentBottom) / 2);
      const kidXs = g.kids.map((id) => pos.get(id).x + CARD_W / 2);
      addPath(svg, NS, `M ${px} ${parentBottom} L ${px} ${busY}`);
      addPath(svg, NS, `M ${Math.min(px, ...kidXs)} ${busY} L ${Math.max(px, ...kidXs)} ${busY}`);
      g.kids.forEach((id) =>
        addPath(svg, NS, `M ${pos.get(id).x + CARD_W / 2} ${busY} L ${pos.get(id).x + CARD_W / 2} ${pos.get(id).y}`));
    });

    // Nodes
    let selectedEl = null;
    pos.forEach((p, id) => {
      const person = byId.get(id);
      const node = document.createElement("div");
      node.className = "node" + (person.living === false ? " deceased" : "") + (id === focusId ? " focus" : "");
      node.style.left = p.x + "px";
      node.style.top = p.y + "px";
      node.dataset.id = id;
      node.innerHTML = `
        ${getAvatar(person, 62)}
        <div class="n-name">${escapeHtml(displayName(person))}</div>
        <div class="n-dates">${person.living === false ? '<span class="n-deceased-mark">†</span> ' : ""}${escapeHtml(fmtYears(person))}</div>`;
      node.addEventListener("click", (e) => {
        if (view.moved) return;
        e.stopPropagation();
        if (selectedEl) selectedEl.classList.remove("selected");
        node.classList.add("selected");
        selectedEl = node;
        onSelect(person);
      });
      canvas.appendChild(node);
    });

    // ------- Pan / zoom -------
    const view = { scale: 1, tx: 0, ty: 0, moved: false };
    const apply = () =>
      (canvas.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`);

    function fit() {
      const r = stage.getBoundingClientRect();
      const s = Math.min(r.width / contentW, r.height / contentH, 1) * 0.94;
      view.scale = s || 1;
      view.tx = (r.width - contentW * view.scale) / 2;
      view.ty = Math.max(16, (r.height - contentH * view.scale) / 2);
      apply();
    }
    function zoomAt(cx, cy, factor) {
      const r = stage.getBoundingClientRect();
      const x = cx - r.left, y = cy - r.top;
      const newScale = clamp(view.scale * factor, 0.15, 2.6);
      const k = newScale / view.scale;
      view.tx = x - (x - view.tx) * k;
      view.ty = y - (y - view.ty) * k;
      view.scale = newScale;
      apply();
    }
    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 0.89);
    }, { passive: false });

    const pointers = new Map();
    let startTx, startTy, startDist, startScale;
    stage.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      view.moved = false;
      if (pointers.size === 1) {
        startTx = view.tx; startTy = view.ty;
        view.dragStart = { x: e.clientX, y: e.clientY };
        view.captured = false;
      } else if (pointers.size === 2) {
        const pts = [...pointers.values()];
        startDist = dist(pts[0], pts[1]) || 1;
        startScale = view.scale;
        pointers.forEach((_, id) => { try { stage.setPointerCapture(id); } catch (_) {} });
        view.captured = true;
        stage.classList.add("grabbing");
      }
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size >= 2) {
        const pts = [...pointers.values()];
        view.moved = true;
        view.scale = clamp(startScale * (dist(pts[0], pts[1]) / startDist), 0.15, 2.6);
        apply();
        return;
      }
      if (!view.dragStart) return;
      const dx = e.clientX - view.dragStart.x;
      const dy = e.clientY - view.dragStart.y;
      if (!view.captured && Math.abs(dx) + Math.abs(dy) > 5) {
        view.captured = true; view.moved = true;
        try { stage.setPointerCapture(e.pointerId); } catch (_) {}
        stage.classList.add("grabbing");
      }
      if (view.captured) { view.tx = startTx + dx; view.ty = startTy + dy; apply(); }
    });
    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) { view.dragStart = null; view.captured = false; stage.classList.remove("grabbing"); }
    }
    stage.addEventListener("pointerup", endPointer);
    stage.addEventListener("pointercancel", endPointer);

    // Controls
    const controls = document.createElement("div");
    controls.className = "tree-controls";
    controls.innerHTML = `
      <button class="icon-btn" data-act="in"   title="Zoom in">+</button>
      <button class="icon-btn" data-act="out"  title="Zoom out">−</button>
      <button class="icon-btn" data-act="fit"  title="Fit to screen">⤢</button>`;
    controls.addEventListener("click", (e) => {
      const act = e.target.dataset.act;
      const r = stage.getBoundingClientRect();
      if (act === "in") zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.2);
      if (act === "out") zoomAt(r.left + r.width / 2, r.top + r.height / 2, 0.83);
      if (act === "fit") fit();
    });
    stage.appendChild(controls);

    const legend = document.createElement("div");
    legend.className = "tree-legend";
    legend.innerHTML = `
      <span><i class="swatch" style="background:var(--line-strong)"></i> parent–child</span>
      <span><i class="swatch" style="background:var(--gold)"></i> marriage</span>
      <span>↑ ancestors · ↓ descendants</span>`;
    stage.appendChild(legend);

    requestAnimationFrame(() => {
      if (focusId && pos.has(focusId)) {
        fit();
        const p = pos.get(focusId);
        const r = stage.getBoundingClientRect();
        // keep the focus person comfortably in view (upper-middle) after fit
        view.tx = r.width / 2 - (p.x + CARD_W / 2) * view.scale;
        view.ty = r.height * 0.62 - (p.y + CARD_H / 2) * view.scale;
        apply();
        const el = canvas.querySelector(`.node[data-id="${cssEsc(focusId)}"]`);
        if (el) { el.classList.add("selected"); selectedEl = el; }
      } else {
        fit();
      }
    });

    return { fit };
  }

  // helpers
  function addPath(svg, NS, d) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);

  function displayName(p) {
    const nick = p.nickname ? ` “${p.nickname}”` : "";
    return `${p.firstName || ""}${nick} ${p.lastName || ""}`.trim();
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  window.FamilyTree = { render, displayName, layoutTree };
})();
