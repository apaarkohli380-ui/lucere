/* =====================================================================
   Lucere - the page's JavaScript
   1. Helpers           2. Theme            3. Settings and free trial
   4. Views, sidebar    5. Projects         6. Saved chats
   7. Showing messages  8. Composer         9. Sending (chat, agent)
   10. Making things    11. Library, docs   12. Flashcards
   13. Quiz             14. Email           15. Start
   ===================================================================== */
"use strict";

/* ---------- 1. Helpers ---------- */

const $ = (id) => document.getElementById(id);

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* Your account's saved data arrives with the page. Put it in this browser
   (replacing anything left here by someone else), then keep it in sync. */
const SYNC_KEYS = ["lucere-chats", "lucere-projects", "lucere-library", "lucere-contacts",
                   "lucere-name", "lucere-mode", "lucere-search", "lucere-auto", "lucere-memory"];
(function loadAccountData() {
  if (!window.LUCERE_DATA) return;
  try {
    const owner = localStorage.getItem("lucere-owner");
    if (owner === null) {
      // First log-in on this browser: chats made before accounts existed move into this account
      SYNC_KEYS.forEach((k) => {
        if (localStorage.getItem(k) !== null && !(k in window.LUCERE_DATA)) window.LUCERE_UPLOAD = (window.LUCERE_UPLOAD || []).concat(k);
      });
    } else if (owner !== window.LUCERE_EMAIL) {
      SYNC_KEYS.concat(["lucere-keys"]).forEach((k) => localStorage.removeItem(k));
    }
    localStorage.setItem("lucere-owner", window.LUCERE_EMAIL || "");
    localStorage.removeItem("lucere-keys");   // keys now live (locked) in the account
    Object.keys(window.LUCERE_DATA).forEach((k) => {
      const value = window.LUCERE_DATA[k];
      if (SYNC_KEYS.includes(k) && value !== null && value !== undefined) {
        localStorage.setItem(k, JSON.stringify(value));
      }
    });
  } catch (e) { /* storage blocked: the server copy is still safe */ }
})();

const unsynced = new Set();
function syncSoon(key) {
  unsynced.add(key);
  clearTimeout(syncSoon.timer);
  syncSoon.timer = setTimeout(syncNow, 700);
}
function syncNow(leaving) {
  unsynced.forEach((key) => {
    unsynced.delete(key);
    let value = null;
    try { value = JSON.parse(localStorage.getItem(key)); } catch (e) { value = null; }
    fetch("/me/data/" + key, {
      method: "POST",
      keepalive: !!leaving,
      headers: { "Content-Type": "application/json", "X-Lucere": "1" },
      body: JSON.stringify({ value }),
    }).then((res) => {
      if (res.status === 401) window.location.href = "/login";
      else if (!res.ok) res.json().then((d) => toast(d.error || "Could not save to your account.")).catch(() => {});
    }).catch(() => { unsynced.add(key); });
  });
}
window.addEventListener("pagehide", () => { if (unsynced.size) syncNow(true); });
(window.LUCERE_UPLOAD || []).forEach((k) => syncSoon(k));

function load(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value === null || value === undefined ? fallback : value;
  } catch (e) {
    return fallback;
  }
}

function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (SYNC_KEYS.includes(key)) syncSoon(key);
    return true;
  } catch (e) {
    toast("Browser storage is full. Delete some old chats or documents.");
    return false;
  }
}

function toast(text, ms) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), ms || 3800);
}

function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function todayText() {
  return new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// Short preview text without formatting symbols
function plainPreview(text) {
  return String(text).replace(/```[\s\S]*?```/g, " [code] ").replace(/[#*`$|>]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function timeAgo(stamp) {
  const minutes = Math.floor((Date.now() - stamp) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " h ago";
  return new Date(stamp).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// Every request says it comes from Lucere's own page (other websites cannot add this).
// Your keys are not sent: the server unlocks them from your account.
function keyHeaders() {
  return { "X-Lucere": "1" };
}

// Talk to the Python server. body = null means a GET request.
// The Stop button cancels whatever Lucere is working on
let stopper = null;
const NEVER_STOP = ["/me/", "/title", "/info", "/remember", "/export"];

async function api(path, body) {
  const options = { method: body ? "POST" : "GET", headers: keyHeaders() };
  if (busy && stopper && !NEVER_STOP.some((start) => path.startsWith(start))) options.signal = stopper.signal;
  if (body) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const res = await fetch(path, options);
  let data = {};
  try { data = await res.json(); } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const err = new Error(data.error || "Something went wrong (status " + res.status + ").");
    err.code = data.code;
    if (data.code === "login") { window.location.href = "/login"; }
    if (data.code === "add_key") keyBar(data.error);
    throw err;
  }
  suggestKey(res.headers.get("X-Lucere-No-Key"));
  return data;
}

function errorText(err) {
  if (err && err.name === "AbortError") return "Stopped.";
  if (err && err.name === "TypeError") return "Could not reach the server. Check that Lucere is running, then try again.";
  return (err && err.message) || "Something went wrong. Please try again.";
}

function makeButton(label, className, onClick) {
  const btn = document.createElement("button");
  btn.className = className || "pill";
  btn.textContent = label;
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
}

/* ---------- 2. Theme ---------- */

const root = document.documentElement;

function setTheme(theme, save) {
  root.dataset.theme = theme;
  if (save) {
    try { localStorage.setItem("lucere-theme", theme); } catch (e) { /* ignore */ }
  }
  $("theme-btn").textContent = theme === "dark" ? "Light mode" : "Dark mode";
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#1a1714" : "#f4efe6";
}

$("theme-btn").addEventListener("click", () => setTheme(root.dataset.theme === "dark" ? "light" : "dark", true));

/* ---------- The "add a free key" bar, above the message box ---------- */

let keyBarClosed = false;   // closed once? Then only show it again when something really needs a key
function keyBar(text) {
  $("key-bar-text").textContent = text;
  $("key-bar").hidden = false;
}
function suggestKey(state) {
  if (!state || keyBarClosed) return;
  keyBar(state === "used-up"
    ? "Your keys are used up for now, so the backup AI answered. Add another free key for more."
    : "This is the shared no-key AI. Add a free key to get more.");
}
$("key-bar-close").addEventListener("click", () => { $("key-bar").hidden = true; keyBarClosed = true; });

/* ---------- 3. Settings and free trial ---------- */

let userName = load("lucere-name", "");
let serverInfo = { public: false, mail_ready: false, trial_left: null };

function showName() {
  $("user-name").textContent = userName || "Settings";
  $("avatar").textContent = (userName || "L").charAt(0).toUpperCase();
  const hour = new Date().getHours();
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("greeting").textContent = userName ? part + ", " + userName : "What shall we work on?";
}

async function openSettings() {
  $("set-name").value = userName;
  $("set-auto").checked = autoTools;
  $("memory-on").checked = memory.on;
  drawMemory();
  $("acct-email").textContent = window.LUCERE_EMAIL || "";
  document.querySelectorAll("[data-key]").forEach((input) => {
    input.value = "";
    if (!input.dataset.hint) input.dataset.hint = input.placeholder;
    input.placeholder = input.dataset.hint;
  });
  $("keys-intro").textContent = serverInfo.public
    ? "Lucere works without a key, but everyone shares that AI. Your own free keys give you much more. They are locked (encrypted) in your account."
    : "Optional on your own computer: Lucere already uses the keys in your .env file. Keys saved here are used first, and are locked in your account.";
  $("settings").showModal();
  try {
    const result = await api("/me/keys");
    Object.keys(result.keys || {}).forEach((name) => {
      const input = document.querySelector('#settings [data-key="' + name + '"]');
      if (input) input.placeholder = "Saved (" + result.keys[name] + "). Paste a new one to replace it.";
    });
  } catch (e) { /* shown as empty */ }
}

$("user-row").addEventListener("click", openSettings);

$("settings").addEventListener("close", () => {
  if ($("settings").returnValue !== "save") return;
  userName = $("set-name").value.trim().slice(0, 30);
  store("lucere-name", userName);
  autoTools = $("set-auto").checked;
  store("lucere-auto", autoTools);
  const keys = {};
  document.querySelectorAll("#settings [data-key]").forEach((input) => {
    const value = input.value.trim();
    if (value) keys[input.dataset.key] = value;
    input.value = "";
  });
  showName();
  if (Object.keys(keys).length) {
    api("/me/keys", keys)
      .then(() => { refreshInfo(); toast("Settings saved. Your keys are locked in your account."); })
      .catch((err) => toast(errorText(err)));
  } else {
    refreshInfo();
    toast("Settings saved.");
  }
});

$("acct-logout").addEventListener("click", async () => {
  syncNow();
  await new Promise((r) => setTimeout(r, 300));
  try { await fetch("/logout", { method: "POST", headers: { "X-Lucere": "1" } }); } catch (e) { /* go anyway */ }
  try { SYNC_KEYS.forEach((k) => localStorage.removeItem(k)); localStorage.removeItem("lucere-owner"); } catch (e) { /* ignore */ }
  window.location.href = "/";
});

$("acct-password").addEventListener("click", async () => {
  const old = window.prompt("Your current password:");
  if (!old) return;
  const fresh = window.prompt("Your new password (at least 8 characters):");
  if (!fresh) return;
  if (window.prompt("Type the new password again:") !== fresh) { toast("The two new passwords are different."); return; }
  try { await api("/me/password", { old, new: fresh }); toast("Password changed."); }
  catch (err) { toast(errorText(err)); }
});

$("acct-delete").addEventListener("click", async () => {
  const word = window.prompt("This deletes your account, chats, Library and saved keys for good.\nType DELETE to confirm:");
  if (word !== "DELETE") { if (word !== null) toast("Not deleted: you need to type DELETE."); return; }
  try {
    await api("/me/delete", { confirm: "DELETE" });
    try { Object.keys(localStorage).filter((k) => k.startsWith("lucere-")).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* ignore */ }
    window.location.href = "/";
  } catch (err) { toast(errorText(err)); }
});

$("clear-data").addEventListener("click", (e) => {
  e.preventDefault();
  if (!window.confirm("Delete all your chats, projects, Library and settings from your account? Your account and keys stay. This cannot be undone.")) return;
  unsynced.clear();
  clearTimeout(syncSoon.timer);
  api("/me/clear", {}).catch(() => {}).finally(() => {
    Object.keys(localStorage).filter((k) => k.startsWith("lucere-") && k !== "lucere-owner" && k !== "lucere-theme").forEach((k) => localStorage.removeItem(k));
    window.location.href = "/";
  });
});

async function refreshInfo() {
  try {
    serverInfo = await api("/info");
  } catch (e) {
    return;
  }
  const note = $("foot-note");
  if (serverInfo.public && serverInfo.trial_left !== null) {
    note.innerHTML = "";
    const span = document.createElement("span");
    span.className = "trial-note";
    span.textContent = serverInfo.trial_left > 0 ? "Full-speed tries left today: " + serverInfo.trial_left + ". " : "You are using the AI that needs no key. ";
    const link = document.createElement("a");
    link.href = "/welcome";
    link.textContent = "Add a free key for more.";
    note.append(span, link);
  } else {
    note.textContent = "Lucere can make mistakes, so check important answers. Chats are saved in your account.";
  }
}

/* ---------- 4. Views and sidebar ---------- */

const VIEWS = ["chat-view", "projects-view", "library-view", "doc-view", "cards-view", "quiz-view", "email-view"];
const VIEW_TITLES = {
  "chat-view": "Chat", "projects-view": "Projects", "library-view": "Library", "doc-view": "Library",
  "cards-view": "Flashcards", "quiz-view": "Quiz", "email-view": "Email",
};
const SPACE_NAMES = { chat: "Chat", study: "Study space", code: "Code space", agent: "Agent" };
let currentView = "chat-view";

function showView(id) {
  currentView = id;
  VIEWS.forEach((v) => $(v).classList.toggle("hidden", v !== id));
  let title = VIEW_TITLES[id];
  if (id === "chat-view") {
    title = SPACE_NAMES[currentSpace];
    const project = currentProject ? findProject(currentProject) : null;
    if (project) title = project.name + " · " + title;
  }
  $("top-title").textContent = title;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    const onView = btn.dataset.view === id;
    const onSpace = id === "chat-view" && btn.dataset.space === currentSpace;
    const libraryGroup = btn.id === "side-library" && ["doc-view", "cards-view", "quiz-view"].includes(id);
    btn.classList.toggle("active", Boolean(onView || onSpace || libraryGroup));
  });
  closeSidebar();
}

function openSidebar() { $("sidebar").classList.add("open"); $("backdrop").classList.add("show"); }
function closeSidebar() { $("sidebar").classList.remove("open"); $("backdrop").classList.remove("show"); }
$("menu-btn").addEventListener("click", openSidebar);
$("backdrop").addEventListener("click", closeSidebar);

$("side-projects").addEventListener("click", () => { renderProjects(); showProjectList(); showView("projects-view"); });
$("side-library").addEventListener("click", () => { renderLibrary(); showView("library-view"); });
$("side-email").addEventListener("click", openEmail);
// Opening Agent, Study space or Code space from the side always starts a fresh chat there
document.querySelectorAll(".nav-item[data-space]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (busy) { toast("Wait for the answer to finish first."); return; }
    if (currentChat || thread.children.length) startNewChat();
    showView("chat-view");
    enterSpace(btn.dataset.space);
    closeSidebar();
  });
});

document.querySelectorAll("[data-go]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.go === "library-view") renderLibrary();
    showView(btn.dataset.go);
  });
});

/* ---------- 5. Projects ---------- */

let projects = load("lucere-projects", []);
if (!Array.isArray(projects)) projects = [];
let currentProject = null;     // project of the open chat
let openProjectId = null;      // project shown on the Projects page

function saveProjects() { store("lucere-projects", projects); }
function findProject(id) { return projects.find((p) => p.id === id) || null; }

function projectInstructions() {
  const project = currentProject ? findProject(currentProject) : null;
  return project ? project.instructions || "" : "";
}

