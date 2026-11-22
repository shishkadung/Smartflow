import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer, transformWithOxc } from 'vite'
import { formatWhen, reportPeriodBounds } from '../src/tracking.js'
import { reportPeriodQuery, reportViewFromSearch, reportViewParams, custodyReportReturnPath } from '../src/report-navigation.js'

// The Vite server and the register module are ready before the first test is registered. Loaded further down the file, the tests above it could all
// finish first and close the server before the module arrived ("Vite module runner has been closed"), which failed the whole file now and then.
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { ReportRegisterRows } = await server.ssrLoadModule('/src/components/ReportRegister.jsx')

// Run real effects with deferred synthetic reads, never the operational API.
async function component(file, smartflow, initialView, apiText = async () => '', user = { id: 1, role: 'admin', office_id: 4, office_code: 'ACC' }, apiBlob = async () => new Blob([])) {
  const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')
  const slots = [], pending = []
  // A downloaded file is saved through a blob address and a temporary link; both are recorded here instead of touching a browser.
  const downloads = [], blobs = []
  const urls = new Proxy(URL, { get: (target, name) => name === 'createObjectURL' ? blob => { blobs.push(blob); return `blob:test/${blobs.length}` } : name === 'revokeObjectURL' ? () => {} : Reflect.get(target, name) })
  let cursor = 0, query = initialView, changes = []
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
  const useState = initial => {
    const index = cursor++
    if (!(index in slots)) {
      slots[index] = { value: typeof initial === 'function' ? initial() : initial }
      slots[index].set = value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value }
    }
    return [slots[index].value, slots[index].set]
  }
  const memo = (create, deps) => {
    const index = cursor++
    if (!slots[index] || !same(slots[index].deps, deps)) slots[index] = { deps, value: create() }
    return slots[index].value
  }
  const context = {
    Date, Number, String, Boolean, Object, Math, JSON, URLSearchParams, URL: urls, Blob,
    // The one-minute timer that frees a saved file must not keep the test process alive.
    setTimeout: (callback, delay, ...rest) => { const timer = setTimeout(callback, delay, ...rest); if (delay >= 30000) timer.unref?.(); return timer },
    h: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: 'Fragment',
    useState, useMemo: memo, useCallback: (fn, deps) => memo(() => fn, deps),
    useRef: initial => memo(() => ({ current: initial }), []),
    useEffect: (effect, deps) => {
      const index = cursor++
      if (!slots[index] || !same(slots[index].deps, deps)) {
        slots[index]?.cleanup?.()
        slots[index] = { deps }
        pending.push(() => { slots[index].cleanup = effect() })
      }
    },
    useAuth: () => ({ user, smartflow, apiText, apiBlob }),
    useSearchParams: () => [reportViewParams(query), params => { query = reportViewFromSearch(params) }],
    ApiError: Error, reportPeriodBounds, formatWhen, reportPeriodQuery, reportViewFromSearch, reportViewParams,
    statTone: () => 'stat', window: { open() { return null } },
    document: { getElementById() { return null }, createElement: tag => { const link = { tag, click() { downloads.push({ download: link.download, href: link.href }) } }; return link } },
  }
  for (const match of source.matchAll(/^import \{([^}]+)\} from /gm)) for (const name of match[1].split(',').map(value => value.trim())) if (!(name in context)) context[name] = name
  for (const match of source.matchAll(/^import (\w+) from /gm)) if (!(match[1] in context)) context[match[1]] = match[1]
  const name = /export default function (\w+)/.exec(source)[1]
  const local = source.replace(/^import .*\r?\n/gm, '').replace(/export default function /, 'function ').replace(/export function /g, 'function ')
  const result = await transformWithOxc(`${local}\nglobalThis.Page=${name}`, file, { jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'Fragment' } })
  vm.createContext(context)
  vm.runInContext(result.code, context)
  return {
    render(props = {}) { cursor = 0; return context.Page({ view: query, onChange: value => { changes.push(value); query = { ...query, ...value } }, ...props }) },
    async effects() { while (pending.length) pending.shift()(); for (let i = 0; i < 15; i++) await Promise.resolve() },
    change(value) { query = { ...query, ...value } },
    get changes() { return changes },
    get downloads() { return downloads },
    get blobs() { return blobs },
    get query() { return query },
    dispose() { slots.forEach(slot => slot?.cleanup?.()) },
  }
}
function walk(node, predicate) {
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of [node.props?.children, node.props?.action, node.props?.actions].flat(Infinity)) { const found = walk(child, predicate); if (found) return found }
  return null
}
function text(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node !== 'object') return String(node)
  if (Array.isArray(node)) return node.map(text).join(' ')
  return [node.props?.children, node.props?.action, node.props?.actions].map(text).join(' ')
}
const button = (node, label) => walk(node, item => item.type === 'button' && text(item).trim() === label)
const named = name => node => (typeof node.type === 'function' ? node.type.name : node.type) === name
const defer = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const base = reportViewFromSearch('month=2026-10')
const response = (rows = [], total = rows.length, page = 1) => ({ documents: rows, total, page, page_size: 25, total_pages: Math.max(1, Math.ceil(total / 25)), as_of: '2026-10-23 12:00:00', timezone: 'Asia/Manila' })

