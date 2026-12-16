/**
 * Local rewriting that still reads human.
 *
 * When cleverhumanizer.ai cannot be reached, the agent rewrites the prose in a
 * locked voice: an undergraduate engineering student writing a lab record. That voice is
 * fixed (not generic) because the environment is known: university lab reports
 * in a technical subject, written by an undergraduate student, read by a teaching
 * assistant who was in the same lab.
 *
 * This module does not rewrite text itself. It gives the agent the exact voice
 * and rules to write against, and then lints the result deterministically. The
 * tell list is adapted from the Humanizer skill by Siqi Chen
 * (https://github.com/blader/humanizer, MIT), which is itself built on
 * Wikipedia's "Signs of AI writing" (CC BY-SA 4.0).
 *
 * The point is not to defeat an AI detector. It is that the local fallback
 * should produce the same kind of plain student prose the site produces: no
 * chatbot wrappers, no marketing vocabulary, no staged emphasis, no dashes.
 */
import { sentences, wordCount } from './util.js'

/** Identifier for the locked voice, recorded in the prose state. */
export const LOCAL_VOICE_ID = 'pes-alc-engineering-student'

/** The persona sentence used in prompts and tool output. */
export const LOCAL_VOICE_PERSONA = 'an undergraduate engineering student writing a lab record'

