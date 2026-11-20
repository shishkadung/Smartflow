import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
after(() => server.close())
const { WorkflowMonitoringContent } = await server.ssrLoadModule('/src/components/WorkflowMonitoring.jsx')
const render = (props) => renderToStaticMarkup(React.createElement(WorkflowMonitoringContent, { month: '2026-11', maxMonth: '2026-11', onMonth() {}, onRetry() {}, loading: false, error: '', ...props }))

const data = {
  success: true,
  month: '2026-11',
  rejection: {
    scans: { total: 40, rejected: 6, rejection_percent: 15, top_reasons: [{ reason: 'The document moved since you opened it. Refresh and review its current location.', count: 4 }, { reason: 'Only the selected receiving office can confirm receipt.', count: 2 }] },
    requests: { decided: 8, rejected: 2, rejection_percent: 25 },
  },
  workload: [
    { office_id: 1, office_code: 'ENG', office_name: 'Engineering Office', on_desk: 3, incoming: 0, pending_requests: 1 },
    { office_id: 2, office_code: 'BUD', office_name: 'Budget Office', on_desk: 5, incoming: 2, pending_requests: 4 },
  ],
  aging: {
    basis: 'Hours since the folder was sent (not yet received) or the request was made (not yet answered), measured now.',
    folders_on_the_way: { under_24h: 1, one_to_three_days: 1, over_three_days: 2, oldest_hours: 100 },
    requests_pending: { under_24h: 2, one_to_three_days: 0, over_three_days: 1 },
  },
  delay_reasons: [{ reason_code: 'incomplete_documents', reason: 'Supporting papers incomplete or missing', count: 4, folders: 3 }],
  delayed_types: [{ type: 'Disbursement Voucher', visits: 12, late: 5, late_percent: 41.7, avg_hours: 30 }],
  basis: 'Custody-monitoring figures only. They do not show that work was completed, payment made or financial rules met.',
}

test('shows rejection rate, workload, aging and delayed types with their counts', () => {
  const html = render({ data })
  assert.match(html, /Rejection rate/)
  assert.match(html, /15%/)
  assert.match(html, /6 of 40 scans/)
  assert.match(html, /25%/)
  assert.match(html, /2 of 8 decisions/)
  assert.match(html, /The document moved since you opened it/)
  assert.match(html, /Budget Office \(BUD\)/)
  assert.match(html, /Folders on the way to it/)
  assert.match(html, /Over 3 days/)
  assert.match(html, /Disbursement Voucher/)
  assert.match(html, /5 late of 12 visits/)
  assert.match(html, /do not show that work was completed/)
  assert.match(html, /Reasons staff gave for delays/)
  assert.match(html, /Supporting papers incomplete or missing/)
  assert.match(html, /3 folders/)
})

test('an empty month says so instead of inventing figures', () => {
  const html = render({ data: { ...data,
    rejection: { scans: { total: 0, rejected: 0, rejection_percent: null, top_reasons: [] }, requests: { decided: 0, rejected: 0, rejection_percent: null } },
    aging: { ...data.aging, folders_on_the_way: { under_24h: 0, one_to_three_days: 0, over_three_days: 0, oldest_hours: null } },
    delayed_types: [], delay_reasons: [] } })
  assert.match(html, /No delay reason was recorded this month/)
  assert.match(html, /No scan was refused this month/)
  assert.match(html, /No folder is waiting to be received/)
  assert.match(html, /No office visit ran past its desk limit this month/)
  assert.doesNotMatch(html, /NaN|undefined|null/)
  assert.match(html, />—</, 'an unmeasurable rate shows a dash, not 0%')
})

test('a failed first read is unavailable with Retry, never zeros', () => {
  const html = render({ data: null, error: 'Server error' })
  assert.match(html, /Workflow monitoring unavailable/)
  assert.match(html, /could not be verified/)
  assert.match(html, /Retry workflow monitoring/)
  assert.doesNotMatch(html, /Folders on its desk/)
})

test('a failed refresh keeps the old figures and labels them possibly out of date', () => {
  const html = render({ data, error: 'Timeout' })
  assert.match(html, /Workflow monitoring refresh failed/)
  assert.match(html, /may be out of date/)
  assert.match(html, /Budget Office/)
})
