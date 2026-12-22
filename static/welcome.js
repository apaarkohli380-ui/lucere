/* Lucere - the set-up page: one big guide for each free AI, then start */
"use strict";

const $ = (id) => document.getElementById(id);

/* ---------- The guides. Change the words here. ----------
   Each AI has 4 steps: open, sign in, make a key, paste it.
   "do" is a button in that step. "play" is the little film: one drawing after another.
   "hit" is the button that the cursor presses in the drawing. */

// Two ways in: Google, or just an email
const signIn = [
  { kind: "signin", options: ["Continue with Google", "Continue with email"], hit: 0 },
  { kind: "signin", options: ["Continue with email", "Continue with Google"], hit: 0, or: true },
];

const GUIDES = {
  groq: {
    name: "Groq", key: "GROQ_API_KEY", url: "https://console.groq.com/keys",
    steps: [
      { text: "Open Groq.", do: "open", play: [{ kind: "open" }] },
      { text: "Sign in with **Google** or your **email**, whichever you like. If you use email, check your inbox to finish.", play: signIn },
      { text: "Press **Create API Key**. Type any name. Press **Submit**.", play: [
        { kind: "page", title: "API Keys", hit: "Create API Key" }, { kind: "dialog", title: "Create API Key", field: "lucere", hit: "Submit" }] },
      { text: "Press **Copy**, then paste it here.", do: "paste", play: [
        { kind: "dialog", title: "Your new key", field: "gsk_••••••••••••", hit: "Copy" }, { kind: "paste", hit: "Paste key" }] },
    ],
  },
  gemini: {
    name: "Google", key: "GEMINI_API_KEY", url: "https://aistudio.google.com/apikey",
    question: "No Google account, or it doesn't work because of your age? That's OK, just move on.",
    steps: [
      { text: "Open Google AI Studio.", do: "open", play: [{ kind: "open" }] },
      { text: "Sign in with your Google account. First time? Read the terms, tick the box and press **Continue**.", play: [
        { kind: "signin", options: ["you@gmail.com", "Use another account"], hit: 0 }, { kind: "terms", hit: "Continue" }] },
      { text: "Press **Create API key**. Pick any project. Press **Create key**.", play: [
        { kind: "page", title: "API Keys", hit: "Create API key" }, { kind: "dialog", title: "Create a new key", field: "Gemini API Key", hit: "Create key" }] },
      { text: "Copy the key, then paste it here.", do: "paste", play: [
        { kind: "dialog", title: "Your new key", field: "••••••••••••••••", hit: "Copy" }, { kind: "paste", hit: "Paste key" }] },
    ],
  },
  cloudflare: {
    name: "Cloudflare", key: "CLOUDFLARE_API_TOKEN", url: "https://dash.cloudflare.com/?to=/:account/ai/workers-ai",
    steps: [
      { text: "Open Cloudflare.", do: "open", play: [{ kind: "open" }] },
      { text: "New? Press **Sign up** and use your **email and a password**. Then press the link they email you.", play: [
        { kind: "form", title: "Sign up", hit: "Create Account" }, { kind: "mail", hit: "Verify email" }] },
      { text: "Press **Use REST API**, **Create a Workers AI API Token**, then **Create API Token**. Copy it and paste it here.", do: "paste", play: [
        { kind: "page", title: "Workers AI", hit: "Use REST API" }, { kind: "page", title: "REST API", hit: "Create a Workers AI API Token" },
        { kind: "dialog", title: "Workers AI token", field: "Already filled in", hit: "Create API Token" }, { kind: "dialog", title: "Your new token", field: "••••••••••••••••", hit: "Copy API Token" },
        { kind: "paste", hit: "Paste token" }] },
      { text: "Press **×** to close that box. Your **Account ID** is already on the page behind it. Copy it, paste it here.", do: "paste", play: [
        { kind: "dialog", title: "Your new token", field: "Copied ✓", hit: "× Close" }, { kind: "dialog", title: "Account ID", field: "4f8a••••••••••••", hit: "Copy" },
        { kind: "paste", hit: "Paste Account ID" }] },
    ],
  },
  tinyfish: {
    name: "TinyFish", key: "TINYFISH_API_KEY", url: "https://agent.tinyfish.ai/api-keys",
    steps: [
      { text: "Open TinyFish.", do: "open", play: [{ kind: "open" }] },
      { text: "Sign in with **Google** or your **email**, whichever you like. If you use email, check your inbox to finish.", play: signIn },
      { text: "Go to **API Keys**. Press **Create API Key**.", play: [{ kind: "page", title: "API Keys", hit: "Create API Key" }] },
      { text: "Press **Copy**, then paste it here.", do: "paste", play: [
        { kind: "dialog", title: "Your new key", field: "sk-tinyfish-••••••", hit: "Copy" }, { kind: "paste", hit: "Paste key" }] },
    ],
  },
};
const ORDER = Object.keys(GUIDES);

