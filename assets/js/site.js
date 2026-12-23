/* Homepage behaviour (index.html): navigation, lensing toy, image slider,
   cluster gallery, papers.
   Content lives in assets/data/: clusters.json, mc2_downloads.json, publications.json. */
(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  /* ── Navigation ─────────────────────────────────────────── */

  const nav = $(".site-nav");
  const navLinks = $(".nav-links");
  const navToggle = $(".nav-toggle");

  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 24);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  navToggle.addEventListener("click", () => {
    const open = navLinks.classList.toggle("open");
    navToggle.setAttribute("aria-expanded", String(open));
  });
  navLinks.addEventListener("click", (e) => {
    if (e.target.closest("a")) {
      navLinks.classList.remove("open");
      navToggle.setAttribute("aria-expanded", "false");
    }
  });

  // Highlight the nav link of the section being read.
  const sectionLinks = new Map(
    $$('.nav-links a[href^="#"]').map((a) => [a.getAttribute("href").slice(1), a])
  );
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          sectionLinks.forEach((a) => a.classList.remove("active"));
          const link = sectionLinks.get(entry.target.id);
          if (link) link.classList.add("active");
        });
      },
      { rootMargin: "-45% 0px -50% 0px" }
    );
    sectionLinks.forEach((_, id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
  }

  /* ── Lensing toy ────────────────────────────────────────────
     Background galaxies are drawn through an NFW lens. Working in units of the
     cluster's scale radius, an image at radius x comes from a source at
         y = x - alpha(x),   alpha(x) = A g(x) / x,
         g(x) = ln(x/2) + arccosh(1/x)/sqrt(1 - x^2)   (arccos and sqrt(x^2 - 1) for x > 1).
     That equation cannot be inverted with a formula, so the three image branches
     are solved once, into tables, when the page loads:
       1. the main image, outside the Einstein radius x_t, on the source's side;
       2. the counter-image, between the radial critical curve x_r and x_t, on the far side;
       3. the central image, inside x_r, on the far side.
     Branches 2 and 3 exist only for sources inside the radial caustic (y < y_r),
     and merge into a radial arc as the source crosses it.
     One green galaxy in the middle of the field is traced in the second panel,
     a 3D view of its light passing the cluster on the way to the telescope. */

  (function lensToy() {
    const canvas = $("#lensCanvas");
    if (!canvas) return;
    const frame = canvas.closest(".lens-frame");
    const ctx = canvas.getContext("2d");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const COLORS = ["#ffd9a0", "#ffc27a", "#ffffff", "#cfe2ff", "#9fc8ff", "#ff9d7a", "#c3b2ff"];
    const galaxies = Array.from({ length: 460 }, () => ({
      x: rnd() * 1.3 - 0.15,
      y: rnd() * 1.3 - 0.15,
      r: 1.6 + rnd() * rnd() * 6.5,
      q: 0.4 + rnd() * 0.6,
      rot: rnd() * Math.PI,
      color: COLORS[Math.floor(rnd() * COLORS.length)],
      alpha: 0.4 + rnd() * 0.55
    }));

    // Lens strength A = 4 * kappa_s. With 5 the Einstein radius is about 1.5 scale radii: more
    // concentrated than a typical cluster, chosen so that the deflection visibly falls off across
    // this small field. A realistic massive cluster is nearer 1.6 (Einstein radius 0.4 scale radii),
    // for which the deflection stays nearly flat out to the edge of the field.
    const NFW_STRENGTH = 5;
    const nfw = (function buildLens(A) {
      const g = (x) => {
        if (Math.abs(x - 1) < 1e-6) return Math.log(0.5) + 1;
        return Math.log(x / 2) + (x < 1 ? Math.acosh(1 / x) / Math.sqrt(1 - x * x) : Math.acos(1 / x) / Math.sqrt(x * x - 1));
      };
      const alpha = (x) => (A * g(x)) / x;
      const source = (x) => x - alpha(x);            // lens equation: where the source of an image at x is
      // root of source(x) = target on [lo, hi], for source() rising (dir = 1) or falling (dir = -1) there
      const solve = (target, lo, hi, dir) => {
        for (let k = 0; k < 46; k++) {
          const mid = 0.5 * (lo + hi);
          if ((source(mid) - target) * dir < 0) lo = mid; else hi = mid;
        }
        return 0.5 * (lo + hi);
      };
      const xT = solve(0, 1e-4, 60, 1);              // tangential critical curve = Einstein radius
      let a = 1e-6, b = xT;                          // radial critical curve: where source() is lowest
      const gr = (Math.sqrt(5) - 1) / 2;
      for (let k = 0; k < 80; k++) {
        const c = b - gr * (b - a), d = a + gr * (b - a);
        if (source(c) < source(d)) b = d; else a = c;
      }
      const xR = 0.5 * (a + b), yR = -source(xR);    // yR: radius of the radial caustic

      const Y_MAX = 26, M1 = 6500, M2 = 800, U = Math.sqrt(yR);
      const t1 = new Float64Array(M1 + 1), t2 = new Float64Array(M2 + 1), t3 = new Float64Array(M2 + 1);
      for (let i = 0; i <= M1; i++) t1[i] = solve((Y_MAX * i) / M1, xT, Y_MAX + 4 * A + 4, 1);
      // Branches 2 and 3 meet at the caustic with a square-root fold, so they are
      // tabulated against u = sqrt(yR - y), in which both are smooth.
      for (let i = 0; i <= M2; i++) {
        const y = yR - ((U * i) / M2) ** 2;
        t2[i] = solve(-y, xR, xT, 1);
        t3[i] = solve(-y, 1e-9, xR, -1);
      }
      const lerp = (t, f) => {
        const i = Math.min(t.length - 2, Math.floor(f));
        return t[i] + (t[i + 1] - t[i]) * (f - i);
      };
      return {
        xT, xR, yR,
        main: (y) => (y >= Y_MAX ? y + alpha(y) : lerp(t1, (y / Y_MAX) * M1)),
        counter: (y) => lerp(t2, (Math.sqrt(Math.max(0, yR - y)) / U) * M2),
        central: (y) => lerp(t3, (Math.sqrt(Math.max(0, yR - y)) / U) * M2)
      };
    })(NFW_STRENGTH);

    // The traced galaxy: fixed in the middle of the field, drawn in green so it stands out from the rest.
    const target = { x: 0.5, y: 0.5, r: 8, q: 0.72, rot: 0.5, color: "#5fe38c", alpha: 1, target: true };
    galaxies.push(target);
    let targetShapes = [];   // its lensed images, as drawn on the sky
    let targetRing = false;

    let W = 0, H = 0, dpr = 1, E = 60, S = 150;   // E: Einstein radius, S: scale radius, both in pixels
    const lens = { x: 0.5, y: 0.5 };
    let used = false, visible = false, queued = false;

    // Fill a list of shapes (each a set of closed outlines), optionally through a projection.
    const fillShapes = (c, shapes, toXY) => {
      shapes.forEach((shape) => {
        c.beginPath();
        shape.paths.forEach((pts) => {
          for (let i = 0; i < pts.length; i += 2) {
            const [x, y] = toXY ? toXY(pts[i], pts[i + 1]) : [pts[i], pts[i + 1]];
            if (i) c.lineTo(x, y); else c.moveTo(x, y);
          }
          c.closePath();
        });
        c.fill(shape.evenodd ? "evenodd" : "nonzero");
      });
    };

    function draw() {
      queued = false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const lx = lens.x * W, ly = lens.y * H;
      const N = 18;

      const caustic = nfw.yR * S;   // radius of the radial caustic, in pixels

      galaxies.forEach((g) => {
        const cx = g.x * W, cy = g.y * H, cos = Math.cos(g.rot), sin = Math.sin(g.rot);

        // The galaxy's outline, relative to the lens.
        const outline = [];
        for (let k = 0; k < N; k++) {
          const phi = (k / N) * Math.PI * 2;
          const ex = g.r * Math.cos(phi), ey = g.r * g.q * Math.sin(phi);
          outline.push([cx + ex * cos - ey * sin - lx, cy + ex * sin + ey * cos - ly]);
        }
        // An edge that passes close to the lens sweeps a large angle around it, so such
        // edges are subdivided to follow the arc.
        const pts = [];
        for (let k = 0; k < N; k++) {
          const [ax, ay] = outline[k], [bx, by] = outline[(k + 1) % N];
          const swept = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
          const steps = Math.max(1, Math.ceil(swept / 0.06));
          for (let i = 0; i < steps; i++) {
            const px = ax + ((bx - ax) * i) / steps, py = ay + ((by - ay) * i) / steps;
            pts.push([px, py, Math.hypot(px, py) || 0.001]);
          }
        }

        // Image of one outline point on a given branch (the far-side branches flip the sign).
        const image = ([px, py, r], branch) => {
          const k = branch === "main" ? (nfw.main(r / S) * S) / r : (-nfw[branch](r / S) * S) / r;
          return [lx + px * k, ly + py * k];
        };
        const along = (list, branch) => {
          const out = [];
          list.forEach((p) => out.push(...image(p, branch)));
          return out;
        };

        const main = along(pts, "main");
        const inside = pts.map((p) => p[2] < caustic);
        // Is the lens directly in front of this galaxy? Then the main and counter images
        // join into an Einstein ring, with the central image as a spot in its middle.
        const u = -(cx - lx) * cos - (cy - ly) * sin, v = (cx - lx) * sin - (cy - ly) * cos;
        const ring = (u / g.r) ** 2 + (v / (g.r * g.q)) ** 2 < 1 && inside.every(Boolean);

        let shapes;
        if (ring) {
          shapes = [{ paths: [main, along(pts, "counter")], evenodd: true }, { paths: [along(pts, "central")] }];
        } else if (inside.every(Boolean)) {
          shapes = [{ paths: [main] }, { paths: [along(pts, "counter")] }, { paths: [along(pts, "central")] }];
        } else if (!inside.some(Boolean)) {
          shapes = [{ paths: [main] }];
        } else {
          // The galaxy straddles the radial caustic. For each stretch of outline inside it, the
          // counter and central images join along the radial critical curve into one radial arc.
          shapes = [{ paths: [main] }];
          const n = pts.length, start = inside.indexOf(false);
          const fold = (pOut, pIn) => {            // image of the point where the outline crosses the caustic
            const t = (caustic - pOut[2]) / (pIn[2] - pOut[2] || 1);
            const x = pOut[0] + t * (pIn[0] - pOut[0]), y = pOut[1] + t * (pIn[1] - pOut[1]), r = Math.hypot(x, y) || 0.001;
            return [lx - (x / r) * nfw.xR * S, ly - (y / r) * nfw.xR * S];
          };
          for (let k = 1; k <= n; k++) {
            const i = (start + k) % n;
            if (!inside[i] || inside[(i - 1 + n) % n]) continue;      // i starts a stretch
            const run = [];
            let j = i;
            while (inside[j]) { run.push(pts[j]); j = (j + 1) % n; }
            const first = fold(pts[(i - 1 + n) % n], pts[i]), last = fold(pts[j], pts[(j - 1 + n) % n]);
            shapes.push({ paths: [[...first, ...along(run, "counter"), ...last, ...along(run.slice().reverse(), "central")]] });
          }
        }

        if (g.target) {
          targetShapes = shapes;
          targetRing = ring;
        }
        ctx.globalAlpha = g.alpha;
        ctx.fillStyle = g.color;
        fillShapes(ctx, shapes);
      });

      // where the green galaxy really is (dashed), as opposed to where its light arrives from
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = "#5fe38c";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(target.x * W, target.y * H, target.r + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // the lens: a single brightest cluster galaxy (BCG), a bright core in a diffuse envelope
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(-0.45);
      ctx.scale(1, 0.72);
      const R = E * 0.62;
      const bcg = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      bcg.addColorStop(0, "rgba(255, 240, 210, 1)");
      bcg.addColorStop(0.1, "rgba(255, 222, 170, 0.9)");
      bcg.addColorStop(0.35, "rgba(255, 200, 135, 0.3)");
      bcg.addColorStop(1, "rgba(255, 190, 120, 0)");
      ctx.fillStyle = bcg;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 1;
      drawRays();
    }

    /* ── 3D view: the green galaxy's light, traced past the cluster to the telescope ──
       Sky positions are angles, so a point at angle t and distance z sits at t*z:
       the telescope is the apex (z = 0), the cluster's plane is at z = ZL and the
       background galaxies' plane at z = 1. */
    const ray = $("#rayCanvas");
    const rctx = ray ? ray.getContext("2d") : null;
    let RW = 0, RH = 0;
    const view = { yaw: -0.98, pitch: 0.3 };
    const ZL = 0.46, DEPTH = 2.3, WIDTH = 1.55;
    const TRACE = "#5fe38c";

    function drawRays() {
      if (!rctx || !RW) return;
      const aspect = H / W;
      const sinY = Math.sin(view.yaw), cosY = Math.cos(view.yaw), sinP = Math.sin(view.pitch), cosP = Math.cos(view.pitch);
      // sky pixel + distance -> rotated scene coordinates (before fitting to the canvas)
      const rot = (px, py, z) => {
        const X = ((px - W / 2) / W) * z * WIDTH, Y = ((py - H / 2) / W) * z * WIDTH, Z = (z - 0.5) * DEPTH;
        const x1 = X * cosY + Z * sinY, z1 = -X * sinY + Z * cosY;
        return [x1, Y * cosP - z1 * sinP];
      };
      const corners = (z) => [[0, 0], [W, 0], [W, H], [0, H]].map(([x, y]) => rot(x, y, z));
      const far = corners(1), mid = corners(ZL), apex = rot(W / 2, H / 2, 0);
      const all = far.concat(mid, [apex]);
      const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const pad = 34;
      const k = Math.min((RW - 2 * pad) / (maxX - minX), (RH - 2 * pad - 14) / (maxY - minY));
      const ox = (RW - k * (maxX - minX)) / 2 - k * minX, oy = (RH - k * (maxY - minY)) / 2 - k * minY + 6;
      const fit = ([x, y]) => [ox + k * x, oy + k * y];
      const P = (px, py, z) => fit(rot(px, py, z));
      const path = (pts, close) => {
        rctx.beginPath();
        pts.forEach(([x, y], i) => (i ? rctx.lineTo(x, y) : rctx.moveTo(x, y)));
        if (close) rctx.closePath();
      };
      const label = (text, [x, y], dx, dy, align) => {
        rctx.font = "500 12px Inter, system-ui, sans-serif";
        rctx.textAlign = align || "left";
        rctx.fillStyle = "rgba(238, 242, 248, 0.82)";
        rctx.fillText(text, x + dx, y + dy);
      };

      rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rctx.clearRect(0, 0, RW, RH);
      rctx.lineJoin = "round";
      const O = fit(apex), F = far.map(fit), M = mid.map(fit);
      const lx = lens.x * W, ly = lens.y * H, tx = target.x * W, ty = target.y * H;

      // field of view, and the plane of the background galaxies
      rctx.strokeStyle = "rgba(150, 180, 230, 0.16)";
      rctx.lineWidth = 1;
      F.forEach((c) => { path([O, c]); rctx.stroke(); });
      path(F, true);
      rctx.fillStyle = "rgba(150, 180, 230, 0.05)";
      rctx.fill();
      rctx.strokeStyle = "rgba(150, 180, 230, 0.35)";
      rctx.stroke();
      rctx.fillStyle = "rgba(220, 230, 255, 0.5)";
      galaxies.forEach((g, i) => {
        if (g.target || i % 3 || g.x < 0.02 || g.x > 0.98 || g.y < 0.02 || g.y > 0.98) return;
        const [x, y] = P(g.x * W, g.y * H, 1);
        rctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      });

      // where the green galaxy is, and where it appears to be (its lensed images)
      const SRC = P(tx, ty, 1);
      rctx.strokeStyle = TRACE;
      rctx.setLineDash([3, 3]);
      rctx.beginPath();
      rctx.arc(SRC[0], SRC[1], 5, 0, Math.PI * 2);
      rctx.stroke();
      rctx.setLineDash([]);
      rctx.fillStyle = TRACE;
      fillShapes(rctx, targetShapes, (x, y) => P(x, y, 1));

      // the directions the light arrives from: one per image, or a full cone for a ring
      const bx = tx - lx, by = ty - ly, r = Math.hypot(bx, by) || 0.001;
      const images = [];
      if (targetRing) {
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          images.push([lx + E * Math.cos(a), ly + E * Math.sin(a)]);
        }
        images.push([lx, ly]);                       // the central image, straight through the middle
      } else {
        const at = (x) => [lx + (bx / r) * x * S, ly + (by / r) * x * S];
        images.push(at(nfw.main(r / S)));
        if (r < nfw.yR * S) images.push(at(-nfw.counter(r / S)), at(-nfw.central(r / S)));
      }
      const bends = images.map(([ix, iy]) => ({ at: P(ix, iy, ZL), seen: P(ix, iy, 1) }));

      // far half of each ray (galaxy -> cluster plane), and the dotted line of sight to where it appears
      rctx.lineWidth = targetRing ? 1 : 1.8;
      bends.forEach((b) => {
        rctx.strokeStyle = "rgba(95, 227, 140, 0.55)";
        rctx.setLineDash([2, 5]);
        path([b.at, b.seen]);
        rctx.stroke();
        rctx.setLineDash([]);
        rctx.strokeStyle = TRACE;
        path([SRC, b.at]);
        rctx.stroke();
      });
      // the straight path the light would take with no cluster in the way
      rctx.strokeStyle = "rgba(200, 210, 230, 0.4)";
      rctx.lineWidth = 1;
      rctx.setLineDash([6, 5]);
      path([SRC, O]);
      rctx.stroke();
      rctx.setLineDash([]);

      // the cluster's plane and the cluster
      path(M, true);
      rctx.fillStyle = "rgba(143, 208, 255, 0.06)";
      rctx.fill();
      rctx.strokeStyle = "rgba(143, 208, 255, 0.4)";
      rctx.stroke();
      const L = P(lx, ly, ZL);
      const R = Math.max(10, (E / W) * ZL * WIDTH * k * 0.75);
      const glow = rctx.createRadialGradient(L[0], L[1], 0, L[0], L[1], R);
      glow.addColorStop(0, "rgba(255, 240, 210, 1)");
      glow.addColorStop(0.15, "rgba(255, 222, 170, 0.85)");
      glow.addColorStop(0.45, "rgba(255, 200, 135, 0.28)");
      glow.addColorStop(1, "rgba(255, 190, 120, 0)");
      rctx.fillStyle = glow;
      rctx.beginPath();
      rctx.arc(L[0], L[1], R, 0, Math.PI * 2);
      rctx.fill();

      // near half of each ray (cluster plane -> telescope)
      rctx.strokeStyle = TRACE;
      rctx.lineWidth = targetRing ? 1 : 1.8;
      bends.forEach((b) => {
        path([b.at, O]);
        rctx.stroke();
        rctx.fillStyle = TRACE;
        rctx.beginPath();
        rctx.arc(b.at[0], b.at[1], 2.2, 0, Math.PI * 2);
        rctx.fill();
      });

      // the telescope
      rctx.fillStyle = "#eef2f8";
      rctx.beginPath();
      rctx.arc(O[0], O[1], 4.5, 0, Math.PI * 2);
      rctx.fill();
      rctx.strokeStyle = "rgba(238, 242, 248, 0.5)";
      rctx.beginPath();
      rctx.arc(O[0], O[1], 9, 0, Math.PI * 2);
      rctx.stroke();

      const top = (pts) => pts.reduce((a, b) => (b[1] < a[1] ? b : a));
      label("Background galaxies", top(F), 0, -8, "center");
      label("Cluster", top(M), 0, -8, "center");
      label("Telescope", O, O[0] > RW / 2 ? -14 : 14, 4, O[0] > RW / 2 ? "right" : "left");
    }

    function resizeRays() {
      if (!ray) return;
      const rect = ray.getBoundingClientRect();
      RW = rect.width;
      RH = rect.height;
      ray.width = Math.round(RW * dpr);
      ray.height = Math.round(RH * dpr);
    }

    // drag the 3D view to turn it
    if (ray) {
      let grab = null;
      ray.addEventListener("pointerdown", (e) => {
        grab = { x: e.clientX, y: e.clientY, yaw: view.yaw, pitch: view.pitch };
        ray.setPointerCapture(e.pointerId);
        ray.closest(".lens-frame").classList.add("used");
      });
      ray.addEventListener("pointermove", (e) => {
        if (!grab) return;
        view.yaw = Math.min(-0.3, Math.max(-1.4, grab.yaw + (e.clientX - grab.x) * 0.008));
        view.pitch = Math.min(0.75, Math.max(0.05, grab.pitch + (e.clientY - grab.y) * 0.006));
        queue();
      });
      const release = () => (grab = null);
      ray.addEventListener("pointerup", release);
      ray.addEventListener("pointercancel", release);
    }

    const queue = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(draw);
      }
    };

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = rect.width;
      H = rect.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      E = Math.max(48, Math.min(W, H) * 0.2);
      S = E / nfw.xT;
      resizeRays();
      draw();
    }

    function moveTo(e) {
      const rect = canvas.getBoundingClientRect();
      lens.x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      lens.y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      if (!used) {
        used = true;
        frame.classList.add("used");
      }
      queue();
    }
    canvas.addEventListener("pointermove", moveTo);
    canvas.addEventListener("pointerdown", moveTo);

    // Until someone takes over, the cluster drifts slowly on its own.
    function drift(t) {
      if (used || !visible) return;
      lens.x = 0.5 + 0.3 * Math.sin(t / 3800);
      lens.y = 0.5 + 0.22 * Math.sin(t / 2700 + 1);
      draw();
      requestAnimationFrame(drift);
    }
    if ("IntersectionObserver" in window && !still) {
      new IntersectionObserver((entries) => {
        const was = visible;
        visible = entries[0].isIntersecting;
        if (visible && !was && !used) requestAnimationFrame(drift);
      }).observe(canvas);
    }

    window.addEventListener("resize", resize);
    resize();
  })();

  /* ── Hubble / Webb slider ───────────────────────────────── */

  $$(".compare").forEach((box) => {
    const range = $("input[type='range']", box);
    const set = () => box.style.setProperty("--pos", range.value + "%");
    range.addEventListener("input", set);
    set();
  });

  /* ── Cluster atlas ──────────────────────────────────────── */

  const grid = $("#atlasGrid");
  const search = $("#atlasSearch");
  const count = $("#atlasCount");
  const chips = $$(".chip[data-group]");
  const dialog = $("#clusterDialog");
  const dialogContent = $("#clusterDialogContent");

  const DOWNLOAD_LABELS = {
    color_jpg: "Colour image (JPG)",
    wcs_head: "WCS header (.head)",
    mass_map: "Weak-lensing mass map (FITS)"
  };

  let clusters = [];
  let downloads = null;
  let group = "all";
  let visible = [];
  let showAll = false;
  const more = $("#atlasMore");

  function filterClusters() {
    const q = search.value.trim().toLowerCase();
    visible = clusters.filter(
      (c) =>
        (group === "all" || c.group === group) &&
        (!q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
    );
    // Collapsed, the gallery shows two rows (three on narrow screens).
    const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 6;
    const limit = columns * (columns <= 3 ? 3 : 2);
    const browsing = !q && group === "all";
    const shown = browsing && !showAll ? visible.slice(0, limit) : visible;
    more.hidden = !browsing || visible.length <= limit;
    more.textContent = showAll ? "Show fewer" : `Show all ${visible.length} clusters`;
    grid.innerHTML = shown.length
      ? shown
          .map(
            (c) => `
        <button class="cluster-card" type="button" data-id="${esc(c.id)}">
          <img src="${esc(c.thumb)}" alt="" loading="lazy" width="320" height="320">
          <span>${esc(c.name)}</span>
        </button>`
          )
          .join("")
      : '<p class="atlas-empty">No clusters match that search.</p>';
    count.textContent = `${visible.length} of ${clusters.length} clusters`;
  }

  more.addEventListener("click", () => {
    showAll = !showAll;
    filterClusters();
    if (!showAll) document.getElementById("clusters").scrollIntoView({ block: "start" });
  });
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => clusters.length && filterClusters(), 150);
  });

  function showCluster(id, updateHash) {
    const c = clusters.find((x) => x.id === id);
    if (!c) return;
    const files = downloads && downloads.clusters && downloads.clusters[c.id];
    const fileLinks = files
      ? Object.keys(DOWNLOAD_LABELS)
          .filter((k) => files[k])
          .map((k) => `<li><a href="${esc(files[k])}" target="_blank" rel="noopener">${DOWNLOAD_LABELS[k]}</a></li>`)
          .join("")
      : "";
    const explore = [
      c.viewer ? `<li><a href="mc2_viewer.html?cluster=${encodeURIComponent(c.viewer)}">Open the full-resolution image</a></li>` : "",
      c.page ? `<li><a href="${esc(c.page.url)}">${esc(c.page.text)}</a></li>` : ""
    ].join("");
    const refs = (c.references || [])
      .map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.text)}</a></li>`)
      .join("");
    const doi = downloads && downloads.doi && files
      ? `<li class="muted">Archived on Zenodo: <a href="https://doi.org/${esc(downloads.doi)}" target="_blank" rel="noopener">doi:${esc(downloads.doi)}</a></li>`
      : "";

    dialogContent.innerHTML = `
      <div class="dialog-grid">
        <div class="dialog-figure"><img src="${esc(c.figure)}" alt="Weak-lensing and multiwavelength figure for ${esc(c.name)}"></div>
        <div class="dialog-body">
          <h3 id="clusterDialogTitle">${esc(c.name)}</h3>
          <p>${esc(c.description)}</p>
          ${explore ? `<h4>Explore</h4><ul>${explore}</ul>` : ""}
          ${refs ? `<h4>Papers</h4><ul>${refs}</ul>` : ""}
          ${fileLinks ? `<h4>Data</h4><ul>${fileLinks}${doi}</ul>` : ""}
          <div class="dialog-nav">
            <button type="button" data-step="-1">&larr; Previous</button>
            <button type="button" data-step="1">Next &rarr;</button>
          </div>
        </div>
      </div>`;
    dialog.dataset.id = c.id;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    if (updateHash !== false) history.replaceState(null, "", `#cluster/${c.id}`);
  }

  function stepCluster(step) {
    const list = visible.length ? visible : clusters;
    const i = list.findIndex((c) => c.id === dialog.dataset.id);
    const next = list[(i + step + list.length) % list.length];
    if (next) showCluster(next.id);
  }

  grid.addEventListener("click", (e) => {
    const card = e.target.closest(".cluster-card");
    if (card) showCluster(card.dataset.id);
  });
  search.addEventListener("input", filterClusters);
  chips.forEach((chip) =>
    chip.addEventListener("click", () => {
      group = chip.dataset.group;
      chips.forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
      filterClusters();
    })
  );

  dialog.addEventListener("click", (e) => {
    const step = e.target.closest("[data-step]");
    if (step) return stepCluster(Number(step.dataset.step));
    // click on the backdrop (outside the content) or the close button
    if (e.target === dialog || e.target.closest(".dialog-close")) dialog.close();
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") stepCluster(-1);
    if (e.key === "ArrowRight") stepCluster(1);
  });
  dialog.addEventListener("close", () => {
    if (location.hash.startsWith("#cluster/")) history.replaceState(null, "", "#clusters");
  });

  function openFromHash() {
    const m = location.hash.match(/^#cluster\/(.+)$/);
    if (m) showCluster(decodeURIComponent(m[1]), false);
  }
  window.addEventListener("hashchange", openFromHash);

  Promise.all([getJson("assets/data/clusters.json"), getJson("assets/data/mc2_downloads.json")]).then(
    ([clusterData, downloadData]) => {
      clusters = (clusterData && clusterData.clusters) || [];
      downloads = downloadData;
      if (!clusters.length) {
        grid.innerHTML = '<p class="atlas-empty">The cluster list could not be loaded.</p>';
        return;
      }
      filterClusters();
      openFromHash();
    }
  );

  /* ── Publications ───────────────────────────────────────── */

  const pubList = $("#pubList");
  const pubChips = $$(".chip[data-pubs]");
  const JOURNALS = {
    "The Astrophysical Journal": "ApJ",
    "The Astrophysical Journal Letters": "ApJL",
    "The Astrophysical Journal Supplement Series": "ApJS",
    "Monthly Notices of the Royal Astronomical Society": "MNRAS",
    "Astronomy & Astrophysics": "A&A",
    "Astronomy &amp; Astrophysics": "A&A"
  };
  let pubs = [];
  let pubMode = "selected";
  let pubsOpen = false;
  const pubMore = $("#pubMore");
  const PUB_LIMIT = 5;

  function renderPubs() {
    const list = pubMode === "selected" ? pubs.filter((p) => p.author_position === 1) : pubs;
    pubMore.hidden = list.length <= PUB_LIMIT;
    pubMore.textContent = pubsOpen ? "Show fewer" : `Show all ${list.length} papers`;
    pubList.innerHTML = (pubsOpen ? list : list.slice(0, PUB_LIMIT))
      .map((p) => {
        const journal = JOURNALS[p.journal] || p.journal;
        const where = [journal, [p.volume, p.page].filter(Boolean).join(", ")].filter(Boolean).join(" ");
        const authors = p.first_author ? `${p.first_author}${p.n_authors > 1 ? " et al." : ""}` : "";
        const href = p.doi ? `https://doi.org/${p.doi}` : null;
        const title = href
          ? `<a class="pub-title" href="${esc(href)}" target="_blank" rel="noopener">${esc(p.title)}</a>`
          : `<span class="pub-title">${esc(p.title)}</span>`;
        return `
        <li class="pub">
          <div class="pub-year">${esc(p.year || "")}</div>
          <div>${title}
            <div class="pub-meta">${esc([authors, where].filter(Boolean).join(" · "))}</div>
          </div>
        </li>`;
      })
      .join("");
  }

  pubChips.forEach((chip) =>
    chip.addEventListener("click", () => {
      pubChips.forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
      pubMode = chip.dataset.pubs;
      pubsOpen = false;
      renderPubs();
    })
  );
  pubMore.addEventListener("click", () => {
    pubsOpen = !pubsOpen;
    renderPubs();
    if (!pubsOpen) document.getElementById("papers").scrollIntoView({ block: "start" });
  });

  getJson("assets/data/publications.json").then((data) => {
    pubs = (data && data.publications) || [];
    if (!pubs.length) {
      pubList.innerHTML = '<li class="muted">The publication list could not be loaded. See ORCID or ADS.</li>';
      return;
    }
    renderPubs();
  });
})();