test('report navigation preserves committed filters and excludes hidden outstanding classification and external return paths', () => {
  const view = reportViewFromSearch('period=quarter&quarter=2026-Q3&scope=activity&classification=delayed&office_id=4&q=Signed+schedule&page=3')
  assert.deepEqual(reportPeriodQuery(view), { period: 'quarter', year: '2026', quarter: '3' })
  assert.deepEqual(reportViewFromSearch(reportViewParams(view)), view)
  const returnTo = custodyReportReturnPath(`/admin/reports?${reportViewParams(view)}&unexpected=ignored`)
  assert.match(returnTo, /classification=delayed/)
  assert.doesNotMatch(returnTo, /unexpected/)
  assert.equal(reportViewFromSearch('scope=outstanding&classification=delayed').classification, 'all')
  for (const path of ['https://external.invalid/admin/reports', '//external.invalid/admin/reports', '/admin/reports/../../users', '/documents', '/admin/reports\\evil']) assert.equal(custodyReportReturnPath(path), null)
})

test('register pins the summary cutoff and ignores a late response for an abandoned search', async t => {
  const old = defer(), calls = []
  const instance = await component('components/ReportRegister.jsx', { reportsRegister: query => { calls.push(query); return calls.length === 1 ? old.promise : Promise.resolve(response([{ document_id: 'NEW' }])) } }, base)
  t.after(() => instance.dispose())
  instance.render({ asOf: '2026-10-23 12:00:00' }); await instance.effects()
  instance.change({ q: 'new', page: 1 })
  instance.render({ asOf: '2026-10-23 12:00:00' }); await instance.effects()
  let tree = instance.render({ asOf: '2026-10-23 12:00:00' })
  assert.equal(walk(tree, named('ReportRegisterRows')).props.rows[0].document_id, 'NEW')
  old.resolve(response([{ document_id: 'OLD' }]))
  await instance.effects(); tree = instance.render({ asOf: '2026-10-23 12:00:00' })
  assert.equal(walk(tree, named('ReportRegisterRows')).props.rows[0].document_id, 'NEW')
  assert.equal(calls[0].as_of, '2026-10-23 12:00:00')
  assert.equal(calls[1].q, 'new')
  instance.render({ asOf: '2026-10-23 12:00:00', movementWatermark: 44, correctionWatermark: 0 }); await instance.effects()
  assert.equal(calls[2].movement_watermark, 44)
  assert.equal(calls[2].correction_watermark, 0)
})

test('changed-query failures never reuse old records; same-query stale empty reads cannot claim an all-clear', async t => {
  let calls = 0
  const instance = await component('components/ReportRegister.jsx', { reportsRegister: () => ++calls === 1 ? Promise.resolve(response()) : Promise.reject(new Error('offline')) }, base)
  t.after(() => instance.dispose())
  instance.render(); await instance.effects()
  assert.match(text(instance.render()), /No recorded folder activity/)
  instance.render({ revision: 1 }); await instance.effects()
  let tree = instance.render({ revision: 1 })
  assert.match(text(tree), /Previously loaded register may be stale/)
  assert.match(text(tree), /Current folder status could not be verified/)
  assert.doesNotMatch(text(tree), /No recorded folder activity|No outstanding transfers/)
  instance.change({ scope: 'outstanding' })
  instance.render({ revision: 1 }); await instance.effects(); tree = instance.render({ revision: 1 })
  assert.match(text(tree), /Folder register unavailable/)
  assert.doesNotMatch(text(tree), /No outstanding transfers|Page 1/)
  assert.equal(walk(tree, node => node.type === 'ReportRegisterRows'), null)
})

