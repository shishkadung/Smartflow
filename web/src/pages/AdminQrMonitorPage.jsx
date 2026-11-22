import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth.jsx'
import { beginScopedRead, failScopedRead, scopedReadView } from '../scoped-read.js'
import { ApiError } from '../api.js'
import { formatWhen } from '../tracking.js'
import FolderPeek from '../components/FolderPeek.jsx'
import { DocTable, EXCEPTION_KINDS, statTone, LifeEmpty, LifeSkeleton, Modal, Overview, Segmented, StatusPill } from '../components/ui.jsx'

const ACTIVITY_LABELS = {
  'signup.approve': 'Sign-up approved',
  'signup.reject': 'Sign-up rejected',
  'user.deactivate': 'User deactivated',
  'user.reactivate': 'User reactivated',
  'user.profile_update': 'Profile updated',
  'user.email_update': 'Reset email changed by administrator',
  'user.password_change': 'Password changed',
  'user.password_reset': 'Password reset',
  'threshold.update': 'Threshold changed',
  'request.approve': 'Request accepted',
  'request.reject': 'Request declined',
  'request.fulfill': 'Request fulfilled',
  'request.cancel': 'Request cancelled',
}

/** The time windows offered, as on the phone: 24 hours, 48 hours, 7 days. */
const SCAN_WINDOWS = [
  { value: 24, label: '24h' },
  { value: 48, label: '48h' },
  { value: 168, label: '7 days' },
]

/** "2026-10-12" -> "Oct 12, 2026" (the raw value when it is not a plain date). */
function formatDay(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || ''))
  if (!m) return raw || '—'
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

const scanWindowLabel = hours => (hours === 168 ? '7 days' : `${hours} hours`)

const OUTCOMES = {
  success: { label: 'Accepted', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'bad' },
  failed: { label: 'Failed', tone: 'warn' },
}

function who(r) {
  return [r.username, r.office_code].filter(Boolean).join(' · ') || '—'
}

function labelsLine(labels) {
  const expired = Number(labels.expired) || 0
  const soon = Number(labels.expiring_30d) || 0
  const active = Number(labels.active_folders) || 0
  const a = expired === 0 ? 'none expired' : `${expired} expired, reprint`
  const b = soon === 0 ? 'none expiring within 30 days' : `${soon} expiring within 30 days`
  return `${a}, ${b} · ${active} ${active === 1 ? 'folder' : 'folders'} still moving`
}

const kindOf = type => EXCEPTION_KINDS[type] || { label: type || 'Exception', tone: 'neutral' }

