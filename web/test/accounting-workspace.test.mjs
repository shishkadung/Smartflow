import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer, transformWithOxc } from 'vite'
import { accountingOfficeRoutes, canUseFolderLookup, isAccountingAdmin, isAccountingOfficeView, officeWorkspaceDocumentsPath } from '../src/accounting-workspace.js'
import { loadDocumentDetail } from '../src/document-detail.js'
import { documentQueue } from '../src/document-queue.js'
import { clerkScanActions, isSignedQrPayload, parseTrackingId } from '../src/tracking.js'
import { preferredForwardDestination, requestReturnPath } from '../src/custody-actions.js'
import { custodyReportReturnPath } from '../src/report-navigation.js'
import { beginScopedRead, failScopedRead, scopedReadView } from '../src/scoped-read.js'
import { isRestrictedFolder, restrictedFolderNote } from '../src/folder-access.js'

const acc = { id: 13, role: 'admin', office_id: 4, office_code: 'ACC', office_name: 'Accounting Office', name: 'Test Accounting Admin' }
const excluded = [
  { ...acc, role: 'staff' }, { ...acc, role: 'head' }, { ...acc, role: 'admin', office_code: 'ENG' },
  { ...acc, role: 'auditor' }, { ...acc, office_id: 0 }, { ...acc, office_id: undefined },
]
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
const originalStorage = globalThis.localStorage
const originalFetch = globalThis.fetch
after(async () => {
  await server.close()
  if (originalStorage === undefined) delete globalThis.localStorage
  else globalThis.localStorage = originalStorage
  globalThis.fetch = originalFetch
})
const { AuthProvider } = await server.ssrLoadModule('/src/auth.jsx')
const { default: AccountingOfficeRoute } = await server.ssrLoadModule('/src/components/AccountingOfficeRoute.jsx')
const { default: Layout, PhoneNav } = await server.ssrLoadModule('/src/components/Layout.jsx')
const { HeadDashboardContent } = await server.ssrLoadModule('/src/pages/HeadHomePage.jsx')
const { HeadAnalyticsContent } = await server.ssrLoadModule('/src/pages/HeadAnalyticsPage.jsx')

function signedMarkup(user, child, path = '/admin') {
  const stored = new Map([['sf_token', 'synthetic-accounting-session'], ['sf_user', JSON.stringify(user)]])
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null }
  globalThis.fetch = () => assert.fail('Static component review must not call the API')
  return renderToStaticMarkup(React.createElement(AuthProvider, null,
    React.createElement(MemoryRouter, { initialEntries: [path] }, child)))
}
const markup = (Component, props) => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(Component, props)))

test('only an Accounting administrator with an assigned office gets the combined office workspace', () => {
  assert.equal(isAccountingAdmin(acc), true)
  for (const user of [null, ...excluded]) assert.equal(isAccountingAdmin(user), false)
  assert.equal(canUseFolderLookup(acc), true)
  assert.equal(canUseFolderLookup({ ...acc, role: 'staff' }), true)
  assert.equal(canUseFolderLookup({ ...acc, role: 'head' }), true)
  assert.equal(canUseFolderLookup({ ...acc, office_code: 'ENG' }), false)
})

test('the actual office route guard admits the combined account and rejects other roles and offices', () => {
  const child = React.createElement(AccountingOfficeRoute, null, React.createElement('p', null, 'office-workspace-only'))
  assert.match(signedMarkup(acc, child, accountingOfficeRoutes.queue), /office-workspace-only/)
  for (const user of excluded) assert.doesNotMatch(signedMarkup(user, child, accountingOfficeRoutes.queue), /office-workspace-only/)
})