const saved = window.LUCERE_KEYS || {};   // which keys are already saved (shown hidden, like gsk_…9f2a)
const connected = new Set(ORDER.filter((id) => saved[GUIDES[id].key] && (id !== "cloudflare" || saved.CLOUDFLARE_ACCOUNT_ID)));
let now = ORDER.find((id) => !connected.has(id)) || ORDER[0];   // the guide on the screen
let opened = false;   // did they open the website yet?

/* Which device is this? The drawing matches it. (An iPad says it is a Mac, but a Mac has no touch screen.) */
const touch = navigator.maxTouchPoints > 1;
const device = touch && Math.min(screen.width, screen.height) < 600 ? "phone" : touch && /Mac|iPad|Android/.test(navigator.userAgent) ? "tablet" : "laptop";
const click = device === "laptop" ? "Click" : "Tap";

function el(tag, className, text, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  if (tag === "button") node.type = "button";
  node.append(...children);
  return node;
}
// "Press **Copy**." -> Press <strong>Copy</strong>.
function words(text) {
  const line = el("span", "st-text");
  text.split("**").forEach((part, i) => line.append(i % 2 ? el("strong", "", part) : part));
  return line;
}

/* ---------- The film: drawings of the real pages, with a cursor that presses the right button ---------- */

const ARROW = '<svg viewBox="0 0 90 70" aria-hidden="true"><path d="M6 62c36 2 62-14 70-48"/><path d="M59 24l18-13 8 20"/></svg>';
const CURSOR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2l15 11.5-6.6.9 3.9 7-3 1.6-3.8-7.1L4 20.5z"/></svg>';
const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let film = [], frame = 0, only = -1, timer = 0, paused = calm;   // only: stay on this one step (-1 = play them all)

function hitButton(label, wide) {
  const btn = el("button", "hit-btn", label), arrow = el("span", "hit-arrow", "", el("em", "", click + " this"));
  btn.tabIndex = -1;
  arrow.insertAdjacentHTML("beforeend", ARROW);
  btn.addEventListener("click", () => turn(1));   // pressing the button in the drawing works too
  return el("span", "hit" + (wide ? " wide" : ""), "", btn, arrow);
}
const bar = (width) => { const node = el("i", "ln"); node.style.width = width; return node; };

function drawScene(scene, guide) {
  const page = el("div", "pg pg-" + scene.kind), box = el("div", "box");
  const kind = scene.kind;
  if (kind === "open") page.append(el("b", "", "Lucere"), hitButton(click + " here to open " + guide.name));
  if (kind === "page") page.append(el("div", "pg-top", "", el("b", "", scene.title), hitButton(scene.hit)), bar("90%"), bar("76%"), bar("84%"));
  if (kind === "signin") {
    box.append(el("b", "", (scene.or ? "Or use your email" : "Sign in to " + guide.name)));
    scene.options.forEach((option, i) => box.append(i === scene.hit ? hitButton(option, true) : el("span", "opt", option)));
  }
  if (kind === "form") box.append(el("b", "", scene.title), el("div", "fld", "you@email.com"), el("div", "fld", "Password ••••••••"), hitButton(scene.hit));
  if (kind === "terms") box.append(el("b", "", "Welcome to AI Studio"), el("div", "tick", "", el("i", "", "✓"), "I agree to the terms"), hitButton(scene.hit));
  if (kind === "mail") box.append(el("b", "", "Your email"), el("div", "fld", "From: " + guide.name), hitButton(scene.hit));
  if (kind === "dialog") box.append(el("b", "", scene.title), el("div", "fld", scene.field), hitButton(scene.hit));
  if (kind === "paste") box.append(el("b", "", "Back in Lucere"), el("div", "fld", guide.name), hitButton(scene.hit));
  if (box.childNodes.length) page.append(box);
  const here = kind === "open" || kind === "paste";
  const address = here ? "lucere" : kind === "mail" ? "your inbox" : new URL(guide.url).host;
  const cursor = el("span", "cur");
  cursor.innerHTML = CURSOR;
  const view = el("div", "dv-screen", "", el("div", "dv-bar", "", el("i"), el("i"), el("i"), el("span", "", address)), page, cursor);
  return el("div", "dv dv-" + device, "", view);
}