/** Folders that need a look: filter chips with counts, then one table. A row opens the folder history. */
function ExceptionTable({ exceptions }) {
  const [kind, setKind] = useState('all')
  const [picked, setPicked] = useState(null)
  const counts = useMemo(() => {
    const map = new Map()
    for (const ex of exceptions) map.set(ex.exception_type, (map.get(ex.exception_type) || 0) + 1)
    return [...map.entries()]
  }, [exceptions])
  const active = kind === 'all' || counts.some(([type]) => type === kind) ? kind : 'all'
  const shown = active === 'all' ? exceptions : exceptions.filter(ex => ex.exception_type === active)
  return (
    <>
      <div className="qr-chips" role="group" aria-label="Show folders by what is wrong">
        <button type="button" className={active === 'all' ? 'is-active' : undefined} aria-pressed={active === 'all'} onClick={() => setKind('all')}>All {exceptions.length}</button>
        {counts.map(([type, count]) => <button key={type} type="button" className={active === type ? 'is-active' : undefined} aria-pressed={active === type} onClick={() => setKind(type)}>{kindOf(type).label} {count}</button>)}
      </div>
      <div className="table-wrap">
        <table className="data-table qr-exceptions">
          <caption className="sr-only">Folders that need a look</caption>
          <thead><tr>{['Tracking ID', 'What is wrong', 'Detail', 'Since', ''].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{shown.map((ex, i) => {
            const k = kindOf(ex.exception_type)
            return <tr key={`${ex.document_id}-${ex.exception_type}-${i}`}>
              <td data-label="Tracking ID"><strong className="nowrap">{ex.document_id}</strong></td>
              <td data-label="What is wrong"><StatusPill tone={k.tone}>{k.label}</StatusPill></td>
              <td data-label="Detail">{ex.detail || '—'}</td>
              <td data-label="Since">{ex.last_scanned_at ? formatWhen(ex.last_scanned_at) : '—'}</td>
              <td data-label=""><button type="button" className="btn-secondary qr-exceptions__details" aria-label={`Show details of ${ex.document_id}`} onClick={() => setPicked(ex)}>Details</button></td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <Modal open={Boolean(picked)} title={picked ? picked.document_id : 'Folder that needs a look'} onClose={() => setPicked(null)} footer={picked ? <>
        <button type="button" className="btn-secondary" onClick={() => setPicked(null)}>Close</button>
        <Link className="btn" to={`/history?id=${encodeURIComponent(picked.document_id)}`}>Open folder history</Link>
      </> : null}>
        {picked ? <>
          <p className="qr-peek-why"><StatusPill tone={kindOf(picked.exception_type).tone}>{kindOf(picked.exception_type).label}</StatusPill> {picked.detail || ''}</p>
          <FolderPeek key={picked.document_id} documentId={picked.document_id} />
        </> : null}
      </Modal>
    </>
  )
}

export default function AdminQrMonitorPage() {
  const navigate = useNavigate()
  const { user, smartflow, apiText } = useAuth()
  const [state, setState] = useState(null)
  const [retry, setRetry] = useState(0)
  const [outcome, setOutcome] = useState('all')
  const [hours, setHours] = useState(48)
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const key = JSON.stringify([user.id, outcome, hours])
  const canReadExceptions = String(user.office_code || '').toUpperCase() === 'ACC'
  const { data, error, loading } = scopedReadView(state, key)

  async function downloadCsv() {
    if (exporting || loading || !data || error) return
    setExporting(true)
    setExportError('')
    try {
      const csv = await apiText('audit-scans.php', { hours, outcome, format:'csv', limit:500 })
      const url = URL.createObjectURL(new Blob([csv.startsWith('\uFEFF') ? csv : `\uFEFF${csv}`], {type:'text/csv;charset=utf-8'}))
      const link = document.createElement('a')
      link.href = url; link.download = `SmartFlow-scan-audit-${new Date().toISOString().slice(0,10)}.csv`
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (e) { setExportError(e.message) }
    finally { setExporting(false) }
  }

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Outcome changes invalidate old-filter rows; a same-query refresh can retain marked stale evidence.
    setState(previous => beginScopedRead(previous, key))
    Promise.all([
        smartflow.auditScans({ hours, outcome, limit: 200 }),
        // Exceptions have narrower authority and cannot block the permitted scan/activity reads.
        canReadExceptions ? smartflow.auditExceptions(24)
          .then(result => ({ result }))
          .catch(cause => ({ error: cause.message || 'Could not load custody exceptions.' })) : Promise.resolve(null),
        smartflow.auditActivity({ hours: 168, limit: 100 }),
      ]).then(([scans, ex, act]) => {
        if (!cancelled) setState({ key, data: { rows: scans.events || scans.scans || scans.logs || [], summary: scans.summary || null, suspicious: scans.suspicious || [], topReasons: scans.top_reject_reasons || [], byOffice: scans.by_office || [], daily: scans.daily || [], repeatFolders: scans.repeat_folders || [], labels: scans.labels || null, exceptions: ex?.result?.exceptions || ex?.result?.items || [], exceptionError: ex?.error || '', activity: act.events || [] }, error: '', loading: false, updated: new Date() })
      }).catch(e => {
        if (!cancelled) setState(previous => failScopedRead(previous, key, e instanceof ApiError ? e.message : 'Could not load QR monitor'))
      })
    return () => { cancelled = true }
  }, [outcome, hours, key, retry, smartflow, canReadExceptions])

  return <QrMonitorContent data={data} error={error} loading={loading} canReadExceptions={canReadExceptions} exportError={exportError} exporting={exporting} outcome={outcome} onOutcome={setOutcome} hours={hours} onHours={setHours} onRetry={() => setRetry(value => value + 1)} onExport={downloadCsv} onOpen={id => navigate(`/history?id=${encodeURIComponent(id)}`)} />
}

export function QrMonitorContent({ data, error, loading, canReadExceptions = true, exportError, exporting, outcome, onOutcome, hours = 48, onHours = () => {}, onRetry, onExport, onOpen }) {
  const rows = data?.rows || []
  const exceptions = data?.exceptions || []
  const activity = data?.activity || []
  const suspicious = data?.suspicious || []
  const topReasons = data?.topReasons || []
  const byOffice = data?.byOffice || []
  const daily = data?.daily || []
  const repeatFolders = data?.repeatFolders || []
  const labels = data?.labels || null
  const summary = data?.summary || null
  const windowLabel = scanWindowLabel(hours)
  const verified = Boolean(data) && !error && !loading
  const exceptionError = data?.exceptionError || ''
  return (
    <div className="sf-life qr-monitor">
      <Overview
        title="QR scan monitor"
        actions={!error ? <button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>Refresh monitor</button> : null}
      />
      {error ? <div className="error" role="alert"><strong>{data ? 'Monitor refresh failed' : 'QR monitor unavailable'}</strong><p>{error}</p>{data ? <p>Showing previously loaded records; they may be out of date.</p> : null}<button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>Retry monitor</button></div> : null}
      {exportError ? <div className="error" role="alert">{exportError}</div> : null}
      <div className="toolbar">
        <Segmented
          value={hours}
          onChange={onHours}
          options={SCAN_WINDOWS}
        />
        <Segmented
          value={outcome}
          onChange={onOutcome}
          options={[
            { value: 'all', label: 'All' },
            { value: 'success', label: 'Accepted' },
            { value: 'rejected', label: 'Rejected' },
          ]}
        />
        <button type="button" className="btn-secondary qr-toolbar__csv" disabled={exporting || !verified} onClick={onExport}>{exporting ? 'Preparing…' : 'Download scan CSV'}</button>
      </div>
      <div className="admin-grid admin-grid--stack">
        <div className="card sf-life__panel">
          <h3 className="section-title">Folders that need a look</h3>
          {!canReadExceptions ? <p className="muted">Custody exceptions are available to Accounting administrators.</p> : <>
          {loading && exceptions.length === 0 ? <LifeSkeleton rows={2} label="Loading exceptions" /> : null}
          {exceptionError ? <div className="error" role="alert">Custody exceptions unavailable. {exceptionError}<button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>Retry exceptions</button></div> : null}
          {verified && !exceptionError && exceptions.length === 0 ? (
            <LifeEmpty icon="coaSupport" tone="ok">No custody exceptions found.</LifeEmpty>
          ) : null}
          {!loading && !verified && !exceptionError && exceptions.length === 0 ? <p className="muted">Custody exceptions have not been verified.</p> : null}
          {exceptions.length > 0 ? <ExceptionTable exceptions={exceptions} /> : null}
          <details className="qr-about">
            <summary>What counts as a folder that needs a look</summary>
            <p className="muted">Missing receipt records after 24 hours, receiver mismatches, route gaps and incomplete DV contents across recorded folder history.</p>
          </details>
          </>}
        </div>
        {labels && (Number(labels.expired) > 0 || Number(labels.expiring_30d) > 0) ? <div className="card sf-life__panel qr-labels" aria-label="QR label status">
          <h3 className="section-title">QR labels on folders still moving</h3>
          {(Number(labels.expired) > 0 || Number(labels.expiring_30d) > 0) ? <div className="stats sf-life__stats">
            <div className={statTone(labels.expired, 'stat--overdue')}><b>{labels.expired}</b><span>Expired, reprint</span></div>
            <div className={statTone(labels.expiring_30d, 'stat--overdue')}><b>{labels.expiring_30d}</b><span>Expire within 30 days</span></div>
          </div> : null}
          {labels.basis ? <details className="qr-about"><summary>How long a QR label is valid</summary><p className="muted">{labels.basis}</p></details> : null}
        </div> : null}
        <div className="card sf-life__panel">
          <h3 className="section-title">Scan events · last {windowLabel}</h3>
          {summary ? <p className="muted qr-scan-counts">{Number(summary.accepted) || 0} accepted · {Number(summary.rejected) || 0} refused</p> : null}
          {suspicious.length > 0 ? (
            <>
              <h4 className="section-title section-title--sub">Needs review</h4>
              <p className="muted">Staff whose scans were rejected 3 or more times in this period. They may need help or training.</p>
              <DocTable
                columns={[
                  { key: 'user_name', label: 'Who', render: (r) => r.user_name || r.username || '—' },
                  { key: 'office_code', label: 'Office', width: '16%', render: (r) => r.office_code || '—' },
                  { key: 'reject_count', label: 'Rejected scans', width: '22%', render: (r) => r.reject_count ?? 0 },
                ]}
                rows={suspicious}
              />
            </>
          ) : null}
          {topReasons.length > 0 ? (
            <details className="qr-fold"><summary>Why scans were refused</summary>
              <ul className="qr-reasons">
                {topReasons.map((reason, i) => <li key={`${reason.code}-${i}`}><strong>{reason.label || reason.code}</strong> <StatusPill tone="warn">{reason.count}</StatusPill>{reason.advice ? <span className="muted"> {reason.advice}</span> : null}</li>)}
              </ul>
            </details>
          ) : null}
          {repeatFolders.length > 0 ? (
            <>
              <h4 className="section-title section-title--sub">Folders refused three or more times</h4>
              <p className="muted">Often a damaged label or a folder sent to the wrong office.</p>
              <DocTable
                columns={[
                  { key: 'document_id', label: 'Folder', render: (r) => <Link className="linkish nowrap tap-link" to={`/history?id=${encodeURIComponent(r.document_id)}`}>{r.document_id}</Link> },
                  { key: 'refused', label: 'Refused scans', width: '22%' },
                  { key: 'last_at', label: 'Latest', width: '30%', render: (r) => formatWhen(r.last_at) || '—' },
                ]}
                rows={repeatFolders}
              />
            </>
          ) : null}
          {byOffice.length > 0 ? (
            <details className="qr-fold"><summary>Scans by office</summary>
              <DocTable
                columns={[
                  { key: 'office_name', label: 'Office', render: (r) => `${r.office_name} (${r.office_code})` },
                  { key: 'accepted', label: 'Accepted', width: '16%' },
                  { key: 'rejected', label: 'Refused', width: '16%' },
                  { key: 'rejected_percent', label: 'Refused share', width: '20%', render: (r) => r.rejected_percent == null ? '—' : `${r.rejected_percent}%` },
                ]}
                rows={byOffice}
              />
            </details>
          ) : null}
          {daily.length > 0 ? (
            <details className="qr-fold"><summary>Scans per day</summary>
              <DocTable
                columns={[
                  { key: 'day', label: 'Day', render: (r) => formatDay(r.day) },
                  { key: 'accepted', label: 'Accepted', width: '22%' },
                  { key: 'rejected', label: 'Refused', width: '22%' },
                ]}
                rows={daily}
              />
            </details>
          ) : null}
          {rows.length > 0 ? <h4 className="section-title section-title--sub">Latest scans</h4> : null}
          {loading && rows.length === 0 ? (
            <LifeSkeleton rows={4} label="Loading scan events" />
          ) : rows.length === 0 && !verified ? <p className="muted">Scan events have not been verified.</p> : rows.length === 0 ? (
            <p className="muted qr-empty">No scan events. Try a longer time window to see earlier scans.</p>
          ) : (
            <DocTable
              scroll
              onRowClick={(r) => r.document_id && onOpen(r.document_id)}
              columns={[
                { key: 'created_at', label: 'When', width: '19%', render: (r) => formatWhen(r.created_at || r.scanned_at) || '—' },
                { key: 'document_id', label: 'Doc', width: '17%', render: (r) => r.document_id ? <Link className="linkish nowrap tap-link" to={`/history?id=${encodeURIComponent(r.document_id)}`} aria-label={`View history of ${r.document_id}`} onClick={event => event.stopPropagation()}>{r.document_id}</Link> : '—' },
                { key: 'username', label: 'Who', width: '19%', render: who },
                {
                  key: 'outcome',
                  label: 'Outcome',
                  width: '12%',
                  render: (r) => {
                    const o = OUTCOMES[String(r.outcome || '').toLowerCase()] || { label: r.outcome || '—', tone: 'neutral' }
                    return <StatusPill tone={o.tone}>{o.label}</StatusPill>
                  },
                },
                { key: 'message', label: 'Detail', render: (r) => r.message || r.reason || r.event_type },
              ]}
              rows={rows}
            />
          )}
        </div>
        <div className="card sf-life__panel">
          <h3 className="section-title">Admin &amp; account activity · last 7 days</h3>
          {loading && activity.length === 0 ? (
            <LifeSkeleton rows={3} label="Loading activity" />
          ) : activity.length === 0 && !verified ? <p className="muted">Admin and account activity has not been verified.</p> : activity.length === 0 ? (
            <p className="muted qr-empty">No admin or account actions in the last 7 days.</p>
          ) : (
            <DocTable
              scroll
              columns={[
                { key: 'created_at', label: 'When', width: '18%', render: (r) => formatWhen(r.created_at) || '—' },
                { key: 'username', label: 'Who', width: '16%', render: who },
                {
                  key: 'event_type',
                  label: 'Action',
                  width: '18%',
                  render: (r) => ACTIVITY_LABELS[r.event_type] || r.event_type,
                },
                { key: 'message', label: 'Detail' },
              ]}
              rows={activity}
            />
          )}
        </div>
      </div>
    </div>
  )
}
