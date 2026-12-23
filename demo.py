"""The chat on the homepage: the real Lucere, before anyone signs up.

work() decides what the message needs, does it with the same tools the full app has,
and reports every step while it happens, so the visitor can watch."""
import os
import re
import threading

import agent
import ai
import brain
import exports
import features

BIG_JOBS_A_DAY = int(os.getenv("DEMO_AGENT_LIMIT", "80"))   # agent jobs for all visitors together: each one uses many AI calls
at_once = threading.Semaphore(4)                            # only 4 big jobs at the same time, so the site stays quick

RULES = (
    ai.CHAT_RULES + " This is a try-out on Lucere's homepage: keep the answer under 180 words, with short paragraphs. No tables. "
)
AGENT_RULES = ("This is a try-out on Lucere's homepage: use at most 5 tool calls, and end with a summary under 100 words. "
               "Make every document, quiz or picture the person asked for.")

# ---------- What does this message need? ----------

BUILD = re.compile(r"\b(make|build|create|code|write|program|design)\b.*\b(game|website|web ?page|app|calculator|timer|clock|animation|program|script|code)\b", re.I)
JOBS = {
    "research": r"\b(research|investigate|compare|find (me )?(the|some|out)|look up)\b",
    "slides": r"\b(slides?|presentation|powerpoint|ppt)\b",
    "report": r"\b(report|essay|article)\b",
    "notes": r"\bnotes\b",
    "cards": r"\bflash ?cards?\b",
    "quiz": r"\bquiz\b",
    "picture": r"\b(picture|image|poster|draw)\b",
    "plan": r"\b(plan (my|a|for|out|the|\d+)|(revision|study|day|week|weekly|trip) (plan|timetable|schedule))\b",
    "calendar": r"\b(calendar|remind me|add it)\b",
}
MAKERS = {   # one simple job → which of the agent's tools does it, and what the visitor reads
    "slides": ("write_document", {"kind": "slides", "file_type": "pptx"}, "Writing your slides and building the PowerPoint"),
    "report": ("write_document", {"kind": "report", "file_type": "docx"}, "Writing your report and saving it as a Word file"),
    "notes": ("write_document", {"kind": "notes", "file_type": "pdf"}, "Writing exam-ready notes and saving them as a PDF"),
    "flashcards": ("make_flashcards", {}, "Making flashcards you can flip"),
    "quiz": ("make_quiz", {}, "Writing a quiz you can play here"),
}


def choose(message, tutor=False):
    """Returns "chat", "tutor", "code", "image", "agent", or one of MAKERS."""
    jobs = [name for name, pattern in JOBS.items() if re.search(pattern, message, re.I)]
    if len(jobs) >= 2 or jobs in (["research"], ["plan"], ["calendar"]):
        return "agent"
    if not jobs and BUILD.search(message) and not re.match(r"\s*(how|what|why|when|who|is|are)\b", message, re.I):
        return "code"
    decision = brain.quick_decision(message, []) or brain.rules_only(message, [])
    if decision["action"] in MAKERS or decision["action"] == "image":
        return decision["action"]
    return "tutor" if tutor else "chat"


def topic_of(message):
    """ "make me slides about volcanoes" → "Volcanoes" """
    topic = re.sub(r"^\s*(please |can you |could you )*(make|create|write|give|do|prepare)?\s*(me )?(a |an |some |the )?(\w+[- ]){0,2}?"
                   r"(slides?|presentation|powerpoint|ppt|report|essay|notes|flash ?cards?|quiz)( me)?\s+(about|on|for|of)\s+", "",
                   message, flags=re.I).strip(" .!?") or message
    return topic[:1].upper() + topic[1:80]


# ---------- Doing it ----------

def step(steps, icon, say, job, detail=lambda result: ""):
    """Do one job and show it live. Returns what the job returned."""
    item = {"id": len(steps) + 1, "icon": icon, "text": "", "say": say, "detail": "", "state": "running", "plan": None}
    steps.append(item)
    yield dict(item, type="step")
    result = job()
    item["state"] = "done" if result else "failed"
    item["detail"] = detail(result) if result else ""
    yield dict(item, type="step")
    return result


