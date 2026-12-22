"""
impress.py - the "Impress me" button.

One word goes in. One AI call comes back with a whole little world about it:
a playable game, slides, a quiz, and the idea for a picture.
Everything the AI writes is checked here before the page uses it.
The ready-made worlds (Chocolate, Football...) are in static/worlds.json.
"""

import re
import time

import ai

WORLD_RULES = (
    "Someone typed one word or a few words to see what you can do. Build a small world about it. "
    "Everything in it must be about that word. It must be suitable for school. "
    'If the topic is not, or is about a private person, reply with only {"refuse": true}. '
    "Every fact must be true and well known: leave out anything you are not sure of. "
    "Reply with JSON only, in exactly this shape: "
    '{"topic": "1-3 words", "title": "a fun game title, at most 5 words", '
    '"game": "catch, dash or pop. catch: things fall and the player catches them. dash: the player runs and jumps. pop: things float up and get tapped", '
    '"hero": "one emoji for the player", "good": ["3 emojis to collect"], "bad": ["2 emojis to avoid"], '
    '"sky": "#hex background colour that fits the topic", "accent": "#hex bright colour that stands out on the sky", '
    '"slides": [{"heading": "at most 6 words", "points": ["3 points, at most 12 words each"]}] with exactly 5 slides that teach '
    "something surprising, "
    '"quiz": [{"question": "short", "options": ["4 short options"], "answer": 0, "explain": "one sentence"}] with exactly 3 questions, '
    '"picture": "a vivid description of one striking picture of the topic, at most 45 words, with no words or logos in it"}'
)

def text(value, limit):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def emojis(value, count, spare):
    """Keep only short non-letter symbols. Fill any gaps with spare ones."""
    items = value if isinstance(value, list) else [value]
    good = [str(item).strip() for item in items if str(item).strip() and len(str(item).strip()) <= 8 and not re.search(r"[\x00-\x7f]", str(item).strip())]
    return (good + spare)[:count]


def colour(value, spare):
    return str(value) if re.fullmatch(r"#[0-9a-fA-F]{6}", str(value or "")) else spare


def clean_world(found, asked):
    """Check every part. Returns a safe world, or None if the AI missed something important."""
    if not isinstance(found, dict):
        return None
    slides = []
    for slide in found.get("slides") if isinstance(found.get("slides"), list) else []:
        if isinstance(slide, dict) and isinstance(slide.get("points"), list):
            points = [text(p, 140) for p in slide["points"] if text(p, 140)][:4]
            if text(slide.get("heading"), 80) and points:
                slides.append({"heading": text(slide["heading"], 80), "points": points})
    quiz = []
    for item in found.get("quiz") if isinstance(found.get("quiz"), list) else []:
        options = item.get("options") if isinstance(item, dict) else None
        answer = item.get("answer") if isinstance(item, dict) else None
        if isinstance(options, list) and len(options) == 4 and type(answer) is int and 0 <= answer <= 3 and text(item.get("question"), 200):
            quiz.append({"question": text(item["question"], 200), "options": [text(o, 120) for o in options],
                         "answer": answer, "explain": text(item.get("explain"), 240)})
    if len(slides) < 3 or len(quiz) < 2:
        return None
    return {
        "topic": text(found.get("topic"), 40) or text(asked, 40),
        "title": text(found.get("title"), 50) or "Catch It",
        "game": found.get("game") if found.get("game") in ("catch", "dash", "pop") else "catch",
        "hero": emojis(found.get("hero"), 1, ["😀"])[0],
        "good": emojis(found.get("good"), 3, ["⭐", "💎", "🍀"]),
        "bad": emojis(found.get("bad"), 2, ["💣", "🌵"]),
        "sky": colour(found.get("sky"), "#1d2a4d"),
        "accent": colour(found.get("accent"), "#ffd166"),
        "slides": slides[:6],
        "quiz": quiz[:4],
        "picture": text(found.get("picture"), 500),
    }


def build_world(asked):
    """Returns (world, problem). The problem is "" when it worked, "busy", or "refused"."""
    prompt = ai.one_message("The word: " + text(asked, 60))
    started = time.time()
    for step in ai.WRITING_PLAN:   # one model at a time, until one of them gives a complete world
        if time.time() - started > 60:
            break
        found = ai.read_json_object(ai.ask_ai([step], prompt, WORLD_RULES))
        if isinstance(found, dict) and found.get("refuse") is True:
            return None, "refused"
        world = clean_world(found, asked)
        if world:
            return world, ""
    return None, "busy"