function renderProjects() {
  const list = $("project-list");
  list.innerHTML = "";
  if (!projects.length) {
    list.innerHTML = '<div class="empty-state"><h2>No projects yet</h2><p>A project keeps related chats together, with instructions Lucere follows every time. For example: "Grade 9 Science", or "My business plan".</p></div>';
    return;
  }
  projects.forEach((project) => {
    const count = chats.filter((c) => c.projectId === project.id).length;
    const card = document.createElement("div");
    card.className = "doc-card";
    const type = document.createElement("span");
    type.className = "doc-type";
    type.textContent = count + (count === 1 ? " chat" : " chats");
    const title = document.createElement("h3");
    title.textContent = project.name;
    const about = document.createElement("span");
    about.className = "doc-date";
    about.textContent = project.instructions ? project.instructions.slice(0, 90) + (project.instructions.length > 90 ? "…" : "") : "No instructions yet";
    const actions = document.createElement("div");
    actions.className = "doc-actions";
    actions.append(makeButton("Open", "pill active", () => openProject(project.id)));
    card.append(type, title, about, actions);
    list.append(card);
  });
}

function showProjectList() {
  $("project-list-panel").classList.remove("hidden");
  $("project-detail").classList.add("hidden");
}

function openProject(id) {
  const project = findProject(id);
  if (!project) return;
  openProjectId = id;
  $("project-name").value = project.name;
  $("project-instructions").value = project.instructions || "";
  $("project-list-panel").classList.add("hidden");
  $("project-detail").classList.remove("hidden");
  renderProjectChats();
  showView("projects-view");
}

function renderProjectChats() {
  const list = $("project-chats");
  list.innerHTML = "";
  const own = chats.filter((c) => c.projectId === openProjectId).sort((a, b) => b.updated - a.updated);
  if (!own.length) {
    list.innerHTML = '<p class="empty-line">No chats yet. Start one, or move a chat here from its ⋯ menu in the sidebar.</p>';
    return;
  }
  own.forEach((chat) => {
    const row = document.createElement("button");
    row.className = "list-row";
    row.innerHTML = '<span class="main-text"><strong></strong><span class="line"></span></span><span class="when"></span>';
    row.querySelector("strong").textContent = chat.title;
    const last = chat.messages[chat.messages.length - 1];
    row.querySelector(".line").textContent = last ? plainPreview(last.shown || last.text) : "";
    row.querySelector(".when").textContent = timeAgo(chat.updated);
    row.addEventListener("click", () => openChat(chat.id));
    list.append(row);
  });
}

$("new-project").addEventListener("click", () => {
  const name = window.prompt("Name your project");
  if (!name || !name.trim()) return;
  const project = { id: newId(), name: name.trim().slice(0, 60), instructions: "", created: Date.now() };
  projects.unshift(project);
  saveProjects();
  renderChatList();
  renderProjects();
  openProject(project.id);
});

$("project-back").addEventListener("click", () => { renderProjects(); showProjectList(); });

$("project-save").addEventListener("click", () => {
  const project = findProject(openProjectId);
  if (!project) return;
  project.name = $("project-name").value.trim().slice(0, 60) || project.name;
  project.instructions = $("project-instructions").value.trim().slice(0, 2000);
  saveProjects();
  renderChatList();
  toast("Project saved.");
});

$("project-chat").addEventListener("click", () => {
  $("project-save").click();
  startNewChat(openProjectId);
});

$("project-delete").addEventListener("click", () => {
  const project = findProject(openProjectId);
  if (!project || !window.confirm('Delete the project "' + project.name + '"? Its chats are kept.')) return;
  projects = projects.filter((p) => p.id !== project.id);
  chats.forEach((c) => { if (c.projectId === project.id) delete c.projectId; });
  if (currentProject === project.id) currentProject = null;
  saveProjects();
  saveChats();
  renderChatList();
  renderProjects();
  showProjectList();
});

/* ---------- 6. Saved chats ---------- */

const CHAT_KEY = "lucere-chats";
let chats = normaliseChats(load(CHAT_KEY, []));
let currentChat = null;
let busy = false;

// Accept chats saved by older versions of Lucere too
function normaliseChats(list) {
  if (!Array.isArray(list)) return [];
  const clean = [];
  list.forEach((c) => {
    if (!c || typeof c !== "object") return;
    const raw = Array.isArray(c.messages) ? c.messages : Array.isArray(c.history) ? c.history : [];
    const messages = [];
    raw.forEach((m) => {
      if (!m || typeof m !== "object") return;
      const text = m.text || (m.parts && m.parts[0] && m.parts[0].text) || m.content || "";
      if (!text) return;
      const copy = Object.assign({}, m);
      copy.role = m.role === "user" ? "user" : "model";
      copy.text = String(text);
      delete copy.parts;
      messages.push(copy);
    });
    clean.push({
      id: String(c.id || newId()),
      title: String(c.title || "New chat"),
      updated: Number(c.updated || c.created || Date.now()),
      projectId: c.projectId || undefined,
      messages,
    });
  });
  return clean;
}

function saveChats() { store(CHAT_KEY, chats); }
function findChat(id) { return chats.find((c) => c.id === id) || null; }

function makeTitle(text) {
  const words = text.trim().split(/\s+/).slice(0, 6).join(" ");
  return words.length > 40 ? words.slice(0, 40) + "…" : words || "New chat";
}

async function autoTitle(chat, firstMessage) {
  try {
    const data = await api("/title", { message: firstMessage });
    if (data.title && findChat(chat.id)) {
      chat.title = data.title;
      saveChats();
      renderChatList();
    }
  } catch (e) { /* keep the simple title */ }
}

// Save one exchange (the person's message and Lucere's answer) in the open chat
function rememberExchange(userMessage, aiMessage, titleText) {
  let chat = currentChat ? findChat(currentChat) : null;
  let isNew = false;
  if (!chat) {
    chat = { id: newId(), title: makeTitle(titleText), updated: Date.now(), messages: [] };
    if (currentProject) chat.projectId = currentProject;
    chats.push(chat);
    currentChat = chat.id;
    isNew = true;
  }
  chat.messages.push(userMessage, aiMessage);
  chat.updated = Date.now();
  saveChats();
  renderChatList();
  updateMemory(chat, userMessage.shown || userMessage.text);
  return { chat, isNew };
}

function closeMenus() {
  document.querySelectorAll(".chat-menu, .plus-menu").forEach((m) => m.classList.add("hidden"));
}
document.addEventListener("click", closeMenus);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });

function renderChatList() {
  const list = $("chat-list");
  list.innerHTML = "";
  if (!chats.length) {
    list.innerHTML = '<p class="empty-small">Your chats will appear here.</p>';
    return;
  }
  chats.slice().sort((a, b) => b.updated - a.updated).slice(0, 60).forEach((chat) => {
    const row = document.createElement("div");
    row.className = "chat-row" + (chat.id === currentChat ? " active" : "");

    const open = makeButton(chat.title, "chat-title", () => openChat(chat.id));
    open.title = chat.title;

    const more = makeButton("⋯", "chat-more");
    more.setAttribute("aria-label", "Chat options");
    const menu = document.createElement("div");
    menu.className = "chat-menu hidden";

    const item = (label, action, cls) => {
      const btn = makeButton(label, cls || "", (e) => { e.stopPropagation(); closeMenus(); action(); });
      menu.append(btn);
    };
    item("Rename", () => renameChat(chat.id));
    projects.forEach((project) => {
      if (chat.projectId !== project.id) item("Move to " + project.name, () => moveChat(chat.id, project.id));
    });
    if (chat.projectId) item("Remove from project", () => moveChat(chat.id, null));
    item("Delete", () => deleteChat(chat.id), "danger");

    more.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasHidden = menu.classList.contains("hidden");
      closeMenus();
      if (wasHidden) menu.classList.remove("hidden");
    });

    row.append(open, more, menu);
    list.append(row);
  });
}

function renameChat(id) {
  const chat = findChat(id);
  if (!chat) return;
  const typed = window.prompt("Rename chat", chat.title);
  if (typed === null || !typed.trim()) return;
  chat.title = typed.trim().slice(0, 60);
  saveChats();
  renderChatList();
}

function moveChat(id, projectId) {
  const chat = findChat(id);
  const project = projectId ? findProject(projectId) : null;
  if (!chat || (projectId && !project)) { renderChatList(); return; }
  if (project) chat.projectId = project.id; else delete chat.projectId;
  if (currentChat === id) currentProject = project ? project.id : null;
  saveChats();
  renderChatList();
  if (currentView === "chat-view") showView("chat-view");
  toast(project ? "Moved to " + project.name + "." : "Removed from the project.");
}

function deleteChat(id) {
  if (busy && currentChat === id) { toast("Wait for the answer to finish, then delete this chat."); return; }
  const chat = findChat(id);
  if (!chat || !window.confirm('Delete "' + chat.title + '"? This cannot be undone.')) return;
  chats = chats.filter((c) => c.id !== id);
  saveChats();
  if (currentChat === id) startNewChat();
  renderChatList();
}

function openChat(id) {
  const chat = findChat(id);
  if (!chat) return;
  if (busy) { toast("Wait for the answer to finish first."); return; }
  currentChat = id;
  currentProject = chat.projectId || null;
  cancelPending();
  showView("chat-view");
  thread.innerHTML = "";
  chat.messages.forEach((m) => {
    if (m.role === "user") addUserBubble(m.shown || m.text);
    else addAiBubble(m.text, m);
  });
  setChatting(chat.messages.length > 0);
  renderChatList();
  showView("chat-view");
  scrollToBottom();
}

function startNewChat(projectId) {
  if (busy) { toast("Wait for the answer to finish first."); return; }
  closeCanvas();
  currentChat = null;
  currentProject = typeof projectId === "string" ? projectId : null;
  thread.innerHTML = "";
  setChatting(false);
  enterSpace("chat");
  clearAttachment();
  showView("chat-view");
  renderChatList();
  box.focus();
}

$("new-chat").addEventListener("click", () => startNewChat());

/* ---------- 7. Showing messages ---------- */

const thread = $("thread");
const chatView = $("chat-view");
const box = $("box");
const sendBtn = $("send");

function setChatting(on) { chatView.classList.toggle("chatting", on); }
function scrollToBottom() { thread.scrollTop = thread.scrollHeight; }

function addUserBubble(text, photoUrl) {
  const wrap = document.createElement("div");
  wrap.className = "msg msg-user";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  const lines = String(text).split("\n");
  const last = lines[lines.length - 1];
  const fileLine = lines.length > 1 && (last.startsWith("📎") || last.startsWith("📷")) ? lines.pop() : null;
  if (photoUrl) {
    const photo = document.createElement("img");
    photo.className = "bubble-photo";
    photo.src = photoUrl;
    photo.alt = "Your photo";
    bubble.append(photo);
  }
  bubble.append(document.createTextNode(lines.join("\n")));
  if (fileLine) {
    const tag = document.createElement("span");
    tag.className = "file-tag";
    tag.textContent = fileLine;
    bubble.append(tag);
  }
  wrap.append(bubble);
  thread.append(wrap);
  scrollToBottom();
  return wrap;
}

function addAiBubble(text, extra) {
  const el = document.createElement("div");
  el.className = "msg msg-ai";
  fillAiBubble(el, text, extra);
  thread.append(el);
  return el;
}

// Shows "Thinking… 3s" and counts up until done() is called
function startThinking(label) {
  const el = document.createElement("div");
  el.className = "msg msg-ai thinking";
  thread.append(el);
  const start = Date.now();
  const tick = () => { el.textContent = label + "… " + Math.floor((Date.now() - start) / 1000) + "s"; };
  tick();
  const timer = setInterval(tick, 1000);
  scrollToBottom();
  return {
    el,
    setLabel(text) { label = text; tick(); },
    done() { clearInterval(timer); el.classList.remove("thinking"); el.textContent = ""; },
  };
}

function showError(thinking, err) {
  thinking.done();
  thinking.el.textContent = errorText(err);
  thinking.el.classList.add(err && err.name === "AbortError" ? "msg-stopped" : "msg-error");
}

// Turn the AI's text into safe HTML: code blocks, bold, lists, headings
function formatReply(text) {
  const cleaned = String(text || "").replace(/!\[[^\]]*\]\(\s*data:[\s\S]*?\)/g,
    "_(The AI tried to paste picture data here, so it was hidden. Press Run on the code to make the real picture.)_");
  const blocks = cleaned.split("```");
  let html = "";
  blocks.forEach((block, i) => {
    if (i % 2 === 0) { html += formatWithMaths(block); return; }
    const match = block.match(/^([\w+#.-]*)\n/);
    const lang = match ? match[1].toLowerCase() : "";
    const code = (match ? block.slice(match[0].length) : block).replace(/\n$/, "");
    const previewable = ["html", "svg"].includes(lang) || /^\s*(<!doctype html|<html|<svg)/i.test(code);
    const runnable = ["python", "py", "python3", "javascript", "js"].includes(lang);
    const lines = code.split("\n").length;
    const unfinished = i === blocks.length - 1 && blocks.length % 2 === 0 ||
      (previewable && /<html/i.test(code) && !/<\/html>/i.test(code));
    if (unfinished) {
      html += '<p class="cut-warning">This code looks cut off, so it may not work. Say <strong>continue</strong> or <strong>send the full file</strong>.</p>';
    }
    let folded = false;
    if ((previewable && lines > 12) || (runnable && lines > 25)) {
      // Long programs: show a neat card; the code is folded away underneath
      const titleMatch = code.match(/<title>([^<]{1,80})<\/title>/i);
      const title = titleMatch ? titleMatch[1].trim() : previewable ? "Web page" : (lang.startsWith("py") ? "Python program" : "JavaScript program");
      const kind = previewable ? "Interactive page · click to open" : "Program · click to run";
      const icon = previewable ? "&lt;/&gt;" : (lang.startsWith("py") ? "Py" : "JS");
      html += '<div class="artifact-card" role="button" tabindex="0"><span class="artifact-icon">' + icon +
        '</span><span class="what"><strong>' + escapeHtml(title) + '</strong><span class="kind">' + kind +
        '</span></span><span class="pill active">' + (previewable ? "Open preview" : "Run") + "</span></div>" +
        '<details class="code-fold"><summary>Show code (' + lines + " lines)</summary>";
      folded = true;
    }
    html += '<pre class="' + (lang ? "has-lang" : "") + '" data-lang="' + escapeHtml(lang) + '">' +
      (lang ? '<span class="code-lang">' + escapeHtml(lang) + "</span>" : "") +
      '<span class="code-actions">' + (previewable ? '<button class="preview-code">Preview</button>' : "") +
      (runnable ? '<button class="preview-code run">Run</button>' : "") +
      '<button class="copy-code">Copy</button></span><code>' + escapeHtml(code) + "</code></pre>" +
      (folded ? "</details>" : "");
  });
  return html;
}

// Display maths ($$…$$ or \[…\]) can span several lines, so keep each formula
// together in one block. Otherwise the maths drawer never sees the whole formula.
function formatWithMaths(text) {
  const parts = String(text).split(/(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/);
  return parts.map((part, i) => {
    if (i % 2 === 1) return '<div class="math-block">' + escapeHtml(part.replace(/\s*\n\s*/g, " ")) + "</div>";
    return formatText(part);
  }).join("");
}

// Maths the AI wrote WITHOUT $ signs (like 0\ \text{m/s}^{2}) would show as code.
// Turn the common bits into normal symbols: m/s², ×, √, π, ½ …
const SUPERSCRIPT = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "n": "ⁿ" };
const SUBSCRIPT = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉" };
const MATH_WORDS = { times: "×", cdot: "·", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠",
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

function formatInline(text) {
  let safe = escapeHtml(tidyBareMaths(text));
  safe = safe.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  // [text](https://…) links open in a new tab
  safe = safe.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)"]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  safe = safe.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // *italic* (but not bullet stars or maths like a * b)
  safe = safe.replace(/(^|[^\w*$\\])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, "$1<em>$2</em>");
  return safe.replace(/(^|[^\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w])/g, "$1<em>$2</em>");
}

function formatText(text) {
  const out = [];
  let listType = null;
  const closeList = () => { if (listType) { out.push("</" + listType + ">"); listType = null; } };

  String(text).split("\n").forEach((rawLine) => {
    const line = rawLine.trim();
    let match;
    if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      closeList();
    } else if ((match = line.match(/^#{1,6}\s+(.*)$/))) {
      closeList();
      out.push("<h4>" + formatInline(match[1]) + "</h4>");
    } else if ((match = line.match(/^[-*•]\s+(.*)$/))) {
      if (listType !== "ul") { closeList(); out.push("<ul>"); listType = "ul"; }
      out.push("<li>" + formatInline(match[1]) + "</li>");
    } else if ((match = line.match(/^\d+[.)]\s+(.*)$/))) {
      if (listType !== "ol") { closeList(); out.push("<ol>"); listType = "ol"; }
      out.push("<li>" + formatInline(match[1]) + "</li>");
    } else if (/^\|.*\|$/.test(line)) {
      closeList();
      const cells = line.slice(1, -1).split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c) || !c)) return;   // the |---| line under the header
      // Rows next to each other make one real table; the first row is the header
      const last = out[out.length - 1];
      if (last && last.startsWith('<div class="table-wrap">')) {
        out[out.length - 1] = last.replace("</tbody></table></div>", "<tr>" + cells.map((c) => "<td>" + formatInline(c) + "</td>").join("") + "</tr></tbody></table></div>");
      } else {
        out.push('<div class="table-wrap"><table><thead><tr>' + cells.map((c) => "<th>" + formatInline(c) + "</th>").join("") + "</tr></thead><tbody></tbody></table></div>");
      }
    } else {
      closeList();
      out.push("<p>" + formatInline(line) + "</p>");
    }
  });
  closeList();
  return out.join("");
}