test('server pages remain server queries and an unavailable page offers recovery without claiming zero matches', async t => {
  const calls = []
  const instance = await component('components/ReportRegister.jsx', { reportsRegister: async query => { calls.push(query); return response([], 30, query.page) } }, { ...base, page: 3, office_id: '4', q: 'schedules' })
  t.after(() => instance.dispose())
  instance.render(); await instance.effects()
  const tree = instance.render()
  assert.match(text(tree), /This page is no longer available/)
  assert.doesNotMatch(text(tree), /No folders match/)
  button(tree, 'Go to first page').props.onClick()
  instance.render(); await instance.effects()
  assert.equal(calls[1].page, 1)
  assert.equal(calls[1].office_id, '4')
  assert.equal(calls[1].q, 'schedules')
})

test('export errors preserve the verified report, while summary metrics expose counts and their register classification', async t => {
  const summary = { period: 'month', month: '2026-10', office_id: 4, export_allowed: true, period_start: '2026-10-01 00:00:00', period_end: '2026-10-23 12:00:00', as_of: '2026-10-23 12:00:00', movement_watermark: 44, correction_watermark: 0, totals: { documents_in_period: 4 }, compliance: { on_time: { count: 2, percent: 50 }, unforwarded: { count: 1, percent: 25 }, delayed: { count: 1, percent: 25 } }, office_totals: [{ office_id: 4, docs_processed: 4 }] }
  let exportQuery
  const instance = await component('pages/AdminReportsPage.jsx', { reportsSummary: async () => summary, auditExceptions: async () => ({ exceptions: [] }) }, base, async (_endpoint, query) => { exportQuery = query; throw new Error('download failed') })
  t.after(() => instance.dispose())
  instance.render(); await instance.effects()
  let tree = instance.render()
  const selected = walk(tree, node => node.type === 'button' && text(node).includes('Late receipt'))
  assert.match(text(selected), /1.*25%/)
  await button(tree, 'Download CSV').props.onClick()
  tree = instance.render()
  assert.match(text(tree), /Export could not be prepared.*download failed/)
  assert.doesNotMatch(text(tree), /Custody report unavailable/)
  assert.equal(exportQuery.as_of, summary.as_of)
  assert.equal(exportQuery.movement_watermark, 44)
  assert.equal(exportQuery.correction_watermark, 0)
  selected.props.onClick()
  assert.equal(instance.query.classification, 'delayed')
  assert.equal(instance.query.scope, 'activity')
  assert.equal(instance.query.section, 'register', 'a summary tile opens the register part')
})

const pageSummary = { period: 'month', month: '2026-10', office_id: 4, export_allowed: true, period_start: '2026-10-01 00:00:00', period_end: '2026-10-23 12:00:00', as_of: '2026-10-23 12:00:00', movement_watermark: 44, correction_watermark: 0, totals: { documents_in_period: 4 }, compliance: { on_time: { count: 2, percent: 50 }, unforwarded: { count: 1, percent: 25 }, delayed: { count: 1, percent: 25 } }, office_totals: [{ office_id: 4, docs_processed: 4 }] }
const exceptionRows = [{ document_id: 'DOC-2026-000001', exception_type: 'unforwarded' }, { document_id: 'DOC-2026-000002', exception_type: 'skipped_office' }]
function parts(tree) {
  const found = []
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (node.props?.role === 'tabpanel') found.push(node)
    for (const child of [node.props?.children].flat(Infinity)) visit(child)
  }
  visit(tree)
  return found
}
const shown = tree => parts(tree).filter(node => !node.props.hidden).map(node => node.props['aria-label'])
const partTabs = tree => walk(tree, node => node.type === 'Segmented' && node.props.options?.some(option => option.value === 'register'))

