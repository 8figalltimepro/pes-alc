# Any assignment, any subject

PES-ALC is deliberately subject-blind: the instruction document defines the work and the ledger
captures it. The same eight phases apply to a code lab, a circuits lab, a chemistry practical, a
mechanics experiment, or a data-analysis assignment. Only the artifacts and the evidence change.

## Read the brief for verbs, not for a template

The ledger comes from what the brief asks you to *do*: write, run, measure, plot, calculate, answer,
paste, capture, submit. A subject does not imply a structure. A physics brief that says "report" and
lists no sections gets continuous prose; a DBMS brief that lists "Aim, Procedure, Result" gets exactly
those headings.

## By subject

### Computer science, IT, data science

- Code: fill the given boilerplate; keep symbols and output format.
- Run every program through `pes-alc run`; its output is the only source of pasted text and
  numbers.
- Plots: generate them from the recorded data with a script; commit the PNG as a `figure`.
- A notebook is a code file: keep its cell structure, fill only the TODO cells.

### Electronics, electrical, instrumentation

- Circuit readings, oscilloscope traces, and measured values are data the user has, not data to invent.
- If the brief wants measured results and the user has not supplied them, ask once for the values or
  leave the observation table blank with the columns and units ready.
- Screenshots of simulation output (SPICE, LTspice, MATLAB, Xilinx) use the screenshot route your
  setup answer allows ([screenshots.md](screenshots.md)); the tool must really run.
- Code/HDL: compile or simulate with `pes-alc run` and keep the console output.

### Mechanical, civil, chemical

- Calculations: show the formula, substitute the real values, give the result with the unit. Numbers
  come from the brief, the user, or a recorded calculation run.
- Tables of readings stay blank until the user supplies the readings; never fill plausible numbers.
- Graphs: plot from the supplied or recorded data only.
- CAD or simulation screenshots follow the screenshot policy in [screenshots.md](screenshots.md).

### Physics and chemistry practicals

- Observations and readings are user data. The agent prepares the table structure, units, and the
  calculation method; the user supplies the measurements.
- Calculations must be reproducible: write a small script or a clearly shown formula and run it with
  `pes-alc run` so the numbers have evidence.
- The conclusion says what the data shows and where it is uncertain. It never claims precision the data
  does not have.

### Mixed or theory-heavy assignments

- Answers: use `Q1.` markers and answer paragraphs, one per quoted question.
- If the brief asks for an essay, the sections it names are the only headings; the humanizer pass still
  applies to every prose chunk.
- References: only when the brief asks. Cite real material actually consulted; never invent a citation.

## What never changes

- Only quoted requirements.
- Real runs, and captures that follow the user's screenshot answer.
- No invented values, names, or results.
- Plain default DOCX, humanized prose, and a passing gate.

## Boilerplate and rules files

Many lab folders ship a starter file and a rules file (`AGENTS.md`, a README with submission rules).
Read both. Fill only what the starter marks as the place to work. A lab rules file wins over this
skill's style suggestions when they disagree, but never over the safety rules: no invented data, no
unapproved screenshots, no user-side actions.