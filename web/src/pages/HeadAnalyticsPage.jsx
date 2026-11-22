import { useLiveRefresh } from '../live-refresh.js'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { LifeEmpty, LifeSkeleton, Overview } from '../components/ui.jsx'
import { beginScopedRead, failScopedRead, scopedReadView } from '../scoped-read.js'
import { reportPeriodBounds } from '../tracking.js'
import { officeWorkspaceDocumentsPath } from '../accounting-workspace.js'
import AccountingOfficeSwitch from '../components/AccountingOfficeSwitch.jsx'

export default function HeadAnalyticsPage({ accountingOffice = false } = {}) {
  const revision = useLiveRefresh()
  const { user, smartflow } = useAuth()
  const [month, setMonth] = useState(() => reportPeriodBounds().maxMonth)
  const [state, setState] = useState(null)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([user.id, user.office_id, month])
  const { data, error, loading } = scopedReadView(state, key)

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Retain only the same office/month snapshot while the current read is verified.
    setState(previous => beginScopedRead(previous, key))
    smartflow.headAnalytics(user.office_id, month)
      .then((data) => { if (!cancelled) setState({ key, data, error: '', loading: false, updated: new Date() }) })
      .catch((e) => {
        if (!cancelled) setState(previous => failScopedRead(previous, key, e instanceof ApiError ? e.message : 'Could not load analytics'))
      })
    return () => { cancelled = true }
  }, [user.office_id, month, revision, key, retry, smartflow])

  return <HeadAnalyticsContent user={user} month={month} onMonth={setMonth} data={data} error={error} loading={loading} accountingOffice={accountingOffice} onRetry={() => setRetry(value => value + 1)} />
}

function shiftMonth(month, delta) {
  const m = /^([0-9]{4})-([0-9]{2})$/.exec(String(month || ''))
  if (!m) return month
  const date = new Date(Number(m[1]), Number(m[2]) - 1 + delta, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function HeadAnalyticsContent({ user, month, onMonth, data, error, loading, onRetry, accountingOffice = false }) {
  const stats = data?.stats || {}
  const slow = data?.slow_documents || []
  const onTime = stats.on_time_percent ?? 0
  const unforwarded = stats.unforwarded_percent ?? 0
  const delayed = stats.delayed_percent ?? 0

  return (
    <div className="sf-life analytics-page">
      <Overview
        title={accountingOffice ? 'Office analytics' : 'Analytics'}
        actions={!error ? <button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>Refresh analytics</button> : null}
      />
      {accountingOffice ? <AccountingOfficeSwitch view="analytics" /> : null}
      <div className="analytics-month-nav" role="group" aria-label="Month">
        <button type="button" className="btn-secondary" aria-label="Previous month" disabled={loading} onClick={() => onMonth(shiftMonth(month, -1))}>‹</button>
        <label className="field analytics-month">
          <span className="sr-only">Month</span>
          <input type="month" value={month} onChange={(e) => onMonth(e.target.value)} />
        </label>
        <button type="button" className="btn-secondary" aria-label="Next month" disabled={loading || month >= reportPeriodBounds().maxMonth} onClick={() => onMonth(shiftMonth(month, 1))}>›</button>
      </div>
      {error ? <div className="error" role="alert"><strong>{data ? 'Analytics refresh failed' : 'Analytics unavailable'}</strong><p>{error}</p>{data ? <p>Showing previously loaded analytics for {data.month || month}; it may be out of date.</p> : null}<button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>Retry analytics</button></div> : null}
      {loading && !data ? <LifeSkeleton rows={3} label="Loading analytics" /> : null}
      {data ? (
        <>
          <p className="analytics-summary"><strong>{user.office_name} ({user.office_code}) · {data.month || month}</strong><span className="muted">{stats.processed ?? 0} documents touched · {stats.late_count ?? 0} exceeded the desk limit</span></p>
          <section className="analytics-hero" aria-label="Handled on time">
            <p className="analytics-hero__caption">Handled on time</p>
            <p className="analytics-hero__big">{onTime}%</p>
            <div className="analytics-split" aria-hidden="true">
              <span className="analytics-split__ok" style={{ width: `${Math.min(100, Number(onTime) || 0)}%` }} />
              <span className="analytics-split__warn" style={{ width: `${Math.min(100, Number(unforwarded) || 0)}%` }} />
              <span className="analytics-split__bad" style={{ width: `${Math.min(100, Number(delayed) || 0)}%` }} />
            </div>
            <ul className="analytics-legend">
              <li><span className="analytics-legend__dot is-ok" aria-hidden="true" />On time <b>{onTime}%</b></li>
              <li><span className="analytics-legend__dot is-warn" aria-hidden="true" />Awaiting receipt <b>{unforwarded}%</b></li>
              <li><span className="analytics-legend__dot is-bad" aria-hidden="true" />Delayed <b>{delayed}%</b></li>
            </ul>
          </section>
          <div className="card sf-life__panel">
            <h3 className="section-title">Slow documents <span className="muted">(open a folder to review it)</span></h3>
            {slow.length === 0 && (error || loading) ? <p className="muted">Slow-folder status is not currently verified.</p> : slow.length === 0 ? (
              <LifeEmpty icon="alerts" tone="ok">No slow documents. Processed folders met the desk limit this month.</LifeEmpty>
            ) : (
              <div className="alert-log">
                {slow.slice(0, 5).map((d) => (
                  <Link
                    key={d.document_id}
                    className="alert-log__row"
                    to={officeWorkspaceDocumentsPath(accountingOffice ? user : null, { id: d.document_id || '' })}
                  >
                    <div className="alert-log__main">
                      <strong>{d.document_id}</strong>
                    </div>
                    <span className="analytics-slow__hours">{d.hours ?? 0} hours at this desk</span>
                    <span className="analytics-slow__chevron" aria-hidden="true">›</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  )
}