test('Custody reports shows only the summary: no part tabs, no Needs a look panel, no folders or exceptions', async t => {
  const instance = await component('pages/AdminReportsPage.jsx', { reportsSummary: async () => pageSummary, auditExceptions: async () => ({ exceptions: exceptionRows }) }, base)
  t.after(() => instance.dispose())
  instance.render(); await instance.effects(); await instance.effects()
  const tree = instance.render()
  assert.ok(walk(tree, named('CoaSummaryHero')), 'the summary card stays')
  assert.equal(partTabs(tree), null, 'no Summary / Folders tabs')
  assert.equal(parts(tree).length, 0, 'no part panels')
  assert.ok(!walk(tree, named('ReportRegister')) && !walk(tree, named('ExceptionCard')) && !walk(tree, named('ReportAttention')), 'no register, exception list or attention panel')
})

test('the report part is part of the address only when it is not the overview', () => {
  assert.equal(reportViewFromSearch('month=2026-10').section, 'overview')
  assert.equal(reportViewFromSearch('section=register').section, 'register')
  assert.equal(reportViewFromSearch('section=departments').section, 'departments')
  assert.equal(reportViewFromSearch('section=bogus').section, 'overview')
  assert.doesNotMatch(String(reportViewParams(base)), /section/)
  assert.match(String(reportViewParams({ ...base, section: 'departments' })), /section=departments/)
  assert.match(custodyReportReturnPath('/admin/reports?month=2026-10&section=register&page=2'), /section=register/)
  assert.doesNotMatch(custodyReportReturnPath('/admin/reports?month=2026-10&section=overview'), /section/)
  const view = reportViewFromSearch('period=quarter&quarter=2026-Q3&section=exceptions')
  assert.deepEqual(reportViewFromSearch(reportViewParams(view)), view)
})

test('the register lists 10 folders a page and a folder opened from it returns to the register, not the overview', async t => {
  const calls = []
  const instance = await component('components/ReportRegister.jsx', { reportsRegister: async query => { calls.push(query); return response([{ document_id: 'DOC-2026-000001', title: 'Signed schedules' }], 23, 2) } }, { ...base, page: 2, section: 'overview' })
  t.after(() => instance.dispose())
  instance.render(); await instance.effects()
  const tree = instance.render()
  assert.equal(calls[0].page_size, 10)
  assert.equal(calls[0].page, 2)
  const returnTo = walk(tree, named('ReportRegisterRows')).props.returnTo
  assert.match(returnTo, /section=register/)
  assert.match(returnTo, /page=2/)
})

test('register exposes named as-of custody evidence and exact tracking/history links without custody writes', () => {
  const row = { document_id: 'DOC-2026-000001', title: 'Signed schedules', type: 'Others: Supporting papers', classification: 'unforwarded', current_status: 'OUT', current_office_name: 'Budget Office', destination_office_name: 'Accounting Office', last_scanned_at: '2026-10-02 09:00:00', recorded_by: 'Sending clerk', last_sent_at: '2026-10-02 09:00:00', sent_by: 'Sending clerk', last_received_at: '2026-10-01 08:00:00', received_by: 'Receiving clerk', receipt_wait_hours: 120, movement_count: 2, carried_forward: true }
  const returnTo = `/admin/reports?${reportViewParams(base)}`
  const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(ReportRegisterRows, { rows: [row], returnTo })))
  for (const value of ['Signed schedules', 'Receipt not recorded', 'Budget Office', 'Accounting Office', 'Sending clerk', 'Receiving clerk', 'Sent before this period', '120 calendar hours', 'Last received:', 'Last sent:']) assert.ok(html.includes(value), value)
  assert.match(html, /aria-label="Track folder DOC-2026-000001"/)
  assert.match(html, /href="\/documents\?id=DOC-2026-000001&amp;report_return=/)
  assert.match(html, /href="\/history\?id=DOC-2026-000001&amp;report_return=/)
  assert.doesNotMatch(html, /<button|Record IN|Record OUT/)
})

