# Course Tutor

A personal study app that runs in your browser with **Claude Code**, **Codex CLI** or **Antigravity CLI**. Use the moon or sun in the header to switch themes. Your browser remembers the choice.

1. Drop files or folders onto **Course materials**, or use **Choose folder**. Review the queue, including files in nested folders, and press **Upload**. The app skips hidden items, unsupported formats, empty files and duplicate content. Export PowerPoint and Word documents to PDF first.
2. Press **Analyse course**. The tutor identifies the files, splits the course into chapters and topics, extracts past-paper questions and writes a guide to the course's exam style.
3. Pick the chapters you want, then:
   - **Learn**: an intuitive tutorial for each topic (LaTeX, diagrams, the lecturer's own wording) with a tutor chat, followed by an exam-style exercise. You write the answer on the right with a pen tablet, ask for hints, submit, and get marked feedback.
   - **Practice**: a full past paper by year (with a timer), every past question on a topic, or new adaptive questions in the past papers' exact style and difficulty.
4. Open **Courses** to start a chapter or resume your last activity. **Progress** shows topics learned, marked answers and scores by chapter.

## Run it

Double-click `start.cmd`, or:

```powershell
npm install
npm run build
npm run start:open
```

It opens at http://127.0.0.1:5178. Data is stored in `data/`.

Requirements:
- Node.js 22.9 or newer.
- One engine, signed in:
  - Claude Code: run `claude auth login`.
  - Codex CLI: run `codex login`, then select **Settings > AI engine > Codex CLI**. Leave the model fields blank to use the CLI default, or enter model IDs. Set the executable path in Settings or `CODEX_PATH` if automatic discovery fails. **Check again** checks login status without sending a prompt.
  - Antigravity CLI: run `agy login`.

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

Claude Code is started with `--safe-mode --strict-mcp-config`, so your global CLAUDE.md, plugins and MCP servers are not loaded into tutor calls.

The app runs each provider's CLI using your own login. The server only listens on 127.0.0.1. Course content is sent to the provider chosen for each task. Codex runs with the read-only or workspace-write sandbox. Streaming uses the Codex app server over standard input and output. Background `codex exec` tasks ignore user configuration. Chat uses a resumable thread. Other Codex tasks use ephemeral sessions.

Chat, lessons, generated questions, hints and marking feedback show a live draft when the selected CLI sends partial text. The final response replaces the draft. For structured tasks, the preview starts when the relevant field arrives, which can be late in a grading request.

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
  - `codex.test.js`: run `node --test scripts/codex.test.js` to check Codex routing, structured responses and chat without a live account.
  - `import_files.py`: bulk import.
