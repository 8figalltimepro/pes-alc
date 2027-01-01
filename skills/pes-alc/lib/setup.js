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


/** Normalize a subject label into the local profile's subject key. */
export function subjectKey(subject) {
  return String(subject ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
}

/** Remembered preferences for one subject, or undefined. */
export function findSubjectProfile(profile, subject) {
  const key = subjectKey(subject)
  if (key === '' || profile === null || typeof profile !== 'object') return undefined
  const record = profile.subjects?.[key]
  return record !== null && typeof record === 'object' && !Array.isArray(record) ? record : undefined
}

/** Names of subjects with remembered preferences, for status output. */
export function savedSubjectNames(profile) {
  if (profile === null || typeof profile !== 'object' || profile.subjects === null || typeof profile.subjects !== 'object') return []
  return Object.values(profile.subjects)
    .filter(record => record !== null && typeof record === 'object' && typeof record.subject === 'string' && record.subject.trim() !== '')
    .map(record => record.subject.trim())
}

/**
 * Merge one confirmed setup into the local profile: top-level identity plus a
 * per-subject preference record. Other subject records are preserved.
 */
export function rememberSubjectSetup(profile, setup = {}, at = nowIso()) {
  const existing = profile !== null && typeof profile === 'object' && !Array.isArray(profile) ? profile : {}
  const wanted = {}
  for (const key of ['name', 'srn', 'subject']) {
    if (typeof setup[key] === 'string' && setup[key].trim() !== '') wanted[key] = setup[key].trim()
  }
  if (Object.keys(wanted).length === 0) return { profile: existing, changed: false }
  const next = { ...existing, ...wanted, version: 2, savedAt: at }
  const key = subjectKey(setup.subject)
  const method = normalizeMethod(setup.humanizerMode)
  const policy = normalizeScreenshotPolicy(setup.screenshotPolicy)
  if (key !== '' && (method !== undefined || policy !== undefined)) {
    const subjects = existing.subjects !== null && typeof existing.subjects === 'object' && !Array.isArray(existing.subjects)
      ? { ...existing.subjects } : {}
    const previous = findSubjectProfile(existing, setup.subject) ?? {}
    subjects[key] = {
      ...previous,
      subject: String(setup.subject ?? previous.subject ?? '').trim(),
      name: wanted.name ?? String(previous.name ?? ''),
      srn: wanted.srn ?? String(previous.srn ?? ''),
      ...(method !== undefined ? { humanizerMode: method } : {}),
      ...(policy !== undefined ? { screenshotPolicy: policy } : {}),
      updatedAt: at,
    }
    next.subjects = subjects
  }
  return { profile: next, changed: true }
}

/** Record or reuse the created-screenshot look for an existing saved subject. */
export function rememberSubjectCreatedLook(profile, subject, look = {}, at = nowIso()) {
  const existing = profile !== null && typeof profile === 'object' && !Array.isArray(profile) ? profile : {}
  const key = subjectKey(subject)
  if (key === '' || existing.subjects === null || typeof existing.subjects !== 'object') return existing
  const previous = findSubjectProfile(existing, subject)
  if (previous === undefined) return existing
  const record = {
    seed: typeof look.seed === 'string' && look.seed.trim() !== '' ? look.seed : '',
    style: typeof look.style === 'string' && look.style.trim() !== '' ? look.style : '',
    chrome: typeof look.chrome === 'string' ? look.chrome : '',
  }
  if (record.seed === '' || record.style === '') return existing
  const oldLook = previous.createdLook !== null && typeof previous.createdLook === 'object' ? previous.createdLook : {}
  if (oldLook.seed === record.seed && oldLook.style === record.style && oldLook.chrome === record.chrome) return existing
  return {
    ...existing,
    version: 2,
    subjects: {
      ...existing.subjects,
      [key]: {
        ...previous,
        createdLook: { ...record, updatedAt: at },
        updatedAt: at,
      },
    },
  }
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
    ...(setup.profileSaved === true ? { profileSaved: true } : {}),
  }
  writeLabSetup(stateDir, next)
  return next
}
