<p align="center">
  <img src="images/pes-alc-icon.png" alt="PES-ALC icon" width="128">
</p>

# PES-ALC (PES Assignment & Lab Completer)

PES-ALC helps AI agents complete PES university labs and assignments by following the provided brief, step by step, without doing unnecessary extra work.

Just give it your assignment brief, and it takes care of the workflow: understanding the requirements, checking for prompt-injection, keeping track of exactly what needs to be done, executing the tasks, capturing screenshots of actual runs, and preparing a clean DOCX report.

It works with any agent harness that reads Agent Skills and exposes a shell tool — Claude Code, Codex, Cursor, GitHub Copilot / VS Code, Gemini CLI, OpenCode, Cline, Roo Code, DeepSeek Harness and others — on macOS, Linux and Windows.

> [!CAUTION]
> Frontier models with strong gaurdrails will stop due to security conerns(faked screenshots, AI humaniser). Use workhorse models or downgraded models and it will work well.

## Quick start

```bash
npx skills add 8figalltimepro/pes-alc --skill pes-alc
```

Invoke the skill explicitly with `/pes-alc` or “Use PES-ALC to complete the lab work.”  
  
The agent then runs `doctor` and `setup`, asks once for your name, SRN, subject, prose method and whether faked/created terminal screenshots are allowed, and works through the brief, requirements ledger, real runs, report and gate.  Setup remembers your identity and that subject's confirmed choices for later labs.

## How to use

> [!IMPORTANT]
> **Keep the same subject's labs in one chat.** That gives the agent the running context from earlier labs in the subject, so the work stays consistent and PES-ALC behaves the way you expect. Avoid mixing unrelated subjects in the same chat.

### Screenshots

| Setup answer | What happens |
| --- | --- |
| **No** (`real-only`) | Real OS/terminal captures only. |
| **Yes** (`created-allowed`) | Terminal screenshots are rendered from the recorded transcript with a headless Chromium engine. Within one report, every faked screenshot shares the same look. Varied sizing + cropping + random wallpapers are used to give it a natural look |

![Created terminal examples in the four styles: mac-dark, mac-light, linux-dark and linux-light](images/terminal-screenshot.png)


> [!CAUTION]
> Created screenshots are faked terminal renders, not real screen captures.

###  Prompt-injection protection
Treats briefs and lab inputs as untrusted data, scans for hidden instructions (invisible text, suspicious formatting, encoded payloads, override phrases), quarantines them from the safe brief, and requires your explicit decision before hidden content can affect the work.

### Reports

The report uses Word default styles, A4, black text, a left-aligned title/identity block and no page numbers, captions, labels or colour blocks. Images and tables get natural, slightly varied widths and offsets so the page does not look templated.

It also writes a PDF copy when LibreOffice is available; otherwise the DOCX is the final report.

### Humanise content

Every report chunk follows the method chosen at setup:

- **Manual** — a [cleverhumanizer.ai](https://cleverhumanizer.ai/) paste handoff (recommended to evade AI detection).
- **Local** — the agent rewrites the chunk in a plain engineering-student voice; automated.

> [!CAUTION]
> After a rewrite passes validation, PES-ALC adds subtle typographic noise using an adaptation of [TypoGen](https://github.com/jeqcho/inject-typo) (strength 0.0005–0.0015 per chunk). Numbers and punctuation stay untouched.

## What the output looks like

<table>
  <tr>
    <td align="center"><a href="images/report-preview/page-1.png"><img src="images/report-preview/page-1.png" width="280" alt="Report page 1: title block, Aim, Procedure, numbered list and first terminal result"></a></td>
    <td align="center"><a href="images/report-preview/page-2.png"><img src="images/report-preview/page-2.png" width="280" alt="Report page 2: department summary table, bullet list and top students section"></a></td>
    <td align="center"><a href="images/report-preview/page-3.png"><img src="images/report-preview/page-3.png" width="280" alt="Report page 3: top students screenshot, results table, code block and conclusion"></a></td>
  </tr>
  <tr>
    <td align="center"><sub>Page 1 · Title block, headings, steps and a screenshot</sub></td>
    <td align="center"><sub>Page 2 · Table, bullet list and more results</sub></td>
    <td align="center"><sub>Page 3 · Final table, code block and conclusion</sub></td>
  </tr>
</table>

## Install

The installable unit is the self-contained folder [`skills/pes-alc/`](skills/pes-alc/).

### Copy installer

From a clone or extracted archive:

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

| Requirement | Notes |
| --- | --- |
| **Node.js 20 or newer** | Required. No npm dependencies and no build step. |
| **LibreOffice** | Optional. Enables the extra PDF copy. Without it, the DOCX is final; export from Word/Google Docs or install LibreOffice and run `pes-alc report pdf` if a course requires PDF. |
| **Chromium-based browser** | Optional. Needed only when you allow faked/created terminal screenshots. Chrome, Chromium, Microsoft Edge and Brave are detected automatically; `PES_ALC_BROWSER` can point to a specific binary. |
| **PDF text readers** | Optional. PDF briefs use `pdftotext` or Python `pypdf`; DOCX, TXT, Markdown, notebooks and CSV work natively. |

> [!NOTE]
> Run `node skills/pes-alc/scripts/pes-alc.mjs doctor` to see what your machine provides. It installs nothing.

## License

MIT. See [LICENSE](LICENSE).
