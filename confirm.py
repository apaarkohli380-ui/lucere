"""Sends the 'confirm your email' message and makes the links inside it.

The email itself is sent by a small Google Apps Script in the owner's Google account,
because free Render websites are not allowed to send email directly.
Confirmation is ON only when MAIL_URL and MAIL_SECRET are set.
Without them, new accounts are confirmed straight away."""
import os

import requests
from itsdangerous import URLSafeTimedSerializer, BadSignature

import accounts

MAX_AGE = 24 * 60 * 60   # the link works for 24 hours


def mail_settings():
    return os.getenv("MAIL_URL", "").strip(), os.getenv("MAIL_SECRET", "").strip()


def confirm_ready():
    url, secret = mail_settings()
    return bool(url and secret)


def signer():
    return URLSafeTimedSerializer(accounts.secret_key(), salt="lucere-confirm")


def make_token(user):
    """The end of the password hash is inside, so signing up again makes older links stop working."""
    return signer().dumps([user["email"], user["password_hash"][-12:]])


def read_token(token):
    """Returns the account this link belongs to, or None if the link is faked, changed or too old."""
    try:
        email, ending = signer().loads(token, max_age=MAX_AGE)
    except (BadSignature, ValueError, TypeError):
        return None
    user = accounts.find_by_email(email)
    if user is None or user["password_hash"][-12:] != ending:
        return None
    return user


def send_confirm(to, link):
    """Asks the Google script to send the email. Returns True when it was sent."""
    url, secret = mail_settings()
    try:
        answer = requests.post(url, json={"secret": secret, "to": to, "link": link}, timeout=30)
        result = answer.json()
        if result.get("ok") is True:
            return True
        print("confirm email not sent:", str(result.get("error", ""))[:200], flush=True)
    except (requests.RequestException, ValueError, AttributeError) as error:
        # Only the kind of error: the full text could show the private address
        print("confirm email not sent:", type(error).__name__, flush=True)
    return False
