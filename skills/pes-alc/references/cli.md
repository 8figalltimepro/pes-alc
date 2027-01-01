# PES-ALC CLI reference

Run the bundled CLI through your shell tool. Use an absolute, quoted path to this skill directory:

```bash
# macOS / Linux
node "/absolute/path/to/pes-alc/scripts/pes-alc.mjs" <command> [options]
```

```powershell
# Windows PowerShell
node "C:/absolute/path/to/pes-alc/scripts/pes-alc.mjs" <command> [options]
```

Claude Code may use `${CLAUDE_SKILL_DIR}/scripts/pes-alc.mjs`; other harnesses should use the directory reported with the loaded skill or the folder of the `SKILL.md` they read. Node.js 20 or newer is required. No npm install.

`pes-alc help` prints the same command catalog. `pes-alc doctor` prints what this machine provides.

## Input conventions

- Paths inside payloads resolve against the lab folder: the current directory, or `--lab-dir <dir>`. State lives in `<lab>/.pes-alc/`.
- Flags use kebab-case or snake_case (`--humanizer-mode` = `--humanizer_mode`, `--confirmed-by` = `--confirmed_by`).
- Repeatable: `--file a --file b` for `brief`; `--ids a,b,c`; `--paths a,b`.
- Text inputs: `--text "..."` inline or `--text-file <path>` from a file (safer for quotes and newlines). Put temporary reply/draft files under `.pes-alc/` so the gate does not flag them as unrequested document deliverables in the lab root. Same for `--document-text` / `--document-text-file`.
- `--json '<object>'`, `--json '@payload.json'`, or `--json -` (stdin) passes a full payload object instead of flags. `@file` is resolved against the current directory first, then the lab folder (`--lab-dir`); quote the argument in PowerShell where a bare `@` is special. Explicit flags override fields from the JSON. A wrapper `{"action":"...","payload":{...}}` is unwrapped automatically. `prose submit` and `prose handoff --mode receive` also accept a bare JSON array of `{id, text}` items.
- `--out-json` prints the full result object as JSON (includes `ok`, `text`, `exitCode`, etc.).
- Exit codes: `0` success; `1` the action reported `ok: false` (for example `GATE FAIL`, a handoff paste rejected by the fact guard, `prose submit` keeping a draft pending, `report init` refusing to overwrite, or `capture intake` count mismatch) or an action threw an error (stderr starts `PES-ALC error:`); `2` CLI usage error. `run` exits 0 even when the program it runs exits non-zero: its output and evidence carry that exit code. `--out-json` includes the `ok` field when a command sets it.
- The CLI never prompts interactively. Unknown actions and missing values fail fast with a message.

## Environment and profile

| Variable | Effect |
|---|---|
| `PES_ALC_NAME`, `PES_ALC_SRN`, `PES_ALC_SUBJECT` | Default identity for this shell. Explicit payloads and the current lab's `.pes-alc/identity.json` come first; an env override wins over remembered subject/profile defaults. |
| `PES_ALC_HOME` | Directory for the user `profile.json` (default `~/.pes-alc/`). |
| `PES_ALC_DISPLAY_KIND` | Set to `virtual` when capturing inside Xvfb/CI so provenance records `displayKind: virtual` instead of `desktop`. |
| `PES_ALC_SOFFICE` | Optional override path to a LibreOffice executable (used if found). |
| `PES_ALC_BROWSER` | Optional absolute path to a Chromium-based browser for created screenshots (Chrome, Chromium or Edge are auto-detected when unset). |

`--save` on a confirmed `setup` writes name/SRN/subject to `~/.pes-alc/profile.json` and records that subject's confirmed choices in a `subjects` map: a normalized subject key holds the latest confirmed name/SRN, `humanizerMode`, `screenshotPolicy`, and `createdLook` (`seed`, `style`, `chrome`) once the first created screenshot is taken. Subject keys normalize case/punctuation (`DBMS Lab` = `dbms-lab` = `dbms  lab`); the latest confirmed setup for a subject wins. Profile settings may also live in that file: `reportPage` (`A4` or `Letter`), `maxChunkWords`, `strictNumbers`, `injectionGuard`, `injectionStrict`, `reportPdf`, `terminalCols`, `terminalRows`. The CLI filters `subjects` out of its configuration injection; only the profile helpers read it.

## Commands

### doctor

`pes-alc doctor`

Prints Node version, platform, lab/state status, report output (DOCX always; PDF copy when LibreOffice is available), PDF readers, screenshot policy, created-renderer readiness, real-capture readiness, last gate result. Installs nothing, makes no network request.

