/*
 * app.js — The internal family app: unlock, routing, and all views.
 *
 * Views (hash routes):
 *   #/tree              family tree (default)
 *   #/directory         everyone, as cards
 *   #/person/<id>       full profile page
 *   #/gallery           photo gallery
 *   #/timeline          chronological timeline
 *   #/events            upcoming + past events
 *   #/map               map of homes / events / burials
 *
 * DATA is the decrypted family JSON. Nothing here talks to a server.
 */
(function () {
  "use strict";

  let DATA = null;
  let byId = new Map();
  let photosByPerson = new Map(); // personId -> [photo]

  // ---- tiny helpers -----------------------------------------------------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const escAttr = esc;

  function displayName(p) {
    if (!p) return "Unknown";
    const nick = p.nickname ? ` “${p.nickname}”` : "";
    return `${p.firstName || ""}${nick} ${p.lastName || ""}`.trim();
  }
  function fullName(p) {
    return [p.firstName, p.middleName, p.lastName].filter(Boolean).join(" ") +
      (p.maidenName ? ` (née ${p.maidenName})` : "");
  }
  function initials(p) {
    return ((p.firstName || "?")[0] + (p.lastName || "")[0] || "?").toUpperCase();
  }
  function avatar(p, size, extraClass = "") {
    if (!p) return "";
    const img = p.photo
      ? `<img class="js-avimg" src="${escAttr(p.photo)}" alt="">`
      : "";
    return `<div class="avatar ${extraClass}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px">${esc(initials(p))}${img}</div>`;
  }

  const MONTHS = ["January","February","March","April","May","June","July",
    "August","September","October","November","December"];
  function fmtDate(str) {
    if (!str) return "";
    const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(str);
    if (!m) return str;
    const [_, y, mo, d] = m;
    if (mo && d) return `${MONTHS[+mo - 1]} ${+d}, ${y}`;
    if (mo) return `${MONTHS[+mo - 1]} ${y}`;
    return y;
  }
  function yearOf(str) { return str ? String(str).slice(0, 4) : ""; }
  function ageOf(p) {
    if (!p.birthDate) return null;
    const b = new Date(p.birthDate);
    const end = p.deathDate ? new Date(p.deathDate) : new Date();
    if (isNaN(b)) return null;
    let a = end.getFullYear() - b.getFullYear();
    const m = end.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && end.getDate() < b.getDate())) a--;
    return a >= 0 ? a : null;
  }

  // ---- relationships ----------------------------------------------------
  function childrenOf(id) {
    return (DATA.people || []).filter((p) => (p.parents || []).includes(id));
  }
  function siblingsOf(p) {
    const set = new Set();
    (p.parents || []).forEach((par) =>
      childrenOf(par).forEach((c) => { if (c.id !== p.id) set.add(c.id); }));
    return [...set].map((id) => byId.get(id));
  }
  function spousesOf(p) {
    return (p.spouses || []).map((s) => ({ ...s, person: byId.get(s.id) }))
      .filter((s) => s.person);
  }

  // =======================================================================
  // UNLOCK
  // =======================================================================
  function initGate() {
    const form = $("#gateForm");
    const input = $("#gatePassword");
    const errEl = $("#gateError");
    if (!form) return;

    // If there's no encrypted blob but a plaintext preview is provided, allow it.
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.textContent = "";
      const pw = input.value;
      const submitBtn = form.querySelector("button[type=submit]");
      submitBtn.disabled = true;
      submitBtn.textContent = "Unlocking…";
      try {
        if (!window.FAMILY_DATA_ENC) {
          throw new Error("No encrypted data found. Run encrypt.py to create family-data.enc.js.");
        }
        const data = await window.FamilyCrypto.decryptData(window.FAMILY_DATA_ENC, pw);
        boot(data);
      } catch (err) {
        errEl.textContent = err.code === "BAD_PASSWORD"
          ? "That password didn’t work. Try again."
          : err.message;
        submitBtn.disabled = false;
        submitBtn.textContent = "Unlock";
        input.select();
      }
    });
  }

  function boot(data) {
    DATA = data;
    byId = new Map((DATA.people || []).map((p) => [p.id, p]));
    // index photos by person
    photosByPerson = new Map();
    (DATA.photos || []).forEach((ph) =>
      (ph.peopleIds || []).forEach((pid) => {
        if (!photosByPerson.has(pid)) photosByPerson.set(pid, []);
        photosByPerson.get(pid).push(ph);
      }));

    $("#publicView").classList.add("hidden");
    const gate = $("#gate");
    if (gate) gate.classList.add("hidden");      // auto-close the password modal
    const app = $("#app");
    app.classList.add("active");
    document.body.classList.add("unlocked");

    // brand
    const famName = DATA.meta?.familyName || "Our Family";
    $$(".js-family-name").forEach((n) => (n.textContent = famName));
    document.title = famName;
    const letter = (famName.replace(/^The\s+/i, "").trim()[0] || "F").toUpperCase();
    $$(".js-crest-letter").forEach((n) => (n.textContent = letter));

    buildNav();
    initDrawer();
    initSearch();
    window.addEventListener("hashchange", route);
    if (!location.hash) location.hash = "#/tree";
    else route();
  }

  // =======================================================================
  // NAV + ROUTER
  // =======================================================================
  const NAV = [
    { hash: "#/tree", label: "Tree", icon: "🌳" },
    { hash: "#/directory", label: "Directory", icon: "👥" },
    { hash: "#/gallery", label: "Gallery", icon: "🖼️" },
    { hash: "#/timeline", label: "Timeline", icon: "🕰️" },
    { hash: "#/events", label: "Events", icon: "📅" },
    { hash: "#/map", label: "Map", icon: "🗺️" },
    { hash: "#/about", label: "About", icon: "🏛️" },
    { hash: "#/contact", label: "Contact", icon: "✉️" },
  ];
  function buildNav() {
    $("#nav").innerHTML = NAV.map((n) =>
      `<a href="${n.hash}" data-hash="${n.hash}">${n.label}</a>`).join("");
    const drawer = $("#drawerNav");
    if (drawer) drawer.innerHTML = NAV.map((n) =>
      `<a href="${n.hash}" data-hash="${n.hash}"><span class="di">${n.icon}</span>${n.label}</a>`).join("");
  }
  // Which nav item lights up for a given route (detail pages map to their section).
  const NAV_ALIAS = { event: "events", person: "" };
  function setActiveNav(hash) {
    const view = hash.split("/")[1] || "tree";
    const seg = NAV_ALIAS[view] !== undefined ? NAV_ALIAS[view] : view;
    const base = "#/" + seg;
    $$("#nav a, #drawerNav a").forEach((a) =>
      a.classList.toggle("active", a.dataset.hash === base));
  }
  function initDrawer() {
    const drawer = $("#drawer"), backdrop = $("#drawerBackdrop"), btn = $("#menuBtn");
    if (!drawer) return;
    const open = () => { drawer.classList.add("open"); backdrop.classList.add("open"); };
    const close = () => { drawer.classList.remove("open"); backdrop.classList.remove("open"); };
    btn && btn.addEventListener("click", open);
    backdrop && backdrop.addEventListener("click", close);
    drawer.addEventListener("click", (e) => { if (e.target.closest("a")) close(); });
    $("#drawerLock") && $("#drawerLock").addEventListener("click", () => location.reload());
  }

  function route() {
    const hash = location.hash || "#/tree";
    setActiveNav(hash);
    closePanel();
    const parts = hash.replace(/^#\//, "").split("/");
    const view = parts[0] || "tree";
    const arg = decodeURIComponent(parts[1] || "");
    const mount = $("#view");
    window.scrollTo(0, 0);
    switch (view) {
      case "tree": return viewTree(mount, arg || null);
      case "directory": return viewDirectory(mount);
      case "person": return viewPerson(mount, arg);
      case "gallery": return viewGallery(mount);
      case "timeline": return viewTimeline(mount);
      case "events": return viewEvents(mount);
      case "event": return viewEvent(mount, arg);
      case "map": return viewMap(mount);
      case "about": return viewAbout(mount);
      case "contact": return viewContact(mount);
      default: return viewTree(mount);
    }
  }

  function headHtml(title, sub, eyebrow) {
    return `<div class="view-head">${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}<h1>${esc(title)}</h1>${
      sub ? `<p>${esc(sub)}</p>` : ""}</div>`;
  }

  // =======================================================================
  // VIEW: TREE
  // =======================================================================
  function viewTree(mount, focusId) {
    mount.innerHTML = headHtml("Family Tree",
      "Ancestors above · descendants below · drag to pan, scroll or pinch to zoom · tap a person, then “Center tree” to re-center on them",
      DATA.meta?.familyName || "") +
      `<div class="tree-stage" id="treeStage"></div>`;
    const stage = $("#treeStage");
    FamilyTree.render(stage, DATA, {
      onSelect: openPanel,
      getAvatar: (p, size) => avatar(p, size),
      focusId: focusId,
    });
  }

  // =======================================================================
  // PERSON PANEL (slide-in from tree)
  // =======================================================================
  function openPanel(p) {
    const panel = $("#personPanel");
    const spouses = spousesOf(p);
    const parents = (p.parents || []).map((id) => byId.get(id)).filter(Boolean);
    const kids = childrenOf(p.id);
    panel.innerHTML = `
      <button class="icon-btn btn-ghost pp-close" title="Close">✕</button>
      <div class="pp-head">
        ${avatar(p, 96)}
        <h2>${esc(displayName(p))}</h2>
        <div class="muted">${esc(p.profession || "")}</div>
      </div>
      <div class="pp-body">
        ${p.bioShort ? `<p>${esc(p.bioShort)}</p>` : ""}
        <dl class="kv">
          ${p.birthDate ? `<dt>Born</dt><dd>${esc(fmtDate(p.birthDate))}${p.birthPlace ? " · " + esc(p.birthPlace) : ""}</dd>` : ""}
          ${p.deathDate ? `<dt>Died</dt><dd>${esc(fmtDate(p.deathDate))}${p.deathPlace ? " · " + esc(p.deathPlace) : ""}</dd>` : ""}
          ${parents.length ? `<dt>Parents</dt><dd>${parents.map(linkName).join(", ")}</dd>` : ""}
          ${spouses.length ? `<dt>${spouses.length > 1 ? "Spouses" : "Spouse"}</dt><dd>${spouses.map((s) => linkName(s.person)).join(", ")}</dd>` : ""}
          ${kids.length ? `<dt>Children</dt><dd>${kids.map(linkName).join(", ")}</dd>` : ""}
        </dl>
        <div style="display:flex;gap:8px;margin-top:18px">
          <a class="btn btn-primary" style="flex:1;justify-content:center" href="#/person/${encodeURIComponent(p.id)}">Full profile</a>
          <a class="btn btn-outline" style="flex:1;justify-content:center" href="#/tree/${encodeURIComponent(p.id)}">◎ Center tree</a>
        </div>
      </div>`;
    panel.classList.add("open");
    panel.querySelector(".pp-close").onclick = closePanel;
  }
  function closePanel() {
    const panel = $("#personPanel");
    if (panel) panel.classList.remove("open");
  }
  function linkName(p) {
    return p ? `<a href="#/person/${encodeURIComponent(p.id)}">${esc(displayName(p))}</a>` : "";
  }

  // =======================================================================
  // VIEW: DIRECTORY
  // =======================================================================
  let dirFilter = "all";
  function viewDirectory(mount) {
    const surnames = [...new Set((DATA.people || []).map((p) => p.lastName).filter(Boolean))].sort();
    mount.innerHTML =
      headHtml("Directory", `${(DATA.people || []).length} family members`) +
      `<div class="filter-bar" id="dirFilters">
         <button class="chip ${dirFilter === "all" ? "active" : ""}" data-f="all">Everyone</button>
         <button class="chip ${dirFilter === "living" ? "active" : ""}" data-f="living">Living</button>
         <button class="chip ${dirFilter === "deceased" ? "active" : ""}" data-f="deceased">In memory</button>
         ${surnames.map((s) => `<button class="chip ${dirFilter === "name:" + s ? "active" : ""}" data-f="name:${escAttr(s)}">${esc(s)}</button>`).join("")}
       </div>
       <div class="card-grid" id="dirGrid"></div>`;
    renderDirGrid();
    $("#dirFilters").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      dirFilter = b.dataset.f;
      $$("#dirFilters .chip").forEach((c) => c.classList.toggle("active", c === b));
      renderDirGrid();
    });
  }
  function renderDirGrid() {
    const grid = $("#dirGrid");
    let list = (DATA.people || []).slice();
    if (dirFilter === "living") list = list.filter((p) => p.living !== false);
    else if (dirFilter === "deceased") list = list.filter((p) => p.living === false);
    else if (dirFilter.startsWith("name:")) list = list.filter((p) => p.lastName === dirFilter.slice(5));
    list.sort((a, b) => (a.lastName || "").localeCompare(b.lastName || "") ||
      (a.firstName || "").localeCompare(b.firstName || ""));
    grid.innerHTML = list.map((p) => `
      <a class="p-card" href="#/person/${encodeURIComponent(p.id)}">
        ${avatar(p, 84)}
        <div class="pc-name">${esc(displayName(p))}</div>
        <div class="pc-sub">${esc(p.profession || datesShort(p))}</div>
        ${p.living === false ? `<div class="pc-tag" style="background:var(--gold-soft);color:var(--gold)">In memory</div>` : ""}
      </a>`).join("") || emptyState("No one matches this filter.");
  }
  function datesShort(p) {
    const b = yearOf(p.birthDate), d = yearOf(p.deathDate);
    if (b && d) return `${b}–${d}`;
    if (b) return `b. ${b}`;
    return "";
  }

  // =======================================================================
  // VIEW: PERSON DETAIL
  // =======================================================================
  function viewPerson(mount, id) {
    const p = byId.get(id);
    if (!p) { mount.innerHTML = headHtml("Not found") + emptyState("We couldn’t find that person."); return; }
    const spouses = spousesOf(p);
    const parents = (p.parents || []).map((x) => byId.get(x)).filter(Boolean);
    const kids = childrenOf(p.id);
    const sibs = siblingsOf(p);
    const photos = photosByPerson.get(p.id) || [];
    const socials = p.socials || [];
    const age = ageOf(p);

    const relations = [];
    parents.forEach((x) => relations.push([x, "Parent"]));
    spouses.forEach((s) => relations.push([s.person, s.status ? cap(s.status) : "Spouse"]));
    sibs.forEach((x) => relations.push([x, "Sibling"]));
    kids.forEach((x) => relations.push([x, "Child"]));

    mount.innerHTML = `
      <a class="back-link" href="#/directory">← Directory</a>
      <div class="profile-hero">
        ${avatar(p, 140)}
        <div>
          <div class="eyebrow">${esc(p.living === false ? "In loving memory" : (DATA.meta?.familyName || ""))}</div>
          <h1>${esc(fullName(p))}</h1>
          <div class="subtitle">${esc(p.profession || "")}${p.employer ? " · " + esc(p.employer) : ""}</div>
          <div class="badges">
            ${p.birthDate ? `<span class="badge">${p.living === false ? "" : "Born "}${esc(fmtDate(p.birthDate))}</span>` : ""}
            ${p.deathDate ? `<span class="badge deceased">Died ${esc(fmtDate(p.deathDate))}</span>` : ""}
            ${age != null ? `<span class="badge">${age} ${p.deathDate ? "years" : "years old"}</span>` : ""}
            ${p.living === false ? `<span class="badge deceased">In memory</span>` : `<span class="badge living">Living</span>`}
          </div>
        </div>
      </div>

      <div class="profile-grid">
        <div>
          ${p.bio || p.bioShort ? `<div class="panel"><h3><span class="ico">✦</span> Biography</h3><p>${esc(p.bio || p.bioShort).replace(/\n/g, "<br>")}</p></div>` : ""}

          ${(p.milestones && p.milestones.length) ? `<div class="panel"><h3><span class="ico">◆</span> Milestones</h3>
            <div class="timeline" style="padding-left:34px;margin:8px 0 0">
              ${p.milestones.slice().sort(byDate).map((m) => `
                <div class="tl-item"><div class="tl-year">${esc(fmtDate(m.date))}</div>
                  <div class="tl-card"><h4>${esc(m.title)}</h4>${m.description ? `<p>${esc(m.description)}</p>` : ""}</div></div>`).join("")}
            </div></div>` : ""}

          ${photos.length ? `<div class="panel"><h3><span class="ico">❖</span> Photos</h3>
            <div class="mini-gallery">${photos.map((ph) => photoThumb(ph)).join("")}</div></div>` : ""}

          ${(p.notes) ? `<div class="panel"><h3><span class="ico">✎</span> Notes</h3><p>${esc(p.notes).replace(/\n/g, "<br>")}</p></div>` : ""}
        </div>

        <div>
          <div class="panel"><h3><span class="ico">❦</span> Relationships</h3>
            ${relations.length ? `<div class="relation-list">${relations.map(([x, role]) => `
              <a href="#/person/${encodeURIComponent(x.id)}">${avatar(x, 40)}
                <span><div>${esc(displayName(x))}</div><div class="relation-role">${esc(role)}</div></span></a>`).join("")}</div>`
              : `<p class="muted">No relationships recorded yet.</p>`}
            <a class="btn btn-sm" style="margin-top:14px" href="#/tree/${encodeURIComponent(p.id)}">View in tree →</a>
          </div>

          <div class="panel"><h3><span class="ico">☖</span> Details</h3>
            <dl class="facts">
              ${p.birthPlace ? `<dt>Birthplace</dt><dd>${esc(p.birthPlace)}</dd>` : ""}
              ${(p.education || []).length ? `<dt>Education</dt><dd>${p.education.map((e) => esc([e.degree, e.school, e.year].filter(Boolean).join(", "))).join("<br>")}</dd>` : ""}
              ${(p.addresses || []).map((a) => `<dt>${esc(a.label || "Address")}</dt><dd>${esc([a.street, a.city, a.region, a.postal, a.country].filter(Boolean).join(", "))}</dd>`).join("")}
              ${p.contact?.email ? `<dt>Email</dt><dd><a href="mailto:${escAttr(p.contact.email)}">${esc(p.contact.email)}</a></dd>` : ""}
              ${p.contact?.phone ? `<dt>Phone</dt><dd>${esc(p.contact.phone)}</dd>` : ""}
              ${p.burialPlace ? `<dt>Resting place</dt><dd>${esc(p.burialPlace)}</dd>` : ""}
            </dl>
            ${socials.length ? `<h3 style="margin-top:18px"><span class="ico">@</span> Social</h3>
              <div class="social-links">${socials.map((s) => `<a href="${escAttr(s.url || "#")}" target="_blank" rel="noopener">${esc(s.platform)}${s.handle ? " · " + esc(s.handle) : ""}</a>`).join("")}</div>` : ""}
          </div>
        </div>
      </div>`;
    bindPhotoThumbs(mount);
  }

  function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
  function byDate(a, b) { return String(a.date || "").localeCompare(String(b.date || "")); }

  // =======================================================================
  // VIEW: GALLERY
  // =======================================================================
  function viewGallery(mount) {
    const photos = (DATA.photos || []).slice().sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || "")));
    mount.innerHTML = headHtml("Photo Gallery", `${photos.length} photos`) +
      (photos.length ? `<div class="gallery-grid" id="galGrid">${photos.map((ph) => `
        <figure data-photo="${escAttr(ph.id)}">
          ${photoImg(ph)}
          <figcaption class="g-info"><strong>${esc(ph.title || "Untitled")}</strong>${ph.date ? esc(fmtDate(ph.date)) : ""}</figcaption>
        </figure>`).join("")}</div>`
        : emptyState("No photos yet. Add them in manage.html."));
    bindPhotoThumbs(mount);
  }

  function photoImg(ph) {
    return `<img class="js-photo" src="${escAttr(ph.src)}" alt="${escAttr(ph.title || "")}" data-fallback="${escAttr(ph.title || "Photo")}">`;
  }
  function photoThumb(ph) {
    return `<img class="js-photo" src="${escAttr(ph.src)}" alt="${escAttr(ph.title || "")}" data-photo="${escAttr(ph.id)}" data-fallback="${escAttr(ph.title || "Photo")}">`;
  }
  function bindPhotoThumbs(root) {
    $$("[data-photo]", root).forEach((el) =>
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-photo");
        const ph = (DATA.photos || []).find((x) => x.id === id);
        if (ph) openLightbox(ph);
      }));
  }

  // Lightbox
  function openLightbox(ph) {
    const lb = $("#lightbox");
    const people = (ph.peopleIds || []).map((id) => byId.get(id)).filter(Boolean);
    lb.innerHTML = `
      <button class="icon-btn lb-close">✕</button>
      <div style="display:grid;place-items:center">
        <img src="${escAttr(ph.src)}" alt="${escAttr(ph.title || "")}"
             onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph-fallback',style:'width:60vw;height:40vh',textContent:'${escAttr((ph.title || "Image unavailable"))}'}))">
      </div>
      <div class="lb-caption">
        <h4>${esc(ph.title || "Untitled")}</h4>
        <div>${[fmtDate(ph.date), ph.location?.name].filter(Boolean).map(esc).join(" · ")}</div>
        ${ph.description ? `<p>${esc(ph.description)}</p>` : ""}
        ${people.length ? `<div class="lb-people">${people.map((p) => `<a href="#/person/${encodeURIComponent(p.id)}">${esc(displayName(p))}</a>`).join("")}</div>` : ""}
      </div>`;
    lb.classList.add("open");
    lb.querySelector(".lb-close").onclick = () => lb.classList.remove("open");
    $$(".lb-people a", lb).forEach((a) => a.addEventListener("click", () => lb.classList.remove("open")));
  }

  // =======================================================================
  // VIEW: TIMELINE
  // =======================================================================
  let tlFilter = new Set(["birth", "death", "marriage", "milestone", "event", "photo"]);
  function timelineItems() {
    const items = [];
    (DATA.people || []).forEach((p) => {
      if (p.birthDate) items.push({ date: p.birthDate, type: "birth", title: `${displayName(p)} was born`, sub: p.birthPlace, link: p.id });
      if (p.deathDate) items.push({ date: p.deathDate, type: "death", title: `${displayName(p)} passed away`, sub: p.deathPlace, link: p.id });
      (p.milestones || []).forEach((m) => items.push({ date: m.date, type: "milestone", title: `${displayName(p)}: ${m.title}`, sub: m.description, link: p.id }));
    });
    // marriages (dedupe pairs)
    const seen = new Set();
    (DATA.people || []).forEach((p) => (p.spouses || []).forEach((s) => {
      if (!s.since) return;
      const key = [p.id, s.id].sort().join("+");
      if (seen.has(key)) return; seen.add(key);
      const sp = byId.get(s.id);
      items.push({ date: s.since, type: "marriage", title: `${displayName(p)} & ${displayName(sp)} married`, link: p.id });
    }));
    (DATA.events || []).forEach((e) => items.push({ date: e.start, type: "event", title: e.title, sub: e.location?.name, link: null, eventId: e.id }));
    (DATA.photos || []).forEach((ph) => { if (ph.date) items.push({ date: ph.date, type: "photo", title: ph.title || "Photo", sub: ph.location?.name, photoId: ph.id }); });
    return items.filter((i) => i.date).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }
  function viewTimeline(mount) {
    const FILTERS = [["birth","Births"],["death","In memory"],["marriage","Marriages"],["milestone","Milestones"],["event","Events"],["photo","Photos"]];
    mount.innerHTML = headHtml("Timeline", "The family story, year by year") +
      `<div class="filter-bar tl-filters" id="tlFilters">${FILTERS.map(([k, l]) =>
        `<button class="chip ${tlFilter.has(k) ? "active" : ""}" data-f="${k}">${l}</button>`).join("")}</div>
       <div class="timeline" id="tlBody"></div>`;
    renderTimeline();
    $("#tlFilters").addEventListener("click", (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      const k = b.dataset.f;
      tlFilter.has(k) ? tlFilter.delete(k) : tlFilter.add(k);
      b.classList.toggle("active");
      renderTimeline();
    });
  }
  function renderTimeline() {
    const body = $("#tlBody");
    const items = timelineItems().filter((i) => tlFilter.has(i.type));
    if (!items.length) { body.innerHTML = emptyState("Nothing to show. Try enabling more filters."); return; }
    let lastYear = null;
    body.innerHTML = items.map((i) => {
      const yr = yearOf(i.date);
      const showYear = yr !== lastYear; lastYear = yr;
      const inner = `<div class="tl-card"><h4>${esc(i.title)}</h4>${i.sub ? `<p>${esc(i.sub)}</p>` : ""}</div>`;
      const wrapped = i.link ? `<a href="#/person/${encodeURIComponent(i.link)}" style="color:inherit">${inner}</a>`
        : i.photoId ? `<div data-photo="${escAttr(i.photoId)}" style="cursor:pointer">${inner}</div>`
        : inner;
      return `<div class="tl-item type-${i.type}">
        <div class="tl-year">${showYear ? esc(yr) : ""} · ${esc(fmtDate(i.date))}</div>${wrapped}</div>`;
    }).join("");
    bindPhotoThumbs(body);
  }

  // =======================================================================
  // VIEW: EVENTS
  // =======================================================================
  function eventPhotos(e) {
    return (DATA.photos || []).filter((ph) =>
      ph.eventId === e.id || (e.photoIds || []).includes(ph.id));
  }
  function viewEvents(mount) {
    const today = new Date().toISOString().slice(0, 10);
    const evs = (DATA.events || []).slice();
    const upcoming = evs.filter((e) => (e.end || e.start) >= today).sort((a, b) => a.start.localeCompare(b.start));
    const past = evs.filter((e) => (e.end || e.start) < today).sort((a, b) => b.start.localeCompare(a.start));
    mount.innerHTML = headHtml("Events", "Gatherings past and future", DATA.meta?.familyName || "") +
      (upcoming.length ? `<div class="section-label">Upcoming</div>${upcoming.map((e) => eventCard(e, false)).join("")}` : "") +
      (past.length ? `<div class="section-label">Cherished Memories</div>${past.map((e) => eventCard(e, true)).join("")}` : "") +
      (!evs.length ? emptyState("No events yet. Add them in manage.html.") : "");
    // Whole card navigates to the detail page (but inner links still work).
    mount.addEventListener("click", (e) => {
      if (e.target.closest("a") || e.target.closest("[data-photo]")) return;
      const card = e.target.closest("[data-event]");
      if (card) location.hash = "#/event/" + encodeURIComponent(card.dataset.event);
    });
  }
  function eventCard(e, past) {
    const d = new Date(e.start);
    const people = (e.peopleIds || []).map((id) => byId.get(id)).filter(Boolean);
    const photos = eventPhotos(e);
    const dateRange = e.end && e.end !== e.start ? `${fmtDate(e.start)} – ${fmtDate(e.end)}` : fmtDate(e.start);
    return `<div class="event-card ${past ? "past" : ""}" data-event="${escAttr(e.id)}" style="cursor:pointer">
      <div class="ev-date">
        <span class="m">${isNaN(d) ? "" : MONTHS[d.getMonth()].slice(0, 3)}</span>
        <span class="d">${isNaN(d) ? "•" : d.getDate()}</span>
        <span class="y">${yearOf(e.start)}</span>
      </div>
      <div class="ev-body">
        ${e.type ? `<div class="ev-type">${esc(e.type)}</div>` : ""}
        <h3>${esc(e.title)}</h3>
        <div class="ev-meta">
          <span>🗓️ ${esc(dateRange)}</span>
          ${e.location?.name ? `<span>📍 ${esc(e.location.name)}</span>` : ""}
          ${e.host ? `<span>👤 ${esc(e.host)}</span>` : ""}
        </div>
        ${e.description ? `<p class="muted">${esc(truncate(e.description, 160))}</p>` : ""}
        ${past && photos.length ? `<div class="ev-thumbs">${photos.slice(0, 4).map((ph) => photoImg(ph)).join("")}${photos.length > 4 ? `<span class="muted" style="align-self:center;margin-left:6px">+${photos.length - 4} photos</span>` : ""}</div>` : ""}
        ${people.length ? `<div class="ev-people">${people.slice(0, 8).map((p) => `<span class="avatar" title="${escAttr(displayName(p))}" style="width:34px;height:34px;font-size:.72rem">${esc(initials(p))}${p.photo ? `<img class="js-avimg" src="${escAttr(p.photo)}" alt="">` : ""}</span>`).join("")}${people.length > 8 ? `<span class="muted" style="margin-left:12px;align-self:center">+${people.length - 8}</span>` : ""}</div>` : ""}
        <div style="margin-top:12px"><span class="btn btn-outline btn-sm">View details →</span></div>
      </div>
    </div>`;
  }

  function viewEvent(mount, id) {
    const e = (DATA.events || []).find((x) => x.id === id);
    if (!e) { mount.innerHTML = headHtml("Not found") + emptyState("We couldn’t find that event."); return; }
    const today = new Date().toISOString().slice(0, 10);
    const past = (e.end || e.start) < today;
    const people = (e.peopleIds || []).map((x) => byId.get(x)).filter(Boolean);
    const photos = eventPhotos(e);
    const feat = e.featuredPhotoId ? (DATA.photos || []).find((p) => p.id === e.featuredPhotoId) : photos[0];
    const dateRange = e.end && e.end !== e.start ? `${fmtDate(e.start)} – ${fmtDate(e.end)}` : fmtDate(e.start);
    const itin = (e.itinerary || []).slice();
    const mapUrl = e.location?.coords?.length === 2
      ? `https://www.openstreetmap.org/?mlat=${e.location.coords[0]}&mlon=${e.location.coords[1]}#map=15/${e.location.coords[0]}/${e.location.coords[1]}`
      : (e.location?.address ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(e.location.address)}` : null);

    mount.innerHTML = `
      <a class="back-link" href="#/events">← All events</a>
      <div class="event-hero">
        ${feat ? `<img class="js-photo" src="${escAttr(feat.src)}" data-fallback="${escAttr(feat.title || e.title)}" alt="" style="width:100%;max-height:340px;object-fit:cover">` : ""}
        <div class="eh-banner">
          ${e.type ? `<div class="eh-type">${esc(e.type)}${past ? " · Past gathering" : " · Upcoming"}</div>` : ""}
          <h1>${esc(e.title)}</h1>
          <div class="eh-meta">
            <span>🗓️ <b>${esc(dateRange)}</b></span>
            ${e.location?.name ? `<span>📍 <b>${esc(e.location.name)}</b>${e.location.address ? " · " + esc(e.location.address) : ""}</span>` : ""}
            ${e.host ? `<span>👤 Host: <b>${esc(e.host)}</b></span>` : ""}
          </div>
        </div>
      </div>

      <div class="profile-grid">
        <div>
          ${e.description ? `<div class="panel"><h3><span class="ico">✦</span> ${past ? "About this gathering" : "Details"}</h3><p>${esc(e.description).replace(/\n/g, "<br>")}</p></div>` : ""}

          ${itin.length ? `<div class="panel"><h3><span class="ico">◷</span> Itinerary</h3>
            <div class="itinerary">${itin.map((it) => `
              <div class="itin-item">
                <div class="itin-time">${esc(it.time || "")}</div>
                <h4>${esc(it.title || "")}</h4>
                ${it.location ? `<div class="muted" style="font-size:.85rem">📍 ${esc(it.location)}</div>` : ""}
                ${it.description ? `<p>${esc(it.description)}</p>` : ""}
              </div>`).join("")}</div></div>` : ""}

          ${photos.length ? `<div class="panel"><h3><span class="ico">❖</span> Photos <span class="muted" style="font-size:.8rem;font-weight:400">(${photos.length})</span></h3>
            <div class="event-gallery">${photos.map((ph) => `<figure data-photo="${escAttr(ph.id)}">${photoImg(ph)}</figure>`).join("")}</div></div>` : ""}
        </div>

        <div>
          ${!past ? `<div class="panel">
            <h3><span class="ico">✿</span> Join us</h3>
            ${e.rsvpUrl ? `<a class="btn btn-primary" style="width:100%;justify-content:center" href="${escAttr(e.rsvpUrl)}" target="_blank" rel="noopener">RSVP</a>` : `<p class="muted">Watch this page for RSVP details.</p>`}
            ${mapUrl ? `<a class="btn btn-outline btn-sm" style="width:100%;justify-content:center;margin-top:8px" href="${escAttr(mapUrl)}" target="_blank" rel="noopener">📍 View on map</a>` : ""}
          </div>` : (mapUrl ? `<div class="panel"><h3><span class="ico">📍</span> Location</h3><a class="btn btn-outline btn-sm" style="width:100%;justify-content:center" href="${escAttr(mapUrl)}" target="_blank" rel="noopener">View on map</a></div>` : "")}

          <div class="panel"><h3><span class="ico">❦</span> ${people.length ? "Who was there" : "People"}</h3>
            ${people.length ? `<div class="relation-list">${people.map((p) => `
              <a href="#/person/${encodeURIComponent(p.id)}">${avatar(p, 42)}
                <span><div>${esc(displayName(p))}</div><div class="relation-role">${esc(p.profession || datesShort(p))}</div></span></a>`).join("")}</div>`
              : `<p class="muted">No attendees tagged yet.</p>`}
          </div>
        </div>
      </div>`;
    bindPhotoThumbs(mount);
  }
  function truncate(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; }

  // =======================================================================
  // VIEW: MAP  (Leaflet, lazy-loaded from CDN; degrades gracefully offline)
  // =======================================================================
  const MAP_LAYERS = {
    home:   { label: "Homes",   color: "#1c2c52" },
    event:  { label: "Events",  color: "#9d3b2c" },
    burial: { label: "Resting places", color: "#b28a3c" },
    photo:  { label: "Photos",  color: "#5b7a8c" },
  };
  function mapPoints() {
    const pts = [];
    (DATA.people || []).forEach((p) => {
      (p.addresses || []).forEach((a) => {
        if (a.coords && a.coords.length === 2)
          pts.push({ kind: "home", coords: a.coords, title: displayName(p), sub: [a.city, a.region].filter(Boolean).join(", "), link: p.id });
      });
      if (p.burialCoords && p.burialCoords.length === 2)
        pts.push({ kind: "burial", coords: p.burialCoords, title: displayName(p), sub: p.burialPlace, link: p.id });
    });
    (DATA.events || []).forEach((e) => {
      if (e.location?.coords?.length === 2)
        pts.push({ kind: "event", coords: e.location.coords, title: e.title, sub: e.location.name, eventId: e.id });
    });
    (DATA.photos || []).forEach((ph) => {
      if (ph.location?.coords?.length === 2)
        pts.push({ kind: "photo", coords: ph.location.coords, title: ph.title || "Photo", sub: fmtDate(ph.date), photo: ph });
    });
    return pts;
  }
  function viewMap(mount) {
    const pts = mapPoints();
    mount.innerHTML = headHtml("Map", "Where the family has lived, gathered, and rests") +
      `<div class="map-legend">${Object.entries(MAP_LAYERS).map(([k, v]) =>
        `<label><input type="checkbox" checked data-layer="${k}"><span class="map-dot" style="background:${v.color}"></span>${v.label}</label>`).join("")}</div>
       <div id="map"></div>`;
    if (!pts.length) { $("#map").outerHTML = `<div class="map-fallback">No mapped locations yet. Add coordinates to addresses, events, or burial places in manage.html.</div>`; return; }
    loadLeaflet().then(() => initMap(pts)).catch(() => {
      $("#map").outerHTML = `<div class="map-fallback">The map couldn’t load (you may be offline). It needs an internet connection for map tiles.</div>`;
    });
  }
  let leafletPromise = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(css);
      const s = document.createElement("script");
      s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    return leafletPromise;
  }
  function initMap(pts) {
    const map = L.map("map", { scrollWheelZoom: true });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18, attribution: "© OpenStreetMap contributors",
    }).addTo(map);
    const groups = {};
    Object.keys(MAP_LAYERS).forEach((k) => (groups[k] = L.layerGroup().addTo(map)));
    const all = [];
    pts.forEach((pt) => {
      const color = MAP_LAYERS[pt.kind].color;
      const marker = L.circleMarker(pt.coords, {
        radius: pt.kind === "photo" ? 7 : 8, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1,
      });
      if (pt.kind === "photo") {
        marker.bindPopup(`<div class="map-photo-pop"><img src="${escAttr(pt.photo.src)}" alt="" onerror="this.style.display='none'"><strong>${esc(pt.title)}</strong>${pt.sub ? "<br>" + esc(pt.sub) : ""}<br><a href="javascript:void 0" data-open-photo="${escAttr(pt.photo.id)}">Open photo →</a></div>`);
      } else {
        const link = pt.link ? `<br><a href="#/person/${encodeURIComponent(pt.link)}">View profile →</a>`
          : pt.eventId ? `<br><a href="#/event/${encodeURIComponent(pt.eventId)}">View event →</a>` : "";
        marker.bindPopup(`<strong>${esc(pt.title)}</strong>${pt.sub ? "<br>" + esc(pt.sub) : ""}${link}`);
      }
      marker.addTo(groups[pt.kind]);
      all.push(pt.coords);
    });
    // Open the lightbox when a photo popup link is clicked.
    map.on("popupopen", (ev) => {
      const a = ev.popup.getElement().querySelector("[data-open-photo]");
      if (a) a.addEventListener("click", () => {
        const ph = (DATA.photos || []).find((x) => x.id === a.dataset.openPhoto);
        if (ph) openLightbox(ph);
      });
    });
    map.fitBounds(all, { padding: [40, 40], maxZoom: 12 });
    $(".map-legend").addEventListener("change", (e) => {
      const k = e.target.dataset.layer; if (!k) return;
      e.target.checked ? groups[k].addTo(map) : map.removeLayer(groups[k]);
    });
  }

  // =======================================================================
  // VIEW: ABOUT
  // =======================================================================
  const DEFAULT_VALUES = [
    { icon: "🤝", title: "Family First", text: "We show up for one another — in celebration and in hardship. No one carries their burdens alone." },
    { icon: "📖", title: "Remembrance", text: "We honor those who came before us by keeping their stories, their names, and their lessons alive." },
    { icon: "🌱", title: "Growth", text: "Each generation builds on the last, reaching further while staying rooted in where we came from." },
    { icon: "🕊️", title: "Integrity", text: "We keep our word, treat others with dignity, and let our character be our legacy." },
  ];
  function topSurnames(n) {
    const counts = {};
    (DATA.people || []).forEach((p) => { if (p.lastName) counts[p.lastName] = (counts[p.lastName] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n || 3).map((e) => e[0]);
  }
  function viewAbout(mount) {
    const m = DATA.meta || {};
    const surnames = (m.surnames && m.surnames.length) ? m.surnames : topSurnames(3);
    const values = (m.values && m.values.length) ? m.values : DEFAULT_VALUES;
    const intro = m.aboutIntro || m.originStory ||
      "We are a family bound less by geography than by the values passed hand to hand across the generations. What began with a few has grown into many — scattered across cities and callings, yet gathered around the same enduring story.";
    const mission = m.mission ||
      "To preserve our history, celebrate our present, and prepare a foundation of love, faith, and opportunity for the generations still to come.";
    const legacy = m.legacy || "A family is a monument built not of stone, but of the lives it shapes.";
    mount.innerHTML = `
      <div class="about-hero">
        <span class="eyebrow">${esc(m.familyName || "Our Family")}</span>
        <h1>Our Story &amp; Legacy</h1>
        <div class="ornament"><span class="diamond"></span></div>
      </div>
      <p class="about-lede">${esc(intro).replace(/\n/g, "<br>")}</p>

      <div class="pillars">
        ${surnames.map((s) => `<div class="pillar"><div class="p-name">${esc(s)}</div><div class="p-label">Family</div></div>`).join("")}
      </div>

      <div class="section-label">Our Mission</div>
      <div class="panel"><p style="font-size:1.08rem;margin:0">${esc(mission).replace(/\n/g, "<br>")}</p></div>

      <div class="section-label">What We Value</div>
      <div class="values-grid">
        ${values.map((v) => `<div class="value-card"><div class="v-ico">${esc(v.icon || "✦")}</div><h3>${esc(v.title || "")}</h3><p>${esc(v.text || "")}</p></div>`).join("")}
      </div>

      <div class="legacy-quote">${esc(legacy)}</div>`;
  }

  // =======================================================================
  // VIEW: CONTACT / RESOURCES
  // =======================================================================
  const RES_ICONS = { whatsapp: "💬", chat: "💬", signal: "💬", link: "🔗", drive: "🗂️", photos: "🖼️", calendar: "📅", facebook: "📘", instagram: "📸", email: "✉️", website: "🌐" };
  function viewContact(mount) {
    const m = DATA.meta || {};
    const dc = m.dataContact || {};
    const resources = DATA.resources || [];
    mount.innerHTML = headHtml("Contact & Resources", "Stay connected — and help keep our records current", m.familyName || "") +
      `<div class="contact-grid">
        <div>
          <div class="panel">
            <h3><span class="ico">✎</span> Request a change or add someone</h3>
            <p>${esc(dc.note || "Spotted something out of date, missing, or incorrect? We’d love your help keeping the family record accurate. Reach out with corrections, new arrivals, updated addresses, or anything you’d like added.")}</p>
            ${(dc.name || dc.email) ? `<dl class="facts" style="margin-top:8px">
              ${dc.name ? `<dt>Keeper of records</dt><dd>${esc(dc.name)}</dd>` : ""}
              ${dc.email ? `<dt>Email</dt><dd><a href="mailto:${escAttr(dc.email)}">${esc(dc.email)}</a></dd>` : ""}
              ${dc.phone ? `<dt>Phone</dt><dd>${esc(dc.phone)}</dd>` : ""}
            </dl>` : ""}
            ${dc.email ? `<a class="btn btn-primary btn-sm" style="margin-top:14px" href="mailto:${escAttr(dc.email)}?subject=${encodeURIComponent("Family website update")}">✉️ Send an update</a>` : ""}
          </div>
          <div class="panel">
            <h3><span class="ico">🖼️</span> Contributing photos</h3>
            <p>${esc(m.photoNote || "Have old photographs to share? Scan them at the highest quality you can and send them along with names, dates, and places if you know them — every detail helps future generations.")}</p>
          </div>
        </div>
        <div>
          <div class="section-label" style="margin-top:0">Group Chats &amp; Links</div>
          ${resources.length ? resources.map(resourceCard).join("") : emptyState("No shared links yet. Add group chats and resources in manage.html.")}
        </div>
      </div>`;
    mount.addEventListener("click", (e) => {
      const b = e.target.closest("[data-qr]");
      if (b) openQr(b.dataset.qr, b.dataset.qrLabel);
    });
  }
  function resourceCard(r) {
    const cls = (r.type === "whatsapp") ? "wa" : "";
    return `<div class="resource-card ${cls}">
      <div class="r-ico">${RES_ICONS[r.type] || "🔗"}</div>
      <div class="r-body">
        <h3>${esc(r.label || "Resource")}</h3>
        ${r.description ? `<p>${esc(r.description)}</p>` : ""}
      </div>
      <div class="r-actions">
        ${r.url ? `<a class="btn btn-sm btn-primary" href="${escAttr(r.url)}" target="_blank" rel="noopener">Open</a>` : ""}
        ${r.url ? `<button class="btn btn-sm btn-outline" data-qr="${escAttr(r.url)}" data-qr-label="${escAttr(r.label || "Scan to join")}">QR</button>` : ""}
      </div>
    </div>`;
  }
  // NOTE: QR images are generated by the external service api.qrserver.com.
  // The URL you encode (a shareable invite link) is sent to that service.
  // To keep it fully offline/private, drop in a local QR library and set
  // window.makeQR = (url, size) => "<data-uri>";  and this will use it.
  function openQr(url, label) {
    let modal = $("#qrModal");
    if (!modal) { modal = document.createElement("div"); modal.id = "qrModal"; modal.className = "qr-modal"; document.body.appendChild(modal); }
    const src = window.makeQR ? window.makeQR(url, 240)
      : "https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=" + encodeURIComponent(url);
    modal.innerHTML = `<div class="qr-card">
      <h3 style="margin-top:0">${esc(label || "Scan to join")}</h3>
      <img src="${escAttr(src)}" alt="QR code" width="240" height="240">
      <p class="muted" style="font-size:.8rem;word-break:break-all;margin:10px 0 14px">${esc(url)}</p>
      <button class="btn btn-sm" id="qrClose">Close</button>
    </div>`;
    modal.classList.add("open");
    modal.onclick = (e) => { if (e.target === modal || e.target.id === "qrClose") modal.classList.remove("open"); };
  }

  // =======================================================================
  // SEARCH
  // =======================================================================
  function initSearch() {
    const box = $("#searchInput");
    const results = $("#searchResults");
    if (!box) return;
    const close = () => { results.classList.add("hidden"); };
    box.addEventListener("input", () => {
      const q = box.value.trim().toLowerCase();
      if (!q) return close();
      const hits = (DATA.people || []).filter((p) =>
        (displayName(p) + " " + (p.maidenName || "") + " " + (p.profession || "")).toLowerCase().includes(q)
      ).slice(0, 8);
      results.innerHTML = hits.length ? hits.map((p) =>
        `<a href="#/person/${encodeURIComponent(p.id)}">${avatar(p, 34)}<span><div>${esc(displayName(p))}</div><div class="relation-role">${esc(p.profession || datesShort(p))}</div></span></a>`).join("")
        : `<div class="muted" style="padding:10px">No matches.</div>`;
      results.classList.remove("hidden");
    });
    box.addEventListener("focus", () => { if (box.value.trim()) results.classList.remove("hidden"); });
    results.addEventListener("click", (e) => { if (e.target.closest("a")) { close(); box.value = ""; } });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search-box")) close();
    });
  }

  // =======================================================================
  // MISC
  // =======================================================================
  function emptyState(msg) {
    return `<div class="empty-state"><div class="es-ico">📭</div><p>${esc(msg)}</p></div>`;
  }

  // Global image-error handling: avatars fall back to initials, photos to a card.
  document.addEventListener("error", (e) => {
    const t = e.target;
    if (t.tagName !== "IMG") return;
    if (t.classList.contains("js-avimg")) { t.remove(); }
    else if (t.classList.contains("js-photo")) {
      const fb = document.createElement("div");
      fb.className = "ph-fallback";
      fb.textContent = t.dataset.fallback || "Photo";
      if (t.dataset.photo) { fb.dataset.photo = t.dataset.photo; fb.style.cursor = "pointer";
        fb.addEventListener("click", () => {
          const ph = (DATA.photos || []).find((x) => x.id === t.dataset.photo);
          if (ph) openLightbox(ph);
        }); }
      t.replaceWith(fb);
    }
  }, true);

  // Boot
  document.addEventListener("DOMContentLoaded", () => {
    initGate();
  });

  // Expose a couple things for debugging / manage integration
  window.FamilyApp = { boot };
})();
