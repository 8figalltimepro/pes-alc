# Report content and the DOCX build

A report is written only when the ledger has a `report` entry. The source of truth is
`.pes-alc/report.json`. The writing is built into a DOCX, which is always the report deliverable. When
LibreOffice is available, a PDF copy is also converted from that DOCX. Never write prose in a PDF and
never edit the DOCX or a generated PDF by hand.

## Start

1. `pes-alc report init`. This writes a skeleton with the title and only the
   section headings the brief names.
2. Edit `.pes-alc/report.json` with the write/edit tool.
3. `pes-alc prose prepare`, then the method chosen at setup (`handoff --mode ...` or `local`), then `pes-alc prose apply`.
4. `pes-alc report build`. This writes the DOCX; when LibreOffice is available it also creates a
   PDF copy with the same base name. Submit the PDF copy if a PDF is expected; otherwise the DOCX is
   the final report.

## Spec shape

```json
{
  "version": 1,
  "documentType": "report",
  "title": "Lab 4: Joins and Aggregates",
  "identity": true,
  "blocks": [
    { "type": "title", "text": "Lab 4: Joins and Aggregates" },
    { "type": "identity" },
    { "type": "heading", "level": 1, "text": "Aim" },
    { "type": "paragraph", "text": "The aim of this lab was …" },
    { "type": "list", "ordered": true, "items": ["Step one.", "Step two."] },
    { "type": "table", "header": ["Sort", "Time (ms)"],
      "rows": [["Bubble", "2.10"], ["Insertion", "0.93"]], "align": ["l", "r"] },
    { "type": "image", "path": "screenshots/01_output.png" },
    { "type": "code", "text": "SELECT 1;", "language": "sql" }
  ]
}
```

Blocks: `title`, `identity`, `heading` (level 1–3), `paragraph`, `list`, `table`, `image`, `code`,
`pagebreak`. Use `pagebreak` only when the brief asks for a new page. `identity` prints the title block
from the confirmed setup.

## Ultra simple formatting

The document must look like a plain Word file a student typed, and nothing more.

- **Every character is black.** Headings too. No blue, no grey, no colour anywhere.
- Word default styles only: Normal (Calibri 11 pt), Title, Heading 1–3, List Paragraph, Table Grid, and
  a monospace code paragraph.
- A4 page, 1 inch margins, no page numbers.
- No captions, labels, or numbers for images and tables. Never write "Figure 1", "Table 2", or a title
  line above or below a picture or table. Put an image in the document as it is.
- No table of contents, cover page, headers or footers, shading, borders, colours, text boxes,
  columns, or WordArt.
- No manual page breaks unless the brief asks for one.
- Tables: header row plus rows; numbers exactly as printed by the program; units in the header.
- Natural layout: there is no single fixed width for images and tables. Without an explicit `width_cm`, each
  image gets a slightly different width and left offset; tables get content-weighted columns and varied
  widths and offsets. Variation is deterministic for a given report so rebuilds stay stable.

## Sections

The headings must equal `report.sections` from the ledger, same words, same order. Every heading level
counts: a hidden Heading 2 subsection that the brief did not name fails the gate. If the ledger has
`"sections": []`, the document gets **no headings at all**: title, identity, then continuous prose.

Do not add an Aim, Abstract, Introduction, Methodology, Results, Discussion, Conclusion, References, or
Appendix heading that the brief did not name. Those are writing habits, not requirements.

## Title block

The title and the `identity` lines are **left-aligned**, not centered. The `identity` block prints, one per line and only when the value exists:

```
Student Name: <name>
SRN: <srn>
Subject: <subject>
```

Name, SRN and subject always come from the confirmed setup. There is no section line: reports do not
ask for one. Never invent a value and never leave a placeholder.

## Questions and answers

When the brief asks for numbered answers, write each question as its own paragraph and the answer right
after it:

```json
{ "type": "paragraph", "text": "Q1. Explain why the second pass is faster." },
{ "type": "paragraph", "text": "The second pass …" },
```

The gate checks that every quoted question number has a marker and an answer after it.

## Prose rules

Before the prose pass runs, draft plain student English. After it runs, PES-ALC validates that
numbers survived and the length is sane. Keep paragraphs short: one idea, two to five sentences. See
[style.md](style.md). Humanizer-injected headings and bracketed media tokens are stripped.

## Limits

Respect the quoted word limit. The gate measures the document's prose. A page limit can only be checked
by opening the built document; convert to PDF when a reader is available and check the page count.

## Build, inspect, PDF

- `pes-alc report build`: writes the DOCX named by the ledger (`report.deliverable`). If LibreOffice is
  available it also converts a PDF copy with the same base name; if LibreOffice is missing (or PDF
  export is disabled in the profile), the DOCX is the final report. Either way the build records which
  format is final in `.pes-alc/report-build.json`.
- `pes-alc report inspect [--path <docx>]`: prints the structure of a built DOCX.
- `pes-alc report pdf`: explicitly re-converts the current DOCX and refreshes `.pes-alc/report-build.json`.
  This command requires LibreOffice; if it is missing, export the DOCX manually or install LibreOffice.
- G15 verifies the final output against the current DOCX. With LibreOffice that is the PDF copy
  (hash, pages and text checks); without LibreOffice it is the DOCX hash itself. A rebuild that
  leaves DOCX final removes any stale sibling PDF. Never deliver a stale or hand-made PDF. If a brief
  explicitly requires a PDF and LibreOffice is unavailable, say so and ask the user to export the DOCX
  from Word/Google Docs or install LibreOffice.

## What the gate checks in the document

Heading equality with the ledger (every level), black-only text, no figure/table labels, no banned
words or em dashes, no placeholders, title block values, word limits, answer parity, plain style set,
honest metadata (no generator programme name, no template timestamp), and image count against the
screenshot requirements.