function drawMaths(el) {
  if (typeof window.renderMathInElement !== "function") return;
  try {
    window.renderMathInElement(el, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "$", right: "$", display: false },
        { left: "\\(", right: "\\)", display: false },
      ],
      throwOnError: false,
      ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
    });
  } catch (e) { /* leave the text as it is */ }
}

// KaTeX loads after the page; redraw maths that is already on screen once it arrives
window.addEventListener("load", () => {
  document.querySelectorAll(".msg-ai, #doc-body").forEach(drawMaths);
});

// Copy and Preview buttons on code blocks
document.addEventListener("click", (e) => {
  const copy = e.target.closest(".copy-code");
  if (copy) {
    const code = copy.closest("pre").querySelector("code").textContent;
    navigator.clipboard.writeText(code).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => { copy.textContent = "Copy"; }, 1500);
    }).catch(() => toast("Could not copy."));
    return;
  }
  const card = e.target.closest(".artifact-card");
  if (card) {
    const pre = card.nextElementSibling && card.nextElementSibling.querySelector("pre");
    if (pre) openCanvasFor(pre);
    return;
  }
  const preview = e.target.closest(".preview-code");
  if (preview) openCanvasFor(preview.closest("pre"));
});

document.addEventListener("keydown", (e) => {
  const card = e.target.closest && e.target.closest(".artifact-card");
  if (card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); card.click(); }
});

/* ---------- The preview panel ---------- */

let canvasItem = null;   // { code, lang, title, page }

function codeTitle(code, lang) {
  const match = code.match(/<title>([^<]{1,80})<\/title>/i);
  if (match) return match[1].trim();
  return lang.startsWith("py") ? "Python" : ["js", "javascript"].includes(lang) ? "JavaScript" : "Preview";
}

// The page that runs this code
function pageFor(code, lang, pre) {
  if (lang.startsWith("py")) return pythonRunnerPage(code);
  if (["js", "javascript"].includes(lang)) return javascriptRunnerPage(code);
  return htmlPreviewPage(code, pre);
}

// Open the panel for one code block
function openCanvasFor(pre) {
  const code = pre.querySelector("code").textContent;
  let lang = pre.dataset.lang || "";
  if (!lang && /^\s*(<!doctype html|<html|<svg)/i.test(code)) lang = "html";
  canvasItem = { code, lang, title: codeTitle(code, lang), page: pageFor(code, lang, pre), pre };
  $("canvas-title").textContent = canvasItem.title;
  $("canvas").classList.remove("hidden");
  showCanvasTab("preview");
  runCanvas();
}

function runCanvas() {
  if (!canvasItem) return;
  const frame = $("canvas-frame");
  frame.srcdoc = canvasItem.page;
  frame.onload = () => { try { frame.focus(); } catch (e) { /* ignore */ } };   // so games get the keyboard
}

