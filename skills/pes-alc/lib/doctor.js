/**
 * Environment probe: tells the agent what this machine already provides so it
 * never wastes turns searching for converters, PDF readers or capture methods.
 * No installs and no network access.
 */
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { capabilities } from './capture.js'
import { createdRendererInfo } from './created.js'
import { normalizeScreenshotPolicy, readLabSetup, savedSubjectNames, SCREENSHOT_POLICY_LABELS } from './setup.js'
import { findSoffice } from './report-output.js'
import { VERSION } from './version.js'
import { binaryCandidates, exists, findExecutable, isFile, profileFile, readJson } from './util.js'

function line(label, value) {
  return `${String(label).padEnd(22)} ${value}`
}

function hasPythonPdf() {
  const python = binaryCandidates(['python3', 'python'], ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'])
    .find(candidate => path.isAbsolute(candidate) ? isFile(candidate) : findExecutable(candidate) !== undefined)
  if (python === undefined) return { python: undefined, pypdf: false }
  const run = spawnSync(python, ['-c', 'import pypdf'], { encoding: 'utf8', timeout: 8000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  const run2 = run.status === 0 ? run : spawnSync(python, ['-c', 'import PyPDF2'], { encoding: 'utf8', timeout: 8000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  return { python, pypdf: run.status === 0 || run2.status === 0 }
}

/** Build the doctor report for a lab folder. */
export function doctorText({ labDir, stateDir, config = {} }) {
  const caps = capabilities()
  const nodeMajor = Number(String(process.versions.node).split('.')[0])
  const libreoffice = findSoffice()
  const pdftotext = findExecutable(['pdftotext'])
  const pdfinfo = findExecutable(['pdfinfo'])
  const { python, pypdf } = hasPythonPdf()
  const profile = profileFile()
  const savedProfile = readJson(profile, {}) ?? {}
  const subjectNames = savedSubjectNames(savedProfile)
  const gate = readJson(path.join(stateDir, 'gate-report.json'), undefined)
  const stateExists = exists(stateDir)
  const screenshotPolicy = normalizeScreenshotPolicy(readLabSetup(stateDir).screenshotPolicy)
  const created = createdRendererInfo()
  const pdfEnabled = config.reportPdf !== false
  const pdfCopy = !pdfEnabled
    ? 'disabled by configuration (DOCX is the final report)'
    : (libreoffice === undefined ? 'not available - LibreOffice not found; DOCX is the final report' : 'available via LibreOffice (' + libreoffice + ')')
  const finalFormat = !pdfEnabled
    ? 'DOCX (PDF copy disabled by configuration)'
    : (libreoffice === undefined ? 'DOCX (no LibreOffice for a PDF copy)' : 'PDF copy, with the DOCX source kept')
  const lines = [
    'PES-ALC doctor',
    '',
    line('PES-ALC', VERSION + ' (Node ' + process.versions.node + ', ' + process.platform + ' ' + process.arch + ')'),
    line('Node.js', nodeMajor >= 20 ? 'OK (' + process.version + ', >=20 required)' : 'TOO OLD (' + process.version + '); install Node.js 20 or newer'),
    line('Lab folder', labDir + ' (state: ' + (stateExists ? '.pes-alc present' : 'no state yet') + ')'),
    line('Profile', profile + (isFile(profile) ? ' (saved defaults present' + (subjectNames.length > 0 ? '; remembered subjects: ' + subjectNames.join(', ') : '') + ')' : ' (no saved defaults)')),
    '',
    'Report output',
    line('DOCX', 'native, no extra tool needed (always built)'),
    line('PDF copy', pdfCopy),
    '',
    'PDF text readers (brief intake)',
    line('pdftotext', pdftotext === undefined ? 'not found (will try Python pypdf)' : 'OK (' + pdftotext + ')'),
    line('Python', python === undefined ? 'not found' : 'found (' + python + '), pypdf ' + (pypdf ? 'available' : 'not installed')),
    line('pdfinfo', pdfinfo === undefined ? 'not found (page count falls back to Python)' : 'OK (' + pdfinfo + ')'),
    line('DOCX/TXT/MD/ipynb', 'native, no extra tool needed'),
    '',
    'Screenshots',
    line('policy', screenshotPolicy === undefined ? 'NOT ANSWERED - ask: Are faked/created terminal screenshots allowed?' : SCREENSHOT_POLICY_LABELS[screenshotPolicy] + ' (' + screenshotPolicy + ')'),
    line('created renderer', created.ready ? 'ready - ' + created.browser : 'not found (install Chrome, Chromium or Edge; or screenshot the generated HTML with a harness browser tool)'),
    line('platform', caps.platform + ' ' + caps.arch),
    line('terminal capture', caps.terminal?.ready ? 'READY - ' + caps.terminal.method : 'not ready'),
    line('window capture', caps.window?.ready ? 'ready' : 'not ready'),
    line('screen capture', caps.screen?.ready ? 'ready' : 'not ready'),
    line('tools', JSON.stringify({ terminal: caps.terminal?.tools ?? [], window: caps.window?.tools ?? [], screen: caps.screen?.tools ?? [], session: caps.terminal?.session })),
    ...(caps.terminal?.notes ?? []).map(note => '  note: ' + note),
    ...(caps.window?.notes ?? []).map(note => '  note: ' + note),
    '  Harness tools: not visible from the shell. If your harness exposes a computer-use or browser',
    '  screenshot tool, that is rung 2: screenshot the real window, save the file, then run',
    '  "pes-alc capture commit --path <file> --name <ledger path> --source computer".',
    ...(screenshotPolicy === 'created-allowed'
      ? ['  The user allowed faked/created terminal screenshots: use "pes-alc capture created --text-file <transcript> --name <ledger path> [--seed <id>] [--style auto|macos|gnome]"', '  (the most realistic created path: first capture fixes one of four Mac/Linux base report looks; later captures vary only crop and centering, rendered via local Chromium). A real capture is also valid.']
      : screenshotPolicy === 'real-only'
        ? ['  The user said NO to faked/created terminal screenshots: use real captures only.']
        : ['  Ask the user explicitly "Are faked/created terminal screenshots allowed?" and record it with "pes-alc setup --screenshot-policy ... --confirmed".']),
    '',
    'Report pipeline',
    line('final format', finalFormat),
    line('last gate', gate === undefined ? 'not run yet' : (gate.ok ? 'PASS' : 'FAIL') + ' at ' + gate.ranAt),
    '',
    'Result: ' + (nodeMajor >= 20 ? 'required tools are present.' : 'some required tools are missing (see above); PES-ALC still runs and reports exactly what is blocked.'),
  ]
  return lines.join('\n')
}
