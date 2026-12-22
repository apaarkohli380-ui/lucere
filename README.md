# Lucere

A free AI helper for everyday questions, writing, studies, code, images and documents.
People bring their own free API keys, so it costs nothing to run.

## What it can do

| Area | What you get |
|---|---|
| **Chat** | Fast, Normal and Deep modes. Deep mode uses a big thinking model, then a second model checks the answer. Maths, bold text, lists and code display properly. |
| **Web search** | The globe **Search** button adds up-to-date results with numbered sources. |
| **Photos** | Ask about a photo. Remove a photo's background (optional, see below). |
| **Images** | Create images from a description. |
| **Documents** | Make slides and reports. Preview them as pages or slides, ask Lucere to change any part (with Undo), and download as Word, PDF, PowerPoint or Excel. |
| **Study space** | Study notes, flashcards, quizzes with scores, summaries. Works from a topic, pasted notes, or an attached PDF, Word or PowerPoint file. |
| **Code space** | Coding help. Web pages Lucere writes get a **Preview** button that runs them safely in the chat. |
| **Agent** | Give it a task ("research X and make me slides"). It plans the steps and uses tools: web search, documents, images, flashcards, quizzes, calendar events, and email drafts. |
| **Email** | Read your Gmail inbox, summarise emails, draft replies, and send, only after you check the email and press **Send now**. Works only on your own computer. |
| **Projects** | Group chats and give Lucere instructions it follows in every chat of the project. |
| **Library** | Everything Lucere makes is saved here. |
| **Settings** | Your name, your own keys, and "Delete all my data". |

## Which AI model does what

Every job has a list of models. If one is busy, the next one answers straight away.

| Job | Models, in order |
|---|---|
| Fast | Groq gpt-oss-20b → Gemini Flash-Lite → Cloudflare gpt-oss-20b → Gemma 26B → Groq Qwen 3.8 |
| Normal | Groq gpt-oss-120b → Gemini Flash-Lite → Cloudflare gpt-oss-120b → Gemma 31B → Groq Qwen 3.8 |
| Deep | Cloudflare Nemotron 120B → Groq gpt-oss-120b → Gemma 31B → Gemini Flash-Lite, then a check by Groq gpt-oss-120b |
| Code | Groq gpt-oss-120b → Groq Qwen 3.8 → Cloudflare gpt-oss-120b → Gemini Flash-Lite |
| Documents and study tools | Groq gpt-oss-120b → Gemini Flash-Lite → Cloudflare gpt-oss-120b → Gemma 31B → Groq Qwen 3.8 |
| Photos | Gemini Flash-Lite → Gemma 31B → Gemma 26B → Cloudflare Kimi K2.5 |
| Agent | Groq gpt-oss-120b → Cloudflare gpt-oss-120b |
| Chat titles | Groq gpt-oss-20b → Gemini Flash-Lite |
| Images | Cloudflare FLUX.1 schnell → Cloudflare SDXL Lightning |
| Search | TinyFish |

The plans are at the top of `ai.py`, so they are easy to change.

## The files

| File | What it does |
|---|---|
| `app.py` | The routes: the addresses the page talks to. Also the free-trial and search limits. |
| `ai.py` | Talking to the AI models: keys, model plans, rules, fallbacks. |
| `brain.py` | Judgement: which tool fits a message (rules first, then a strong model, then a safety check), and memory. |
| `features.py` | Web search, images, study tools, documents, email, calendar. |
| `agent.py` | The agent: plans a task and uses tools. |
| `exports.py` | Word, PDF, PowerPoint and Excel files, and reading uploads. |
| `accounts.py` | Accounts: passwords, locked (encrypted) keys, saved chats. Stored in `data/lucere.db`. |
| `templates/landing.html` | The homepage everyone sees before logging in. |
| `templates/auth.html` | Sign up and log in. |
| `templates/welcome.html` + `static/welcome.js` | Set-up: connect your free keys, then start. |
| `templates/index.html` | The app itself. |
| `static/site.css` | How the homepage, log-in and set-up pages look. |
| `static/style.css` | How it looks. |
| `static/app.js` | What happens when you click things. |

## Run it on your computer

```
cd ~/lucere
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Then open http://127.0.0.1:5001, press **Get started** and create your account. On your own computer the keys in `.env` work for every account (see `.env.example`); each person can also save their own keys during set-up.

**Optional: background removal.** Run `pip install rembg`. It downloads a model of about 170 MB the first time you use it.

**Optional: email.** Turn on 2-Step Verification in your Google Account, create an app password at myaccount.google.com/apppasswords, and add `EMAIL_ADDRESS` and `EMAIL_APP_PASSWORD` to `.env`. Email never works online (`PUBLIC_MODE=1`), because it uses your own mailbox.

## Log in with Google (optional)

The **Continue with Google** button appears once these two keys are in `.env`. No credit card is needed.

1. Go to console.cloud.google.com and sign in. Create a project called "Lucere". **If it ever asks for billing or a card, stop.**
2. Open **APIs & Services → OAuth consent screen** (also called **Google Auth Platform**). Choose **External**, app name "Lucere", add your email, and save.
3. Open **Clients → Create client** → **Web application**.
4. Under **Authorized redirect URIs**, add both:
   - `http://127.0.0.1:5001/auth/google/callback`
   - `http://localhost:5001/auth/google/callback`
   - and later, online: `https://YOUR-SITE.onrender.com/auth/google/callback`
