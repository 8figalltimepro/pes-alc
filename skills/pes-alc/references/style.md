# Writing rules the gate enforces

The voice is a first or second year engineering student writing their own lab report: plain words,
short sentences, honest about what worked. Not a textbook, not a research paper, not a chat message.

The gate checks the finished DOCX for the banned words, filler phrases, em dashes, placeholders, and
limits below. A humanizer pass rewrites the prose after drafting, so write plainly first and let the
rewrite keep the facts.

## Voice

- Say what you did, what happened, and what you think. Then stop.
- Give the number, the file name, the command, or the error text.
- Dont admit the part that did not work.
- Explain a hard idea in one plain sentence.
- Do not define basic terms the marker already knows.
- If you do not know why something happened, say so.
- Use "I" for what you did. Use "we" only for group work.
- Never mention the AI, the agent, PES-ALC, the humanizer, or these rules.

## Length

- Aim: one to three sentences.
- Tools and setup: two to four sentences.
- Implementation: one short paragraph per main step, or a numbered list.
- Results: three to five sentences plus the table or figure.
- Discussion: three to six sentences, only what the results support.
- Conclusion: three to five sentences: what worked and reason. Never mention what did not work.
- No paragraph over six sentences. No section over a page.
- Cut any sentence that does not add a fact, a number, or a decision.
- One example per point is enough. Never repeat the brief, the code, or the previous paragraph.
- If in doubt, cut it.

## Words

Use the plain word: use (not utilize, leverage), make/build/write (not implement unless the brief says
implement), help (not facilitate), make sure (not ensure), full (not comprehensive), works well (not
robust), improve (not enhance/optimize), start (not commence), stop (not terminate), show (not
demonstrate), many (not numerous/plethora), also (not furthermore/moreover), so (not consequently/thus),
about (not approximately), fix/change (not remediate/modify), check (not verify/validate), need (not
require), get (not obtain), before (not prior to), because (not due to the fact that), to (not in order
to).

## Banned words (the gate fails on these)

delve, tapestry, testament, leverage, utilize, utilise, harness, foster, facilitate, streamline,
seamless, seamlessly, robust, comprehensive, crucial, pivotal, vital, paramount, holistic, cutting-edge,
game-changer, revolutionary, transformative, elevate, empower, unlock, unleash, navigate, embark,
journey, ecosystem, multifaceted, nuanced, intricate, meticulous, vibrant, myriad, plethora, underscore,
showcase, commendable, endeavor, ensure, enhance, optimal, moreover, furthermore, additionally,
consequently, thus, hence, nevertheless, significant, fundamental, paradigm, synergy, state-of-the-art,
best-in-class, world-class, innovative, unprecedented, realm, landscape, in order to.

## Banned phrases and patterns

- "In this report, we will…", "This report aims to…", "In this section…"
- "It is important to note…", "It is worth noting…"
- "As we can see", "It can be seen that", "It is clear that"
- "In conclusion", "In summary", "Overall," as a closing paragraph
- "Let's dive in", "Not only… but also…", "This is more than just X"
- "plays a crucial role", "serves as a testament", "the world of X"
- "When it comes to X", "a wide range of", "various" as filler
- three bullets in every section, all the same length
- every paragraph the same length, every section the same shape
- a big intro that says what the document will say
- a closing sentence that repeats the section
- a clever colon heading on every section
- bold labels or bold phrases for emphasis

## Paragraphs and sentences

- One idea per paragraph. Two to five sentences.
- Most sentences eight to sixteen words. A few shorter, one longer.
- No sentence over thirty words.
- Simple past for what you did, simple present for what the code does.
- Repeating "use", "run", "file", or "output" is fine. Do not hunt for synonyms.
- No fragments. Complete sentences, even when short.
- No contractions in the report: write "do not", "it is", "cannot".
- An occasional "But" or "So" at the start of a sentence is fine.
- Do not start every sentence the same way.
- A list only for steps, commands, or file names; a table only for real result numbers.

## Formatting

- No em dash or en dash. Use a comma, a full stop, or brackets.
- No semicolons in prose.
- No exclamation marks except inside a quoted error.
- No emojis.
- Sentence case headings: "How to run".
- Numbers as numerals for measured values: 3 files, 0.92 ms, 120 rows.
- Space before units: 10 ms, 3.2 GB. Percent tight: 45%.
- Product names exactly: Python, pandas, NumPy, MATLAB, LibreOffice.
- Commands, files, and identifiers in monospace when the format allows it (code block in the report).

## Truth

- Never invent a number, reading, test, timing, person, or reason.
- Copy numbers exactly as printed. Do not round unless the brief or table says so.
- Every decimal or large number in the report must appear in a recorded run output or in the brief;
  the gate checks this.
- Do not claim faster, better, or safer unless it was measured.
- If something is unknown, say so.

## Per file

- Report prose: the rules above. The humanizer pass rewrites sentences but the facts stay.
- Images and tables carry no caption, label, or number. Never write "Figure 1" or "Table 1".
- Tables: exact numbers, same decimals, units in the header.
- `manual_steps.md`: second person, numbered, one action per step.
- Code comments: short, lowercase, explain why. `# skip empty lines, int() crashes on them`
- Final message: what was built, where it is, key numbers, what the user still has to do.

## Final check

1. Read it once. Does it sound like a student wrote it, or a textbook or a machine?
2. Any banned word? Replace it.
3. Any em dash or semicolon? Remove it.
4. A fancy intro or closing summary? Cut it.
5. Every paragraph the same length? Break one, merge two.
6. Any invented fact or number? Remove it.
7. Tables, headings, and commands still clean? No figure or table labels?
8. Longer than the brief needs? Cut a paragraph or a sentence.