### setup

`pes-alc setup [--name <name>] [--srn <id>] [--subject <subject>] [--humanizer-mode manual|local] [--screenshot-policy real-only|created-allowed] [--confirmed] [--save]`

Shows identity, prose method, screenshot policy, capture readiness and setup confirmation state. Without `--confirmed`, the setup stays unconfirmed. `--confirmed` requires name, SRN, subject, humanizer mode **and** a screenshot policy: `created-allowed` only when the user said YES to "Are faked/created terminal screenshots allowed?", `real-only` when they said NO. Never invent values or choose the screenshot answer. `--save` stores identity plus the subject's confirmed choices; a later setup for that subject displays them under **Remembered** as suggestions only. They never fill or confirm a fresh lab's humanizer mode or screenshot policy automatically — ask the user and pass explicit values. `doctor` lists remembered subjects. No section field exists.

Example:
```bash
node "$DIR/scripts/pes-alc.mjs" setup --name "Ada Lovelace" --srn "1UG22CS001" --subject "DBMS Lab" --humanizer-mode local --screenshot-policy real-only --confirmed --save
```

### brief

`pes-alc brief --file <path>... [--text <text> | --text-file <file>] [--document-text <text> | --document-text-file <file>]`

Extracts instruction files into `.pes-alc/brief.txt` and the guarded `.pes-alc/brief-safe.txt`, and writes `.pes-alc/security.json` + `security.md`. PDFs need `pdftotext` or Python `pypdf`; DOCX/TXT/MD/IPYNB/CSV/JSON are native. Use `--document-text` only for text you extracted another way; it is screened as untrusted document text. The user's own typed instructions go through `--text` (trusted channel).

### plan

`pes-alc plan --file <ledger.json>` or `pes-alc plan --json @ledger.json` (a top-level object with `deliverables` is accepted as the ledger itself).

Validates and stores `.pes-alc/requirements.json` and writes `.pes-alc/ledger-review.md`. Every deliverable needs a `quote` found in `brief-safe.txt`. A `code` deliverable may list comma-separated files; every other kind takes one path. `--json '{"ledger": {...}}'` also works.

### status

`pes-alc status` — per-requirement progress, prose coverage, captures, last gate.

### run

`pes-alc run --command "<exact command>" [--label <name>] [--cwd <dir>] [--timeout-ms <ms>]`

Runs through this OS's shell (`/bin/sh -c` on macOS/Linux, `cmd.exe` on Windows) and records stdout+stderr exactly in `.pes-alc/evidence/<label>-<stamp>.txt`. Exit code is reported in the output; a non-zero program exit does not make the CLI itself fail, so the agent can see the real output and fix the program. Use the platform's shell syntax for the command.

### safety

`pes-alc safety scan [--paths a,b]` | `pes-alc safety status` | `pes-alc safety ack --ids <id,...> --reason "<why>" [--confirmed-by user]`

Prompt-injection guard. `scan` screens the lab inputs (default: whole lab, excluding generated deliverables and `.pes-alc/`). Hidden content is always a user decision. `ack` with `--confirmed-by user` is required for critical/hidden findings. JSON form: `{"action":"ack","ids":["F1"],"reason":"...","confirmed_by":"user"}`.

### capture

`pes-alc capture doctor` — capability report (same readiness section as doctor).

`pes-alc capture terminal --command "<exact command>" --name <ledger path> [--cols 120 --rows 30] [--wait-ms 20000] [--cwd <dir>] [--timeout-ms <ms>]`

Real terminal-window capture. Supports macOS Terminal.app + `screencapture`, Linux X11 (xterm/other terminal + xdotool + ImageMagick `import`, `maim`, xwd+convert, scrot), KDE Wayland (Konsole + Spectacle active window), and Windows (PowerShell console / Windows Terminal + Win32 `PrintWindow`, validated, with a recorded foreground `CopyFromScreen` fallback). If native capture is unavailable it runs the command for evidence only and returns `text-only` guidance — no image is created. `--cols`/`--rows` are clamped to 40–300 / 10–120. Under `real-only`, `capture created` is refused: use the real-capture ladder (this command, `capture native`, a real harness screenshot + commit, or manual intake).

`pes-alc capture created --text-file <transcript.txt> --name <ledger path> [--cols 120 --rows 30] [--title "..."] [--seed "<id>"] [--style auto|macos|gnome]` — opt-in created (faked) terminal crop screenshot. Allowed **only** when the setup answer is `created-allowed`; with `real-only` or no answer it refuses. Writes the transcript (with its SHA-256) under `.pes-alc/created/`.

