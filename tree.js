/*
 * tree.js — Descendant family-tree layout with pan / zoom / pinch.
 *
 * FamilyTree.render(stageEl, data, { onSelect, focusId, getAvatar })
 *   - Lays people out generation by generation (a tidy descendant chart).
 *   - Couples are drawn side by side; children hang beneath the couple.
 *   - Every person is drawn once. Marriages between two people who each have
 *     parents in the data are shown by placing one on the bloodline and their
 *     partner beside them.
 *
 * The layout is intentionally forgiving: missing parents, single parents,
 * remarriages and disconnected branches all render without crashing.
 */
(function () {
  "use strict";

  // Geometry (px, in content coordinates)
  const CARD_W = 150;
  const CARD_H = 150;
  const SPOUSE_GAP = 26;   // gap between two people in a couple
  const COUPLE_GAP = 44;   // gap between adjacent couples/leaves
  const FAMILY_GAP = 90;   // extra gap between separate founder families
  const ROW_H = 235;       // vertical distance between generations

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

  const parentsInData = (p, byId) =>
    (p.parents || []).filter((id) => byId.has(id));

  const spouseIds = (p, byId) =>
    (p.spouses || []).map((s) => s.id).filter((id) => byId.has(id));

  function layoutTree(data) {
    const people = data.people || [];
    const { byId, childrenOf } = buildIndex(people);
    const pos = new Map();        // id -> { x, y }
    const couples = [];           // { memberIds, childAnchorIds }
    const placed = new Set();
    let nextX = 0;

    function pickSpouse(anchorId) {
      const sIds = spouseIds(byId.get(anchorId), byId);
      for (const sid of sIds) if (!placed.has(sid)) return sid;
      return null;
    }

    // Lay out one couple (or single) and everything beneath it.
    // Returns { anchorId, ids:[all ids in this subtree], center }.
    function layout(anchorId, depth) {
      if (placed.has(anchorId)) return null;
      placed.add(anchorId);

      const spouse = pickSpouse(anchorId);
      const members = spouse ? [anchorId, spouse] : [anchorId];
      if (spouse) placed.add(spouse);

      // Children of either member, de-duplicated, not already placed.
      const kidSet = new Set();
      members.forEach((m) =>
        (childrenOf.get(m) || []).forEach((k) => kidSet.add(k))
      );
      const kids = [...kidSet].filter((k) => !placed.has(k));

      const subtreeStart = nextX;
      const childInfos = [];
      kids.forEach((k) => {
        const ci = layout(k, depth + 1);
        if (ci) childInfos.push(ci);
      });

      const coupleW = members.length * CARD_W + (members.length - 1) * SPOUSE_GAP;
      const y = depth * ROW_H;
      const ids = [...members];
      childInfos.forEach((ci) => ci.ids.forEach((id) => ids.push(id)));

      let coupleLeft;
      if (childInfos.length === 0) {
        coupleLeft = nextX;
        nextX = coupleLeft + coupleW + COUPLE_GAP;
      } else {
        const center =
          (childInfos[0].center + childInfos[childInfos.length - 1].center) / 2;
        let desiredLeft = center - coupleW / 2;
        if (desiredLeft < subtreeStart) {
          // Couple is wider than its children span: shift the whole subtree
          // right so the parents still sit centered above the children.
          const shift = subtreeStart - desiredLeft;
          childInfos.forEach((ci) => {
            ci.ids.forEach((id) => (pos.get(id).x += shift));
            ci.center += shift;
          });
          nextX += shift;
          desiredLeft = subtreeStart;
        }
        coupleLeft = desiredLeft;
        nextX = Math.max(nextX, coupleLeft + coupleW + COUPLE_GAP);
      }

      members.forEach((mid, i) =>
        pos.set(mid, { x: coupleLeft + i * (CARD_W + SPOUSE_GAP), y })
      );
      couples.push({ memberIds: members, childAnchorIds: childInfos.map((ci) => ci.anchorId) });

      return { anchorId, ids, center: coupleLeft + coupleW / 2 };
    }

    // Start from true founders: people with no parents in the data, and who
    // aren't simply married into a bloodline that IS in the data.
    const roots = people.filter((p) => {
      if (parentsInData(p, byId).length > 0) return false;
      const married = spouseIds(p, byId);
      // founder if single, or at least one spouse is also a root (no parents)
      if (married.length === 0) return true;
      return married.some((sid) => parentsInData(byId.get(sid), byId).length === 0);
    });

    roots.forEach((r) => {
      if (placed.has(r.id)) return;
      if (nextX > 0) nextX += FAMILY_GAP;
      layout(r.id, 0);
    });
    // Safety net: place anyone left (cycles, orphaned records).
    people.forEach((p) => {
      if (placed.has(p.id)) return;
      if (nextX > 0) nextX += FAMILY_GAP;
      layout(p.id, 0);
    });

    return { pos, couples, byId };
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
    const { pos, couples, byId } = layoutTree(data);

    stage.innerHTML = "";
    const canvas = document.createElement("div");
    canvas.className = "tree-canvas";
    stage.appendChild(canvas);

    // Content bounds
    let maxX = 0, maxY = 0;
    pos.forEach((p) => {
      maxX = Math.max(maxX, p.x + CARD_W);
      maxY = Math.max(maxY, p.y + CARD_H);
    });
    const PAD = 60;
    const contentW = maxX + PAD, contentH = maxY + PAD;

    // SVG links (in the same transformed coordinate space)
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "tree-links");
    svg.setAttribute("width", contentW);
    svg.setAttribute("height", contentH);
    canvas.appendChild(svg);

    const center = (id) => ({ x: pos.get(id).x + CARD_W / 2, y: pos.get(id).y + CARD_H / 2 });

    // Marriage links
    couples.forEach((c) => {
      if (c.memberIds.length === 2) {
        const a = center(c.memberIds[0]), b = center(c.memberIds[1]);
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", `M ${a.x} ${a.y} L ${b.x} ${b.y}`);
        path.setAttribute("class", "spouse");
        svg.appendChild(path);
      }
    });
    // Parent -> child links, grouped by each child's set of placed parents.
    // Driving this off each child's `parents` (rather than the layout couple)
    // means a married-in spouse still connects up to their own ancestors, so
    // nothing floats disconnected in a deep pedigree.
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
      const busY = parentBottom + (ROW_H - CARD_H) / 2;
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
      node.className = "node" + (person.living === false ? " deceased" : "");
      node.style.left = p.x + "px";
      node.style.top = p.y + "px";
      node.dataset.id = id;
      node.innerHTML = `
        ${getAvatar(person, 62)}
        <div class="n-name">${escapeHtml(displayName(person))}</div>
        <div class="n-dates">${person.living === false ? '<span class="n-deceased-mark">†</span> ' : ""}${escapeHtml(fmtYears(person))}</div>`;
      node.addEventListener("click", (e) => {
        if (view.moved) return; // was a drag, not a click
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
      view.ty = Math.max(20, (r.height - contentH * view.scale) / 2);
      apply();
    }

    function zoomAt(cx, cy, factor) {
      const r = stage.getBoundingClientRect();
      const x = cx - r.left, y = cy - r.top;
      const newScale = clamp(view.scale * factor, 0.2, 2.6);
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

    // Pointer drag + pinch.
    // Important: we do NOT capture the pointer on pointerdown, otherwise the
    // browser dispatches the follow-up "click" to the stage instead of the
    // node card, which would break selection on desktop. We only capture once
    // a real drag (movement past a threshold) begins.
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
        view.scale = clamp(startScale * (dist(pts[0], pts[1]) / startDist), 0.2, 2.6);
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
      <span><i class="swatch" style="background:var(--gold)"></i> marriage</span>`;
    stage.appendChild(legend);

    // Focus a specific person (center on them) or fit.
    requestAnimationFrame(() => {
      if (opts.focusId && pos.has(opts.focusId)) {
        fit();
        const p = pos.get(opts.focusId);
        const r = stage.getBoundingClientRect();
        view.tx = r.width / 2 - (p.x + CARD_W / 2) * view.scale;
        view.ty = r.height / 2 - (p.y + CARD_H / 2) * view.scale;
        apply();
        const el = canvas.querySelector(`.node[data-id="${cssEsc(opts.focusId)}"]`);
        if (el) { el.classList.add("selected"); selectedEl = el; onSelect(byId.get(opts.focusId)); }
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
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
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
