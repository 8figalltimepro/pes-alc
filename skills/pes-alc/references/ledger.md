# The requirements ledger

The ledger is the closed-world list of what the brief asks for. `pes-alc plan --file <ledger.json>` validates it and
stores it at `.pes-alc/requirements.json`. Everything downstream renders, runs, captures, or writes only
what the ledger lists.

## Rule zero: no quote, no requirement

Every requirement carries a `quote`: the exact words from `.pes-alc/brief-safe.txt` that ask for the work. The
validator checks that the quote really appears in the brief text (whitespace and case insensitive) and
rejects the whole ledger if one quote does not match. This is what stops invented sections:

- If the brief does not name a section, the section cannot be quoted, so it cannot be in the ledger, so
  it cannot appear in the report.
- If the brief asks only for code, no report requirement exists, so no report is built.

Copy quotes from `.pes-alc/brief-safe.txt` (the guarded view of `.pes-alc/brief.txt`). Do not paraphrase, retype, or merge two distant sentences
into one quote.

## Shape

```json
{
  "lab": "DBMS Lab 4",
  "subject": "Database Management Systems Lab",
  "brief": { "files": ["lab-input/brief.pdf"], "sha256": "", "characters": 0, "extraction": "pdf" },
  "report": { "required": true, "format": "docx", "deliverable": "DBMS_Lab4_Report.docx",
              "title": "Lab 4: Joins and Aggregates",
              "sections": [ { "title": "Aim", "quote": "…" } ] },
  "deliverables": [ { "id": "R1", "kind": "code", "description": "…", "quote": "…",
                      "source": "brief p.2", "required": true, "artifact": "queries.sql",
                      "format": "sql", "acceptance": "runs without error" } ],
  "excluded": [ { "quote": "…", "rule": "do not include the code listing" } ],
  "limits": [ { "kind": "words", "max": 1200, "quote": "…" } ],
  "unknowns": [ { "question": "…", "default": "…", "status": "default_taken" } ]
}
```

`subject` is descriptive metadata; the required identity (name, SRN, subject) lives in the confirmed
setup. `brief` is filled by `pes-alc brief`; copy its summary values or leave the block
out. `report.deliverable` names the DOCX report. When LibreOffice is available, a PDF copy with the same base name and `.pdf` is also produced; without LibreOffice the DOCX is the final report. `report`
may be omitted entirely when no write-up is asked for. `excluded`, `limits`, and `unknowns` are
optional. `title` is optional: use the brief's own report title when it gives one.

## Kinds

| kind | Produces | Field notes |
|---|---|---|
| `code` | source file(s) the brief asks you to write or finish | `artifact` is one file, or a comma-separated list of files; every path is checked |
| `run` | an execution of the program | evidence is recorded by `pes-alc run` |
| `output` | the exact printed output pasted into the report | must match a recorded run |
| `screenshot` | a captured image (a real screenshot; or a created one only when the setup answer is created-allowed) | `artifact` is the exact `screenshots/NN_name.png` |
| `figure` | a plot the brief asks for | save it as a PNG, then capture/commit it |
| `table` | a results table in the report | numbers from recorded runs |
| `report` | the report: DOCX always; plus a PDF copy when LibreOffice is available | use `report`, not a `report` deliverable in the list |
| `answer` | numbered answers to the brief's questions | requires `questions` |
| `submission` | a zip or named archive for the portal | `artifact` and optional `naming` regex |
| `manual` | a step only the user can do (portal, form, signature) | described in manual_steps.md |
| `other` | anything else the brief names explicitly | explain in `description` |

A `report` requirement belongs in the top-level `report` object, not in `deliverables`. Keep
`deliverables` for everything else.

## Artifact paths

`artifact` is a path relative to the lab folder. A **`code`** deliverable may list several files in
one field, separated by commas:

```json
{ "id": "R1", "kind": "code", "artifact": "partA/pqueue.h, partA/pqueue.c, partA/main.c", ... }
```

The status and G1 check every path; a missing file is named in the error. Other kinds are one file
each: a screenshot, figure, answer document or submission archive with a comma list is rejected at
`plan` with a message telling you to split it into one deliverable per file. Do not use a list to
dodge a requirement: each deliverable still quotes the brief ask.

## Reports and sections

- The brief names sections: list each one in `report.sections` with its own quote, in the brief's
  order. The DOCX headings must match that list exactly: same text, same order, nothing extra.
- The brief says "report" but names no sections: `"sections": []`. The DOCX then has a title block and
  continuous prose, with **zero** section headings. Do not add IMRaD headings from habit.
- A marking-scheme table counts when its rows name content ("1. Aim — 2 marks"). Rows that name a
  quality ("Neatness — 1 mark") are criteria, not sections: note them under `unknowns` or ignore them.
- The brief asks for answers only, no report: no `report` block at all.

## Questions

```json
{ "id": "R4", "kind": "answer", "quote": "Answer the following questions…", "artifact": "DBMS_Lab4_Report.docx",
  "questions": [
    { "n": 1, "prompt": "Explain why the second pass is faster.", "quote": "Explain why the second pass is faster." },
    { "n": 2, "prompt": "…", "quote": "…" }
  ] }
```

Write each answer in the report as a paragraph `Q1. <question verbatim>` followed by the answer
paragraph. The gate checks the count, the order, and that every marker has an answer after it.

## Screenshots

One deliverable per shot, with the exact name the report will reference:

```json
{ "id": "R6", "kind": "screenshot", "quote": "Paste a screenshot of the output of query 3.",
  "description": "Screenshot of the output of query 3", "artifact": "screenshots/03_query3.png" }
```

The name goes in the ledger before the shot is taken. The gate fails a screenshot with no capture
provenance, a changed file, or a made-up name; a created image also fails without created-allowed
consent and an intact transcript hash. See [screenshots.md](screenshots.md) for the route your setup
answer allows.

## Limits and exclusions

Quote the limit and record it: `{"kind": "words", "max": 1200, "quote": "The report must not exceed 1200 words."}`
Exclusions are negative requirements and are first-class: "Do not include the code" means the code
must not appear in the report.

## Ambiguities

Put every vague instruction in `unknowns` with the plain default you will take, and mention it in the
final message. Example: the brief says "appropriate format" and you build DOCX because that is
PES-ALC's report format and the common submission format. Do not invent a new deliverable to satisfy
vague wording.

## Examples

**Code-only lab.** `deliverables`: one `code` entry and one `run` entry. No `report`. Result: source
files plus recorded output, no document, no manual_steps unless the brief asks for a submission.

**Report lab.** `deliverables`: `code`, `run`, `output`; `report` with the brief's section titles. Result:
finished code, recorded output, DOCX whose headings equal the quoted titles.

**Viva/portal lab.** Add `manual` or `submission` entries for the steps only the user can perform. The
agent writes `manual_steps.md` and never touches the portal.