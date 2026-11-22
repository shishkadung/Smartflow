import { useAuth } from '../auth.jsx'
import { useLiveRefresh } from '../live-refresh.js'
import { Link, useOutletContext } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { ApiError } from '../api.js'
import { LifeEmpty, LifeSkeleton, Overview, StatusPill } from '../components/ui.jsx'

export default function AdminHomePage() {
  const { smartflow } = useAuth()
  const revision = useLiveRefresh()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Track refreshes while keeping the last successful dashboard visible.
    setLoading(true)
    smartflow.accountantDashboard()
      .then((dash) => {
        if (!cancelled) { setData(dash); setError('') }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : 'Could not load municipal dashboard')
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [revision, retry, smartflow])

  return <AdminDashboardContent data={data} error={error} loading={loading} onRetry={() => setRetry((value) => value + 1)} />
}

export function AdminDashboardContent({ data, error, loading, onRetry }) {
  const stats = data?.stats || {}
  const { pendingRequests, overdueRequests = 0, requestError = false } = useOutletContext() || {}
  const requestStatus = requestError ? 'Requests unavailable' : pendingRequests == null ? 'Checking requests…' : `Requests ${pendingRequests} pending · ${overdueRequests} overdue`
  const offices = data?.office_totals || []
  const month = data?.month
  const [monthYear, monthNumber] = String(month || '').split('-').map(Number)
  const monthLabel = monthYear && monthNumber
    ? new Date(monthYear, monthNumber - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' })
    : month

  return (
    <div className="sf-life home-dashboard">
      <Overview
        title="Dashboard"
      />
      {error ? <div className="error" role="alert">
        <strong>{data ? 'Refresh failed' : 'Dashboard unavailable'}</strong>
        <p>{error}</p>
        {data ? <p>Showing previously loaded data; counts may be out of date.</p> : <p>Municipal counts and office activity could not be checked.</p>}
        <button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>{loading ? 'Retrying…' : 'Try again'}</button>
      </div> : null}

      {data ? <section className="admin-hero workspace-metrics workspace-metrics--hero" aria-label="Overview">
        <div className="admin-hero__main">
          <span className="admin-hero__cap">Overdue across offices</span>
          <span className={`admin-hero__big${Number(stats.overdue) > 0 ? ' is-overdue' : ''}`}>{stats.overdue ?? '—'}</span>
          <span className="admin-hero__sub">{stats.active_documents ?? '—'} active folders · {requestStatus}</span>
        </div>
      </section> : null}

      {loading && !data ? <LifeSkeleton rows={3} label="Loading municipal dashboard" /> : null}
      {data ?
      <section className="admin-offices" aria-labelledby="admin-offices-title">
        <div className="admin-home__section-head">
          <div className="admin-home__section-title">
            <h3 className="section-title" id="admin-offices-title">By office</h3>
            {monthLabel ? <span className="muted">{monthLabel}</span> : null}
          </div>
          <Link className="linkish" to="/admin/offices">All offices</Link>
        </div>
        {offices.length === 0 && !error ? (
          <LifeEmpty icon="users" tone="ok">Counts appear after folders are received or sent.</LifeEmpty>
        ) : (
          <div className="admin-office-cards">
            {offices.map((o) => {
              const overdue = Number(o.overdue || 0)
              const onDesk = Number(o.in_office || 0)
              const handled = Number(o.docs_processed || 0)
              const quiet = overdue === 0 && onDesk === 0 && handled === 0
              const code = String(o.office_code || '').toUpperCase()
              const tone = overdue > 0 ? 'warn' : quiet ? 'neutral' : 'ok'
              const label = overdue > 0 ? 'Follow up' : quiet ? 'No activity' : 'On track'
              return (
                <Link
                  key={o.office_id || code}
                  to={`/documents?office_id=${o.office_id}&${overdue > 0 ? 'overdue=1' : 'tray=in_office'}`}
                  className={`office-card office-card--${tone}`}
                >
                  <div className="office-card__head">
                    <strong className="office-card__title">{o.office_name || code}</strong>
                    <span className="office-card__code">{code}</span>
                    <StatusPill tone={tone}>{label}</StatusPill>
                  </div>
                  <dl className="office-card__figures">
                    <div className={onDesk === 0 ? 'is-zero' : undefined}><dt>On desk</dt><dd>{onDesk}</dd></div>
                    <div className={overdue > 0 ? 'is-overdue' : 'is-zero'}><dt>Overdue</dt><dd>{overdue}</dd></div>
                    <div className={handled === 0 ? 'is-zero' : undefined}><dt>Handled this month</dt><dd>{handled}</dd></div>
                  </dl>
                </Link>
              )
            })}
          </div>
        )}
      </section>
      : null}
    </div>
  )
}
