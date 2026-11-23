import { useLiveRefresh } from '../live-refresh.js'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { formatWhen } from '../tracking.js'
import { LifeEmpty, LifeSkeleton, Overview, Segmented, StatusPill } from '../components/ui.jsx'

function hoursLabel(alert) {
  const hours = Number(alert.hours_pending || 0)
  const days = Number(alert.days_pending || 0)
  const state = alert.last_status === 'OUT' || alert.kind === 'unconfirmed' ? 'since sent; receipt not recorded' : 'at this office'
  if (days > 0) return `${days} day${days === 1 ? '' : 's'} ${state}`
  if (hours > 0) return `${hours} hour${hours === 1 ? '' : 's'} ${state}`
  return 'Just recorded'
}

function alertDetail(alert) {
  if (alert.detail) return String(alert.detail)
    .replace(/Marked OUT/g, 'Sent')
    .replace(/no receive scan/g, 'receipt not recorded')
    .replace(/OUT from/g, 'Sent from')
    .replace(/IN at/g, 'Received at')
  return hoursLabel(alert)
}

// How late an overdue folder is, in plain words ("3 days late"); nothing when the server did not say.
export function lateLabel(alert) {
  const until = Number(alert?.hours_until_due)
  if (alert?.kind !== 'delayed' || alert?.hours_until_due == null || !Number.isFinite(until) || until >= 0) return ''
  const late = Math.ceil(-until)
  if (late >= 24) { const days = Math.floor(late / 24); return `${days} day${days === 1 ? '' : 's'} late` }
  return `${late} hour${late === 1 ? '' : 's'} late`
}

// Most urgent first inside a kind: the longest overdue, the soonest due, the longest waiting for a receipt.
function urgency(alert) {
  if (alert.kind === 'unconfirmed') return -Number(alert.hours_pending || 0)
  const until = Number(alert.hours_until_due)
  return Number.isFinite(until) ? until : 0
}

// In the table the Office and Due columns already say where and when, so the sentence keeps only what is wrong.
const tableDetail = (alert, office) => {
  const detail = alertDetail(alert)
  const trimmed = detail.replace(`At ${office} · `, '').replace(/^over the/, 'Over the')
  return alert.due_at ? trimmed.replace(/\s*\(due [^)]*\)\s*$/, '') : trimmed
}
const toneOf = (kind) => (kind === 'delayed' ? 'bad' : kind === 'due_soon' ? 'warn' : 'info')
const pillOf = (alert) => (alert.kind === 'unconfirmed' ? 'Receipt not recorded' : alert.kind === 'delayed' ? (lateLabel(alert) || 'Overdue') : 'Due soon')

