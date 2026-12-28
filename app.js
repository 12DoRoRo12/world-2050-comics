(function () {
  "use strict";

  var PAGE = 24;                                   // cards per "load more"
  var comics = (window.COMICS || []).slice().sort(function (a, b) {
    return a.name.localeCompare(b.name, "ka");
  });

  var grid = document.getElementById("grid");
  var empty = document.getElementById("empty");
  var statusEl = document.getElementById("status");
  var moreBtn = document.getElementById("more");
  var filtersEl = document.getElementById("filters");
  var searchEl = document.getElementById("search");

  var dlg = document.getElementById("reader");
  var frame = document.getElementById("frame");
  var rTitle = document.getElementById("reader-title");
  var rSub = document.getElementById("reader-sub");
  var openNew = document.getElementById("open-new");
  var download = document.getElementById("download");

  var activeGroup = "";
  var query = "";
  var visible = comics;
  var shown = 0;
  var currentIdx = -1;

  document.getElementById("year").textContent = new Date().getFullYear();
  document.getElementById("total-count").textContent = comics.length;

  var palettes = [
    ["#7a5cff", "#35e0ff"], ["#ff4fa3", "#ffb347"], ["#12a4b8", "#5b2d9e"],
    ["#ff7a59", "#7a5cff"], ["#2dd4a7", "#2b3a8f"], ["#ffd23f", "#d6336c"]
  ];
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function norm(s) { return (s || "").toLowerCase(); }
  function pagesText(n) { return n ? n + " გვერდი" : ""; }

  /* ---------- class filters (only if PDFs are in class sub-folders) ---------- */
  var groups = [];
  comics.forEach(function (c) { if (c.group && groups.indexOf(c.group) < 0) groups.push(c.group); });
  groups.sort(function (a, b) { return a.localeCompare(b, "ka"); });
  if (groups.length > 1) {
    ["" ].concat(groups).forEach(function (g) {
      var b = el("button", "chip", g || "ყველა");
      b.type = "button";
      b.setAttribute("aria-pressed", g === activeGroup ? "true" : "false");
      b.addEventListener("click", function () {
        activeGroup = g;
        Array.prototype.forEach.call(filtersEl.children, function (x) {
          x.setAttribute("aria-pressed", x === b ? "true" : "false");
        });
        applyFilter();
      });
      filtersEl.appendChild(b);
    });
  } else {
    filtersEl.hidden = true;
  }

  var t;
  searchEl.addEventListener("input", function () {
    clearTimeout(t);
    t = setTimeout(function () { query = norm(searchEl.value.trim()); applyFilter(); }, 120);
  });

  /* ---------- grid ---------- */
  function applyFilter() {
    visible = comics.filter(function (c) {
      var okGroup = !activeGroup || c.group === activeGroup;
      return okGroup && (!query || norm(c.name + " " + (c.title || "")).indexOf(query) >= 0);
    });
    grid.textContent = "";
    shown = 0;
    empty.hidden = visible.length > 0;
    renderMore();
  }

  function renderMore() {
    var end = Math.min(shown + PAGE, visible.length);
    var frag = document.createDocumentFragment();
    for (var i = shown; i < end; i++) frag.appendChild(makeCard(visible[i], i, i - shown));
    grid.appendChild(frag);
    shown = end;
    moreBtn.hidden = shown >= visible.length;
    moreBtn.textContent = "კიდევ ჩატვირთე (" + (visible.length - shown) + ") ↓";
    statusEl.textContent = visible.length === comics.length
      ? "ნაჩვენებია " + shown + " / " + visible.length
      : "ნაპოვნია " + visible.length + " კომიქსი · ნაჩვენებია " + shown;
  }
  moreBtn.addEventListener("click", renderMore);

  function makeCard(c, idx, n) {
    var card = el("button", "card");
    card.type = "button";
    card.style.animationDelay = Math.min(n * 60, 600) + "ms";
    card.setAttribute("aria-label", "წაიკითხე კომიქსი: " + c.name);

    var cover = el("div", "cover");
    var pal = palettes[idx % palettes.length];
    cover.style.setProperty("--c1", pal[0]);
    cover.style.setProperty("--c2", pal[1]);
    if (c.thumb) {
      var img = new Image();
      img.src = c.thumb; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
      img.addEventListener("error", function () { img.remove(); cover.insertBefore(el("span", "fallback", "2050"), cover.firstChild); });
      cover.appendChild(img);
    } else {
      cover.appendChild(el("span", "fallback", "2050"));
    }
    if (c.group) cover.appendChild(el("span", "badge", c.group));
    cover.appendChild(el("span", "read", "წაკითხვა ▸"));
    card.appendChild(cover);

    var info = el("div", "info");
    info.appendChild(el("h3", null, c.name));
    if (c.title) info.appendChild(el("p", "en", c.title));
    var pt = pagesText(c.pages);
    if (pt) info.appendChild(el("p", "blurb", pt));
    card.appendChild(info);

    card.addEventListener("click", function () { openReader(c); });
    return card;
  }

  /* ---------- reader (PDF.js: works the same on phones and desktops) ---------- */
  var pagesEl = document.getElementById("pages");
  var rdStatus = document.getElementById("rd-status");
  var pdfjs = null, pdfjsFailed = false, doc = null, token = 0, zoom = 1, ticking = false;
  var pgs = [];                                    // {el, page, w, h, canvas, task, state}
  var ZOOMS = [1, 1.5, 2, 3];

  function loadPdfjs() {
    if (pdfjs) return Promise.resolve(pdfjs);
    if (pdfjsFailed) return Promise.reject(new Error("pdfjs"));
    return import("./assets/pdfjs/pdf.min.mjs").then(function (m) {
      m.GlobalWorkerOptions.workerSrc = new URL("./assets/pdfjs/pdf.worker.min.mjs", location.href).href;
      pdfjs = m; return m;
    }).catch(function (e) { pdfjsFailed = true; throw e; });
  }
  function setStatus(t) { rdStatus.textContent = t || ""; rdStatus.hidden = !t; }
  function clearPages() {
    pgs.forEach(function (p) { if (p.task) { try { p.task.cancel(); } catch (e) {} } });
    pgs = [];
    if (doc) { try { doc.destroy(); } catch (e) {} doc = null; }
    pagesEl.textContent = "";
    pagesEl.scrollTop = 0;
    pagesEl.hidden = false;
    frame.hidden = true;
    frame.src = "about:blank";
    zoom = 1;
  }
  function showFallback(src) {            // no PDF.js (e.g. opened from a local file): use the browser's own viewer
    pagesEl.hidden = true;
    frame.hidden = false;
    frame.src = src + "#view=FitH";
    setStatus("ვერ ხედავ კომიქსს? დააჭირე „გახსნა ↗“ — ახალ ტაბში გაიხსნება.");
  }
  function layout() {
    var cw = Math.max(200, pagesEl.clientWidth - 24);
    var width = Math.min(cw, 1000) * zoom;
    pgs.forEach(function (p) {
      p.el.style.width = width + "px";
      p.el.style.height = Math.round(width * p.h / p.w) + "px";
    });
  }
  function release(p) {
    if (p.task) { try { p.task.cancel(); } catch (e) {} p.task = null; }
    if (p.canvas) { p.canvas.width = 0; p.canvas.remove(); p.canvas = null; }
    p.state = "";
  }
  function render(p, my) {
    p.state = "busy";
    var width = parseFloat(p.el.style.width) || 600;
    var vp1 = p.page.getViewport({ scale: width / p.w });
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    while (vp1.width * vp1.height * dpr * dpr > 12e6) dpr *= 0.85;      // keep phones' memory safe
    var vp = p.page.getViewport({ scale: (width / p.w) * dpr });
    var cvs = document.createElement("canvas");
    cvs.width = Math.floor(vp.width); cvs.height = Math.floor(vp.height);
    p.canvas = cvs;
    p.task = p.page.render({ canvasContext: cvs.getContext("2d"), viewport: vp });
    p.task.promise.then(function () {
      if (my !== token || p.state !== "busy") return;
      p.el.appendChild(cvs); p.state = "done"; p.task = null;
    }).catch(function () { if (p.state === "busy") release(p); });
  }
  function update() {
    ticking = false;
    if (!pgs.length) return;
    var top = pagesEl.scrollTop, h = pagesEl.clientHeight, margin = h * 1.5, mid = top + h / 2, cur = 1;
    pgs.forEach(function (p, i) {
      var y = p.el.offsetTop, b = y + p.el.offsetHeight;
      if (y <= mid) cur = i + 1;
      if (b > top - margin && y < top + h + margin) { if (!p.state) render(p, token); }
      else if (p.state) release(p);
    });
    setStatus("გვერდი " + cur + " / " + pgs.length);
  }
  function schedule() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }
  function setZoom(z) {
    if (!pgs.length) return;
    var ratio = pagesEl.scrollHeight ? pagesEl.scrollTop / pagesEl.scrollHeight : 0;
    zoom = z;
    pgs.forEach(release);
    layout();
    pagesEl.scrollTop = ratio * pagesEl.scrollHeight;
    schedule();
  }
  pagesEl.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", function () { if (dlg.open && pgs.length) { pgs.forEach(release); layout(); schedule(); } });
  document.getElementById("zoom-in").addEventListener("click", function () {
    var i = ZOOMS.indexOf(zoom); setZoom(ZOOMS[Math.min(ZOOMS.length - 1, i + 1)]);
  });
  document.getElementById("zoom-out").addEventListener("click", function () {
    var i = ZOOMS.indexOf(zoom); setZoom(ZOOMS[Math.max(0, i - 1)]);
  });

  function loadDoc(src, my) {
    setStatus("იტვირთება…");
    loadPdfjs().then(function (m) {
      return m.getDocument({ url: new URL(src, location.href).href }).promise;
    }).then(function (d) {
      if (my !== token) { d.destroy(); return; }
      doc = d;
      var jobs = [];
      for (var i = 1; i <= d.numPages; i++) jobs.push(d.getPage(i));
      return Promise.all(jobs).then(function (pages) {
        if (my !== token) return;
        pages.forEach(function (page) {
          var vp = page.getViewport({ scale: 1 });
          var el = document.createElement("div");
          el.className = "pg";
          pagesEl.appendChild(el);
          pgs.push({ el: el, page: page, w: vp.width, h: vp.height, canvas: null, task: null, state: "" });
        });
        layout(); update();
      });
    }).catch(function () { if (my === token) showFallback(src); });
  }

  function openReader(c) {
    currentIdx = visible.indexOf(c);
    if (currentIdx < 0) { visible = comics; currentIdx = comics.indexOf(c); }
    var src = encodeURI(c.file);
    rTitle.textContent = c.name;
    rSub.textContent = [c.title, c.group, pagesText(c.pages)].filter(Boolean).join(" · ");
    openNew.href = src;
    download.href = src;
    download.setAttribute("download", c.name + ".pdf");
    var my = ++token;
    clearPages();
    if (!dlg.open) dlg.showModal();
    loadDoc(src, my);
    try { history.replaceState(null, "", "#read-" + c.id); } catch (e) {}
  }
  function step(d) {
    if (!visible.length) return;
    currentIdx = (currentIdx + d + visible.length) % visible.length;
    openReader(visible[currentIdx]);
  }
  function closeReader() { if (dlg.open) dlg.close(); }
  dlg.addEventListener("close", function () {
    token++; clearPages(); setStatus("");
    try { history.replaceState(null, "", location.pathname + "#gallery"); } catch (e) {}
  });
  dlg.addEventListener("click", function (e) { if (e.target === dlg) closeReader(); });
  document.getElementById("close").addEventListener("click", closeReader);
  document.getElementById("prev").addEventListener("click", function () { step(-1); });
  document.getElementById("next").addEventListener("click", function () { step(1); });
  document.addEventListener("keydown", function (e) {
    if (!dlg.open) return;
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
  });
  document.getElementById("shuffle").addEventListener("click", function () {
    var pool = visible.length ? visible : comics;
    openReader(pool[Math.floor(Math.random() * pool.length)]);
  });

  /* ---------- start ---------- */
  applyFilter();
  var m = /^#read-([0-9a-f]+)$/.exec(location.hash);
  if (m) {
    var hit = comics.filter(function (c) { return c.id === m[1]; })[0];
    if (hit) openReader(hit);
  }

  /* ---------- starfield ---------- */
  var cv = document.getElementById("stars");
  var ctx = cv.getContext("2d");
  var stars = [], W, H;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function resize() {
    W = cv.width = innerWidth; H = cv.height = innerHeight;
    stars = [];
    var n = Math.round(W * H / 9000);
    for (var i = 0; i < n; i++) {
      stars.push({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 1.4 + .2,
        a: Math.random() * Math.PI * 2, s: Math.random() * .02 + .005 });
    }
    if (reduce) drawOnce();
  }
  function drawOnce() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      ctx.globalAlpha = .35 + .65 * Math.abs(Math.sin(s.a));
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function loop() {
    for (var i = 0; i < stars.length; i++) stars[i].a += stars[i].s;
    drawOnce();
    requestAnimationFrame(loop);
  }
  addEventListener("resize", resize);
  resize();
  if (!reduce) loop();
})();
