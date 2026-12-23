"""
accounts.py - people's accounts.

- Each person signs up with an email and a password.
  Passwords are never stored: only a scrambled "hash" that cannot be turned back.
- Each person's API keys are stored LOCKED (encrypted) with Lucere's secret key.
- Each person's chats, projects and Library are stored here too,
  so they appear on every device they log in from.

On your computer everything is kept in one database file: data/lucere.db (SQLite, built into Python).
Online, set DATABASE_URL and it is kept in a Postgres database instead (Neon has a free one),
because free hosts wipe their files whenever they go to sleep.
"""

import os
import re
import json
import time
import base64
import hashlib
import sqlite3
import threading

from cryptography.fernet import Fernet, InvalidToken
from werkzeug.security import generate_password_hash, check_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "lucere.db")

# The things the page is allowed to save for each person
DATA_KEYS = ["lucere-dates", "lucere-remind", "lucere-tutor", "lucere-chats", "lucere-projects", "lucere-library", "lucere-contacts",
             "lucere-name", "lucere-mode", "lucere-search", "lucere-auto", "lucere-memory"]
MAX_DATA_BYTES = 8 * 1024 * 1024   # 8 MB for each kind of data

db_lock = threading.Lock()


# ======================================================================
# 1. THE SECRET KEY - signs log-in cookies and locks API keys
# ======================================================================

def secret_key():
    """From SECRET_KEY in .env, or a random one saved in data/secret.key the first time."""
    value = os.getenv("SECRET_KEY", "").strip()
    if value:
        return value
    path = os.path.join(DATA_DIR, "secret.key")
    if not os.path.exists(path):
        with open(path, "w") as file:
            file.write(base64.urlsafe_b64encode(os.urandom(32)).decode())
    with open(path) as file:
        return file.read().strip()


def locker():
    """The Fernet lock, made from the secret key."""
    digest = hashlib.sha256(("lucere-keys:" + secret_key()).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def lock(text):
    return locker().encrypt(text.encode()).decode()


def unlock(text):
    try:
        return locker().decrypt(text.encode()).decode()
    except (InvalidToken, ValueError):
        return ""


# ======================================================================
# 2. THE DATABASE
# ======================================================================

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
DUPLICATE_ERRORS = (sqlite3.IntegrityError,)
pool = None
if DATABASE_URL:
    import psycopg
    from psycopg.rows import dict_row
    from psycopg_pool import ConnectionPool
    DUPLICATE_ERRORS = (sqlite3.IntegrityError, psycopg.errors.UniqueViolation)
    # A few connections are kept open and shared. Each is checked first, because Neon closes quiet ones.
    pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=5, open=True, timeout=30,
                          kwargs={"row_factory": dict_row}, check=ConnectionPool.check_connection)


class Postgres:
    """Makes Postgres work like SQLite does below. The only difference: it writes %s where SQLite writes ?"""

    def __enter__(self):
        self.borrowed = pool.connection()
        self.connection = self.borrowed.__enter__()
        return self

    def __exit__(self, *error):
        return self.borrowed.__exit__(*error)     # saves the changes, or undoes them after an error

    def execute(self, sql, values=()):
        return self.connection.execute(sql.replace("?", "%s"), values)


def connect():
    if pool:
        return Postgres()
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def setup():
    """Create the tables the first time."""
    number = "SERIAL PRIMARY KEY" if pool else "INTEGER PRIMARY KEY AUTOINCREMENT"
    with db_lock, connect() as db:
        db.execute(f"""
            CREATE TABLE IF NOT EXISTS users (
                id {number},
                email TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL DEFAULT '',
                password_hash TEXT NOT NULL,
                keys_locked TEXT NOT NULL DEFAULT '',
                onboarded INTEGER NOT NULL DEFAULT 0,
                created DOUBLE PRECISION NOT NULL
            )
        """)
        db.execute(f"""
            CREATE TABLE IF NOT EXISTS events (
                id {number},
                created DOUBLE PRECISION NOT NULL,
                kind TEXT NOT NULL,
                detail TEXT NOT NULL DEFAULT ''
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS app_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS reminders_sent (
                user_id INTEGER NOT NULL,
                day TEXT NOT NULL,
                PRIMARY KEY (user_id, day)
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS user_data (
                user_id INTEGER NOT NULL,
                key TEXT NOT NULL,
                value TEXT NOT NULL,
                updated DOUBLE PRECISION NOT NULL,
                PRIMARY KEY (user_id, key)
            )
        """)


setup()


