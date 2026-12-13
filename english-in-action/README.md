# English in Action

A grammar-learning game for college students. Students practise English in real college situations.
It runs on **Cloudflare Pages + Pages Functions + D1** (free plan).

This folder is separate from the "Insight for Innovation" staff tracker in the same repository.
It does not use or change any staff tracker file.

## What is in the game

| Item | Status |
|---|---|
| Game screens: welcome, dashboard, chapters, grammar lesson, difficulty, number of questions, quiz, feedback, results, mistake notebook, practice/revision | Done |
| Chapters 1–15, 50 questions each (750 total), 7 question types, 20 easy / 20 medium / 10 hard, a grammar lesson for each chapter | Done |
| Student sign-in: name + 4-digit PIN; the system gives roll numbers 1, 2, 3 … in order | Done |
| Forgotten PIN: admin clicks **Reset PIN** in the report | Done |
| Results saved for each quiz (date in India time) | Done |
| Admin report: who played each day, score and accuracy; CSV and JSON export | Done (`/admin.html`) |
| Learn before playing, speak the sentence, daily streak, diagnostic test | Done |

## Folder contents

```
english-in-action/
  public/                  The website (Cloudflare "build output directory")
    index.html             The game
    admin.html             The admin report
    css/app.css
    js/app.js              Game logic
    js/admin.js            Report logic
    data/chapters.json     Chapters, grammar lessons, topic names
    data/questions/ch01.json … ch03.json   Question banks (one file per chapter)
  functions/api/[[path]].js   The API (runs on Cloudflare)
  schema.sql               Database tables
  content/*.py             Editable source of the question banks
  scripts/build_content.py Makes public/data/*.json from content/*.py
  scripts/validate.mjs     Checks every question
```

## Deploy on Cloudflare (one time, about 15 minutes)

You need a free Cloudflare account.

### 1. Make the database

Columns of the `results` table: `play_date` is the date in India time (YYYY-MM-DD); `mode` is chapter, practice, revision, mistakes, diagnostic, daily or topic; `topics` is JSON `{"topic-id": [correct, total]}`.
`schema.sql` has no comments, because the D1 console joins all lines into one line.

1. Open the Cloudflare dashboard.
2. Go to **Storage & databases → D1 SQL database → Create database**.
3. Type the name `english-in-action`. Click **Create**.
4. Open the database. Go to the **Console** tab.
5. Copy all the text of `schema.sql`, paste it into the console, and click **Execute**.

To delete all data and start again from Student ID 1 (for example, after tests), paste `reset-database.sql` instead.
It deletes every student and every result. This cannot be undone.

### 2. Make the Pages project

1. Go to **Workers & Pages → Create application**.
2. Select the **Pages** tab (not Workers). Click **Connect to Git**.
3. Select the repository `AJ-72/insight`.
4. Use these settings:

   | Setting | Value |
   |---|---|
   | Project name | `english-in-action` (this gives `english-in-action.pages.dev`) |
   | Production branch | `english-in-action` (change to `main` after you merge) |
   | Framework preset | None |
   | Build command | *(leave empty)* |
   | Build output directory | `public` |
   | Root directory (under *Advanced*) | `english-in-action` |

5. Click **Save and Deploy**.

### 3. Connect the database and set the admin PIN

1. Open the Pages project. Go to **Settings → Bindings → Add → D1 database**.
2. Variable name: `DB`. Database: `english-in-action`. Save.
3. Go to **Settings → Variables and Secrets → Add**.
4. Type: **Secret**. Name: `ADMIN_PIN`. Value: a PIN of 6 or more characters that only you know. Save.
5. Go to **Deployments**. On the latest deployment, click **⋯ → Retry deployment**. (Bindings and secrets apply only to a new deployment.)

### 4. Check

- Open `https://<your-project>.pages.dev/api/health`. You must see `{"ok":true,…}`.
- Open `https://<your-project>.pages.dev/`. Sign in as a test student and play a quiz.
- Open `https://<your-project>.pages.dev/admin.html`. Enter the admin PIN. The test student shows for today.

After this, each push to the production branch deploys automatically.

## Free-plan limits

Cloudflare's free plan gives 100,000 API requests each day and 100,000 database row writes each day.
The question files and pages are static and do not count. One finished quiz is approximately 3 API requests and 1 saved row.
The limits reset at 05:30 India time (00:00 UTC). If a limit is reached, the game still works, and results wait on the student's device. They upload the next day.

## How student sign-in works

- The sign-in page has two choices: **Returning student** and **New student**.
- **New student:** full name + mobile number OR email + a 4-digit PIN. Easy PINs (0000, 1111, 1234, 4321 …) are refused.
- **Returning student:** mobile number OR email + PIN.
- Each mobile number and each email can register only one time. Names can repeat.
- Mobile numbers must be Indian 10-digit numbers starting with 6–9. `+91`, a leading 0 and spaces are removed.
  Email addresses are stored in small letters.
- Each new student gets a **Student ID** (1, 2, 3 …). It counts how many students registered.
- After 5 wrong PINs, the profile is locked for 15 minutes.

### Forgotten PIN

1. The student clicks **Forgot your PIN?**, types the registered mobile number or email and clicks **Request PIN reset**.
   The report shows a red line at the top with the request.
2. Open `/admin.html`, enter the admin PIN, click the student's name and click **Reset PIN**.
3. For the next 24 hours, the student chooses **Returning student** and signs in with the same mobile number or email
   and a new PIN. That PIN is saved. The Student ID and all results stay.

## How to add or change questions

1. Edit `content/chXX.py`. Each question is one tuple:
   `(difficulty, type, topic, prompt, options, explanation, example, extra)`.
   For all types except `find_error`, the **first option is the correct answer**. The build script shuffles the stored order.
   For `find_error`, the options are the sentence parts in order, and `extra["answer"]` is the index of the wrong part.
2. For a new chapter, also set `"status": "ready"` and add a `lesson` in `content/meta.py`.
3. Run:
   ```bash
   cd english-in-action
   python3 scripts/build_content.py
   node scripts/validate.mjs
   ```
4. Commit and push. Cloudflare deploys the change.

The validator checks: 50+ questions per chapter, 4 unique options, a valid answer, all 7 question types,
the difficulty mix, a blank in fill-in questions, the same words in every "arrange" option, and no duplicate questions.

## Run it on your computer

```bash
cd english-in-action
printf 'ADMIN_PIN=test1234\n' > .dev.vars
npx wrangler pages dev public --d1 DB=english-in-action
```

Then apply the schema to the local database (one time). Make a file `d1.local.toml` with:

```toml
name = "eia-local"
[[d1_databases]]
binding = "DB"
database_name = "english-in-action"
database_id = "english-in-action"
```

and run:

```bash
npx wrangler d1 execute DB --local -c d1.local.toml --persist-to .wrangler/state --file=schema.sql
```

Open http://localhost:8788.

`wrangler.toml.example` shows the configuration for a deploy with the command line. Do not rename it to
`wrangler.toml` if you use the dashboard Git setup above: a `wrangler.toml` file replaces the dashboard bindings.
