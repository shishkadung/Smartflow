import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../src/pages/ScanPage.jsx', import.meta.url), 'utf8')

test('Scan hides Receive, Send and File until the QR is scanned or the staff member says it cannot be scanned', () => {
  assert.match(source, /const scanned = Boolean\(qrPayload\) \|\| idConfirmed/)
  assert.match(source, /const needsScan = Boolean\(doc\) && user\.role === 'staff' && !scanned/)
  const gate = source.indexOf('{needsScan ? <div className="scan-needs-qr"')
  const receive = source.indexOf("Receive this folder")
  const handoff = source.indexOf('<FolderHandoff')
  assert.ok(gate > 0 && gate < receive && gate < handoff, 'the scan step comes before every action')
  assert.match(source, /I cannot scan\. Continue with the ID/)
})

test('looking up another folder starts unconfirmed again', () => {
  const lookup = source.slice(source.indexOf('async function lookup('), source.indexOf('async function pasteLookup'))
  assert.match(lookup, /setIdConfirmed\(false\)/)
})
