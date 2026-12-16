/**
 * House-style lexical checks shared by the report gate and the type-noise guard.
 *
 * The gate must reject banned words, boilerplate and placeholder text. Type
 * noise is applied after rewrite validation, so it checks its candidates with
 * these same rules before accepting a noisy chunk.
 */

/** Banned words and phrases from the house style. */
export const BANNED = [
  'delve', 'tapestry', 'testament', 'leverage', 'utilize', 'utilise', 'harness', 'foster', 'facilitate',
  'streamline', 'seamless', 'seamlessly', 'robust', 'comprehensive', 'crucial', 'pivotal', 'vital',
  'paramount', 'holistic', 'cutting-edge', 'game-changer', 'revolutionary', 'transformative', 'elevate',
  'empower', 'unlock', 'unleash', 'navigate', 'embark', 'journey', 'ecosystem', 'multifaceted', 'nuanced',
  'intricate', 'meticulous', 'vibrant', 'myriad', 'plethora', 'underscore', 'showcase', 'commendable',
  'endeavor', 'ensure', 'enhance', 'optimal', 'moreover', 'furthermore', 'additionally', 'consequently',
  'thus', 'hence', 'nevertheless', 'significant', 'fundamental', 'paradigm', 'synergy', 'state-of-the-art',
  'best-in-class', 'world-class', 'innovative', 'unprecedented', 'realm', 'landscape', 'in order to',
]

/** Boilerplate openers and closers that mark padding. */
export const BOILERPLATE = [
  'in this report', 'this report aims', 'this report will', 'in this section', 'in this lab, we learned',
  'it is important to note', 'it is worth noting', 'it is worth mentioning', 'as we can see',
  'it can be seen', 'it is clear that', 'in conclusion', "let's dive", 'plays a crucial role',
  'when it comes to', 'a wide range of', 'the world of',
]

/** Placeholder patterns that must never reach a delivered file. */
export const PLACEHOLDERS = [
  /\bTODO\b/, /\bTBD\b/, /\bFIXME\b/, /\bXXX\b/, /\[insert/i, /lorem ipsum/i, /your name/i,
  /\bFigure X\b/, /\bTable X\b/, /\bName:\s*_/, /\bSRN:\s*_/, /\bundefined\b/, /\bNaN\b/, /\?\?/,
  /\[(?:PICTURE|IMAGE|PHOTO|FIGURE|GRAPH|CHART|DIAGRAM|TABLE|ILLUSTRATION|SCREENSHOT|CODE)\]/i,
]

/** Find banned words and boilerplate in prose, returning phrase and context. */
export function styleViolations(text) {
  const found = []
  const lower = String(text).toLowerCase()
  for (const phrase of [...BANNED, ...BOILERPLATE]) {
    const pattern = new RegExp('(^|[^a-z])' + phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)', 'g')
    let match
    while ((match = pattern.exec(lower)) !== null) {
      const start = Math.max(0, match.index - 40)
      found.push({ phrase, context: String(text).slice(start, match.index + phrase.length + 40).replace(/\s+/g, ' ') })
    }
  }
  return found
}

/** Return every literal placeholder match in text. */
export function placeholderViolations(text) {
  const value = String(text ?? '')
  const found = []
  for (const pattern of PLACEHOLDERS) {
    const matches = value.match(pattern)
    if (matches !== null) for (const match of matches) found.push(match)
  }
  return found
}