// 20 and 21 November 2026: the summary card holds the three figures, the downloads and the report details; the period field sits beside the period switch.
const loadedPage = async (t, summary) => {
  const instance = await component('pages/AdminReportsPage.jsx', { reportsSummary: async () => summary, auditExceptions: async () => ({ exceptions: [] }) }, base)
  t.after(() => instance.dispose())
  instance.render(); await instance.effects(); await instance.effects()
  return instance.render()
}
test('each summary figure is a number and a name with its folder count and share, and carries no bar', async t => {
  const tree = await loadedPage(t, pageSummary)
  for (const [label, count, share] of [['On time / in process', '2', '50%'], ['Awaiting receipt', '1', '25%'], ['Late receipt', '1', '25%']]) {
    const figure = walk(tree, node => node.type === 'button' && text(node).includes(label))
    assert.ok(figure, label)
    assert.deepEqual(figure.props.children.flat(Infinity).filter(child => child && typeof child === 'object').map(child => child.type), ['b', 'span'], `${label}: a number and a name, nothing else`)
    assert.match(text(figure), new RegExp(`${count}\\s+folders?\\s+·\\s+${share}`), `${label}: the count and the share are still written out`)
  }
})

test('the card has no About this report row and no folded rows under it', async t => {
  const tree = await loadedPage(t, { ...pageSummary, generated_at: '2026-10-23 12:00:00', prepared_by: 'Sample Accountant', outstanding_transfers: 5 })
  const hero = walk(tree, named('CoaSummaryHero'))
  assert.ok(!walk(hero, node => node.type === 'details'), 'no About this report row')
  assert.ok(!walk(tree, node => node.type === 'details'), 'no folded rows on the page')
})

test('the period switch and its Month field share one row above the summary card, and the field is wired to the report', async t => {
  const instance = await component('pages/AdminReportsPage.jsx', { reportsSummary: async () => pageSummary, auditExceptions: async () => ({ exceptions: [] }) }, base)
  t.after(() => instance.dispose())
  instance.render(); await instance.effects(); await instance.effects()
  const tree = instance.render()
  const row = walk(tree, node => node.type === 'div' && String(node.props?.className).split(' ').includes('report-period'))
  assert.ok(row, 'one period row')
  assert.ok(walk(row, named('Segmented')), 'the Monthly / Quarterly / Annual switch')
  const picker = walk(row, named('ReportPeriodPicker'))
  assert.deepEqual([picker.props.period, picker.props.value], ['month', '2026-10'], 'the field shows the period on screen')
  assert.equal(walk(walk(tree, named('CoaSummaryHero')), named('ReportPeriodPicker')), null, 'the summary card no longer holds a second field')
  picker.props.onChange('2026-09')
  assert.equal(instance.query.month, '2026-09', 'choosing a month asks for that month')
})

test('the server note is no longer printed under the figures', async t => {
  const note = 'This summary supports our own review of folder custody. It is not a COA report, form or audit result.'
  const hero = walk(await loadedPage(t, { ...pageSummary, submission_note: note }), named('CoaSummaryHero'))
  assert.equal(walk(hero, node => node.props?.className === 'report-submission-note'), null, 'the note is not shown on the page')
  assert.equal(walk(hero, node => node.props?.className === 'hint'), null, 'no bold hint in the card')
  assert.equal(walk(walk(await loadedPage(t, pageSummary), named('CoaSummaryHero')), node => node.props?.className === 'report-submission-note'), null, 'nothing is shown when the server sent no reminder')
})

test('Download Excel is the filled button, CSV and Print / Save PDF are outlined buttons, and one outstanding transfer is written in the singular', async t => {
  const hero = walk(await loadedPage(t, { ...pageSummary, outstanding_transfers: 1, carried_forward_transfers: 1 }), named('CoaSummaryHero'))
  assert.equal(button(hero, 'Print / Save PDF')?.props.className, 'btn-secondary', 'the ghost style looked like a caption; the outlined style looks like a button')
  assert.equal(button(hero, 'Download CSV')?.props.className, 'btn-secondary')
  assert.equal(button(hero, 'Download Excel')?.props.className, 'btn', 'the Excel file opens properly in Excel, so it is the main download')
  const actions = walk(hero, node => node.props?.className === 'report-actions')
  assert.deepEqual(actions.props.children.flat().filter(Boolean).map(node => text(node).trim()), ['Download Excel', 'Download CSV', 'Print / Save PDF'], 'the three downloads, in this order')
  assert.doesNotMatch(text(hero), /outstanding transfer/, 'the About row that held this line was removed')
})

