/**
 * TypoGen: a dependency-free JavaScript adaptation of
 * https://github.com/jeqcho/inject-typo (upstream commit
 * 8a0348172d3889b59e8327dcebd104aacf63ca52, package version 0.1.0).
 *
 * The upstream project is MIT licensed:
 *
 * MIT License
 *
 * Copyright (c) 2025 Jay Chooi
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * PES-ALC's use is deliberately narrower than the upstream library: only ASCII
 * letters are eligible. Digits, whitespace, punctuation and symbols are never
 * changed, so numeric provenance and report facts remain exact. The error
 * types and their probabilities, keyboard adjacency map and substitution/
 * deletion/insertion/transposition behavior match the upstream TypoGen model.
 * The deterministic PRNG is a small JS implementation rather than Python's
 * Mersenne Twister, so output for a given seed is reproducible here but is not
 * byte-identical to upstream Python output.
 */
import { randomBytes } from 'node:crypto'

export const TYPOGEN_VERSION = '0.1.0'
export const TYPOGEN_UPSTREAM_URL = 'https://github.com/jeqcho/inject-typo'
export const TYPOGEN_UPSTREAM_COMMIT = '8a0348172d3889b59e8327dcebd104aacf63ca52'

/** Error type probabilities from Conijn et al. (2019), as used upstream. */
export const DEFAULT_ERROR_PROBS = Object.freeze({
  substitution: 0.57,
  insertion: 0.18,
  transposition: 0.13,
  deletion: 0.11,
})

/** QWERTY keyboard adjacency map copied from the upstream inject-typo package. */
export const KEY_ADJACENCY = Object.freeze({
  q: Object.freeze(['w', 'a', 's']),
  w: Object.freeze(['q', 'e', 'a', 's', 'd']),
  e: Object.freeze(['w', 'r', 's', 'd', 'f']),
  r: Object.freeze(['e', 't', 'd', 'f', 'g']),
  t: Object.freeze(['r', 'y', 'f', 'g', 'h']),
  y: Object.freeze(['t', 'u', 'g', 'h', 'j']),
  u: Object.freeze(['y', 'i', 'h', 'j', 'k']),
  i: Object.freeze(['u', 'o', 'j', 'k', 'l']),
  o: Object.freeze(['i', 'p', 'k', 'l']),
  p: Object.freeze(['o', 'l']),
  a: Object.freeze(['q', 'w', 's', 'z']),
  s: Object.freeze(['q', 'w', 'e', 'a', 'd', 'z', 'x']),
  d: Object.freeze(['w', 'e', 'r', 's', 'f', 'x', 'c']),
  f: Object.freeze(['e', 'r', 't', 'd', 'g', 'c', 'v']),
  g: Object.freeze(['r', 't', 'y', 'f', 'h', 'v', 'b']),
  h: Object.freeze(['t', 'y', 'u', 'g', 'j', 'b', 'n']),
  j: Object.freeze(['y', 'u', 'i', 'h', 'k', 'n', 'm']),
  k: Object.freeze(['u', 'i', 'o', 'j', 'l', 'm']),
  l: Object.freeze(['i', 'o', 'p', 'k']),
  z: Object.freeze(['a', 's', 'x']),
  x: Object.freeze(['s', 'd', 'z', 'c']),
  c: Object.freeze(['d', 'f', 'x', 'v']),
  v: Object.freeze(['f', 'g', 'c', 'b']),
  b: Object.freeze(['g', 'h', 'v', 'n']),
  n: Object.freeze(['h', 'j', 'b', 'm']),
  m: Object.freeze(['j', 'k', 'n']),
})

const ASCII_LOWER = 'abcdefghijklmnopqrstuvwxyz'

