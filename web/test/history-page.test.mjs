import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, transformWithOxc } from 'vite'
import { formatWhen, isRegistrationReceipt, movementNote, parseTrackingId } from '../src/tracking.js'
import { custodyReportReturnPath } from '../src/report-navigation.js'
import { groupByDay, joinRegistration, routeStops, splitWhen } from '../src/history-trail.js'
import { receiptIsPlain } from '../src/receipt-evidence.js'
import { isRestrictedFolder, restrictedFolderNote } from '../src/folder-access.js'

// 22 November 2026: the History page puts each day of a folder's trail under one heading, shows the full folder summary
// that Documents uses, and lists the office's daily log two lines to a row. No custody data or permission changed.

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { HistoryTimeline } = await server.ssrLoadModule('/src/pages/HistoryPage.jsx')
const { default: DocumentSummary } = await server.ssrLoadModule('/src/components/DocumentSummary.jsx')
const { FolderReceiptEvidence } = await server.ssrLoadModule('/src/components/DocumentJourney.jsx')
const trail = props => renderToStaticMarkup(React.createElement(HistoryTimeline, props))

test('a time is split into its day and its clock, and anything unreadable is kept as written', () => {
  const when = splitWhen('2026-10-01 09:05:00')
  assert.equal(when.key, '2026-10-01')
  assert.equal(when.day, 'Thursday, October 1, 2026')
  assert.match(when.clock, /^9:05\sAM$/)
  assert.equal(when.iso, '2026-10-01T09:05:00')
  for (const missing of ['', '   ', null, undefined]) assert.deepEqual(splitWhen(missing), { key: '', day: 'Date not recorded', clock: '', iso: '' })
  assert.deepEqual(splitWhen('last Tuesday'), { key: '', day: 'Date not recorded', clock: 'last Tuesday', iso: '' })
})

test('events on one day share one heading, a new day starts a new one, and the order is never changed', () => {
  const days = groupByDay([
    { key: 'a', at: '2026-10-01 23:59:00' },
    { key: 'b', at: '2026-10-02 00:01:00' },
    { key: 'c', at: '2026-10-02 08:00:00' },
  ])
  assert.deepEqual(days.map(day => [day.label, day.events.map(event => event.key)]), [['Thursday, October 1, 2026', ['a']], ['Friday, October 2, 2026', ['b', 'c']]])
  assert.match(days[1].events[0].when.clock, /^12:01\sAM$/)
  const unknown = groupByDay([{ key: 'x', at: '' }, { key: 'y', at: '2026-10-01 08:00:00' }])
  assert.deepEqual(unknown.map(day => day.label), ['Date not recorded', 'Thursday, October 1, 2026'])
})

const movements = [
  { id: 1, status: 'IN', office_name: 'Engineering', user_name: 'Receiving clerk', scanned_at: '2026-10-01 08:00:00' },
  { id: 2, status: 'OUT', office_name: 'Engineering', destination_office_name: 'Budget', user_name: 'Sending clerk', scanned_at: '2026-10-01 10:30:00' },
  { id: 3, status: 'IN', office_name: 'Budget', user_name: 'Budget clerk', scanned_at: '2026-10-02 07:45:00' },
]

test('each day has one heading and each row shows only its time, so the date is not repeated', () => {
  const html = trail({ document: { id: 'DOC-2026-000001' }, movements })
  assert.equal((html.match(/class="history-trail__date"/g) || []).length, 2)
  assert.equal((html.match(/Thursday, October 1, 2026/g) || []).length, 1)
  assert.equal((html.match(/Friday, October 2, 2026/g) || []).length, 1)
  assert.match(html, /<time class="history-trail__time" dateTime="2026-10-01T08:00:00">8:00\sAM<\/time>/)
  assert.match(html, /<time class="history-trail__time" dateTime="2026-10-02T07:45:00">7:45\sAM<\/time>/)
  assert.doesNotMatch(html, /Oct 1, 2026|Oct 2, 2026/)
  assert.ok(html.indexOf('Thursday, October 1, 2026') < html.indexOf('Received at Engineering'))
  assert.ok(html.indexOf('Received at Engineering') < html.indexOf('Friday, October 2, 2026'))
  assert.ok(html.indexOf('Friday, October 2, 2026') < html.indexOf('Received at Budget'))
  assert.match(html, /<h4 class="history-trail__label">Folder history<\/h4>/, 'the list is named like the tab that opens it')
  assert.match(html, /<ol class="history-trail__days">/)
})

test('a request reads as a request, and its full purpose stays visible as the note', () => {
  const purpose = 'Complete the signed supporting schedules for the municipal access road.\nBring the original pages, not copies.'
  const html = trail({ document: { linked_requests: [{ id: 7, purpose, user_name: 'Sample requester', office_name: 'Budget', created_at: '2026-10-01 07:30:00' }] }, movements: [] })
  assert.match(html, /<strong class="history-trail__title">Request made<\/strong>/)
  assert.ok(html.includes(`<p class="timeline__note">${purpose}</p>`), 'the whole purpose, both lines')
  assert.match(html, /Sample requester · Budget/)
  assert.doesNotMatch(trail({ document: { linked_requests: [{ id: 8, user_name: 'Sample requester', office_name: 'Budget', created_at: '2026-10-01 07:30:00' }] }, movements: [] }), /timeline__note/)
})

test('a send names both offices in its title, and the line under it is only the person', () => {
  const html = trail({ document: {}, movements })
  assert.match(html, /<strong class="history-trail__title">Sent from Engineering to Budget<\/strong>/)
  assert.doesNotMatch(html, /Sending clerk · |Receiving clerk · |Budget clerk · /, 'no office is tacked on after a name')
  const noDestination = trail({ document: {}, movements: [{ id: 5, status: 'OUT', office_name: 'Engineering', user_name: 'Sending clerk', scanned_at: '2026-10-01 10:30:00' }] })
  assert.match(noDestination, /<strong class="history-trail__title">Sent from Engineering<\/strong>/)
  assert.doesNotMatch(noDestination, /Contents not recorded|<details/, 'a send is not a receipt, so it has no contents line')
  const noOffice = trail({ document: {}, movements: [{ id: 6, status: 'OUT', destination_office_name: 'Budget', user_name: 'Sending clerk', scanned_at: '2026-10-01 10:30:00' }] })
  assert.match(noOffice, /<strong class="history-trail__title">Sent to Budget<\/strong>/, 'a send whose sending office was not recorded still says where it went')
})

test('every kind of step keeps its own marker, and the words say the same as the colour', () => {
  const document = {
    registered_by: { name: 'Registrar', office_name: 'Engineering', registered_at: '2026-10-01 07:50:00' },
    linked_requests: [{ id: 7, purpose: 'Need it', user_name: 'Requester', office_name: 'Budget', created_at: '2026-10-01 07:40:00' }],
    filed_by: { filed_at: '2026-10-03 09:00:00', name: 'Filing clerk', office_name: 'Budget' },
  }
  const withCorrection = [{ ...movements[1], destination_corrections: [{ id: 1, previous_destination_office_name: 'Budget', destination_office_name: 'Treasury', corrected_at: '2026-10-01 10:35:00', corrected_by_name: 'Sending clerk', corrected_by_office_name: 'Engineering', reason: 'Wrong office.' }] }, movements[0], movements[2]]
  const html = trail({ document, movements: withCorrection })
  for (const kind of ['registered', 'request', 'in', 'out', 'correction', 'filed']) assert.match(html, new RegExp(`history-trail__event--${kind}`), kind)
  for (const words of ['Registered at Engineering', 'Request made', 'Received at Engineering', 'Sent from Engineering to Budget', 'Destination corrected: Budget → Treasury', 'Filed at Budget']) assert.ok(html.includes(words), words)
  assert.ok(html.includes('<p class="history-trail__statement">Folder filed. The route is finished.</p>'), 'a filing says the route is finished')
  assert.doesNotMatch(html, /<p class="timeline__note">Folder filed/, 'a statement from the system is not drawn as a note a person wrote')
})

