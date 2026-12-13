# Course Tutor

A personal study app that runs in your browser with a **direct API**, **Claude Code**, **Codex CLI** or **Antigravity CLI**. Use the moon or sun in the header to switch themes. Your browser remembers the choice.

1. Drop files or folders onto **Course materials**, or use **Choose folder**. Review the queue, including files in nested folders, and press **Upload**. The app skips hidden items, unsupported formats, empty files and duplicate content. Export PowerPoint and Word documents to PDF first.
2. Press **Analyse course**. The tutor identifies the files, splits the course into chapters and topics, extracts past-paper questions and writes a guide to the course's exam style.
3. Pick the chapters you want, then:
   - **Learn**: each topic is a lesson in four steps: **Read** an intuitive tutorial (LaTeX, diagrams, the lecturer's own wording) with a tutor chat, **Check** your understanding with short quizzes, answer an exam-style **Exercise** with a pen tablet (asking for hints if you need them), then read the marked **Feedback**. Press 1 to 4 to move between the steps.
   - **Practice**: a full past paper by year (with a timer), every past question on a topic, or new adaptive questions in the past papers' exact style and difficulty.
4. Inside a course, the sidebar has:
   - **Today** (where a course opens): where to pick up, what you did this week, your mastery, and the study plan. Use **Edit plan** to enter your exam date, target grade, the minutes you have each weekday and the exam scope; it then lists tasks for each day.
   - **Learn**: the chapters and topics. Tick **Study this** on the chapters you want, then start or continue learning. **Weak topics** lists topics to practise again, and **Find a topic** (or press /) searches every chapter.
   - **Practice**: **Build a set** mixes questions to your settings (exam conditions, hidden topic labels, hints allowed or not); **By topic** and **Papers & exercises** cover every past question and full past papers with a timer. **Mistakes** is the mistake notebook: questions and quiz parts you got wrong, so you can retry them.
   - **Progress**: topics learned and practised, marked answers and mastery by chapter and topic. **Exam readiness** shows the readiness estimate, a topic breakdown and a diagnostic set.
   - **Materials**: upload, label and analyse files, restore removed files, download a course backup, rename or delete the course.
5. Lessons also have study tools: tutorial modes (standard, quick revision, in depth, from scratch, exam focused), part checks and a quick quiz, notes and bookmarks, a scratchpad, and printable revision sheets (formulas, definitions, algorithms, mistakes, syntax, final day).

The home page lists your courses with **Resume**. Deleted courses stay under **Recently deleted** for 30 days, then are removed for good.

Long tasks show progress in the activity menu at the top. Use **Stop** there, or on the analysis panel, to stop an analysis, a lesson, a practice set or marking. Work that has finished is kept, and a stopped analysis can be resumed.

## Install (Windows)

Download the latest **CourseTutor-Setup** installer from the [Releases page](https://github.com/Glxphs/course-tutor/releases/latest) and run it. It installs for your user account (no administrator rights) and bundles Node.js, so nothing else needs installing apart from an AI engine (see Requirements below). The installer isn't code-signed, so Windows may ask you to confirm with **More info > Run anyway**.

Start **Course Tutor** from the Start menu. Keep its small window open while you study; close it to quit. Courses are stored in `%LOCALAPPDATA%\Course Tutor\data` and are kept when you upgrade or uninstall. To move courses from a source checkout, copy its `data` folder there.

## Run from source

Double-click `start.cmd`. It installs dependencies when `package-lock.json` changes and rebuilds the interface when its sources change, then starts the app. Or run:

```powershell
npm install
npm run build
npm run start:open
```

It opens at http://127.0.0.1:5178. Data is stored in `data/`, or in the folder named by the `COURSE_TUTOR_DATA` environment variable.

Requirements:
- Node.js 22.9 or newer (from source only; the installer bundles it).
- One AI engine:
  - Direct API: select **Settings > AI engine > Direct API**, enter an OpenAI-compatible base URL (e.g. `https://example.com/v1`) or full `/chat/completions` URL, a bearer key and a model ID. Click **Save API settings**, then **Check again** to send a small test request. No CLI is required. Localhost endpoints also accept HTTP and can omit the key.
  - Claude Code: run `claude auth login`.
  - Codex CLI: run `codex login`, then select **Settings > AI engine > Codex CLI**. Leave the model fields blank to use the CLI default, or enter model IDs. Set the executable path in Settings or `CODEX_PATH` if automatic discovery fails. **Check again** checks login status without sending a prompt.
  - Antigravity CLI: run `agy login`.

Direct API calls include relevant course text, page images and submitted work. Choose an image-capable model for PDFs and handwriting. The API has no access to local tools. The server stores the key in plain text in `data/settings.json` (excluded from Git). Keep that file private. Changing the endpoint clears the old key. Use **Remove key** to delete it explicitly.

Direct API has its own **Thinking effort** setting. **Default** leaves `reasoning_effort` out of the request. **None** explicitly sends `none`. Choose a level your model supports and click **Save API settings**. A task set to **Default** inherits the engine's setting.

Choose the engine, the models and what the tutor may do in **Settings**. Under **Models for each task** you can give every kind of work its own engine, model and thinking effort. The tasks are: identifying files, reading files, building chapters, lessons, practice questions, answer spaces, hints, marking and chat. For example, you could mark with Opus, give hints with a fast Gemini model through Antigravity, and read files with Sonnet.

## Answer spaces

When a question asks you to fill in a table, complete a diagram, plot on axes or fill code blanks, the tutor prints that empty structure at the top of your answer page, and you write straight into it.
- **Lessons and generated questions** get their answer space in the same call that writes the question.
- **Past-paper questions** get theirs the first time a problem is opened, copied from the original paper's layout, then cached. The next problem is prepared in the background.
- Use the **Answer space** button in the drawing toolbar to hide it.

What you see is what gets marked: the printed space is sent with your handwriting, and the marker is told which parts are printed.

## Bulk import from a folder (optional)

```powershell
pip install pymupdf
python scripts/import_files.py --course "COMP2211" C:\path\to\materials\notes\*.pdf C:\path\to\materials\past_papers\*.pdf
```

Then open the course and press **Analyse course**.

## Engine and permissions

- **Full** (default): the tutor can run code to check answers and draw precise plots, search the web, and write files in the course folder.
- **Read-only**: the tutor can only read the course files.

Identifying uploaded files, reading them, and copying answer spaces from past papers always run read-only, whatever this setting says. Those tasks read the raw files, and text in a file must not be able to make the tutor run code or fetch web pages.

Up to three background calls (analysis, lessons, prefetching) run at once. One more slot is kept for hints, chat and marking, which also go first in the queue, so they don't wait behind an analysis.

Claude Code is started with `--safe-mode --strict-mcp-config`, so your global CLAUDE.md, plugins and MCP servers are not loaded into tutor calls.

The app uses your configured API endpoint or the chosen CLI's login. The server only listens on 127.0.0.1, and its API refuses requests from other websites open in your browser. Course content is sent to the provider chosen for each task. Codex runs with the read-only or workspace-write sandbox. Streaming uses the Codex app server over standard input and output. Background `codex exec` tasks ignore user configuration. Chat uses a resumable thread. Other Codex tasks use ephemeral sessions.

Chat, lessons, generated questions, hints and marking feedback show a live draft when the selected CLI sends partial text. The final response replaces the draft. For structured tasks, the preview starts when the relevant field arrives, which can be late in a grading request.

## Checks

```powershell
npm test
npm run typecheck
```

`npm test` runs every `scripts/*.test.js` without a live AI account. `npm run smoke` tests the real Claude Code connection.

If a saved JSON file can't be read, the app copies it to `<name>.damaged` before doing anything else. A damaged `progress.json` is never replaced with empty progress: the app reports the error instead.

## Releases

`npm run build` then `npm run package:win` stages the app with its production dependencies and the current Node.js in `build/app`, then builds `dist-installer/CourseTutor-Setup-<version>.exe` if Inno Setup 6 is installed. The version comes from `package.json`.

To publish a release, bump the version in `package.json`, commit, then push a matching tag (`git tag v0.2.0`, `git push origin v0.2.0`). The **Release** workflow tests the app, builds the installer on Windows and publishes it with `installer/RELEASE_NOTES.md`.

## Layout

- `server/`
  - `index.js`: the API.
  - `llm/`: the engine adapters.
  - `pipeline/`: analyse, lessons, questions, hints, marking.
  - `prompts/`: every instruction the tutor gets.
  - `schemas.js`: the structured-output schemas.
- `web/src/`
  - `pages/`, `components/`: the React UI. `InkCanvas.tsx` is the pen canvas.
  - `lib/math.ts`: the Markdown, KaTeX and SVG renderer.
- `scripts/`
  - `smoke.js`: tests the Claude Code connection.
  - `stale.js`: used by `start.cmd` to decide whether to reinstall or rebuild.
  - `package-win.js`: builds the Windows installer.
- `installer/`: the installer script, launcher, icon (`make-icon.js` redraws it) and release notes.
  - `codex.test.js`: run `node --test scripts/codex.test.js` to check Codex routing, structured responses and chat without a live account.
  - `import_files.py`: bulk import.

## License

MIT. See [LICENSE](LICENSE).
