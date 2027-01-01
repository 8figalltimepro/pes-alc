# Prose methods: manual cleverhumanizer.ai or local rewrite

Every report paragraph must be handled by the method the user chooses at setup. There are two methods, and PES-ALC **never calls cleverhumanizer.ai itself** in either one.

- **manual** (best writing quality): the user opens cleverhumanizer.ai, pastes each chunk into the page, copies the "Result text", and sends it back. The workflow gives them one copy-ready chunk at a time, validates the returned text, and stores it.
- **local** (fast, no site): the agent rewrites each chunk in the locked engineering-student voice and the linter checks it before storing it.

After an accepted rewrite passes validation, PES-ALC automatically injects typographical noise into that chunk (see below). Do not add typos to drafts or pastes yourself.

The method is confirmed at the start of the assignment together with the name, SRN and subject; setup also records the user's separate answer to "Are faked/created terminal screenshots allowed?" (the screenshot policy). A lab that has not confirmed setup cannot prepare prose. If the user changes their mind mid-run, ask once and update setup (`pes-alc setup ... --humanizer-mode ... --confirmed`).

## The loop

1. `pes-alc prose prepare`.
   Splits the report's paragraphs and list items into chunks (default ceiling 450 words, always under 500) and records the chosen method. Headings, tables, code, and images are never sent: they are structure and must stay exact. Chunks under 30 words cannot go through the manual site paste; they are recorded as short sections and kept as written.
2. Use the chosen method.

   **manual**
   - `pes-alc prose handoff --mode open --confirmed-by user`. Default is **one chunk** and a message written for the user; `--all` opens a batch (up to 12 chunks). The CLI writes a pack file and a reply template under `.pes-alc/handoff/`.
   - Relay the printed `--- message for the user ---` block **verbatim**, keeping the code fence so the chunk has a copy button.
   - When the user replies, store their whole message: `pes-alc prose handoff --mode receive --text-file .pes-alc/handoff/reply.txt` (or `--text "..."`). Keep temporary reply/draft files under `.pes-alc/` so the gate does not treat them as deliverables. Accepted forms:
     - the Result text alone (only when one chunk is open),
     - `j1:` / `j2:` label lines followed by the result,
     - `<<<PES_ALC RESULT j1>>> ... <<<END>>>` marker blocks,
     - code fences, "Result text:" prefixes, a whole-site-panel copy, a stray chunk label, outer quotes and "Here is the humanized version:" wrappers are stripped.
   - The CLI checks numbers, length and voice, stores accepted chunks, and prints the next chunk (or says the round is done). A rejected paste keeps the chunk pending and tells the user exactly what changed, so they can redo that one chunk. Pasting the original chunk instead of the site result is refused.
   - `--mode status` shows the open round and queue; `--mode cancel --next local` records the user's decision to switch to the local voice.

   **local**
   - `pes-alc prose local` prints the pending chunks and the locked voice. If the user chose manual and wants to switch, add `--confirmed-by user` after asking them.
   - Rewrite each chunk, keep every number, identifier and fact, keep roughly the same length, add no headings or conclusions.
   - `pes-alc prose lint --text-file .pes-alc/draft-j1.txt --id j1` on each draft; fix every ERROR and the easy warnings.
   - `pes-alc prose submit --mode local --json @.pes-alc/items.json` where `items.json` is `[{"id":"j1","text":"..."}]`. Single chunk: `pes-alc prose submit --mode local --id j1 --text-file .pes-alc/draft-j1.txt`. The CLI re-runs the fact check and the voice lint; only a draft that passes both is stored, and a draft identical to the original is refused.

3. `pes-alc prose apply`.
   Replaces the paragraphs in `.pes-alc/report.json` with the accepted text and records the method and the per-chunk provenance (manual paste or local). Paragraph count may change: that is the site's own paragraphing and is allowed for manual results.

### Type noise after the rewrite

Each accepted chunk (manual cleverhumanizer paste or local rewrite) gets one TypoGen type-noise pass **after** the rewrite has passed the fact/voice checks. The generator is a dependency-free JavaScript adaptation of [jeqcho/inject-typo](https://github.com/jeqcho/inject-typo) (MIT); its four error types and QWERTY-adjacency substitution rules follow upstream, while only ASCII letters are eligible so numbers, punctuation and other non-letter symbols remain exact for G5. For every chunk the CLI draws a fresh random strength between **0.0005 and 0.0015** (inclusive) and a fresh seed, stores the clean rewrite and the noisy result in `.pes-alc/prose.json` with that seed/strength, and never applies the noise twice when you re-prepare or re-apply. A candidate that would add a banned word or placeholder, add a local-voice lint error, or alter a leading `Q1.`/`1.` answer marker is redrawn. G12 checks the stored noise metadata and requires it to reproduce the final chunk. `prose apply` reports how many accepted chunks were noised.

Then `pes-alc report build`.

## Validation rules (what "accepted" means)

- Numbers: the multiset of numeric tokens in the source must survive in the result. `2.10 ms` may become `2.10ms`, but `2.10` may not vanish or change.
- Length: result/source word ratio between 0.55 and 1.35.
- No assistant voice, no refusals.
- Dashes normalised; leftover markdown headings stripped.
- Local drafts: no hard tell from the locked voice lint (stock AI words, filler, not-X-but-Y, dashes, inflated significance, chatbot wrappers).
- The result is never allowed to introduce a new claim about what was done or measured. If the meaning changed, discard it, re-draft, and run again.

## Manual paste UX rules

- One chunk at a time by default. It is the least error-prone flow: no labels are needed for the reply.
- A batch is optional; labels (`j1:`) keep each result with the right chunk.
- The CLI reports progress, the next chunk, and the exact reason a paste failed.
- If the site will not give the user a result (captcha, free-word limit), they tell the agent and the remaining chunks can switch to local (recorded as the user's choice).

## Honesty rules

- Never say a chunk went through cleverhumanizer.ai when it is pending, fallback, or locally rewritten.
- Say which chunks were rewritten locally; say when results were pasted by the user.
- The user's name, SRN and subject are confirmed at setup and are never sent anywhere by PES-ALC.
- Do not use the chosen method on tables, code, headings, or identities: they must stay exact.
- Do not promise that a rewrite defeats AI detectors. The methods are used because this workflow asks for human-sounding prose, nothing more.
