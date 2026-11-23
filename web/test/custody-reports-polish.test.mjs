import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

// 20 November 2026: the Custody reports page got a status pill on each register row, page-style tabs for its four parts and one card that holds the report lines.
// 21 November 2026 (the project user: "nakaka overwhelmed pa rin"): a calmer Overview. The bars, the boxed rows and the second period field are gone;
// trail completion and average time are two plain rows, the offices are one table, the period field sits beside the period switch and the report details
// sit in one "About this report" row. Presentation only: no figure, filter or export changed.
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { CoaSummaryHero, ReportPeriodPicker } = await server.ssrLoadModule('/src/components/ui.jsx')
const { ReportFlowMetrics, ReportOfficeTotals } = await server.ssrLoadModule('/src/pages/AdminReportsPage.jsx')
const { ReportRegisterRows } = await server.ssrLoadModule('/src/components/ReportRegister.jsx')
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props))
const read = path => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('the summary card counts one document in the singular', () => {
  const one = render(CoaSummaryHero, { monthLabel: 'October 2026', docsInPeriod: 1 })
  assert.match(one, /1 document with activity · municipal system/)
  assert.doesNotMatch(one, /1 documents/)
  assert.match(render(CoaSummaryHero, { monthLabel: 'October 2026', docsInPeriod: 40 }), /40 documents with activity/)
  assert.match(render(CoaSummaryHero, { monthLabel: 'October 2026', docsInPeriod: 0 }), /0 documents with activity/)
})

test('trail completion and average time at an office are two plain rows, with no bar and no boxed row', () => {
  const completion = { completed: 4, of: 12, percent: 33.3, basis: '' }
  const time = { average_hours: 5, forwarded_stays: 1, open_stays: 0, basis: '' }
  const html = render(ReportFlowMetrics, { data: { completion, processing_time: time } })
  assert.match(html, /<dl class="report-facts">/)
  assert.match(html, /<div><dt>Folders that finished their route<\/dt><dd>4 of 12 folders · 33\.3%<\/dd><\/div>/)
  assert.match(html, /<div><dt>Time a folder stays at an office<\/dt><dd>5 h before sending · 1 sent, 0 still at the office<\/dd><\/div>/)
  assert.match(html, /<p class="report-flow-metrics__lead">12 folders were handled this period\. 4 have finished their route\.<\/p>/, 'one plain sentence comes first')
  assert.doesNotMatch(html, /report-meter|list-item/, 'no bar and no boxed row')
  const empty = render(ReportFlowMetrics, { data: { completion: { ...completion, percent: null }, processing_time: { ...time, average_hours: null } } })
  assert.match(empty, /<dd>No folders with activity in this period<\/dd>/, 'an empty period has no percent, so none is invented')
  assert.match(empty, /<dd>Not available yet: no folder has been sent this period<\/dd>/)
  assert.doesNotMatch(render(ReportFlowMetrics, { data: { completion } }), /Time a folder stays at an office/, 'only what the server sent is drawn')
  assert.doesNotMatch(render(ReportFlowMetrics, { data: { processing_time: time } }), /Folders that finished their route/)
})

