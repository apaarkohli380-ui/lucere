/* Lucere - the flashcards and quiz on the homepage that anyone can play.
   Change the questions here. "answer" counts from 0. */
"use strict";

const SUBJECTS = {
  Science: {
    cards: [
      ["What does a chloroplast do?", "It uses sunlight to turn carbon dioxide and water into glucose. That is photosynthesis."],
      ["What is acceleration?", "How quickly velocity changes. Divide the change in velocity by the time it takes."],
      ["Why does ice float?", "Water spreads out when it freezes, so ice is less dense than liquid water."],
    ],
    quiz: [
      { ask: "Which gas do plants give out in photosynthesis?", options: ["Carbon dioxide", "Oxygen", "Nitrogen"], answer: 1, why: "Splitting water in the light leaves oxygen over." },
      { ask: "Which planet is the largest?", options: ["Saturn", "Earth", "Jupiter"], answer: 2, why: "Over 1,300 Earths could fit inside it." },
      { ask: "What is the unit of force?", options: ["Newton", "Joule", "Watt"], answer: 0, why: "Joules measure energy, and watts measure power." },
    ],
  },
  Maths: {
    cards: [
      ["What is a prime number?", "A whole number with exactly two factors: 1 and itself. So 1 is not prime."],
      ["What is Pythagoras' theorem?", "In a right-angled triangle, a² + b² = c², where c is the longest side."],
      ["Why is anything to the power 0 equal to 1?", "Each step down divides by the number: 2² = 4, 2¹ = 2, so 2⁰ = 1. It works for every number except 0."],
    ],
    quiz: [
      { ask: "What is 3/4 + 2/3?", options: ["5/7", "17/12", "6/12"], answer: 1, why: "9/12 + 8/12 = 17/12." },
      { ask: "A triangle has angles of 90° and 35°. What is the third?", options: ["45°", "65°", "55°"], answer: 2, why: "180 − 90 − 35 = 55." },
      { ask: "What is 15% of 80?", options: ["12", "15", "8"], answer: 0, why: "10% is 8 and 5% is 4. Together, 12." },
    ],
  },
  English: {
    cards: [
      ["What is a metaphor?", "It says one thing is another to compare them, without using 'like' or 'as'."],
      ["What is irony?", "When what happens, or what is meant, is the opposite of what you would expect."],
      ["When do you use a semicolon?", "To join two complete sentences that are closely linked; each could stand on its own."],
    ],
    quiz: [
      { ask: "\u201cThe wind whispered.\u201d What is this?", options: ["Personification", "Simile", "Rhyme"], answer: 0, why: "Wind cannot whisper. It is given a human action." },
      { ask: "Which one is right?", options: ["Its raining", "It's raining", "Its' raining"], answer: 1, why: "It's is short for 'it is'." },
      { ask: "Which word is an adverb?", options: ["Quick", "Quickness", "Quickly"], answer: 2, why: "It tells you how something is done." },
    ],
  },
};
const get = (id) => document.getElementById(id);
let subject = "Science";

/* Pick a subject: changes the cards and the quiz together */
Object.keys(SUBJECTS).forEach((name) => {
  const btn = make("button", "", name);
  btn.addEventListener("click", () => { subject = name; card = known = 0; flipped = false; question = score = 0; drawSubjects(); drawCard(); drawQuiz(); });
  get("subjects").append(btn);
});
function drawSubjects() {
  [...get("subjects").children].forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === subject)));
}

