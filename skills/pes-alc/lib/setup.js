/**
 * Lab setup state: the confirmed student details, the humanizer method, and
 * the user's explicit answer about faked/created terminal screenshots.
 *
 * Every assignment starts with one short question: are the name, SRN and
 * subject right, should the prose go through cleverhumanizer.ai manually (the
 * user pastes chunks and sends results back) or be rewritten locally in the
 * locked student voice, and are faked/created terminal screenshots allowed?
 * PES-ALC stores the answers in `.pes-alc/identity.json` and refuses to start
 * until they are confirmed, so neither question can be skipped or defaulted.
 *
 * There is deliberately no section field: reports do not ask for it.
 */
import path from 'node:path'
import { nowIso, readJson, writeJson } from './util.js'

/** Lab-local setup file. */
export const SETUP_FILE = 'identity.json'

/** The two supported humanizer methods. */
export const HUMANIZER_METHODS = ['manual', 'local']

/** Human-readable labels for tool output. */
export const METHOD_LABELS = {
  manual: 'manual cleverhumanizer.ai paste',
  local: 'local rewrite in the locked student voice',
}

/** The user's answer to "Are faked/created terminal screenshots allowed?" */
export const SCREENSHOT_POLICIES = ['real-only', 'created-allowed']

/** Human-readable labels for the screenshot-policy answer. */
export const SCREENSHOT_POLICY_LABELS = {
  'real-only': 'real screenshots only (user said NO to faked/created terminal screenshots)',
  'created-allowed': 'faked/created terminal screenshots allowed (user said YES)',
}

/**
 * Normalize a user answer to a method id.
 * Accepts a few plain-language aliases so the agent can pass the user's wording.
 * @returns `'manual'`, `'local'`, or undefined.
 */
export function normalizeMethod(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === '') return undefined
  if (['manual', 'site', 'cleverhumanizer', 'cleverhumanizer.ai', 'paste', 'manual-paste', 'yes', 'humanizer'].includes(text)) return 'manual'
  if (['local', 'local-only', 'rewrite', 'no', 'local-rewrite', 'local rewrite'].includes(text)) return 'local'
  return undefined
}

/**
 * Normalize the user's answer about faked/created terminal screenshots.
 * "no" and "yes" are accepted only for this question (the full phrase
 * "faked/created terminal screenshots allowed?" is what the agent asks).
 * @returns `'real-only'`, `'created-allowed'`, or undefined.
 */
export function normalizeScreenshotPolicy(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === '') return undefined
  const key = text.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if ([
    'real-only', 'real', 'real-screenshots-only', 'real-screenshot-only', 'real-screenshots',
    'no', 'n', 'false', 'not-allowed', 'disallow', 'disallowed', 'no-fakes', 'standard',
  ].includes(key)) return 'real-only'
  if ([
    'created-allowed', 'created', 'create-allowed', 'created-screenshots-allowed',
    'created-screenshots', 'yes', 'y', 'true', 'allowed', 'allow', 'faked',
    'fake', 'faked-allowed', 'faked-screenshots-allowed', 'yes-created-allowed',
  ].includes(key)) return 'created-allowed'
  return undefined
}

/** Read the lab setup, or an empty object. */
export function readLabSetup(stateDir) {
  return readJson(path.join(stateDir, SETUP_FILE), {}) ?? {}
}

/** Write the lab setup. */
export function writeLabSetup(stateDir, setup) {
  return writeJson(path.join(stateDir, SETUP_FILE), setup)
}

/** Whether the setup has been confirmed with every required value. */
export function isSetupConfirmed(setup) {
  return setup !== null && typeof setup === 'object'
    && String(setup.name ?? '').trim() !== ''
    && String(setup.srn ?? '').trim() !== ''
    && String(setup.subject ?? '').trim() !== ''
    && normalizeMethod(setup.humanizerMode) !== undefined
    && normalizeScreenshotPolicy(setup.screenshotPolicy) !== undefined
    && String(setup.confirmedAt ?? '').trim() !== ''
}

/** Missing pieces of a setup, as tool-ready names. */
export function setupGaps(setup) {
  const gaps = []
  if (String(setup?.name ?? '').trim() === '') gaps.push('name')
  if (String(setup?.srn ?? '').trim() === '') gaps.push('SRN')
  if (String(setup?.subject ?? '').trim() === '') gaps.push('subject')
  if (normalizeMethod(setup?.humanizerMode) === undefined) gaps.push('humanizer method')
  if (normalizeScreenshotPolicy(setup?.screenshotPolicy) === undefined) gaps.push('screenshot policy (Yes/No to faked/created terminal screenshots)')
  if (String(setup?.confirmedAt ?? '').trim() === '') gaps.push('user confirmation')
  return gaps
}

/**
 * The one question the agent asks at the start of every assignment.
 * Returns a user-ready message plus the payload reminder.
 */
export function setupQuestion(setup = {}) {
  const name = String(setup.name ?? '').trim()
  const srn = String(setup.srn ?? '').trim()
  const subject = String(setup.subject ?? '').trim()
  const values = [
    name === '' ? 'Name: MISSING' : `Name: ${name}`,
    srn === '' ? 'SRN: MISSING' : `SRN: ${srn}`,
    subject === '' ? 'Subject: MISSING' : `Subject: ${subject}`,
  ]
  return [
    'Ask the user once, in one short message, before starting the work:',
    '',
    `"Before I start, are these details correct? ${values.join(' | ')}"`,
    '"And how should I handle the report prose?',
    '  (A) Cleverhumanizer.ai - manual method. I give you each chunk, you paste it into the site and send the result back. Best writing quality, but it takes a few minutes of your time.',
    '  (B) Local rewrite - no site. I rewrite the prose in the locked student voice. Fast, and recorded honestly as local."',
    '"And: Are faked/created terminal screenshots allowed?',
    '  YES: when a terminal screenshot is asked for, you may create a realistic terminal window image from the recorded output (not a real screen capture).',
    '  NO: use real screenshots only. If none can be captured, say so."',
    '',
    'Then call `pes-alc setup` with name, srn, subject, humanizer_mode ("manual" or "local"), screenshot_policy ("created-allowed" for YES or "real-only" for NO), confirmed: true, and save: true.',
    'Never invent the details, and never choose the screenshot answer for the user or default it; if they did not answer, ask once more before confirming.',
  ].join('\n')
}

/** Record a confirmed setup in the lab state. */
export function confirmSetup(stateDir, setup) {
  const next = {
    name: String(setup.name ?? '').trim(),
    srn: String(setup.srn ?? '').trim(),
    subject: String(setup.subject ?? '').trim(),
    humanizerMode: normalizeMethod(setup.humanizerMode),
    screenshotPolicy: normalizeScreenshotPolicy(setup.screenshotPolicy),
    confirmedAt: String(setup.confirmedAt ?? '') !== '' ? setup.confirmedAt : nowIso(),
    updatedAt: nowIso(),
  }
  writeLabSetup(stateDir, next)
  return next
}