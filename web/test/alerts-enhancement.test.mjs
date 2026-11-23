import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { AlertsContent, lateLabel } = await server.ssrLoadModule('/src/pages/AlertsPage.jsx')
const props = { user: { role: 'admin' }, loading: false, filter: 'all', error: '', onFilter() {}, onRetry() {}, onOpen() {} }
const late = (id, office, hoursLate, extra = {}) => ({ document_id: id, document_title: `Title ${id}`, kind: 'delayed', last_status: 'IN', last_office_name: office, hours_pending: 100, hours_until_due: -hoursLate, due_at: '2026-10-25 13:39:00', detail: `At ${office} · over the 48-hour limit (due Oct 25, 2026 1:39 PM)`, ...extra })
const html = (alerts, filter = 'all') => renderToStaticMarkup(React.createElement(AlertsContent, { ...props, alerts, filter }))
const css = () => readFileSync(new URL('../src/clarity-pages.css', import.meta.url), 'utf8')

test('an overdue folder says how late it is in plain words, and nothing when the server did not say', () => {
  assert.equal(lateLabel(late('A', 'X', 75)), '3 days late')
  assert.equal(lateLabel(late('A', 'X', 24)), '1 day late')
  assert.equal(lateLabel(late('A', 'X', 5.2)), '6 hours late')
  assert.equal(lateLabel(late('A', 'X', 1)), '1 hour late')
  assert.equal(lateLabel({ kind: 'delayed' }), '')
  assert.equal(lateLabel({ kind: 'delayed', hours_until_due: null }), '')
  assert.equal(lateLabel({ kind: 'due_soon', hours_until_due: -5 }), '')
  assert.equal(lateLabel({ kind: 'delayed', hours_until_due: 3 }), '')
})

test('alerts are a table like Documents: one row each with ID, folder, office, status and due, the most urgent first', () => {
  const out = html([late('DOC-1', 'Budget Office', 10), late('DOC-2', 'Engineering Office', 100), { document_id: 'DOC-3', kind: 'unconfirmed', last_status: 'OUT', last_office_name: 'Budget Office', hours_pending: 60, due_at: '2026-10-26 09:00:00', detail: 'Sent · not received after 48 hours (due Oct 26)' }])
  const table = out.slice(out.indexOf('<table'), out.indexOf('</table>'))
  for (const heading of ['Tracking ID', 'Folder', 'Office', 'Status', 'Due']) assert.match(table, new RegExp(`<th scope="col">${heading}</th>`))
  assert.equal((table.match(/<tr class="alert-table__row"/g) || []).length, 3)
  assert.ok(table.indexOf('DOC-2') < table.indexOf('DOC-1'), 'the longest overdue comes first')
  assert.ok(table.indexOf('DOC-1') < table.indexOf('DOC-3'), 'a receipt not recorded comes after the overdue ones')
  assert.match(table, /4 days late/)
  assert.match(table, /Sent from Budget Office/)
  assert.match(table, /Over the 48-hour limit<\/span>/, 'the Folder cell keeps what is wrong; office and due are their own columns')
  assert.match(table, /<td>Oct 25, 2026/, 'the due time has its own column')
  assert.match(table, /aria-label="Open DOC-1: Title DOC-1"/, 'each ID is a real button')
  assert.doesNotMatch(out, /<details/, 'no office groups')
})

test('the pill falls back to Overdue, and the phone list keeps the flat rows with every fact', () => {
  const out = html([late('DOC-1', 'Engineering Office', 10, { hours_until_due: undefined })])
  assert.match(out, />Overdue</)
  const phone = out.slice(out.indexOf('mobile-document-list'))
  assert.match(phone, /DOC-1/)
  assert.match(phone, /over the 48-hour limit \(due Oct 25, 2026 1:39 PM\)/)
})

test('the table keeps 44px ID buttons, 15 and 16px words and the 3px outline, with no coloured edge stripes', () => {
  const sheet = css()
  const part = sheet.slice(sheet.indexOf('/* Alerts: a table like Documents'))
  assert.match(part, /\.alert-table__open \{[^}]*min-height: 44px;/)
  assert.match(part, /\.alert-table td strong \{ display: block; font-size: 16px; \}/)
  assert.match(part, /\.alert-table__detail \{[^}]*font-size: 15px/)
  assert.match(part, /\.alert-table__open:focus-visible \{ outline: 3px solid/)
  assert.doesNotMatch(part, /border-left|border-inline-start/)
})

test('notifications show beside the alerts with their title, detail and an open button, and nothing when there are none', () => {
  const notices = [
    { type: 'request_new', request_id: 7, request_code: 'REQ-1', title: 'REQ-1 · A request is waiting for your office', detail: 'From Budget Office. Please pull a folder.', at: '2026-11-23 10:00:00' },
    { type: 'signup_pending', request_id: null, title: 'A sign-up is waiting for approval', detail: 'Open Users to approve or decline.', at: '2026-11-23 09:00:00' },
  ]
  const withNotices = renderToStaticMarkup(React.createElement(AlertsContent, { ...props, alerts: [], notices }))
  assert.match(withNotices, /aria-label="Notifications"/)
  assert.match(withNotices, /A request is waiting for your office/)
  assert.match(withNotices, /A sign-up is waiting for approval/)
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(AlertsContent, { ...props, alerts: [], notices: [] })), /Notifications/)
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(AlertsContent, { ...props, alerts: null, notices })), /aria-label="Notifications"/)
})
