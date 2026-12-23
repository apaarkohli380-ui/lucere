"""
Lucere - the main server file.

The other files:
  ai.py        - talking to AI models, with fallbacks (model plans and rules)
  features.py  - web search, images, study tools, documents, calendar
  agent.py     - the agent that plans a task and uses tools
  exports.py   - Word, PDF, PowerPoint and Excel files, and reading uploads
  accounts.py  - sign up, log in, locked API keys, synced chats
  impress.py   - the "Impress me" button

This file has the ROUTES: the addresses the web page talks to.
"""

import os
import json
import time
import uuid
import base64
import threading
from urllib.parse import quote
from datetime import date

import secrets
import requests

from flask import Flask, render_template, request, jsonify, send_from_directory, session, redirect, g, Response, stream_with_context
from dotenv import load_dotenv

load_dotenv()   # read the keys in .env before the other files need them

import ai
import features
import agent
import exports
import accounts
import confirm
from werkzeug.exceptions import HTTPException
import brain
import demo
import impress
import reminders

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 12 * 1024 * 1024   # uploads up to 12 MB
app.secret_key = accounts.secret_key()
app.config["SESSION_COOKIE_HTTPONLY"] = True          # page scripts cannot read the log-in cookie
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"         # other websites cannot use it
app.config["SESSION_COOKIE_SECURE"] = ai.public_mode()  # online: only sent over https
app.config["PERMANENT_SESSION_LIFETIME"] = 60 * 60 * 24 * 30   # stay logged in for 30 days

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
EXPORT_DIR = os.path.join(DATA_DIR, "files")   # not in "static": people must be logged in to download
os.makedirs(EXPORT_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)

MAX_MESSAGE_CHARS = 40000
MAX_EXPORT_CHARS = 200000
FILE_LIFETIME = 24 * 60 * 60     # downloads are deleted after one day
TRIAL_MESSAGES = int(os.getenv("TRIAL_MESSAGES", "3"))       # free tries online without own keys
SEARCH_LIMIT = int(os.getenv("SEARCH_LIMIT", "15"))          # web searches per person...
SEARCH_WINDOW = 2 * 60 * 60                                  # ...every 2 hours
DEMO_MESSAGES = int(os.getenv("DEMO_MESSAGES", "3"))         # homepage chat before signing up, per visitor a day
IMPRESS_TRIES = int(os.getenv("IMPRESS_TRIES", "2"))         # homepage "Impress me" words, per visitor a day
DEMO_DAILY_LIMIT = int(os.getenv("DEMO_DAILY_LIMIT", "500"))  # homepage chat for everyone together, a day
DEMO_IMAGE_LIMIT = int(os.getenv("DEMO_IMAGE_LIMIT", "40"))   # homepage pictures for everyone together, a day


# ======================================================================
# 1. LIMITS - free trial and web searches
#    Counted by internet address AND by browser, whichever has used more.
#    So a new browser, a private window or a new address does not reset them.
# ======================================================================

usage_lock = threading.Lock()
save_timer = None


def load_usage():
    """Kept in the database, so new code or a sleeping server does not reset the counts."""
    try:
        data = json.loads(accounts.load_state("usage") or "{}")
        return data if isinstance(data, dict) else {}
    except Exception as error:   # the site must still start without it
        print(f"Could not load usage: {type(error).__name__}")
        return {}


usage = load_usage()


def save_usage():
    """Save one second from now, in the background, so nobody waits for the database."""
    global save_timer
    if save_timer is None:
        save_timer = threading.Timer(1, write_usage)
        save_timer.daemon = True
        save_timer.start()


def write_usage():
    global save_timer
    with usage_lock:
        save_timer = None
        text = json.dumps(usage)
    try:
        accounts.save_state("usage", text)
    except Exception as error:
        print(f"Could not save usage: {type(error).__name__}")


def visitor_id():
    """The visitor's real internet address.
    On Render every visit passes through Cloudflare, which writes the real address in CF-Connecting-IP
    (a visitor cannot fake it there). On other hosts we use the last address in X-Forwarded-For."""
    if os.getenv("RENDER") and request.headers.get("CF-Connecting-IP"):
        return request.headers["CF-Connecting-IP"].strip()[:64]
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[-1].strip()[:64]
    return request.remote_addr or "unknown"


def visitor_keys(kind):
    """Where this visitor's tries are counted: their internet address and their browser."""
    if not session.get("vid"):
        session["vid"] = secrets.token_urlsafe(9)
        session.permanent = True
    return [f"trial:{kind}:" + visitor_id(), f"trial:{kind}:browser:" + session["vid"]]


def used_today(key):
    record = usage.get(key, {})
    return record.get("count", 0) if record.get("day") == date.today().isoformat() else 0


def fresh_session():
    """Empty the log-in cookie, but keep the browser's number so the free tries do not start again."""
    vid = session.get("vid")
    session.clear()
    if vid:
        session["vid"] = vid


def tidy_usage():
    """Forget old records so the usage file never keeps growing."""
    today = date.today().isoformat()
    now = time.time()
    for key in list(usage):
        value = usage[key]
        if key.startswith("trial:") and (not isinstance(value, dict) or value.get("day") != today):
            del usage[key]
        elif key.startswith(("login:", "signup:", "resend:")) and not any(now - t < 60 * 60 for t in value):
            del usage[key]
        elif key.startswith("search:") and (not isinstance(value, list) or not any(now - t < SEARCH_WINDOW for t in value)):
            del usage[key]


def trial_keys():
    """Free tries are counted for the internet address AND for the account."""
    keys = ["trial:" + visitor_id()]
    if getattr(g, "user", None):
        keys.append("trial:user:" + str(g.user["id"]))
    return keys


def trial_left():
    if not ai.public_mode() or ai.has_own_keys():
        return None   # no limit
    left = TRIAL_MESSAGES
    for key in trial_keys():
        record = usage.get(key, {})
        if record.get("day") == date.today().isoformat():
            left = min(left, max(0, TRIAL_MESSAGES - record.get("count", 0)))
    return left


def use_trial():
    """Count one use. When the free messages are used up, returns the "connect your keys" answer."""
    if not ai.public_mode() or ai.has_own_keys():
        return None
    with usage_lock:
        today = date.today().isoformat()
        records = {}
        for key in trial_keys():
            record = usage.get(key, {})
            if record.get("day") != today:
                record = {"day": today, "count": 0}
            if record["count"] >= TRIAL_MESSAGES:
                return connect_keys("You've used your free messages for today.")
            records[key] = record
        for key, record in records.items():
            record["count"] += 1
            usage[key] = record
        tidy_usage()
        save_usage()
    return None


def demo_left():
    """Homepage chat messages this visitor has left today."""
    return max(0, DEMO_MESSAGES - max(used_today(key) for key in visitor_keys("demo")))


def count_try(kind, most):
    """Count one try for this visitor and one for everybody. Returns False when either is used up."""
    keys, everyone = visitor_keys(kind), "trial:demo-all"
    with usage_lock:
        if max(used_today(key) for key in keys) >= most or used_today(everyone) >= DEMO_DAILY_LIMIT:
            return False
        for key in keys + [everyone]:
            usage[key] = {"day": date.today().isoformat(), "count": used_today(key) + 1}
        tidy_usage()
        save_usage()
    return True