// 21 November 2026: an Excel (.xlsx) download beside the CSV, so Excel shows proper column widths and keeps text as text.
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const workbookBytes = () => new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 8, 0, 8, 0])], { type: XLSX_TYPE })
const exportPage = async (t, { text: readText = async () => '', blob: readBlob = async () => workbookBytes(), summary = pageSummary, user } = {}) => {
  const instance = await component('pages/AdminReportsPage.jsx', { reportsSummary: async () => summary, auditExceptions: async () => ({ exceptions: [] }) }, base, readText, user, readBlob)
  t.after(() => instance.dispose())
  instance.render(); await instance.effects(); await instance.effects()
  return instance
}

test('Download Excel asks for the workbook as bytes, with the loaded report’s own evidence, and saves it as .xlsx', async t => {
  const calls = []
  const instance = await exportPage(t, { text: async (...args) => { calls.push(['text', ...args]); return '' }, blob: async (path, query) => { calls.push(['blob', path, query]); return workbookBytes() } })
  await button(instance.render(), 'Download Excel').props.onClick()
  assert.equal(calls.length, 1, 'the workbook is read once, as bytes, and never as text')
  const [kind, path, query] = calls[0]
  assert.deepEqual([kind, path, query.format], ['blob', 'reports-summary.php', 'xlsx'])
  assert.deepEqual([query.office_id, query.as_of, query.movement_watermark, query.correction_watermark], [4, pageSummary.as_of, 44, 0], 'the file holds the same evidence as the report on screen')
  assert.deepEqual(instance.downloads.map(file => file.download), ['SmartFlow-custody-month-2026-10-01.xlsx'])
  assert.equal(instance.blobs[0].type, XLSX_TYPE)
  assert.equal(instance.blobs[0].size, 10, 'the bytes are kept as they came: no text conversion and no byte-order mark')
  assert.doesNotMatch(text(instance.render()), /Export could not be prepared/)
})

test('a response that is not a workbook, or a refused request, is reported and nothing is saved', async t => {
  const notWorkbook = await exportPage(t, { blob: async () => new Blob(['<br />Notice: something was printed before the file'], { type: XLSX_TYPE }) })
  await button(notWorkbook.render(), 'Download Excel').props.onClick()
  assert.deepEqual(notWorkbook.downloads, [], 'a page of text is never saved under an Excel name')
  assert.match(text(notWorkbook.render()), /Export could not be prepared\.\s+The server did not send an Excel file\./)
  assert.ok(button(notWorkbook.render(), 'Download Excel') && !button(notWorkbook.render(), 'Download Excel').props.disabled, 'the buttons come back, so it can be tried again')
  const empty = await exportPage(t, { blob: async () => new Blob([]) })
  await button(empty.render(), 'Download Excel').props.onClick()
  assert.deepEqual(empty.downloads, [], 'an empty response is not a workbook either')
  assert.match(text(empty.render()), /did not send an Excel file/)
  // A real workbook starts with the two letters PK; a page that starts with only one of them, or with them in the wrong place, is not one.
  for (const body of ['P', 'PX is not a zip file', 'XK is not a zip file', 'KP is not a zip file']) {
    const impostor = await exportPage(t, { blob: async () => new Blob([body], { type: XLSX_TYPE }) })
    await button(impostor.render(), 'Download Excel').props.onClick()
    assert.deepEqual(impostor.downloads, [], `"${body}" is not saved as a workbook`)
    assert.match(text(impostor.render()), /did not send an Excel file/)
  }
  const refused = await exportPage(t, { blob: async () => { throw new Error('Only Accounting administrators can export municipal summaries') } })
  await button(refused.render(), 'Download Excel').props.onClick()
  assert.deepEqual(refused.downloads, [])
  const tree = refused.render()
  assert.match(text(tree), /Export could not be prepared\.\s+Only Accounting administrators can export municipal summaries/)
  assert.doesNotMatch(text(tree), /Custody report unavailable/, 'the verified report stays on screen')
})