/** Hard tells: one sighting is enough to send the draft back. */
export const HARD_TELLS = [
  {
    id: 'chatbot',
    label: 'chatbot wrapper',
    pattern: /\b(?:i hope this helps|let me know if|great question|certainly!|of course!|would you like me to|as an ai|as a language model|i cannot|i can't help)\b/i,
    hint: 'Delete the wrapper; keep only the content.',
  },
  {
    id: 'not-x-but-y',
    label: '"not just X, but Y" contrast',
    pattern: /\b(?:not (?:just|only|merely|simply)\b[^.!?\n]{0,120}\bbut\b|it(?:'|’)?s not (?:just|only|merely|about)\b|isn(?:'|’)?t (?:just|only|merely)\b|rather than (?:just|simply)\b)/i,
    hint: 'State the point directly. Keep a contrast only when both halves carry information.',
  },
  {
    id: 'staged-runup',
    label: 'staged run-up before the point',
    pattern: /\b(?:let(?:'|’)?s (?:dive|explore|break (?:this|it) down)|here(?:'|’)?s what you need to know|without further ado|dive into|deep dive|quick note|heads up|the hard part is|the part that matters)\b/i,
    hint: 'Remove the run-up and start with the fact.',
  },
  {
    id: 'deep-saying',
    label: 'saying that sounds deep',
    pattern: /\b(?:the real question is|at its core|what really matters|the heart of the matter|the fabric of|the landscape of|the realm of|in the grand scheme|navigat(?:e|ing) (?:the|this))\b/i,
    hint: 'Replace the saying with the specific claim.',
  },
  {
    id: 'inflation',
    label: 'inflated significance',
    pattern: /\b(?:stands? as a testament|is a testament|serve[sd]? as a testament|underscor(?:e|es|ed|ing)|showcas(?:e|es|ed|ing)|plays? a (?:crucial|pivotal|key|vital) role|marks? a (?:pivotal|turning|significant) moment|indelible mark|ever[- ]evolving|in today(?:'|’)?s|rapidly evolving|cutting[- ]edge|game[- ]changer|revolutioni[sz](?:e|es|ed|ing))\b/i,
    hint: 'Keep the fact and drop the significance.',
  },
  {
    id: 'filler',
    label: 'filler opener or closer',
    pattern: /\b(?:it(?:'|’)?s (?:important|worth) (?:to note|noting)|it is important to note|it is worth noting|it should be noted|needless to say|in conclusion|first and foremost|last but not least)\b/i,
    hint: 'Delete the sentence and start with the fact it was introducing.',
  },
  {
    id: 'ai-words',
    label: 'stock AI word',
    pattern: /\b(?:delve[ds]?|delving|tapestry|multifaceted|meticulous(?:ly)?|pivotal|paramount|seamless(?:ly)?|leverage[ds]?|leveraging|utilize[ds]?|utilizing|bolster(?:s|ed|ing)?|garner(?:s|ed|ing)?|interplay|testament|underscor(?:e|es|ed|ing)?|showcas(?:e|es|ed|ing)?|crucial(?:ly)?|unlock(?:s|ed|ing)?|elevate[ds]?|empower(?:s|ed|ing)?|transformative|impactful|paradigm|synerg\w*)\b/i,
    hint: 'Say the plain word: use, show, important, careful, key, whole.',
  },
  {
    id: 'serves-as',
    label: '"serves as" / "stands as"',
    pattern: /\b(?:serves? as|stands? as|functions? as|operates? as)\b/i,
    hint: 'Use "is" or "are".',
  },
  {
    id: 'dash',
    label: 'em dash or en dash',
    pattern: /[\u2014\u2013]|(?:\s--\s)/,
    hint: 'Use a full stop, comma, colon or brackets instead.',
  },
  {
    id: 'markdown',
    label: 'markdown or bold decoration',
    pattern: /\*\*|^\s*#{1,6}\s/m,
    hint: 'Plain report prose only: no bold, no heading marks.',
  },
]

/** Soft tells: only a problem in clusters, so they are reported as warnings. */
export const SOFT_TELLS = [
  { id: 'soft-ai-words', label: 'AI-ish vocabulary', pattern: /\b(?:comprehensive|robust|holistic|vibrant|enduring|intricate|foster(?:s|ed|ing)?|cultivat(?:e|es|ed|ing)|facilitate[ds]?|enhance[ds]?)\b/i },
  { id: 'soft-connectives', label: 'stock connectives', pattern: /\b(?:furthermore|moreover|additionally|in addition|notably|importantly)\b/i },
  { id: 'soft-overall', label: 'generic closer', pattern: /\b(?:overall|to sum up|all in all)\b[,\s]/i },
  { id: 'curly-quotes', label: 'curly quotation marks', pattern: /[\u2018\u2019\u201c\u201d]/ },
]

/** The locked voice block shown to the agent before it rewrites chunks. */
export const LOCAL_VOICE_RULES = [
  'Write like a student explaining the work to a classmate, not like a chatbot or a brochure.',
  'Use "we" for what the group did and "I" where the draft is personal. Past tense for steps, present tense for facts and results.',
  'Mix short sentences with a few longer ones. Simple, ordinary words. The odd plain connector such as "so", "then", "because" is normal.',
  'Keep every number, identifier, table name, column name, command and result exactly as in the chunk. Never invent a fact, reading or conclusion.',
  'Keep the chunk\'s own order of ideas and roughly its length. Do not add headings, labels or a closing summary.',
  'No em dashes, no curly quotes, no markdown, no bold labels, no "As an AI".',
]

/** Hard-banned vocabulary shown in tool output and docs. */
export const BANNED_WORDS = [
  'delve', 'deep dive', 'tapestry', 'multifaceted', 'meticulously', 'pivotal', 'paramount', 'seamless',
  'leverage', 'utilize', 'bolster', 'garner', 'interplay', 'testament', 'underscore', 'showcase',
  'crucial', 'serves as', 'stands as', 'it is important to note', 'it is worth noting',
  'not just ... but', 'not only ... but also', 'in conclusion', 'ever-evolving', 'cutting-edge',
  'game-changer', 'revolutionize', 'in today\'s', 'let\'s dive in', 'here\'s what you need to know',
  'at its core', 'what really matters', 'the landscape of', 'the realm of', 'unlock', 'elevate', 'empower',
  'transformative', 'impactful', 'state-of-the-art',
]

/**
 * The exact voice instruction block for `prose local`, `prose lint` and
 * `prose submit mode "local"`.
 * @param options - `{ subject }` from the confirmed setup.
 */
export function localVoiceBlock(options = {}) {
  const subject = String(options.subject ?? '').trim()
  const context = subject
  return [
    `Locked local voice (${LOCAL_VOICE_ID}): ${LOCAL_VOICE_PERSONA}${context !== '' ? ` (${context})` : ''}.`,
    ...LOCAL_VOICE_RULES.map(rule => `- ${rule}`),
    `- Never use: ${BANNED_WORDS.slice(0, 18).join(', ')}, and the other stock AI phrases.`,
    '- Leave the student\'s slight unevenness alone. Do not polish the chunk into a brochure.',
    '- Examples: "In conclusion, we utilized a pivotal approach" -> "The lab showed how a join combines rows"; delete "It is important to note that" and state the fact; replace "serves as a testament" with what the result shows.',
    '- Run `pes-alc prose lint --text-file <draft>` before submitting to catch the mechanical tells.',
  ].join('\n')
}

/** A short label for a tell id, for error messages. */
function excerptAround(text, match) {
  const start = Math.max(0, match.index - 28)
  const end = Math.min(text.length, match.index + match[0].length + 28)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`
}

/** Normalised first two words of a sentence, used to spot repeated openings. */
function openerKey(sentence) {
  return sentence
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .join(' ')
}

/**
 * Check a local rewrite against the locked voice.
 * @param text - the rewritten chunk.
 * @returns `{ ok, errors, warnings, tells, stats }`.
 */
export function lintLocalStyle(text) {
  const value = String(text ?? '')
  const errors = []
  const warnings = []
  const tells = []
  const seen = new Set()

  const findAll = (rule) => {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
    const pattern = new RegExp(rule.pattern.source, flags)
    const found = []
    for (const match of value.matchAll(pattern)) {
      const excerpt = excerptAround(value, match)
      if (!found.includes(excerpt)) found.push(excerpt)
      if (found.length >= 3) break
    }
    return found
  }

  for (const rule of HARD_TELLS) {
    const matches = findAll(rule)
    if (matches.length === 0 || seen.has(rule.id)) continue
    seen.add(rule.id)
    errors.push(`${rule.label}: ${matches.join(' | ')}${rule.hint !== undefined ? ` - ${rule.hint}` : ''}`)
    tells.push({ id: rule.id, severity: 'hard', label: rule.label, excerpt: matches.join(' | ') })
  }
  for (const rule of SOFT_TELLS) {
    const matches = findAll(rule)
    if (matches.length === 0 || seen.has(rule.id)) continue
    seen.add(rule.id)
    warnings.push(`${rule.label}: ${matches.join(' | ')}`)
    tells.push({ id: rule.id, severity: 'soft', label: rule.label, excerpt: matches.join(' | ') })
  }

  const parts = sentences(value)
  const words = wordCount(value)
  const average = parts.length === 0 ? 0 : Math.round((words / parts.length) * 10) / 10

  // Long sentences are not a hard failure, but a 45-word lab sentence is worth
  // splitting before submission.
  const longest = parts.reduce((best, sentence) => (wordCount(sentence) > wordCount(best) ? sentence : best), '')
  if (longest !== '' && wordCount(longest) > 45) {
    warnings.push(`one sentence is ${wordCount(longest)} words; split it`)
  }
  if (average > 30) warnings.push(`average sentence length is ${average} words; mix in shorter sentences`)

  // Three sentences in a row starting the same way is the shape tell the
  // humanizer skill calls "repeated sentence openings".
  let runKey = ''
  let runCount = 0
  for (const sentence of parts) {
    if (wordCount(sentence) < 3) continue
    const key = openerKey(sentence)
    if (key !== '' && key === runKey) {
      runCount += 1
      if (runCount === 3) warnings.push(`three sentences in a row start with "${key}"; vary the openings`)
    } else {
      runKey = key
      runCount = 1
    }
  }

  if (errors.length === 0 && warnings.length === 0) {
    // Nothing to change: the chunk already reads like a student wrote it.
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    tells,
    stats: { words, sentences: parts.length, averageSentenceWords: average, hardTells: errors.length, softTells: warnings.length },
  }
}
