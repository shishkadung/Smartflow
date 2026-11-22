import { useAuth } from '../auth.jsx'
import { Link } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { ApiError } from '../api.js'
import { LifeEmpty, Overview } from '../components/ui.jsx'

export default function AdminOfficesPage() {
  const { smartflow } = useAuth()
  const [offices, setOffices] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [updated, setUpdated] = useState(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Keep the last office rules visible while verifying this read.
    setLoading(true)
    smartflow.adminOffices()
      .then((d) => {
        if (!cancelled) { setOffices(d.offices || []); setError(''); setUpdated(new Date()) }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : 'Could not load offices')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [smartflow, retry])

  return (
    <div className="sf-life offices-page">
      <Overview
        title="Offices"
        actions={<div className="row-btns"><button type="button" className="btn-secondary" disabled={loading} onClick={() => setRetry(value => value + 1)}>{loading ? 'Refreshing…' : 'Refresh offices'}</button><Link className="btn-secondary" to="/admin/thresholds">Manage thresholds</Link></div>}
      />
      {error ? <div className="error" role="alert"><strong>{updated ? 'Office refresh failed' : 'Offices unavailable'}</strong><p>{error}</p>{updated ? <p>Previously loaded office rules may be out of date.</p> : null}<button type="button" className="btn-secondary" disabled={loading} onClick={() => setRetry(value => value + 1)}>{loading ? 'Retrying…' : 'Retry offices'}</button></div> : null}
      {loading ? <p className="muted" role="status">{updated ? 'Refreshing offices. Previously loaded rules may be out of date.' : 'Loading offices…'}</p> : null}
      {updated ? <p className="muted">{loading || error ? 'Last successful update' : 'Updated'} {updated.toLocaleTimeString()}</p> : null}
      {!loading && !error && offices.length === 0 ? (
        <LifeEmpty icon="offices">No offices configured.</LifeEmpty>
      ) : null}
      {offices.length ? (
        <ul className="office-cards" aria-label="Office alert limits">
          {offices.map((o) => {
            const code = String(o.office_code || '').toUpperCase()
            const thresholds = o.thresholds || []
            return (
              <li key={o.office_id || code} className="office-card">
                <div className="office-card__head">
                  <span><strong className="office-card__name">{o.office_name || code}</strong> <span className="office-card__code">{code || '?'}</span></span>
                  <Link to={`/admin/thresholds?office=${encodeURIComponent(o.office_id)}`} aria-label={`${thresholds.length ? 'Edit' : 'Add'} limits for ${o.office_name || code}`}>{thresholds.length ? 'Edit limits' : 'Add limits'} ›</Link>
                </div>
                {thresholds.length ? <ul className="office-card__rules">
                  {thresholds.map((rule) => <li key={rule.document_type}>
                    <span className="office-card__type">{rule.document_type}</span>
                    <span className="office-card__hours">Processing <strong>{rule.max_hours} hours</strong> · Record receipt <strong>{rule.out_unconfirmed_hours ?? 24} hours</strong></span>
                  </li>)}
                </ul> : <p className="muted office-card__none">No custom alert rules configured.</p>}
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
