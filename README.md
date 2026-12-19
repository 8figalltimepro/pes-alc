# PES-ALC (PES Assignment & Lab Completer)

PES-ALC helps AI agents complete PES university labs and assignments by following the provided brief, step by step, without doing unnecessary extra work.

Just give it your assignment brief, and it takes care of the workflow: understanding the requirements, keeping track of exactly what needs to be done, executing the tasks, capturing screenshots of actual runs, and preparing a clean DOCX report.

It works with any agent harness that reads Agent Skills and exposes a shell tool — Claude Code, Codex, Cursor, GitHub Copilot / VS Code, Gemini CLI, OpenCode, Cline, Roo Code, DeepSeek Harness and others — on macOS, Linux and Windows.

## One-command install

```bash
npx skills add 8figalltimepro/pes-alc --skill pes-alc
```
## How to Use

Invoke the skill explicitly with `/pes-alc` or “Use PES-ALC to complete the lab work.” The agent then runs `doctor` and `setup`, asks once for your name, SRN, subject, prose method and whether faked/created terminal screenshots are allowed, and works through the brief, requirements ledger, real runs, report and gate.

- **Screenshots:**  
  - **no** means real OS/terminal captures only; 
  - **yes** means terminal screenshots use `pes-alc capture created` (a realistic terminal window rendered from the recorded transcript by a headless Chromium engine).
![alt text](images/terminal-screenshot.png)
- **Reports:** `pes-alc report build` writes the DOCX named by the ledger. It also writes a PDF copy when LibreOffice is available; otherwise the DOCX is the final report. The DOCX uses Word default styles, A4, black text only, and no captions, labels or colours.
- **Humanise Content:** every report chunk follows the method chosen at setup:
  -  a manual [cleverhumanizer.ai](https://cleverhumanizer.ai/) paste handoff (recommended to evade AI detection)
  -  an automated local rewrite effort to humanise the writeups using the main agent
  - Some typos are injected(impleted from [TypoGen](https://github.com/jeqcho/inject-typo)). strength is conservatively set

CLI details and the full workflow are inside the skill: [cli.md](skills/pes-alc/references/cli.md), [workflow.md](skills/pes-alc/references/workflow.md), [screenshots.md](skills/pes-alc/references/screenshots.md), and [report-docx.md](skills/pes-alc/references/report-docx.md). Or run:

```bash
node skills/pes-alc/scripts/pes-alc.mjs --help
node skills/pes-alc/scripts/pes-alc.mjs doctor
```

## Install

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

## Requirements

- **Node.js 20 or newer.** No npm dependencies, no build step.
- **LibreOffice (optional).** PES-ALC always builds the report as a plain DOCX. When LibreOffice is available it also converts a PDF copy with the same base name. Without LibreOffice the DOCX is the final report and the gate still passes; if a course requires PDF, export the DOCX from Word or Google Docs, or install LibreOffice and run `pes-alc report pdf`.
- **A Chromium-based browser (optional).** Needed only when the user explicitly allows faked/created terminal screenshots; Chrome, Chromium and Microsoft Edge are detected automatically.
- **PDF text readers (optional).** PDF briefs use `pdftotext` or Python `pypdf`. DOCX, TXT, Markdown, notebooks and CSV work natively.

Run `node skills/pes-alc/scripts/pes-alc.mjs doctor` to see what this machine provides. It installs nothing and makes no network request.

## License

MIT. See [LICENSE](LICENSE).