function showCanvasTab(tab) {
  document.querySelectorAll("#canvas-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.ctab === tab));
  $("canvas-code").classList.toggle("hidden", tab !== "code");
  if (tab === "code" && canvasItem) $("canvas-code").value = canvasItem.code;
}

// Type in the Code tab to change the code. The preview uses your version.
$("canvas-code").addEventListener("input", () => {
  if (!canvasItem) return;
  canvasItem.code = $("canvas-code").value;
  canvasItem.page = pageFor(canvasItem.code, canvasItem.lang, canvasItem.pre);
  canvasItem.changed = true;
});

function closeCanvas() {
  $("canvas").classList.add("hidden");
  $("canvas").classList.remove("full");
  $("canvas-frame").srcdoc = "";
  canvasItem = null;
}

$("canvas-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("[data-ctab]");
  if (!tab) return;
  showCanvasTab(tab.dataset.ctab);
  if (tab.dataset.ctab === "preview" && canvasItem && canvasItem.changed) { canvasItem.changed = false; runCanvas(); }
});
$("canvas-run").addEventListener("click", () => { showCanvasTab("preview"); runCanvas(); });
$("canvas-close").addEventListener("click", closeCanvas);
$("canvas-full").addEventListener("click", () => $("canvas").classList.toggle("full"));
$("canvas-copy").addEventListener("click", () => {
  if (!canvasItem) return;
  navigator.clipboard.writeText(canvasItem.code).then(() => toast("Code copied.")).catch(() => toast("Could not copy."));
});
$("canvas-download").addEventListener("click", () => {
  if (!canvasItem) return;
  const ext = canvasItem.lang.startsWith("py") ? "py" : ["js", "javascript"].includes(canvasItem.lang) ? "js" : "html";
  const name = (canvasItem.title.replace(/[^\w -]/g, "").trim() || "lucere") + "." + ext;
  const url = URL.createObjectURL(new Blob([ext === "html" ? canvasItem.page : canvasItem.code], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("canvas").classList.contains("full")) $("canvas").classList.remove("full");
});

// After an answer arrives: open the panel by itself for web pages, games and apps
function autoOpenCanvas(answerEl) {
  const blocks = Array.from(answerEl.querySelectorAll("pre[data-lang]"));
  const page = blocks.find((pre) => {
    const code = pre.querySelector("code").textContent;
    return ["html", "svg"].includes(pre.dataset.lang) || /^\s*(<!doctype html|<html|<svg)/i.test(code);
  });
  if (page && page.querySelector("code").textContent.split("\n").length > 12) { openCanvasFor(page); return; }
  if (currentSpace === "code") {
    const program = blocks.find((pre) => ["python", "py", "python3"].includes(pre.dataset.lang) &&
      /\b(print|plt\.|savefig|input)\b/.test(pre.querySelector("code").textContent));
    if (program) openCanvasFor(program);
  }
}

// A web page preview. If the answer also has separate CSS or JavaScript blocks, add them in.
function htmlPreviewPage(code, pre) {
  if (/^\s*<svg/i.test(code)) return '<body style="margin:0;display:grid;place-items:center;min-height:100vh">' + code + "</body>";
  const answer = pre.closest(".msg-ai") || document;
  let styles = "";
  let scripts = "";
  answer.querySelectorAll("pre[data-lang]").forEach((block) => {
    const lang = block.dataset.lang;
    const text = block.querySelector("code").textContent;
    if (lang === "css" && !code.includes(text.trim().slice(0, 40))) styles += text + "\n";
    if (["js", "javascript"].includes(lang) && !code.includes(text.trim().slice(0, 40))) scripts += text + "\n";
  });
  let page = code;
  if (styles) page = page.includes("</head>") ? page.replace("</head>", "<style>" + styles + "</style></head>") : "<style>" + styles + "</style>" + page;
  if (scripts) page = page.includes("</body>") ? page.replace("</body>", "<script>" + scripts + "<\/script></body>") : page + "<script>" + scripts + "<\/script>";
  return page;
}

// Safe to put inside a <script> tag
function scriptString(text) {
  return JSON.stringify(text).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

// Output frames tell Lucere how tall they are, so they fit their contents
const SIZE_REPORTER = "<script>function lucereSize(){parent.postMessage({lucereHeight:document.documentElement.scrollHeight},'*');}" +
  "new MutationObserver(lucereSize).observe(document.documentElement,{childList:true,subtree:true,characterData:true});" +
  "addEventListener('load',lucereSize);document.addEventListener('load',lucereSize,true);<\/script>";

window.addEventListener("message", (e) => {
  if (!e.data || typeof e.data.lucereHeight !== "number") return;
  document.querySelectorAll("iframe.runner").forEach((frame) => {
    if (frame.contentWindow === e.source) frame.style.height = Math.min(Math.max(e.data.lucereHeight + 4, 90), 720) + "px";
  });
});

const RUNNER_STYLE = "<style>body{font:13.5px/1.55 ui-monospace,Menlo,monospace;margin:14px;color:#1e1a16;background:#fffdf9}" +
  "pre{white-space:pre-wrap;word-break:break-word;margin:0}.err{color:#c8372d}.status{color:#716859;font-family:system-ui,sans-serif;margin-bottom:8px}" +
  "img{max-width:100%;display:block;margin:10px 0;border:1px solid #e2dbcc;border-radius:8px;background:#fff}</style>";

// Runs Python in the browser with Pyodide. Shows printed text, errors, charts and saved pictures.
const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.js";

function pythonRunnerPage(code) {
  return "<!doctype html><html><head>" + RUNNER_STYLE + SIZE_REPORTER + "</head><body>" +
    '<div class="status" id="status">Starting Python… (the first run takes a few seconds)</div><pre id="out"></pre><div id="pics"></div>' +
    '<script src="' + PYODIDE_URL + '"><\/script><script>' +
    "const CODE=" + scriptString(code) + ";" +
    "const out=document.getElementById('out'),status=document.getElementById('status'),pics=document.getElementById('pics');" +
    "function write(t,cls){const s=document.createElement('span');if(cls)s.className=cls;s.textContent=t+'\\n';out.append(s);}" +
    "function show(src){const i=document.createElement('img');i.src=src;pics.append(i);}" +
    "(async()=>{try{" +
    "if(typeof loadPyodide!=='function')throw new Error('Could not load Python. Check your internet connection.');" +
    "const py=await loadPyodide({stdout:t=>write(t),stderr:t=>write(t,'err')});" +
    "py.setStdin({stdin:()=>window.prompt('The program asks for input:')||''});" +
    "status.textContent='Getting the packages this code needs…';" +
    "await py.loadPackagesFromImports(CODE);" +
    "py.runPython(\"import os\\nos.makedirs('/home/pyodide/run',exist_ok=True)\\nos.chdir('/home/pyodide/run')\");" +
    "if(/matplotlib|pyplot/.test(CODE)){py.runPython(\"import matplotlib\\nmatplotlib.use('AGG')\\nimport matplotlib.pyplot as plt\\nplt.show=lambda *a,**k:None\");}" +
    "status.textContent='Running…';" +
    "await py.runPythonAsync(CODE);" +
    "if(/matplotlib|pyplot/.test(CODE)){const figs=py.runPython(\"import io,base64,matplotlib.pyplot as plt\\nr=[]\\nfor n in plt.get_fignums():\\n  b=io.BytesIO();plt.figure(n).savefig(b,format='png',dpi=110,bbox_inches='tight');r.append(base64.b64encode(b.getvalue()).decode())\\nr\").toJs();figs.forEach(f=>show('data:image/png;base64,'+f));}" +
    "const files=py.runPython(\"import os,base64\\n[[f,base64.b64encode(open(f,'rb').read()).decode()] for f in sorted(os.listdir('.')) if f.lower().endswith(('.png','.jpg','.jpeg','.gif','.svg'))]\").toJs();" +
    "files.forEach(([name,data])=>{write('Saved picture: '+name);const t=name.toLowerCase().endsWith('.svg')?'image/svg+xml':name.toLowerCase().endsWith('.png')?'image/png':name.toLowerCase().endsWith('.gif')?'image/gif':'image/jpeg';show('data:'+t+';base64,'+data);});" +
    "status.textContent='Finished.';if(!out.textContent&&!pics.children.length)write('(The program finished without printing anything.)');" +
    "}catch(e){status.textContent='Stopped with an error:';write(String(e.message||e).split('\\n').slice(-8).join('\\n'),'err');}})();" +
    "<\/script></body></html>";
}

// Runs JavaScript and shows what it logs
function javascriptRunnerPage(code) {
  return "<!doctype html><html><head>" + RUNNER_STYLE + SIZE_REPORTER + "</head><body><div class=\"status\" id=\"status\">Running…</div><pre id=\"out\"></pre><script>" +
    "const out=document.getElementById('out');" +
    "function write(a,cls){const s=document.createElement('span');if(cls)s.className=cls;s.textContent=a.map(x=>typeof x==='object'?JSON.stringify(x,null,2):String(x)).join(' ')+'\\n';out.append(s);}" +
    "console.log=(...a)=>write(a);console.info=console.log;console.warn=(...a)=>write(a,'err');console.error=(...a)=>write(a,'err');" +
    "window.onerror=(m)=>{write([m],'err');document.getElementById('status').textContent='Stopped with an error:';};" +
    "<\/script><script>" + code.replace(/<\/script/gi, "<\\/script") + "<\/script><script>" +
    "document.getElementById('status').textContent=out.textContent?'Finished.':'Finished (nothing was logged).';<\/script></body></html>";
}

const FORMAT_NAMES = { docx: "Word file", pdf: "PDF", pptx: "PowerPoint", xlsx: "Excel file" };
const STEP_ICONS = { search: "🔍", image: "🖼️", doc: "📄", cards: "🗂️", quiz: "❓", calendar: "📅", mail: "✉️" };
const TYPE_NAMES = {
  notes: "Study notes", summary: "Summary", flashcards: "Flashcards", quiz: "Quiz",
  slides: "Slides", report: "Report", document: "Document",
};

// Writes an answer into a bubble, with everything that came with it
function fillAiBubble(el, text, extra) {
  extra = extra || {};
  el.innerHTML = "";

  if (Array.isArray(extra.steps) && extra.steps.length) {
    const details = document.createElement("details");
    details.className = "steps";
    const summary = document.createElement("summary");
    const seconds = extra.seconds ? " in " + (extra.seconds < 60 ? extra.seconds + "s" : Math.floor(extra.seconds / 60) + "m " + extra.seconds % 60 + "s") : "";
    summary.textContent = (extra.auto ? "Agent switched on · " : "") + "Worked through " + extra.steps.length + (extra.steps.length === 1 ? " step" : " steps") + seconds;
    details.append(summary, stepsList(extra.plan || [], extra.steps, false));
    el.append(details);
  }

  const body = document.createElement("div");
  body.innerHTML = formatReply(text);
  el.append(body);
  drawMaths(body);

  const images = (extra.images || []).concat(extra.image ? [extra.image] : []);
  images.forEach((url) => el.append(imageBlock(url, text)));

  (extra.docs || []).forEach((ref) => el.append(docCard(ref)));
  (extra.files || []).forEach((file) => el.append(fileCard(file)));
  (extra.drafts || []).forEach((draft) => el.append(draftCard(draft)));

  // Several images were asked for: they are made one at a time
  if (Array.isArray(extra.nextImages) && extra.nextImages.length) {
    const next = extra.nextImages[0];
    el.append(makeButton("Make the next image: " + (next.length > 60 ? next.slice(0, 60) + "…" : next), "pill active next-image", () => makeNextImage(extra.nextImages)));
  }

  if (Array.isArray(extra.searched) && extra.searched.length) {
    const line = document.createElement("p");
    line.className = "note-line";
    line.textContent = "🔍 Searched for: " + extra.searched.join("  ·  ");
    el.append(line);
  }

  if (Array.isArray(extra.sources) && extra.sources.length) {
    const list = document.createElement("div");
    list.className = "sources";
    extra.sources.forEach((source, i) => {
      if (!/^https?:\/\//.test(source.url)) return;
      const link = document.createElement("a");
      link.className = "source";
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "[" + (i + 1) + "] " + source.title;
      link.title = source.url;
      list.append(link);
    });
    el.append(list);
  }

  // The answer may be out of date: offer a web search in one tap
  if (extra.suggestSearch) {
    const offer = document.createElement("div");
    offer.className = "search-offer";
    const why = document.createElement("span");
    why.textContent = "This may have changed recently.";
    const btn = document.createElement("button");
    btn.className = "pill active";
    btn.textContent = "🌐 Search the web for the latest";
    btn.addEventListener("click", () => {
      if (busy) { toast("Wait for the answer to finish first."); return; }
      offer.remove();
      sendChat(extra.suggestSearch, { search: true });
    });
    offer.append(why, btn);
    el.append(offer);
  }

  if (extra.note) {
    const note = document.createElement("p");
    note.className = "note-line";
    note.textContent = extra.note;
    el.append(note);
  }

  const madeSomething = (extra.docs || []).length || (extra.files || []).length || (extra.drafts || []).length || images.length;
  if (!madeSomething && text) el.append(answerActions(text));
}

function agentLine() {
  const line = document.createElement("div");
  line.className = "agent-line";
  line.textContent = "✨ Agent switched on: this needs more than one step.";
  return line;
}

/* The agent's plan with ticks, and under each part what it did (like a to-do list that fills in) */
function stepsList(plan, steps, live) {
  const list = document.createElement("ol");
  list.className = "plan";
  const reached = steps.reduce((most, step) => Math.max(most, step.plan || 0), 0);
  const running = steps.some((step) => step.state === "running");

  const actionLine = (step) => {
    const line = document.createElement("div");
    line.className = "act " + (step.state || "done");
    const icon = document.createElement("span");
    icon.className = "act-icon";
    icon.textContent = STEP_ICONS[step.icon] || "•";
    const words = document.createElement("span");
    const main = document.createElement("span");
    main.className = "act-say";
    main.textContent = step.say || step.text;
    words.append(main);
    const more = [step.say ? step.text : "", step.detail].filter(Boolean).join(" · ");
    if (more) {
      const small = document.createElement("span");
      small.className = "act-more";
      small.textContent = more;
      words.append(small);
    }
    line.append(icon, words);
    return line;
  };
  const row = (label, state, actions) => {
    const li = document.createElement("li");
    li.className = "plan-" + state;
    const head = document.createElement("div");
    head.className = "plan-head";
    const mark = document.createElement("span");
    mark.className = "mark";
    mark.textContent = { done: "✓", failed: "!", skipped: "–" }[state] || "";
    const words = document.createElement("span");
    words.textContent = label;
    head.append(mark, words);
    li.append(head);
    actions.forEach((step) => li.append(actionLine(step)));
    list.append(li);
  };

  if (!plan.length) {
    steps.forEach((step) => row(step.say || step.text, step.state || "done", []));
    return list;
  }
  plan.forEach((label, i) => {
    const mine = steps.filter((step) => (step.plan || Math.max(1, Math.min(reached, plan.length))) === i + 1);
    let state;
    if (mine.some((step) => step.state === "running")) state = "running";
    else if (mine.length) state = mine[mine.length - 1].state === "failed" ? "failed" : "done";
    else if (live) state = i + 1 < reached ? "skipped" : (reached === 0 && i === 0 ? "running" : "waiting");
    else state = i === plan.length - 1 ? "done" : "skipped";   // the last part is often just the written answer
    if (live && state === "done" && i + 1 === reached && !running) state = "running";
    row(label, state, mine);
  });
  return list;
}

// Copy, save as a file, or try again: one tap under every answer
function answerActions(text) {
  const row = document.createElement("div");
  row.className = "answer-actions";
  const add = (label, title, onClick) => {
    const btn = makeButton(label, "mini", onClick);
    btn.title = title;
    row.append(btn);
    return btn;
  };
  add("Copy", "Copy this answer", async () => {
    try { await navigator.clipboard.writeText(text); toast("Copied."); }
    catch (e) { toast("Could not copy. Select the text and copy it."); }
  });
  if (text.length > 500 && !/```/.test(text)) {
    const title = answerTitle(text, "");
    add("PDF", "Save as a PDF", () => downloadAs("pdf", { title, body: cleanAnswer(text) }));
    add("Word", "Save as a Word file", () => downloadAs("docx", { title, body: cleanAnswer(text) }));
    add("Slides", "Turn this into slides", () => {
      if (busy) { toast("Wait for the answer to finish first."); return; }
      makeThing("slides", title, { source: cleanAnswer(text), shown: "Turn this into slides: " + title });
    });
  }
  add("Try again", "Get a new answer", tryAgain).classList.add("retry");
  return row;
}

// Answer the last question again
function tryAgain() {
  if (busy) { toast("Wait for the answer to finish first."); return; }
  const chat = currentChat ? findChat(currentChat) : null;
  const n = chat ? chat.messages.length : 0;
  if (n < 2 || chat.messages[n - 1].role !== "model" || chat.messages[n - 2].role !== "user") return;
  const question = chat.messages[n - 2];
  const old = chat.messages[n - 1];
  chat.messages.splice(n - 2, 2);
  saveChats();
  thread.lastElementChild.remove();
  thread.lastElementChild.remove();
  sendChat(question.text, { shown: question.shown, search: searchOn || !!(old.sources && old.sources.length) });
}

// Cut the chatty first and last lines ("Sure! Here is your essay:", "Let me know if...")
function cleanAnswer(text) {
  let lines = text.trim().split("\n");
  if (lines.length > 2 && /^(sure|certainly|of course|absolutely|here('s| is| are)|okay|great|no problem)\b.{0,160}[:!.]\s*$/i.test(lines[0].trim())) lines.shift();
  while (lines.length > 2 && (!lines[lines.length - 1].trim() || /^\**(let me know|would you like|do you want|want me to|if you('d| would)? (like|want|need)|feel free|i can also|hope this)/i.test(lines[lines.length - 1].trim()))) lines.pop();
  return lines.join("\n").trim();
}
function answerTitle(text, asked) {
  const first = cleanAnswer(text).split("\n").find((line) => line.trim()) || "";
  const heading = first.match(/^\s*(?:#+\s*(.+)|\*\*(.+?)\*\*:?\s*)$/);
  const title = heading ? (heading[1] || heading[2]) : (asked || first);
  return title.replace(/[*#_`$]/g, "").trim().slice(0, 70) || "Lucere answer";
}

// Build a real file and download it
async function downloadAs(format, doc) {
  toast("Making your " + FORMAT_NAMES[format] + "…", 2000);
  try {
    const data = await api("/export", { format, title: doc.title, body: doc.body, cards: doc.cards || null, questions: doc.questions || null });
    const link = document.createElement("a");
    link.href = data.url;
    link.download = data.filename;
    document.body.append(link);
    link.click();
    link.remove();
    return data;
  } catch (err) {
    toast(errorText(err));
    return null;
  }
}

function imageBlock(url, alt) {
  const wrap = document.createElement("div");
  const img = document.createElement("img");
  img.className = "made-image";
  img.src = url;
  img.alt = alt || "Image made by Lucere";
  img.addEventListener("load", scrollToBottom);
  img.addEventListener("error", () => { wrap.textContent = "(This image is no longer on the server.)"; });
  const actions = document.createElement("div");
  actions.className = "image-actions";
  const save = document.createElement("a");
  save.className = "pill";
  save.href = url;
  save.download = url.endsWith(".png") ? "lucere-image.png" : "lucere-image.jpg";
  save.textContent = "Download";
  actions.append(save, makeButton("Make another", "pill", () => pickAction("image")));
  wrap.append(img, actions);
  return wrap;
}

function docCard(ref) {
  const doc = library.find((d) => d.id === ref.id);
  const card = document.createElement("div");
  card.className = "out-card";
  const what = document.createElement("div");
  what.className = "what";
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = (doc ? "Saved to Library · " : "Deleted from Library · ") + (TYPE_NAMES[ref.type] || "Document");
  const title = document.createElement("strong");
  title.textContent = ref.title;
  what.append(tag, title);
  card.append(what);
  if (doc) {
    const label = doc.type === "quiz" ? "Start quiz" : doc.type === "flashcards" ? "Study cards" : "Open";
    card.append(makeButton(label, "pill active", () => openDocument(doc)));
  }
  return card;
}

function fileCard(file) {
  const format = file.format || ((file.name || "").match(/\.(pdf|docx|pptx|xlsx)$/i) || [])[1];
  const card = document.createElement("div");
  card.className = "out-card";
  const what = document.createElement("div");
  what.className = "what";
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = format ? FORMAT_NAMES[format.toLowerCase()] : "Calendar event";
  const name = document.createElement("strong");
  name.textContent = file.name;
  what.append(tag, name);
  card.append(what);
  const doc = file.docId ? library.find((d) => d.id === file.docId) : null;
  if (format && doc) {
    // Made fresh from the Library each time, so the button never stops working
    card.append(makeButton("Download", "pill active", () => downloadAs(format.toLowerCase(), doc)));
    return card;
  }
  const link = document.createElement("a");
  link.className = "pill active";
  link.href = file.url;
  link.textContent = format ? "Download" : "Add to calendar";
  card.append(link);
  return card;
}

// An email you can edit and send right in the chat. Nothing is sent until you confirm.
function draftCard(draft) {
  const card = document.createElement("div");
  card.className = "out-card draft-card";
  card.innerHTML =
    '<span class="tag">Email · not sent yet</span>' +
    '<label class="mini-field">To <input type="email" class="d-to" placeholder="name@example.com"></label>' +
    '<div class="ask-details hidden"><label class="mini-field">What should the email say?' +
    '<textarea class="d-about" rows="2" placeholder="For example: I\'ll be 10 minutes late to the meeting tomorrow"></textarea></label>' +
    '<div class="row-buttons"><button class="pill active d-write">Write it</button></div></div>' +
    '<div class="draft-fields"><label class="mini-field">Subject <input class="d-subject"></label>' +
    '<label class="mini-field">Message <textarea class="d-body" rows="7"></textarea></label>' +
    '<div class="row-buttons"><button class="pill active d-send">Send…</button>' +
    '<button class="pill d-mail">Open in mail app</button><button class="pill d-copy">Copy</button></div></div>';
  const q = (sel) => card.querySelector(sel);
  q(".d-to").value = draft.to || "";
  q(".d-subject").value = draft.subject || "";
  q(".d-body").value = draft.body || "";
  if (draft.needs_details && !draft.body) {
    q(".ask-details").classList.remove("hidden");
    q(".draft-fields").classList.add("hidden");
  }
  const current = () => ({ to: q(".d-to").value.trim(), subject: q(".d-subject").value, body: q(".d-body").value, reply_to_id: draft.reply_to_id || "" });

  q(".d-write").addEventListener("click", async () => {
    const btn = q(".d-write");
    const about = q(".d-about").value.trim();
    if (!about) { toast("Say what the email should be about."); return; }
    btn.disabled = true;
    btn.textContent = "Writing…";
    try {
      const data = await api("/email/draft", { kind: "new", wish: about + (draft.to_name ? " (The email is to " + draft.to_name + ".)" : ""), tone: "friendly" });
      q(".d-subject").value = data.subject;
      q(".d-body").value = data.body;
      q(".ask-details").classList.add("hidden");
      q(".draft-fields").classList.remove("hidden");
    } catch (err) {
      toast(errorText(err));
    } finally {
      btn.disabled = false;
      btn.textContent = "Write it";
      refreshInfo();
    }
  });
  q(".d-send").addEventListener("click", () => confirmAndSend(current(), (sent) => {
    if (!sent) return;
    q(".tag").textContent = "Email · sent to " + sent.to;
    card.querySelectorAll("input, textarea, .d-send").forEach((el) => { el.disabled = true; });
  }));
  q(".d-mail").addEventListener("click", () => openInMailApp(current()));
  q(".d-copy").addEventListener("click", () => {
    const d = current();
    navigator.clipboard.writeText("Subject: " + d.subject + "\n\n" + d.body).then(() => toast("Draft copied.")).catch(() => toast("Could not copy."));
  });
  return card;
}

// Remember addresses you send to, so "email Vijesh" finds him next time
let contacts = load("lucere-contacts", {});
function rememberContact(name, address) {
  if (!address || !/@/.test(address)) return;
  const key = (name || address.split("@")[0]).trim().toLowerCase().slice(0, 60);
  contacts[key] = address;
  store("lucere-contacts", contacts);
}

function openInMailApp(d) {
  const link = "mailto:" + encodeURIComponent(d.to) + "?subject=" + encodeURIComponent(d.subject) + "&body=" + encodeURIComponent(d.body);
  if (link.length > 1900) toast("Long email: if it is cut short in your mail app, use Copy instead.");
  window.location.href = link;
}

/* ---------- 8. Composer ---------- */

let currentMode = load("lucere-mode", "normal");
let searchOn = load("lucere-search", false);
let currentSpace = "chat";     // chat, study, code or agent
let pendingAction = null;      // something to make, waiting for a description
let attachment = null;         // { kind: "file" | "photo", name, text | mime, data, preview }

const DEFAULT_PLACEHOLDER = "Ask anything, or paste what you are working on";
const SPACE_TEXT = {
  chat: "Ask anything: daily questions, writing, maths, code or studies.",
  study: "Pick a study tool below, then type a topic or attach your notes.",
  code: "Paste code or ask a coding question. Web pages you make can be previewed right here.",
  agent: "Give Lucere a task. It plans the steps and uses tools: web search, documents, images, calendar and email.",
};
const SPACE_PLACEHOLDERS = {
  chat: DEFAULT_PLACEHOLDER,
  study: "Pick a tool below, or ask a study question",
  code: "Paste your code or ask a coding question",
  agent: "Describe the task, e.g. research electric cars and make me slides",
};
const ACTION_PLACEHOLDERS = {
  image: "Describe one image: what is in it, where, and the style",
  slides: "What should the slides be about? You can also attach notes",
  report: "What should the report be about? You can also attach notes",
  notes: "Type a topic for study notes, or attach your notes",
  flashcards: "Type a topic for flashcards, or attach your notes",
  quiz: "Type a topic for the quiz, or attach your notes",
  summary: "Paste the text to summarise, or attach a file",
};

function refreshBox() {
  box.style.height = "auto";
  box.style.height = Math.min(box.scrollHeight, 220) + "px";
  sendBtn.classList.toggle("stop", busy);
  sendBtn.setAttribute("aria-label", busy ? "Stop" : "Send");
  sendBtn.title = busy ? "Stop" : "Send";
  sendBtn.disabled = !busy && !box.value.trim() && !attachment;
}

function setBusy(on) {
  if (on && !busy) stopper = new AbortController();
  busy = on;
  refreshBox();
}

box.addEventListener("input", refreshBox);
box.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
});
sendBtn.addEventListener("click", () => {
  if (busy) { if (stopper) stopper.abort(); return; }
  send();
});