test('a step with no recorded time is kept, under its own heading, never dropped', () => {
  const html = trail({ document: {}, movements: [{ id: 9, status: 'IN', office_name: 'Budget', user_name: 'Budget clerk', scanned_at: '' }, movements[0]] })
  assert.match(html, /<h5 class="history-trail__date">Date not recorded<\/h5>/)
  assert.ok(html.includes('Received at Budget'))
  assert.ok(html.indexOf('Date not recorded') < html.indexOf('Thursday, October 1, 2026'))
  assert.equal((html.match(/<time /g) || []).length, 1, 'only the step that has a time gets a time element')
})

const registeredStep = { key: 'registered', at: '2026-10-01 08:00:20', kind: 'registered', title: 'Registered at Engineering', name: 'Registrar', office: 'Engineering', avatar: 'registrar.png' }
const firstReceiptStep = { key: 'move-1', at: '2026-10-01 08:00:45', kind: 'in', title: 'Received at Engineering', name: 'Registrar', office: 'Engineering', showReceipt: true, receipt: { status: 'complete' }, note: 'Kept in the blue folder.' }

test('registering a folder and its automatic first receipt read as one step, but only when they really are one', () => {
  const later = { key: 'later', at: '2026-10-01 09:00:00', kind: 'out', title: 'Sent from Engineering to Budget' }
  const [joined, ...rest] = joinRegistration([registeredStep, firstReceiptStep, later])
  assert.deepEqual(rest, [later])
  assert.equal(joined.title, 'Registered and received at Engineering')
  assert.equal(joined.kind, 'registered')
  assert.equal(joined.key, 'registered')
  assert.equal(joined.at, registeredStep.at)
  assert.equal(joined.name, 'Registrar')
  assert.equal(joined.avatar, 'registrar.png')
  assert.equal(joined.showReceipt, true)
  assert.deepEqual(joined.receipt, { status: 'complete' })
  assert.equal(joined.note, 'Kept in the blue folder.')
  for (const [reason, change] of [
    ['another person', { name: 'Someone else' }],
    ['another office', { office: 'Budget' }],
    ['another minute', { at: '2026-10-01 08:01:00' }],
    ['another day', { at: '2026-10-02 08:00:45' }],
    ['a send', { kind: 'out' }],
  ]) assert.equal(joinRegistration([registeredStep, { ...firstReceiptStep, ...change }]).length, 2, 'not joined for ' + reason)
  assert.equal(joinRegistration([{ ...registeredStep, office: undefined }, { ...firstReceiptStep, office: undefined }]).length, 2, 'two unknown offices are not assumed to be the same')
  assert.equal(joinRegistration([{ ...registeredStep, name: '' }, { ...firstReceiptStep, name: '' }]).length, 2, 'two unknown people are not assumed to be the same')
  assert.equal(joinRegistration([{ ...registeredStep, at: '' }, { ...firstReceiptStep, at: '' }]).length, 2, 'two unreadable times are not assumed to be the same moment')
  assert.equal(joinRegistration([firstReceiptStep, registeredStep]).length, 2, 'a registration comes first, then its receipt')
  assert.deepEqual(joinRegistration([]), [])
  assert.deepEqual(joinRegistration([registeredStep]), [registeredStep])
  const requestBefore = { key: 'request-7', at: '2026-10-01 07:45:00', kind: 'request', title: 'Request made', name: 'Requester' }
  const requestBetween = { key: 'request-8', at: '2026-10-01 08:00:30', kind: 'request', title: 'Request made', name: 'Requester' }
  assert.deepEqual(joinRegistration([requestBefore, registeredStep, firstReceiptStep, later]).map(step => step.title), ['Request made', 'Registered and received at Engineering', 'Sent from Engineering to Budget'], 'a request made before the registration stays first and does not stop the join')
  assert.equal(joinRegistration([registeredStep, requestBetween, firstReceiptStep]).length, 3, 'a step in between means the two are not one act')
})

