# Local writing: the engineering-student voice

The user chooses local rewriting at setup when they do not want the manual cleverhumanizer.ai pass. It
is not "write something and hope": the agent rewrites each chunk in a **locked voice** and PES-ALC
lints the result before accepting it. This file is the voice and the rules.

## Why local rewriting can read like a person

The local rewrite is done by a strong model that knows the context the manual site pass does not: an
undergraduate engineering student writing a lab record for a subject the student
actually took, read by a teaching assistant who was in the same lab. Most AI tells are choices made
for the widest possible audience. This voice makes one specific choice instead: a student explaining
their own work.

It is a rewrite, not a detector bypass. The report records local chunks honestly and the final message
names them.

## The locked meta (do not change it)

| | |
|---|---|
| Writer | an undergraduate engineering student |
| Reader | a teaching assistant who knows the lab |
| Genre | a lab record or assignment report, not a blog post or product page |
| Tense | past for what the group did, present for what the code or result does |
| Person | "we" for group work, "I" where the draft is personal. Never "the author" or "one" |
| Facts | every number, name, table, column, command, identifier and result stays exactly as drafted |
| Length | close to the chunk, roughly within 30% |
| Structure | the chunk's own order. No added headings, bullets, labels, captions or conclusions |

`pes-alc prose local` prints the exact block to follow.

### A short sample of the voice (do not copy it into a report)

> The aim of this lab was to see how joins behave on two small tables. I wrote five queries and ran
> each one on the schema from the handout. Query 3 returned two rows with marks 24 and 21, and the
> average was 22.5. The numbers matched what I worked out by hand, so the join and the GROUP BY both
> worked correctly.

That is the register: plain, first person, concrete, a little uneven. Not a summary, not a brochure.

## What a hard tell is

The lint has two levels:

- **ERROR** - a stock AI habit the rewrite must remove before the chunk is stored.
- **warning** - usually worth fixing, but not a blocker (connectives, a generic closer, curly quotes,
  three sentences in a row starting the same way, very long sentences).

Run `pes-alc prose lint --text-file .pes-alc/draft-j1.txt --id j1` on each draft. It
also checks the chunk source when `--id` is given, so a missing number shows up in the same pass.

## The hard tells

### 1. Chatbot wrapper

Anything addressed to the reader instead of being the report: "I hope this helps", "Let me know if",
"Great question", "Certainly!", "Would you like me to", "As an AI". Delete the wrapper, keep the
content.

### 2. "Not just X, but Y"

The negative half usually names something nobody claimed, so the positive half sounds bigger than it
is. Say the point directly.

- Bad: "This is not just a query, it is a way of thinking about data."
- Better: "The query joins two tables and groups the rows by department."

### 3. Staged run-up

"Let's dive in", "Here's what you need to know", "The hard part is", "Without further ado". Start with
the fact.

- Bad: "Let's dive into the results of the join."
- Better: "The join returned two rows."

### 4. Sayings that sound deep

"The real question is", "At its core", "The landscape of", "The realm of", "What really matters".
Replace the saying with the specific claim.

- Bad: "At its core, this lab is about navigating the landscape of relational data."
- Better: "The lab used joins to combine rows from two tables."

### 5. Inflated significance

"Stands as a testament", "underscores the importance", "plays a crucial role", "marks a pivotal
moment", "ever-evolving", "cutting-edge", "game-changer". Keep the fact, drop the significance.

- Bad: "The output serves as a testament to the importance of indexing."
- Better: "The output was faster after we added the index." (only when the run shows it)

### 6. Filler openers and closers

"It is important to note", "It is worth noting", "In conclusion", "First and foremost", "Last but not
least". Delete the sentence and start with the fact it was introducing. A lab record usually does not
need a conclusion at all.

- Bad: "It is important to note that the query used a hash join."
- Better: "The query used a hash join."

### 7. Stock AI vocabulary

Hard-banned in a local rewrite: **delve, deep dive, tapestry, multifaceted, meticulously, pivotal,
paramount, seamless, leverage, utilize, bolster, garner, interplay, testament, underscore, showcase,
crucial, unlock, elevate, empower, transformative, impactful, paradigm, serves as, stands as**.

- Bad: "We utilized a robust approach to leverage the data."
- Better: "We used a join to combine the two tables."