def load_state(key):
    """A small note Lucere keeps for itself, like today's message counts. Returns text, or ""."""
    with connect() as db:
        row = db.execute("SELECT value FROM app_state WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else ""


def save_state(key, value):
    with db_lock, connect() as db:
        db.execute("INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", (key, value))


def add_confirm_column():
    """Accounts made before email confirmation count as confirmed (DEFAULT 1)."""
    try:
        with db_lock, connect() as db:
            db.execute("ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 1")
    except Exception:
        pass   # the column is already there


add_confirm_column()


# ======================================================================
# 3. USERS
# ======================================================================

def clean_email(value):
    return str(value or "").strip().lower()[:200]


def valid_email(value):
    return bool(re.fullmatch(r"[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+", value))


def create_user(email, password, name, verified=1):
    """Returns (user, error)."""
    email = clean_email(email)
    name = str(name or "").strip()[:40]
    if not valid_email(email):
        return None, "Please enter a valid email address."
    if len(password) < 8:
        return None, "Your password needs at least 8 characters."
    if len(password) > 200:
        return None, "That password is too long."
    # Someone typed this email before but never confirmed it: let the new person start again
    earlier = find_by_email(email)
    if earlier and not earlier["verified"]:
        delete_user(earlier["id"])
    try:
        with db_lock, connect() as db:
            cursor = db.execute(
                "INSERT INTO users (email, name, password_hash, created, verified) VALUES (?, ?, ?, ?, ?) RETURNING id",
                (email, name, generate_password_hash(password), time.time(), int(verified)),
            )
            user_id = cursor.fetchone()["id"]
    except DUPLICATE_ERRORS:
        return None, "There is already an account with this email. Try logging in."
    log_event("signup")
    return get_user(user_id), None


def find_by_email(email):
    with connect() as db:
        row = db.execute("SELECT * FROM users WHERE email = ?", (clean_email(email),)).fetchone()
    return dict(row) if row else None


def set_verified(user_id):
    with db_lock, connect() as db:
        db.execute("UPDATE users SET verified = 1 WHERE id = ?", (user_id,))


def check_login(email, password):
    """Returns the user if the email and password match, else None."""
    with connect() as db:
        row = db.execute("SELECT * FROM users WHERE email = ?", (clean_email(email),)).fetchone()
    if row is None:
        check_password_hash(generate_password_hash("x"), password)   # same time taken either way
        return None
    if row["password_hash"] == GOOGLE_ONLY or not check_password_hash(row["password_hash"], password):
        return None
    return dict(row)


GOOGLE_ONLY = "!google"   # accounts made with Google have no password


def google_user(email, name):
    """Find the account for an email Google has checked, or make one. Returns (user, is_new)."""
    email = clean_email(email)
    if not valid_email(email):
        return None, False
    with connect() as db:
        row = db.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if row and row["verified"]:
        return dict(row), False
    if row:
        delete_user(row["id"])   # never confirmed, so it may not be theirs: Google has now checked the real owner
    try:
        with db_lock, connect() as db:
            cursor = db.execute(
                "INSERT INTO users (email, name, password_hash, created, verified) VALUES (?, ?, ?, ?, 1) RETURNING id",
                (email, str(name or "").strip()[:40], GOOGLE_ONLY, time.time()),
            )
            user_id = cursor.fetchone()["id"]
    except DUPLICATE_ERRORS:
        return None, False
    return get_user(user_id), True


def get_user(user_id):
    if not user_id:
        return None
    with connect() as db:
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return dict(row) if row else None


def set_onboarded(user_id):
    with db_lock, connect() as db:
        db.execute("UPDATE users SET onboarded = 1 WHERE id = ?", (user_id,))


def set_name(user_id, name):
    with db_lock, connect() as db:
        db.execute("UPDATE users SET name = ? WHERE id = ?", (str(name).strip()[:40], user_id))


def change_password(user_id, old_password, new_password):
    user = get_user(user_id)
    if user and user["password_hash"] == GOOGLE_ONLY:
        return "You sign in with Google, so there is no password to change."
    if not user or not check_password_hash(user["password_hash"], old_password):
        return "Your current password is not right."
    if len(new_password) < 8:
        return "Your new password needs at least 8 characters."
    with db_lock, connect() as db:
        db.execute("UPDATE users SET password_hash = ? WHERE id = ?", (generate_password_hash(new_password), user_id))
    return None


def reset_password(user_id, new_password):
    """For someone who opened the link in their email. That also proves the email is theirs. Returns an error or None."""
    if len(new_password) < 8:
        return "Your new password needs at least 8 characters."
    if len(new_password) > 200:
        return "That password is too long."
    with db_lock, connect() as db:
        db.execute("UPDATE users SET password_hash = ?, verified = 1 WHERE id = ?", (generate_password_hash(new_password), user_id))
    return None


def delete_user(user_id):
    with db_lock, connect() as db:
        db.execute("DELETE FROM user_data WHERE user_id = ?", (user_id,))
        db.execute("DELETE FROM reminders_sent WHERE user_id = ?", (user_id,))
        db.execute("DELETE FROM users WHERE id = ?", (user_id,))


# ======================================================================
# 4. API KEYS - stored locked
# ======================================================================

def get_keys(user):
    if not user or not user.get("keys_locked"):
        return {}
    try:
        keys = json.loads(unlock(user["keys_locked"]) or "{}")
    except ValueError:
        return {}
    return keys if isinstance(keys, dict) else {}


def save_keys(user_id, keys):
    clean = {}
    for name, value in keys.items():
        if isinstance(value, str) and value.strip() and value.strip().isprintable():
            clean[str(name)] = value.strip()[:300]
    with db_lock, connect() as db:
        db.execute("UPDATE users SET keys_locked = ? WHERE id = ?", (lock(json.dumps(clean)), user_id))
    return clean


def log_event(kind, detail=""):
    """Counts things for the admin page. Never put chats, keys or passwords here."""
    try:
        with db_lock, connect() as db:
            db.execute("INSERT INTO events (created, kind, detail) VALUES (?, ?, ?)",
                       (time.time(), str(kind)[:20], str(detail)[:200]))
    except Exception:
        pass


def recent_events(since):
    with connect() as db:
        rows = db.execute("SELECT created, kind, detail FROM events WHERE created >= ? ORDER BY created DESC LIMIT 300",
                          (since,)).fetchall()
    return [dict(row) for row in rows]


def admin_summary():
    """For the admin page only: who signed up, and which key NAMES are set. Never the key values or chats."""
    with connect() as db:
        rows = db.execute("SELECT id, email, name, created, onboarded, verified, keys_locked FROM users ORDER BY created DESC").fetchall()
    people = []
    for row in rows:
        user = dict(row)
        people.append({
            "email": user["email"],
            "name": user["name"] or "",
            "created": user["created"],
            "signed": time.strftime("%d %b %Y", time.localtime(user["created"])),
            "onboarded": bool(user["onboarded"]),
            "verified": bool(user["verified"]),
            "key_names": sorted(get_keys(user).keys()),
        })
    return people


def key_status(keys):
    """Which keys are set, without showing them: {"GROQ_API_KEY": "gsk_…9f2a"}."""
    status = {}
    for name, value in keys.items():
        status[name] = (value[:4] + "…" + value[-4:]) if len(value) > 10 else "set"
    return status


# ======================================================================
# 5. SYNCED DATA - chats, projects, Library
# ======================================================================

def get_all_data(user_id):
    with connect() as db:
        rows = db.execute("SELECT key, value FROM user_data WHERE user_id = ?", (user_id,)).fetchall()
    data = {}
    for row in rows:
        try:
            data[row["key"]] = json.loads(row["value"])
        except ValueError:
            pass
    return data


def save_data(user_id, key, value):
    """Returns an error message, or None."""
    if key not in DATA_KEYS:
        return "Unknown data."
    text = json.dumps(value, ensure_ascii=False)
    if len(text.encode()) > MAX_DATA_BYTES:
        return "This is too big to save. Delete some old chats or documents."
    with db_lock, connect() as db:
        db.execute(
            "INSERT INTO user_data (user_id, key, value, updated) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated = excluded.updated",
            (user_id, key, text, time.time()),
        )
    return None


# ======================================================================
# 6. REMINDER EMAILS - see reminders.py
# ======================================================================

def people_to_remind():
    """Everyone who confirmed their email, has dates, and said yes to emails."""
    with connect() as db:
        rows = db.execute(
            "SELECT users.id, users.email, users.name, dates.value AS dates FROM users "
            "JOIN user_data AS dates ON dates.user_id = users.id AND dates.key = 'lucere-dates' "
            "JOIN user_data AS yes ON yes.user_id = users.id AND yes.key = 'lucere-remind' AND yes.value = 'true' "
            "WHERE users.verified = 1").fetchall()
    people = []
    for row in rows:
        try:
            people.append(dict(row, dates=json.loads(row["dates"])))
        except ValueError:
            pass
    return people


def reminders_sent(day):
    with connect() as db:
        return db.execute("SELECT COUNT(*) AS total FROM reminders_sent WHERE day = ?", (day,)).fetchone()["total"]


def claim_reminder(user_id, day):
    """Write down that this person gets today's email. False if it was already written, so nobody gets two."""
    with db_lock, connect() as db:
        db.execute("DELETE FROM reminders_sent WHERE day < ?", (day,))
        row = db.execute("INSERT INTO reminders_sent (user_id, day) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING user_id",
                         (user_id, day)).fetchone()
    return row is not None


def undo_reminder(user_id, day):
    with db_lock, connect() as db:
        db.execute("DELETE FROM reminders_sent WHERE user_id = ? AND day = ?", (user_id, day))