def use_demo():
    """Count one homepage chat message. Returns an error message, or None."""
    if count_try("demo", DEMO_MESSAGES):
        return None
    if demo_left() == 0:
        return "That's your 3 free messages for today. Create a free account to keep going!"
    return "The free demo is very busy today. Create a free account to keep going!"


def give_back(kind):
    """The AI did not answer, so the visitor gets that try back."""
    with usage_lock:
        for key in visitor_keys(kind) + ["trial:demo-all"]:
            if usage.get(key, {}).get("count", 0) > 0:
                usage[key]["count"] -= 1
        save_usage()


def give_back_demo():
    give_back("demo")


def use_impress():
    """Count one homepage "Impress me" word. It has its own tries, so it never uses up the chat messages."""
    return count_try("impress", IMPRESS_TRIES)


def demo_image_allowed():
    """Pictures on the homepage share one small daily pool, so your own images never run out."""
    with usage_lock:
        today = date.today().isoformat()
        record = usage.get("trial:demo-img", {})
        if record.get("day") != today:
            record = {"day": today, "count": 0}
        if record["count"] >= DEMO_IMAGE_LIMIT:
            return False
        record["count"] += 1
        usage["trial:demo-img"] = record
        save_usage()
    return True


def search_allowed():
    """Web searches on the owner's TinyFish key are limited per person."""
    if "TINYFISH_API_KEY" in ai.user_keys():
        return True
    with usage_lock:
        key = "search:" + visitor_id()
        now = time.time()
        times = [t for t in usage.get(key, []) if now - t < SEARCH_WINDOW]
        if len(times) >= SEARCH_LIMIT:
            usage[key] = times
            return False
        times.append(now)
        usage[key] = times
        tidy_usage()
        save_usage()
    return True


def suggest_search(question, reply, history, data):
    """When the answer may be out of date and Search was off, offer a search.
    Returns what to search for, or an empty string."""
    if data.get("search") or data.get("space") == "code" or data.get("image"):
        return ""
    # "no, that's wrong" only calls for a search if the question was about something that changes
    before = features.last_question(history)
    corrected = features.is_pushback(question) and (features.needs_fresh_info(before) or brain.needs_search(before))
    if brain.needs_search(question) or features.needs_fresh_info(question) or features.sounds_unsure(reply) or corrected:
        return features.search_query(question, history)
    return ""


def limited_search(query):
    """Web search that respects the limit. Returns None when the limit is reached."""
    if not search_allowed():
        return None
    return features.web_search(query)


# Addresses anyone can open without logging in
OPEN_PATHS = {"/", "/login", "/signup", "/logout", "/info", "/auth/google", "/auth/google/callback", "/try",
              "/impress", "/impress/picture", "/privacy", "/terms", "/check-email", "/resend", "/forgot"}


@app.before_request
def remind_people():
    reminders.check()


@app.before_request
def load_user():
    """Find who is logged in, and unlock their keys for this request."""
    found = accounts.get_user(session.get("uid"))
    if found and session.get("pw", found["password_hash"][-12:]) != found["password_hash"][-12:]:
        found = None      # the password was changed since: log out this device
    if found is None and session.get("uid"):
        fresh_session()   # the account was deleted, or logged out above
    # Someone who has not clicked their confirm link yet is treated as logged out
    g.user = found if (found and found.get("verified", 1)) else None
    g.user_keys = accounts.get_keys(g.user) if g.user else {}

    path = request.path
    if path.startswith("/download/") and session.get("vid") and demo_files.get(path[len("/download/"):]) == session["vid"]:
        return None      # made on the homepage by this same browser
    if path in OPEN_PATHS or path.startswith(("/static/", "/verify/", "/reset/", "/stop-reminders/")):
        return None
    if g.user is None:
        if request.method == "GET" and not path.startswith(("/me/", "/download/")):
            return redirect("/login")
        return jsonify({"error": "Please log in again.", "code": "login"}), 401
    # Requests from Lucere's own page carry this header; other websites cannot add it
    if request.method == "POST" and request.headers.get("X-Lucere") != "1" and not path.startswith(("/read-file",)):
        if not (request.form and request.form.get("csrf") == session.get("csrf")):
            return jsonify({"error": "Blocked a request that did not come from Lucere."}), 403
    return None


@app.before_request
def protect_local_lucere():
    """On your own computer, only answer pages opened at localhost.
    This stops other websites from talking to your Lucere."""
    if ai.public_mode():
        return None
    host = request.host.split(":")[0]
    if host not in ("localhost", "127.0.0.1", "[::1]"):
        return jsonify({"error": "Open Lucere at http://127.0.0.1:5001"}), 403
    origin = request.headers.get("Origin", "")
    if request.method == "POST" and origin and origin.split("//")[-1] != request.host:
        return jsonify({"error": "Blocked a request from another website."}), 403
    return None


# ======================================================================
# 2. SMALL HELPERS
# ======================================================================

def get_data():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def connect_keys(message):
    """The page opens a big "connect your keys" box when it sees this code."""
    return jsonify({"error": message + " Connect your own free keys to keep going. It only takes a few minutes!", "code": "connect"}), 429


def busy_error():
    accounts.log_event("busy", request.path)
    if ai.public_mode() and not ai.has_own_keys():
        return connect_keys("The shared AI is full right now.")
    if ai.has_own_keys():
        message = "Your free AIs are all busy or used up right now. Wait a minute, or add another free key."
    else:
        message = "The free AI is full right now. Wait a minute, or add your own free key to skip the queue."
    return jsonify({"error": message, "code": "add_key"}), 502


def needs_key(service, what):
    return jsonify({"error": f"{what} needs a free {service} key.", "code": "add_key"}), 400


@app.after_request
def safety_headers(response):
    """Tell browsers to be strict with our pages."""
    response.headers["X-Frame-Options"] = "SAMEORIGIN"            # other websites cannot show Lucere inside theirs
    response.headers["X-Content-Type-Options"] = "nosniff"        # files are only what we say they are
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"   # links never leak a full address
    if ai.public_mode():
        response.headers["Strict-Transport-Security"] = "max-age=31536000"    # always use https
    return response


@app.after_request
def suggest_key(response):
    """Tell the page when the no-key AI answered, so it can offer to add a key."""
    if getattr(g, "no_key_answer", False):
        response.headers["X-Lucere-No-Key"] = "used-up" if ai.has_own_keys() else "none"
    return response


def get_things(data):
    return brain.clean_things(data.get("things"))


def extra_rules(data):
    """A project's custom instructions, what Lucere remembers, and the next exam and homework dates."""
    return (project_rules(data) + brain.background(data.get("memory"), get_things(data))
            + reminders.as_rules(data.get("dates"))).strip()


def asked_text(data):
    """The person's own words and the chat, for the document and study writers."""
    return features.person_asked(str(data.get("request") or "")[:3000], ai.clean_history(data.get("history"), 6))


def earlier_image(name):
    """Open a picture Lucere made before (from its web address), or None."""
    name = os.path.basename(str(name or ""))
    path = os.path.join(features.IMAGE_DIR, name)
    if name and os.path.isfile(path):
        with open(path, "rb") as file:
            return file.read()
    return None


def project_rules(data):
    instructions = str(data.get("instructions", "")).strip()[:2000]
    if not instructions:
        return ""
    return "The person set these instructions for this project. Follow them: " + instructions


