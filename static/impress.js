/* Lucere - the "Impress me" button.
   One word goes in. A playable game, slides, a quiz and a picture come out.
   Used on the homepage (visitors) and inside the app (people with an account).
   Open it from anywhere with a button that has the attribute data-impress. */
"use strict";

(function () {
  const IDEAS = ["Football", "Dinosaurs", "Dubai", "Sharks", "Chocolate", "Cricket", "Volcanoes", "Robots", "Ancient Egypt", "Space", "Pizza", "Penguins"];
  // Every idea above also has a ready-made world, so it opens at once and always works
  let ready = null;
  async function readyWorld(word) {
    if (!ready) ready = fetch("/static/worlds.json").then((r) => (r.ok ? r.json() : [])).catch(() => { ready = null; return []; });
    return (await ready).find((w) => w.topic.toLowerCase() === word.trim().toLowerCase());
  }
  const inApp = typeof window.LUCERE_EMAIL === "string";   // true when someone is logged in
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dialog = null, stopGame = null, run = 0;

  // People who are not signed in get 2 free worlds, then go straight to sign-up
  const FREE_WORLDS = 2;
  const worldsUsed = () => { try { return Number(localStorage.getItem("lucere-worlds") || 0); } catch (e) { return 0; } };
  function allowed() {
    if (inApp) return true;
    if (worldsUsed() >= FREE_WORLDS) { signupWall(); return false; }
    try { localStorage.setItem("lucere-worlds", String(worldsUsed() + 1)); } catch (e) { /* private mode: the server limit still applies */ }
    return true;
  }
  function signupWall() {
    leave();
    dialog.replaceChildren(closeButton(), el("div", "imp-ask", "",
      el("h2", "", "You've used your 2 free Impress me tries."),
      el("p", "imp-sub", "Make a free account to keep going. Then Impress me with any word you like: games, slides, a quiz and a picture."),
      el("a", "imp-go", "Create your free account")));
    dialog.querySelector("a.imp-go").href = "/signup";
  }

  // Small helper: make an element with a class, some text and children
  function el(tag, className, text, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    node.append(...children);
    return node;
  }
  function button(text, className, onClick) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Lucere": "1" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    return data;
  }

  /* ---------- 1. Ask for a word ---------- */

  function open(word) {
    if (!dialog) {
      dialog = el("dialog", "imp");
      dialog.setAttribute("aria-label", "Impress me");
      dialog.addEventListener("close", leave);
      document.body.append(dialog);
    }
    if (!dialog.open) dialog.showModal();
    if (word) pick(word); else ask();
  }
  // A visitor who taps an idea gets the ready-made world. People with an account get a new one from their own AI.
  async function pick(word) {
    if (!allowed()) return;
    const world = inApp ? null : await readyWorld(word);
    if (world) { leave(); show(world, "Ready-made. Type any other word and the AI builds it live.", true); } else build(word);
  }
  function leave() { run += 1; if (stopGame) stopGame(); stopGame = null; }
  function closeButton() {
    const x = button("×", "imp-close", () => dialog.close());
    x.setAttribute("aria-label", "Close");
    return x;
  }

  function wordForm(label) {
    const input = el("input", "imp-word");
    input.maxLength = 60;
    input.placeholder = label;
    input.setAttribute("aria-label", "Your word");
    const form = el("form", "imp-form", "", input, el("button", "imp-go", "Go"));
    form.addEventListener("submit", (e) => { e.preventDefault(); if (!input.value.trim()) { input.focus(); return; } if (allowed()) build(input.value.trim()); });
    return form;
  }
  function ask(title, message) {
    leave();
    const form = wordForm("Anything you love");
    const chips = el("div", "imp-chips");
    IDEAS.slice().sort(() => Math.random() - 0.5).slice(0, 6).forEach((idea) => chips.append(button(idea, "imp-chip", () => pick(idea))));
    dialog.style.removeProperty("--sky");
    dialog.replaceChildren(closeButton(), el("div", "imp-ask", "",
      el("h2", "", typeof title === "string" ? title : "Give me one word."),
      el("p", "imp-sub", message || "I'll make you a game, slides, a quiz and a picture about it."),
      form, chips));
    form.firstChild.focus();
  }

  /* ---------- 2. Build ---------- */

  async function build(word) {
    leave();
    const mine = run;
    const started = performance.now();
    const clock = el("span", "imp-clock", "0.0");
    dialog.replaceChildren(closeButton(), el("div", "imp-wait", "",
      el("p", "imp-big", word),
      el("p", "imp-sub", "Building your world… ", clock, document.createTextNode(" seconds"))));
    const ticking = setInterval(() => { clock.textContent = ((performance.now() - started) / 1000).toFixed(1); }, 100);
    let data;
    try {
      data = await post("/impress", { word });
    } catch (err) {
      clearInterval(ticking);
      if (mine === run) {
        dialog.replaceChildren(closeButton(), el("div", "imp-ask", "", el("h2", "", "That didn't work."), el("p", "imp-sub", err.message), button("Try again", "imp-go", () => ask())));
      }
      return;
    }
    clearInterval(ticking);
    if (mine !== run) return;   // they closed it or started another word
    if (data.world) { show(data.world, "Built just now in " + ((performance.now() - started) / 1000).toFixed(1) + " seconds.", false); return; }
    if (data.problem === "refused") { ask("Not that one.", "Pick a word that's right for school, and not a private person."); return; }
    // The AI could not do it. Never show a different topic: use the ready-made one for THIS word, or say so.
    const spare = await readyWorld(word);
    if (mine !== run) return;
    if (spare) show(spare, "The free AIs are busy, so this is a ready-made one.", true);
    else if (data.problem === "used") ask("That's today's free tries.", "Sign up to build any word you like. These ones still work:");
    else ask("The free AIs are busy.", "\u201c" + word + "\u201d didn't get built. Try it again in a minute, or pick one of these:");
  }

  /* ---------- 3. Show ---------- */

  function show(world, note, isReady) {
    dialog.style.setProperty("--sky", world.sky);
    dialog.style.setProperty("--glow", world.accent);
    const head = el("header", "imp-head", "", el("h2", "", world.topic), el("p", "imp-sub", note));

    const game = el("section", "imp-tile imp-game");
    const slides = el("section", "imp-tile imp-slides");
    const quiz = el("section", "imp-tile imp-quiz");
    const grid = el("div", "imp-grid", "", game, slides, quiz);
    drawSlides(slides, world);
    drawQuiz(quiz, world);
    if (world.picture) {
      const picture = el("section", "imp-tile imp-picture", "", el("p", "imp-painting", "Painting your picture…"));
      grid.append(picture);
      paint(picture, world, run);
    } else {
      grid.classList.add("no-picture");
    }
    [...grid.children].forEach((tile, i) => { tile.style.animationDelay = (calm ? 0 : i * 180) + "ms"; });

    dialog.replaceChildren(closeButton(), el("div", "imp-show", "", head, grid, footer(world, isReady)));
    dialog.scrollTop = 0;
    stopGame = startGame(game, world);
  }

  function footer(world, isReady) {
    const row = el("div", "imp-actions");
    if (!inApp) {
      const join = el("a", "imp-go", "Create a free account");
      join.href = "/signup";
      row.append(join);
    } else if (!isReady) {
      const save = button("Save to my Library", "imp-go", () => { saveAll(world); save.textContent = "Saved ✓"; save.disabled = true; });
      row.append(save);
    }
    return el("div", "imp-foot", "", el("h3", "", "Now give me your word"), wordForm("Anything you love"), row);
  }

  async function paint(tile, world, mine) {
    let url = "";
    try { url = (await post("/impress/picture", { ticket: world.picture })).url; } catch (e) { /* no picture */ }
    if (mine !== run) return;
    if (!url || !/^\/static\/images\/[\w.-]+$/.test(url)) {
      tile.replaceChildren(el("p", "imp-painting", inApp ? "No picture this time. Connect Cloudflare in Settings to make pictures." : "The picture maker is busy right now."));
      return;
    }
    const img = el("img");
    img.alt = "A picture of " + world.topic + " made by AI";
    img.src = url;
    tile.replaceChildren(img);
  }

  // Slides as text, in the same layout Lucere uses everywhere, so PowerPoint and the Library understand it
  function slidesText(world) {
    return world.slides.map((s) => "**" + s.heading + "**\n" + s.points.map((p) => "- " + p).join("\n")).join("\n\n");
  }
  function saveAll(world) {
    if (typeof saveDocument !== "function") return;
    saveDocument(world.topic + " quiz", quizToText(world.quiz), "quiz", { questions: world.quiz });
    saveDocument(world.topic, slidesText(world), "slides");
    if (typeof renderLibrary === "function") renderLibrary();
  }

  function drawSlides(tile, world) {
    let at = 0;
    const page = el("div", "imp-slide");
    const count = el("span", "imp-count");
    function draw() {
      const s = world.slides[at];
      const list = el("ul");
      s.points.forEach((p) => list.append(el("li", "", p)));
      page.replaceChildren(el("h3", "", s.heading), list);
      count.textContent = (at + 1) + " / " + world.slides.length;
    }
    function move(step) { at = (at + step + world.slides.length) % world.slides.length; draw(); }
    const back = button("←", "imp-round", () => move(-1)), next = button("→", "imp-round", () => move(1));
    back.setAttribute("aria-label", "Previous slide");
    next.setAttribute("aria-label", "Next slide");
    const bar = el("div", "imp-bar", "", back, count, next);
    if (inApp && typeof downloadAs === "function") bar.append(button("PowerPoint", "imp-chip", () => downloadAs("pptx", { title: world.topic, body: slidesText(world) })));
    tile.append(page, bar);
    draw();
  }

  function drawQuiz(tile, world) {
    let at = 0, score = 0;
    function draw() {
      if (at >= world.quiz.length) {
        tile.replaceChildren(el("p", "imp-tag", "Quiz"), el("h3", "", "You got " + score + " out of " + world.quiz.length + "."),
          button("Play again", "imp-chip", () => { at = 0; score = 0; draw(); }));
        return;
      }
      const q = world.quiz[at];
      const options = el("div", "imp-options"), why = el("p", "imp-why");
      q.options.forEach((option, i) => {
        options.append(button(option, "imp-option", () => {
          if (why.textContent) return;
          if (i === q.answer) score += 1;
          [...options.children].forEach((b, n) => { b.disabled = true; if (n === q.answer) b.classList.add("right"); else if (n === i) b.classList.add("wrong"); });
          why.textContent = (i === q.answer ? "Yes! " : "Not quite. ") + q.explain;
          tile.append(button(at + 1 < world.quiz.length ? "Next question" : "See my score", "imp-chip", () => { at += 1; draw(); }));
        }));
      });
      tile.replaceChildren(el("p", "imp-tag", "Quiz " + (at + 1) + " of " + world.quiz.length), el("h3", "", q.question), options, why);
    }
    draw();
  }

  /* ---------- 4. The games ----------
     Three games, one engine. The world says which one:
       catch - good things fall, catch them        (move the mouse or your finger)
       dash  - run, jump over bad, grab good       (tap or Space to jump)
       pop   - good things float up, tap them      (tap, or Space for the highest one)
     Each game plays itself until someone presses Play. */

  const HELP = {
    catch: ["Catch ", "Dodge ", "Move your mouse or finger."],
    dash: ["Grab ", "Jump over ", "Tap or press Space to jump."],
    pop: ["Pop ", "Leave ", "Tap them before 30 seconds run out."],
  };

  function startGame(tile, world) {
    const kind = HELP[world.game] ? world.game : "catch";
    const how = HELP[kind][0] + world.good.join(" ") + "  " + HELP[kind][1] + world.bad.join(" ") + "  " + HELP[kind][2];
    const canvas = el("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", world.title + ". " + how);
    const state = el("span", "imp-score", "");
    const cover = button("▶ Play", "imp-play", begin);
    tile.append(el("div", "imp-bar", "", el("strong", "", world.title), state), el("div", "imp-stage", "", canvas, cover), el("p", "imp-how", how));
    const pen = canvas.getContext("2d");
    let W = 0, H = 0, size = 30, last = 0, frame = 0, playing = false;
    let things = [], sparks = [], score = 0, lives = 3, wait = 0, speed = 1, time = 30;
    let x = 0, target = 0, keys = 0;      // catch: where the player is
    let up = 0, rising = 0;               // dash: how high the player is

    function fit() {
      const box = canvas.parentElement.getBoundingClientRect(), dots = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.parentElement.clientWidth || box.width; H = canvas.parentElement.clientHeight || box.height;
      canvas.width = W * dots; canvas.height = H * dots;
      pen.setTransform(dots, 0, 0, dots, 0, 0);
      size = Math.max(28, Math.min(W, H) * 0.13);
      if (!x) x = target = W / 2;
    }
    function begin() {
      playing = true; score = 0; lives = 3; things = []; sparks = []; speed = 1; wait = 0; time = 30; up = rising = 0;
      cover.hidden = true;
      canvas.tabIndex = 0;
      canvas.focus({ preventScroll: true });
    }
    function over() {
      playing = false; things = [];
      cover.textContent = "You scored " + score + ". Play again";
      cover.hidden = false;
    }
    function take(o) {   // the player touched this one
      o.done = true;
      sparks.push({ x: o.x, y: o.y, t: 0, text: o.good ? "+1" : "✕" });
      if (!playing) return;
      if (o.good) score += 1; else lives -= 1;
    }
    function add(more) {
      const good = Math.random() < 0.66, set = good ? world.good : world.bad;
      things.push(Object.assign({ good, face: set[Math.floor(Math.random() * set.length)] }, more(good)));
    }
    function jump() { if (up === 0) rising = Math.sqrt(2 * 2.6 * H * H * 0.42); }

    /* What each game does on every frame. t is the time since the last one, in seconds. */
    const games = {
      catch(t) {
        const floor = H - size * 0.8;
        if (!playing) { const next = things.filter((o) => o.good).sort((a, b) => b.y - a.y)[0]; if (next) target = next.x; }
        if (keys) target = x + keys * W;
        x += Math.max(-W * 1.6 * t, Math.min(W * 1.6 * t, target - x));
        x = Math.max(size / 2, Math.min(W - size / 2, x));
        if (wait <= 0) { add(() => ({ x: size + Math.random() * (W - size * 2), y: -size })); wait = 0.75 / speed; }
        things.forEach((o) => {
          o.y += H * 0.42 * speed * t;
          if (Math.abs(o.x - x) < size * 0.8 && Math.abs(o.y - floor) < size * 0.7) take(o);
        });
        things = things.filter((o) => !o.done && o.y < H + size);
        draw(world.hero, x, floor, 1.35);
      },
      dash(t) {
        const ground = H - size * 1.1, me = W * 0.2;
        if (!playing && things.some((o) => !o.good && o.x > me && o.x - me < size * 2.2)) jump();
        rising -= 2.6 * H * t; up = Math.max(0, up + rising * t); if (up === 0) rising = 0;
        if (wait <= 0) { add((good) => ({ x: W + size, y: good && Math.random() < 0.6 ? ground - H * 0.36 : ground })); wait = (0.95 + Math.random() * 0.5) / speed; }
        pen.fillStyle = world.accent;
        pen.fillRect(0, H - size * 0.45, W, 3);
        things.forEach((o) => {
          o.x -= Math.max(230, W * 0.45) * speed * t;
          if (Math.abs(o.x - me) < size * 0.72 && Math.abs(o.y - (ground - up)) < size * 0.72) take(o);
        });
        things = things.filter((o) => !o.done && o.x > -size);
        draw(world.hero, me, ground - up, 1.3, true);
      },
      pop(t) {
        if (playing) { time -= t; if (time <= 0) { over(); return; } }
        if (wait <= 0) { add(() => ({ x: size + Math.random() * (W - size * 2), y: H + size, sway: Math.random() * 6 })); wait = 0.55 / speed; }
        things.forEach((o) => {
          o.y -= H * 0.34 * speed * t; o.sway += t * 3; o.x += Math.sin(o.sway) * 30 * t;
          if (!playing && o.good && o.y < H * 0.4) take(o);
        });
        things = things.filter((o) => !o.done && o.y > -size);
      },
    };
    function draw(face, px, py, scale, mirror) {
      pen.save();
      pen.translate(px, py);
      if (mirror) pen.scale(-1, 1);   // running emojis look left, so turn them round
      pen.font = size * (scale || 1) + "px system-ui, sans-serif";
      pen.textAlign = "center"; pen.textBaseline = "middle"; pen.fillStyle = "#fff";
      pen.fillText(face, 0, 0);
      pen.restore();
    }

    canvas.addEventListener("pointermove", (e) => { if (playing) target = e.clientX - canvas.getBoundingClientRect().left; });
    canvas.addEventListener("pointerdown", (e) => {
      if (!playing) return;
      const box = canvas.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top;
      target = px;
      if (kind === "dash") jump();
      if (kind === "pop") {
        const hit = things.filter((o) => Math.hypot(o.x - px, o.y - py) < size * 0.95).sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py))[0];
        if (hit) take(hit);
      }
    });
    canvas.addEventListener("keydown", (e) => {
      if (!playing) return;
      if (e.key === "ArrowLeft") keys = -1;
      else if (e.key === "ArrowRight") keys = 1;
      else if (e.key === " " || e.key === "ArrowUp") {
        if (kind === "dash") jump();
        if (kind === "pop" && !e.repeat) { const top = things.filter((o) => o.y < H).sort((a, b) => a.y - b.y)[0]; if (top) take(top); }
      } else return;
      e.preventDefault();
    });
    canvas.addEventListener("keyup", () => { keys = 0; });
    window.addEventListener("resize", fit);

    function step(now) {
      frame = requestAnimationFrame(step);
      const t = Math.min(Math.max(now - last, 0) / 1000, 0.05);
      last = now;
      wait -= t;
      if (playing) speed = Math.min(2.2, speed + t * 0.03);
      pen.clearRect(0, 0, W, H);
      games[kind](t);
      if (playing && lives <= 0) over();
      things.forEach((o) => draw(o.face, o.x, o.y));
      sparks = sparks.filter((s) => (s.t += t) < 0.6);
      sparks.forEach((s) => { pen.globalAlpha = 1 - s.t / 0.6; draw(s.text, s.x, s.y - s.t * 60, 0.6); pen.globalAlpha = 1; });
      const words = playing ? (kind === "pop" ? Math.ceil(time) + "s   " : "") + "Score " + score + "   " + "♥".repeat(Math.max(lives, 0)) : "";
      if (state.textContent !== words) state.textContent = words;
    }
    fit();
    last = performance.now();
    if (calm) { draw(world.hero, W / 2, H / 3, 1.6); cover.addEventListener("click", () => { last = performance.now(); if (!frame) step(last); }); }
    else step(last);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", fit); };
  }

  document.addEventListener("click", (e) => {
    const word = e.target.closest && e.target.closest("[data-impress-word]");
    if (word) open(word.dataset.impressWord);
    else if (e.target.closest && e.target.closest("[data-impress]")) open();
  });
  // The box at the bottom of the homepage
  document.querySelectorAll("[data-impress-form]").forEach((form) => form.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = form.querySelector("input");
    if (!input.value.trim()) { input.focus(); return; }
    open();
    if (allowed()) build(input.value.trim());
  }));
  window.lucereImpress = () => open();
})();
