import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { HELP_PAGES } from '../src/help.js'

// Revision 2.0, step S4. The 48 / 72 / 48 / 24 hour limits are SmartFlow's own starting values, and an administrator
// can change them. They are not a legal or official deadline, and no wording may call them ARTA times.

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const guideText = guide => [guide.title, guide.purpose, ...guide.steps].join(' ')
const thresholdsPage = () => source('../src/pages/AdminThresholdsPage.jsx')

test('Thresholds help gives the starting values and says they can be changed', () => {
  const text = guideText(HELP_PAGES.adminThresholds)
  assert.match(text, /48 processing hours \(72 for an Approved Budget\) and 24 hours to record receipt/)
  assert.match(text, /starting values: change any of them/)
})

test('Thresholds help says these are SmartFlow’s own alert limits, not a legal or official deadline', () => {
  assert.match(guideText(HELP_PAGES.adminThresholds), /SmartFlow’s own alert limits, not a legal or official deadline/)
})

test('Offices help and the empty office state name the starting limits that apply without a rule', () => {
  assert.match(guideText(HELP_PAGES.adminOffices), /starting limits apply: 48 processing hours and 24 hours to record receipt/)
  assert.match(thresholdsPage(), /No custom rules for this office\. The starting limits apply: 48 processing hours and 24 hours to record receipt\./)
})

test('a new rule is offered with the same 48 and 24 hour starting values', () => {
  assert.match(thresholdsPage(), /useState\(['"]48['"]\)/)
  assert.match(thresholdsPage(), /useState\(['"]24['"]\)/)
})

test('no web wording calls the limits ARTA or Citizen’s Charter times', () => {
  for (const file of ['../src/help.js', '../src/pages/AdminThresholdsPage.jsx', '../src/pages/AdminOfficesPage.jsx']) {
    assert.doesNotMatch(source(file), /\bARTA\b|Anti-Red Tape|Citizen.?s Charter/i, file)
  }
})