test('by office is one table with a row per office, and a figure that was not reported is a dash, never a zero', () => {
  const data = { office_totals: [
    { office_id: 1, office_name: 'Engineering Office', docs_processed: 8, forwarded_stays: 4, avg_hours_at_office: 5 },
    { office_id: 2, office_name: 'Budget Office', docs_processed: 4, forwarded_stays: 0, avg_hours_at_office: null },
    { office_id: 3, office_name: 'Accounting Office', docs_processed: 0, forwarded_stays: 1, avg_hours_at_office: 60 },
    { office_id: 4, office_name: 'Mayor’s Office', docs_processed: null, processed: null },
  ] }
  const html = render(ReportOfficeTotals, { data, loading: false, periodNoun: 'month' })
  assert.match(html, /<caption class="sr-only">Folders with activity and average time before sending, by office<\/caption>/, 'a screen reader is told what the table is')
  assert.match(html, /<thead><tr><th scope="col">Office<\/th><th scope="col">Folders with activity<\/th><th scope="col">Average time before sending<\/th><\/tr><\/thead>/)
  const rows = [...html.matchAll(/<tr><th scope="row">([^<]*)<\/th><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map(match => match.slice(1))
  assert.deepEqual(rows, [
    ['Engineering Office', '8', '5 h'],
    ['Budget Office', '4', 'None sent'],
    ['Accounting Office', '0', '60 h (2.5 days)'],
    ['Mayor’s Office', '—', '—'],
  ])
  assert.doesNotMatch(html, /report-meter|list-item|NaN|undefined/, 'no bar, no boxed row and no broken figure')
  assert.match(html, /These counts do not mean completed work/, 'the warning against misreading the counts stays')
})

test('one folder is written in the singular and more than one in the plural, as in the printout and the Android app', () => {
  const one = render(ReportFlowMetrics, { data: { completion: { completed: 0, of: 1, percent: 0, basis: '' } } })
  assert.match(one, /0 of 1 folder · 0%/)
  assert.doesNotMatch(one, /1 folders/)
  assert.match(render(ReportFlowMetrics, { data: { completion: { completed: 3, of: 4, percent: 75, basis: '' } } }), /3 of 4 folders · 75%/)
})

test('an office with no folders is left out of the table, and a missing or empty report draws no table', () => {
  const html = render(ReportOfficeTotals, { data: { office_totals: [{ office_id: 1, office_name: 'Engineering Office', docs_processed: 0, forwarded_stays: 0, avg_hours_at_office: null }] }, loading: false, periodNoun: 'month' })
  assert.match(html, /No office had folders this month\./)
  assert.doesNotMatch(html, /had no folders this month<|<ul>/, "the folded list of quiet offices was removed")
  assert.doesNotMatch(html, /<table/)
  const mixed = render(ReportOfficeTotals, { data: { office_totals: [{ office_id: 1, office_name: 'Engineering Office', docs_processed: 1, forwarded_stays: 0, avg_hours_at_office: null }, { office_id: 2, office_name: 'Budget Office', docs_processed: 0, forwarded_stays: 0 }, { office_id: 3, office_name: 'Treasury', docs_processed: 0, forwarded_stays: 0 }] }, loading: false, periodNoun: 'month' })
  assert.match(mixed, /<th scope="row">Engineering Office<\/th><td>1<\/td><td>None sent<\/td>/)
  assert.doesNotMatch(mixed, /offices had no folders/)
  assert.doesNotMatch(mixed, /<th scope="row">Budget Office/, 'a quiet office is not a table row')
  assert.doesNotMatch(html, /NaN|undefined/)
  assert.doesNotMatch(render(ReportOfficeTotals, { data: null, loading: false, periodNoun: 'month' }), /<table/)
  assert.match(render(ReportOfficeTotals, { data: null, loading: false, periodNoun: 'month' }), /unavailable until the report loads/)
  const empty = render(ReportOfficeTotals, { data: { office_totals: [] }, loading: false, periodNoun: 'month' })
  assert.doesNotMatch(empty, /<table/)
  assert.match(empty, /No office totals for this month/)
})

test('each register row shows its classification as a pill in the tones of the summary figures', () => {
  const row = (document_id, classification) => ({ document_id, title: `Folder ${document_id}`, type: 'Disbursement Voucher', classification, current_status: 'IN', current_office_name: 'Budget Office', last_scanned_at: '2026-10-02 09:00:00', recorded_by: 'Sample clerk', movement_count: 2 })
  const rows = [row('A', 'on_time'), row('B', 'unforwarded'), row('C', 'delayed'), row('D', 'something_new')]
  const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(ReportRegisterRows, { rows, returnTo: '/admin/reports' })))
  for (const [tone, label] of [['ok', 'On time \\/ in process'], ['warn', 'Awaiting receipt'], ['bad', 'Late receipt'], ['neutral', 'Classification unavailable']]) {
    assert.match(html, new RegExp(`<span><span class="status-pill status-pill--${tone}">${label}</span></span>`))
  }
})

