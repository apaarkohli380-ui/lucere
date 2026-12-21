from flask import Flask, render_template, request, jsonify
from dotenv import load_dotenv
import os
import requests

load_dotenv()

# Which Gemini model does each job.
# Chat answers use the main model.
# Titles are short, so they use the fast one.
CHAT_MODEL = "gemini-3.5-flash-lite"
TITLE_MODEL = "gemini-3.5-flash-lite"

# Rules the AI follows in every chat reply.
# Money is written in words, so the $ sign is only used for maths.
CHAT_RULES = (
    "Never put a currency symbol such as $ in front of a number. "
    "Write money in words instead, for example 'twelve dollars' or 'five dirhams'. "
    "Use $ signs only for maths formulas."
)

app = Flask(__name__)

def call_gemini(model, contents, system_text=None):
    """Sends the conversation to one Gemini model. Returns (text, error).
    system_text is optional: it holds rules the AI should always follow."""
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        return None, "No GEMINI_API_KEY found in .env"

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    headers = {"x-goog-api-key": key, "Content-Type": "application/json"}
    body = {"contents": contents}

    # Only add the rules when some were given
    if system_text:
        body["systemInstruction"] = {"parts": [{"text": system_text}]}

    response = requests.post(url, headers=headers, json=body, timeout=60)
    if response.status_code != 200:
        return None, f"Gemini returned status {response.status_code}"

    data = response.json()
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    return text.strip(), None

@app.route("/")
def home():
    return render_template("index.html")

@app.route("/chat", methods=["POST"])
def chat():
    incoming = request.get_json(silent=True) or {}
    message = incoming.get("message", "").strip()
    history = incoming.get("history", [])

    if not message:
        return jsonify({"error": "Empty message"}), 400

    if not isinstance(history, list):
        history = []

    # Build the conversation: the last 20 earlier turns, then the new message
    contents = []
    for turn in history[-20:]:
        text = str(turn.get("text", "")).strip()
        if not text:
            continue
        role = "model" if turn.get("role") == "ai" else "user"
        contents.append({"role": role, "parts": [{"text": text}]})

    contents.append({"role": "user", "parts": [{"text": message}]})

    reply, error = call_gemini(CHAT_MODEL, contents, CHAT_RULES)
    if error:
        return jsonify({"error": error}), 502

    return jsonify({"reply": reply})

@app.route("/title", methods=["POST"])
def chat_title():
    incoming = request.get_json(silent=True) or {}
    message = incoming.get("message", "").strip()

    if not message:
        return jsonify({"error": "Empty message"}), 400

    prompt = (
        "Write a short title of three to five words for a chat that starts "
        "with this message. Reply with the title only, with no quotes and "
        "no full stop.\n\nMessage: " + message
    )
    contents = [{"role": "user", "parts": [{"text": prompt}]}]

    text, error = call_gemini(TITLE_MODEL, contents)
    if error:
        return jsonify({"error": error}), 502

    # Tidy the answer: remove stray quotes and full stops, and keep it short
    clean = text.strip().strip('"').strip("'").rstrip(".")
    if len(clean) > 50:
        clean = clean[:50]

    return jsonify({"title": clean})

if __name__ == "__main__":
    app.run(debug=True, port=5001)