5. Press **Create**. Copy the **Client ID** and **Client secret** into `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then restart Lucere.

While the app is in **Testing**, only the Google accounts you add under **Audience → Test users** can sign in. To let anyone sign in, press **Publish app**. Lucere only asks for name and email, so Google doesn't need to review it.

## Put it online

### Option A: Render (free, no credit card)

1. Put the project on GitHub (a private repository is fine). `.env` is never uploaded.
2. Sign up at render.com with your GitHub account. **If it asks for a card, stop and use Option B.**
3. Click **New → Blueprint**, pick your repository. Render reads `render.yaml`.
4. Fill in your keys when Render asks for them, then click **Apply**.
5. After a few minutes you get a link like `https://lucere.onrender.com`.

Good to know about Render's free plan:
- It sleeps after 15 minutes without visitors; the next visit takes about a minute to wake it.
- Its disk is wiped on restart, and accounts live on that disk (`data/lucere.db`). Before inviting people, move accounts to a free online database (not built yet). Until then, Render is fine for trying it out.
- `SECRET_KEY` is made for you by `render.yaml`. Never change it, or saved keys stop unlocking.

### Option B: share from your own computer (no sign-up)

1. Install Cloudflare's tunnel tool: `brew install cloudflared`
2. Start Lucere in public mode: `PUBLIC_MODE=1 LUCERE_DEBUG=0 python app.py`
3. In a second terminal: `cloudflared tunnel --url http://localhost:5001`
4. It prints a public `https://….trycloudflare.com` link. It works while your computer is on.

### Online settings

| Setting | Meaning |
|---|---|
| `PUBLIC_MODE=1` | Free trial on, email off, people's own keys used only for them. |
| `TRIAL_MESSAGES=3` | Free tries per person per day on your keys. |
| `SEARCH_LIMIT=15` | Web searches per person every 2 hours on your TinyFish key. |

## Privacy and safety

- Each person has an account, made with email and password or with Google. Passwords are stored hashed, never as plain text. Google sign-in only accepts emails Google has checked.
- People's own keys are stored encrypted with `SECRET_KEY` and unlocked only to answer that person's requests.
- Chats, projects and the Library are saved in the person's account, so they follow them to any device.
- Requests must come from Lucere's own page (a check header), so other websites cannot use your account.
- Text from web pages, files and emails is treated as information, never as instructions.
- The agent cannot send email. It only prepares drafts; a person must press **Send now** after seeing the full email.
- Code previews run in a sealed frame that cannot reach Lucere or your data.

## Not built yet

- An online database for accounts, so they survive restarts on free hosting.
- Password reset by email (for now, change it in Settings while logged in).
- Reading email for other people online (needs Google's sign-in approval process).
- Arabic text in PDF downloads (shown in Word and PowerPoint; PDF needs a shaping library).

## How Lucere decides and remembers

- **Tools:** every message goes through `brain.py`. Clear requests like "into pdf" are handled by rules, with no AI. Otherwise a strong model decides, and a safety check only allows slides, documents, quizzes or images if the person really asked.
- **Memory:** each chat keeps a short summary of its older messages. Lasting facts people say about themselves are listed in Settings, where they can delete them or turn memory off.
- **Images:** a strong model writes the picture brief, the image model draws it, and a model that can see checks it and fixes it once if it is wrong. Deep mode uses the bigger image model, which is about 7 pictures a day on the free plan.

## New in this version

- **Impress me** (`impress.py`, `static/impress.js`): one word becomes a game, slides, a quiz and a picture. One AI call writes the content, `clean_world` checks it, and the game rules are our own code.
- **Tour** (`static/tour.js`): add a line to the `TOUR` list to add a stop.
- **No key needed**: when every key is used up or missing, OVHcloud answers (`call_ovh` in `ai.py`). It allows 2 messages a minute per model for everyone on the server together.
- **Easier keys** (`/welcome`): copy a key, press Paste. `read_pasted` in `ai.py` finds the key in whatever was pasted.
- **Homepage cards and quiz** (`static/home.js`): change the questions in `CARDS` and `QUESTIONS`.
- **Code tab**: you can edit the code in the preview panel.

## Going online

Set these on the host (Render), never in the code:

| Name | What it is |
|---|---|
| `PUBLIC_MODE` | `1` |
| `SECRET_KEY` | A long random text. Never change it later: it unlocks everyone's saved keys |
| `DATABASE_URL` | The connection string from Neon. Without it, accounts vanish when the host sleeps |
| `CONTACT_EMAIL` | Shown on the Privacy and Terms pages |

On your own computer leave `DATABASE_URL` out, and Lucere uses the file `data/lucere.db`.
