/* Lucere - a short tour after someone signs up. Start it again from Settings.
   To add a stop: copy one line below. "find" is the thing to point at. */
"use strict";

const TOUR = [
  { find: ".composer", title: "Start here", text: "Type what you want in your own words. Lucere works out how to do it." },
  { find: "#modes", title: "How hard should it think?", text: "Fast for quick things. Normal for most things. Deep for hard questions: it checks its own answer." },
  { find: "#search-toggle", title: "Search the web", text: "Turn this on for today's news, prices and facts. You'll see the sources." },
  { find: "#tutor-toggle", title: "Your AI tutor", text: "Learning for an exam? Turn this on. It guides you to the answer with hints, so you can do it yourself." },
  { find: "#plus", title: "Add and make", text: "Add a photo or file, or make pictures, slides and reports." },
  { find: "#voice", title: "Talk instead of typing", text: "Tap, speak, and tap again. Your words appear in the box." },
  { find: ".nav", side: true, title: "Your spaces", text: "Agent does bigger jobs step by step. Study makes notes, flashcards and quizzes. Calendar remembers your exams and homework, and reminds you. Code builds things you can run. Library keeps everything you make." },
  { find: "#user-row", side: true, title: "Settings", text: "Connect more free AIs, choose what Lucere remembers, or see this tour again." },
];

let tourAt = -1;
let tourCard = null, tourRing = null;

function startTour() {
  if (!tourCard) {
    tourRing = document.createElement("div");
    tourRing.className = "tour-ring";
    tourCard = document.createElement("div");
    tourCard.className = "tour-card";
    tourCard.setAttribute("role", "dialog");
    tourCard.setAttribute("aria-label", "Tour of Lucere");
    document.body.append(tourRing, tourCard);
  }
  showView("chat-view");
  tourAt = 0;
  drawTour();
}

function endTour() {
  tourAt = -1;
  tourRing.hidden = tourCard.hidden = true;
  closeSidebar();
}

function tourButton(text, className, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = text;
  btn.addEventListener("click", onClick);
  return btn;
}

function drawTour() {
  const last = tourAt === TOUR.length;
  const stop = last ? { title: "One more thing", text: "Give Lucere one word and watch what it makes." } : TOUR[tourAt];
  if (stop.side) openSidebar(); else closeSidebar();

  const title = document.createElement("h2"), text = document.createElement("p"), row = document.createElement("div"), count = document.createElement("span");
  title.textContent = stop.title;
  text.textContent = stop.text;
  row.className = "tour-row";
  count.textContent = last ? "" : (tourAt + 1) + " of " + TOUR.length;
  row.append(count);
  if (last) {
    row.append(tourButton("Not now", "pill", endTour), tourButton("Impress me", "btn-primary", () => { endTour(); window.lucereImpress(); }));
  } else {
    row.append(tourButton("Skip", "pill", endTour), tourButton("Next", "btn-primary", () => { tourAt += 1; drawTour(); }));
  }
  tourCard.replaceChildren(title, text, row);
  tourCard.hidden = false;
  tourRing.hidden = last;
  setTimeout(placeTour, stop.side ? 320 : 0);   // the side bar slides in first on phones
  row.lastChild.focus();
}

function placeTour() {
  if (tourAt < 0) return;
  const stop = TOUR[tourAt], target = stop && document.querySelector(stop.find);
  const card = tourCard.getBoundingClientRect(), gap = 14;
  if (!target) {
    tourCard.style.left = (innerWidth - card.width) / 2 + "px";
    tourCard.style.top = (innerHeight - card.height) / 2 + "px";
    return;
  }
  const r = target.getBoundingClientRect();
  Object.assign(tourRing.style, { left: r.left - 6 + "px", top: r.top - 6 + "px", width: r.width + 12 + "px", height: r.height + 12 + "px" });
  let left = r.left, top = r.top - card.height - gap;                       // above
  if (top < 10) top = r.bottom + gap;                                       // or below
  if (top + card.height > innerHeight - 10) { left = r.right + gap; top = r.top; }   // or beside
  tourCard.style.left = Math.max(10, Math.min(left, innerWidth - card.width - 10)) + "px";
  tourCard.style.top = Math.max(10, Math.min(top, innerHeight - card.height - 10)) + "px";
}

window.addEventListener("resize", placeTour);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && tourAt >= 0) endTour(); });
document.getElementById("start-tour").addEventListener("click", () => { document.getElementById("settings").close("cancel"); startTour(); });

// The set-up page sends people here with ?tour=1 or ?impress=1
(function () {
  const params = new URLSearchParams(window.location.search);
  if (params.has("tour") || params.has("impress")) history.replaceState(null, "", "/");
  if (params.has("impress")) window.lucereImpress();
  else if (params.has("tour")) startTour();
})();
