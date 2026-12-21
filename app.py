from flask import Flask, render_template, request, jsonify
from dotenv import load_dotenv
import os
import requests

load_dotenv()

GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"

app = Flask(__name__)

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

    key = os.getenv("GEMINI_API_KEY")
    if not key:
        return jsonify({"error": "No GEMINI_API_KEY found in .env"}), 500

    # Build the conversation: the last 20 earlier turns, then the new message
    contents = []
    for turn in history[-20:]:
        text = str(turn.get("text", "")).strip()
        if not text:
            continue
        role = "model" if turn.get("role") == "ai" else "user"
        contents.append({"role": role, "parts": [{"text": text}]})

    contents.append({"role": "user", "parts": [{"text": message}]})

    body = {"contents": contents}
    headers = {"x-goog-api-key": key, "Content-Type": "application/json"}

    response = requests.post(GEMINI_URL, headers=headers, json=body, timeout=60)
    if response.status_code != 200:
        return jsonify({"error": f"Gemini returned status {response.status_code}"}), 502

    data = response.json()
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    return jsonify({"reply": text})

if __name__ == "__main__":
    app.run(debug=True, port=5001)