test('the trail shows a registration and its first receipt once, and keeps the person, the note and the counted pages', () => {
  const document = { registered_by: { name: 'Registrar', office_name: 'Engineering', registered_at: '2026-10-01 08:00:10' } }
  const first = { id: 1, status: 'IN', office_name: 'Engineering', user_name: 'Registrar', scanned_at: '2026-10-01 08:00:30', remarks: 'Kept in the blue folder.', contents_receipt: { status: 'complete', registered_total_pages: 6, total_pages: 6, items: [{ id: 'main', name: 'Main document', registered_pages: 6, pages: 6 }] } }
  const html = trail({ document, movements: [first, movements[1]] })
  assert.match(html, /<strong class="history-trail__title">Registered and received at Engineering<\/strong>/)
  assert.doesNotMatch(html, /Registered at Engineering|Received at Engineering/)
  assert.equal((html.match(/<li class="history-trail__event /g) || []).length, 2, 'the joined step and the send')
  assert.match(html, /history-trail__event--registered/)
  assert.doesNotMatch(html, /history-trail__event--in/)
  assert.equal((html.match(/<span>Registrar<\/span>/g) || []).length, 1, 'the person is named once')
  assert.match(html, /<time class="history-trail__time" dateTime="2026-10-01T08:00:10">8:00\sAM<\/time>/, 'the registration time')
  assert.ok(html.includes('<p class="timeline__note">Kept in the blue folder.</p>'))
  for (const fact of ['Receipt contents checked complete', '6 registered pages · 6 received pages', 'Main document: 6 registered → 6 received']) assert.ok(html.includes(fact), fact)
  const apart = trail({ document, movements: [{ ...first, user_name: 'Receiving clerk' }, movements[1]] })
  assert.match(apart, /Registered at Engineering/, 'another person received it, so both steps stay')
  assert.match(apart, /Received at Engineering/)
  assert.doesNotMatch(apart, /Registered and received/)
  assert.match(trail({ document, movements: [movements[1]] }), /Registered at Engineering/, 'a registration with no receipt at that office is not joined to anything')
  const withRequest = trail({ document: { ...document, linked_requests: [{ id: 7, purpose: 'Need it', user_name: 'Requester', office_name: 'Budget', created_at: '2026-10-01 07:45:00' }] }, movements: [first, movements[1]] })
  assert.match(withRequest, /Request made[\s\S]*Registered and received at Engineering/, 'a request made before the folder was registered comes first and does not stop the join')
  assert.doesNotMatch(withRequest, /Registered at Engineering|Received at Engineering/)
})

const cleanReceipt = { status: 'complete', registered_total_pages: 6, total_pages: 6, items: [{ id: 'main', name: 'Main document', registered_pages: 2, pages: 2 }, { id: 'bundle', name: 'Supporting bundle', registered_pages: 4, pages: 4 }] }
const compact = receipt => renderToStaticMarkup(React.createElement(FolderReceiptEvidence, { receipt, compact: true }))

test('in the trail a clean receipt is one line that opens, and every full count is still inside it', () => {
  const html = compact(cleanReceipt)
  assert.ok(html.startsWith('<details class="folder-contents-summary folder-contents-summary--compact"><summary>Receipt contents checked complete<span> · 6 pages</span></summary>'))
  assert.doesNotMatch(html, /<details[^>]* open/)
  for (const fact of ['6 registered pages · 6 received pages', 'Main document: 2 registered → 2 received', 'Supporting bundle: 4 registered → 4 received']) assert.ok(html.includes(fact), fact)
  assert.equal(receiptIsPlain(cleanReceipt), true)
  assert.match(compact({ ...cleanReceipt, registered_total_pages: 1, total_pages: 1, items: [] }), /<span> · 1 page<\/span>/, 'one page is not "1 pages"')
  assert.match(compact({ status: 'complete', items: [] }), /<summary>Receipt contents checked complete<\/summary>.*Page totals not recorded for this receipt\./, 'with no total the line says nothing it cannot know')
  assert.match(compact({ ...cleanReceipt, status: 'incomplete', total_pages: 4 }), /<summary>Receipt contents incomplete<span> · 4 of 6 pages<\/span><\/summary>/, 'a short count says how short, at a glance')
  assert.match(compact({ ...cleanReceipt, status: 'discrepancy', total_pages: 7 }), /<summary>Receipt contents discrepancy recorded<span> · 7 pages<\/span><\/summary>/, 'extra pages are counted, not shown as "7 of 6"')
})

test('a receipt with anything wrong opens by itself, so a problem is never behind a press', () => {
  const problems = {
    incomplete: { ...cleanReceipt, status: 'incomplete' },
    discrepancy: { ...cleanReceipt, status: 'discrepancy' },
    'no status': { ...cleanReceipt, status: undefined },
    'a reason was written': { ...cleanReceipt, reason: 'Counted twice.' },
    'pages missing': { ...cleanReceipt, items: [{ id: 'main', name: 'Main document', registered_pages: 3, pages: 2 }] },
    'extra pages': { ...cleanReceipt, items: [{ id: 'main', name: 'Main document', registered_pages: 2, pages: 3 }] },
    'a count not recorded': { ...cleanReceipt, items: [{ id: 'main', name: 'Main document', registered_pages: 2 }] },
    'an item with no counts at all': { ...cleanReceipt, items: [{ id: 'legacy', name: 'Legacy attachment' }] },
    'a required item missing': { ...cleanReceipt, items: [{ id: 'main', name: 'Main document', registered_pages: 0, pages: 0, required: true }] },
    'totals differ': { ...cleanReceipt, registered_total_pages: 8 },
  }
  for (const [what, receipt] of Object.entries(problems)) {
    assert.equal(receiptIsPlain(receipt), false, what)
    assert.match(compact(receipt), /^<details [^>]*open=""/, what + ' is open')
  }
  assert.equal(receiptIsPlain(null), false)
  assert.match(compact(null), /^<p class="muted">Contents not recorded for this receipt\.<\/p>$/, 'no receipt is said plainly, not folded away')
})

test('everywhere else the receipt block is the full block it always was', () => {
  const html = renderToStaticMarkup(React.createElement(FolderReceiptEvidence, { receipt: cleanReceipt }))
  assert.ok(html.startsWith('<div class="folder-contents-summary"><strong>Receipt contents checked complete</strong><p>6 registered pages · 6 received pages</p><ul>'))
  assert.doesNotMatch(html, /<details|<summary/)
})

test('in a whole trail only the receipt with a problem is open', () => {
  const rows = [
    { id: 1, status: 'IN', office_name: 'Budget', user_name: 'First clerk', scanned_at: '2026-10-01 08:00:00', contents_receipt: { ...cleanReceipt, status: 'incomplete', total_pages: 4, reason: 'Two pages missing.' } },
    { id: 2, status: 'IN', office_name: 'Accounting', user_name: 'Second clerk', scanned_at: '2026-10-02 08:00:00', contents_receipt: cleanReceipt },
  ]
  const html = trail({ document: {}, movements: rows })
  assert.equal((html.match(/<details /g) || []).length, 2)
  assert.equal((html.match(/<details [^>]*open=""/g) || []).length, 1)
  assert.ok(html.indexOf('open=""') < html.indexOf('Second clerk'), 'the first receipt is the open one')
  assert.ok(html.includes('Two pages missing.'))
})

test('a finished folder reads as four plain steps, with every note and every count still there', () => {
  const receipt = { status: 'complete', registered_total_pages: 6, total_pages: 6, items: [{ id: 'main', name: 'Main document', registered_pages: 2, pages: 2 }, { id: 'bundle', name: 'DEMO supporting bundle', registered_pages: 4, pages: 4 }] }
  const document = {
    registered_by: { name: 'DEMO Human Resources Staff', office_name: 'Human Resources Office', registered_at: '2026-05-04 13:00:00' },
    filed_by: { name: 'DEMO Engineering Staff', office_name: 'Engineering Office', filed_at: '2026-05-05 10:00:00' },
  }
  const rows = [
    { id: 1, status: 'IN', office_name: 'Human Resources Office', user_name: 'DEMO Human Resources Staff', scanned_at: '2026-05-04 13:00:00', remarks: 'First note.', contents_receipt: receipt },
    { id: 2, status: 'OUT', office_name: 'Human Resources Office', destination_office_name: 'Engineering Office', user_name: 'DEMO Human Resources Staff', scanned_at: '2026-05-04 23:00:00', remarks: 'Second note.' },
    { id: 3, status: 'IN', office_name: 'Engineering Office', user_name: 'DEMO Engineering Staff', scanned_at: '2026-05-05 02:00:00', remarks: 'Third note.', contents_receipt: receipt },
  ]
  const html = trail({ document, movements: rows })
  const titles = [...html.matchAll(/<strong class="history-trail__title">([^<]*)<\/strong>/g)].map(match => match[1])
  assert.deepEqual(titles, ['Registered and received at Human Resources Office', 'Sent from Human Resources Office to Engineering Office', 'Received at Engineering Office', 'Filed at Engineering Office'])
  assert.equal((html.match(/<details /g) || []).length, 2, 'each receipt is one line')
  assert.equal((html.match(/<details [^>]*open=""/g) || []).length, 0, 'nothing is wrong, so nothing opens by itself')
  for (const note of ['First note.', 'Second note.', 'Third note.']) assert.ok(html.includes(`<p class="timeline__note">${note}</p>`), note)
  assert.equal((html.match(/Main document: 2 registered → 2 received/g) || []).length, 2, 'both counts are still on the page')
  assert.ok(html.includes('<p class="history-trail__statement">Folder filed. The route is finished.</p>'))
})

test('the shared summary leaves out the contents block only when History asks, and keeps every custody and deadline fact', () => {
  const document = { id: 'DOC-2026-000003', title: 'Engineering schedules', type: 'Others: Schedules', tray: 'elsewhere', current_status: 'OUT', current_office_name: 'Engineering', destination_office_name: 'Budget', origin_office_name: 'Engineering', is_overdue: true, due_at_display: 'Oct 14, 2026', contents_status: 'discrepancy', folder_inventory: { total_pages: 5, items: [] }, current_contents_receipt: { total_pages: 3, reason: 'Two signed pages missing.', items: [{ id: 'main', name: 'Main document', registered_pages: 5, pages: 3 }] } }
  const full = renderToStaticMarkup(React.createElement(DocumentSummary, { document }))
  assert.match(full, /Folder contents discrepancy recorded/)
  assert.match(full, /5 registered pages · 3 last received/)
  assert.match(full, /Folder details and contents/)
  const history = renderToStaticMarkup(React.createElement(DocumentSummary, { document, showContents: false }))
  assert.doesNotMatch(history, /Folder contents discrepancy recorded|registered pages|Two signed pages missing/)
  assert.match(history, /<summary>Folder details<\/summary>/)
  for (const fact of ['Engineering schedules', 'DOC-2026-000003', '>On the way<', 'Overdue', 'Sent from', 'Destination', 'Not recorded by the receiving office yet', 'Oct 14, 2026', 'Origin']) assert.ok(history.includes(fact), fact)
})

// ----- The page itself, run against synthetic API answers (no browser, storage or HTTP) -----
class ApiError extends Error {}
const user = { id: 7, role: 'staff', office_id: 4, office_name: 'Accounting Office' }

async function historyPage(smartflow, initialQuery, options = {}) {
  const source = await readFile(new URL('../src/pages/HistoryPage.jsx', import.meta.url), 'utf8')
  const slots = [], pending = []
  let cursor = 0, query = initialQuery, revision = 0
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const useState = initial => {
    const at = cursor++
    if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial
    return [slots[at], value => { slots[at] = typeof value === 'function' ? value(slots[at]) : value }]
  }
  const memo = (create, deps) => {
    const at = cursor++
    if (!slots[at] || !same(slots[at].deps, deps)) slots[at] = { deps, value: create() }
    return slots[at].value
  }
  const useEffect = (effect, deps) => {
    const at = cursor++
    if (!slots[at] || !same(slots[at].deps, deps)) {
      slots[at]?.cleanup?.()
      slots[at] = { deps }
      pending.push(() => { slots[at].cleanup = effect() })
    }
  }
  const context = {
    Date, Number, String, Boolean, Object, Math, URLSearchParams, ApiError,
    h: (type, properties, ...children) => ({ type, props: { ...properties, children } }), Fragment: 'Fragment',
    useState, useEffect, useRef: initial => memo(() => ({ current: initial }), []), useCallback: (fn, deps) => memo(() => fn, deps),
    useLiveRefresh: () => revision, useAuth: () => ({ user, smartflow }),
    useSearchParams: () => [new URLSearchParams(query), next => { query = String(next) }],
    loadRecentDocs: () => [], rememberRecentDoc: () => [], clearRecentDocs: () => [], readClipboardText: options.clipboard || (async () => ({ error: 'Clipboard is empty.' })),
    formatWhen, isRegistrationReceipt, movementNote, parseTrackingId, custodyReportReturnPath, splitWhen, groupByDay, joinRegistration,
  }
  Object.assign(context, { isRestrictedFolder, restrictedFolderNote })
  for (const line of source.matchAll(/^import \{([^}]+)\} from /gm)) {
    for (const entry of line[1].split(',').map(value => value.trim())) if (!(entry in context)) context[entry] = entry
  }
  for (const line of source.matchAll(/^import (\w+) from /gm)) if (!(line[1] in context)) context[line[1]] = line[1]
  const local = source.replace(/^import .*\r?\n/gm, '').replace(/export default function /, 'function ').replace(/export function /g, 'function ')
  const transformed = await transformWithOxc(`${local}\nglobalThis.Page=HistoryPage`, 'HistoryPage.jsx', { jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'Fragment' } })
  vm.createContext(context)
  vm.runInContext(transformed.code, context)
  return {
    render() { cursor = 0; return context.Page({}) },
    async effects() { while (pending.length) pending.shift()(); for (let index = 0; index < 24; index++) await Promise.resolve() },
    refresh() { revision += 1 },
    currentQuery() { return query },
    dispose() { for (const slot of slots) slot?.cleanup?.() },
  }
}
// Values built inside the VM carry another realm's prototypes, which deepEqual rejects; this copies them into plain ones.
const plain = value => JSON.parse(JSON.stringify(value))
function nodes(tree, predicate) {
  if (!tree || typeof tree !== 'object') return []
  return [...(predicate(tree) ? [tree] : []), ...[tree.props?.children].flat(Infinity).flatMap(child => nodes(child, predicate))]
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join('')
  if (tree == null || typeof tree === 'boolean') return ''
  return typeof tree === 'object' ? text(tree.props?.children) : String(tree)
}
const folder = (extra = {}) => ({ id: 'DOC-2026-000001', title: 'Road rehabilitation', type: 'Disbursement Voucher', origin_office_name: 'Engineering', current_status: 'IN', current_office_name: 'Accounting Office', due_at_display: 'Oct 10, 2026', trail_complete: false, ...extra })

test('Folder history shows the same folder summary as Documents, without the contents block, and never claims a tray it does not know', async t => {
  const smartflow = { documentMovements: async () => ({ movements }), documentShow: async () => ({ document: folder() }) }
  const view = await historyPage(smartflow, '?id=DOC-2026-000001')
  t.after(() => view.dispose())
  const first = view.render()
  const focused = []
  nodes(first, node => node.type === 'section' && node.props['aria-label'] === 'Folder history')[0].props.ref.current = { focus: options => focused.push(options) }
  assert.equal(nodes(first, node => node.type === 'Overview')[0].props.title, 'History')
  await view.effects()
  let tree = view.render()
  assert.deepEqual(plain(focused), [{ preventScroll: true }], 'the loaded result is announced to a screen reader without moving the page')
  const [summary] = nodes(tree, node => node.type === 'DocumentSummary')
  assert.ok(summary, 'the shared summary is shown')
  assert.equal(summary.props.showContents, false)
  assert.equal(summary.props.document.tray, 'elsewhere')
  assert.equal(summary.props.document.id, 'DOC-2026-000001')
  assert.equal(nodes(tree, node => node.type === 'h3' && /section-title/.test(node.props.className || '')).length, 0, 'the summary carries the folder name')
  assert.equal(nodes(tree, node => node.type === 'HistoryTimeline' || (typeof node.type === 'function' && node.type.name === 'HistoryTimeline')).length, 1)
  const [views] = nodes(tree, node => node.type === 'Segmented' && node.props.label === 'History view')
  assert.deepEqual(plain(views.props.options.map(option => option.label)), ['Folder history', 'Office activity'])
  assert.equal(views.props.value, 'folder')
  views.props.onChange('office')
  assert.equal(new URLSearchParams(view.currentQuery()).get('view'), 'office')
  assert.equal(new URLSearchParams(view.currentQuery()).get('id'), 'DOC-2026-000001', 'switching the view keeps the folder in the address')
  nodes(view.render(), node => node.type === 'Segmented' && node.props.label === 'History view')[0].props.onChange('folder')
  assert.equal(new URLSearchParams(view.currentQuery()).has('view'), false)
  const done = await historyPage({ ...smartflow, documentShow: async () => ({ document: folder({ trail_complete: true }) }) }, '?id=DOC-2026-000001')
  t.after(() => done.dispose())
  done.render(); await done.effects()
  assert.equal(nodes(done.render(), node => node.type === 'DocumentSummary')[0].props.document.tray, 'completed')
  const unnamed = await historyPage({ ...smartflow, documentShow: async () => ({ document: folder({ id: undefined }) }) }, '?id=DOC-2026-000001')
  t.after(() => unnamed.dispose())
  unnamed.render(); await unnamed.effects()
  assert.equal(nodes(unnamed.render(), node => node.type === 'DocumentSummary')[0].props.document.id, 'DOC-2026-000001', 'a folder read without its own ID still shows the ID that was looked up')
})

test('a failed folder summary keeps the trail and offers its own retry; a failed trail offers retry and no trail', async t => {
  const noSummary = await historyPage({ documentMovements: async () => ({ movements }), documentShow: async () => { throw new ApiError('Summary offline') } }, '?id=DOC-2026-000001')
  t.after(() => noSummary.dispose())
  noSummary.render(); await noSummary.effects()
  let tree = noSummary.render()
  assert.match(text(tree), /Folder summary unavailable\. Summary offline/)
  assert.equal(nodes(tree, node => node.type === 'button' && text(node) === 'Retry folder details').length, 1)
  assert.equal(nodes(tree, node => node.type === 'DocumentSummary').length, 0)
  assert.equal(nodes(tree, node => node.type === 'h3' && text(node) === 'Folder history').length, 1)
  assert.equal(nodes(tree, node => typeof node.type === 'function' && node.type.name === 'HistoryTimeline').length, 1, 'the movements are still shown')
  const noTrail = await historyPage({ documentMovements: async () => { throw new ApiError('Trail offline') }, documentShow: async () => ({ document: folder() }) }, '?id=DOC-2026-000001')
  t.after(() => noTrail.dispose())
  noTrail.render(); await noTrail.effects()
  tree = noTrail.render()
  assert.match(text(tree), /Folder history unavailable\. Trail offline/)
  assert.equal(nodes(tree, node => node.type === 'button' && text(node) === 'Retry folder history').length, 1)
  assert.equal(nodes(tree, node => typeof node.type === 'function' && node.type.name === 'HistoryTimeline').length, 0)
  assert.doesNotMatch(text(tree), /Enter a tracking ID|No recorded movements/, 'a failed read is never described as an empty folder')
})

test('a folder with nothing recorded says so, a registration alone is already a trail, and before a search nothing is claimed', async t => {
  const reads = shown => ({ documentMovements: async () => ({ movements: [] }), documentShow: async () => ({ document: shown }) })
  const timelines = tree => nodes(tree, node => typeof node.type === 'function' && node.type.name === 'HistoryTimeline').length
  const idle = await historyPage(reads(folder()), '')
  t.after(() => idle.dispose())
  idle.render(); await idle.effects()
  assert.match(text(idle.render()), /Enter a tracking ID to see who received or sent the folder\./)
  assert.equal(nodes(idle.render(), node => node.type === 'DocumentSummary').length, 0)
  const empty = await historyPage(reads(folder()), '?id=DOC-2026-000001')
  t.after(() => empty.dispose())
  empty.render(); await empty.effects()
  assert.match(text(empty.render()), /No recorded movements for this folder\./)
  assert.equal(timelines(empty.render()), 0)
  const registered = await historyPage(reads(folder({ registered_by: { name: 'Registrar', office_name: 'Engineering', registered_at: '2026-10-01 07:50:00' } })), '?id=DOC-2026-000001')
  t.after(() => registered.dispose())
  registered.render(); await registered.effects()
  assert.doesNotMatch(text(registered.render()), /No recorded movements/)
  assert.equal(timelines(registered.render()), 1)
})

test('the lookup opens a typed or pasted ID in the address, keeps the way back to the report, and says what went wrong', async t => {
  const reads = []
  const smartflow = { documentMovements: async code => { reads.push(code); return { movements } }, documentShow: async () => ({ document: folder() }) }
  const returnTo = encodeURIComponent('/admin/reports?period=year&year=2026')
  const typed = await historyPage(smartflow, `?report_return=${returnTo}`)
  t.after(() => typed.dispose())
  let tree = typed.render(); await typed.effects()
  const [back] = nodes(tree, node => node.type === 'Link')
  assert.match(back.props.to, /^\/admin\/reports\?.*period=year/)
  assert.match(text(back), /Back to custody report/)
  assert.equal(text(nodes(tree, node => node.type === 'label' && node.props.htmlFor === 'history-tracking-id')[0]), 'Tracking ID', 'the field has a visible name')
  nodes(tree, node => node.type === 'input' && node.props.id === 'history-tracking-id')[0].props.onChange({ target: { value: ' doc-2026-000002 ' } })
  nodes(typed.render(), node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  const next = new URLSearchParams(typed.currentQuery())
  assert.equal(next.get('id'), 'DOC-2026-000002')
  assert.ok(next.get('report_return'), 'the way back to the report is kept')
  typed.render(); await typed.effects()
  assert.deepEqual(reads, ['DOC-2026-000002'])
  const paste = async (clipboard, query = '') => {
    const view = await historyPage(smartflow, query, { clipboard })
    t.after(() => view.dispose())
    view.render(); await view.effects()
    nodes(view.render(), node => node.type === 'button' && text(node) === 'Paste')[0].props.onClick()
    await view.effects()
    return view
  }
  const alertText = view => nodes(view.render(), node => node.props?.role === 'alert').map(text).join('|')
  assert.equal(alertText(await paste(async () => ({ error: 'Clipboard is empty.' }))), 'Clipboard is empty.')
  const notAnId = await paste(async () => ({ text: 'hello there' }))
  assert.equal(alertText(notAnId), 'That is not a tracking ID.')
  assert.equal(new URLSearchParams(notAnId.currentQuery()).has('id'), false, 'text that is not an ID opens nothing')
  const pasted = await paste(async () => ({ text: 'Folder doc-2026-000004 is ready' }))
  assert.equal(new URLSearchParams(pasted.currentQuery()).get('id'), 'DOC-2026-000004')
  assert.equal(alertText(pasted), '')
})

const log = [
  { id: 1, document_id: 'DOC-2026-000001', title: 'Road rehabilitation', status: 'IN', user_name: 'Receiving clerk', scanned_at: '2026-11-22 08:15:00', remarks: '' },
  { id: 2, document_id: 'DOC-2026-000002', title: 'Bridge repair', status: 'OUT', destination_office_name: 'Budget Office', user_name: 'Sending clerk', scanned_at: '2026-11-22 14:40:00', remarks: 'Keep the signed pages together.' },
  { id: 3, document_id: 'DOC-2026-000003', title: 'School roof', status: 'OUT', destination_office_name: 'Treasury Office', user_name: 'Sending clerk', scanned_at: '2026-11-22 15:00:00', remarks: '', destination_corrections: [{ id: 9, previous_destination_office_name: 'Budget Office', destination_office_name: 'Treasury Office', reason: 'Wrong office chosen.\nPlease use Treasury.', corrected_at: '2026-11-22 15:05:00', corrected_by_name: 'Sending clerk' }] },
]
const day = { movements: log, total: 3, page: 1, page_size: 25, has_more: false, stats: { total: 3, in_flow: 1, out_flow: 2 } }

test('Office activity lists each receipt or send as a row that shows its time only, keeps every note, and opens the folder', async t => {
  const view = await historyPage({ officeMovements: async () => day }, '?view=office')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  const tree = view.render()
  const rows = nodes(tree, node => node.type === 'button' && node.props.className === 'history-activity__row')
  assert.equal(rows.length, 3)
  const first = text(rows[0]), second = text(rows[1]), third = text(rows[2])
  const pill = row => text(nodes(row, node => node.props?.className === 'history-activity__status')[0])
  assert.equal(pill(rows[0]), 'Received')
  assert.equal(pill(rows[1]), 'Sent')
  assert.equal(pill(rows[2]), 'Sent')
  assert.match(first, /8:15\sAM/)
  assert.match(first, /Road rehabilitation/)
  assert.match(first, /DOC-2026-000001/)
  assert.match(first, /Receiving clerk/)
  assert.doesNotMatch(first, /Nov 22, 2026/, 'the date is in the control above, not repeated on every row')
  assert.match(second, /Sent to Budget Office/)
  assert.match(second, /Keep the signed pages together\./)
  assert.match(third, /Destination corrected: Budget Office → Treasury Office/)
  assert.ok(third.includes('Wrong office chosen.\nPlease use Treasury.'), 'the complete correction reason')
  assert.match(third, /Nov 22, 2026 · 3:05\sPM · Sending clerk/)
  assert.equal(nodes(tree, node => node.type === 'Segmented' && node.props.label === 'Show received or sent').length, 1)
  rows[1].props.onClick()
  const next = new URLSearchParams(view.currentQuery())
  assert.equal(next.get('id'), 'DOC-2026-000002')
  assert.equal(next.has('view'), false, 'opening a folder leaves the office log for that folder')
})

test('Office activity tells a failed first read from an empty day, and a failed refresh keeps the rows marked out of date', async t => {
  let fail = true
  const view = await historyPage({ officeMovements: async () => { if (fail) throw new ApiError('Connection lost'); return day } }, '?view=office')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  let tree = view.render()
  assert.match(text(tree), /Office activity unavailable/)
  assert.match(text(tree), /Connection lost/)
  assert.doesNotMatch(text(tree), /Nothing was received|Nothing was sent|Select a folder to open its history/, 'a failed read claims neither an empty day nor rows to select')
  assert.equal(nodes(tree, node => node.type === 'h3' && node.props.className === 'history-office__day').length, 0, 'and names no day over nothing')
  fail = false
  nodes(tree, node => node.type === 'button' && text(node) === 'Retry office activity')[0].props.onClick()
  view.render(); await view.effects()
  tree = view.render()
  assert.equal(nodes(tree, node => node.type === 'button' && node.props.className === 'history-activity__row').length, 3)
  assert.doesNotMatch(text(tree), /Refresh failed|may be out of date/)
  fail = true
  view.refresh(); view.render(); await view.effects()
  tree = view.render()
  assert.match(text(tree), /Refresh failed/)
  assert.match(text(tree), /Showing previously loaded activity; it may be out of date\./)
  assert.equal(nodes(tree, node => node.type === 'button' && node.props.className === 'history-activity__row').length, 3, 'the rows already loaded stay')
  assert.equal(nodes(tree, node => node.type === 'h3' && node.props.className === 'history-office__day').length, 1, 'with the day they belong to')
  const [filters] = nodes(tree, node => node.type === 'Segmented' && node.props.label === 'Show received or sent')
  assert.deepEqual(plain(filters.props.options.map(option => option.badge)), [null, null, null], 'counts from an out-of-date read are not shown as current')
})

test('an empty day names the day in words, and a long log offers Previous and Next', async t => {
  const empty = await historyPage({ officeMovements: async () => ({ movements: [], total: 0, page: 1, page_size: 25, has_more: false, stats: { total: 0, in_flow: 0, out_flow: 0 } }) }, '?view=office')
  t.after(() => empty.dispose())
  empty.render(); await empty.effects()
  const emptyText = text(empty.render())
  assert.match(emptyText, /Nothing was received or sent on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, [A-Z][a-z]+ \d{1,2}, \d{4}\. Choose another date above\./)
  assert.doesNotMatch(emptyText, /movement/, 'no count line over an empty day')
  const long = await historyPage({ officeMovements: async () => ({ ...day, total: 60, has_more: true }) }, '?view=office')
  t.after(() => long.dispose())
  long.render(); await long.effects()
  const tree = long.render()
  const [pages] = nodes(tree, node => node.type === 'div' && node.props['aria-label'] === 'Office activity pages')
  assert.ok(pages, 'the paging group is named for screen readers')
  assert.equal(pages.props.role, 'group')
  assert.match(text(pages), /Page 1 of 3/)
  assert.equal(nodes(pages, node => node.type === 'button').map(text).join('|'), 'Previous|Next')
  const [previous, following] = nodes(pages, node => node.type === 'button')
  assert.equal(previous.props.disabled, true, 'there is nothing before the first page')
  assert.equal(following.props.disabled, false)
  const last = await historyPage({ officeMovements: async () => ({ ...day, total: 60, page: 3, has_more: false }) }, '?view=office')
  t.after(() => last.dispose())
  last.render(); await last.effects()
  const [end] = nodes(last.render(), node => node.type === 'div' && node.props['aria-label'] === 'Office activity pages')
  assert.match(text(end), /Page 3 of 3/)
  assert.deepEqual(nodes(end, node => node.type === 'button').map(button => button.props.disabled), [false, true], 'there is nothing after the last page')
  const exact = await historyPage({ officeMovements: async () => ({ ...day, total: 25 }) }, '?view=office')
  t.after(() => exact.dispose())
  exact.render(); await exact.effects()
  assert.equal(nodes(exact.render(), node => node.type === 'div' && node.props['aria-label'] === 'Office activity pages').length, 0, 'one full page needs no page controls')
  const single = await historyPage({ officeMovements: async () => ({ movements: [log[0]], total: 1, page: 1, page_size: 25, has_more: false, stats: { total: 1, in_flow: 1, out_flow: 0 } }) }, '?view=office')
  t.after(() => single.dispose())
  single.render(); await single.effects()
  assert.equal(nodes(single.render(), node => node.type === 'button' && node.props.className === 'history-activity__row').length, 1)
  assert.doesNotMatch(text(single.render()), /movement/, 'one row needs no count line either')
})

test('Office activity asks the server for the chosen date, filter and page, ignores a blank date, and shows the counts beside the filters', async t => {
  const asked = []
  const view = await historyPage({ officeMovements: async (officeId, query) => { asked.push({ officeId, ...query }); return { ...day, total: 60, page: query.page, has_more: query.page < 3 } } }, '?view=office')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  const filters = () => nodes(view.render(), node => node.type === 'Segmented' && node.props.label === 'Show received or sent')[0]
  const dateBox = () => nodes(view.render(), node => node.type === 'input' && node.props.type === 'date')[0]
  assert.equal(asked.length, 1)
  assert.match(asked[0].date, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual([asked[0].officeId, asked[0].page, 'status' in asked[0]], [4, 1, false], 'everything is asked for first, with no filter')
  assert.deepEqual(plain(filters().props.options.map(option => [option.label, option.badge])), [['All', 3], ['Received', 1], ['Sent', 2]])
  dateBox().props.onChange({ target: { value: '' } })
  view.render(); await view.effects()
  assert.equal(asked.length, 1, 'clearing the date box asks for nothing')
  dateBox().props.onChange({ target: { value: '2026-11-20' } })
  view.render(); await view.effects()
  assert.deepEqual(asked[1], { officeId: 4, date: '2026-11-20', page: 1 })
  assert.equal(text(nodes(view.render(), node => node.type === 'h3' && node.props.className === 'history-office__day')[0]), 'Friday, November 20, 2026', 'the heading follows the chosen date')
  const next = async () => { nodes(view.render(), node => node.type === 'button' && text(node) === 'Next')[0].props.onClick(); view.render(); await view.effects() }
  await next()
  assert.deepEqual(asked[2], { officeId: 4, date: '2026-11-20', page: 2 })
  filters().props.onChange('OUT')
  view.render(); await view.effects()
  assert.deepEqual(asked[3], { officeId: 4, date: '2026-11-20', page: 1, status: 'OUT' }, 'a new filter starts again at page 1')
  await next()
  assert.deepEqual(asked[4], { officeId: 4, date: '2026-11-20', page: 2, status: 'OUT' }, 'the next page keeps the filter')
  dateBox().props.onChange({ target: { value: '2026-11-19' } })
  view.render(); await view.effects()
  assert.deepEqual(asked[5], { officeId: 4, date: '2026-11-19', page: 1, status: 'OUT' }, 'a new date starts again at page 1 and keeps the filter')
  assert.equal(asked.length, 6)
})

test('Office activity never shows one date\'s rows under a date whose read failed', async t => {
  let failing = ''
  const view = await historyPage({ officeMovements: async (officeId, query) => { if (query.date === failing) throw new ApiError('Connection lost'); return day } }, '?view=office')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  const rowCount = () => nodes(view.render(), node => node.type === 'button' && node.props.className === 'history-activity__row').length
  assert.equal(rowCount(), 3)
  failing = '2026-11-20'
  nodes(view.render(), node => node.type === 'input' && node.props.type === 'date')[0].props.onChange({ target: { value: failing } })
  view.render(); await view.effects()
  const shown = text(view.render())
  assert.match(shown, /Office activity unavailable/)
  assert.match(shown, /Connection lost/)
  assert.equal(rowCount(), 0, 'the earlier date\'s rows are gone')
  assert.doesNotMatch(shown, /previously loaded|Refresh failed/)
})

test('Office activity names the day in words above its rows, says once how to open a folder, and repeats neither the tab name, a count nor the word movements', async t => {
  const view = await historyPage({ officeMovements: async () => day }, '?view=office')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  const tree = view.render()
  assert.equal(nodes(tree, node => node.type === 'section' && node.props['aria-label'] === 'Office activity').length, 1, 'the card is named for a screen reader')
  assert.equal(nodes(tree, node => node.type === 'h3' && /section-title/.test(node.props.className || '')).length, 0, 'no heading that repeats the tab and the office the header already names')
  const [heading] = nodes(tree, node => node.type === 'h3' && node.props.className === 'history-office__day')
  const [dateBox] = nodes(tree, node => node.type === 'input' && node.props.type === 'date')
  assert.match(text(heading), /^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, [A-Z][a-z]+ \d{1,2}, \d{4}$/)
  assert.equal(text(heading), splitWhen(`${dateBox.props.value} 00:00:00`).day, 'the heading says the same day as the date box, in words')
  const hints = nodes(tree, node => node.props?.className === 'muted history-office__hint')
  assert.equal(hints.length, 1, 'one instruction, not one per row')
  assert.equal(text(hints[0]), 'Select a folder to open its history.')
  const shown = text(tree)
  assert.ok(shown.indexOf(text(heading)) < shown.indexOf(text(hints[0])) && shown.indexOf(text(hints[0])) < shown.indexOf('Road rehabilitation'), 'the day, then the instruction, then the rows')
  assert.doesNotMatch(shown, /movement|Complete daily log|Accounting Office activity/i)
  assert.equal(nodes(tree, node => node.props?.className === 'muted history-office__count').length, 0, 'the filters already carry the counts')
})

test('an empty day says plainly what was not received or sent and where to go next, in the words of the filter, and claims nothing before the day is read', async t => {
  const none = { movements: [], total: 0, page: 1, page_size: 25, has_more: false, stats: { total: 0, in_flow: 0, out_flow: 0 } }
  const view = await historyPage({ officeMovements: async () => none }, '?view=office')
  t.after(() => view.dispose())
  assert.doesNotMatch(text(view.render()), /Nothing was/, 'before the first read nothing is claimed')
  await view.effects()
  const longDay = '(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, [A-Z][a-z]+ \\d{1,2}, \\d{4}'
  const said = () => text(nodes(view.render(), node => node.type === 'LifeEmpty')[0])
  const filters = () => nodes(view.render(), node => node.type === 'Segmented' && node.props.label === 'Show received or sent')[0]
  assert.match(said(), new RegExp(`^Nothing was received or sent on ${longDay}\\. Choose another date above\\.$`))
  filters().props.onChange('IN')
  view.render(); await view.effects()
  assert.match(said(), new RegExp(`^Nothing was received on ${longDay}\\. Choose All or another date above\\.$`))
  filters().props.onChange('OUT')
  view.render(); await view.effects()
  assert.match(said(), new RegExp(`^Nothing was sent on ${longDay}\\. Choose All or another date above\\.$`))
  const tree = view.render()
  assert.equal(nodes(tree, node => node.type === 'h3' && node.props.className === 'history-office__day').length, 0, 'no day heading over nothing')
  assert.equal(nodes(tree, node => node.props?.className === 'muted history-office__hint').length, 0, 'and nothing to select')
  // The render between choosing a new date and starting its read must not call the new day empty.
  nodes(tree, node => node.type === 'input' && node.props.type === 'date')[0].props.onChange({ target: { value: '2026-11-20' } })
  assert.doesNotMatch(text(view.render()), /Nothing was/, 'a day that has not been read yet is not called empty')
  await view.effects()
  assert.match(said(), /Nothing was sent on Friday, November 20, 2026\./)
})

test('a receipt recorded by registering a folder says it was registered here, and no other row does', async t => {
  assert.equal(isRegistrationReceipt({ status: 'IN', remarks: ' Registered and received at origin office ' }), true)
  assert.equal(isRegistrationReceipt({ status: 'in', remarks: 'Registered and received at origin office' }), true)
  assert.equal(isRegistrationReceipt({ status: 'OUT', remarks: 'Registered and received at origin office' }), false, 'a send is never a registration')
  assert.equal(isRegistrationReceipt({ status: 'IN', remarks: 'Registered and received at origin office, then checked' }), false, 'a clerk\'s own words are not the system sentence')
  assert.equal(isRegistrationReceipt({ status: 'IN', remarks: '' }), false)
  assert.equal(isRegistrationReceipt(null), false)
  const registration = { ...log[0], id: 11, remarks: 'Registered and received at origin office' }
  const plainReceipt = { ...log[0], id: 12, remarks: 'Received at Accounting Office' }
  const clerkNote = { ...log[0], id: 13, remarks: 'Registered by hand, then checked.' }
  const send = { ...log[1], id: 14, remarks: 'Registered and received at origin office' }
  const view = await historyPage({ officeMovements: async () => ({ ...day, movements: [registration, plainReceipt, clerkNote, send], total: 4, stats: { total: 4, in_flow: 3, out_flow: 1 } }) }, '?view=office')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  const rows = nodes(view.render(), node => node.type === 'button' && node.props.className === 'history-activity__row').map(text)
  assert.equal(rows.length, 4)
  assert.match(rows[0], /DOC-2026-000001 · Receiving clerk · Registered here/)
  assert.doesNotMatch(rows[0], /Registered and received at origin office/, 'the system sentence itself stays hidden')
  assert.doesNotMatch(rows[1], /Registered here/)
  assert.match(rows[2], /Registered by hand, then checked\./, 'a clerk\'s own note is kept')
  assert.doesNotMatch(rows[2], /Registered here/)
  assert.match(rows[3], /Sent to Budget Office/)
  assert.doesNotMatch(rows[3], /Registered here/)
})

test('the page help describes the day-by-day trail and the office log in the words the page uses', async () => {
  const { HELP_PAGES } = await server.ssrLoadModule('/src/help.js')
  assert.ok(HELP_PAGES.history.steps.some(step => /one day at a time/.test(step)))
  assert.ok(HELP_PAGES.history.steps.some(step => /^Office activity: pick a day, then All, Received or Sent\. Select a folder to open its history/.test(step)))
  assert.doesNotMatch(JSON.stringify(HELP_PAGES.history), /complete (?:daily )?log|page controls/i, 'no "complete log" or "page controls" in the help')
})

// ----- The styles (a CSS file cannot be run here, so what matters most is pinned as text) -----
const stylesheet = name => readFile(new URL(`../src/${name}`, import.meta.url), 'utf8')

test('the History styles keep the readable sizes, the 44px targets and the visible focus, and use no coloured edge stripes', async () => {
  const css = await stylesheet('history-page.css')
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)(px|rem)/g)].map(match => Number(match[1]) * (match[2] === 'rem' ? 16 : 1))
  assert.ok(sizes.length >= 12, 'the sizes are declared in this file')
  assert.ok(Math.min(...sizes) >= 14, `the smallest text here is ${Math.min(...sizes)}px`)
  for (const selector of ['history-activity__row', 'history-lookup__submit']) assert.match(css, new RegExp(`\\.${selector} \\{[^}]*min-height: 44px`), `${selector} is at least 44px high`)
  const unframed = css.match(/[^{}]+\{[^}]*outline:\s*(?:none|0)\b[^}]*\}/g) || []
  assert.equal(unframed.length, 1, 'only one rule takes a focus frame away')
  assert.match(unframed[0], /\.history-result:focus \{/, 'and it is the result box that script focuses, which nobody presses')
  assert.match(css, /\.history-activity__row:focus-visible \{ outline-offset: -3px; \}/, 'the frame stays inside the list, which hides what overflows')
  assert.doesNotMatch(css, /border-(?:left|inline-start)\b/, 'no coloured edge stripes')
  assert.match(css, /\.history-page > :is\(\.history-lookup, \.history-result, \.history-office\) \{ max-width: none; \}/,'the cards fill the page frame (1100px in clarity-pages.css), like the other pages')
})

