import { useEffect, useState } from 'react'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { LifeEmpty, LifeSkeleton } from './ui.jsx'
import { formatHours, monthLabel } from '../report-metrics.js'
import { beginScopedRead, failScopedRead, scopedReadView } from '../scoped-read.js'
import './department-performance.css'

const percent = (value) => (value == null ? '—' : `${value}%`)

/** Workflow monitoring for the administrator: what is refused, who is busy, what has been waiting, what runs late. */
export default function WorkflowMonitoring() {
  const { user, smartflow } = useAuth()
  const thisMonth = new Date().toISOString().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [state, setState] = useState(null)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([user.id, month])
  const { data, error, loading } = scopedReadView(state, key)

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Retain only the same account/month snapshot while the current read is verified.
    setState(previous => beginScopedRead(previous, key))
    smartflow.workflowAnalytics(month)
      .then(result => { if (!cancelled) setState({ key, data: result, error: '', loading: false, updated: new Date() }) })
      .catch(e => { if (!cancelled) setState(previous => failScopedRead(previous, key, e instanceof ApiError ? e.message : 'Could not load workflow monitoring')) })
    return () => { cancelled = true }
  }, [user.id, month, key, retry, smartflow])

  return <WorkflowMonitoringContent data={data} error={error} loading={loading} month={month} maxMonth={thisMonth} onMonth={setMonth} onRetry={() => setRetry(value => value + 1)} />
}

export function WorkflowMonitoringContent({ data, error, loading, month, maxMonth, onMonth, onRetry }) {
  const { rejection, workload, aging, delayed_types: delayed, delay_reasons: reasons = [] } = data || {}
  return <div className="card sf-life__panel workflow-monitoring">
    <div className="department-performance__head">
      <h3 className="section-title">Workflow monitoring</h3>
      <label className="field workflow-monitoring__month">Month
        <input type="month" value={month} max={maxMonth} onChange={event => event.target.value && onMonth(event.target.value)} />
      </label>
    </div>
    {error ? <div className="error" role="alert"><strong>{data ? 'Workflow monitoring refresh failed' : 'Workflow monitoring unavailable'}</strong><p>{error}</p>{data ? <p>Showing the previously loaded figures; they may be out of date.</p> : <p>Rejection, workload and waiting figures could not be verified.</p>}<button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>Retry workflow monitoring</button></div> : null}
    {loading && !data ? <LifeSkeleton rows={3} label="Loading workflow monitoring" /> : null}
    {data ? <>
      <section aria-label="Rejection rate">
        <h4>Rejection rate · {monthLabel(data.month)}</h4>
        <div className="workflow-monitoring__pair">
          <div className="workflow-monitoring__stat">
            <strong>{percent(rejection.scans.rejection_percent)}</strong>
            <span>of scans refused</span>
            <span className="muted">{rejection.scans.rejected} of {rejection.scans.total} scans</span>
          </div>
          <div className="workflow-monitoring__stat">
            <strong>{percent(rejection.requests.rejection_percent)}</strong>
            <span>of request decisions were declines</span>
            <span className="muted">{rejection.requests.rejected} of {rejection.requests.decided} decisions</span>
          </div>
        </div>
        {rejection.scans.top_reasons.length ? <>
          <p className="muted">Most common reasons a scan was refused:</p>
          <ol className="workflow-monitoring__reasons">{rejection.scans.top_reasons.map(item => <li key={item.reason}><span>{item.reason}</span><strong>{item.count}</strong></li>)}</ol>
        </> : <p className="muted">No scan was refused this month.</p>}
      </section>

      <section aria-label="Department workload">
        <h4>Department workload · right now</h4>
        <div className="department-performance__scroll"><table>
          <caption className="visually-hidden">Folders and requests held by each office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Folders on its desk</th><th scope="col">Folders on the way to it</th><th scope="col">Requests waiting</th></tr></thead>
          <tbody>{workload.map(row => <tr key={row.office_id}><th scope="row">{row.office_name} ({row.office_code})</th><td>{row.on_desk}</td><td>{row.incoming}</td><td>{row.pending_requests}</td></tr>)}</tbody>
        </table></div>
      </section>

      <section aria-label="Pending aging">
        <h4>How long things have been waiting</h4>
        <div className="department-performance__scroll"><table>
          <caption className="visually-hidden">Waiting time groups for unreceived folders and unanswered requests</caption>
          <thead><tr><th scope="col"><span className="visually-hidden">What is waiting</span></th><th scope="col">Under 24 hours</th><th scope="col">1 to 3 days</th><th scope="col">Over 3 days</th></tr></thead>
          <tbody>
            <tr><th scope="row">Folders sent, not yet received</th><td>{aging.folders_on_the_way.under_24h}</td><td>{aging.folders_on_the_way.one_to_three_days}</td><td>{aging.folders_on_the_way.over_three_days}</td></tr>
            <tr><th scope="row">Requests not yet answered</th><td>{aging.requests_pending.under_24h}</td><td>{aging.requests_pending.one_to_three_days}</td><td>{aging.requests_pending.over_three_days}</td></tr>
          </tbody>
        </table></div>
        <p className="muted">{aging.folders_on_the_way.oldest_hours == null ? 'No folder is waiting to be received.' : `The longest-waiting folder was sent ${formatHours(aging.folders_on_the_way.oldest_hours)} ago.`} {aging.basis}</p>
      </section>

      <section aria-label="Most delayed document types">
        <h4>Most delayed document types · {monthLabel(data.month)}</h4>
        {delayed.length ? <ol className="workflow-monitoring__reasons">{delayed.map(item => <li key={item.type}><span>{item.type} <span className="muted">({item.late} late of {item.visits} visits)</span></span><strong>{percent(item.late_percent)}</strong></li>)}</ol>
          : <LifeEmpty icon="coa">No office visit ran past its desk limit this month.</LifeEmpty>}
      </section>
      <section aria-label="Delay reasons">
        <h4>Reasons staff gave for delays · {monthLabel(data.month)}</h4>
        {reasons.length ? <ol className="workflow-monitoring__reasons">{reasons.map(item => <li key={item.reason_code}><span>{item.reason} <span className="muted">({item.folders} {item.folders === 1 ? 'folder' : 'folders'})</span></span><strong>{item.count}</strong></li>)}</ol>
          : <p className="muted">No delay reason was recorded this month.</p>}
      </section>
      <details className="report-basis"><summary>How these are counted</summary><p>{data.basis}</p></details>
    </> : null}
  </div>
}