IMAGE_LIFETIME = 14 * 24 * 60 * 60   # created images are kept for two weeks


def clean_old_files():
    now = time.time()
    for folder, lifetime in ((EXPORT_DIR, FILE_LIFETIME), (features.IMAGE_DIR, IMAGE_LIFETIME)):
        for name in os.listdir(folder):
            path = os.path.join(folder, name)
            if os.path.isfile(path) and now - os.path.getmtime(path) > lifetime:
                try:
                    os.remove(path)
                except OSError:
                    pass


def safe_name(title):
    kept = "".join(ch for ch in str(title) if ch.isalnum() or ch in " .-_()")
    return kept.strip()[:60] or "Document"


def save_text_file(text, title, extension):
    """Save text (like a calendar event) as a download. Returns {name, url}."""
    clean_old_files()
    file_name = f"{uuid.uuid4().hex}.{extension}"
    with open(os.path.join(EXPORT_DIR, file_name), "w", encoding="utf-8") as file:
        file.write(text)
    nice = f"{safe_name(title)}.{extension}"
    return {"name": nice, "url": f"/download/{file_name}?name={quote(nice)}"}


def title_from(body, fallback):
    """Use the AI's own title (its first bold line) if it has one, e.g. 'Solar Power'."""
    first = body.strip().split("\n")[0].strip() if body else ""
    if first.startswith(("**", "#")):
        clean = first.strip("#* ").rstrip(":").strip()
        if 2 <= len(clean) <= 80:
            return clean
    return fallback


def study_title(topic):
    topic = str(topic or "").strip()
    return topic[:60] if topic else "Your notes"


# ======================================================================
# 3. PAGES AND INFO
# ======================================================================

def csrf_token():
    if not session.get("csrf"):
        session["csrf"] = secrets.token_urlsafe(24)
    return session["csrf"]


def login_allowed(email):
    """At most 10 log-in tries every 15 minutes, per internet address and per email."""
    now = time.time()
    with usage_lock:
        for key in ("login:" + visitor_id(), "login:" + accounts.clean_email(email)):
            times = [t for t in usage.get(key, []) if now - t < 15 * 60]
            if len(times) >= 10:
                return False
        for key in ("login:" + visitor_id(), "login:" + accounts.clean_email(email)):
            usage[key] = [t for t in usage.get(key, []) if now - t < 15 * 60] + [now]
        save_usage()
    return True


def signup_allowed():
    """At most 5 new accounts an hour from one internet address. This stops robots."""
    now = time.time()
    key = "signup:" + visitor_id()
    with usage_lock:
        times = [t for t in usage.get(key, []) if now - t < 60 * 60]
        if len(times) >= 5:
            return False
        usage[key] = times + [now]
        save_usage()
    return True


def start_session(user):
    fresh_session()
    session["uid"] = user["id"]
    session["pw"] = user["password_hash"][-12:]   # changing the password logs out every other device
    session.permanent = True
    csrf_token()


def first_page(user):
    """Where to go after logging in: the key steps until at least one key is saved, then the chat.
    People can still press "Start without a key" there."""
    return "/" if user["onboarded"] and accounts.get_keys(user) else "/welcome"


@app.route("/")
def home():
    if g.user is None:
        return render_template("landing.html", trial=TRIAL_MESSAGES, public=ai.public_mode(), google=google_ready(),
                               demo_left=demo_left(), demo_total=DEMO_MESSAGES)
    if not g.user["onboarded"]:
        return redirect("/welcome")
    data = accounts.get_all_data(g.user["id"])
    if g.user["name"] and "lucere-name" not in data:
        data["lucere-name"] = g.user["name"]
    return render_template("index.html", data=data, user_email=g.user["email"])


demo_files = {}   # {file name: which visitor made it}, so they can download it without an account


def demo_file(title, body, fmt, rows=None):
    """A file made on the homepage. Only the browser that asked for it can download it."""
    file = export_file(title, body, fmt, rows)
    return remember_demo_file(file) if file else None


def remember_demo_file(file):
    while len(demo_files) > 1000:
        demo_files.pop(next(iter(demo_files)))
    demo_files[file["url"].split("/download/")[1].split("?")[0]] = session["vid"]
    return file


def agent_allowed():
    """The homepage agent uses many AI calls, so all visitors together get a fixed number a day."""
    with usage_lock:
        count = used_today("trial:demo-agent")
        if count >= demo.BIG_JOBS_A_DAY:
            return False
        usage["trial:demo-agent"] = {"day": date.today().isoformat(), "count": count + 1}
        save_usage()
    return True