def show(document):
    """A document the homepage can draw: slides, cards, a quiz or text."""
    kind = document["type"]
    if kind == "slides":
        return {"type": kind, "title": document["title"], "slides": exports.slide_sections(document["title"], document["body"])[:14]}
    if kind == "flashcards":
        return {"type": kind, "title": document["title"], "cards": document["cards"][:20]}
    if kind == "quiz":
        return {"type": kind, "title": document["title"], "questions": document["questions"][:10]}
    return {"type": kind, "title": document["title"], "body": document["body"][:20000]}


def result(reply, steps=(), **more):
    return dict({"reply": reply, "steps": list(steps), "plan": [], "images": [], "docs": [], "files": [], "sources": [], "note": "", "code": False}, **more)


def work(message, history, mode, search, tutor, hooks):
    """Yields steps, then returns the result. Returns None if no AI answered."""
    action = choose(message, tutor)

    if action == "agent":
        if hooks["agent_allowed"]() and at_once.acquire(blocking=False):
            try:
                reply, out = yield from agent.run_agent(message, history, AGENT_RULES, hooks)
            finally:
                at_once.release()
            if reply:
                return result(reply, out["steps"], plan=out["plan"], images=out["images"], sources=out["sources"], files=out["files"],
                              docs=[show(d) for d in out["documents"]], note=out.get("note", ""))
        action = "chat"      # too many big jobs right now: a normal answer is better than an error

    if action in MAKERS:
        tool, options, say = MAKERS[action]
        out = {"steps": [], "plan": [], "sources": [], "images": [], "documents": [], "files": [], "task": message}
        topic = topic_of(message)
        yield from agent.use_tool(tool, dict(options, title=topic, topic=topic, brief=message, say=say), out, hooks)
        if out["documents"]:
            words = {"flashcards": "Tap a card to flip it.", "quiz": "Pick an answer to play."}.get(action, "Have a look, and download the file.")
            return result(f"Done! Here {'is' if action in ('report', 'quiz') else 'are'} your **{action}**. {words}", out["steps"],
                          docs=[show(d) for d in out["documents"]], files=out["files"])
        return None

    steps = []
    if action == "image" and hooks["image_allowed"]():
        picture = yield from step(steps, "image", "Imagining it, then painting it", lambda: features.make_picture(message, history, check=False)[0])
        if picture:
            return result("Here is your picture! Sign up free and you can change it just by asking.", steps, images=[features.save_image(picture)])

    if action == "code":
        reply = yield from step(steps, "code", "Writing the code and getting it ready to run", lambda: ai.ask_ai(
            ai.CODE_PLAN, history + [{"role": "user", "text": message}], ai.CODE_RULES), lambda text: f"{len(text.splitlines())} lines")
        return result(reply, steps, code=True) if reply else None

    text, sources, note, rules = message, [], "", RULES
    if search or brain.needs_search(message):     # "who is the PM" always needs a fresh look
        found = yield from step(steps, "search", "Searching the web for the latest", lambda: features.smart_search(message, history, hooks["search"])[0],
                                lambda rows: f"Read {len(rows)} results")
        if found:
            sources = found[:5]
            text = message + "\n\n" + features.results_as_text(sources)
            rules += " " + ai.SEARCH_RULES
        else:
            note = "Web search was not available, so this answer is from the AI alone."
    contents = history + [{"role": "user", "text": text}]
    if action == "tutor":
        say, job = "Working out the best first step for you", lambda: ai.ask_ai(ai.NORMAL_PLAN, contents, rules + " " + ai.TUTOR_RULES)
    elif mode == "deep":
        say, job = "Thinking hard, then double-checking", lambda: ai.ask_deep(contents, rules)
    else:
        say, job = "Writing your answer", lambda: ai.ask_ai(ai.FAST_PLAN if mode == "fast" else ai.NORMAL_PLAN, contents, rules)
    reply = yield from step(steps, "doc", say, job)
    return result(reply, steps, sources=sources, note=note, tutor=action == "tutor") if reply else None
