import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { DelayReasonPanel } = await server.ssrLoadModule('/src/components/DelayReason.jsx')

const options = [['incomplete_documents', 'Supporting papers incomplete or missing'], ['other', 'Other reason (describe it)']]
const entry = { id: 3, reason_label: 'Supporting papers incomplete or missing', note: 'No RFQ yet', office_name: 'Accounting Office', recorded_by_name: 'Ana', recorded_at: '2026-11-17 09:00:00' }
const props = { doc: { id: 'DOC-1' }, reasons: [], options, eligible: false, disabled: false, busy: false, open: false, code: '', note: '', needsNote: false, ready: false, error: '', id: 'x', onOpen() {}, onClose() {}, onCode() {}, onNote() {}, onSubmit() {} }
const render = extra => renderToStaticMarkup(React.createElement(DelayReasonPanel, { ...props, ...extra }))

test('nothing is shown when no reason exists and staff cannot record one', () => {
  assert.equal(render({}), '')
})

test('a recorded reason is shown with its office, person and note even when staff cannot add another', () => {
  const html = render({ reasons: [entry] })
  assert.match(html, /Why it is delayed/)
  assert.match(html, /Supporting papers incomplete or missing/)
  assert.match(html, /No RFQ yet/)
  assert.match(html, /Accounting Office/)
  assert.match(html, /Ana/)
  assert.doesNotMatch(html, /Record why it is delayed/)
})

test('an eligible staff member sees one button and the empty state, and the form says it records no handoff', () => {
  const html = render({ eligible: true, open: true })
  assert.match(html, /No reason has been recorded yet/)
  assert.match(html, /Record why it is delayed/)
  assert.match(html, /does not receive or send the folder/)
  assert.match(html, /Incomplete|Supporting papers incomplete or missing/)
})

test('the other reason asks for a description and the newest statement is listed first', () => {
  assert.match(render({ eligible: true, open: true, code: 'other', needsNote: true }), /Describe the reason/)
  const html = render({ reasons: [{ ...entry, id: 1, reason_label: 'Older reason' }, { ...entry, id: 2, reason_label: 'Newer reason' }] })
  assert.ok(html.indexOf('Newer reason') < html.indexOf('Older reason'))
})
