"""Sends the 'confirm your email' message and makes the links inside it.

Confirmation is ON only when EMAIL_ADDRESS and EMAIL_APP_PASSWORD are set.
Without them, new accounts are simply confirmed straight away (the old way)."""
import os
import smtplib
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired

import accounts

MAX_AGE = 24 * 60 * 60   # the link works for 24 hours


def confirm_ready():
    return bool(os.getenv("EMAIL_ADDRESS", "").strip() and os.getenv("EMAIL_APP_PASSWORD", "").replace(" ", "").strip())


def _serializer():
    return URLSafeTimedSerializer(accounts.secret_key(), salt="lucere-confirm")


def make_token(email):
    return _serializer().dumps(accounts.clean_email(email))


def read_token(token):
    """Returns the email in the link, or None if the link is faked, changed or too old."""
    try:
        return _serializer().loads(token, max_age=MAX_AGE)
    except (BadSignature, SignatureExpired):
        return None


def send_confirm(to, link):
    """Returns an error message, or None when the email was sent."""
    address = os.getenv("EMAIL_ADDRESS", "").strip()
    password = os.getenv("EMAIL_APP_PASSWORD", "").replace(" ", "").strip()
    host = os.getenv("EMAIL_SMTP_HOST", "smtp.gmail.com").strip()
    if not (address and password):
        return "Email is not set up yet, so we could not send the link."

    message = EmailMessage()
    message["From"] = "Lucere <" + address + ">"
    message["To"] = to
    message["Subject"] = "Confirm your Lucere account"
    message["Date"] = formatdate(localtime=True)
    message["Message-ID"] = make_msgid()
    message.set_content(
        "Welcome to Lucere!\n\n"
        "Click this link to confirm your email. It works for 24 hours:\n\n"
        + link + "\n\n"
        "If you did not sign up, you can ignore this email.\n"
    )
    try:
        with smtplib.SMTP_SSL(host, 465, timeout=30) as server:
            server.login(address, password)
            server.send_message(message)
    except Exception:
        return "We could not send the email. Please try again in a few minutes."
    return None