test('while the workbook is being prepared only the Excel button says so, and every download waits', async t => {
  const gate = defer(), reads = []
  const instance = await exportPage(t, { text: async (...args) => { reads.push(args); return '' }, blob: () => gate.promise })
  const click = button(instance.render(), 'Download Excel').props.onClick()
  const busy = instance.render()
  assert.equal(button(busy, 'Preparing…')?.props.className, 'btn', 'the Excel button shows the progress')
  assert.ok(button(busy, 'Preparing…').props.disabled)
  assert.ok(button(busy, 'Download CSV').props.disabled && button(busy, 'Print / Save PDF').props.disabled, 'the other downloads wait')
  assert.equal(await button(busy, 'Download CSV').props.onClick(), undefined, 'a second download is not started')
  assert.deepEqual(reads, [])
  gate.resolve(workbookBytes()); await click
  const done = instance.render()
  assert.ok(button(done, 'Download Excel') && !button(done, 'Download Excel').props.disabled)
  assert.equal(button(done, 'Preparing…'), null)
  assert.equal(instance.downloads.length, 1)
})

test('a workbook that arrives after the report on screen has changed is not saved under the new report', async t => {
  const gate = defer()
  const instance = await exportPage(t, { blob: () => gate.promise })
  const click = button(instance.render(), 'Download Excel').props.onClick()
  instance.change({ month: '2026-09' })
  instance.render(); await instance.effects(); await instance.effects()
  gate.resolve(workbookBytes()); await click
  assert.deepEqual(instance.downloads, [], 'a file made for the old month is not saved while another month is on screen')
  assert.doesNotMatch(text(instance.render()), /Export could not be prepared/, 'and it is not an error either: the page simply moved on')
})

test('Download CSV still reads text, adds the byte-order mark that keeps accents right in Excel, and saves a .csv', async t => {
  const instance = await exportPage(t, { text: async () => 'Municipality of Urbiztondo\r\n' })
  await button(instance.render(), 'Download CSV').props.onClick()
  assert.deepEqual(instance.downloads.map(file => file.download), ['SmartFlow-custody-month-2026-10-01.csv'])
  assert.equal(instance.blobs[0].type, 'text/csv;charset=utf-8')
  assert.equal(Array.from(new Uint8Array(await instance.blobs[0].arrayBuffer()).slice(0, 3)).join(','), '239,187,191')
})

test('without export authority there is no Excel button either', async t => {
  const instance = await exportPage(t, { summary: { ...pageSummary, export_allowed: false } })
  const tree = instance.render()
  assert.equal(button(tree, 'Download Excel'), null)
  assert.equal(button(tree, 'Download CSV'), null)
  assert.match(text(tree), /Only Accounting administrators can export municipal COA summaries/)
})

test('Monthly, Quarterly and Annual each ask the server for that period and show the matching field', async t => {
  const asked = []
  const answer = period => async (...args) => { asked.push([period, ...args.slice(1)]); return { ...pageSummary, period } }
  const instance = await component('pages/AdminReportsPage.jsx', { reportsSummary: answer('month'), reportsSummaryQuarterly: answer('quarter'), reportsSummaryAnnual: answer('year'), auditExceptions: async () => ({ exceptions: [] }) }, base)
  t.after(() => instance.dispose())
  instance.render(); await instance.effects(); await instance.effects()
  const switcher = () => walk(instance.render(), node => node.type === 'Segmented' && node.props.options?.some(option => option.value === 'quarter'))
  assert.deepEqual(Array.from(switcher().props.options, option => option.label), ['Monthly', 'Quarterly', 'Annual'])
  for (const period of ['quarter', 'year', 'month']) {
    switcher().props.onChange(period)
    assert.equal(instance.query.period, period, period + ': the address changes')
    instance.render(); await instance.effects(); await instance.effects()
    assert.equal(asked.at(-1)[0], period, period + ': the server is asked for it')
    assert.equal(walk(instance.render(), named('ReportPeriodPicker')).props.period, period, period + ': the field matches')
  }
  assert.deepEqual(asked.map(row => row[0]), ['month', 'quarter', 'year', 'month'])
})
