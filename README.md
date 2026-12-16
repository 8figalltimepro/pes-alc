# PES-ALC (PES Assignment & Lab Completer)

PES-ALC is a portable **Agent Skill** with a zero-dependency Node.js CLI that completes a university lab or assignment strictly from its brief. It builds a quoted requirements ledger, does only what the brief asks, records real runs and screenshots under the user's screenshot policy, handles report prose by the chosen method, builds a plain DOCX report, and verifies everything with a deterministic gate (G0–G15).

It works with any agent harness that reads Agent Skills and exposes a shell tool — Claude Code, Codex, Cursor, GitHub Copilot / VS Code, Gemini CLI, OpenCode, Cline, Roo Code, DeepSeek Harness and others — on macOS, Linux and Windows.

## Requirements

- **Node.js 20 or newer.** No npm dependencies, no build step.
- **LibreOffice (optional).** PES-ALC always builds the report as a plain DOCX. When LibreOffice is available it also converts a PDF copy with the same base name. Without LibreOffice the DOCX is the final report and the gate still passes; if a course requires PDF, export the DOCX from Word or Google Docs, or install LibreOffice and run `pes-alc report pdf`.
- **A Chromium-based browser (optional).** Needed only when the user explicitly allows faked/created terminal screenshots; Chrome, Chromium and Microsoft Edge are detected automatically.
- **PDF text readers (optional).** PDF briefs use `pdftotext` or Python `pypdf`. DOCX, TXT, Markdown, notebooks and CSV work natively.

Run `node skills/pes-alc/scripts/pes-alc.mjs doctor` to see what this machine provides. It installs nothing and makes no network request.

## Install

### One-command install

```bash
npx skills add 8figalltimepro/pes-alc --skill pes-alc -g --copy -a claude-code -a codex -a cursor -a github-copilot -a gemini-cli -a opencode -a roo -a cline -y
```

This downloads PES-ALC from GitHub and copies the complete skill folder (CLI, libraries, references, license) into your agents' skill directories. It installs globally and uses real copies instead of symlinks. It needs `npx` (Node.js 22.20+ for the installer; PES-ALC itself runs on Node.js 20+). Omit `-y` or the `-a ...` flags to pick agents interactively.

### Copy installer

The installable unit is the self-contained folder [`skills/pes-alc/`](skills/pes-alc/). From a clone or extracted archive:

```bash
# macOS / Linux
./scripts/install.sh              # user-level skill folders
./scripts/install.sh --project    # project scope: .agents/skills, .claude/skills, .cline/skills
./scripts/install.sh --help
```

```powershell
# Windows PowerShell
.\scripts\install.ps1
.\scripts\install.ps1 -Project
.\scripts\install.ps1 -Help
```

The installer copies the complete skill folder (CLI, libraries, references, license) into `~/.agents/skills/pes-alc/` and, when present or requested, `~/.claude/skills/pes-alc/` and `~/.cline/skills/pes-alc/`. Use `--target <dir>` / `-Target <dir>` for another skills root, `--dry-run` / `-DryRun` to preview, and `--uninstall` / `-Uninstall` to remove it.

### Manual install

Copy the contents of `skills/pes-alc/` into a folder named `pes-alc` under your harness's skills directory, for example `~/.agents/skills/pes-alc/` or `~/.claude/skills/pes-alc/`. Open a new session so the harness reloads its skill catalog.

## Use

Invoke the skill explicitly, for example: “Use PES-ALC to complete the lab in `lab-input/`.” The agent then runs `doctor` and `setup`, asks once for your name, SRN, subject, prose method and whether faked/created terminal screenshots are allowed, and works through the brief, requirements ledger, real runs, report and gate.

- **Screenshots:** answered **no** means real OS/terminal captures only; answered **yes** means terminal screenshots use `pes-alc capture created` (a realistic terminal window rendered from the recorded transcript by a headless Chromium engine). The user's answer is recorded and enforced by the gate.
- **Reports:** `pes-alc report build` writes the DOCX named by the ledger. It also writes a PDF copy when LibreOffice is available; otherwise the DOCX is the final report. G15 verifies the final output against the current DOCX. The DOCX uses Word default styles, A4, black text only, and no captions, labels or colours.
- **Prose:** every report chunk follows the method chosen at setup — a manual cleverhumanizer.ai paste handoff or a locked local rewrite. PES-ALC never calls the humanizer site itself.

CLI details and the full workflow are inside the skill: [cli.md](skills/pes-alc/references/cli.md), [workflow.md](skills/pes-alc/references/workflow.md), [screenshots.md](skills/pes-alc/references/screenshots.md), and [report-docx.md](skills/pes-alc/references/report-docx.md). Or run:

```bash
node skills/pes-alc/scripts/pes-alc.mjs --help
node skills/pes-alc/scripts/pes-alc.mjs doctor
```

## License

MIT. See [LICENSE](LICENSE).
