/**
 * The four base terminal looks for the opt-in created screenshot renderer.
 *
 * Solid backgrounds only, no fancy community palettes: macOS Basic (light),
 * macOS Pro (dark), Linux base dark (Ubuntu aubergine selection) and Linux
 * base light (Tango selection). Accessibility clamping is applied at render-plan
 * time by created-appearance.js.
 */
export const CREATED_THEMES = [
  {
    "id": "terminal-basic",
    "label": "Terminal Basic",
    "origin": "macOS Terminal.app Basic",
    "appearance": "light",
    "bg": "#ffffff",
    "fg": "#000000",
    "cursor": "#7f7f7f",
    "weight": 1,
    "ansi": [
      "#000000",
      "#990000",
      "#00a600",
      "#999900",
      "#0000b2",
      "#b200b2",
      "#00a6b2",
      "#bfbfbf",
      "#666666",
      "#e50000",
      "#00d900",
      "#bfbf00",
      "#0000ff",
      "#e500e5",
      "#00d8d8",
      "#e5e5e5"
    ]
  },
  {
    "id": "terminal-pro",
    "label": "Terminal Pro",
    "origin": "macOS Terminal.app Pro",
    "appearance": "dark",
    "bg": "#000000",
    "fg": "#f2f2f2",
    "cursor": "#4d4d4d",
    "weight": 1,
    "ansi": [
      "#000000",
      "#990000",
      "#00a600",
      "#999900",
      "#2009db",
      "#b200b2",
      "#00a6b2",
      "#bfbfbf",
      "#666666",
      "#e50000",
      "#00d900",
      "#e5e500",
      "#0000ff",
      "#e500e5",
      "#00e5e5",
      "#e5e5e5"
    ]
  },
  {
    "id": "linux-base-dark",
    "label": "Linux Base Dark",
    "origin": "Ubuntu/GNOME Terminal base",
    "appearance": "dark",
    "bg": "#300a24",
    "fg": "#eeeeec",
    "cursor": "#bbbbbb",
    "weight": 1,
    "ansi": [
      "#2E3436",
      "#CC0000",
      "#4E9A06",
      "#C4A000",
      "#3465A4",
      "#75507B",
      "#06989A",
      "#D3D7CF",
      "#555753",
      "#EF2929",
      "#8AE234",
      "#FCE94F",
      "#729FCF",
      "#AD7FA8",
      "#34E2E2",
      "#EEEEEC"
    ]
  },
  {
    "id": "linux-base-light",
    "label": "Linux Base Light",
    "origin": "Linux Tango base",
    "appearance": "light",
    "bg": "#ffffff",
    "fg": "#1a1a1a",
    "cursor": "#555753",
    "weight": 1,
    "ansi": [
      "#2e3436",
      "#cc0000",
      "#4e9a06",
      "#c4a000",
      "#3465a4",
      "#75507b",
      "#06989a",
      "#d3d7cf",
      "#555753",
      "#ef2929",
      "#8ae234",
      "#fce94f",
      "#729fcf",
      "#ad7fa8",
      "#34e2e2",
      "#eeeeec"
    ]
  }
]