function drawModes() {
  document.querySelectorAll(".mode").forEach((btn) => btn.classList.toggle("active", btn.dataset.mode === currentMode));
}

$("modes").addEventListener("click", (e) => {
  const btn = e.target.closest(".mode");
  if (!btn) return;
  currentMode = btn.dataset.mode;
  store("lucere-mode", currentMode);
  drawModes();
  if (currentMode === "deep") toast("Deep mode thinks harder and double-checks, so answers take longer.");
});

function drawSearch() { $("search-toggle").classList.toggle("on", searchOn); }

$("search-toggle").addEventListener("click", () => {
  searchOn = !searchOn;
  store("lucere-search", searchOn);
  drawSearch();
  toast(searchOn ? "Web search on: answers use up-to-date results and show sources." : "Web search off.");
});

function placeholderNow() {
  if (pendingAction) return ACTION_PLACEHOLDERS[pendingAction];
  if (attachment && attachment.kind === "photo") return "Ask about this photo";
  return SPACE_PLACEHOLDERS[currentSpace];
}

function enterSpace(space) {
  currentSpace = space;
  cancelPending();
  ["main", "study", "code", "agent"].forEach((name) => {
    $("pills-" + name).classList.toggle("hidden", (name === "main" ? "chat" : name) !== space);
  });
  $("hero-sub").textContent = SPACE_TEXT[space];
  const badge = $("space-badge");
  badge.classList.toggle("hidden", space === "chat");
  badge.textContent = { study: "Study space", code: "Code space · coding models", agent: "Agent · plans and uses tools" }[space] || "";
  $("modes").classList.toggle("hidden", space === "agent");
  $("search-toggle").classList.toggle("hidden", space === "agent");
  box.placeholder = placeholderNow();
  showView("chat-view");
}

function pickAction(action) {
  pendingAction = action;
  document.querySelectorAll("[data-make]").forEach((p) => p.classList.toggle("active", p.dataset.make === action));
  box.placeholder = placeholderNow();
  showView("chat-view");
  box.focus();
}

function cancelPending() {
  pendingAction = null;
  document.querySelectorAll("[data-make]").forEach((p) => p.classList.remove("active"));
  box.placeholder = placeholderNow();
}

document.querySelectorAll(".pills, .plus-menu").forEach((row) => {
  row.addEventListener("click", (e) => {
    const pill = e.target.closest("button");
    if (!pill) return;
    if (pill.dataset.openSpace) return enterSpace(pill.dataset.openSpace);
    if (pill.hasAttribute("data-back")) return enterSpace("chat");
    if (pill.dataset.make) {
      closeMenus();
      return pendingAction === pill.dataset.make ? cancelPending() : pickAction(pill.dataset.make);
    }
    if (pill.dataset.text) {
      box.value = pill.dataset.text;
      refreshBox();
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
  });
});

$("plus").addEventListener("click", (e) => {
  e.stopPropagation();
  const menu = $("plus-menu");
  const wasHidden = menu.classList.contains("hidden");
  closeMenus();
  if (wasHidden) menu.classList.remove("hidden");
});
$("plus-menu").addEventListener("click", (e) => e.stopPropagation());

$("pick-file").addEventListener("click", () => { closeMenus(); $("file-input").click(); });
$("pick-photo").addEventListener("click", () => { closeMenus(); $("photo-input").click(); });
$("pick-cutout").addEventListener("click", () => { closeMenus(); $("cutout-input").click(); });

$("file-input").addEventListener("change", async () => {
  const file = $("file-input").files[0];
  $("file-input").value = "";
  if (!file) return;
  if (file.size > 12 * 1024 * 1024) { toast("That file is too big. The limit is 12 MB."); return; }
  showAttachment("Reading " + file.name + "…");
  const form = new FormData();
  form.append("file", file);
  try {
    const res = await fetch("/read-file", { method: "POST", body: form, headers: keyHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not read that file.");
    attachment = { kind: "file", name: data.name, text: data.text };
    showAttachment("📎 " + data.name + (data.cut ? " (first part only)" : ""));
    box.focus();
  } catch (err) {
    clearAttachment();
    toast(errorText(err));
  }
  refreshBox();
});

// Shrink a photo before sending, so big phone photos upload quickly
function shrinkPhoto(file, maxSide) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
        resolve({ mime: "image/jpeg", data: dataUrl.split(",")[1], preview: dataUrl });
      };
      img.onerror = () => reject(new Error("Could not open that photo. Try a JPG or PNG."));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("Could not read that photo."));
    reader.readAsDataURL(file);
  });
}

$("photo-input").addEventListener("change", async () => {
  const file = $("photo-input").files[0];
  $("photo-input").value = "";
  if (!file) return;
  try {
    const photo = await shrinkPhoto(file, 1280);
    attachment = Object.assign({ kind: "photo", name: file.name }, photo);
    showAttachment("📷 " + file.name, photo.preview);
    box.placeholder = placeholderNow();
    box.focus();
  } catch (err) {
    toast(err.message);
  }
  refreshBox();
});

$("cutout-input").addEventListener("change", async () => {
  const file = $("cutout-input").files[0];
  $("cutout-input").value = "";
  if (!file || busy) return;
  let photo;
  try { photo = await shrinkPhoto(file, 1600); } catch (err) { toast(err.message); return; }
  setChatting(true);
  addUserBubble("Remove the background\n📷 " + file.name, photo.preview);
  const thinking = startThinking("Removing the background");
  setBusy(true);
  try {
    const data = await api("/remove-background", { image: { mime: photo.mime, data: photo.data } });
    thinking.done();
    const caption = "Here is your photo with the background removed.";
    fillAiBubble(thinking.el, caption, { images: [data.url] });
    rememberExchange({ role: "user", text: "Remove the background from " + file.name }, { role: "model", text: caption, images: [data.url] }, "Background removed");
  } catch (err) {
    showError(thinking, err);
  } finally {
    setBusy(false);
  }
});

function showAttachment(label, thumbUrl) {
  $("attach-name").textContent = label;
  $("attach-thumb").classList.toggle("hidden", !thumbUrl);
  if (thumbUrl) $("attach-thumb").src = thumbUrl;
  $("attach-chip").classList.remove("hidden");
}

function clearAttachment() {
  attachment = null;
  $("attach-chip").classList.add("hidden");
  $("attach-thumb").classList.add("hidden");
  box.placeholder = placeholderNow();
  refreshBox();
}
$("attach-remove").addEventListener("click", clearAttachment);

