/**
 * Chunk-level type-noise application for PES-ALC prose.
 *
 * Every accepted rewritten chunk gets one fresh random strength in
 * [0.0005, 0.0015] and a fresh 32-bit seed; both are persisted in prose.json
 * together with the noisy result and the clean rewrite. The range is
 * deliberately low so a paragraph usually gets zero or one typo. Choosing the
 * strength and applying the noise happens after the rewrite passed validation.
 */
import { randomBytes } from 'node:crypto'
import { generateTypos, TYPOGEN_VERSION } from './inject-typo.js'
import { nowIso } from './util.js'
import { placeholderViolations, styleViolations } from './style-rules.js'
import { lintLocalStyle } from './local-humanize.js'

export const TYPO_STRENGTH_MIN = 0.0005
export const TYPO_STRENGTH_MAX = 0.0015
export const TYPO_NOISE_ENGINE = 'inject-typo'

// Earlier builds drew noise in [0.004, 0.01]. Stored provenance from that range
// must keep verifying; only new chunks use the subtler range above.
const LEGACY_TYPO_STRENGTH_MIN = 0.004
const LEGACY_TYPO_STRENGTH_MAX = 0.01

function roundStrength(value) {
  return Math.round(value * 1e6) / 1e6
}

function strengthInRange(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

/** Map four random bytes (a uint32) to a uniform strength in the closed range. */
export function strengthFromRandom(bytes) {
  if (!bytes || typeof bytes.readUInt32BE !== 'function' || bytes.length < 4) {
    throw new TypeError('strengthFromRandom needs at least four random bytes')
  }
  const unit = bytes.readUInt32BE(0) / 0x100000000
  return Math.min(TYPO_STRENGTH_MAX, Math.max(TYPO_STRENGTH_MIN, roundStrength(TYPO_STRENGTH_MIN + unit * (TYPO_STRENGTH_MAX - TYPO_STRENGTH_MIN))))
}

/**
 * Apply the TypoGen noise once to one rewritten chunk.
 * @param text - clean rewritten chunk.
 * @param options - optional { strength, seed } for tests; production draws fresh values.
 * @returns { result, noise } where noise is the persisted provenance record.
 */
export function applyChunkTypoNoise(text, options = {}) {
  const clean = String(text ?? '')
  let strength = options.strength
  let seed = options.seed
  if (strength === undefined || seed === undefined) {
    const bytes = randomBytes(8)
    if (strength === undefined) strength = strengthFromRandom(bytes.subarray(0, 4))
    if (seed === undefined) seed = bytes.readUInt32BE(4)
  }
  if (!strengthInRange(strength, TYPO_STRENGTH_MIN, TYPO_STRENGTH_MAX)) {
    throw new RangeError('type-noise strength must be between ' + TYPO_STRENGTH_MIN + ' and ' + TYPO_STRENGTH_MAX)
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xFFFFFFFF) throw new TypeError('type-noise seed must be a 32-bit unsigned integer')
  const result = generateTypos(clean, strength, seed)
  return {
    result,
    noise: {
      generator: TYPO_NOISE_ENGINE,
      version: TYPOGEN_VERSION,
      strength,
      seed,
      appliedAt: nowIso(),
    },
  }
}

/**
 * True when a noisy candidate introduces no new gate style violation, no new
 * placeholder match, and (for local rewrites) no new local-voice lint error
 * compared with its clean rewrite. Leading Q1./1. answer markers required by
 * G9 must stay exact. The clean rewrite already passed its own validation;
 * this only guards what type noise newly introduced.
 */
/** Leading Q1./Q 1./1. answer markers required by G9 must survive noise byte-for-byte. */
function answerMarkersPreserved(clean, noisy) {
  const cleanLines = String(clean).split(/\r?\n/)
  const noisyLines = String(noisy).split(/\r?\n/)
  if (cleanLines.length !== noisyLines.length) return false
  const markerOf = line => {
    const match = line.match(/^[ \t]*(Q[ \t]?\d+[.):]|\d+[.)])/i)
    return match === null ? null : match[1]
  }
  for (let index = 0; index < cleanLines.length; index += 1) {
    const cleanMarker = markerOf(cleanLines[index])
    if (cleanMarker !== null && markerOf(noisyLines[index]) !== cleanMarker) return false
  }
  return true
}

export function noiseIsAcceptable(clean, noisy, mode = 'manual') {
  if (!answerMarkersPreserved(clean, noisy)) return false
  const cleanStyle = new Set(styleViolations(clean).map(entry => entry.phrase))
  if (styleViolations(noisy).some(entry => !cleanStyle.has(entry.phrase))) return false
  const cleanPlaceholders = new Set(placeholderViolations(clean))
  if (placeholderViolations(noisy).some(match => !cleanPlaceholders.has(match))) return false
  if (mode === 'local') {
    const cleanErrors = new Set(lintLocalStyle(clean).errors)
    if (lintLocalStyle(noisy).errors.some(error => !cleanErrors.has(error))) return false
  }
  return true
}

/**
 * Check persisted type-noise provenance against the clean and final strings.
 * This is what G12 and the submit guard use to reject missing/stale metadata.
 */
export function verifyChunkTypoNoise(cleanResult, result, typeNoise) {
  if (typeof cleanResult !== 'string' || typeof result !== 'string') return false
  if (typeNoise === null || typeof typeNoise !== 'object') return false
  if (typeNoise.generator !== TYPO_NOISE_ENGINE || typeof typeNoise.version !== 'string') return false
  const currentRange = strengthInRange(typeNoise.strength, TYPO_STRENGTH_MIN, TYPO_STRENGTH_MAX)
  const legacyRange = strengthInRange(typeNoise.strength, LEGACY_TYPO_STRENGTH_MIN, LEGACY_TYPO_STRENGTH_MAX)
  if (!currentRange && !legacyRange) return false
  if (typeof typeNoise.seed !== 'number' || !Number.isInteger(typeNoise.seed) || typeNoise.seed < 0 || typeNoise.seed > 0xFFFFFFFF) return false
  const strength = typeNoise.strength
  const seed = typeNoise.seed
  try {
    return result === generateTypos(cleanResult, strength, seed)
  } catch {
    return false
  }
}