test('Accounting desktop navigation groups office work while keeping municipal reports and settings', () => {
  const html = signedMarkup(acc, React.createElement(Layout))
  const desktop = html.match(/<nav class="nav nav--desktop"[^>]*>([\s\S]*?)<\/nav>/)?.[1]
  assert.ok(desktop)
  const links = [...desktop.matchAll(/href="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(links.slice(0, 2), ['/admin', '/admin/reports'])
  assert.ok(!links.includes(accountingOfficeRoutes.analytics), 'Office analytics has no sidebar link: it is the Analytics view of Office queue')
  for (const path of [accountingOfficeRoutes.queue, accountingOfficeRoutes.lookup, '/requests', '/checklists']) {
    assert.equal(links.filter(value => value === path).length, 1, `${path} appears once`)
  }
  assert.match(desktop, /aria-label="Accounting office"/)
  assert.match(desktop, /nav-administration/)
  for (const path of ['/documents', '/history', '/alerts', '/admin/users', '/admin/offices']) assert.ok(links.includes(path))
  assert.ok(!links.includes('/admin/thresholds'), 'Thresholds opens from Offices and has no sidebar link')
  assert.equal(links.filter(value => value.startsWith('/documents')).length, 1, 'one Documents link: the Accounting Office list is a switch on that page')
  assert.doesNotMatch(desktop, /scope=office|Office documents/)
  assert.doesNotMatch(desktop, /href="\/register"/)
  assert.match(html, /Accounting Head \/ Admin/)
  for (const user of excluded.slice(0, 3)) {
    assert.doesNotMatch(signedMarkup(user, React.createElement(Layout)), /href="\/admin\/accounting\//)
  }
})

test('Accounting phone Menu groups office work and preserves Home History Reports Alerts Menu', () => {
  const html = markup(PhoneNav, { home: '/admin', role: 'admin', accounting: true, menuOpen: true, setMenuOpen() {}, pendingRequests: 3, pendingSignups: 1 })
  assert.match(html, /Accounting office<\/h2>/)
  assert.match(html, /Municipal records<\/h2>/)
  assert.match(html, /Settings<\/h2>/)
  for (const path of [accountingOfficeRoutes.queue, accountingOfficeRoutes.lookup]) assert.ok(html.includes(`href="${path}"`))
  assert.ok(!html.includes(`href="${accountingOfficeRoutes.analytics}"`), 'Analytics is a switch on the Office queue page')
  assert.ok(html.includes('href="/admin/offices"'))
  assert.ok(!html.includes('href="/admin/thresholds"'), 'the phone Menu has no separate Thresholds item')
  assert.equal([...html.matchAll(/href="(\/documents[^"]*)"/g)].length, 1, 'one Documents item in the Menu')
  assert.doesNotMatch(html, /scope=office|Office documents/)
  const nav = html.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)?.[1]
  const labels = [...nav.matchAll(/<span>(Home|History|Reports|Alerts|Menu)<\/span>/g)].map(match => match[1])
  assert.deepEqual(labels, ['Home', 'History', 'Reports', 'Alerts', 'Menu'])
  assert.match(nav, /nav-elevated[^>]*href="\/admin\/reports"/)
})

test('office folder links bind scope to the account and ignore any supplied office ID', () => {
  const target = officeWorkspaceDocumentsPath(acc, { id: 'DOC-2026-000001', overdue: 1, office_id: 999, scope: 'municipal' })
  assert.equal(target, '/documents?scope=office&id=DOC-2026-000001&overdue=1')
  assert.equal(isAccountingOfficeView(acc, new URLSearchParams('scope=office&office_id=999')), true)
  assert.equal(isAccountingOfficeView(acc, new URLSearchParams()), false)
  for (const user of excluded) assert.equal(isAccountingOfficeView(user, new URLSearchParams('scope=office')), false)
})

test('office queue keeps paging and gives overdue an office-scoped link', () => {
  const queue = Array.from({ length: 25 }, (_, index) => ({ document_id: `DOC-${index}`, title: `Folder ${index}`, status_label: 'in_office', last_status: 'IN', hours_pending: index }))
  const html = markup(HeadDashboardContent, { accountingOffice: true, officeUser: acc, data: { stats: { in_office: 25, overdue: 2, avg_hours: 6 }, queue }, error: '', loading: false, onRetry() {} })
  assert.match(html, />Office queue<\/h2>/)
  assert.ok(!html.includes('View overdue in Documents'), 'the overdue link is gone')
  assert.match(html, /Showing 20 of 25/)
  assert.doesNotMatch(html, /Register folder|Needs attention first/)
})

test('reused Accounting analytics keeps selected month and office-scoped slow-folder links', () => {
  const html = markup(HeadAnalyticsContent, { accountingOffice: true, user: acc, month: '2026-10', data: { month: '2026-10', stats: { on_time_percent: 50, unforwarded_percent: 25, delayed_percent: 25 }, slow_documents: [{ document_id: 'DOC-2026-000001', hours: 75 }] }, loading: false, error: '', onMonth() {}, onRetry() {} })
  assert.match(html, />Office analytics<\/h2>/)
  assert.match(html, /Accounting Office \(ACC\).*2026-10/)
  assert.match(html, /href="\/documents\?scope=office&amp;id=DOC-2026-000001"/)
  assert.match(html, /Awaiting receipt/)
  assert.match(html, /Delayed/)
})

// Execute real page effects against synthetic API methods. No browser, storage or HTTP is used.
async function page(name, auth, initialQuery, props = {}) {
  const source = await readFile(new URL(`../src/pages/${name}.jsx`, import.meta.url), 'utf8')
  const slots = [], pending = [], navigated = []
  let cursor = 0, query = initialQuery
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
    Date, Number, String, Boolean, Object, Math, URLSearchParams,
    h: (type, properties, ...children) => ({ type, props: { ...properties, children } }), Fragment: 'Fragment',
    useState, useEffect, useRef: initial => memo(() => ({ current: initial }), []), useLiveRefresh: () => 0,
    useAuth: () => auth, useLocation: () => ({ search: query, state: null }), useNavigate: () => path => navigated.push(path),
    useSearchParams: () => [new URLSearchParams(query), next => { query = String(next) }],
    useFolderReceipt: () => ({ requestReceipt: async () => null, receiptDialog: null }),
    useFolderFiling: () => ({ requestFiling: async () => false, filingDialog: null }),
    window: { matchMedia: () => ({ matches: true }), setTimeout, clearTimeout },
    loadRecentDocs: () => [], rememberRecentDoc: () => [],
    isAccountingAdmin, isAccountingOfficeView, officeWorkspaceDocumentsPath, loadDocumentDetail, documentQueue,
    clerkScanActions, parseTrackingId, isSignedQrPayload, preferredForwardDestination, requestReturnPath,
    custodyReportReturnPath, beginScopedRead, failScopedRead, scopedReadView,
  }
  Object.assign(context, { isRestrictedFolder, restrictedFolderNote })
  for (const line of source.matchAll(/^import \{([^}]+)\} from /gm)) {
    for (const entry of line[1].split(',').map(value => value.trim())) if (!(entry in context)) context[entry] = entry
  }
  for (const line of source.matchAll(/^import (\w+) from /gm)) if (!(line[1] in context)) context[line[1]] = line[1]
  const local = source.replace(/^import .*\r?\n/gm, '').replace(/export default function /, 'function ').replace(/export function /g, 'function ')
  const transformed = await transformWithOxc(`${local}\nglobalThis.Page=${name}`, `${name}.jsx`, { jsx: { runtime: 'classic', pragma: 'h', pragmaFrag: 'Fragment' } })
  vm.createContext(context)
  vm.runInContext(transformed.code, context)
  return {
    render() { cursor = 0; return context.Page(props) },
    async effects() { while (pending.length) pending.shift()(); for (let index = 0; index < 16; index++) await Promise.resolve() },
    query(value) { query = value },
    currentQuery() { return query },
    dispose() { for (const slot of slots) slot?.cleanup?.() },
    navigated,
  }
}
function nodes(tree, predicate) {
  if (!tree || typeof tree !== 'object') return []
  return [...(predicate(tree) ? [tree] : []), ...[tree.props?.children, tree.props?.actions, tree.props?.footer].flat(Infinity).flatMap(child => nodes(child, predicate))]
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(' ')
  if (tree == null || typeof tree === 'boolean') return ''
  return typeof tree === 'object' ? text(tree.props?.children) : String(tree)
}

test('Accounting office Documents reads and selection retain incoming scope and reject a URL office override', async t => {
  const calls = []
  const folder = { id: 'DOC-2026-000001', title: 'Incoming Accounting folder', tray: 'incoming', current_office_id: 1, last_movement_id: 10, last_status: 'OUT', can_file: true }
  const view = await page('DocumentsPage', { user: acc, smartflow: {
    offices: async () => ({ offices: [] }),
    officeDocuments: async (id, filters) => { calls.push({ id, filters }); return id ? { document: folder } : { documents: [folder] } },
  } }, '?scope=office&office_id=999&id=DOC-2026-000001')
  t.after(() => view.dispose())
  view.render(); await view.effects()
  let tree = view.render()
  assert.equal(calls.length, 2)
  for (const call of calls) assert.equal(JSON.stringify(call.filters), JSON.stringify({ scope: 'office' }))
  const list = nodes(tree, node => node.type === 'DocumentList')[0]
  assert.equal(list.props.documents.length, 1, 'incoming from Engineering is not dropped by an Accounting current-holder filter')
  assert.match(text(tree), /Accounting office view/)
  assert.equal(nodes(tree, node => node.type === 'FolderHandoff').length, 0)
  assert.equal(nodes(tree, node => node.type === 'button' && /Receive/.test(text(node))).length, 0)
  list.props.onSelect(folder.id)
  tree = view.render()
  assert.equal(new URLSearchParams(view.currentQuery()).get('scope'), 'office', 'selecting a folder retains the office context')
  view.query('?id=DOC-2026-000001')
  tree = view.render()
  assert.equal(nodes(tree, node => node.type === 'DocumentSummary').length, 0, 'office detail is hidden immediately when the scope changes')
  await view.effects(); view.render()
  assert.ok(calls.some(call => call.filters.scope === 'municipal'))
})

// 22 November 2026: Documents and Office documents were one page with two sidebar links, so the Accounting Head's Documents has one switch instead.
const folderIn = (id, extra = {}) => ({ id, title: `Folder ${id}`, tray: 'in_office', current_office_id: 1, last_movement_id: 10, last_status: 'IN', ...extra })
async function documentsView(t, user, query) {
  const calls = []
  const view = await page('DocumentsPage', { user, smartflow: {
    offices: async () => ({ offices: [] }),
    officeDocuments: async (id, filters) => { calls.push({ id, filters }); return id ? { document: folderIn(id) } : { documents: [folderIn('DOC-2026-000001')] } },
  } }, query)
  t.after(() => view.dispose())
  view.render(); await view.effects()
  return { view, calls, tree: view.render() }
}
const switchesIn = tree => nodes(tree, node => node.type === 'Segmented')
const filtersOf = calls => calls.map(call => JSON.stringify(call.filters))

test('Documents has one All offices / Accounting Office switch for the Accounting Head, and it shows the current scope', async t => {
  const all = await documentsView(t, acc, '')
  assert.equal(switchesIn(all.tree).length, 1)
  const [allSwitch] = switchesIn(all.tree)
  assert.equal(allSwitch.props.label, 'Folders shown')
  assert.equal(allSwitch.props.value, 'all')
  assert.equal(JSON.stringify(allSwitch.props.options), JSON.stringify([{ value: 'all', label: 'All offices' }, { value: 'office', label: 'Accounting Office' }]))
  assert.deepEqual(filtersOf(all.calls), ['{"scope":"municipal"}'])
  assert.doesNotMatch(text(all.tree), /Accounting office view/)

  const office = await documentsView(t, acc, '?scope=office')
  assert.equal(switchesIn(office.tree).length, 1)
  assert.equal(switchesIn(office.tree)[0].props.value, 'office')
  assert.deepEqual(filtersOf(office.calls), ['{"scope":"office"}'])
  assert.match(text(office.tree), /Accounting office view/)
})

test('the switch is only for the Accounting Head: other administrators, heads and staff keep the one list their role has', async t => {
  const engineeringAdmin = { ...acc, office_id: 1, office_code: 'ENG', office_name: 'Engineering Office' }
  for (const [label, user, query] of [
    ['another office administrator', engineeringAdmin, ''],
    ['another office administrator who types ?scope=office', engineeringAdmin, '?scope=office'],
    ['Accounting staff', { ...acc, role: 'staff' }, ''],
    ['an Accounting head', { ...acc, role: 'head' }, ''],
  ]) {
    const view = await documentsView(t, user, query)
    assert.equal(switchesIn(view.tree).length, 0, label)
    assert.doesNotMatch(text(view.tree), /Accounting office view/, label)
  }
  const typed = await documentsView(t, engineeringAdmin, '?scope=office')
  assert.deepEqual(filtersOf(typed.calls), ['{"scope":"municipal"}'], 'a typed scope never gives another office the Accounting list')
})

test('using the switch changes the list and trays, drops the open folder, tray and office filter, and keeps Overdue', async t => {
  const { view, calls } = await documentsView(t, acc, '?id=DOC-2026-000001&tray=forwarded&office_id=2&overdue=1')
  switchesIn(view.render())[0].props.onChange('office')
  let params = new URLSearchParams(view.currentQuery())
  assert.equal(params.get('scope'), 'office')
  assert.equal(params.get('overdue'), '1')
  for (const key of ['id', 'tray', 'office_id']) assert.equal(params.has(key), false, `${key} is cleared`)
  await view.effects(); view.render(); await view.effects()
  const officeTree = view.render()
  assert.equal(switchesIn(officeTree)[0].props.value, 'office')
  assert.ok(calls.some(call => JSON.stringify(call.filters) === '{"scope":"office"}'), 'the Accounting Office list was read')
  assert.match(text(officeTree), /Incoming/)
  assert.match(text(officeTree), /At your office/)

  view.query('?scope=office&id=DOC-2026-000001&tray=incoming&overdue=1')
  switchesIn(view.render())[0].props.onChange('all')
  params = new URLSearchParams(view.currentQuery())
  for (const key of ['scope', 'id', 'tray', 'office_id']) assert.equal(params.has(key), false, `${key} is cleared`)
  assert.equal(params.get('overdue'), '1')
  await view.effects(); view.render(); await view.effects()
  const allTree = view.render()
  assert.equal(switchesIn(allTree)[0].props.value, 'all')
  assert.ok(calls.some(call => JSON.stringify(call.filters) === '{"scope":"municipal"}'), 'the all-offices list was read')
  assert.doesNotMatch(text(allTree), /Incoming/, 'Incoming belongs only to the Accounting Office list')
  assert.match(text(allTree), /At offices/)
})

test('the shared Segmented switch names its group for screen readers and marks the chosen choice', async () => {
  const { Segmented } = await server.ssrLoadModule('/src/components/ui.jsx')
  const options = [{ value: 'all', label: 'All offices' }, { value: 'office', label: 'Accounting Office' }]
  const html = renderToStaticMarkup(React.createElement(Segmented, { label: 'Folders shown', value: 'office', onChange() {}, options }))
  assert.match(html, /role="tablist" aria-label="Folders shown"/)
  assert.match(html, /<button[^>]*role="tab"[^>]*aria-selected="false"[^>]*>All offices<\/button>/)
  assert.match(html, /<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Accounting Office<\/button>/)
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Segmented, { value: 'all', onChange() {}, options })), /aria-label/, 'a switch that passes no label keeps its old markup')
})