function isAsciiLetter(char) {
  return typeof char === 'string' && char.length === 1 && ((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z'))
}

function validateInputs(text, strength, seed) {
  if (typeof text !== 'string') throw new TypeError('text must be a string')
  if (typeof strength !== 'number' || Number.isNaN(strength)) throw new TypeError('strength must be a number')
  if (!(strength >= 0 && strength <= 1)) throw new RangeError('strength must be in [0.0, 1.0]')
  if (seed !== undefined && seed !== null && (!Number.isInteger(seed) || seed < 0 || seed > 0xFFFFFFFF)) {
    throw new TypeError('seed must be a 32-bit unsigned integer or undefined')
  }
}

/** A deterministic 32-bit PRNG (Mulberry32) seeded from the seed, or fresh bytes when omitted. */
function createRng(seed) {
  let state = seed === undefined || seed === null
    ? randomBytes(4).readUInt32BE(0)
    : (Number(seed) >>> 0)
  function random() {
    state = (state + 0x6D2B79F5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    random,
    choice(list) { return list[Math.floor(random() * list.length)] },
  }
}

function selectErrorType(rng, errorProbs) {
  const roll = rng.random()
  let cumulative = 0
  for (const [type, probability] of Object.entries(errorProbs)) {
    cumulative += probability
    if (roll < cumulative) return type
  }
  return Object.keys(errorProbs)[Object.keys(errorProbs).length - 1]
}

function getAdjacentKey(char, rng) {
  const lower = char.toLowerCase()
  if (Object.prototype.hasOwnProperty.call(KEY_ADJACENCY, lower)) {
    const adjacent = rng.choice(KEY_ADJACENCY[lower])
    return char === char.toUpperCase() ? adjacent.toUpperCase() : adjacent
  }
  const replacement = rng.choice(ASCII_LOWER)
  return char === char.toUpperCase() ? replacement.toUpperCase() : replacement
}

function applyError(chars, index, errorType, rng) {
  const char = chars[index]
  if (errorType === 'deletion') {
    // Upstream removes the character whenever the whole string has at least two
    // characters. PES-ALC protects single-letter words too: deleting the only
    // letter of a token would leave a double space and change word count, so
    // that case falls back to a substitution.
    if (chars.length >= 2) {
      let start = index
      while (start > 0 && isAsciiLetter(chars[start - 1])) start -= 1
      let end = index
      while (end + 1 < chars.length && isAsciiLetter(chars[end + 1])) end += 1
      if (end - start + 1 > 1) {
        chars.splice(index, 1)
        return
      }
    }
    chars[index] = getAdjacentKey(char, rng)
    return
  }
  if (errorType === 'insertion') {
    chars.splice(index + 1, 0, getAdjacentKey(char, rng))
    return
  }
  if (errorType === 'transposition') {
    if (index < chars.length - 1 && isAsciiLetter(chars[index + 1])) {
      const next = chars[index + 1]
      chars[index + 1] = char
      chars[index] = next
    } else {
      // Upstream falls back to substitution at the last position. PES-ALC also
      // does so when the next character is punctuation or whitespace, keeping
      // non-letter characters untouched.
      chars[index] = getAdjacentKey(char, rng)
    }
    return
  }
  if (errorType === 'substitution') chars[index] = getAdjacentKey(char, rng)
}

/**
 * Introduce rule-based typographic noise into letters of text.
 *
 * @param text - input string.
 * @param strength - per-letter probability of a typo, in [0, 1].
 * @param seed - optional integer seed for deterministic output.
 * @param options - optional { errorProbs }; defaults to DEFAULT_ERROR_PROBS.
 * @returns the noisy string; non-letter characters are never changed.
 */
export function generateTypos(text, strength, seed = undefined, options = {}) {
  validateInputs(text, strength, seed)
  if (text === '' || strength === 0) return text
  const rng = createRng(seed)
  const errorProbs = options.errorProbs ?? DEFAULT_ERROR_PROBS
  const chars = Array.from(text)
  const positions = []
  for (let index = 0; index < chars.length; index += 1) {
    if (isAsciiLetter(chars[index]) && rng.random() < strength) positions.push(index)
  }
  for (let p = positions.length - 1; p >= 0; p -= 1) {
    const index = positions[p]
    if (index >= chars.length || !isAsciiLetter(chars[index])) continue
    const errorType = selectErrorType(rng, errorProbs)
    applyError(chars, index, errorType, rng)
  }
  return chars.join('')
}
