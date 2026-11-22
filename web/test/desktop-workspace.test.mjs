import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { default: DocumentList } = await server.ssrLoadModule('/src/components/DocumentList.jsx')
const documents = [
  { id: 'DOC-2026-000001', title: 'Signed municipal road rehabilitation schedules — END OF FULL TITLE', reference_no: 'ENG-2026-001', tray: 'incoming', current_status: 'OUT', current_office_name: 'Engineering Office', hours_waiting: 25, is_overdue: true, due_at_display: 'Oct 12, 2026 · 5:00 PM' },
  { id: 'DOC-2026-000002', title: 'Approved Budget', tray: 'forwarded', current_status: 'OUT', current_office_name: 'Accounting Office', destination_office_name: 'Treasury Office', hours_waiting: 0.5 },
  { id: 'DOC-2026-000003', title: 'Completed inspection report', tray: 'completed', current_status: 'IN', current_office_name: 'Treasury Office', hours_waiting: 96 },
]

function findElements(node, predicate) {
  const found = []
  function visit(element) {
    if (!React.isValidElement(element)) return
    if (predicate(element)) found.push(element)
    React.Children.forEach(element.props.children, visit)
  }
  visit(node)
  return found
}

test('document table retains custody, deadline, waiting and completed states alongside phone cards', () => {
  const html = renderToStaticMarkup(React.createElement(DocumentList, { documents, selected: documents[0].id, onSelect() {} }))
  assert.equal((html.match(/scope="col"/g) || []).length, 5)
  for (const text of ['Tracking ID', 'Due', 'END OF FULL TITLE', 'From Engineering Office', 'To Treasury Office', 'To receive', '1d 1h', '30 min', 'Oct 12, 2026', 'Completed']) assert.ok(html.includes(text), text)
  assert.match(html, /<tr[^>]+aria-selected="true"/)
  assert.match(html, /mobile-document-list/)
})

test('a folder counted short of its required papers is flagged in the list, in plain words, and only then', () => {
  const rows = [
    { ...documents[0], id: 'DOC-DV', type: 'Disbursement Voucher', contents_status: 'incomplete' },
    { ...documents[1], id: 'DOC-OTHER', type: 'Others', contents_status: 'incomplete' },
    { ...documents[1], id: 'DOC-OK', type: 'Disbursement Voucher', contents_status: 'complete' },
    { ...documents[1], id: 'DOC-DIFF', type: 'Disbursement Voucher', contents_status: 'discrepancy' },
    { ...documents[1], id: 'DOC-NONE', type: 'Disbursement Voucher', contents_status: 'unrecorded' },
  ]
  const html = renderToStaticMarkup(React.createElement(DocumentList, { documents: rows, selected: '', onSelect() {} }))
  // each flagged folder is drawn twice, once in the desktop table and once as a phone card
  assert.equal((html.match(/Supporting documents incomplete/g) || []).length, 2)
  assert.equal((html.match(/Contents incomplete/g) || []).length, 2)
  assert.doesNotMatch(html, /checked complete|compliant|complies/i)
})

test('native row button activates the correct folder for keyboard clicks without bubbling twice', () => {
  const selected = []
  const tree = DocumentList({ documents, selected: documents[0].id, onSelect: id => selected.push(id) })
  const button = findElements(tree, element => element.type === 'button' && element.props.className === 'document-table__select')[1]
  assert.equal(button.props.type, 'button')
  assert.equal(button.props['aria-controls'], 'document-details')
  assert.equal(button.props['aria-pressed'], false)
  let propagationStopped = false
  // Enter and Space activate a native button through click, with no pointer detail.
  button.props.onClick({ detail: 0, stopPropagation() { propagationStopped = true } })
  assert.equal(propagationStopped, true)
  assert.deepEqual(selected, [documents[1].id])
  const row = findElements(tree, element => element.type === 'tr' && element.props.onClick)[2]
  row.props.onClick()
  assert.deepEqual(selected, [documents[1].id, documents[2].id])
})

test('busy custody writes prevent selection through table rows, native buttons and phone cards', () => {
  const selected = []
  const tree = DocumentList({ documents, selected: documents[0].id, busy: true, onSelect: id => selected.push(id) })
  const buttons = findElements(tree, element => element.type === 'button')
  assert.equal(buttons.length, documents.length * 2)
  for (const button of buttons) {
    assert.equal(button.props.disabled, true)
    button.props.onClick({ stopPropagation() {} })
  }
  for (const row of findElements(tree, element => element.type === 'tr' && element.props.onClick)) row.props.onClick()
  assert.deepEqual(selected, [])
})

test('the documents table has one Due column and one status pill; the incomplete-papers flag sits under the title', () => {
  const rows = [{ ...documents[0], id: 'DOC-LATE', type: 'Disbursement Voucher', contents_status: 'incomplete', is_overdue: true, tray: 'in_office', current_status: 'IN' }]
  const html = renderToStaticMarkup(React.createElement(DocumentList, { documents: rows, selected: null, onSelect() {} }))
  const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'))
  assert.doesNotMatch(table, /scope="col">(Wait|Deadline)</)
  assert.match(table, /scope="col">Due</)
  const statusCell = table.split('<td').find(cell => cell.includes('In office')) || ''
  assert.doesNotMatch(statusCell, /Supporting documents incomplete/, 'one pill in Status')
  const titleCell = table.split('<td').find(cell => cell.includes('class="document-table__title"')) || ''
  assert.match(titleCell, /Supporting documents incomplete/)
  assert.match(table, /document-table__due/)
  assert.ok(table.includes('<strong class="document-table__overdue">Overdue</strong> · Waiting'))
})

test('the QR label is shown at once in the folder details, not behind a closed row', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/DocumentsPage.jsx', import.meta.url), 'utf8')
  assert.match(page, /document-qr-section/)
  assert.doesNotMatch(page, /<details[^>]*document-qr-disclosure/)
})

test('the detail panel says overdue once (the pill), has one amber contents warning, keeps the history link inside Folder history and the oversight note last', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/DocumentsPage.jsx', import.meta.url), 'utf8')
  const summary = readFileSync(new URL('../src/components/DocumentSummary.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(summary, /Past deadline/)
  assert.ok(summary.includes('<dt>Due</dt>'))
  assert.ok(summary.includes('Open Folder details and contents to see the counts and notes'))
  assert.ok(page.includes('<DocumentJourney document={doc} /><Link className="linkish document-activity-link"'))
  assert.ok(page.indexOf('document-qr-section') < page.indexOf('oversight · office staff record'), 'oversight note after the QR')
  const css = readFileSync(new URL('../src/clarity-pages.css', import.meta.url), 'utf8')
  const rule = css.split('\n').find(line => line.includes('.document-summary .document-content-warning {')) || ''
  assert.ok(rule && !rule.includes('sf-red'), 'the warning is amber, not red')
})

test('a normal re-check of the open folder does not flash the red "could not confirm" message; only a failed check shows it', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/DocumentsPage.jsx', import.meta.url), 'utf8')
  assert.ok(page.includes('{!detailFresh && detailError ? <p className="error" role="status">We could not confirm'))
  assert.ok(!page.includes('{!detailFresh ? <p className="error"'))
})

test('the QR sits beside its note and button in a compact block, with no heavy 200px centred label', async () => {
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('../src/clarity-pages.css', import.meta.url), 'utf8')
  assert.ok(css.includes('.document-qr-section .document-qr { display: grid; grid-template-columns: 148px'))
})
