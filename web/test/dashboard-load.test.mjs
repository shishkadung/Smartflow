import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { HeadDashboardContent } = await server.ssrLoadModule('/src/pages/HeadHomePage.jsx')
const { AdminDashboardContent } = await server.ssrLoadModule('/src/pages/AdminHomePage.jsx')
const render = (Component, props) => renderToStaticMarkup(React.createElement(MemoryRouter, null,
  React.createElement(Component, { onRetry() {}, ...props })))

test('head queue labels completed and elsewhere-held folders with the server status, not "In office"', () => {
  const data = {
    stats: { in_office: 1, overdue: 0, avg_hours: 1 },
    queue: [
      { document_id: 'DOC-1', title: 'Filed folder', status_label: 'completed', status_pill: 'Completed', last_status: 'IN', meta: 'Trail complete', hours_pending: 5 },
      { document_id: 'DOC-2', title: 'Desk folder', status_label: 'in_office', status_pill: 'In office', last_status: 'IN', meta: '2h at ACC', hours_pending: 2 },
      { document_id: 'DOC-3', title: 'Elsewhere folder', status_label: 'on_time', status_pill: 'On time', last_status: 'IN', meta: 'At Budget Office', hours_pending: 3 },
    ],
  }
  const html = render(HeadDashboardContent, { error: '', loading: false, data })
  const pills = [...html.matchAll(/class="status-pill[^"]*">([^<]+)</g)].map((m) => m[1])
  // The default view hides finished folders and lists what is in the office before folders held elsewhere.
  assert.deepEqual(pills, ['In office', 'On time'])
  assert.doesNotMatch(html, /DOC-1|Filed folder/)
})

for (const [role, Component] of [['head', HeadDashboardContent], ['admin', AdminDashboardContent]]) {
  test(`${role} failed dashboard exposes retry without fabricated counts or all-clear`, () => {
    const html = render(Component, { error: 'Cannot reach portal', loading: false, data: null })
    assert.match(html, /Dashboard unavailable/)
    assert.match(html, /Cannot reach portal/)
    assert.match(html, /Try again/)
    assert.doesNotMatch(html, /workspace-metrics|No documents in the office queue|Counts appear after folders are received or sent|On track/)
  })

  test(`${role} keeps last successful metrics but labels a failed refresh as stale`, () => {
    const data = { stats: { in_office: 4, overdue: 2, avg_hours: 3, active_documents: 4, pending_signups: 1 }, queue: [], office_totals: [] }
    const html = render(Component, { error: 'Connection lost', loading: false, data })
    assert.match(html, /Refresh failed/)
    assert.match(html, /Showing previously loaded data; counts may be out of date/)
    assert.match(html, /workspace-metrics/)
    assert.doesNotMatch(html, /No documents in the office queue|Counts appear after folders are received or sent/)
    const recovered = render(Component, { error: '', loading: false, data })
    assert.doesNotMatch(recovered, /Refresh failed|Dashboard unavailable/)
    assert.match(recovered, role === 'head' ? /No documents in the office queue/ : /Counts appear after folders are received or sent/)
  })
}

const adminData = {
  stats: { active_documents: 6, overdue: 1, pending_signups: 2, pilot_offices: 3 },
  month: '2026-10',
  office_totals: [
    { office_id: 1, office_name: 'Engineering Office', office_code: 'ENG', in_office: 3, overdue: 1, docs_processed: 12 },
    { office_id: 2, office_name: 'Budget Office', office_code: 'BUD', in_office: 3, overdue: 0, docs_processed: 9 },
    { office_id: 5, office_name: 'Mayor’s Office', office_code: 'MAY', in_office: 0, overdue: 0, docs_processed: 0 },
  ],
}
const officeCards = (html) => [...html.matchAll(/<a ([^>]*class="office-card office-card--(\w+)"[^>]*)>(.*?)<\/a>/gs)].map((match) => ({
  tone: match[2],
  href: /href="([^"]+)"/.exec(match[1])[1].replaceAll('&amp;', '&'),
  text: match[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
}))

test('admin dashboard shows one card per office with desk, overdue and handled counts', () => {
  const html = render(AdminDashboardContent, { error: '', loading: false, data: adminData })
  assert.match(html, /October 2026/)
  const cards = officeCards(html)
  assert.equal(cards.length, 3)
  assert.deepEqual(cards.map((card) => card.tone), ['warn', 'ok', 'neutral'])
  assert.deepEqual(cards.map((card) => card.href), [
    '/documents?office_id=1&overdue=1',
    '/documents?office_id=2&tray=in_office',
    '/documents?office_id=5&tray=in_office',
  ])
  assert.equal(cards[0].text, 'Engineering Office ENG Follow up On desk 3 Overdue 1 Handled this month 12')
  assert.equal(cards[1].text, 'Budget Office BUD On track On desk 3 Overdue 0 Handled this month 9')
  assert.equal(cards[2].text, 'Mayor’s Office MAY No activity On desk 0 Overdue 0 Handled this month 0')
  // A late count is the only red figure; zeros are quiet.
  assert.match(html, /class="is-overdue"><dt>Overdue<\/dt><dd>1<\/dd>/)
  assert.match(html, /class="is-zero"><dt>Overdue<\/dt><dd>0<\/dd>/)
})

test('admin dashboard has nothing to press in the hero and no sign-up or Requests rows; Requests status is one line', () => {
  const html = render(AdminDashboardContent, { error: '', loading: false, data: adminData })
  assert.doesNotMatch(html, /Sign-up requests|waiting for your review|navigation-row/)
  assert.match(html, /<div class="admin-hero__main">/)
  assert.ok(html.includes('Checking requests…'), 'the Requests status sits in the hero line')
})

test('the administrator and head dashboards both lead with one big overdue figure and nothing to press in it', () => {
  const admin = render(AdminDashboardContent, { error: '', loading: false, data: adminData })
  assert.match(admin, /class="admin-hero workspace-metrics workspace-metrics--hero"/)
  assert.ok(admin.includes('Overdue across offices') && admin.includes('6 active folders'))
  assert.doesNotMatch(admin, /Most overdue/, 'no single-office tile in the hero')
  const head = render(HeadDashboardContent, { error: '', loading: false, data: { stats: { in_office: 1, overdue: 3, avg_hours: 2 }, queue: [] } })
  assert.match(head, /class="admin-hero workspace-metrics workspace-metrics--hero"/)
  assert.ok(head.includes('Overdue at your office') && head.includes('<span class="admin-hero__big is-overdue">3</span>'))
  assert.ok(head.includes('1 in office · Average 2 hours'))
  assert.doesNotMatch(head, /navigation-row|<a [^>]*>[^<]*Overdue at your office/)
})