test('the period field is a month, quarter or year control of its own, and the summary card no longer holds it', () => {
  const month = render(ReportPeriodPicker, { period: 'month', value: '2026-10', onChange() {} })
  assert.match(month, /<label class="report-period__picker"><span>Month<\/span><input type="month"/)
  assert.match(month, /value="2026-10"/)
  assert.match(render(ReportPeriodPicker, { period: 'quarter', value: '2026-Q3', onChange() {} }), /<span>Quarter<\/span><select/)
  assert.match(render(ReportPeriodPicker, { period: 'year', value: '2026', onChange() {} }), /<span>Year<\/span><input type="number"/)
  assert.doesNotMatch(render(CoaSummaryHero, { monthLabel: 'October 2026', docsInPeriod: 1 }), /<input|<select|<label/)
})

test('the three summary figures have no bar: a big number, a grey count and the name of the group', async () => {
  const css = await read('components/report-register.css')
  assert.doesNotMatch(css, /report-meter/, 'the bars are gone')
  assert.match(css, /\.app-shell \.sf-life \.coa-hero \.stats > \.stat b \{ font-size: 36px;/, 'the number is the first thing the eye finds')
  assert.match(css, /\.app-shell \.report-classification small \{[^}]*color: var\(--sf-muted/, 'the folder count and share are quiet grey')
  assert.match(css, /\.app-shell \.report-submission-note \{[^}]*color: var\(--sf-muted/, 'the deadline reminder is quiet text, not a bold hint')
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*\.app-shell \.sf-life \.coa-hero \.stats > \.stat b \{ font-size: 28px; \}/, 'a little smaller on a phone')
})

test('the period switch and its field share one row, which stacks on a phone, and the field is a full-size target', async () => {
  const css = await read('components/report-register.css')
  assert.match(css, /\.app-shell \.report-period \{ justify-content: space-between;/)
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*\.app-shell \.report-period \{ flex-direction: column; align-items: stretch; \}/)
  assert.match(css, /\.app-shell \.report-period__picker :is\(input, select\) \{[^}]*min-height: 44px;/)
})

test('the Overview is flat: label and value side by side, a table that stays readable, and label above value on a phone', async () => {
  const css = await read('components/report-register.css')
  assert.match(css, /\.app-shell \.report-facts > div \{ display: grid; grid-template-columns: minmax\(10rem, 16rem\) minmax\(0, 1fr\);/)
  assert.match(css, /\.app-shell \.report-office-table \{ width: 100%; max-width: 60rem;/, 'the numbers stay close to their office name')
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*\.app-shell \.report-facts > div \{ grid-template-columns: minmax\(0, 1fr\); \}/)
})

test('the bars, the boxed rows and the second period field are gone from the sources', async () => {
  assert.doesNotMatch(await read('pages/AdminReportsPage.jsx'), /ShareBar|report-meter|list-item--static|hint/)
  assert.doesNotMatch(await read('components/ui.jsx'), /coa-hero__month/)
  for (const sheet of ['index.css', 'page-layout.css', 'readable.css']) assert.doesNotMatch(await read(sheet), /coa-hero__month/, sheet)
})

test('the four report parts are page tabs, with a visible active mark and large targets', async () => {
  const css = await read('components/report-register.css')
  const rule = selector => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] || ''
  assert.match(rule('.app-shell .report-sections .segmented'), /background: transparent;/)
  assert.match(rule('.app-shell .report-sections .segmented'), /border: 0;/)
  assert.match(rule('.app-shell .report-sections .segmented button'), /min-height: 48px;/)
  assert.match(rule('.app-shell .report-sections .segmented button.is-active'), /border-bottom-color: var\(--sf-blue, #1d4ed8\);/, 'the active part is marked by more than its colour')
  assert.match(css, /@media \(max-width: 767px\) \{[\s\S]*\.app-shell \.report-sections \.segmented \{ width: 100%; flex-wrap: nowrap;/, 'four short tabs still stay on one phone row')
  assert.match(css, /@media \(max-width: 359px\) \{\s*\.app-shell \.report-sections \.segmented button \{ padding: 8px 2px; \}/, 'and on a 320 px phone they have less padding, so the row does not scroll sideways')
})

test('the three download buttons shrink and wrap inside the summary card, so the third is never pushed off a phone screen', async () => {
  const css = await read('components/report-register.css')
  const rule = css.match(/\.app-shell \.report-hero__foot \.report-actions \{([^}]*)\}/)?.[1] || ''
  assert.match(rule, /flex: 0 1 auto;/, 'the group of buttons may shrink')
  assert.match(rule, /max-width: 100%;/, 'and is never wider than the card')
  assert.match(await read('page-layout.css'), /\.app-shell \.report-actions \{ display: flex; flex-wrap: wrap;/, 'the buttons wrap onto a second row when a phone is too narrow for all three')
})

test('the page no longer renders the Needs a look panel, the part tabs or the folded rows', async () => {
  const jsx = await read('pages/AdminReportsPage.jsx')
  assert.ok(!jsx.includes('<ReportAttention') && !jsx.includes('<ReportRegister') && !jsx.includes('label="Report parts"'))
})

test('Workflow monitoring and Department performance are back in one closed row that loads them only when opened', async () => {
  const jsx = await read('pages/AdminReportsPage.jsx')
  assert.ok(jsx.includes('<ReportDepartmentsFold />') && jsx.includes('Offices month by month') && jsx.includes('How the work moves'))
  assert.match(jsx, /\{open \? children : null\}/)
  assert.match(jsx, /<ReportFold title="How the work moves[^>]*><WorkflowMonitoring \/><\/ReportFold>/)
  assert.match(jsx, /<ReportFold title="Offices month by month"><DepartmentPerformance \/><\/ReportFold>/)
  const { ReportDepartmentsFold } = await server.ssrLoadModule('/src/pages/AdminReportsPage.jsx')
  const html = renderToStaticMarkup(React.createElement(ReportDepartmentsFold))
  assert.ok((html.match(/report-fold/g) || []).length === 2 && html.includes('Offices month by month') && html.includes('How the work moves') && !html.includes('Workflow monitoring'))
})

test('the attention panel lists up to three folders with a problem and opens the register or the exceptions', async () => {
  const { ReportAttention } = await server.ssrLoadModule('/src/pages/AdminReportsPage.jsx')
  const { MemoryRouter } = await import('react-router-dom')
  const render = props => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(ReportAttention, { periodNoun: 'month', onShowClassification() {}, onOpenExceptions() {}, ...props })))
  const ex = i => ({ document_id: 'DOC-2026-00000' + i, exception_type: 'unforwarded', detail: 'Sent to BUD, not received', last_scanned_at: '2026-11-17 09:00:00' })
  const html = render({ compliance: { unforwarded: { count: 4 }, delayed: { count: 2 } }, exceptions: [1, 2, 3, 4, 5].map(ex), isAccounting: true })
  assert.ok(html.includes('Needs a look first'))
  assert.equal((html.match(/class="report-attention__row"/g) || []).length, 3, 'only three rows')
  assert.ok(html.includes('See all 5 exceptions') && html.includes('4 awaiting receipt') && html.includes('2 received late'))
  assert.ok(html.includes('href="/history?id=DOC-2026-000001"'))
  const quiet = render({ compliance: { unforwarded: { count: 0 }, delayed: { count: 0 } }, exceptions: [], isAccounting: true })
  assert.ok(quiet.includes('Nothing needs a look this month'))
  const failed = render({ compliance: {}, exceptions: null, exceptionError: 'Offline', isAccounting: true })
  assert.ok(!failed.includes('Nothing needs a look') && failed.includes('could not be verified'), 'a failed check never claims all is well')
})