/* Flashcards */
var card = 0, known = 0, flipped = false;
function drawCard() {
  const cards = SUBJECTS[subject].cards, row = get("fc-row"), box = get("fc-card");
  if (card >= cards.length) {
    flipped = false;
    get("fc-count").textContent = "Done";
    get("fc-front").textContent = known === cards.length ? "You knew all " + cards.length + "!" : "You knew " + known + " of " + cards.length + ".";
    box.classList.remove("answer");
    box.disabled = true;
    const again = make("button", "link-btn", "Go again"), join = make("a", "btn-primary", "Make cards from my notes");
    join.href = "/signup";
    again.addEventListener("click", () => { card = known = 0; drawCard(); });
    row.replaceChildren(join, again);
    return;
  }
  box.disabled = false;
  get("fc-front").textContent = cards[card][0];
  if (flipped) get("fc-back").textContent = cards[card][1];
  box.setAttribute("aria-label", flipped ? "Answer: " + cards[card][1] : cards[card][0] + " Tap to flip");
  box.classList.toggle("answer", flipped);
  get("fc-count").textContent = (card + 1) + " of " + cards.length;
  if (!flipped) {
    const show = make("button", "link-btn", "Show the answer");
    show.addEventListener("click", flip);
    row.replaceChildren(show);
    return;
  }
  const yes = make("button", "link-btn knew", "I knew it"), no = make("button", "link-btn", "Still learning");
  yes.addEventListener("click", () => { known += 1; next(); });
  no.addEventListener("click", next);
  row.replaceChildren(yes, no);
}
function next() { card += 1; flipped = false; drawCard(); }
function flip() { flipped = !flipped; drawCard(); }
get("fc-card").addEventListener("click", flip);

/* Quiz */
var question = 0, score = 0;
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  if (tag === "button") node.type = "button";
  return node;
}
function drawQuiz() {
  const QUESTIONS = SUBJECTS[subject].quiz;
  const body = get("qz-body");
  if (question >= QUESTIONS.length) {
    get("qz-count").textContent = "Done";
    const join = make("a", "btn-primary", "Quiz me on my own subject");
    join.href = "/signup";
    const again = make("button", "link-btn", "Play again");
    again.addEventListener("click", () => { question = 0; score = 0; drawQuiz(); });
    const row = make("div", "play-row", "");
    row.append(join, again);
    body.replaceChildren(make("p", "flash-q", "You got " + score + " out of " + QUESTIONS.length + "."), row);
    return;
  }
  const q = QUESTIONS[question];
  get("qz-count").textContent = (question + 1) + " of " + QUESTIONS.length;
  const list = make("div", "qz-options", "");
  q.options.forEach((option, i) => {
    const btn = make("button", "qz-option", option);
    btn.addEventListener("click", () => {
      if (i === q.answer) score += 1;
      body.querySelector(".qz-hint").remove();   // answered: make room for the reason
      [...list.children].forEach((b, n) => { b.disabled = true; if (n === q.answer) b.classList.add("right"); else if (n === i) b.classList.add("wrong"); });
      const next = make("button", "link-btn", question + 1 < QUESTIONS.length ? "Next question" : "See my score");
      next.addEventListener("click", () => { question += 1; drawQuiz(); });
      body.append(make("p", "qz-say", (i === q.answer ? "Yes! " : "Not quite: " + q.options[q.answer] + ". ") + q.why), next);
    });
    list.append(btn);
  });
  const touch = window.matchMedia("(pointer: coarse)").matches;
  body.replaceChildren(make("p", "flash-q", q.ask), make("p", "play-hint big qz-hint", (touch ? "Tap" : "Click") + " the right option!"), list);
}
drawSubjects();
drawCard();
drawQuiz();

// "Try it out for free" on the side: go to the chat, ready to type
(function () {
  const tab = document.getElementById("try-tab"), demo = document.getElementById("demo"), input = document.getElementById("demo-input");
  if (!tab || !demo) return;
  tab.addEventListener("click", (e) => {
    e.preventDefault();
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    demo.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
    if (input) input.focus({ preventScroll: true });
  });
  if ("IntersectionObserver" in window) new IntersectionObserver((seen) => tab.classList.toggle("away", seen[0].isIntersecting), { threshold: 0.25 }).observe(demo);
})();

