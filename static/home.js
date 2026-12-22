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

// Quick intro: slide 1, slide 2, then the chat. A tap, a key or a scroll skips it
(function () {
  const root = document.documentElement, intro = document.getElementById("intro");
  if (!intro || !root.classList.contains("intro-on")) return;
  const slides = intro.querySelectorAll(".intro-slide"), bars = intro.querySelectorAll(".intro-bars i");
  let over = false;
  function finish() {
    if (over) return;
    over = true;
    try { sessionStorage.setItem("lucere-intro", "1"); } catch (e) { /* it just plays again next time */ }
    document.getElementById("demo").scrollIntoView({ behavior: "auto", block: "start" });   // the chat is behind the last slide
    intro.classList.add("bye");
    setTimeout(() => root.classList.remove("intro-on"), 460);
    ["wheel", "touchmove", "keydown"].forEach((name) => window.removeEventListener(name, finish));
  }
  setTimeout(() => {
    slides[0].classList.replace("on", "gone");
    slides[1].classList.add("on");
    bars[1].classList.add("on");
  }, 1500);
  setTimeout(finish, 3200);
  intro.addEventListener("click", finish);
  ["wheel", "touchmove", "keydown"].forEach((name) => window.addEventListener(name, finish, { passive: true }));
})();

// Study block on a phone: flashcards or quiz, one at a time
(function () {
  const which = document.getElementById("which"), demo = document.getElementById("study-demo");
  if (!which || !demo) return;
  which.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    demo.className = "study-demo show-" + btn.dataset.show;
    which.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
  });
})();