Exactly four base report styles are available: `mac-dark` (macOS Terminal Pro, solid black), `mac-light` (macOS Terminal Basic, solid white), `linux-dark` (Linux base dark, solid aubergine) and `linux-light` (Linux base light, solid white). The first created capture in a lab fixes one of them in `.pes-alc/created-appearance.json`, including its base palette, titlebar, monospace font, geometry/shadow, DPR (1x–2x), visible cursor and bundled CC0/public-domain wallpaper; no Windows style, fancy colour themes, dock, taskbar or menu bar are used. Every later capture in that lab reuses the same look and varies only independent per-edge crops (50–95% of each wallpaper margin, leaving narrow wallpaper slivers and the whole window intact) and off-centre placement.

Default window titles are identity-aware: the confirmed first name lowercased and subject slug produce e.g. `samarth — -zsh — 120×30` on a macOS style or `samarth: ~/operating-systems-lab` on a Linux style; `--title` overrides it. Old saved looks with the former hard-coded titles migrate on next capture without changing seed/style. Transcript prompt text stays user-supplied and is never rewritten. Each capture writes a standalone HTML page, renders it via headless Chrome/Chromium/Edge, commits it with `source: created`, and records `created: true`, `consent: created-allowed`, `seed`, `appearance` (with measured `appearance.resolved` layout), `transcriptFile`, `transcriptSha256`, `htmlFile`, `title` and `grid`.

On first use, `--seed` (1–64 characters: letters, digits, dot, underscore, colon or hyphen) sets the report look seed; if omitted a fresh 128-bit seed is generated and saved. `--style` accepts `auto`, `macos`, `gnome`/`linux` or an exact style id (`mac-dark`, `mac-light`, `linux-dark`, `linux-light`) on first use. Later captures omit both flags or repeat the same values; conflicting values are refused. To start a new look for the report, remove `.pes-alc/created-appearance.json`. The same HTML/CSS/JS pipeline runs on every OS; installed font fallbacks can differ. If no browser is found, it prints the HTML page path for a harness browser screenshot, then commit that with `--source created`.

`pes-alc capture native --mode screen|window [--app <name>] --name <ledger path>` — real screen or window capture on the current OS.

`pes-alc capture commit --path <image> --name <ledger path> --source browser|computer|native|user|created [--note "..."]` — attach a real image captured by your harness computer-use/browser tool or a native file. Prefer staging the raw harness image under `.pes-alc/raw/` (for example `.pes-alc/raw/harness-01.png`) so the lab root stays free of unrequested files. `--source created` is only accepted while the setup policy is `created-allowed`; it is for the renderer's HTML page screenshotted by a harness browser tool or another explicitly allowed created terminal image. A `--source created` commit needs `--transcript-file <the .pes-alc/created/*.txt file capture created printed>` and the matching HTML page (pass `--html-file`, or keep the `.html` beside the transcript); both must live under `.pes-alc/created/`. Their hashes are recorded and re-checked by G7. `--title`, `--cols` and `--rows` are recorded when supplied. Without these files the gate cannot verify the created image. Never label a generated image with a real-capture source, and never pass an edited real capture.

`pes-alc capture intake [--from <dir>]` — sort user-supplied images onto the ledger names by capture time and commit them as `user`.

`pes-alc capture list` — manifest summary.

### report

`pes-alc report init [--force]` — write `.pes-alc/report.json` skeleton (title, identity, quoted section headings only).

`pes-alc report build [--output <docx>]` — build the DOCX from `.pes-alc/report.json` (or `--json '{"spec": {...}}'`). The DOCX is always the report. If LibreOffice is available, a PDF copy with the same base name is also converted; otherwise the DOCX is final. Records the final format and hashes in `.pes-alc/report-build.json`; G15 verifies them. A DOCX-only rebuild removes any stale sibling PDF.

`pes-alc report inspect [--path <docx>]` — list headings/tables/images of a DOCX.

`pes-alc report pdf` — explicitly re-convert the current DOCX to PDF and refresh `.pes-alc/report-build.json`; requires LibreOffice. If it is absent, open the DOCX in Word/Google Docs and export to PDF, or install LibreOffice.

### prose

`pes-alc prose prepare [--chunk-words N]` — split report paragraphs/list items into chunks and record the method chosen at setup.

`pes-alc prose handoff --mode open [--limit N | --all] --confirmed-by user` — print a copy-ready chunk block (or batch) for cleverhumanizer.ai. Relay it verbatim to the user.