test('Accounting read-only lookup shows the loaded folder but no receive, forward or file controls', async t => {
  const writes = []
  const view = await page('ScanPage', { user: acc, smartflow: {
    offices: async () => ({ offices: [] }),
    documentShow: async () => ({ document: { id: 'DOC-2026-000001', title: 'Accounting sample', type: 'Others: sample', current_status: 'IN', current_office_id: 4, current_office_name: 'Accounting Office', can_file: true, last_movement_id: 10 } }),
    recordMovement: async () => writes.push('movement'), fileDocument: async () => writes.push('file'),
  } }, '?id=DOC-2026-000001', { accountingOffice: true })
  t.after(() => view.dispose())
  view.render(); await view.effects()
  const tree = view.render()
  assert.match(text(tree), /View only/)
  assert.match(text(tree), /Accounting sample/)
  assert.equal(nodes(tree, node => node.type === 'FolderHandoff').length, 0)
  assert.equal(nodes(tree, node => node.type === 'button' && /Receive|Forward|File folder/.test(text(node))).length, 0)
  assert.ok(nodes(tree, node => node.type === 'Link' && node.props.to === '/documents?scope=office&id=DOC-2026-000001').length)
  assert.deepEqual(writes, [])
})

test('the office queue shows the longest wait large, then one list with the state named once per row', () => {
  const queue = [
    { document_id: 'DOC-1', title: 'Slope works', status_label: 'overdue', last_status: 'IN', hours_pending: 660 },
    { document_id: 'DOC-2', title: 'Street lighting', status_label: 'in_office', last_status: 'OUT', meta: 'Not received yet', hours_pending: 680 },
    { document_id: 'DOC-3', title: 'Old paving', status_label: 'completed', last_status: 'IN', hours_pending: 5 },
  ]
  const html = markup(HeadDashboardContent, { accountingOffice: true, officeUser: acc, data: { stats: { in_office: 0, overdue: 1 }, queue }, error: '', loading: false, onRetry() {} })
  const lead = html.match(/aria-label="Waiting longest">(.*?)<\/section>/)?.[1] || ''
  assert.ok(lead.includes('28d 8h') && lead.includes('Street lighting') && lead.includes('Not received yet') && lead.includes('Open folder'), 'the longest wait is the large one')
  const list = html.match(/aria-label="Folders">(.*?)<\/ul>/)?.[1] || ''
  assert.ok(list.indexOf('Street lighting') < list.indexOf('Slope works'), 'longest wait first')
  assert.ok(list.includes('27d 12h') && list.includes('Overdue'), 'each row has its wait and its state')
  assert.ok(list.includes('Old paving') && list.indexOf('Old paving') > list.indexOf('Slope works'), 'finished folders come last in All')
  assert.ok(html.includes('Completed') && !html.includes('Show completed'), 'Completed is one of the chips')
  assert.doesNotMatch(html, /work-card|class="card sf-life__panel office-queue/, 'flat: no card inside a card')
})
