/* Lucere - the chat on the homepage. Everything works before signing up:
   it shows each step live, then slides, cards, quizzes, games, pictures and files (demo.py does the work). */
"use strict";
(function () {
  const $ = (id) => document.getElementById(id);
  const panel = $("demo"), thread = $("demo-thread"), form = $("demo-form"), input = $("demo-input"), chips = $("demo-chips");
  const total = Number(panel.dataset.total), calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let history = [], busy = false, mode = "normal", search = false, tutor = false;
  if (panel.dataset.left === "0") chips.hidden = true;

  /* ---------- Buttons ---------- */

  document.querySelectorAll(".demo-modes button").forEach((btn) => btn.addEventListener("click", () => {
    mode = btn.dataset.mode;
    document.querySelectorAll(".demo-modes button").forEach((b) => {
      b.classList.toggle("on", b === btn);
      b.setAttribute("aria-checked", b === btn);
    });
  }));
  function press(btn, on) { btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", on); }
  function setSearch(on) { search = on; press($("demo-search"), on); }
  function setTutor(on) { tutor = on; press($("demo-tutor"), on); }
  $("demo-search").addEventListener("click", () => setSearch(!search));
  $("demo-tutor").addEventListener("click", () => setTutor(!tutor));

  // The box keeps suggesting new things to try
  const IDEAS = ["Ask anything…", "Research electric cars and make me slides…", "Teach me quadratic equations…", "Make a snake game…",
                 "Quiz me on the human heart…", "Plan my exam week…", "Draw a robot reading a book…"];
  let idea = 0;
  if (!calm) setInterval(() => { if (!input.value && !busy) input.placeholder = IDEAS[idea = (idea + 1) % IDEAS.length]; }, 2600);

  /* ---------- Text and maths ---------- */

  const escapeHtml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // Maths: real formulas ($…$, $$…$$, \[…\]) are drawn by KaTeX; stray maths code is tidied
  // Maths the AI wrote WITHOUT $ signs (like 0\ \text{m/s}^{2}) would show as code.
  // Turn the common bits into normal symbols: m/s², ×, √, π, ½ …
  var SUPERSCRIPT = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "n": "ⁿ" };
  var SUBSCRIPT = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉" };
  var MATH_WORDS = { times: "×", cdot: "·", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠",
    approx: "≈", infty: "∞", pi: "π", theta: "θ", alpha: "α", beta: "β", gamma: "γ", Delta: "Δ", delta: "δ", lambda: "λ",
    mu: "μ", sigma: "σ", omega: "ω", Omega: "Ω", circ: "°", degree: "°", rightarrow: "→", to: "→", quad: " ", qquad: " ",
    cdots: "⋯", ldots: "…", dots: "…", left: "", right: "" };
  function tidyBareMaths(line) {
    if (line.indexOf("\\") === -1 && !/\^\{|\^[0-9n]/.test(line)) return line;
    // Leave real maths ($…$ and \(…\)) for the maths drawer
    return line.split(/(\$[^$\n]+\$|\\\([^\n]+?\\\)|`[^`\n]+`)/).map((part, i) => {
      if (i % 2 === 1) return part;
      let t = part;
      for (let round = 0; round < 3; round++) {
        t = t.replace(/\\(?:text|mathrm|mathbf|textbf|operatorname|mbox)\{([^{}]*)\}/g, "$1")
          .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (m, a, b) => (a.length > 1 ? "(" + a + ")" : a) + "/" + (b.length > 1 ? "(" + b + ")" : b))
          .replace(/\\sqrt\{([^{}]*)\}/g, "√($1)");
      }
      t = t.replace(/\\([a-zA-Z]+)\b/g, (m, word) => (word in MATH_WORDS ? MATH_WORDS[word] : m))
        .replace(/\\[ ,;:!]/g, " ")
        .replace(/\^\{([0-9+\-n]+)\}|\^([0-9n])/g, (m, a, b) => (a || b).split("").map((c) => SUPERSCRIPT[c] || c).join(""))
        .replace(/_\{([0-9]+)\}/g, (m, a) => a.split("").map((c) => SUBSCRIPT[c] || c).join(""));
      return t;
    }).join("");
  }

  function inline(t) {
    t = String(t);
    t = escapeHtml(tidyBareMaths(t)).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return t.replace(/(^|[^\w*$\\])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, "$1<em>$2</em>");
  }
  function format(text) {
    text = String(text).replace(/^```.*$/gm, "");
    var parts = text.split(/(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/), html = "";
    parts.forEach(function (part, i) {
      if (i % 2 === 1) { html += '<div class="demo-math">' + escapeHtml(part.replace(/\s*\n\s*/g, " ")) + "</div>"; return; }
      var inList = false;
      part.split("\n").forEach(function (line) {
        line = line.replace(/^#+\s*/, "");
        var item = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
        if (item) { if (!inList) { html += "<ul>"; inList = true; } html += "<li>" + inline(item[1]) + "</li>"; return; }
        if (inList) { html += "</ul>"; inList = false; }
        if (line.trim()) html += "<p>" + inline(line) + "</p>";
      });
      if (inList) html += "</ul>";
    });
    return html;
  }
  function drawMaths(el) {
    if (typeof window.renderMathInElement !== "function") return;
    try {
      window.renderMathInElement(el, { throwOnError: false, delimiters: [
        { left: "$$", right: "$$", display: true }, { left: "\\[", right: "\\]", display: true },
        { left: "$", right: "$", display: false }, { left: "\\(", right: "\\)", display: false } ] });
    } catch (e) { /* leave the text as it is */ }
  }

  /* ---------- Small helpers ---------- */

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function button(text, className, onClick) {
    const btn = make("button", className, text);
    btn.type = "button";
    btn.addEventListener("click", onClick);
    return btn;
  }
  function rich(className, text) {         // formatted text with maths
    const el = make("div", className);
    el.innerHTML = format(text);
    drawMaths(el);
    return el;
  }
  function add(role, child) {
    const el = make("div", "demo-msg " + role);
    if (typeof child === "string") el.textContent = child; else if (child) el.append(child);
    thread.append(el);
    toEnd();
    return el;
  }
  const toEnd = () => { thread.scrollTop = thread.scrollHeight; };

  /* ---------- The steps, live ---------- */

  const ICONS = { search: "🔍", image: "🎨", doc: "✍️", cards: "🃏", quiz: "✅", calendar: "📅", code: "🎮" };

  function drawSteps(holder, plan, steps, live) {
    const list = make("ol", "d-steps");
    const line = (text, state, small, icon) => {
      const li = make("li", state);
      li.append(make("span", "d-mark", state === "done" ? "✓" : state === "failed" ? "!" : ""));
      const words = make("span", "d-words", (icon ? icon + " " : "") + text);
      if (small) words.append(make("small", "", small));
      li.append(words);
      list.append(li);
    };
    const about = (s) => [s.say ? s.text : "", s.detail].filter(Boolean).join(" · ");
    if (plan.length) {
      const reached = Math.max(0, ...steps.map((s) => s.plan || 1));
      plan.forEach((text, i) => {
        const mine = steps.filter((s) => (s.plan || 1) === i + 1);
        const running = live && (mine.some((s) => s.state === "running") || (i + 1 === Math.max(1, reached) && !steps.some((s) => s.state === "running")));
        const failed = mine.length && mine[mine.length - 1].state === "failed";
        line(text, running ? "running" : failed ? "failed" : mine.length || !live || i + 1 < reached ? "done" : "waiting", "");
        mine.forEach((s) => line(s.say || s.text, "sub " + s.state, about(s), ICONS[s.icon]));
      });
    } else steps.forEach((s) => line(s.say || s.text, s.state, about(s), ICONS[s.icon]));
    const before = holder.querySelectorAll("li").length;      // only the new lines slide in
    [...list.children].slice(before).forEach((li) => li.classList.add("new"));
    holder.replaceChildren(list);
  }

  /* ---------- What it made ---------- */

  function card(kind, title) {
    const box = make("div", "d-card");
    const head = make("div", "d-card-head");
    head.append(make("span", "flash-tag", kind), make("strong", "", title));
    box.append(head);
    return box;
  }

  function slidesCard(doc) {
    const box = card("Slides", doc.title), row = make("div", "d-slides");
    doc.slides.forEach((slide, i) => {
      const page = make("div", "d-slide");
      page.append(make("b", "", slide.heading));
      const list = make("ul");
      (slide.points || []).slice(0, 5).forEach((p) => { const li = make("li"); li.innerHTML = inline(p.text || String(p)); list.append(li); });
      page.append(list, make("i", "", String(i + 1)));
      row.append(page);
    });
    box.append(row);
    return box;
  }

  function flashCard(doc) {
    const box = card("Flashcards", doc.title), row = make("div", "d-slides");
    doc.cards.forEach((c) => {
      let flipped = false;
      const btn = button("", "d-flip", () => { flipped = !flipped; draw(); });
      const draw = () => {
        btn.classList.toggle("back", flipped);
        btn.replaceChildren(make("small", "", flipped ? "Answer" : "Tap to flip"), rich("", flipped ? c.back : c.front));
      };
      draw();
      row.append(btn);
    });
    box.append(row);
    return box;
  }

  function quizCard(doc) {
    const box = card("Quiz", doc.title), body = make("div", "d-quiz");
    let at = 0, score = 0;
    const draw = () => {
      const q = doc.questions[at];
      if (!q) {
        body.replaceChildren(make("p", "d-score", "You got " + score + " out of " + doc.questions.length + "!"),
          button("Play again", "d-btn", () => { at = score = 0; draw(); }));
        return;
      }
      body.replaceChildren(make("small", "", "Question " + (at + 1) + " of " + doc.questions.length), rich("d-q", q.question));
      const options = q.options.map((text, i) => {
        const btn = button("", "d-option", () => {
          options.forEach((b, n) => { b.disabled = true; if (n === q.answer) b.classList.add("right"); else if (n === i) b.classList.add("wrong"); });
          if (i === q.answer) score += 1;
          body.append(rich("d-why", (i === q.answer ? "**Correct!** " : "**Not quite.** ") + (q.explain || "")),
            button(at === doc.questions.length - 1 ? "See my score" : "Next question", "d-btn", () => { at += 1; draw(); }));
          body.lastChild.scrollIntoView({ block: "nearest" });
        });
        btn.innerHTML = inline(text);
        drawMaths(btn);
        return btn;
      });
      body.append(...options);
    };
    draw();
    box.append(body);
    return box;
  }

  function textCard(doc) {
    const box = card(doc.type === "notes" ? "Notes" : "Report", doc.title), page = rich("d-page", doc.body);
    const more = button("Read all of it", "d-btn", () => { page.classList.add("open"); more.remove(); });
    box.append(page, more);
    return box;
  }

  const CARDS = { slides: slidesCard, flashcards: flashCard, quiz: quizCard };

  // A game or web page runs right here, shut inside its own box (sandbox): it cannot touch the rest of the page
  function codeCard(reply) {
    const holder = document.createDocumentFragment();
    reply.split(/```/).forEach((part, i) => {
      if (i % 2 === 0) { if (part.trim()) holder.append(rich("", part)); return; }
      const lang = (part.match(/^[\w+#-]*/) || [""])[0].toLowerCase(), code = part.replace(/^[\w+#-]*\n?/, "");
      const source = make("pre", "d-code", code);
      if (lang !== "html" && !/^\s*<(!doctype|html)/i.test(code)) { holder.append(source); return; }
      const title = (code.match(/<title>([^<]{1,60})/i) || ["", "Made by Lucere"])[1];
      const box = card("Running live", title), frame = make("iframe", "d-frame"), details = make("details");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.title = title;
      frame.srcdoc = code;
      details.append(make("summary", "", "See the code"), source);
      box.append(frame, button("Full screen", "d-btn", () => { if (frame.requestFullscreen) frame.requestFullscreen(); }), details);
      if (!frame.requestFullscreen) box.querySelector(".d-btn").remove();
      holder.append(box);
    });
    return holder;
  }

  function showResult(data) {
    const box = add("ai wide");
    if (data.steps.length > 1 || data.docs.length || data.images.length || data.code) {
      const steps = make("details", "d-done"), holder = make("div");
      steps.append(make("summary", "", "✓ Done in " + data.seconds + "s · " + data.steps.length + (data.steps.length === 1 ? " step" : " steps")), holder);
      drawSteps(holder, data.plan, data.steps, false);
      box.append(steps);
    }
    box.append(data.code ? codeCard(data.reply) : rich("", data.reply));
    data.images.forEach((src) => {
      if (!/^\/static\/images\/[\w.-]+$/.test(src)) return;
      const img = make("img", "demo-img");
      img.src = src;
      img.alt = "Picture made by Lucere";
      box.append(img);
    });
    data.docs.forEach((doc) => box.append((CARDS[doc.type] || textCard)(doc)));
    if (data.files.length) {
      const row = make("div", "d-files");
      data.files.forEach((file) => {
        if (!/^\/download\/[\w.-]+\?name=/.test(file.url)) return;
        const link = make("a", "d-btn", "⬇ " + file.name);
        link.href = file.url;
        row.append(link);
      });
      box.append(row);
    }
    const links = data.sources.filter((r) => /^https?:\/\//.test(r.url || "")).slice(0, 8);
    if (links.length) {
      const list = make("div", "demo-sources");
      links.forEach((r, i) => {
        const a = make("a", "", "[" + (i + 1) + "] " + (r.title || r.url).slice(0, 60));
        a.href = r.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        list.append(a);
      });
      box.append(list);
    }
    if (data.note) box.append(make("p", "demo-note", data.note));
    if (data.suggest_search && data.left > 0) {
      const offer = button("🌐 This may have changed. Search the web for the latest", "demo-offer", () => { offer.remove(); setSearch(true); send(data.suggest_search); });
      box.append(offer);
    }
    if (data.docs.length || data.files.length || data.images.length || data.code) {
      const keep = make("p", "demo-note", "Want to keep this? ");
      const link = make("a", "", "Create a free account");
      link.href = "/signup";
      keep.append(link, " and Lucere saves everything you make next.");
      box.append(keep);
    }
    thread.scrollTop = Math.max(0, box.offsetTop - thread.offsetTop - 12);   // start reading at the top of the answer
  }

  /* ---------- Sending ---------- */

  function showLeft(n) {
    $("demo-left").textContent = n + " of " + total + " free messages left";
    const over = n <= 0;
    form.hidden = chips.hidden = $("demo-controls").hidden = over;
    $("demo-end").hidden = !over;
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    input.value = "";
    add("user", text);
    panel.classList.add("used");
    panel.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    const live = add("ai wide"), started = Date.now(), steps = [];
    let plan = [], done = null;
    const label = make("p", "d-live"), holder = make("div");
    live.append(label, holder);
    const tick = () => { label.textContent = "Lucere is on it… " + Math.floor((Date.now() - started) / 1000) + "s"; };
    tick();
    const timer = setInterval(tick, 1000);
    try {
      const res = await fetch("/try", { method: "POST", headers: { "Content-Type": "application/json", "X-Lucere": "1" },
        body: JSON.stringify({ message: text, history, mode, search, tutor }) });
      if (!res.ok || !res.body) {
        done = await res.json().catch(() => ({}));
        done.type = "error";
      } else {
        const reader = res.body.getReader(), decoder = new TextDecoder();
        let rest = "";
        for (;;) {                                   // one JSON line for each step
          const { value, done: ended } = await reader.read();
          rest += ended ? decoder.decode() : decoder.decode(value, { stream: true });
          const rows = rest.split("\n");
          rest = rows.pop();
          rows.filter(Boolean).map((row) => JSON.parse(row)).forEach((event) => {
            if (event.type === "plan") plan = event.plan;
            else if (event.type === "step") {
              const at = steps.findIndex((s) => s.id === event.id);
              if (at === -1) steps.push(event); else steps[at] = event;
            } else done = event;
            drawSteps(holder, plan, steps, true);
            toEnd();
          });
          if (ended) break;
        }
      }
    } catch (e) { done = null; }
    clearInterval(timer);
    live.remove();
    if (done && done.type === "done") {
      done.seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
      showResult(done);
      const made = done.docs.map((d) => d.title + ": " + JSON.stringify(d.slides || d.cards || d.questions || d.body)).join("\n").slice(0, 1500);
      history.push({ role: "user", text }, { role: "model", text: (done.reply + (made ? "\n" + made : "")).slice(0, 1900) });
    } else {
      add("ai note", (done && done.error) || "Could not reach Lucere. Check your internet and try again.");
      input.value = text;
    }
    if (done && typeof done.left === "number") showLeft(done.left);
    busy = false;
    if (!form.hidden && matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
  }

  form.addEventListener("submit", (e) => { e.preventDefault(); send(input.value); });
  chips.addEventListener("click", (e) => {
    const chip = e.target.closest("button");
    if (!chip || busy) return;
    setSearch(!!chip.dataset.search);
    setTutor(!!chip.dataset.tutor);
    send(chip.dataset.ask);
  });
})();