export function AlertsContent({ alerts, reminders, notices, onOpenNotice, error, loading, filter, onFilter, onRetry, onOpen }) {
  const list = alerts || []
  const sentReminders = reminders || []
  const noticeList = notices || []
  const counts = {
    delayed: list.filter((a) => a.kind === 'delayed').length,
    due_soon: list.filter((a) => a.kind === 'due_soon').length,
    unconfirmed: list.filter((a) => a.kind === 'unconfirmed').length,
  }

  const rank = { delayed: 0, due_soon: 1, unconfirmed: 2 }
  const visible = list.filter((a) => filter === 'all' || a.kind === filter)
    .sort((a, b) => (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3) || urgency(a) - urgency(b))

  return (
    <div className="sf-life alerts-page">
      <Overview
        title="Alerts"
        actions={!error ? <button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>{loading && alerts ? 'Refreshing…' : 'Refresh alerts'}</button> : null}
      />
      {error ? <div className="error" role="alert"><strong>{alerts ? 'Refresh failed' : 'Alerts unavailable'}</strong><p>{error}</p>{alerts ? <p>Showing previously loaded alerts; they may be out of date.</p> : null}<button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>{loading ? 'Retrying…' : 'Retry alerts'}</button></div> : null}
      {alerts && noticeList.length > 0 ? <section className="card sf-life__panel alert-reminders alert-notices" aria-label="Notifications">
        <h3 className="section-title">Notifications</h3>
        <ul className="alert-reminders__list">{noticeList.map((item, index) => <li key={`${item.type}-${item.request_id ?? 'x'}-${index}`}>
          <button type="button" className="alert-reminders__open" onClick={() => onOpenNotice?.(item)}>
            <strong>{item.title}</strong>
            <span className="alert-reminders__message">{item.detail}</span>
            {item.at ? <span className="muted">{formatWhen(item.at)}</span> : null}
          </button>
        </li>)}</ul>
      </section> : null}
      {alerts && sentReminders.length > 0 ? <section className="card sf-life__panel alert-reminders" aria-label="Reminders">
        <h3 className="section-title">Reminders from other offices</h3>
        <ul className="alert-reminders__list">{sentReminders.map(item => <li key={item.id}>
          <button type="button" className="alert-reminders__open" aria-label={`Open ${item.document_id}: ${item.document_title || 'Folder'}`} onClick={() => onOpen(item.document_id)}>
            <strong>{item.document_id}</strong> · {item.document_title || 'Folder'}
            <span className="alert-reminders__message">{item.message || 'Please act on this folder.'}</span>
            <span className="muted">From {item.sent_by_name}{item.from_office_code ? ` (${item.from_office_code})` : ''} · {formatWhen(item.sent_at)}</span>
          </button>
        </li>)}</ul>
      </section> : null}
      {alerts ? <>
      <div className="toolbar">
        <Segmented
          value={filter}
          onChange={onFilter}
          options={[
            { value: 'all', label: 'All', badge: !error ? list.length : null },
            { value: 'delayed', label: 'Overdue', badge: !error ? counts.delayed : null },
            { value: 'due_soon', label: 'Due soon', badge: !error ? counts.due_soon : null },
            { value: 'unconfirmed', label: 'Receipt not recorded', badge: !error ? counts.unconfirmed : null },
          ]}
        />
      </div>
      <div className="card sf-life__panel">
        {list.length === 0 && error ? <p className="muted">Current alert status could not be verified.</p> : list.length === 0 ? (
          <LifeEmpty icon="alerts" tone="ok">No alerts right now.</LifeEmpty>
        ) : visible.length === 0 ? (
          <LifeEmpty
            icon="alerts"
            action={(
              <button type="button" className="btn-secondary" onClick={() => onFilter('all')}>
                Show all
              </button>
            )}
          >
            No alerts in this filter.
          </LifeEmpty>
        ) : (
          <>
            <div className="desktop-document-list table-wrap">
              <table className="data-table alert-table">
                <caption className="sr-only">Alerts, most urgent first. Select a tracking ID to open the folder.</caption>
                <thead><tr>{['Tracking ID', 'Folder', 'Office', 'Due', 'Status'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
                <tbody>{visible.map((a) => {
                  const id = a.document_id || '—'
                  const kind = String(a.kind || '')
                  const sent = a.last_status === 'OUT' || kind === 'unconfirmed'
                  const office = a.last_office_name || 'Unknown office'
                  return (
                    <tr key={`${id}-${kind}`} className="alert-table__row" onClick={() => onOpen(id)}>
                      <td><button type="button" className="alert-table__open" aria-label={`Open ${id}: ${a.document_title || a.title || 'Folder'}`} onClick={(event) => { event.stopPropagation(); onOpen(id) }}>{id}</button></td>
                      <td><strong>{a.document_title || a.title || 'Folder'}</strong><span className="alert-table__detail">{tableDetail(a, office)}</span></td>
                      <td>{sent ? 'Sent from ' : ''}{office}</td>
                      <td>{a.due_at ? formatWhen(a.due_at) : '—'}</td>
                      <td><StatusPill tone={toneOf(kind)}>{pillOf(a)}</StatusPill></td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
            <div className="mobile-document-list alert-log">
              {visible.map((a) => {
                const id = a.document_id || '—'
                const kind = String(a.kind || '')
                const office = a.last_office_name || 'Unknown office'
                const detail = alertDetail(a)
                return (
                  <button key={`${id}-${kind}`} type="button" className="alert-log__row" onClick={() => onOpen(id)}>
                    <div className="alert-log__main">
                      <strong>{id}</strong>
                      <span>{a.document_title || a.title || 'Folder'}</span>
                      {detail.includes(office) ? null : <span className="muted">{a.last_status === 'OUT' || kind === 'unconfirmed' ? 'Sent from' : 'Current office:'} {office}</span>}
                      <span className="alert-detail">{detail}</span>
                    </div>
                    <StatusPill tone={toneOf(kind)}>{pillOf(a)}</StatusPill>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
      </> : loading ? <div className="card sf-life__panel"><LifeSkeleton rows={3} label="Loading alerts" /></div> : null}
    </div>
  )
}

export default function AlertsPage() {
  const revision = useLiveRefresh()
  const { user, smartflow } = useAuth()
  const navigate = useNavigate()
  const [snapshot, setSnapshot] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [retry, setRetry] = useState(0)
  const scope = `${user.role}:${user.office_id}`
  const alerts = snapshot?.scope === scope ? snapshot.alerts : null
  const reminders = snapshot?.scope === scope ? snapshot.reminders : null
  const notices = snapshot?.scope === scope ? snapshot.notices : null
  const openNotice = (item) => {
    if (item.type === 'signup_pending') navigate('/admin/users')
    else if (item.type === 'request_update') navigate(`/requests?tab=outbox&id=${encodeURIComponent(item.request_id)}`)
    else navigate(`/requests?tab=inbox&id=${encodeURIComponent(item.request_id)}`)
  }

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Mark the current network refresh while retaining the last verified alert snapshot.
    setLoading(true)
    const request = user.role === 'admin' ? smartflow.accountantAlerts() : smartflow.alerts(user.office_id)
    request.then(data => {
      if (!cancelled) { setSnapshot({ scope, alerts: data.alerts || [], reminders: data.reminders || [], notices: data.notices || [] }); setError('') }
    }).catch(err => {
      if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load alerts')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [user.role, user.office_id, scope, revision, retry, smartflow])

  return <AlertsContent user={user} alerts={alerts} reminders={reminders} notices={notices} onOpenNotice={openNotice} error={error} loading={loading} filter={filter} onFilter={setFilter} onRetry={() => setRetry(value => value + 1)} onOpen={id => navigate(`/documents?id=${encodeURIComponent(id)}`)} />
}
