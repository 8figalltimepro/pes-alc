#!/usr/bin/env bash
# PES-ALC installer for macOS and Linux.
#
# Copies the complete, self-contained skill folder (skills/pes-alc) into the
# user-level skill directories read by the major AI coding harnesses, or into a
# project or custom directory. No network, no npm install, no telemetry.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SOURCE="$REPO_ROOT/skills/pes-alc"
MODE="user"
DRY_RUN=0
UNINSTALL=0
ALL_HARNESSES=0
CUSTOM_TARGETS=()

usage() {
  cat <<'EOF'
PES-ALC installer (macOS / Linux)

Usage:
  scripts/install.sh [options]

Options:
  --project           install into ./.agents/skills/pes-alc (+ .claude / .cline when present)
  --all               also install to ~/.claude/skills and ~/.cline/skills even if those folders do not exist
  --target <dir>      install into <dir>/pes-alc (repeatable; skips the default targets)
  --uninstall         remove the pes-alc folder from the selected targets
  --dry-run           print what would be done; change nothing
  -h, --help          show this help

Default user-level targets:
  ~/.agents/skills/pes-alc   (Codex, Cursor/Grok Build, GitHub Copilot/VS Code, Gemini CLI,
                               OpenCode, Devin Local, Roo Code, DeepSeek Harness, ...)
  ~/.claude/skills/pes-alc   (Claude Code; added when ~/.claude exists or --all)
  ~/.cline/skills/pes-alc    (Cline; added when ~/.cline exists or --all)

Requires Node.js 20 or newer for the CLI (the installer only copies files).
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --project) MODE="project"; shift ;;
    --all) ALL_HARNESSES=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --target)
      [ $# -ge 2 ] || { echo "error: --target needs a directory" >&2; exit 2; }
      CUSTOM_TARGETS+=("$2"); shift 2 ;;
    --target=*) CUSTOM_TARGETS+=("${1#--target=}"); shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "error: unknown option $1" >&2; echo "Run scripts/install.sh --help" >&2; exit 2 ;;
  esac
done

if [ ! -f "$SOURCE/SKILL.md" ]; then
  echo "error: skills/pes-alc/SKILL.md not found next to this installer ($SOURCE)" >&2
  exit 1
fi

TARGETS=()
if [ ${#CUSTOM_TARGETS[@]} -gt 0 ]; then
  for root in "${CUSTOM_TARGETS[@]}"; do
    case "$root" in
      "~") root="$HOME" ;;
      "~/"*) root="$HOME/${root#~/}" ;;
    esac
    TARGETS+=("${root%/}/pes-alc")
  done
else
  if [ "$MODE" = "project" ]; then
    TARGETS+=("$PWD/.agents/skills/pes-alc")
    if [ "$ALL_HARNESSES" -eq 1 ] || [ -d "$PWD/.claude" ]; then TARGETS+=("$PWD/.claude/skills/pes-alc"); fi
    if [ "$ALL_HARNESSES" -eq 1 ] || [ -d "$PWD/.cline" ]; then TARGETS+=("$PWD/.cline/skills/pes-alc"); fi
  else
    TARGETS+=("$HOME/.agents/skills/pes-alc")
    if [ "$ALL_HARNESSES" -eq 1 ] || [ -d "$HOME/.claude" ] || command -v claude >/dev/null 2>&1; then
      TARGETS+=("$HOME/.claude/skills/pes-alc")
    fi
    if [ "$ALL_HARNESSES" -eq 1 ] || [ -d "$HOME/.cline" ] || command -v cline >/dev/null 2>&1; then
      TARGETS+=("$HOME/.cline/skills/pes-alc")
    fi
  fi
fi

if [ "$UNINSTALL" -eq 1 ]; then
  for dest in "${TARGETS[@]}"; do
    if [ "$DRY_RUN" -eq 1 ]; then
      echo "[dry-run] would remove $dest"
    elif [ -d "$dest" ]; then
      rm -rf -- "$dest"
      echo "Removed $dest"
    else
      echo "Not installed: $dest"
    fi
  done
  exit 0
fi

for dest in "${TARGETS[@]}"; do
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] would copy skills/pes-alc -> $dest"
    continue
  fi
  mkdir -p "$(dirname "$dest")"
  if [ -e "$dest" ]; then rm -rf -- "$dest"; fi
  mkdir -p "$dest"
  cp -R "$SOURCE/." "$dest/"
  echo "Installed PES-ALC -> $dest"
done

if [ "$DRY_RUN" -eq 1 ]; then
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Warning: Node.js was not found. PES-ALC needs Node.js 20 or newer to run." >&2
  echo "Install Node from https://nodejs.org and reopen your terminal." >&2
  exit 0
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  echo "Warning: Node.js $NODE_MAJOR found; PES-ALC needs Node.js 20 or newer." >&2
  exit 0
fi
FIRST="${TARGETS[0]}"
node "$FIRST/scripts/pes-alc.mjs" --version
echo
echo "Next: open a new session in your agent harness and say:"
echo '  "Use PES-ALC to complete the lab in <folder>. Check with me at the start."'
echo "In Claude Code / Copilot / Cursor you can also type /pes-alc; in Codex, \$pes-alc."
