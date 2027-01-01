# Screenshots

Only take screenshots the ledger lists. If the brief asks for one screenshot, produce one.

## The user decides: real-only or created-allowed

At setup, ask the user explicitly: **"Are faked/created terminal screenshots allowed?"** Record their answer as `screenshotPolicy` in `.pes-alc/identity.json` (the CLI flag is `--screenshot-policy`). Never choose or default the answer.

| Answer | Policy | What may be delivered |
|---|---|---|
| **No** | `real-only` | A real capture only: pixels of an actual terminal window, application window or screen, or a real harness browser/computer-use screenshot. Never render, draw or generate an image. Follow the real-capture ladder below. |
| **Yes** | `created-allowed` | For a terminal screenshot, use the created route below: a realistic close terminal crop rendered from the transcript by a real browser engine. Exactly four shared report styles exist — `mac-dark` (macOS Terminal Pro base, solid black), `mac-light` (macOS Terminal Basic base, solid white), `linux-dark` (Linux base dark, solid aubergine) and `linux-light` (Linux base light, solid white). The first created capture fixes one of those looks (style/titlebar, base palette, font, cursor, DPR and bundled wallpaper) in `.pes-alc/created-appearance.json` for every later screenshot in that report; only the independent per-edge crops and window centering vary per capture. Windows styling and fancy colour themes are not used. No dock, taskbar or menu bar is drawn. A real capture is also valid. Provenance says `source: created`, never a real-capture source. |

G7 enforces the answer: a committed image with `source: "created"` fails while the setup answer is not `created-allowed`, and the setup itself cannot be confirmed without an answer. If the user changes their mind, run `pes-alc setup --screenshot-policy ... --confirmed` again; a revocation makes any existing created image fail G7 until it is replaced with a real capture.

## Created screenshots (created-allowed only)

```bash
pes-alc capture created --text-file .pes-alc/created/01.txt --name screenshots/01_output.png \
  [--cols 120 --rows 30] [--title "..."] [--seed "<id>"] [--style auto|macos|gnome]
```

**Write the transcript first.** The text file is exactly what the terminal will show: the prompt line, the command, and the output that `pes-alc run` recorded in `.pes-alc/evidence/`. For example:

```text
samarth:~/operating-systems-lab$ python3 lab4.py
Connected to lab4.db
1|24
2|21
2.5 ms average
samarth:~/operating-systems-lab$
```

Do not invent a number or a result to put in the transcript: re-present only output that was actually recorded. ANSI SGR colour codes (16 colours, 256-colour and truecolour), bold, dim, italic, underline, inverse and strike are rendered; other control sequences are dropped. Tabs expand to 8 columns. The width and height default to `--cols 120` and `--rows 30` (ranges 40–300 and 10–120); long lines wrap. `--title` sets the terminal title bar text. Otherwise the default title is identity-aware from the confirmed setup: the first name lowercased acts as the terminal user and the subject becomes a path slug, e.g. `samarth — -zsh — 120×30` on a macOS style or `samarth: ~/operating-systems-lab` on a Linux style. No host name is invented: the title uses only the confirmed user and subject path. It never falls back to a hard-coded `ada` or `dbms-lab`. The transcript prompt text is user-supplied and is never rewritten, so record prompts that match your confirmed setup identity. One visible cursor style (block, bar or underline) is fixed for the report. No dock, taskbar or menu bar is drawn.