function light(n) {   // light up one step
  document.querySelectorAll(".st").forEach((li, i) => { li.classList.toggle("on", i === n); li.classList.toggle("past", i < n); });
}
function drawFrame(n) {
  frame = n;
  light(film[n].step);
  $("picture").replaceChildren(drawScene(film[n].scene, GUIDES[now]));
  clearTimeout(timer);
  const view = document.querySelector(".dv-screen"), btn = view.querySelector(".hit-btn"), cursor = view.querySelector(".cur");
  if (calm) { cursor.remove(); return; }
  const a = view.getBoundingClientRect(), b = btn.getBoundingClientRect();
  const moveTo = "translate(" + (b.left - a.left + b.width * 0.62) + "px," + (b.top - a.top + b.height * 0.5) + "px)";
  setTimeout(() => { cursor.style.transform = moveTo; }, 350);
  if (paused) return;
  setTimeout(() => btn.classList.add("press"), 1750);
  timer = setTimeout(() => turn(1), 2500);
}
function turn(by) {   // the next drawing. It loops, and stays inside one step if they chose one
  let n = frame;
  do { n = (n + by + film.length) % film.length; } while (n !== frame && (only >= 0 ? film[n].step !== only : opened && film[n].step === 0));
  drawFrame(n);
}
function watch(n) { only = n; drawFrame(film.findIndex((f) => f.step === Math.max(n, opened ? 1 : 0))); }

/* ---------- One big guide ---------- */

// The link itself opens the website in a new tab. Here we only move the guide on to the next step.
function openSite() {
  opened = true;
  $("guide").classList.add("opened");
  watch(-1);
}

function drawGuide() {
  const guide = GUIDES[now];
  opened = false;
  only = -1;
  $("guide").classList.remove("opened", "back");
  film = guide.steps.flatMap((s, n) => s.play.map((scene) => ({ step: n, scene })));

  const list = el("ol", "sts");
  guide.steps.forEach((s, i) => {
    const row = el("li", "st", "", el("span", "st-n", String(i + 1)), words(s.text));
    row.addEventListener("click", (e) => { if (!e.target.closest("a, button")) { watch(i); if (i === 0 && opened) drawFrame(0); } });
    const link = (className, text) => {
      const a = el("a", className, text);
      a.href = guide.url; a.target = "_blank"; a.rel = "noopener";
      a.addEventListener("click", openSite);
      return a;
    };
    if (s.do === "open") row.append(link("st-btn", click + " here to open " + guide.name));
    if (i === 2) row.append(link("st-again", "Don't see it? Open the page again"));
    if (s.do === "paste") {
      const btn = el("button", "st-btn", now !== "cloudflare" ? "Paste key" : i === 2 ? "Paste token" : "Paste Account ID");
      btn.addEventListener("click", paste);
      row.append(btn);
    }
    list.append(row);
  });

  const box = el("input", "kc-type");
  Object.assign(box, { id: "type-box", type: "password", autocomplete: "off", placeholder: "Paste here", hidden: true });
  box.setAttribute("aria-label", guide.name + " key");
  box.addEventListener("paste", (e) => { e.preventDefault(); connect(e.clipboardData.getData("text")); });
  box.addEventListener("keydown", (e) => { if (e.key === "Enter") { connect(box.value); box.value = ""; } });
  const status = el("p", "kc-status");
  status.id = "status";
  status.setAttribute("role", "status");

  const left = el("div", "g-left", "", el("h1", "", guide.name), list, box, status);
  if (guide.question) left.append(el("p", "g-ask", "", el("span", "g-q", "?"), document.createTextNode(guide.question)));
  const picture = el("div", "g-pic");
  picture.id = "picture";
  const pause = el("button", "g-pause", paused ? "Play" : "Pause");
  pause.addEventListener("click", () => { paused = !paused; pause.textContent = paused ? "Play" : "Pause"; if (paused) drawFrame(frame); else turn(1); });
  const caption = el("figcaption", "", "", "Drawings, so the real pages look a bit different. ");
  if (calm) {
    const next = el("button", "g-pause", "Next picture");
    next.addEventListener("click", () => turn(1));
    caption.append(next);
  } else caption.append(pause);
  $("guide").replaceChildren(left, el("figure", "g-right", "", picture, caption));
  drawPills();
  drawFrame(0);
  if (connected.has(now)) say("ok", "Added ✓");
}