// Slideshow: moves on by itself after about 4 seconds. The arrows, a swipe or the arrow keys work any time
(function () {
  const root = document.documentElement, intro = document.getElementById("intro"), why = document.getElementById("why");
  if (!intro) return;
  const TIMES = [4500, 5500, 4200], STEP = 360;   // how long each slide stays, and each word on slide 1 (1000 = 1 second)
  const slides = [...intro.querySelectorAll(".intro-slide")], bars = [...intro.querySelectorAll(".intro-bars i")];
  const back = intro.querySelector(".back"), next = intro.querySelector(".next");
  const word = document.getElementById("intro-word"), count = document.getElementById("intro-count");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const WORDS = [["homework", "b-homework"], ["pictures", "b-pictures"], ["slides", "b-slides"], ["code", "b-code"], ["quizzes", "b-quiz"]];
  let at = 0, timers = [], startX = null;
  const later = (ms, job) => timers.push(setTimeout(job, ms));
  const again = (node, name) => { node.classList.remove("hit", "final", "play"); void node.offsetWidth; node.classList.add(name); };   // start an animation from the beginning

  // Slide 1: the last word keeps changing, and each word throws its own piece onto the screen
  function playWords() {
    if (calm) return;
    WORDS.forEach(([, piece]) => intro.querySelector("." + piece).classList.add("wait"));
    WORDS.forEach(([text, piece], i) => later(120 + i * STEP, () => {
      word.textContent = text;
      again(word, "hit");
      intro.querySelector("." + piece).classList.remove("wait");
    }));
    later(120 + WORDS.length * STEP, () => { word.textContent = "all your tasks"; again(word, "final"); });
  }
  // Slide 2 (studying) is all in home.css: "I don't get it" is crossed out, then the papers land
  // Slide 3: counts up to 18, BILLION lands, then the boxes jump in
  function playCount() {
    if (calm) return;
    for (let n = 0; n <= 18; n += 1) later(120 + n * 32, () => { count.textContent = n; });
  }
  function show(n) {
    if (n >= slides.length) { close(); return; }
    timers.forEach(clearTimeout);
    timers = [];
    at = Math.max(0, n);
    intro.dataset.at = at;
    slides.forEach((slide, i) => { slide.classList.toggle("on", i === at); slide.classList.toggle("open", i <= at); slide.inert = i !== at; });
    bars.forEach((bar) => { bar.className = ""; });
    void intro.offsetWidth;
    bars.forEach((bar, i) => { bar.className = i < at ? "done" : i === at ? (calm ? "done" : "now") : ""; });
    back.disabled = at === 0;
    next.setAttribute("aria-label", at === slides.length - 1 ? "Try Lucere" : "Next");
    intro.style.setProperty("--time", TIMES[at] + "ms");
    if (!calm) again(slides[at], "play");
    if (at === 0) playWords(); else if (at === 2) playCount();
    if (!calm) later(TIMES[at], () => show(at + 1));
  }
  function open() {
    intro.classList.remove("bye");
    root.classList.add("intro-on");
    show(0);
  }
  function close() {
    timers.forEach(clearTimeout);
    timers = [];
    window.scrollTo(0, 0);
    intro.classList.add("bye");
    setTimeout(() => { if (intro.classList.contains("bye")) root.classList.remove("intro-on"); }, calm ? 0 : 720);
  }
  next.addEventListener("click", () => show(at + 1));
  back.addEventListener("click", () => show(at - 1));
  intro.querySelector(".intro-skip").addEventListener("click", close);
  if (why) why.addEventListener("click", () => { open(); next.focus(); });
  document.addEventListener("keydown", (e) => {
    if (!root.classList.contains("intro-on") || intro.classList.contains("bye")) return;
    if (e.key === "ArrowRight") show(at + 1); else if (e.key === "ArrowLeft") show(at - 1); else if (e.key === "Escape") close();
  });
  intro.addEventListener("touchstart", (e) => { startX = e.touches[0].clientX; }, { passive: true });   // swipe on phones and iPads
  intro.addEventListener("touchend", (e) => {
    const moved = startX === null ? 0 : e.changedTouches[0].clientX - startX;
    startX = null;
    if (Math.abs(moved) > 50) show(at + (moved < 0 ? 1 : -1));
  });
  if (root.classList.contains("intro-on")) open();
})();