`pes-alc prose handoff --mode receive --text-file .pes-alc/handoff/reply.txt` (or `--text "..."`, or `--json @.pes-alc/items.json`) — parse the user's pasted result, validate facts/numbers, store it (an accepted result then gets one inject-typo type-noise pass), and print the next chunk.

`pes-alc prose handoff --mode status` | `--mode cancel [--next local|pause]`.

`pes-alc prose local [--confirmed-by user] [--limit N]` — print pending chunks with the locked voice for rewriting. Requires user confirmation to switch from manual to local.

`pes-alc prose lint --text-file .pes-alc/draft-j1.txt [--id j1]` — deterministic voice lint; with `--id`, also checks facts/numbers against that chunk source.

`pes-alc prose submit --mode local --json @.pes-alc/items.json` — submit `[{"id":"j1","text":"..."}]`. Single chunk: `--mode local --id j1 --text-file .pes-alc/draft-j1.txt`. Only drafts that pass the fact and voice checks are accepted; each accepted rewrite then gets one automatic TypoGen type-noise pass with a fresh random strength in `0.0005–0.0015` (letters only; numbers/punctuation stay exact) and the strength/seed are persisted.

`pes-alc prose apply` — write accepted results into `.pes-alc/report.json`; prints how many accepted chunks carry inject-typo type noise.

`pes-alc prose status` — coverage, chosen method, open handoff round.

`pes-alc prose revert --ids j1,j2` — restore drafted text for chunks.

### manual

`pes-alc manual` — write `manual_steps.md` only if the ledger lists user-side steps or a screenshot truly could not be captured.

### check

`pes-alc check` — full gate G0–G15. Writes `.pes-alc/gate-report.json` and `.pes-alc/audit.md`. Prints `GATE PASS` or `GATE FAIL` plus each check. Exit code 0 only on pass. `--out-json` prints the full report object.

### help

`pes-alc help` or `pes-alc --help`; `pes-alc --version`.

## Useful JSON payloads

Ledger example:
```json
{
  "lab": "DBMS Lab 4",
  "report": {
    "required": true,
    "deliverable": "Lab4_Report.docx",
    "title": "Lab 4: Joins and aggregates",
    "sections": [
      { "title": "Aim", "quote": "Aim: to practise joins and aggregate functions in SQL." },
      { "title": "Result", "quote": "Run your queries and paste the output in the report." }
    ]
  },
  "deliverables": [
    { "id": "R1", "kind": "code", "quote": "Write the queries in lab4.py.", "artifact": "lab4.py" },
    { "id": "R2", "kind": "run", "quote": "Run your queries and paste the output in the report." },
    { "id": "R3", "kind": "screenshot", "quote": "Include a screenshot of the output of query 3.", "artifact": "screenshots/01_output.png" }
  ],
  "limits": [{ "kind": "words", "max": 1200, "quote": "The report must not exceed 1200 words." }]
}
```

Report spec: blocks are `title`, `identity`, `heading` (level 1–3), `paragraph`, `list`, `table`, `image`, `code`, `pagebreak`. `identity` prints the confirmed name, SRN and subject only. Use `pagebreak` only when the brief asks.

Payload wrapper accepted by `--json`:
```json
{ "action": "handoff", "mode": "receive", "text": "..." }
```

## State and files

```
<lab>/
  <code files>                   filled in place
  screenshots/                   only when the brief asks for screenshots
  <Report>.docx                  writing source, only when a report is asked
  <Report>.pdf                   final deliverable converted from the DOCX
  manual_steps.md                only when the user has real steps
  .pes-alc/
    identity.json                confirmed name, SRN, subject, prose method, screenshotPolicy
    brief.txt / brief-safe.txt   raw and guarded instruction text
    brief-meta.json              files, hashes, extraction info
    security.json / security.md  injection screening and findings
    requirements.json            the ledger
    ledger-review.md             quote-back review
    report.json                  report source of truth
    report-build.json            DOCX/PDF hashes and conversion metadata
    prose.json / handoff.json    prose pipeline state and paste rounds
    handoff/                     copy-ready round packs and reply templates
    shots.json                   capture provenance and SHA-256
    evidence/                    exact recorded run outputs
    captures/                    real capture files, created PNGs and helper artefacts
    created/                     created-screenshot transcripts and HTML pages
    gate-report.json / audit.md  last gate result
```

Never hand-edit `.pes-alc/requirements.json`, `.pes-alc/prose.json`, `.pes-alc/shots.json`, `.pes-alc/report-build.json` or the generated DOCX/PDF.
