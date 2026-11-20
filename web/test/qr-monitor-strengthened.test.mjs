import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { QrMonitorContent } = await server.ssrLoadModule('/src/pages/AdminQrMonitorPage.jsx')
const render = props => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(QrMonitorContent, { onRetry() {}, onOutcome() {}, onExport() {}, onOpen() {}, outcome: 'all', loading: false, error: '', canReadExceptions: false, ...props })))

const data = {
  rows: [], exceptions: [], activity: [], suspicious: [], exceptionError: '',
  summary: { accepted: 30, rejected: 10 },
  topReasons: [{ code: 'wrong_office', count: 6, label: 'Scanned at the wrong office', advice: 'Only the office holding the folder, or the one it was sent to, can record it.' }],
  byOffice: [{ office_id: 2, office_code: 'BUD', office_name: 'Budget Office', accepted: 10, rejected: 5, rejected_percent: 33.3 }],
  daily: [{ day: '2026-11-17', accepted: 12, rejected: 4 }],
  repeatFolders: [{ document_id: 'DOC-2026-000009', refused: 4, last_at: '2026-11-17 10:00:00' }],
  labels: { active_folders: 20, expired: 2, expiring_30d: 3, never_issued: 0, basis: 'A QR label is valid for 180 days.' },
}

test('refusal reasons are shown in plain words with what to do, not as raw codes', () => {
  const html = render({ data })
  assert.match(html, /Why scans were refused/)
  assert.match(html, /Scanned at the wrong office/)
  assert.match(html, /Only the office holding the folder/)
  assert.doesNotMatch(html, />wrong_office</)
})

test('the monitor shows scans by office, per day and folders refused repeatedly', () => {
  const html = render({ data })
  assert.match(html, /Scans by office/)
  assert.match(html, /Budget Office \(BUD\)/)
  assert.match(html, /33\.3%/)
  assert.match(html, /Scans per day/)
  assert.match(html, /Nov 17, 2026/)
  assert.doesNotMatch(html, />2026-11-17</)
  assert.match(html, /Folders refused three or more times/)
  assert.match(html, /DOC-2026-000009/)
})

test('the scan log has its own heading, so it is not read as part of the per-day table', () => {
  const withLog = render({ data: { ...data, rows: [{ id: 1, created_at: '2026-11-17 09:00:00', document_id: 'DOC-2026-000009', username: 'sample.clerk', office_code: 'ACC', outcome: 'success', message: 'Received at Accounting Office.' }] } })
  assert.match(withLog, /Latest scans/)
  assert.ok(withLog.indexOf('Scans per day') < withLog.indexOf('Latest scans'), 'the log comes after the per-day table')
  assert.doesNotMatch(render({ data }), /Latest scans/, 'no heading when there is no log to show')
})

test('QR label status says how many labels are expired or expire soon and that a reprint is needed', () => {
  const html = render({ data })
  assert.match(html, /QR labels on folders still moving/)
  assert.match(html, /Expired, reprint/)
  assert.match(html, /Expire within 30 days/)
  assert.match(html, /180 days/)
})

test('older answers without the new fields still render and invent nothing', () => {
  const html = render({ data: { rows: [], exceptions: [], activity: [], suspicious: [], summary: { accepted: 0, rejected: 0 }, topReasons: [{ code: 'wrong_office', count: 2 }] } })
  assert.match(html, /wrong_office/)
  assert.doesNotMatch(html, /QR labels on folders still moving|Scans by office|Scans per day/)
})
