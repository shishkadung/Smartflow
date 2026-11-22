import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { FolderReminderPanel } = await server.ssrLoadModule('/src/components/FolderReminder.jsx')
const { AlertsContent } = await server.ssrLoadModule('/src/pages/AlertsPage.jsx')
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props))

const doc = { id: 'DOC-2026-000001', current_status: 'IN', current_office_name: 'Budget Office', destination_office_name: null }
const base = { doc, reminders: [], eligible: true, disabled: false, busy: false, open: false, message: '', error: '', id: 'x', onOpen() {}, onClose() {}, onMessage() {}, onSubmit() {} }
const sample = { id: 1, to_office_name: 'Budget Office', to_office_code: 'BUD', from_office_code: 'ACC', message: 'Please act today.', sent_by_name: 'Ana Reyes', sent_at: '2026-11-22 09:00:00', current: true }

test('an eligible sender sees one Remind button naming the office, and no reminder yet', () => {
  const html = render(FolderReminderPanel, base)
  assert.ok(html.includes('Remind Budget Office'))
  assert.ok(html.includes('No reminder has been sent for this folder.'))
})

test('a folder that was sent and not received names the destination office', () => {
  const html = render(FolderReminderPanel, { ...base, doc: { ...doc, current_status: 'OUT', destination_office_name: 'Treasury Office' } })
  assert.ok(html.includes('Remind Treasury Office'))
})

test('someone who cannot send sees nothing, or only the reminders already sent', () => {
  assert.equal(render(FolderReminderPanel, { ...base, eligible: false }), '')
  const html = render(FolderReminderPanel, { ...base, eligible: false, reminders: [sample] })
  assert.ok(html.includes('To Budget Office') && html.includes('Please act today.') && html.includes('Ana Reyes (ACC)'))
  assert.ok(!html.includes('Remind Budget Office'))
})

test('a reminder from an earlier wait says the folder has moved on', () => {
  assert.ok(render(FolderReminderPanel, { ...base, eligible: false, reminders: [{ ...sample, current: false }] }).includes('folder has moved on since'))
})

test('the dialog says it records no handoff and shows a failed send', () => {
  const html = render(FolderReminderPanel, { ...base, open: true, error: 'The folder moved since you opened it.' })
  assert.ok(html.includes('It does not receive or send the folder.'))
  assert.ok(html.includes('The folder moved since you opened it.'))
})

const alertProps = { alerts: [], error: '', loading: false, filter: 'all', onFilter() {}, onRetry() {}, onOpen() {} }

test('Alerts lists reminders sent to the office, with the message and who sent it, and opens the folder', () => {
  const html = render(AlertsContent, { ...alertProps, reminders: [{ id: 3, document_id: 'DOC-2026-000001', document_title: 'Road repair DV', message: 'Please act today.', sent_by_name: 'Ana Reyes', from_office_code: 'ACC', sent_at: '2026-11-22 09:00:00' }] })
  assert.ok(html.includes('Reminders from other offices'))
  assert.ok(html.includes('Road repair DV') && html.includes('Please act today.') && html.includes('From Ana Reyes (ACC)'))
  assert.ok(html.includes('aria-label="Open DOC-2026-000001: Road repair DV"'))
})

test('Alerts shows no reminder section when there are none or the read failed', () => {
  assert.ok(!render(AlertsContent, { ...alertProps, reminders: [] }).includes('Reminders from other offices'))
  assert.ok(!render(AlertsContent, { ...alertProps, alerts: null, reminders: null, error: 'Connection lost' }).includes('Reminders from other offices'))
})