function drawPills() {
  $("pills").replaceChildren(...ORDER.map((id) => {
    const pill = el("button", "g-pill" + (id === now ? " on" : "") + (connected.has(id) ? " done" : ""), (connected.has(id) ? "✓ " : "") + GUIDES[id].name);
    if (id === now) pill.setAttribute("aria-current", "true");
    pill.addEventListener("click", () => go(id));
    return pill;
  }));
  $("to-step-2").textContent = connected.size ? "Start using Lucere" : "Start without a key";
  $("to-step-2").classList.toggle("ready", connected.size > 1);
}
function go(id) { now = id; drawGuide(); window.scrollTo(0, 0); }

function say(kind, message) {
  $("status").textContent = message;
  $("status").className = "kc-status " + kind;
}

// Back from the website? The paste button lights up
window.addEventListener("focus", () => { if (opened) $("guide").classList.add("back"); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && opened) $("guide").classList.add("back");
});
let resized = 0;
window.addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => { if (!$("step-1").classList.contains("hidden")) drawFrame(frame); }, 200); });

/* ---------- Paste a key: find it, test it, save it ---------- */

async function post(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Lucere": "1" },
    body: JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* not JSON */ }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

async function paste() {
  let text = "";
  try {
    text = await navigator.clipboard.readText();
  } catch (e) {   // this browser does not allow the button, so show a box to paste into
    $("type-box").hidden = false;
    $("type-box").focus();
    say("", device === "laptop" ? "Press Cmd+V (or Ctrl+V) in the box." : "Press and hold in the box, then choose Paste.");
    return;
  }
  connect(text);
}

async function connect(text) {
  const id = now;
  text = String(text || "");
  if (!text.trim()) { say("bad", "Nothing was copied yet. Copy the key first, then paste."); return; }
  say("", "Checking…");
  try {
    const result = await post("/me/keys/connect", { service: id, text });
    if (now !== id) go(id);
    if (!result.ok) { say("bad", result.message); return; }
    if (result.half) { watch(result.missing === "API token" ? 2 : 3); $("type-box").value = ""; say("ok", result.message); return; }
    const where = GUIDES[result.service] ? result.service : id;   // pasted a Groq key on the Google page? It still goes to the right place
    connected.add(where);
    drawPills();
    say("ok", GUIDES[where].name + " added ✓");
    setTimeout(() => {
      if (now !== id) return;   // they already moved on
      const next = ORDER.find((other) => !connected.has(other));
      if (next) go(next); else showStep(2);
    }, 1300);
  } catch (err) {
    say("bad", err.message);
  }
}

/* ---------- Start ---------- */

function showStep(n) {
  $("step-1").classList.toggle("hidden", n !== 1);
  $("guide-bar").classList.toggle("hidden", n !== 1);
  $("step-2").classList.toggle("hidden", n !== 2);
  document.querySelectorAll("#stepper li").forEach((li) => li.classList.toggle("on", Number(li.dataset.step) <= n));
  clearTimeout(timer);
  if (n === 1) drawFrame(frame);
  window.scrollTo(0, 0);
}
$("to-step-2").addEventListener("click", () => {
  if (connected.size > 1) { showStep(2); return; }
  $("nudge-text").textContent = (connected.size ? "You have 1 of 4." : "You have none yet.") + " Each one takes about a minute, and you only do it once.";
  $("nudge").showModal();
});
$("nudge-stay").addEventListener("click", () => {
  $("nudge").close();
  const next = ORDER.find((id) => !connected.has(id));
  if (connected.has(now) && next) go(next);
});
$("nudge-go").addEventListener("click", () => { $("nudge").close(); showStep(2); });
$("back-to-1").addEventListener("click", () => showStep(1));

async function finish(query) {
  try { await post("/me/onboarded", {}); } catch (e) { /* go on anyway */ }
  window.location.href = "/" + (query ? "?" + query : "");
}
$("see-impress").addEventListener("click", () => finish("impress=1"));
$("see-tour").addEventListener("click", () => finish("tour=1"));
$("open-lucere").addEventListener("click", () => finish());
document.querySelectorAll(".try").forEach((card) => {
  card.addEventListener("click", () => finish("try=" + encodeURIComponent(card.dataset.try) + (card.dataset.space ? "&space=" + card.dataset.space : "")));
});

drawGuide();