/* Voice typing: record in the browser, then the server turns the recording into text. */
let recorder = null;
let voiceStarting = false;
$("voice").addEventListener("click", async () => {
  if (recorder) { recorder.stop(); return; }
  if (voiceStarting) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    toast("This browser cannot record here. On your Mac, open http://127.0.0.1:5001.");
    return;
  }
  voiceStarting = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    toast(err.name === "NotFoundError" ? "No microphone was found."
      : "The microphone is blocked. Allow it for this site in your browser settings (on a Mac also in System Settings, Privacy & Security, Microphone).");
    voiceStarting = false;
    return;
  }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  const limit = setTimeout(() => recorder && recorder.stop(), 60000);
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = async () => {
    clearTimeout(limit);
    const type = recorder.mimeType || "audio/webm";
    recorder = null;
    stream.getTracks().forEach((t) => t.stop());
    $("voice").classList.remove("on");
    toast("Writing what you said…");
    try {
      const headers = keyHeaders();
      headers["Content-Type"] = type;
      const res = await fetch("/transcribe", { method: "POST", headers, body: new Blob(chunks, { type }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Voice typing failed (status " + res.status + ").");
      box.value = (box.value + " " + data.text).trim();
      refreshBox();
    } catch (err) {
      toast(errorText(err));
    }
  };
  recorder.start();
  voiceStarting = false;
  $("voice").classList.add("on");
  toast("Listening… tap the mic again when you finish.");
});

/* ---------- 9. Sending: chat and agent ---------- */

/* What Lucere can use again in this chat: documents, images, code and long answers.
   The brain (brain.py) gets this list, so "into PDF" or "make it shorter" means the right thing. */
function chatThings() {
  const chat = currentChat ? findChat(currentChat) : null;
  if (!chat) return [];
  let found = [];
  chat.messages.forEach((m, i) => {
    if (m.role !== "model") return;
    const before = chat.messages[i - 1];
    const asked = before && before.role === "user" ? (before.shown || before.text).slice(0, 200) : "";
    const docs = (m.docs || []).map((ref) => library.find((d) => d.id === ref.id)).filter(Boolean);
    docs.forEach((doc) => {
      found = found.filter((t) => t.doc !== doc);   // the newest mention counts
      found.push({ kind: doc.type === "document" ? "report" : doc.type, title: doc.title, asked, doc, body: doc.body });
    });
    (m.images || []).slice(-1).forEach((url) => found.push({ kind: "image", title: (m.context || asked || "image").replace(/^.*?description: /, "").slice(0, 110), asked, url, made: m.context || "" }));
    if (docs.length || (m.images || []).length || (m.drafts || []).length) return;
    if (/```/.test(m.text)) found.push({ kind: "code", title: asked.slice(0, 80) || "code", asked, body: m.text });
    else if (m.text.length > 350) found.push({ kind: "answer", title: answerTitle(m.text, asked), asked, body: cleanAnswer(m.text) });
  });
  return found.slice(-8).map((t, i) => Object.assign(t, { n: i + 1 }));
}
const thingsToSend = (things) => things.map((t) => ({ n: t.n, kind: t.kind, title: t.title, asked: t.asked, opening: (t.body || "").slice(0, 150) }));

// What Lucere remembers about something it made, for follow-up questions
function docContext(doc) {
  const name = (TYPE_NAMES[doc.type] || "document").toLowerCase();
  let content = doc.body || "";
  if (doc.type === "quiz" && doc.questions) content = quizToText(doc.questions);
  if (doc.type === "flashcards" && doc.cards) content = cardsToText(doc.cards);
  return "I made " + name + " titled \"" + doc.title + "\" and saved it to the Library. Here is what it contains:\n" +
    content.slice(0, 9000);
}

/* Memory. Two parts:
   - each chat has a summary of its older messages, so long chats are never forgotten
   - "facts" are lasting things the person said about themselves. They can see and delete them in Settings */
let memory = Object.assign({ on: true, facts: [] }, load("lucere-memory", {}));
if (!Array.isArray(memory.facts)) memory.facts = [];
const ABOUT_ME = /\b(i am|i'm|im|i was|my name|call me|my|i (study|like|love|hate|prefer|live|go to|work|play|want to be|always|never|speak|learn)|remember|forget|don't call|from now on)\b/i;
const KEEP_FULL = 12;   // the newest messages are always sent word for word

function memoryToSend() {
  const chat = currentChat ? findChat(currentChat) : null;
  return { summary: (chat && chat.summary) || "", facts: memory.on ? memory.facts : [] };
}

// Runs quietly after an answer
async function updateMemory(chat, userText) {
  const upTo = chat.messages.length - KEEP_FULL;
  const from = Math.min(chat.summed || 0, chat.messages.length);
  const longChat = upTo - from >= 6;
  const personal = memory.on && ABOUT_ME.test(userText.slice(0, 600));
  if (!longChat && !personal) return;
  const messages = longChat ? chat.messages.slice(from, upTo) : [];
  const newest = personal ? [{ role: "user", text: userText.slice(0, 1500) }] : [];
  const factsBefore = memory.facts;
  try {
    const data = await api("/remember", {
      memory: { summary: chat.summary || "", facts: factsBefore },
      messages: messages.map((m) => ({ role: m.role, text: (m.context || m.text).slice(0, 3000) })).concat(newest),
      want_facts: memory.on,
    });
    if (!data.updated) return;
    if (longChat) { chat.summary = data.summary; chat.summed = upTo; saveChats(); }
    // Skip the facts if they were changed in Settings while this was running
    if (memory.on && memory.facts === factsBefore && Array.isArray(data.facts) && JSON.stringify(data.facts) !== JSON.stringify(factsBefore)) {
      const added = data.facts.length > factsBefore.length;
      memory.facts = data.facts;
      store("lucere-memory", memory);
      toast(added ? "Remembered. See or delete it in Settings." : "Memory updated.");
    }
  } catch (e) { /* memory is a bonus: never bother the person about it */ }
}

function drawMemory() {
  const list = $("memory-list");
  list.innerHTML = "";
  if (!memory.facts.length) {
    const empty = document.createElement("li");
    empty.className = "hint";
    empty.textContent = "Nothing yet. Tell Lucere something like \"remember I'm in class 10\".";
    list.append(empty);
  }
  memory.facts.forEach((fact) => {
    const li = document.createElement("li");
    const words = document.createElement("span");
    words.textContent = fact;
    const del = makeButton("×", "mini", () => {
      memory.facts = memory.facts.filter((f) => f !== fact);
      store("lucere-memory", memory);
      drawMemory();
    });
    del.setAttribute("aria-label", "Forget: " + fact);
    li.append(words, del);
    list.append(li);
  });
}
$("memory-on").addEventListener("change", () => {
  memory.on = $("memory-on").checked;
  store("lucere-memory", memory);
});

// The photo Lucere edited last in this chat, so "make it brighter" edits it again
function lastEditedImage() {
  const chat = currentChat ? findChat(currentChat) : null;
  const last = chat && chat.messages[chat.messages.length - 1];
  return last && last.role === "model" && last.edited && last.images ? last.images[0] : null;
}

function earlierMessages() {
  const chat = currentChat ? findChat(currentChat) : null;
  // "context" holds what Lucere made (quiz questions, slide text...), so follow-ups like "harder" make sense.
  // Messages already in the chat's summary are not sent again.
  if (!chat) return [];
  const from = Math.max(chat.messages.length - 20, Math.min(chat.summed || 0, chat.messages.length));
  return chat.messages.slice(from).map((m) => ({ role: m.role, text: m.context || m.text }));
}

let autoTools = load("lucere-auto", true);

function send() {
  if (busy) return;
  const text = box.value.trim();
  if (pendingAction) return makeThing(pendingAction, text);
  if (currentSpace === "agent") return runAgent(text);
  if ((currentSpace === "chat" || currentSpace === "study") && autoTools) return smartSend(text);
  return sendChat(text);
}

// The next picture from a list like "3 logos"
function makeNextImage(list) {
  if (busy) { toast("Wait for the answer to finish first."); return; }
  return makeThing("image", list[0], { shown: "Next image: " + list[0], next: list.slice(1) });
}

// Work out what the person really wants (brain.py), then use the right tool
async function smartSend(text) {
  const photo = attachment && attachment.kind === "photo";
  if (!text || photo) return sendChat(text);

  const openNow = currentChat ? findChat(currentChat) : null;
  const newestAnswer = openNow && openNow.messages[openNow.messages.length - 1];
  if (newestAnswer && newestAnswer.nextImages && /^\s*(ok(ay)? |now |yes |the |make |do )*(next|another|continue|yes|go on|keep going)( one| image| picture)?( pls| please)?\W*$/i.test(text)) {
    return makeNextImage(newestAnswer.nextImages);
  }

  // Show the message straight away while Lucere works out what is wanted
  const things = chatThings();
  const early = [];
  setChatting(true);
  addUserBubble(text);
  early.push(thread.lastElementChild);
  const reading = startThinking("Reading your request");
  early.push(reading.el);
  box.value = "";
  setBusy(true);
  let decision = { action: "chat", topic: text, search: false };
  const slow = setTimeout(() => { if (stopper) { stopper.slow = true; stopper.abort(); } }, 9000);
  let stopped = false;
  try {
    decision = await api("/route", {
      message: text + (attachment ? "\n[The person attached a file: " + attachment.name + "]" : ""),
      history: earlierMessages().slice(-8), things: thingsToSend(things), memory: memoryToSend(),
    });
  } catch (err) {
    stopped = err.name === "AbortError" && !stopper.slow;   // too slow or offline: just chat
  }
  clearTimeout(slow);
  reading.done();
  early.forEach((el) => el.remove());
  setBusy(false);
  if (stopped) { setChatting(thread.children.length > 0); return restoreText(text); }

  const target = things.find((t) => t.n === decision.target) || null;
  switch (decision.action) {
    case "export": if (target) return exportThing(target, decision.format, text); break;
    case "revise": if (target) return reviseThing(target, decision.change || text, text); break;
    case "image": case "slides": case "report": case "notes": case "flashcards": case "quiz": case "summary":
      return makeThing(decision.action, decision.topic || text, {
        request: text, shown: text, format: decision.format, about: target && target.body ? target.body : "",
        source: target && target.body ? target.body : text.length > 400 && decision.action !== "image" ? text : "",
      });
    case "agent": return runAgent(text, true);
    case "code": return sendChat(text, { space: "code", decided: true });
    case "email": return composeEmail(text, decision.to || "", decision.about || "");
  }
  return sendChat(text, { search: searchOn || decision.search === true, decided: true });
}

// "Into PDF": turn something that already exists into a file. Nothing is rewritten.
async function exportThing(thing, format, text) {
  box.value = "";
  setChatting(true);
  addUserBubble(text);
  const thinking = startThinking("Making your " + FORMAT_NAMES[format]);
  setBusy(true);
  try {
    // An answer from the chat is saved to the Library first, so it can be opened again
    let doc = thing.doc || library.find((d) => d.body === thing.body);
    if (!doc) doc = saveDocument(thing.title, thing.body, "report");
    if (format === "pptx" && doc.type !== "slides") {
      thinking.setLabel("Turning it into slides");
      doc = await makeDocument("slides", doc.title, doc.body, { request: text });
    }
    const data = await downloadAs(format, doc);
    if (!data) throw new Error("Could not make the file. Please try again.");
    thinking.done();
    const caption = "Done. **" + doc.title + "** is now a " + FORMAT_NAMES[format] + ". If the download didn't start, press Download.";
    const extra = { files: [{ name: data.filename, format, docId: doc.id }], docs: [{ id: doc.id, title: doc.title, type: doc.type }] };
    fillAiBubble(thinking.el, caption, extra);
    rememberExchange({ role: "user", text }, Object.assign({ role: "model", text: caption }, extra,
      { context: "I turned \"" + doc.title + "\" into a " + FORMAT_NAMES[format] + ". " + docContext(doc) }), doc.title);
  } catch (err) {
    showError(thinking, err);
    restoreText(text);
  } finally {
    setBusy(false);
    scrollToBottom();
  }
}

// "Shorter", "harder", "add costs", "make the sky orange": change the thing itself
async function reviseThing(thing, change, text) {
  if (thing.kind === "image") return makeThing("image", change, { request: text, shown: text, previous: thing });
  const doc = thing.doc;
  if (!doc) return sendChat(text, { decided: true });
  if (doc.type === "quiz" || doc.type === "flashcards") {
    return makeThing(doc.type, doc.title, { request: text, shown: text, change, title: doc.title, old: doc.body });
  }
  box.value = "";
  setChatting(true);
  addUserBubble(text);
  const thinking = startThinking("Changing " + doc.title);
  setBusy(true);
  try {
    const data = await api("/revise", { body: doc.body, change });
    // The old version stays in the Library: the new one is saved next to it
    const fresh = saveDocument(doc.title, data.body, doc.type);
    thinking.done();
    const caption = "Done. Here is the new version of **" + doc.title + "**. The old one is still in your Library.";
    const extra = { docs: [{ id: fresh.id, title: fresh.title, type: fresh.type }] };
    fillAiBubble(thinking.el, caption, extra);
    rememberExchange({ role: "user", text }, Object.assign({ role: "model", text: caption, context: docContext(fresh) }, extra), doc.title);
  } catch (err) {
    showError(thinking, err);
    restoreText(text);
  } finally {
    setBusy(false);
    scrollToBottom();
    refreshInfo();
  }
}

async function sendChat(text, opts) {
  opts = opts || {};
  const useSearch = opts.search === undefined ? searchOn : opts.search;
  const space = opts.space || (currentSpace === "code" ? "code" : "chat");
  const photo = attachment && attachment.kind === "photo" ? attachment : null;
  if (!text && !photo) {
    if (attachment) toast("Type what you want to know about the file.");
    return;
  }

  const question = text || "What is in this photo? Explain it clearly.";
  let full = question;
  let shown = question;
  if (photo) {
    full = question + "\n[The person shared a photo: " + photo.name + "]";
    shown = question + "\n📷 " + photo.name;
  } else if (attachment) {
    full = question + "\n\n[Attached document: " + attachment.name + "]\n" + attachment.text.slice(0, 12000);
    shown = question + "\n📎 " + attachment.name;
  }

  if (opts.shown) shown = opts.shown;
  const earlier = earlierMessages();
  box.value = "";
  clearAttachment();
  setChatting(true);
  addUserBubble(shown, photo ? photo.preview : null);
  const label = useSearch ? "Searching the web" : photo ? "Working on your photo" : currentMode === "deep" ? "Thinking deeply" : "Thinking";
  const thinking = startThinking(label);
  setBusy(true);

  try {
    const data = await api("/chat", {
      message: full,
      history: earlier,
      mode: currentMode,
      space: space,
      search: useSearch,
      image: photo ? { mime: photo.mime, data: photo.data } : null,
      previous_image: photo ? null : lastEditedImage(),
      instructions: projectInstructions(),
      memory: memoryToSend(),
      things: thingsToSend(chatThings()),
      decided: opts.decided === true,
    });
    thinking.done();
    const extra = { sources: data.sources || [], note: data.note || "", searched: data.searched || [] };
    if (data.next_images && data.next_images.length) extra.nextImages = data.next_images;
    if (data.suggest_search) extra.suggestSearch = data.suggest_search;
    if (Array.isArray(data.images) && data.images.length) extra.images = data.images;
    if (data.image_prompt) extra.context = data.reply + " I made it from this description: " + data.image_prompt;
    if (data.edited) extra.edited = true;
    fillAiBubble(thinking.el, data.reply, extra);
    autoOpenCanvas(thinking.el);
    const saved = rememberExchange({ role: "user", text: full, shown }, Object.assign({ role: "model", text: data.reply }, extra), question);
    if (saved.isNew) autoTitle(saved.chat, question);
  } catch (err) {
    showError(thinking, err);
    restoreText(text);
  } finally {
    setBusy(false);
    scrollToBottom();
    refreshInfo();
  }
}

// If sending failed, put the message back in the box so it is not lost
function restoreText(text) {
  if (!box.value.trim() && text) {
    box.value = text;
    refreshBox();
  }
}

// Read a reply that arrives one line at a time (each line is a small JSON event)
async function streamEvents(path, body, onEvent) {
  const res = await fetch(path, {
    method: "POST", signal: stopper ? stopper.signal : undefined,
    headers: Object.assign({ "Content-Type": "application/json" }, keyHeaders()), body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    let data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (data.code === "login") window.location.href = "/login";
    if (data.code === "add_key") keyBar(data.error);
    throw new Error(data.error || "Something went wrong (status " + res.status + ").");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let waiting = "";
  let final = null;
  const handle = (line) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "error") throw new Error(event.error);
    if (event.type === "done") final = event; else onEvent(event);
  };
  for (;;) {
    const { done, value } = await reader.read();
    waiting += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = waiting.split("\n");
    waiting = done ? "" : lines.pop();
    lines.forEach(handle);
    if (done) break;
  }
  if (final && final.no_key) suggestKey("none");
  if (!final) throw new Error("The connection stopped before the agent finished. Please try again.");
  return final;
}

// auto: Lucere switched the agent on by itself, because the task needs several steps
async function runAgent(text, auto) {
  if (!text) return;
  if (attachment && attachment.kind === "photo") {
    toast("The agent works with text and files. Ask about the photo in a normal chat.");
    return;
  }
  const earlier = earlierMessages();
  let task = text;
  if (attachment && attachment.kind === "file") {
    task = text + "\n\n[Attached document: " + attachment.name + "]\n" + attachment.text.slice(0, 12000);
  }
  box.value = "";
  clearAttachment();
  setChatting(true);
  addUserBubble(text);
  const started = Date.now();
  const live = document.createElement("div");
  live.className = "msg steps live";
  thread.append(live);
  const thinking = startThinking("Planning");
  let plan = [];
  const steps = [];
  if (auto) live.append(agentLine());
  setBusy(true);

  // Draw the plan again each time the agent does something
  const onEvent = (event) => {
    if (event.type === "plan") plan = event.plan || [];
    if (event.type === "step") {
      const at = steps.findIndex((step) => step.id === event.id);
      if (at === -1) steps.push(event); else steps[at] = event;
    }
    live.innerHTML = "";
    if (auto) live.append(agentLine());
    if (plan.length || steps.length) live.append(stepsList(plan, steps, true));
    thinking.setLabel(steps.some((step) => step.state === "running") ? "Working" : steps.length ? "Thinking about the next step" : "Starting");
    scrollToBottom();
  };

  try {
    const data = await streamEvents("/agent", {
      task, history: earlier, instructions: projectInstructions(), memory: memoryToSend(), things: thingsToSend(chatThings()),
    }, onEvent);
    live.remove();
    thinking.done();
    const out = data.outputs || {};
    const docs = (out.documents || []).map((d) => {
      let doc;
      if (d.type === "flashcards") doc = saveDocument(d.title, cardsToText(d.cards), "flashcards", { cards: d.cards });
      else if (d.type === "quiz") doc = saveDocument(d.title, quizToText(d.questions), "quiz", { questions: d.questions });
      else doc = saveDocument(d.title, d.body, d.type);
      return { id: doc.id, title: doc.title, type: doc.type };
    });
    // Tie each file to its document in the Library, so the Download button always works
    const files = (out.files || []).map((file) => {
      const doc = docs.find((d) => file.name.startsWith(d.title.replace(/[^\p{L}\p{N} .\-_()]/gu, "").trim().slice(0, 60)));
      return doc ? Object.assign({}, file, { docId: doc.id }) : file;
    });
    const extra = {
      auto: !!auto, plan: out.plan || [], seconds: Math.round((Date.now() - started) / 1000), steps: out.steps || [], sources: out.sources || [], images: out.images || [],
      docs, drafts: out.drafts || [], files, note: out.note || "",
    };
    fillAiBubble(thinking.el, data.reply, extra);
    const madeDocs = docs.map((ref) => library.find((d) => d.id === ref.id)).filter(Boolean);
    if (madeDocs.length) extra.context = data.reply + "\n\n" + madeDocs.map(docContext).join("\n\n").slice(0, 9000);
    const saved = rememberExchange({ role: "user", text: task, shown: text }, Object.assign({ role: "model", text: data.reply }, extra), text);
    if (saved.isNew) autoTitle(saved.chat, text);
  } catch (err) {
    // Keep the finished steps on screen, but nothing should look like it is still running
    steps.forEach((step) => { if (step.state === "running") step.state = "failed"; });
    live.innerHTML = "";
    if (steps.length) live.append(stepsList([], steps, false)); else live.remove();
    showError(thinking, err);
    restoreText(text);
  } finally {
    setBusy(false);
    scrollToBottom();
    refreshInfo();
  }
}

// "Email Vijesh saying …": a ready draft right in the chat
async function composeEmail(text, to, about) {
  box.value = "";
  clearAttachment();
  setChatting(true);
  addUserBubble(text);
  const thinking = startThinking(about ? "Writing your email" : "Getting an email ready");
  setBusy(true);
  try {
    const data = await api("/email/compose", { to, about, contacts });
    thinking.done();
    let caption;
    if (data.needs_details) caption = "Sure. What should the email " + (to ? "to " + to + " " : "") + "say?";
    else caption = "Here is your email" + (to ? " to " + to : "") + ". Check it, then press Send.";
    if (to && !data.to) caption += " I couldn't find " + to + "'s email address, so please type it in To.";
    const draft = { to: data.to, to_name: to, subject: data.subject, body: data.body, needs_details: data.needs_details };
    fillAiBubble(thinking.el, caption, { drafts: [draft] });
    rememberExchange({ role: "user", text }, { role: "model", text: caption, drafts: [draft],
      context: caption + (data.body ? "\nDraft subject: " + data.subject + "\nDraft:\n" + data.body : "") }, "Email to " + (to || "someone"));
  } catch (err) {
    showError(thinking, err);
    restoreText(text);
  } finally {
    setBusy(false);
    scrollToBottom();
    refreshInfo();
  }
}

/* ---------- 10. Making things: images, slides, reports, study tools ---------- */

const ACTION_NAMES = {
  image: "Create an image", slides: "Slides", report: "Report", notes: "Study notes",
  flashcards: "Flashcards", quiz: "Quiz", summary: "Summary",
};
const ACTION_WAIT = {
  image: "Creating your image (one at a time)", slides: "Writing your slides", report: "Writing your report",
  notes: "Writing your notes", flashcards: "Making your flashcards", quiz: "Writing your quiz",
  summary: "Summarising",
};

// Ask the server for a document or study tool, then save it in the Library
async function makeDocument(action, topic, source, more) {
  // "more" can hold: request (the person's own words), history, change + previous (for "harder"), title
  const body = Object.assign({ topic, source, instructions: projectInstructions() }, more || {});
  if (action === "slides" || action === "report") {
    const d = await api("/document", Object.assign({ kind: action }, body));
    return saveDocument(d.title, d.body, action);
  }
  const d = await api("/study", Object.assign({ action }, body));
  if (action === "flashcards") return saveDocument(d.title, cardsToText(d.cards), "flashcards", { cards: d.cards });
  if (action === "quiz") return saveDocument(d.title, quizToText(d.questions), "quiz", { questions: d.questions });
  return saveDocument(d.title, d.body, action);
}

async function makeThing(action, text, opts) {
  opts = opts || {};
  if (attachment && attachment.kind === "photo") {
    toast("This tool uses text and files. Ask about the photo in chat instead.");
    return;
  }
  // Long typed text counts as notes; short text is a topic
  let topic = text;
  let source = "";
  if (action !== "image") {
    if (opts.source) source = opts.source;
    else if (attachment) source = attachment.text;
    else if (text.length > 400) { source = text; topic = ""; }
  }
  if (!topic && !source) {
    toast(action === "image" ? "Describe the image you want first." : "Type a topic, or attach your notes first.");
    return;
  }

  const what = topic || (attachment ? attachment.name : "your notes");
  const userText = opts.shown || ACTION_NAMES[action] + (action === "image" ? ": " : " on: ") + what;
  const history = earlierMessages().slice(-8);
  box.value = "";
  clearAttachment();
  cancelPending();
  setChatting(true);
  addUserBubble(userText);
  const thinking = startThinking(ACTION_WAIT[action]);
  setBusy(true);

  try {
    if (action === "image") {
      const old = opts.previous;
      const data = await api("/image", {
        prompt: opts.request && opts.request.length > topic.length ? opts.request : topic, history, mode: currentMode,
        previous_image: old ? old.url : "", previous_prompt: old ? old.made : "",
        about: opts.about || "", next: opts.next,
      });
      thinking.done();
      const caption = data.caption;
      const nextImages = data.next_images || [];
      fillAiBubble(thinking.el, caption, { images: [data.url], nextImages });
      const context = "Here is your image. I made it from this description: " + (data.image_prompt || topic);
      rememberExchange({ role: "user", text: userText }, { role: "model", text: caption, context, images: [data.url], nextImages }, "Image: " + topic);
    } else {
      const more = { request: opts.request || "", history };
      if (opts.old) Object.assign(more, { previous: opts.old, change: opts.change, title: opts.title });
      const doc = await makeDocument(action, topic, source, more);
      const extra = { docs: [{ id: doc.id, title: doc.title, type: doc.type }] };
      let caption = action === "summary" ? doc.body : "Done. " + TYPE_NAMES[action] + " saved to your Library.";
      // "Write a report on bees as a PDF": make the file too
      const format = opts.format || "";
      if (FORMAT_NAMES[format] && (format !== "pptx" || doc.type === "slides")) {
        const file = await downloadAs(format, doc);
        if (file) {
          extra.files = [{ name: file.filename, format, docId: doc.id }];
          if (action !== "summary") caption = "Done. I made your " + FORMAT_NAMES[format] + " and saved it to your Library too.";
        }
      }
      thinking.done();
      fillAiBubble(thinking.el, caption, extra);
      rememberExchange({ role: "user", text: userText }, Object.assign({ role: "model", text: caption, context: docContext(doc) }, extra), userText);
    }
  } catch (err) {
    showError(thinking, err);
    if (opts.shown || action === "image" || !source) restoreText(opts.request || text);
  } finally {
    setBusy(false);
    scrollToBottom();
    refreshInfo();
  }
}

function cardsToText(cards) {
  return cards.map((c, i) => "**" + (i + 1) + ". " + c.front + "**\n" + c.back).join("\n\n");
}

function quizToText(questions) {
  const letters = ["A", "B", "C", "D"];
  return questions.map((q, i) => {
    const options = q.options.map((o, j) => "- " + letters[j] + ") " + o).join("\n");
    return "**Question " + (i + 1) + "**\n" + q.question + "\n" + options +
      "\nAnswer: " + letters[q.answer] + (q.explain ? ". " + q.explain : "");
  }).join("\n\n");
}

/* ---------- 11. Library and documents ---------- */

const LIBRARY_KEY = "lucere-library";
let library = load(LIBRARY_KEY, []);
if (!Array.isArray(library)) library = [];
let currentDoc = null;
let libraryFilter = "all";

function saveLibrary() { store(LIBRARY_KEY, library); }

function saveDocument(title, body, type, extra) {
  const doc = Object.assign({ id: newId(), title, body, type, date: todayText() }, extra || {});
  library.unshift(doc);
  saveLibrary();
  return doc;
}

$("library-filters").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-filter]");
  if (!btn) return;
  libraryFilter = btn.dataset.filter;
  document.querySelectorAll("#library-filters .pill").forEach((p) => p.classList.toggle("active", p === btn));
  renderLibrary();
});

function renderLibrary() {
  const list = $("doc-list");
  list.innerHTML = "";
  const shown = library.filter((d) => libraryFilter === "all" || d.type === libraryFilter ||
    (libraryFilter === "notes" && d.type === "summary"));
  if (!shown.length) {
    list.innerHTML = '<div class="empty-state"><h2>Nothing here yet</h2>' +
      "<p>Ask Lucere to make slides, a report, notes, flashcards or a quiz. They will be saved here.</p></div>";
    return;
  }
  shown.forEach((doc) => {
    const card = document.createElement("div");
    card.className = "doc-card";
    const type = document.createElement("span");
    type.className = "doc-type";
    type.textContent = TYPE_NAMES[doc.type] || "Document";
    const title = document.createElement("h3");
    title.textContent = doc.title;
    const date = document.createElement("span");
    date.className = "doc-date";
    date.textContent = doc.date || "";
    const actions = document.createElement("div");
    actions.className = "doc-actions";
    actions.append(
      makeButton("Open", "pill active", () => openDocument(doc)),
      makeButton("Delete", "pill", () => deleteDoc(doc.id)),
    );
    card.append(type, title, date, actions);
    list.append(card);
  });
}

function deleteDoc(id) {
  const doc = library.find((d) => d.id === id);
  if (!doc || !window.confirm('Delete "' + doc.title + '" from your Library?')) return;
  library = library.filter((d) => d.id !== id);
  saveLibrary();
  renderLibrary();
}

function openDocument(doc) {
  if (!library.some((d) => d.id === doc.id)) { toast("That document was deleted from your Library."); return; }
  currentDoc = doc;
  if (doc.type === "flashcards" && Array.isArray(doc.cards)) return openCards(doc);
  if (doc.type === "quiz" && Array.isArray(doc.questions)) return openQuiz(doc);
  drawDocPage();
  $("revise-undo").disabled = !(doc.history && doc.history.length);
  showView("doc-view");
  showDocTab(doc.type === "slides" ? "slides" : "page");
  $("doc-view").scrollTop = 0;
}

function drawDocPage() {
  $("doc-title").textContent = currentDoc.title;
  $("doc-meta").textContent = (TYPE_NAMES[currentDoc.type] || "Document") + " · " + (currentDoc.date || "");
  // Skip the first line if it only repeats the title
  const lines = String(currentDoc.body).split("\n");
  const first = (lines[0] || "").replace(/[#*]/g, "").trim().toLowerCase();
  const body = first === currentDoc.title.trim().toLowerCase() ? lines.slice(1).join("\n") : currentDoc.body;
  $("doc-body").innerHTML = formatReply(body);
  drawMaths($("doc-body"));
}

function showDocTab(tab) {
  document.querySelectorAll("#doc-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
  $("doc-page").classList.toggle("hidden", tab !== "page");
  $("doc-slides").classList.toggle("hidden", tab !== "slides");
  if (tab === "slides") drawSlides();
}

$("doc-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tab]");
  if (tab) showDocTab(tab.dataset.tab);
});

// The preview uses the same slide plan as the PowerPoint file, so they match
async function drawSlides() {
  const holder = $("doc-slides");
  holder.innerHTML = '<p class="empty-line">Drawing slides…</p>';
  try {
    const data = await api("/slides-preview", { title: currentDoc.title, body: currentDoc.body });
    holder.innerHTML = "";
    const first = document.createElement("div");
    first.className = "slide-card title-slide";
    first.innerHTML = "<h3></h3><div class=\"bar\"></div><p></p>";
    first.querySelector("h3").textContent = data.title;
    first.querySelector("p").textContent = "Made with Lucere · " + todayText();
    holder.append(first);
    data.slides.forEach((slide, i) => {
      const card = document.createElement("div");
      const empty = !slide.points.length && !slide.table;
      const total = slide.points.reduce((sum, p) => sum + String(p.text || p).length, 0);
      card.className = "slide-card" + (empty ? " divider" : "") + (slide.points.length && slide.points.length <= 3 && total <= 220 ? " sparse" : "");
      card.innerHTML = '<div class="bar"></div><h3></h3><ul></ul><span class="brand-tag">Lucere</span><span class="num"></span>';
      card.querySelector("h3").textContent = slide.heading;
      card.querySelector(".num").textContent = i + 2;
      const list = card.querySelector("ul");
      let count = 0;
      slide.points.forEach((point) => {
        const kind = point.kind || "bullet";
        const li = document.createElement("li");
        li.innerHTML = formatInline(point.text || point);
        if (kind === "para") li.className = "intro";
        if (kind === "number") { count += 1; li.className = "numbered"; li.dataset.n = count + "."; }
        list.append(li);
      });
      if (slide.table) {
        const table = document.createElement("table");
        slide.table.forEach((row, r) => {
          const tr = document.createElement("tr");
          row.forEach((cell) => {
            const td = document.createElement(r === 0 ? "th" : "td");
            td.textContent = cell;
            tr.append(td);
          });
          table.append(tr);
        });
        card.append(table);
      }
      holder.append(card);
    });
  } catch (err) {
    holder.innerHTML = "";
    toast(errorText(err));
  }
}

async function exportCurrent(format) {
  if (currentDoc) await downloadAs(format, currentDoc);
}

document.querySelectorAll("[data-export]").forEach((btn) => {
  btn.addEventListener("click", () => exportCurrent(btn.dataset.export));
});

// "Ask Lucere to change something" in a document
$("revise-go").addEventListener("click", reviseDocument);
$("revise-input").addEventListener("keydown", (e) => { if (e.key === "Enter") reviseDocument(); });

async function reviseDocument() {
  const change = $("revise-input").value.trim();
  if (!currentDoc || !change || busy) return;
  const btn = $("revise-go");
  btn.disabled = true;
  btn.textContent = "Changing…";
  setBusy(true);
  try {
    const data = await api("/revise", { body: currentDoc.body, change });
    currentDoc.history = (currentDoc.history || []).concat([currentDoc.body]).slice(-5);
    currentDoc.body = data.body;
    saveLibrary();
    $("revise-input").value = "";
    $("revise-undo").disabled = false;
    drawDocPage();
    if (!$("doc-slides").classList.contains("hidden")) drawSlides();
    toast("Changed. Use Undo if you prefer the old version.");
  } catch (err) {
    toast(errorText(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Change";
    setBusy(false);
    refreshInfo();
  }
}

$("revise-undo").addEventListener("click", () => {
  if (!currentDoc || !currentDoc.history || !currentDoc.history.length) return;
  currentDoc.body = currentDoc.history.pop();
  saveLibrary();
  $("revise-undo").disabled = !currentDoc.history.length;
  drawDocPage();
  if (!$("doc-slides").classList.contains("hidden")) drawSlides();
  toast("Went back to the previous version.");
});

// Make flashcards or a quiz from the open document
async function makeFromDoc(action, button) {
  if (!currentDoc || busy) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = action === "quiz" ? "Writing quiz…" : "Making cards…";
  setBusy(true);
  try {
    const source = currentDoc.cards ? cardsToText(currentDoc.cards) : currentDoc.body;
    const doc = await makeDocument(action, currentDoc.title, source);
    openDocument(doc);
  } catch (err) {
    toast(errorText(err));
  } finally {
    button.disabled = false;
    button.textContent = label;
    setBusy(false);
    refreshInfo();
  }
}

$("doc-flash").addEventListener("click", (e) => makeFromDoc("flashcards", e.currentTarget));
$("doc-quiz").addEventListener("click", (e) => makeFromDoc("quiz", e.currentTarget));

/* ---------- 12. Flashcards ---------- */

let deck = { doc: null, order: [], index: 0, flipped: false };

function openCards(doc) {
  deck = { doc, order: doc.cards.map((_, i) => i), index: 0, flipped: false };
  $("cards-title").textContent = doc.title;
  showView("cards-view");
  drawCard();
}

function drawCard() {
  const card = deck.doc.cards[deck.order[deck.index]];
  $("card-label").textContent = deck.flipped ? "Answer" : "Question";
  $("card-text").innerHTML = formatReply(deck.flipped ? card.back : card.front);
  drawMaths($("card-text"));
  $("card").classList.toggle("flipped", deck.flipped);
  $("card-count").textContent = (deck.index + 1) + " / " + deck.order.length;
  $("card-prev").disabled = deck.index === 0;
  $("card-next").disabled = deck.index === deck.order.length - 1;
}

function flipCard() {
  const card = $("card");
  card.classList.add("flip");
  setTimeout(() => {
    deck.flipped = !deck.flipped;
    drawCard();
    card.classList.remove("flip");
  }, 170);
}

function moveCard(step) {
  const next = deck.index + step;
  if (next < 0 || next >= deck.order.length) return;
  deck.index = next;
  deck.flipped = false;
  drawCard();
}

$("card").addEventListener("click", flipCard);
$("card-prev").addEventListener("click", () => moveCard(-1));
$("card-next").addEventListener("click", () => moveCard(1));
$("card-shuffle").addEventListener("click", () => {
  for (let i = deck.order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck.order[i], deck.order[j]] = [deck.order[j], deck.order[i]];
  }
  deck.index = 0;
  deck.flipped = false;
  drawCard();
  toast("Cards shuffled.");
});
$("cards-quiz").addEventListener("click", (e) => makeFromDoc("quiz", e.currentTarget));

document.addEventListener("keydown", (e) => {
  if (currentView !== "cards-view" || e.target.matches("input, textarea, select")) return;
  if (e.target.matches("button, a") && e.target.id !== "card" && (e.key === " " || e.key === "Enter")) return;
  if (e.key === "ArrowRight") moveCard(1);
  else if (e.key === "ArrowLeft") moveCard(-1);
  else if (e.key === " ") { e.preventDefault(); flipCard(); }
});

/* ---------- 13. Quiz ---------- */

let game = { doc: null, index: 0, score: 0, answered: false };

function openQuiz(doc) {
  game = { doc, index: 0, score: 0, answered: false };
  $("quiz-title").textContent = doc.title;
  $("quiz-card").classList.remove("hidden");
  $("quiz-result").classList.add("hidden");
  showView("quiz-view");
  drawQuestion();
}

function drawQuestion() {
  const questions = game.doc.questions;
  const q = questions[game.index];
  game.answered = false;
  $("quiz-progress").textContent = "Question " + (game.index + 1) + " of " + questions.length;
  $("quiz-bar").style.width = (game.index / questions.length * 100) + "%";
  $("quiz-question").innerHTML = formatReply(q.question);
  drawMaths($("quiz-question"));

  const optionsBox = $("quiz-options");
  optionsBox.innerHTML = "";
  ["A", "B", "C", "D"].forEach((letter, i) => {
    const btn = document.createElement("button");
    btn.className = "option";
    btn.innerHTML = '<span class="letter">' + letter + "</span><span>" + formatInline(q.options[i]) + "</span>";
    btn.addEventListener("click", () => answerQuestion(i));
    optionsBox.append(btn);
  });
  drawMaths(optionsBox);
  $("quiz-explain").classList.add("hidden");
  $("quiz-next").classList.add("hidden");
}

function answerQuestion(choice) {
  if (game.answered) return;
  game.answered = true;
  const q = game.doc.questions[game.index];
  const right = choice === q.answer;
  if (right) game.score++;
  document.querySelectorAll("#quiz-options .option").forEach((btn, i) => {
    btn.disabled = true;
    if (i === q.answer) btn.classList.add("correct");
    else if (i === choice) btn.classList.add("wrong");
  });
  const explain = $("quiz-explain");
  explain.innerHTML = formatReply((right ? "**Correct!** " : "**Not quite.** ") + (q.explain || ""));
  drawMaths(explain);
  explain.classList.remove("hidden");
  const last = game.index === game.doc.questions.length - 1;
  $("quiz-next").textContent = last ? "See my score" : "Next question";
  $("quiz-next").classList.remove("hidden");
}

$("quiz-next").addEventListener("click", () => {
  if (game.index < game.doc.questions.length - 1) {
    game.index++;
    drawQuestion();
    return;
  }
  const total = game.doc.questions.length;
  $("quiz-bar").style.width = "100%";
  $("quiz-card").classList.add("hidden");
  $("quiz-result").classList.remove("hidden");
  $("quiz-score").textContent = game.score + " / " + total;
  const ratio = game.score / total;
  $("quiz-message").textContent = ratio === 1 ? "Perfect score. Brilliant work!"
    : ratio >= 0.7 ? "Great job. Review the ones you missed and try again."
    : ratio >= 0.4 ? "Good start. Go over your notes, then try again."
    : "Keep going. Study the flashcards, then have another go.";
});

$("quiz-retry").addEventListener("click", () => openQuiz(game.doc));

/* ---------- 14. Email ---------- */

let emailKind = "inbox";
let replyMessageId = "";    // keeps replies in the same email thread
let openEmailData = null;

function openEmail() {
  showView("email-view");
  showEmailTab(emailKind);
}

function showEmailTab(kind) {
  emailKind = kind;
  document.querySelectorAll("#email-tabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.kind === kind));
  $("inbox-panel").classList.toggle("hidden", kind !== "inbox");
  $("email-form").classList.toggle("hidden", kind === "inbox");
  $("received-wrap").classList.toggle("hidden", kind !== "reply");
  $("email-wish").placeholder = kind === "reply"
    ? "For example: say yes, and ask if Thursday works"
    : "For example: ask my teacher for an extension on the science project";
  if (kind === "inbox") {
    $("mail-setup").classList.toggle("hidden", serverInfo.mail_ready);
    $("mail-ready").classList.toggle("hidden", !serverInfo.mail_ready);
    if (serverInfo.mail_ready && !$("inbox-list").children.length) loadInbox();
  }
  if (kind === "new") replyMessageId = "";
}

$("email-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("[data-kind]");
  if (tab) showEmailTab(tab.dataset.kind);
});

async function loadInbox() {
  const list = $("inbox-list");
  $("email-open").classList.add("hidden");
  list.classList.remove("hidden");
  list.innerHTML = '<p class="empty-line">Opening your inbox…</p>';
  try {
    const data = await api("/email/list" + ($("inbox-unread").checked ? "?unread=1" : ""));
    list.innerHTML = "";
    if (!data.emails.length) {
      list.innerHTML = '<p class="empty-line">No emails here.</p>';
      return;
    }
    data.emails.forEach((mail) => {
      const row = document.createElement("button");
      row.className = "list-row";
      row.innerHTML = '<span class="main-text"><strong></strong><span class="line"></span></span><span class="when"></span>';
      row.querySelector("strong").textContent = mail.subject;
      row.querySelector(".line").textContent = mail.from;
      row.querySelector(".when").textContent = mail.date.replace(/\s\+\d{4}.*$/, "").slice(0, 22);
      row.addEventListener("click", () => openOneEmail(mail.id));
      list.append(row);
    });
  } catch (err) {
    list.innerHTML = "";
    const p = document.createElement("p");
    p.className = "empty-line";
    p.textContent = errorText(err);
    list.append(p);
  }
}

$("inbox-load").addEventListener("click", loadInbox);
$("inbox-unread").addEventListener("change", loadInbox);

async function openOneEmail(id) {
  try {
    openEmailData = await api("/email/read/" + encodeURIComponent(id));
  } catch (err) {
    toast(errorText(err));
    return;
  }
  $("inbox-list").classList.add("hidden");
  $("email-open").classList.remove("hidden");
  $("open-subject").textContent = openEmailData.subject;
  $("open-from").textContent = openEmailData.from + " · " + openEmailData.date;
  $("open-body").textContent = openEmailData.body || "(This email has no text.)";
  $("open-summary").classList.add("hidden");
}

$("email-close").addEventListener("click", () => {
  $("email-open").classList.add("hidden");
  $("inbox-list").classList.remove("hidden");
});

$("email-summary").addEventListener("click", async (e) => {
  if (!openEmailData || busy) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = "Summarising…";
  try {
    const data = await api("/study", { action: "summary", topic: openEmailData.subject, source: openEmailData.body });
    const box2 = $("open-summary");
    box2.innerHTML = formatReply(data.body);
    drawMaths(box2);
    box2.classList.remove("hidden");
  } catch (err) {
    toast(errorText(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Summarise";
    refreshInfo();
  }
});

$("email-reply").addEventListener("click", () => {
  if (!openEmailData) return;
  $("draft-cancel").click();   // never mix an old draft into this reply
  $("email-wish").value = "";
  showEmailTab("reply");
  replyMessageId = openEmailData.message_id || "";
  $("email-received").value = "From: " + openEmailData.from + "\nSubject: " + openEmailData.subject + "\n\n" + openEmailData.body;
  $("draft-to").value = openEmailData.reply_to || "";
  $("email-wish").focus();
});

$("email-draft").addEventListener("click", async () => {
  const btn = $("email-draft");
  if (busy) return;
  btn.disabled = true;
  btn.textContent = "Writing…";
  setBusy(true);
  try {
    const data = await api("/email/draft", {
      kind: emailKind,
      email: $("email-received").value,
      wish: $("email-wish").value,
      tone: $("email-tone").value,
    });
    let subject = data.subject;
    if (emailKind === "reply" && openEmailData && !subject) subject = "Re: " + openEmailData.subject;
    $("draft-subject").value = subject;
    $("draft-body").value = data.body;
    $("email-result").classList.remove("hidden");
    $("email-result").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    toast(errorText(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Write draft";
    setBusy(false);
    refreshInfo();
  }
});

// A draft from the agent opens here, ready to check and send
function openDraft(draft) {
  showView("email-view");
  showEmailTab("new");
  replyMessageId = draft.reply_to_id || "";
  $("draft-to").value = draft.to || "";
  $("draft-subject").value = draft.subject || "";
  $("draft-body").value = draft.body || "";
  $("email-result").classList.remove("hidden");
  $("email-result").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Sending: always shows exactly what will be sent and waits for "Send now"
let pendingSend = null;   // { draft, done }

function confirmAndSend(draft, done) {
  if (!serverInfo.mail_ready) {
    toast("To send from Lucere, connect your inbox first (Email → Inbox). Or use Open in mail app.", 5000);
    return;
  }
  if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(draft.to)) { toast("Please enter one valid email address in To."); return; }
  if (!draft.body.trim()) { toast("The message is empty."); return; }
  $("send-to").textContent = draft.to;
  $("send-subject").textContent = draft.subject || "(no subject)";
  $("send-body").textContent = draft.body;
  pendingSend = { draft, done };
  $("send-dialog").showModal();
}

$("send-dialog").addEventListener("close", async () => {
  const job = pendingSend;
  pendingSend = null;
  if (!job || $("send-dialog").returnValue !== "send") return;
  try {
    await api("/email/send", Object.assign({ approved: true }, job.draft));
    toast("Email sent.");
    rememberContact(job.draft.to_name || "", job.draft.to);
    job.done(job.draft);
  } catch (err) {
    toast(errorText(err));
    job.done(null);
  }
});

$("draft-send").addEventListener("click", () => {
  const draft = { to: $("draft-to").value.trim(), subject: $("draft-subject").value, body: $("draft-body").value, reply_to_id: replyMessageId };
  confirmAndSend(draft, (sent) => { if (sent) $("draft-cancel").click(); });
});

$("draft-mailapp").addEventListener("click", () => openInMailApp({ to: $("draft-to").value.trim(), subject: $("draft-subject").value, body: $("draft-body").value }));

$("draft-copy").addEventListener("click", () => {
  const text = "Subject: " + $("draft-subject").value + "\n\n" + $("draft-body").value;
  navigator.clipboard.writeText(text).then(() => toast("Draft copied.")).catch(() => toast("Could not copy."));
});

$("draft-cancel").addEventListener("click", () => {
  $("email-result").classList.add("hidden");
  $("draft-subject").value = "";
  $("draft-body").value = "";
  $("draft-to").value = "";
  replyMessageId = "";
});

/* ---------- 15. Start ---------- */

setTheme(root.dataset.theme || "light");
showName();
drawModes();
drawSearch();
renderChatList();
renderLibrary();
enterSpace("chat");
refreshBox();
refreshInfo();

// From the set-up page: "Try these" puts the example in the box, ready to send
(function tryFromLink() {
  const params = new URLSearchParams(window.location.search);
  const text = params.get("try");
  const space = params.get("space");
  if (space && ["study", "code", "agent"].includes(space)) enterSpace(space);
  if (text) {
    box.value = text.slice(0, 500);
    refreshBox();
    history.replaceState(null, "", "/");
  }
})();
box.focus();