test('the History styles stack the trail and the log for a phone, and the page loads them', async () => {
  const css = await stylesheet('history-page.css')
  const phone = css.slice(css.indexOf('@media (max-width: 639px)'))
  assert.ok(phone.startsWith('@media (max-width: 639px)'), 'there is a phone layout')
  assert.match(phone, /\.history-trail__time \{ grid-column: 2; \}/, 'the time moves above the words')
  assert.match(phone, /\.history-trail__body \{ grid-column: 2; grid-row: 2; \}/)
  assert.match(phone, /\.history-activity__main \{ grid-column: 1 \/ 3; grid-row: 2; \}/, 'the words get the full row')
  assert.match(await stylesheet('pages/HistoryPage.jsx'), /^import '\.\.\/history-page\.css'$/m)
})

test('the Office activity styles keep the day heading at 16px with its hairline and the hint at 15px, and the controls live in the History stylesheet', async () => {
  const css = await stylesheet('history-page.css')
  assert.match(css, /\.history-office__day \{[^}]*font-size: 1rem; font-weight: 800/)
  assert.match(css, /\.history-office__day::after \{ content: ""; flex: 1; height: 1px;/, 'a hairline after the day, like the trail')
  assert.match(css, /\.app-shell \.history-office > \.history-office__hint \{[^}]*font-size: 15px/, 'the hint outweighs the shared ".sf-life .muted" rule, which would make it 14px')
  assert.match(css, /\.app-shell \.history-office > \.error \+ \.history-office__day \{[^}]*margin-top: 20px/, 'a failed refresh keeps the rows, so the notice must not sit against the day heading below it')
  assert.match(css, /\.history-activity-controls \{ display: flex; flex-wrap: wrap;/)
  assert.doesNotMatch(css, /history-office__count|\.history-office > \.muted/, 'the old count and description rules are gone')
  assert.doesNotMatch(await stylesheet('clarity-pages.css'), /history-activity-controls/, 'the controls belong to the History stylesheet now')
  const narrow = css.slice(css.indexOf('@media (max-width: 760px)'), css.indexOf('@media (max-width: 639px)'))
  assert.match(narrow, /\.history-activity-controls > \.field \{ width: 100%; \}/, 'the date box takes the full width on a narrow window')
})

test('the old History rules are gone from the shared stylesheets, and the receipt note style they once shared is kept', async () => {
  const dead = /history-picks|history-folder-summary|timeline__item|timeline__copy|timeline__person|\.history-lookup/
  for (const name of ['index.css', 'sf-life.css', 'page-layout.css', 'clarity-pages.css', 'finishing-polish.css', 'readable.css']) assert.doesNotMatch(await stylesheet(name), dead, name)
  assert.match(await stylesheet('index.css'), /^\.timeline__note \{/m, 'the counted-pages note in each receipt still has its base style')
})

test('a receipt with a required item missing names that item in its line and lists it first in plain words', () => {
  const html = compact({ ...cleanReceipt, status: 'incomplete', items: [
    { id: 'main', name: 'Main document', registered_pages: 2, pages: 2, required: true },
    { id: 'air', name: 'Acceptance and Inspection Report', registered_pages: 0, pages: 0, required: true },
  ] })
  assert.match(html, /<summary>Receipt contents incomplete<span> · Acceptance and Inspection Report is missing<\/span>/)
  assert.ok(html.indexOf('Acceptance and Inspection Report: required, but nothing was received') < html.indexOf('Main document: 2 registered → 2 received'), 'the problem line comes first')
  assert.match(html, /<li class="is-problem"><strong>Acceptance and Inspection Report: required, but nothing was received<\/strong><\/li>/)
  assert.doesNotMatch(html, /required item missing/, 'the compact list does not use the old wording')
})

const hop = (id, status, office, dest) => ({ id, status, office_name: office, destination_office_name: dest, scanned_at: `2026-11-2${id} 09:00:00`, user_name: 'Clerk' })

test('the route line lists the offices that received the folder, in order, and marks where it is now', () => {
  const doc = { registered_by: { name: 'Maria', office_name: 'Human Resources Office', registered_at: '2026-11-20 08:00:00' } }
  const rows = [hop(1, 'IN', 'Human Resources Office'), hop(2, 'OUT', 'Human Resources Office', 'Engineering Office'), hop(3, 'IN', 'Engineering Office')]
  assert.deepEqual(routeStops(doc, rows), [{ office: 'Human Resources Office', state: 'past' }, { office: 'Engineering Office', state: 'here' }])
  const html = trail({ document: doc, movements: rows })
  assert.match(html, /<ol class="history-route" aria-label="Route of this folder">/)
  assert.match(html, /Engineering Office · Here now/)
  assert.ok(html.indexOf('history-route') < html.indexOf('history-trail__label'), 'the route comes before the trail')
})

test('a folder that was sent and not received yet shows where it is on the way to, and a one-office folder shows no route', () => {
  const doc = { registered_by: { name: 'Maria', office_name: 'Human Resources Office' } }
  const sent = [hop(1, 'IN', 'Human Resources Office'), hop(2, 'OUT', 'Human Resources Office', 'Budget Office')]
  assert.deepEqual(routeStops(doc, sent), [{ office: 'Human Resources Office', state: 'past' }, { office: 'Budget Office', state: 'way' }])
  assert.match(trail({ document: doc, movements: sent }), /Budget Office · On the way/)
  assert.deepEqual(routeStops(doc, [hop(1, 'IN', 'Human Resources Office')]), [])
  assert.deepEqual(routeStops({}, []), [])
  assert.doesNotMatch(trail({ document: doc, movements: [hop(1, 'IN', 'Human Resources Office')] }), /history-route/)
})

test('the route skips repeats at the same office but keeps a return to an earlier one', () => {
  const rows = [hop(1, 'IN', 'A Office'), hop(2, 'OUT', 'A Office', 'B Office'), hop(3, 'IN', 'B Office'), hop(4, 'IN', 'B Office'), hop(5, 'OUT', 'B Office', 'A Office'), hop(6, 'IN', 'A Office')]
  assert.deepEqual(routeStops({}, rows).map(stop => stop.office), ['A Office', 'B Office', 'A Office'])
})

test('the route line styles keep 15px words, a dashed outline for on the way, and no edge stripes', async () => {
  const css = await stylesheet('history-page.css')
  const part = css.slice(css.indexOf('/* The route line'))
  assert.match(part, /\.history-route__office \{[^}]*font-size: 15px/)
  assert.match(part, /history-route__stop--way \.history-route__office \{ border-style: dashed/)
  assert.doesNotMatch(part, /border-left|border-inline-start/)
})

test('only the step that says where the physical folder is now is lit; the other dots are one quiet grey, and the lit step says so in words', async () => {
  const doc = { registered_by: { name: 'Maria', office_name: 'Human Resources Office' } }
  const rows = [hop(1, 'IN', 'Human Resources Office'), hop(2, 'OUT', 'Human Resources Office', 'Engineering Office'), hop(3, 'IN', 'Engineering Office')]
  const html = trail({ document: doc, movements: rows })
  assert.equal(html.split('is-now').length - 1, 1, 'exactly one lit step')
  assert.ok(html.includes('history-trail__now">Here now<'))
  const sent = trail({ document: doc, movements: rows.slice(0, 2) })
  assert.ok(sent.includes('history-trail__now">On the way<'))
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('../src/history-page.css', import.meta.url), 'utf8')
  assert.ok(css.includes('.history-trail__event.is-now::before'))
  assert.ok(!css.includes('history-trail__event--registered::before') && !css.includes('history-trail__event--request::before'), 'no per-kind dot colours')
})

test('the Tracking ID lookup sits on the right of the Folder history / Office activity tabs, and only on the Folder history view', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/HistoryPage.jsx', import.meta.url), 'utf8')
  const head = page.slice(page.indexOf('className="history-head"'), page.indexOf('className="card sf-life__panel history-result"'))
  assert.ok(head.indexOf('history-views') < head.indexOf('history-lookup__form'), 'tabs first (left), lookup after (right)')
  assert.ok(head.includes("{view === 'folder' ? <form"))
  const css = readFileSync(new URL('../src/history-page.css', import.meta.url), 'utf8')
  assert.ok(css.includes('.history-head .history-lookup__form { flex: 1 1 420px; max-width: 640px; margin-left: auto; }'))
})

test('History has no Quick open list; a paste error shows under the lookup row', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/HistoryPage.jsx', import.meta.url), 'utf8')
  assert.ok(!page.includes('QuickOpen'))
  assert.ok(page.includes('history-lookup__error'))
})

test('the receipt line in the trail is a real 44px target with its own marker, and the marker turns when it opens', async () => {
  const css = await stylesheet('history-page.css')
  const summary = css.match(/details\.folder-contents-summary > summary \{[^}]*\}/)?.[0] || ''
  assert.match(summary, /min-height: 44px/)
  assert.match(summary, /cursor: pointer/)
  assert.match(summary, /list-style: none/)
  assert.match(css, /details\.folder-contents-summary > summary::-webkit-details-marker \{ display: none; \}/)
  assert.match(css, /details\.folder-contents-summary\[open\] > summary::before \{ transform: rotate\(45deg\); \}/)
  assert.match(css, /\.history-trail__statement \{[^}]*font-size: 15px/, 'a statement from the system keeps the reading size')
  assert.match(css, /\.folder-contents-summary__body > p:not\(\.timeline__note\) \{/, 'the reason note inside keeps its own box')
})
