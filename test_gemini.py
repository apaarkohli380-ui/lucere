import os
import requests
from dotenv import load_dotenv

load_dotenv()

key = os.getenv("GEMINI_API_KEY")
if not key:
    print("No GEMINI_API_KEY found in .env")
    raise SystemExit

url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
headers = {"x-goog-api-key": key, "Content-Type": "application/json"}
body = {
    "contents": [
        {"parts": [{"text": "Say hello to a student in one short sentence."}]}
    ]
}

response = requests.post(url, headers=headers, json=body, timeout=30)
print("Status:", response.status_code)

if response.status_code == 200:
    data = response.json()
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    print("Reply:", text)
else:
    print(response.text)