Soft (only a warning, but avoid clustering): comprehensive, robust, holistic, vibrant, enduring,
intricate, foster, cultivate, facilitate, enhance, furthermore, moreover, additionally, notably,
overall, to sum up.

Words that are fine in a technical lab record: *table, row, column, query, index, key, join, group,
circuit, voltage, current, reaction, sample, trial, reading, output, error, result*. "Robust" is a
warning, not an error, because "robust" can be a real technical property; if it is just decoration,
replace it.

### 8. "Serves as" / "stands as"

Use "is" or "are".

- Bad: "The primary key serves as a unique identifier for each row."
- Better: "The primary key is a unique identifier for each row."

### 9. Dashes

No em dashes (—) or en dashes (–) as punctuation, and no ` -- `. Use a full stop, comma, colon or
brackets. The cleaner already normalises them, but write without them.

### 10. Formatting

No markdown, no `**bold**`, no heading marks, no bullet labels inside a prose chunk. The report builder
owns the document structure; a chunk is prose only.

## Engineering-specific traps

- **Do not add a conclusion.** If the chunk does not end with a result, do not invent one.
- **Do not invent precision.** Never add a decimal, a percentage, a timing or a count to sound
  scientific. Keep exactly the numbers in the chunk.
- **Do not describe the document.** "This report will discuss", "In this section we will see" - cut it.
  The report already has its sections.
- **Do not explain code you did not write.** If the chunk states an output, keep the output; do not
  theorise about why the interpreter did something.
- **Keep identifiers exact.** `student_id`, `GROUP BY`, `HashMap`, `Vcc` stay as written. Do not
  "translate" them into words.
- **Plain and slightly uneven is correct.** A student's prose does not need a polished rhythm. Short
  sentences, then a longer one, then a plain "so" is normal.
- **Contractions are fine** ("we didn't", "it's"). A sentence fragment is fine in a note-like sentence,
  but prefer full sentences.
- **No fake personality.** No jokes, no exclamation marks, no "surprisingly", no "as we all know".

## Before and after, in this genre

- Bad (AI-ish): "In conclusion, this lab was a pivotal step in our journey, showcasing how joins allow
  us to delve into relational data."
  Better: "The lab showed how joins combine rows from two tables on a matching column."

- Bad: "The experiment was conducted in a meticulous manner to ensure robust and comprehensive
  results."
  Better: "We ran the experiment three times and wrote down the reading each time." (only if true)

- Bad: "This is not merely a database exercise; it is a fundamental building block of modern
  computing."
  Better: "The exercise used a small student table and a marks table."

- Bad: "The results were truly remarkable, highlighting the paramount importance of the GROUP BY
  clause."
  Better: "The GROUP BY clause grouped the rows by department, so the output had one row per
  department."

- Bad (three-part closer): "This lab taught us accuracy, patience, and attention to detail."
  Better: "Most of the time went into checking each query against the output."

## After writing: the loop

1. `pes-alc prose local` gives you the voice block and the pending chunks (the user chose this path at
   setup; if they switched from manual mid-run, the tool records their `--confirmed-by user` choice).
2. Rewrite every chunk.
3. `pes-alc prose lint --text-file .pes-alc/draft-j1.txt --id j1` on each draft. Fix all ERROR lines; fix warnings when easy.
4. `pes-alc prose submit --mode local --json @.pes-alc/items.json` (`items` is `[{id, text}, ...]`).
   Do not add typos to the draft yourself: an accepted local rewrite gets one automatic inject-typo type-noise pass (fresh random strength 0.0005–0.0015 per chunk, letters only) after validation.
5. `pes-alc prose apply`, then `pes-alc report build`, then `pes-alc check`.
6. The final message says which chunks were rewritten locally, and why.

If a draft fails the fact check rather than the voice check, never "fix" it by editing the number back
in a different form. Rewrite the sentence so the original number appears exactly.

## Source and attribution

The tell list is adapted from the **Humanizer** skill by Siqi Chen
(https://github.com/blader/humanizer, MIT License), which is built on Wikipedia's
["Signs of AI writing"](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (CC BY-SA 4.0).
The wording here is specific to engineering lab records; the underlying pattern names are shared.