**What "most realistic" means here.** The first created capture in a lab picks exactly one of four base report styles: `mac-dark` (macOS Terminal Pro: solid black background, base ANSI colours, traffic-light titlebar), `mac-light` (macOS Terminal Basic: solid white background, base ANSI colours, traffic-light titlebar), `linux-dark` (Linux base dark: solid Ubuntu aubergine background, base ANSI colours, GNOME/Linux headerbar) or `linux-light` (Linux base light: solid white background, base Tango ANSI colours, GNOME/Linux headerbar). Each look also fixes one of two monospace fonts for its family (Menlo or SF Mono for Mac, DejaVu Sans Mono or Ubuntu Mono for Linux), window geometry/shadow, DPR (1x–2x), a visible cursor and one bundled CC0/public-domain wallpaper (nature, animals, car, bike or anime-style scene). It is stored in `.pes-alc/created-appearance.json` and reused by every later created screenshot in the report. No Windows style and no fancy colour themes are used. Each capture varies only the independent crop fraction of each edge (50–95% of that edge's wallpaper margin, always leaving at least a 4px wallpaper sliver and keeping the whole terminal window/titlebar/transcript intact) and the window's off-centre placement in the frame. The result is a tight terminal crop with narrow, uneven wallpaper edges; no dock, taskbar, menu bar, desktop icons, other windows, pointer or scrollbar are drawn. Every texture is local; no screen capture, OS terminal or network request is involved. The resulting PNG is a created (faked) image, not a screen capture.

The first capture in a lab takes an optional `--seed` (1–64 characters from letters, digits, dot, underscore, colon or hyphen) for the report look; if omitted, a fresh 128-bit seed is generated and saved. That seed fixes the shared look, not a real capture. Later captures in the same lab must omit `--seed`/`--style` or repeat the same seed and style; a conflicting value is refused so one report never mixes looks. `--style` accepts `auto` (uniform choice among the four styles), `macos` (one of the two Mac styles), `gnome`/`linux` (one of the two Linux styles), or an exact style id — `mac-dark`, `mac-light`, `linux-dark` or `linux-light`. The same seed (and style) in a fresh lab reproduces the report look and the same per-file crop/centering for the same transcript and screenshot name on the same machine/browser (fonts may fall back differently on another OS). Old saved looks from before identity-aware titles are migrated automatically on their next capture — their seed, style and font stay, while legacy `ada`/`dbms-lab` title text is replaced with your confirmed identity. To start a new look for the report, remove `.pes-alc/created-appearance.json`. The renderer finds Google Chrome, Chromium or Microsoft Edge from the PATH or its usual install path (override with `PES_ALC_BROWSER=<path>`). If no browser is found, the command returns the HTML page path instead of a PNG: screenshot that page with your harness browser tool, save the PNG under `.pes-alc/raw/`, then commit it:

```bash
pes-alc capture commit --path .pes-alc/raw/created-01.png --name screenshots/01_output.png --source created \
  --transcript-file .pes-alc/created/created-<id>.txt --html-file .pes-alc/created/created-<id>.html
```

Created provenance (in `.pes-alc/shots.json`) is:

- `source: "created"`, `created: true`, `consent: "created-allowed"`, `seed` (the shared report-look seed), `appearance`
- `appearance` records this capture's snapshot of the shared look (one of the four style ids, window family, base theme, font, wallpaper id/category/position, cursor, focused state, geometry/shadow/dpr) plus its independent per-edge crop fractions and window centering; `appearance.resolved` stores the measured viewport, window box and applied edge crops (or `null` for an HTML-only fallback committed later)
- `method` (browser and `html-terminal-window-v3`), `ownership: "created-image"`, `title`, `grid`
- `transcriptFile` (copied under `.pes-alc/created/`), `transcriptSha256`, `htmlFile`, `htmlSha256`
- SHA-256 of the PNG, width, height, bytes and time.

G7 re-hashes the PNG, the transcript and the HTML page. A recorded seed identifies the shared report look only; it never makes the image a real screen capture. A `capture commit --source created` fallback only accepts the transcript and `.html` files that `capture created` wrote under `.pes-alc/created/` (the HTML may be passed with `--html-file` or kept beside the transcript as the same basename with `.html`). Do not edit either file after creation; if the transcript changes, re-create the screenshot. A created image is accepted only while the setup policy is `created-allowed`, and only if it was produced by this renderer path (or committed with `--source created` while the policy allows it).

A created screenshot is not evidence of a live terminal session. Never call it a real capture, never use it for a browser page screenshot, and never use it to make an unrecorded number look measured. G5 still requires every number to come from recorded output.

## The real-capture ladder (real-only; also valid when created-allowed)

### 1. Native real capture: `pes-alc capture terminal`

Run `pes-alc capture doctor` once. If `terminal capture` is READY, use it. It launches a dedicated terminal window, runs the exact command, waits for the command to finish, captures that real window, closes only the window it opened, and records provenance.

```bash
pes-alc capture terminal --command "python3 lab4.py" --name screenshots/01_output.png --cols 120 --rows 30
```

- `--cols` / `--rows`: requested terminal grid for the real window (default **120x30**, clamped 40–300 / 10–120). The macOS path resizes Terminal.app before running, so the command sees the size; other adapters use the grid where their terminal supports it and record the requested grid.
- The command's text output is saved as evidence in `.pes-alc/evidence/`. A real capture is also committed under the ledger name only when `--name` is passed.
- If native terminal capture is not ready in this session, the command returns **text-only** output and guidance; it does **not** create an image. Move to rung 2 or 3 (in real-only mode).
- If it returns an error, read it: a missing OS permission, missing helper, or a headless session is named explicitly. Do not retry blindly; go to rung 2.

| OS / session | Method (strict OS-window capture) | Prerequisites | Honest limits |
|---|---|---|---|
| macOS GUI | Terminal.app via AppleScript + `screencapture -l<CGWindowID>`; CGWindowID resolved with `CGWindowListCopyWindowInfo` via a small Swift helper when available, else AppleScript window id / System Events bounds fallback | Built-in `screencapture`, `osascript`; Screen Recording + Automation permission for the host app once | First attempt may show macOS permission prompts. Without `swift`, the helper falls back to AppleScript window ids/bounds. Locked screen or SSH without a GUI session cannot capture. **Verified live on macOS 26.5.2 in this project.** |
| Windows 10/11 desktop | A real console window (Windows Terminal `wt.exe -w new new-tab --title <marker> --suppressApplicationTitle ...` when present, else a new Windows PowerShell console) + Win32 `PrintWindow(hwnd, hdc, 2)` validated for non-uniform pixels. If PrintWindow is blank, a foreground `CopyFromScreen` of the same window rectangle is used and recorded as `method: screen-region` | Built-in Windows PowerShell 5.1+ and an unlocked interactive desktop session | Implemented in `lib/win-capture.ps1`; **not live-tested on Windows in this build**. `PrintWindow` can be blank on GPU/DirectComposition surfaces (hence validation and the labelled foreground fallback). Minimized windows and Session 0 services fail explicitly. Keep the window uncovered if `method` is `screen-region`. DPI awareness (per-monitor v2) is set before capture. |
| Linux X11 | Dedicated terminal emulator (xterm, gnome-terminal, konsole, xfce4-terminal, kitty, alacritty) + `xdotool` window lookup + real X capture via ImageMagick `import` (`-frame` then client), `maim`, `xwd`+ImageMagick convert, `scrot -u`, or `gnome-screenshot -w` | `DISPLAY`, `xdotool`, a terminal emulator, one capture backend (ImageMagick `import` is the usual choice) | X11 only. Without a window manager, captures have no title-bar decoration, but they are real terminal pixels. Inside Xvfb/CI, set `PES_ALC_DISPLAY_KIND=virtual` so provenance is labelled. |
| Linux KDE Plasma Wayland | Konsole + `spectacle --background --nonotify --activewindow --output <file>` | `konsole`, `spectacle`; the launched terminal must be the active window | Active-window only; focus can be stolen by other windows. May fail if KWin denies capture. |
| Linux GNOME/other Wayland | Not supported natively | — | Wayland has no unattended per-window capture primitive. `xdotool` cannot see native Wayland windows, and `gnome-screenshot`/portal capture is unreliable or interactive. Use a harness computer-use/browser tool (rung 2) or the user (rung 3). |

Window/screen captures: `pes-alc capture native --mode screen|window [--app <name>] --name <ledger path>` uses the same OS adapters. `capture window` targets the frontmost window (or `--app` where supported).

### 2. Harness computer-use or browser screenshot, then commit

If this agent harness exposes a browser tool or computer-use tool, use it for a real screenshot of the real window or web page. This is rung 2 and often the most faithful route on Wayland or when OS capture is blocked.

1. `pes-alc capture doctor` shows whether PES-ALC's own native capture is ready. It cannot list your harness's tools: look at the tools your harness gave you (do not search the filesystem for them).
2. Take the screenshot with that harness tool and save the image file under `.pes-alc/raw/` (create the folder if needed; state under `.pes-alc/` is never a deliverable).
3. Commit it with its final ledger name and real source:

```bash
pes-alc capture commit --path .pes-alc/raw/harness-01.png --name screenshots/01_output.png --source computer --note "real window via harness computer-use tool"
```

`--source` is `browser`, `computer`, `native`, `user`, or `created`, whichever really produced the image. Do not use this to attach a rendered/text-to-image lookalike under a real-capture source.

### 3. Manual handoff (last resort)

Only when rungs 1 and 2 cannot produce the image:

1. `pes-alc manual` writes `manual_steps.md` with the exact names and content for each shot.
2. Ask the user once, pointing at the file.
3. When they reply, `pes-alc capture intake` sorts their files by capture time and renames them onto the ledger names, recording `source: user`.
4. If the count does not match, ask which file is which. Never guess a mapping.

## What is NOT a real terminal screenshot

These tools render text/ANSI into a new image or UI. They are not photographs or screen captures of an actual terminal window, so they are rejected as real captures: `charmbracelet/freeze`, `homeport/termshot`, `charmbracelet/vhs`, `asciinema` + `agg`, `octref/polacode`, `carbon-app/carbon`, `raycast/ray-so`, any HTML/CSS terminal page, any AI-generated image, and reading console screen cells (`ReadConsoleOutput`) then drawing them.

Under **real-only** do not use them at all. Under **created-allowed** they are still not the approved created route: use `pes-alc capture created`, which records the transcript hash and consent so the gate can verify it. If you use your harness browser tool to screenshot the renderer's own HTML page, commit it with `--source created`.

Kitty's `kitten @ screenshot` and iTerm2 3.7's `async_screenshot()` are genuine emulator-rendered exports without OS window chrome, but they only work in those macOS/Linux emulators (not Windows), so PES-ALC does not use them as a substitute for strict capture.

## Provenance and rules

- In real-only mode, never generate, draw, or render an image. If there is no real capture, there is no screenshot until the user supplies one.
- In created-allowed mode, use the created route above for terminal screenshots; it is not a real capture and must be recorded as `source: created` with `created: true` and `consent: created-allowed`.
- Never edit a captured PNG: no cropping that changes pixels, no adding text, no covering the prompt. Do not crop out the command when the brief wants it visible.
- Re-capture if the output changes; the gate notices a changed hash.
- `shots.json` records `path`, `source`, `method`, `ownership`, provenance fields for created images (`created`, `consent`, `transcriptFile`, `transcriptSha256`, `htmlFile`, `title`, `grid`), `displayKind` for real captures (`desktop`, or `virtual` when `PES_ALC_DISPLAY_KIND=virtual`), `window`, `grid`, dimensions, bytes, time and SHA-256. The gate fails G7 on a missing provenance record, a hash mismatch, a created image without consent, or a changed transcript.
- Full-screen captures include whatever else is on screen. Prefer the dedicated terminal-window capture; before screenshotting, avoid exposing passwords, tokens, or unrelated private windows.
- Screenshots of a terminal are evidence, not a substitute for a recorded run: use `pes-alc run` for the numbers you quote.

## Reading a terminal's screen text

PES-ALC's capture adapters save the command's output text as evidence for the report. Reading text is never turned into an image by the real-capture path. In created-allowed mode the transcript is drawn into the created terminal page; that is a created image and is labelled as such in provenance. To photograph a terminal that the harness's own terminal tool opened, use the harness's computer-use/browser screenshot tool on that real window and commit the file (rung 2).
