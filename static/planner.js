/* Lucere - the study calendar and the AI tutor
   1. Dates        2. Calendar page     3. "Coming up" on the start page
   4. Spotting a date in a message      5. AI tutor
   Loaded right after app.js, and uses its small helpers ($, load, store, toast). */
"use strict";

/* ---------- 1. Dates ---------- */

const KIND_NAMES = { exam: "Exam", test: "Test", homework: "Homework", other: "Other" };
let dates = load("lucere-dates", []);          // [{ id, title, kind, date: "2027-01-14", done }]
if (!Array.isArray(dates)) dates = [];
let monthShown = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let editingDate = null;                        // the id of the one being changed

// "2027-01-14" in this device's own time (toISOString would shift the day)
function dayText(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function dayFrom(text) {
  const [y, m, d] = text.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function daysLeft(text) {
  const now = new Date();
  return Math.round((dayFrom(text) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}
function whenText(text) {
  const left = daysLeft(text);
  if (left === 0) return "today";
  if (left === 1) return "tomorrow";
  if (left > 1) return "in " + left + " days";
  return left === -1 ? "1 day late" : -left + " days late";
}
function niceDay(text) {
  return dayFrom(text).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

// Not done yet. Exams and tests leave this list once the day has passed; homework stays until it is ticked.
function comingUp() {
  return dates.filter((d) => !d.done && (daysLeft(d.date) >= 0 || d.kind === "homework"))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// What the AI gets to know, so it can plan revision
function datesToSend() {
  return comingUp().slice(0, 12).map((d) => ({ title: d.title, kind: d.kind, date: d.date }));
}

function saveDates() {
  store("lucere-dates", dates);
  drawCalendar();
  drawDue();
}

function addDate(title, kind, date) {
  const first = dates.length === 0;
  dates.push({ id: newId(), title: title.slice(0, 80), kind, date, done: false });
  saveDates();
  toast("Added: " + title + ", " + niceDay(date) + ".");
  if (first && serverInfo.mail && load("lucere-remind", null) === null) askAboutEmails();
}

/* ---------- 2. Calendar page ---------- */

function drawCalendar() {
  $("cal-month").textContent = monthShown.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const grid = $("cal-grid");
  grid.replaceChildren();
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((name) => {
    const head = document.createElement("span");
    head.className = "cal-head";
    head.textContent = name;
    grid.append(head);
  });
  const empty = (monthShown.getDay() + 6) % 7;                    // boxes before the 1st
  for (let i = 0; i < empty; i++) grid.append(document.createElement("span"));
  const last = new Date(monthShown.getFullYear(), monthShown.getMonth() + 1, 0).getDate();
  for (let n = 1; n <= last; n++) grid.append(dayBox(n));

  const list = $("cal-list");
  list.replaceChildren();
  const rows = $("cal-past").checked ? dates.slice().sort((a, b) => b.date.localeCompare(a.date)) : comingUp();
  if (!rows.length) {
    const none = document.createElement("p");
    none.className = "empty-line";
    none.textContent = "Nothing here yet. Add your next exam above.";
    list.append(none);
  }
  rows.forEach((d) => list.append(dateRow(d)));
  $("cal-mail").checked = load("lucere-remind", null) === true;
  $("cal-mail-row").classList.toggle("hidden", !serverInfo.mail);
}

function dayBox(n) {
  const text = dayText(new Date(monthShown.getFullYear(), monthShown.getMonth(), n));
  const mine = dates.filter((d) => d.date === text);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "cal-day" + (text === dayText(new Date()) ? " today" : "") + (text === $("date-day").value ? " picked" : "");
  btn.setAttribute("aria-label", niceDay(text) + (mine.length ? ": " + mine.map((d) => d.title).join(", ") : ""));
  const number = document.createElement("b");
  number.textContent = n;
  btn.append(number);
  mine.slice(0, 3).forEach((d) => {
    const tag = document.createElement("i");
    tag.className = "cal-tag " + d.kind + (d.done ? " done" : "");
    tag.textContent = d.title;
    btn.append(tag);
  });
  btn.addEventListener("click", () => {
    $("date-day").value = text;
    drawCalendar();
    if (matchMedia("(pointer: fine)").matches) $("date-title").focus();
  });
  return btn;
}

function dateRow(d) {
  const row = document.createElement("div");
  row.className = "date-row" + (d.done ? " done" : "");
  const what = document.createElement("span");
  what.className = "what";
  const name = document.createElement("strong"), line = document.createElement("span");
  name.textContent = d.title;
  const over = d.done ? "done" : daysLeft(d.date) < 0 && d.kind !== "homework" ? "finished" : whenText(d.date);
  line.className = !d.done && (d.kind === "homework" ? daysLeft(d.date) <= 1 : daysLeft(d.date) >= 0 && daysLeft(d.date) <= 3) ? "line soon" : "line";
  line.textContent = KIND_NAMES[d.kind] + " · " + niceDay(d.date) + " · " + over;
  what.append(name, line);
  const buttons = document.createElement("span");
  buttons.className = "row-buttons";
  if (!d.done && (daysLeft(d.date) >= 0 || d.kind === "homework")) {
    buttons.append(makeButton(d.kind === "homework" ? "Help me" : "Study", "pill active", () => studyFor(d)));
  }
  buttons.append(
    makeButton(d.done ? "Not done" : "Done", "pill", () => { d.done = !d.done; saveDates(); }),
    makeButton("Edit", "pill", () => editDate(d)),
    makeButton("Delete", "pill danger-pill", () => {
      if (!window.confirm('Delete "' + d.title + '"?')) return;
      dates = dates.filter((x) => x.id !== d.id);
      if (editingDate === d.id) stopEditing();
      saveDates();
    }));
  row.append(what, buttons);
  return row;
}

function editDate(d) {
  editingDate = d.id;
  $("date-title").value = d.title;
  $("date-kind").value = d.kind;
  $("date-day").value = d.date;
  $("date-add").textContent = "Save";
  drawCalendar();
  $("date-form").scrollIntoView({ block: "center" });
  $("date-title").focus();
}

function stopEditing() {
  editingDate = null;
  $("date-title").value = "";
  $("date-add").textContent = "Add";
}

$("date-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = $("date-title").value.trim(), kind = $("date-kind").value, day = $("date-day").value;
  if (!title) { toast("Type what it is, like Physics exam."); $("date-title").focus(); return; }
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) { toast("Pick the date."); $("date-day").focus(); return; }
  const old = dates.find((d) => d.id === editingDate);
  monthShown = new Date(dayFrom(day).getFullYear(), dayFrom(day).getMonth(), 1);
  stopEditing();
  if (old) {
    Object.assign(old, { title, kind, date: day });
    saveDates();
    toast("Saved.");
  } else addDate(title, kind, day);
});

function moveMonth(step) {
  monthShown = new Date(monthShown.getFullYear(), monthShown.getMonth() + step, 1);
  drawCalendar();
}
$("cal-back").addEventListener("click", () => moveMonth(-1));
$("cal-next").addEventListener("click", () => moveMonth(1));
$("cal-past").addEventListener("change", drawCalendar);

function openCalendar() {
  drawCalendar();
  showView("calendar-view");
}
$("side-calendar").addEventListener("click", openCalendar);

// Emails: only after a clear yes
function setEmails(on) {
  store("lucere-remind", on);
  $("cal-mail").checked = on;
  toast(on ? "Email reminders are on. If you can't find them, look in your spam folder." : "Email reminders are off.");
}
$("cal-mail").addEventListener("change", () => setEmails($("cal-mail").checked));
function askAboutEmails() {
  $("ask-mail-to").textContent = window.LUCERE_EMAIL || "you";
  if (!document.querySelector("dialog[open]")) $("ask-mail").showModal();
}
$("ask-mail").addEventListener("close", () => { if ($("ask-mail").returnValue) setEmails($("ask-mail").returnValue === "yes"); });

/* ---------- 3. "Coming up" on the start page ---------- */

function drawDue() {
  const soon = comingUp().filter((d) => daysLeft(d.date) <= 14);
  const holder = $("due");
  holder.replaceChildren();
  soon.slice(0, 3).forEach((d) => {
    const btn = makeButton("", "due-item" + (daysLeft(d.date) <= 1 ? " soon" : ""), openCalendar);
    const name = document.createElement("b");
    name.textContent = d.title;
    btn.append(name, " " + whenText(d.date));
    holder.append(btn);
  });
  holder.classList.toggle("hidden", !soon.length);
  const count = soon.filter((d) => daysLeft(d.date) <= 7).length;
  $("due-count").textContent = count;
  $("due-count").classList.toggle("hidden", !count);
}

/* ---------- 4. Spotting a date in a message ---------- */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function findDay(text) {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n) => dayText(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  const make = (day, month, year) => {
    let y = year ? Number(String(year).length === 2 ? "20" + year : year) : today.getFullYear();
    let d = new Date(y, month, day);
    if (d.getMonth() !== month || d.getDate() !== day) return null;   // like 31 February
    if (!year && d < today) d = new Date(y + 1, month, day);          // "14 Jan" said in December
    return d < today ? null : dayText(d);
  };
  const names = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
  let m = text.match(new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? " + names + "(?:,? (20\\d\\d))?\\b"));
  if (m) return make(Number(m[1]), MONTHS.indexOf(m[2]), m[3]);
  m = text.match(new RegExp("\\b" + names + " (\\d{1,2})(?:st|nd|rd|th)?(?:,? (20\\d\\d))?\\b"));
  if (m) return make(Number(m[2]), MONTHS.indexOf(m[1]), m[3]);
  m = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?\b/);
  if (m && Number(m[2]) <= 12) return make(Number(m[1]), Number(m[2]) - 1, m[3]);
  if (/\bday after (tomorrow|tmrw?|tmr)\b/.test(text)) return plus(2);
  if (/\b(tomorrow|tmrw|tmr)\b/.test(text)) return plus(1);
  m = text.match(/\b(?:on|this|next|by|due) (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (m) return plus(((WEEKDAYS.indexOf(m[1]) - today.getDay() + 7) % 7) || 7);
  return null;
}

// "my physics exam is on 14 jan" → { title: "Physics exam", kind: "exam", date: "2027-01-14" }
function findDate(message) {
  const text = message.toLowerCase().replace(/\s+/g, " ");
  if (text.length > 400) return null;                                  // long pasted notes are not about a date
  const m = text.match(/\b(?:my|our|a|an|the|have|got)\s+((?:[a-z&]+ ){0,3}?)(exams?|tests?|homework|hw|assignments?|project)\b/);
  const day = m && findDay(text);
  if (!day) return null;
  const kind = /^exam/.test(m[2]) ? "exam" : /^test/.test(m[2]) ? "test" : "homework";
  const subject = m[1].replace(/\b(my|our|a|an|the|have|got|big|next|important|to|do|submit|finish)\b/g, "").replace(/\s+/g, " ").trim();
  const word = m[2] === "hw" ? "homework" : m[2].replace(/s$/, "");
  const title = (subject ? subject + " " : "") + word;
  return { title: title.charAt(0).toUpperCase() + title.slice(1), kind, date: day };
}

let dateFound = null;
function offerDate(message) {
  dateFound = findDate(message);
  const known = dateFound && dates.some((d) => d.date === dateFound.date && d.kind === dateFound.kind);
  $("date-offer").classList.toggle("hidden", !dateFound || known);
  if (dateFound) $("date-offer-text").textContent = "Add " + dateFound.title + ", " + niceDay(dateFound.date) + ", to your calendar?";
}
$("date-offer-yes").addEventListener("click", () => {
  $("date-offer").classList.add("hidden");
  if (dateFound) addDate(dateFound.title, dateFound.kind, dateFound.date);
});
$("date-offer-no").addEventListener("click", () => $("date-offer").classList.add("hidden"));

/* ---------- 5. AI tutor ---------- */

let tutorOn = load("lucere-tutor", false) === true;
let tutorAsked = false;       // ask at most once in each chat

const WANTS_TO_LEARN = /\b(teach me|explain|help me (to )?(understand|learn|study|revise|solve|with)|i (don'?t|dont|do not|can'?t|cant) (understand|get|solve)|how (do|can|to) (i |you |we )?(solve|find|work out|calculate|prove|answer)|learn about|revise|study for|home ?work question)\b/i;
const IS_A_QUESTION = /\b(solve|prove that|calculate|simplify|factori[sz]e|differentiate|integrate|derive|balance the|find the (value|area|volume|sum|number|length|angle|probability|mean|roots?|equation))\b|(^|\s)\(?a[).] .+\s\(?b[).] /is;
const WANTS_A_THING = /\b(make|create|generate|draw|design|flash ?cards?|quiz|slides?|ppt|powerpoint|pdf|docx?|word file|report|notes|summar\w+|picture|image|poster|diagram|convert|export|download)\b/i;

function drawTutor() {
  const canUse = currentSpace === "chat" || currentSpace === "study";
  $("tutor-toggle").classList.toggle("on", tutorOn);
  $("tutor-toggle").setAttribute("aria-pressed", tutorOn);
  $("tutor-toggle").classList.toggle("hidden", !canUse);
  $("tutor-badge").classList.toggle("hidden", !tutorOn || !canUse);
}

function setTutor(on) {
  tutorOn = on;
  store("lucere-tutor", on);
  $("tutor-ask").classList.add("hidden");
  drawTutor();
}

$("tutor-toggle").addEventListener("click", () => {
  setTutor(!tutorOn);
  toast(tutorOn ? "AI tutor on: it guides you one step at a time, so you can do it yourself." : "AI tutor off: you get full answers.");
});
$("tutor-off").addEventListener("click", () => { setTutor(false); toast("AI tutor off: you get full answers."); });
$("pill-tutor").addEventListener("click", () => { setTutor(true); box.focus(); toast("AI tutor on. Type a topic or a question."); });

// Before answering "teach me…" or a homework question, ask once if they want the tutor.
// The message stays in the box, so nothing is lost. Returns true if the question is now showing.
function askAboutTutor(text) {
  if (tutorOn || tutorAsked || load("lucere-tutor-ask", true) === false) return false;
  if (currentSpace !== "chat" && currentSpace !== "study") return false;
  if (WANTS_A_THING.test(text) || /```/.test(text) || !(WANTS_TO_LEARN.test(text) || IS_A_QUESTION.test(text))) return false;
  tutorAsked = true;
  $("tutor-ask").classList.remove("hidden");
  $("tutor-yes").focus();
  return true;
}
function closeTutorAsk() { $("tutor-ask").classList.add("hidden"); }
$("tutor-yes").addEventListener("click", () => { setTutor(true); send(); });
$("tutor-no").addEventListener("click", () => { closeTutorAsk(); send(); });
$("tutor-never").addEventListener("click", () => {
  try { localStorage.setItem("lucere-tutor-ask", "false"); } catch (e) { /* ignore */ }
  toast("OK. The Tutor button is always under the chat box.");
  closeTutorAsk();
  send();
});

// "Study" in the calendar: a new chat with the tutor on
function studyFor(d) {
  if (busy) { toast("Wait for the answer to finish first."); return; }
  startNewChat();
  setTutor(true);
  const what = d.title + (daysLeft(d.date) >= 0 ? " " + whenText(d.date) : "");
  box.value = d.kind === "homework"
    ? "Help me with my " + d.title + ". The question is: "
    : "Help me get ready for my " + what + ". The topic I find hardest is: ";
  refreshBox();
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
}

// The quick buttons under the tutor's newest message
function tutorButtons() {
  const row = document.createElement("div");
  row.className = "tutor-row";
  [["Give me a hint", "Give me a hint, not the answer."],
   ["I'm stuck, show me this step", "I'm stuck. Show me how to do this step, then let me try the next one."],
   ["Show the full answer", "Show me the full worked answer, with the reason for each step."],
   ["Test me", "Test me on this with one new exam-style question, and check my answer."]].forEach(([label, text]) => {
    row.append(makeButton(label, "pill", () => {
      if (busy) { toast("Wait for the answer to finish first."); return; }
      sendChat(text, { shown: label, decided: true, tutor: true });
    }));
  });
  return row;
}

window.plannerReady = true;
drawTutor();
drawDue();