@app.route("/try", methods=["POST"])
def try_chat():
    """The chat on the homepage: a few free messages before signing up, with everything Lucere can do (demo.py).
    Sends one JSON line for each step while it works, like /agent does."""
    if request.headers.get("X-Lucere") != "1":
        return jsonify({"error": "Blocked a request that did not come from Lucere."}), 403
    data = get_data()
    message = str(data.get("message") or "").strip()[:1000]
    if not message:
        return jsonify({"error": "Type a message first."}), 400
    error = use_demo()
    if error:
        return jsonify({"error": error, "code": "demo_over", "left": 0}), 429

    history = ai.clean_history(data.get("history"), limit=6)
    for item in history:
        item["text"] = item["text"][:2000]
    hooks = {"search": limited_search, "export": demo_file, "image_allowed": demo_image_allowed, "agent_allowed": agent_allowed,
             "save_file": lambda text, title, extension: remember_demo_file(save_text_file(text, title, extension))}

    def events():
        g.user, g.user_keys = None, {}
        done = None
        try:
            done = yield from lines(demo.work(message, history, data.get("mode"), data.get("search") is True, data.get("tutor") is True, hooks))
        except Exception as problem:   # the stream already started, so report the problem inside it
            print(f"Homepage chat failed: {type(problem).__name__}")
        if done is None:
            give_back_demo()
            yield json.dumps({"type": "error", "error": "The AI is busy right now. Please try again in a minute.", "left": demo_left()}) + "\n"
            return
        done["sources"] = [{"title": r.get("title", ""), "url": r.get("url", "")} for r in done["sources"]]
        done["suggest_search"] = "" if done["sources"] or done["docs"] or done["code"] else suggest_search(message, done["reply"], history, data)
        yield json.dumps(dict(done, type="done", left=demo_left()), ensure_ascii=False) + "\n"

    return Response(stream_with_context(events()), mimetype="application/x-ndjson",
                    headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


def lines(work):
    """Turn each step into one line of JSON. Returns what the work returned."""
    while True:
        try:
            event = next(work)
        except StopIteration as finished:
            return finished.value
        yield json.dumps(event, ensure_ascii=False) + "\n"


@app.route("/signup", methods=["GET", "POST"])
def signup():
    if g.user:
        return redirect("/")
    error = ""
    form = {"email": "", "name": ""}
    if request.method == "POST":
        form = {"email": request.form.get("email", ""), "name": request.form.get("name", "")}
        if request.form.get("csrf") != session.get("csrf"):
            error = "Please try again."
        elif request.form.get("password", "") != request.form.get("password2", ""):
            error = "The two passwords are different."
        elif ai.public_mode() and not signup_allowed():
            error = "Too many new accounts from here. Please try again in an hour."
        elif ADMIN_EMAIL and accounts.clean_email(form["email"]) == ADMIN_EMAIL and not confirm.confirm_ready():
            error = "This email needs to be confirmed. Please use Continue with Google."   # nobody can pretend to be the owner
        else:
            user, error = accounts.create_user(form["email"], request.form.get("password", ""), form["name"],
                                               verified=0 if confirm.confirm_ready() else 1)
            if user and user["verified"]:
                start_session(user)
                return redirect("/welcome")
            if user:
                session["pending"] = user["email"]
                session["sent"] = send_confirm_link(user)
                return redirect("/check-email")
    return render_template("auth.html", mode="signup", error=error, form=form, csrf=csrf_token(), google=google_ready())


@app.route("/login", methods=["GET", "POST"])
def login():
    if g.user:
        return redirect("/")
    error = ""
    form = {"email": ""}
    if request.method == "POST":
        form = {"email": request.form.get("email", "")}
        if request.form.get("csrf") != session.get("csrf"):
            error = "Please try again."
        elif not login_allowed(form["email"]):
            error = "Too many tries. Please wait 15 minutes."
        else:
            user = accounts.check_login(form["email"], request.form.get("password", ""))
            if user and not user["verified"]:
                session["pending"] = user["email"]
                session["sent"] = True
                return redirect("/check-email")
            if user:
                start_session(user)
                return redirect(first_page(user))
            error = "That email and password do not match."
    return render_template("auth.html", mode="login", error=error, form=form, csrf=csrf_token(), google=google_ready(),
                           can_reset=confirm.confirm_ready())


# ---------- Log in with Google ----------
# Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env (see README). The button only shows when they are set.

def google_ready():
    return bool(os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET"))


def google_redirect_uri():
    if os.getenv("GOOGLE_REDIRECT_URI"):
        return os.getenv("GOOGLE_REDIRECT_URI")
    root = request.host_url
    if ai.public_mode() and root.startswith("http://"):
        root = "https://" + root[len("http://"):]   # online hosts sit behind https
    return root + "auth/google/callback"


@app.route("/auth/google")
def google_start():
    if not google_ready():
        return redirect("/login")
    state = secrets.token_urlsafe(24)
    session["google_state"] = state
    params = {
        "client_id": os.getenv("GOOGLE_CLIENT_ID"),
        "redirect_uri": google_redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "prompt": "select_account",
    }
    query = "&".join(f"{k}={quote(v, safe='')}" for k, v in params.items())
    return redirect("https://accounts.google.com/o/oauth2/v2/auth?" + query)


def google_error(message):
    return render_template("auth.html", mode="login", error=message, form={"email": ""},
                           csrf=csrf_token(), google=google_ready())


@app.route("/auth/google/callback")
def google_callback():
    expected = session.pop("google_state", None)
    if not expected or request.args.get("state") != expected:
        return google_error("Google sign-in took too long or was interrupted. Please try again.")
    if request.args.get("error") or not request.args.get("code"):
        return google_error("Google sign-in was cancelled.")
    try:
        token = requests.post("https://oauth2.googleapis.com/token", data={
            "code": request.args["code"],
            "client_id": os.getenv("GOOGLE_CLIENT_ID"),
            "client_secret": os.getenv("GOOGLE_CLIENT_SECRET"),
            "redirect_uri": google_redirect_uri(),
            "grant_type": "authorization_code",
        }, timeout=20).json()
        info = requests.get("https://openidconnect.googleapis.com/v1/userinfo",
                            headers={"Authorization": "Bearer " + token.get("access_token", "")},
                            timeout=20).json()
    except (requests.RequestException, ValueError):
        return google_error("Could not reach Google. Please try again.")
    if not info.get("email") or info.get("email_verified") is not True:
        return google_error("Google did not share a checked email address.")
    user, is_new = accounts.google_user(info["email"], info.get("given_name") or info.get("name", ""))
    if not user:
        return google_error("Could not sign you in with Google.")
    start_session(user)
    return redirect(first_page(user))


@app.route("/logout", methods=["POST"])
def logout():
    fresh_session()
    return redirect("/")


@app.route("/welcome")
def welcome():
    keys = accounts.key_status(g.user_keys)
    return render_template("welcome.html", user=g.user, keys=keys, local=not ai.public_mode(),
                           env_keys=[n for n in ai.KEY_NAMES if os.getenv(n)] if not ai.public_mode() else [])


@app.route("/privacy")
def privacy():
    return render_template("legal.html", page="privacy", contact=os.getenv("CONTACT_EMAIL", ""))


@app.route("/terms")
def terms():
    return render_template("legal.html", page="terms", contact=os.getenv("CONTACT_EMAIL", ""))


# ---------- The "Impress me" button ----------

picture_ideas = {}   # {ticket: picture description}. The page gets only the ticket, so it cannot ask for other pictures.


@app.route("/impress", methods=["POST"])
def impress_me():
    """One word in, a whole little world out. Works on the homepage too, with its own free tries."""
    if request.headers.get("X-Lucere") != "1":
        return jsonify({"error": "Blocked a request that did not come from Lucere."}), 403
    word = str(get_data().get("word") or "").strip()[:60]
    if not word:
        return jsonify({"error": "Type a word first."}), 400
    if g.user:
        blocked = use_trial()
        if blocked:
            return blocked
    elif not use_impress():
        return jsonify({"world": None, "problem": "used"})
    world, problem = impress.build_world(word)
    if not world:
        if not g.user:
            give_back("impress")
        return jsonify({"world": None, "problem": problem})
    ticket = ""
    if world["picture"]:
        ticket = secrets.token_urlsafe(12)
        while len(picture_ideas) > 200:
            picture_ideas.pop(next(iter(picture_ideas)))
        picture_ideas[ticket] = world["picture"]
    return jsonify({"world": dict(world, picture=ticket), "problem": ""})


@app.route("/impress/picture", methods=["POST"])
def impress_picture():
    if request.headers.get("X-Lucere") != "1":
        return jsonify({"error": "Blocked a request that did not come from Lucere."}), 403
    idea = picture_ideas.pop(str(get_data().get("ticket") or ""), None)
    if not idea or not (g.user or demo_image_allowed()):
        return jsonify({"url": ""})
    clean_old_files()
    picture = features.create_image(idea, "landscape")
    return jsonify({"url": features.save_image(picture) if picture else ""})


# ======================================================================
# 3b. ACCOUNT: keys, synced data, settings
# ======================================================================

@app.route("/me/keys", methods=["GET", "POST"])
def my_keys():
    if request.method == "GET":
        return jsonify({"keys": accounts.key_status(g.user_keys)})
    data = get_data()
    keys = dict(g.user_keys)
    for name in ai.KEY_NAMES:
        if name in data:
            value = str(data.get(name) or "").strip()
            if value:
                keys[name] = value
            else:
                keys.pop(name, None)   # an empty box removes the key
    saved = accounts.save_keys(g.user["id"], keys)
    return jsonify({"keys": accounts.key_status(saved)})


@app.route("/me/keys/test", methods=["POST"])
def test_my_key():
    data = get_data()
    name = data.get("name")
    value = str(data.get("value") or "").strip() or g.user_keys.get(name, "")
    if name == "CLOUDFLARE_ACCOUNT_ID":
        return jsonify({"ok": bool(value) and len(value) >= 20, "message": "Saved" if value else "Missing"})
    if not value:
        return jsonify({"ok": False, "message": "Paste the key first."})
    account_id = str(data.get("account_id") or "").strip() or g.user_keys.get("CLOUDFLARE_ACCOUNT_ID", "")
    ok, message = ai.test_key(name, value, account_id)
    return jsonify({"ok": ok, "message": message})


@app.route("/me/keys/connect", methods=["POST"])
def connect_key():
    """Paste anything: find the key in it, test it, and save it, in one go."""
    data = get_data()
    found = ai.read_pasted(str(data.get("service") or ""), data.get("text"))
    if not found:
        return jsonify({"ok": False, "message": "I could not see a key in that. Copy it again, then press Paste."})
    keys = dict(g.user_keys)
    keys.update(found)
    if any(name.startswith("CLOUDFLARE") for name in found):
        token, account = keys.get("CLOUDFLARE_API_TOKEN", ""), keys.get("CLOUDFLARE_ACCOUNT_ID", "")
        if token and not account:
            account = ai.find_cloudflare_account(token)
            if account:
                keys["CLOUDFLARE_ACCOUNT_ID"] = account
        if not token or not account:   # one half is here: keep it and ask for the other half
            accounts.save_keys(g.user["id"], keys)
            missing = "API token" if not token else "Account ID"
            return jsonify({"ok": True, "half": True, "service": "cloudflare", "missing": missing,
                            "message": "Got it. Now press × on the token box in Cloudflare, copy the Account ID on the page behind it, and press Paste again."
                                       if missing == "Account ID" else "Got it. Now copy the API token and press Paste again."})
        name, value = "CLOUDFLARE_API_TOKEN", token
    else:
        name, value = next(iter(found.items()))
        account = ""
    ok, message = ai.test_key(name, value, account)
    if ok:
        accounts.save_keys(g.user["id"], keys)
    return jsonify({"ok": ok, "message": message, "service": name.split("_")[0].lower()})


@app.route("/me/data/<key>", methods=["POST"])
def save_my_data(key):
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or "value" not in payload:
        return jsonify({"error": "Nothing to save."}), 400
    error = accounts.save_data(g.user["id"], key, payload["value"])
    if error:
        return jsonify({"error": error}), 400
    if key == "lucere-name":
        accounts.set_name(g.user["id"], str(payload["value"] or ""))
    return jsonify({"saved": True})


@app.route("/me/onboarded", methods=["POST"])
def onboarded():
    accounts.set_onboarded(g.user["id"])
    name = str(get_data().get("name", "")).strip()
    if name:
        accounts.set_name(g.user["id"], name)
        accounts.save_data(g.user["id"], "lucere-name", name[:40])
    return jsonify({"done": True})


@app.route("/me/password", methods=["POST"])
def my_password():
    data = get_data()
    error = accounts.change_password(g.user["id"], str(data.get("old", "")), str(data.get("new", "")))
    if error:
        return jsonify({"error": error}), 400
    session["pw"] = accounts.get_user(g.user["id"])["password_hash"][-12:]   # stay logged in here
    return jsonify({"changed": True})


@app.route("/me/clear", methods=["POST"])
def clear_my_data():
    for key in accounts.DATA_KEYS:
        accounts.save_data(g.user["id"], key, None)
    return jsonify({"cleared": True})


@app.route("/me/delete", methods=["POST"])
def delete_me():
    if get_data().get("confirm") != "DELETE":
        return jsonify({"error": "Type DELETE to confirm."}), 400
    accounts.delete_user(g.user["id"])
    fresh_session()
    return jsonify({"deleted": True})


def site_root():
    root = request.host_url
    if ai.public_mode() and root.startswith("http://"):
        root = "https://" + root[len("http://"):]   # online hosts sit behind https
    return root


def send_confirm_link(user):
    """Emails the confirm link. Returns True when it was sent."""
    sent = confirm.send_link(user["email"], site_root() + "verify/" + confirm.make_token(user))
    if not sent:
        accounts.log_event("error", "confirmation email was not sent")
    return sent


@app.route("/check-email")
def check_email_page():
    email = session.get("pending", "")
    if not email:
        return redirect("/login")
    return render_template("check_email.html", email=email, sent=session.get("sent", True), csrf=csrf_token(), error="")


@app.route("/resend", methods=["POST"])
def resend_confirm():
    email = session.get("pending", "")
    if not email or request.form.get("csrf") != session.get("csrf"):
        return redirect("/login")
    if not few_enough("resend:" + visitor_id(), 5):
        return render_template("check_email.html", email=email, sent=True, csrf=csrf_token(),
                               error="Too many emails asked for. Please wait an hour.")
    user = accounts.find_by_email(email)
    if user is None or user["verified"]:
        return redirect("/login")
    session["sent"] = send_confirm_link(user)
    return redirect("/check-email")


@app.route("/verify/<token>")
def verify_email(token):
    user = confirm.read_token(token)
    if user and user["verified"]:
        return redirect("/login")   # already used: a link only logs someone in once
    if user is None:
        return render_template("check_email.html", email="", sent=False, csrf=csrf_token(), error=
                               "This link is not valid or has run out. Log in and we will send a new one.")
    accounts.set_verified(user["id"])
    start_session(accounts.get_user(user["id"]))
    return redirect("/welcome")


# ---------- Forgot password ----------

def auth_page(mode, error="", email=""):
    return render_template("auth.html", mode=mode, error=error, form={"email": email}, csrf=csrf_token(), google=False)


@app.route("/forgot", methods=["GET", "POST"])
def forgot_password():
    if not confirm.confirm_ready():
        return redirect("/login")
    if request.method == "GET":
        return auth_page("forgot")
    email = accounts.clean_email(request.form.get("email", ""))
    if request.form.get("csrf") != session.get("csrf"):
        return auth_page("forgot", "Please try again.", email)
    if not accounts.valid_email(email):
        return auth_page("forgot", "Please enter a valid email address.", email)
    if not few_enough("resend:" + visitor_id(), 5):
        return auth_page("forgot", "Too many emails asked for. Please wait an hour.", email)
    user = accounts.find_by_email(email)
    if user and few_enough("resend:to:" + email, 3):
        link = site_root() + "reset/" + confirm.make_token(user, "reset")
        threading.Thread(target=send_reset, args=(email, link), daemon=True).start()
    # The same page, just as fast, whether or not there is an account: nobody can use this to find out who has one
    return auth_page("sent", email=email)


def send_reset(email, link):
    if not confirm.send_link(email, link, "reset"):
        accounts.log_event("error", "forgot password email was not sent")


@app.route("/reset/<token>", methods=["GET", "POST"])
def reset_password(token):
    user = confirm.read_token(token, "reset")
    if user is None:
        return auth_page("forgot", "That link has already been used or has run out. Ask for a new one here.")
    if request.method == "GET":
        return auth_page("reset")
    new = request.form.get("password", "")
    if request.form.get("csrf") != session.get("csrf"):
        return auth_page("reset", "Please try again.")
    if new != request.form.get("password2", ""):
        return auth_page("reset", "The two passwords are different.")
    error = accounts.reset_password(user["id"], new)
    if error:
        return auth_page("reset", error)
    user = accounts.get_user(user["id"])
    start_session(user)
    return redirect(first_page(user))


def few_enough(key, most):
    """True while this was done fewer than `most` times in the last hour. Stops people sending lots of emails."""
    now = time.time()
    with usage_lock:
        times = [t for t in usage.get(key, []) if now - t < 60 * 60]
        if len(times) >= most:
            return False
        usage[key] = times + [now]
        save_usage()
    return True


ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "").strip().lower()


def uae_day(timestamp):
    """Which day (UAE time, UTC+4) a moment falls on, as a number."""
    return int((timestamp + 4 * 3600) // 86400)


def monday_start():
    """The start of this week: Monday 00:00 UAE time, as a timestamp."""
    today = uae_day(time.time())
    weekday = (today + 3) % 7          # 0 = Monday
    return (today - weekday) * 86400 - 4 * 3600


@app.route("/stop-reminders/<token>", methods=["GET", "POST"])
def stop_reminders(token):
    """The link at the bottom of every reminder email. It works without logging in."""
    user = reminders.read_stop_token(token)
    if user and request.method == "POST":      # a button, because some mail apps open every link by themselves
        accounts.save_data(user["id"], "lucere-remind", False)
    return render_template("stop.html", known=user is not None, done=bool(user) and request.method == "POST")


@app.route("/admin")
def admin_page():
    """Only the email in ADMIN_EMAIL can see this. Everyone else gets 'not found'."""
    if not ADMIN_EMAIL or not g.user or g.user["email"].strip().lower() != ADMIN_EMAIL:
        return "Not found", 404
    people = accounts.admin_summary()
    since = monday_start()
    events = accounts.recent_events(since)
    today = uae_day(time.time())
    days = []
    for offset in range(6, -1, -1):
        day = today - offset
        days.append({
            "label": time.strftime("%a %d %b", time.gmtime(day * 86400)),
            "count": sum(1 for p in people if uae_day(p["created"]) == day),
        })
    problems = [e for e in events if e["kind"] in ("error", "busy")]
    stats = {
        "total": len(people),
        "week": sum(1 for p in people if p["created"] >= since),
        "finished": sum(1 for p in people if p["onboarded"]),
        "with_keys": sum(1 for p in people if p["key_names"]),
        "unconfirmed": sum(1 for p in people if not p["verified"]),
        "busy": sum(1 for e in events if e["kind"] == "busy"),
        "errors": sum(1 for e in events if e["kind"] == "error"),
    }
    recent = [{
        "when": time.strftime("%a %d %b, %H:%M", time.gmtime(e["created"] + 4 * 3600)),
        "kind": "Free AI full" if e["kind"] == "busy" else "Error",
        "detail": e["detail"],
    } for e in problems[:15]]
    return render_template("admin.html", people=people, stats=stats, days=days, recent=recent,
                           confirm_on=confirm.confirm_ready(), now=time.strftime("%a %d %b %Y, %H:%M", time.gmtime(time.time() + 4 * 3600)))


@app.route("/info")
def info():
    return jsonify({
        "public": ai.public_mode(),
        "trial_limit": TRIAL_MESSAGES,
        "trial_left": trial_left(),
        "own_keys": ai.has_own_keys(),
        "search_limit": SEARCH_LIMIT,
        "mail": confirm.confirm_ready(),
    })


# ======================================================================
# 4. CHAT
# ======================================================================

def image_caption(brief):
    text = "Here is your image."
    if brief["understood"]:
        text += " I went for: " + brief["understood"].rstrip(".") + "."
    if brief["next"]:
        left = len(brief["next"])
        return text + f" I make one image at a time, so this is the first. {left} more to go: press the button for the next one."
    return text + " Tell me what to change, and I'll fix it."


@app.route("/chat", methods=["POST"])
def chat():
    data = get_data()
    message = str(data.get("message", "")).strip()[:MAX_MESSAGE_CHARS]
    if not message:
        return jsonify({"error": "Please type a message."}), 400
    blocked = use_trial()
    if blocked:
        return blocked

    history = ai.clean_history(data.get("history"))

    # Editing a photo: the attached one, or the photo Lucere edited just before
    has_photo = isinstance(data.get("image"), dict) and data["image"].get("data")
    photo_bytes = None
    if has_photo:
        try:
            photo_bytes = base64.b64decode(str(data["image"]["data"]))
        except ValueError:
            return jsonify({"error": "That photo could not be read."}), 400
    elif data.get("previous_image") and history and history[-1]["text"].startswith("Here is your edited photo"):
        if features.is_change_request(message):
            photo_bytes = earlier_image(data["previous_image"])
    if photo_bytes and data.get("space") != "code" and features.wants_edit(message, has_photo):
        typed = message.split("\n[The person shared a photo")[0]
        edited = features.edit_photo(photo_bytes, features.edit_instruction(typed, history), data.get("mode") == "deep")
        if edited:
            return jsonify({"reply": "Here is your edited photo. Tell me what else to change.",
                            "images": [features.save_image(edited)], "edited": True, "sources": [], "note": ""})
        if not has_photo:
            return jsonify({"error": "Could not edit the photo right now. Please try again."}), 502
        print("Photo edit failed, describing the photo instead")

    # Asking for a picture? Make a real image instead of describing one.
    # (Skipped when the brain already decided this message is just chat.)
    if (data.get("space") != "code" and not has_photo and not data.get("decided")
            and features.wants_image(message, history)):
        if not ai.get_key("CLOUDFLARE_API_TOKEN"):
            return needs_key("Cloudflare", "Making pictures")
        picture, brief = features.make_picture(message, history, best=data.get("mode") == "deep")
        if picture:
            return jsonify({"reply": image_caption(brief), "images": [features.save_image(picture)],
                            "image_prompt": brief["prompt"], "next_images": brief["next"], "sources": [], "note": ""})
        print("Image request failed, answering in words instead")

    tutor = data.get("tutor") is True and data.get("space") != "code"
    rules = ai.CODE_RULES if data.get("space") == "code" else ai.CHAT_RULES
    if tutor:
        rules = rules + " " + ai.TUTOR_RULES
    if extra_rules(data):
        rules = rules + " " + extra_rules(data)

    # Web search: add the results to the message so the AI can use them
    sources = []
    note = ""
    question = message
    searched = []
    if data.get("search") and not ai.get_key("TINYFISH_API_KEY"):
        note = "Web search needs a free TinyFish key, so this answer is from the AI alone."
    elif data.get("search"):
        results, searched = features.smart_search(message, history, limited_search)
        if results is None:
            note = f"Web search limit reached ({SEARCH_LIMIT} every 2 hours), so this answer is from the AI alone."
        elif results:
            sources = results
            message = message + "\n\n" + features.results_as_text(results)
            rules = rules + " " + ai.SEARCH_RULES
        else:
            note = "Web search found nothing, so this answer is from the AI alone."

    new_message = {"role": "user", "text": message}

    image = data.get("image")
    if isinstance(image, dict) and image.get("data"):
        if image.get("mime") not in ("image/jpeg", "image/png", "image/webp"):
            return jsonify({"error": "Please use a JPG, PNG or WebP photo."}), 400
        new_message["image"] = {"mime": image["mime"], "data": str(image["data"])}
        reply = ai.ask_ai(ai.VISION_PLAN, history + [new_message], rules)
    elif data.get("space") == "code":
        reply = ai.ask_ai(ai.CODE_PLAN, history + [new_message], rules)
    elif data.get("mode") == "deep" and tutor:   # no second AI here: it would "fill the gaps" and give the answer away
        reply = ai.ask_ai(ai.DEEP_PLAN, history + [new_message], rules)
    elif data.get("mode") == "deep":
        reply = ai.ask_deep(history + [new_message], rules)
    elif data.get("mode") == "fast":
        reply = ai.ask_ai(ai.FAST_PLAN, history + [new_message], rules)
    else:
        reply = ai.ask_ai(ai.NORMAL_PLAN, history + [new_message], rules)

    if not reply:
        return busy_error()
    return jsonify({"reply": reply, "sources": sources, "note": note, "searched": searched if sources else [],
                    "suggest_search": "" if tutor else suggest_search(question, reply, history, data)})


@app.route("/route", methods=["POST"])
def route():
    """Before sending: decide what the person really wants (see brain.py)."""
    data = get_data()
    message = str(data.get("message", "")).strip()[:6000]
    things = get_things(data)
    if not message:
        return jsonify(brain.answer("chat", ""))
    if ai.public_mode() and not ai.has_own_keys() and (trial_left() or 0) <= 0:
        return jsonify(brain.quick_decision(message, things) or brain.rules_only(message, things))
    memory = data.get("memory") if isinstance(data.get("memory"), dict) else {}
    return jsonify(brain.decide(message, ai.clean_history(data.get("history"), 8), things, str(memory.get("summary") or "")))


@app.route("/remember", methods=["POST"])
def remember():
    """After an answer: update the chat's summary and what Lucere knows about the person."""
    data = get_data()
    memory = data.get("memory") if isinstance(data.get("memory"), dict) else {}
    summary = str(memory.get("summary") or "")[:2500]
    facts = brain.clean_facts(memory.get("facts"))
    messages = ai.clean_history(data.get("messages"), 30)
    if not messages or (ai.public_mode() and not ai.has_own_keys()):
        return jsonify({"updated": False})
    result = brain.remember(summary, facts, messages, data.get("want_facts") is True)
    return jsonify(dict(result, updated=True) if result else {"updated": False})


@app.route("/transcribe", methods=["POST"])
def transcribe():
    """Voice typing: turn a short recording into text with Groq's Whisper model."""
    api_key = ai.get_key("GROQ_API_KEY")
    if not api_key:
        return needs_key("Groq", "Voice typing")
    audio = request.get_data()
    if len(audio) < 1000:
        return jsonify({"error": "I did not hear anything. Try again."}), 400
    kind = (request.content_type or "").split(";")[0]
    ending = {"audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav"}.get(kind, "webm")
    try:
        response = requests.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {api_key}"},
            files={"file": (f"voice.{ending}", audio, kind or "audio/webm")},
            data={"model": "whisper-large-v3-turbo"},
            timeout=45)
        response.raise_for_status()
        text = str(response.json().get("text", "")).strip()
    except (requests.RequestException, ValueError):
        return busy_error()
    if not text:
        return jsonify({"error": "I did not hear anything. Try again."}), 400
    return jsonify({"text": text})


@app.route("/title", methods=["POST"])
def make_title():
    text = str(get_data().get("message", "")).strip()
    if not text:
        return jsonify({"title": "New chat"})
    if ai.public_mode() and not ai.has_own_keys():
        return jsonify({"title": " ".join(text.split()[:6])[:50]})   # save free tries: simple title
    prompt = ("Give a short title of 3 to 5 words for a chat that starts with this message. "
              "Reply with the title only.\n\n" + text[:500])
    title = ai.ask_ai(ai.TITLE_PLAN, ai.one_message(prompt))
    if not title:
        return jsonify({"title": " ".join(text.split()[:6])[:50] or "New chat"})
    title = title.split("\n")[0].strip().strip('"').strip("'").strip("*").rstrip(".")
    return jsonify({"title": title[:50] or "New chat"})


# ======================================================================
# 5. STUDY TOOLS AND DOCUMENTS
# ======================================================================

@app.route("/study", methods=["POST"])
def study():
    data = get_data()
    action = data.get("action")
    topic = str(data.get("topic", "")).strip()
    notes = str(data.get("source", "")).strip()
    if not topic and not notes:
        return jsonify({"error": "Please give a topic, or paste or attach your notes."}), 400
    if action not in ("notes", "summary", "flashcards", "quiz"):
        return jsonify({"error": "Unknown study tool."}), 400
    blocked = use_trial()
    if blocked:
        return blocked

    title = study_title(data.get("title") or topic)
    asked = asked_text(data)
    previous = str(data.get("previous") or "")    # the old version, for "harder" or "10 more"
    change = str(data.get("change") or "")
    wish = change or str(data.get("request") or "") or topic
    if action == "notes":
        body = features.write_notes(topic, notes, asked)
        return jsonify({"title": title_from(body, title), "body": body}) if body else busy_error()
    if action == "summary":
        body = features.write_summary(topic, notes, asked)
        return jsonify({"title": "Summary: " + title, "body": body}) if body else busy_error()
    if action == "flashcards":
        cards = features.make_flashcards(topic, notes, features.wanted_count(wish, 12), asked, previous, change)
        return jsonify({"title": title, "cards": cards}) if cards else busy_error()
    questions = features.make_quiz(topic, notes, features.wanted_count(wish, 8), asked, previous, change)
    return jsonify({"title": title, "questions": questions}) if questions else busy_error()


@app.route("/document", methods=["POST"])
def document():
    data = get_data()
    kind = "slides" if data.get("kind") == "slides" else "report"
    topic = str(data.get("topic", "")).strip()
    notes = str(data.get("source", "")).strip()
    if not topic and not notes:
        return jsonify({"error": "Please say what it should be about."}), 400
    blocked = use_trial()
    if blocked:
        return blocked
    body = features.write_document(kind, topic, notes, asked_text(data) + project_rules(data) + reminders.as_rules(data.get("dates")) + "\n")
    if not body:
        return busy_error()
    return jsonify({"title": title_from(body, study_title(topic)), "body": body})


@app.route("/revise", methods=["POST"])
def revise():
    data = get_data()
    body = str(data.get("body", ""))
    change = str(data.get("change", "")).strip()
    if not body.strip() or not change:
        return jsonify({"error": "Say what you want to change."}), 400
    blocked = use_trial()
    if blocked:
        return blocked
    new_body = features.revise_document(body, change)
    if not new_body:
        return busy_error()
    return jsonify({"body": new_body})


@app.route("/slides-preview", methods=["POST"])
def slides_preview():
    """The same slide plan the PowerPoint file uses, so the preview matches the download."""
    data = get_data()
    title = str(data.get("title", "Presentation"))[:120]
    body = str(data.get("body", ""))[:MAX_EXPORT_CHARS]
    return jsonify({"title": title, "slides": exports.slide_sections(title, body)})


# ======================================================================
# 6. IMAGES
# ======================================================================

@app.route("/image", methods=["POST"])
def image():
    data = get_data()
    prompt = str(data.get("prompt", "")).strip()[:2000]
    if not prompt:
        return jsonify({"error": "Please describe the image you want."}), 400
    blocked = use_trial()
    if blocked:
        return blocked
    if not ai.get_key("CLOUDFLARE_API_TOKEN"):
        return needs_key("Cloudflare", "Making pictures")
    clean_old_files()
    picture, brief = features.make_picture(
        prompt, ai.clean_history(data.get("history"), 8), previous=earlier_image(data.get("previous_image")),
        earlier=str(data.get("previous_prompt") or ""), best=data.get("mode") == "deep", about=str(data.get("about") or ""))
    if isinstance(data.get("next"), list):       # the person pressed "next": keep the rest of the list they had
        brief["next"] = [str(item)[:300] for item in data["next"]][:5]
    if not picture:
        return jsonify({"error": "Could not create the image right now. Please try again."}), 502
    return jsonify({"url": features.save_image(picture), "prompt": prompt, "image_prompt": brief["prompt"],
                    "caption": image_caption(brief), "next_images": brief["next"]})


@app.route("/remove-background", methods=["POST"])
def remove_background():
    photo = get_data().get("image")
    if not isinstance(photo, dict) or not photo.get("data"):
        return jsonify({"error": "Please add a photo first."}), 400
    blocked = use_trial()
    if blocked:
        return blocked
    try:
        picture = base64.b64decode(str(photo["data"]))
    except ValueError:
        return jsonify({"error": "That photo could not be read."}), 400
    result, error = features.remove_background(picture)
    if error:
        return jsonify({"error": error}), 400
    return jsonify({"url": features.save_image(result, "png")})


# ======================================================================
# 7. AGENT
# ======================================================================

@app.route("/agent", methods=["POST"])
def run_agent():
    data = get_data()
    task = str(data.get("task", "")).strip()[:MAX_MESSAGE_CHARS]
    if not task:
        return jsonify({"error": "Tell the agent what to do."}), 400
    blocked = use_trial()
    if blocked:
        return blocked

    history = ai.clean_history(data.get("history"), 12)
    rules = extra_rules(data)
    user, keys = g.user, g.user_keys
    hooks = {"search": limited_search, "save_file": save_text_file, "export": export_file}

    def events():
        """Send what the agent does, one JSON line at a time, while it works."""
        g.user, g.user_keys = user, keys
        work = agent.run_agent(task, history, rules, hooks)
        try:
            while True:
                try:
                    event = next(work)
                except StopIteration as finished:
                    reply, outputs = finished.value
                    break
                yield json.dumps(event, ensure_ascii=False) + "\n"
        except Exception as error:   # the stream already started, so report the problem inside it
            print(f"Agent failed: {error!r}")
            reply, outputs = None, {}
        if reply is None:
            yield json.dumps({"type": "error", "error": "The agent's models are busy right now. Please try again in a moment."}) + "\n"
        else:
            yield json.dumps({"type": "done", "reply": reply, "outputs": outputs,
                              "no_key": bool(getattr(g, "no_key_answer", False))}, ensure_ascii=False) + "\n"

    return Response(stream_with_context(events()), mimetype="application/x-ndjson",
                    headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


# ======================================================================
# 8. FILES - reading uploads, making downloads
# ======================================================================

@app.route("/read-file", methods=["POST"])
def read_file():
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify({"error": "No file was chosen."}), 400
    try:
        text = exports.read_upload(file)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except Exception as error:
        print(f"Could not read file: {error}")
        return jsonify({"error": "Could not read that file."}), 400

    text = text.strip()
    if not text:
        return jsonify({"error": "No text found in that file. Scanned PDFs are not supported yet."}), 400
    return jsonify({"name": file.filename, "text": text[:features.MAX_SOURCE_CHARS],
                    "cut": len(text) > features.MAX_SOURCE_CHARS})


@app.errorhandler(413)
def file_too_big(error):
    return jsonify({"error": "That file is too big. The limit is 12 MB."}), 413


@app.errorhandler(Exception)
def log_problem(error):
    """Normal web errors (like 'page not found') pass through. Anything else is counted for the admin page."""
    if isinstance(error, HTTPException):
        return error.get_response()
    accounts.log_event("error", request.path + " " + type(error).__name__)
    app.logger.exception("Something went wrong on %s", request.path)
    return jsonify({"error": "Something went wrong. Please try again."}), 500


def table_rows(data):
    """Flashcards or quiz questions as table rows for Excel."""
    cards = data.get("cards")
    questions = data.get("questions")
    rows = []
    if isinstance(cards, list) and cards:
        rows.append(["Front", "Back"])
        for card in cards:
            if isinstance(card, dict):
                rows.append([str(card.get("front", "")), str(card.get("back", ""))])
    elif isinstance(questions, list) and questions:
        rows.append(["Question", "A", "B", "C", "D", "Answer", "Why"])
        for q in questions:
            if isinstance(q, dict) and isinstance(q.get("options"), list) and len(q["options"]) == 4:
                answer = q.get("answer", 0)
                letter = "ABCD"[answer] if isinstance(answer, int) and 0 <= answer <= 3 else ""
                rows.append([str(q.get("question", ""))] + [str(o) for o in q["options"]]
                            + [letter, str(q.get("explain", ""))])
    return rows or None


def export_file(title, body, fmt, rows=None):
    """Build a real file. Returns {name, url}, or None if it failed."""
    clean_old_files()
    title, body = exports.clean_text(title), exports.clean_text(body)
    file_name = f"{uuid.uuid4().hex}.{fmt}"
    path = os.path.join(EXPORT_DIR, file_name)
    try:
        if fmt == "docx":
            exports.make_word(title, body, path)
        elif fmt == "pdf":
            exports.make_pdf(title, body, path)
        elif fmt == "xlsx":
            exports.make_excel(title, body, path, rows)
        else:
            exports.make_slides(title, body, path)
    except Exception as error:
        print(f"Export failed: {error}")
        return None
    nice = f"{safe_name(title)}.{fmt}"
    return {"name": nice, "url": f"/download/{file_name}?name={quote(nice)}"}


@app.route("/export", methods=["POST"])
def export():
    data = get_data()
    fmt = str(data.get("format", "")).lower()
    title = exports.clean_text(str(data.get("title", ""))).strip()[:120] or "Document"
    body = exports.clean_text(str(data.get("body", "")))

    if fmt not in ("docx", "pdf", "xlsx", "pptx"):
        return jsonify({"error": "Format must be docx, pdf, xlsx or pptx."}), 400
    if not body.strip():
        return jsonify({"error": "Nothing to save."}), 400
    if len(body) > MAX_EXPORT_CHARS:
        return jsonify({"error": "This document is too long."}), 400

    file = export_file(title, body, fmt, table_rows(data))
    if not file:
        return jsonify({"error": "Could not build the file."}), 500
    return jsonify({"url": file["url"], "filename": file["name"]})


@app.route("/download/<file_name>")
def download(file_name):
    nice = safe_name(request.args.get("name", "Document"))
    return send_from_directory(EXPORT_DIR, file_name, as_attachment=True, download_name=nice)


if __name__ == "__main__":
    # Debug mode is only for your own computer. Online, Lucere runs with gunicorn instead.
    debug = os.getenv("LUCERE_DEBUG", "1") == "1" and not ai.public_mode()
    app.run(debug=debug, port=int(os.getenv("PORT", "5001")))
