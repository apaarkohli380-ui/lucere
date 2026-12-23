"""The study calendar: exams, tests and homework, and the reminder emails.

The dates are saved in each person's account (key "lucere-dates"), like chats are.
Emails go only to people who said yes, at most one a day each, from 4 pm UAE time.
Free hosting has no alarm clock, so every visit to the site asks check(): "is it time yet?" """
import os
import threading
import time
from datetime import date, datetime, timedelta, timezone

from itsdangerous import URLSafeSerializer, BadSignature

import accounts
import confirm

KINDS = {"exam": "exam", "test": "test", "homework": "homework", "other": "reminder"}
DAYS_BEFORE = {"exam": (7, 1), "test": (7, 1), "homework": (1,), "other": (1,)}   # when to email
SEND_FROM, SEND_UNTIL = 16, 22     # hours, UAE time
CHECK_EVERY = 15 * 60              # seconds between two looks
MOST_A_DAY = 60                    # Google allows 100 emails a day. The rest is for sign-ups and passwords

next_check = 0
check_lock = threading.Lock()


# ---------- Dates ----------

def uae_now():
    return datetime.now(timezone(timedelta(hours=4)))


def clean_dates(value):
    """Keep only things that look right. Returns [{title, kind, date, done}], soonest first."""
    dates = []
    for item in value[:300] if isinstance(value, list) else []:
        try:
            day = date.fromisoformat(str(item["date"]))
            title = " ".join(str(item["title"]).split())[:80]
        except (KeyError, TypeError, ValueError):
            continue
        kind = item.get("kind") if item.get("kind") in KINDS else "other"
        if title:
            dates.append({"title": title, "kind": kind, "date": day, "done": bool(item.get("done"))})
    return sorted(dates, key=lambda d: d["date"])


def in_words(days):
    return "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"


def as_rules(value):
    """The next dates, in words, so the AI can answer "when is my next exam?" and plan revision."""
    today = uae_now().date()
    coming = [d for d in clean_dates(value) if not d["done"] and d["date"] >= today][:12]
    if not coming:
        return ""
    lines = [f"{d['title']} ({KINDS[d['kind']]}) on {d['date'].strftime('%A %d %B %Y')}, {in_words((d['date'] - today).days)}" for d in coming]
    return " The person's calendar, use it only when it helps: " + "; ".join(lines) + "."


# ---------- Emails ----------

def due_today(value, today):
    """What should be in today's email."""
    return [d for d in clean_dates(value)
            if not d["done"] and (d["date"] - today).days in DAYS_BEFORE[d["kind"]]]


def write_email(name, due, today):
    lines = [f"Hi {name}," if name else "Hi,", "", "Coming up:"]
    for d in due:
        lines.append(f"- {d['title']}: {in_words((d['date'] - today).days)} ({d['date'].strftime('%A %d %B')})")
    return "\n".join(lines + ["", "Want to get ready? Open Lucere and switch on the AI tutor."])


def signer():
    return URLSafeSerializer(accounts.secret_key(), salt="lucere-stop-reminders")


def read_stop_token(token):
    """Whose "stop these emails" link is this? Returns the account, or None."""
    try:
        return accounts.get_user(int(signer().loads(token)))
    except (BadSignature, ValueError, TypeError):
        return None


def send_all(root):
    """Send today's emails. Stops at the first problem, and the next look tries again."""
    today = uae_now().date()
    room = MOST_A_DAY - accounts.reminders_sent(today.isoformat())
    for person in accounts.people_to_remind():
        due = due_today(person["dates"], today)
        if not due or room <= 0:
            continue
        if not accounts.claim_reminder(person["id"], today.isoformat()):
            continue                       # already emailed today
        link = root + "/stop-reminders/" + signer().dumps(person["id"])
        if not confirm.send_link(person["email"], link, "reminder", write_email(person["name"], due, today)):
            accounts.undo_reminder(person["id"], today.isoformat())
            accounts.log_event("error", "reminder email was not sent")
            return
        room -= 1


def check():
    """Called on every visit. Almost always it does nothing."""
    global next_check
    root = os.getenv("RENDER_EXTERNAL_URL", "").rstrip("/")   # Render fills this in: the site's address
    if time.time() < next_check or not root or not confirm.confirm_ready():
        return
    if not SEND_FROM <= uae_now().hour < SEND_UNTIL:
        return
    with check_lock:
        if time.time() < next_check:
            return
        next_check = time.time() + CHECK_EVERY
    threading.Thread(target=send_quietly, args=(root,), daemon=True).start()   # nobody waits for this


def send_quietly(root):
    try:
        send_all(root)
    except Exception as error:
        print("Reminders stopped:", type(error).__name__, flush=True)
