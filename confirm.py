"""Sends the 'confirm your email', 'forgot password' and reminder messages, and makes the links inside them.

The email itself is sent by a small Google Apps Script in the owner's Google account,
because free Render websites are not allowed to send email directly.
Confirmation is ON only when MAIL_URL and MAIL_SECRET are set.
Without them, new accounts are confirmed straight away."""
import os

import requests
from itsdangerous import URLSafeTimedSerializer, BadSignature

import accounts

MAX_AGE = 24 * 60 * 60     # the confirm link works for 24 hours
RESET_AGE = 60 * 60        # the new password link works for 1 hour


def mail_settings():
    return os.getenv("MAIL_URL", "").strip(), os.getenv("MAIL_SECRET", "").strip()


def confirm_ready():
    url, secret = mail_settings()
    return bool(url and secret)


def signer(kind):
    """Each kind of link has its own signature, so a confirm link can never change a password."""
    return URLSafeTimedSerializer(accounts.secret_key(), salt="lucere-" + kind)


def make_token(user, kind="confirm"):
    """The end of the password hash is inside, so a link stops working once the password changes."""
    return signer(kind).dumps([user["email"], user["password_hash"][-12:]])


def read_token(token, kind="confirm"):
    """Returns the account this link belongs to, or None if the link is faked, changed or too old."""
    try:
        email, ending = signer(kind).loads(token, max_age=RESET_AGE if kind == "reset" else MAX_AGE)
    except (BadSignature, ValueError, TypeError):
        return None
    user = accounts.find_by_email(email)
    if user is None or user["password_hash"][-12:] != ending:
        return None
    return user


def send_link(to, link, kind="confirm", text=""):
    """Asks the Google script to send the email. Returns True when it was sent.
    Reminders also bring their own text."""
    url, secret = mail_settings()
    try:
        answer = requests.post(url, json={"secret": secret, "to": to, "link": link, "kind": kind, "text": text}, timeout=30)
        result = answer.json()
        if result.get("ok") is True:
            return True
        print(kind, "email not sent:", str(result.get("error", ""))[:200], flush=True)
    except (requests.RequestException, ValueError, AttributeError) as error:
        # Only the kind of error: the full text could show the private address
        print(kind, "email not sent:", type(error).__name__, flush=True)
    return False
