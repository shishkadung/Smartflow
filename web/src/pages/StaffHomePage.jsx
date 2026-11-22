import { useLiveRefresh } from '../live-refresh.js'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { LifeSkeleton, Overview, StatusPill } from '../components/ui.jsx'
import { HomeUpdated } from '../components/HomeWorkspace.jsx'
import { SfIcon } from '../icons.jsx'

/** One folder as a flat row: its name and tracking ID on the left, its state on the right. The whole row opens the folder. */
function FolderRow({ doc, meta, pill, tone, verb, onOpen }) {
  return <li>
    <button type="button" className="office-queue__row" aria-label={`${verb} ${doc.title || doc.type || 'folder'}, ${doc.document_id}`} onClick={onOpen}>
      <span className="office-queue__what"><strong>{doc.title || doc.type || 'Folder'}</strong><span className="office-queue__meta">{doc.document_id}{meta ? ` · ${meta}` : ''}</span></span>
      <span className="office-queue__state"><StatusPill tone={tone}>{pill}</StatusPill></span>
    </button>
  </li>
}

export default function StaffHomePage() {
  const revision = useLiveRefresh()
  const { user, smartflow } = useAuth()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [updated, setUpdated] = useState(null)

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Retain the last successful dashboard while checking its freshness.
    setLoading(true)
    smartflow.dashboardStats(user.office_id)
      .then((d) => { if (!cancelled) { setData(d); setError(''); setUpdated(new Date()) } })
      .catch((e) => { if (!cancelled) setError(e instanceof ApiError ? e.message : 'Could not load dashboard') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [user.office_id, revision, retry, smartflow])

  const stale = Boolean(data) && (loading || Boolean(error))
  const onDesk = data?.active_documents || []
  const incoming = data?.in_transit || []
  // Folders waiting to be received come first: they are the next thing the staff member has to do.
  const arriving = Boolean(data) && incoming.length > 0
  const scanTo = (id) => (id ? `/scan?id=${encodeURIComponent(id)}` : '/scan')
  const receiveTo = scanTo(!stale && incoming.length === 1 ? incoming[0].document_id : null)
  const sendTo = scanTo(!stale && onDesk.length === 1 ? onDesk[0].document_id : null)
  // The one thing to do next: receive what is arriving, else send what is on the desk.
  const nextCount = arriving ? incoming.length : onDesk.length
  const nextWords = arriving ? (nextCount === 1 ? 'folder to receive' : 'folders to receive')
    : nextCount > 0 ? (nextCount === 1 ? 'folder on your desk to send' : 'folders on your desk to send')
    : stale ? 'folders on your desk (may be out of date)' : 'Your desk is clear'

  const incomingPanel = (
    <section className={`workspace-panel${arriving ? " workspace-panel--arriving" : ""}`}>
      <div className="workspace-panel__head"><h3>{arriving ? "Incoming: needs receipt" : "Incoming"}</h3><span>{!data ? '—' : incoming.length} {incoming.length === 1 ? 'folder' : 'folders'}</span></div>
      {loading && !data ? (
        <LifeSkeleton rows={2} label="Loading incoming" />
      ) : !data && error ? (
        <div className="workspace-empty"><span className="workspace-empty__icon"><SfIcon name="incoming" size={24} /></span><div><strong>Incoming unavailable</strong><p>Retry to check folders sent to your office.</p></div></div>
      ) : incoming.length === 0 ? (
        <div className="workspace-empty"><span className="workspace-empty__icon"><SfIcon name="incoming" size={24} /></span><div><strong>{stale ? 'Previously loaded incoming list is empty' : 'No folders on the way'}</strong><p>{stale ? 'Current incoming folders have not been verified.' : 'Folders sent to this office will appear here.'}</p></div></div>
      ) : (
        <ul className="office-queue__list" aria-label="Incoming folders">
          {incoming.map((doc) => (
            <FolderRow
              key={doc.document_id}
              doc={doc}
              meta={doc.last_office_name ? `From ${doc.last_office_name}` : 'On the way'}
              pill="To receive"
              tone="warn"
              verb="Receive"
              onOpen={() => navigate(scanTo(doc.document_id))}
            />
          ))}
        </ul>
      )}
    </section>
  )
  const deskPanel = (
    <section className="workspace-panel">
      <div className="workspace-panel__head"><h3>At your office</h3><span>{!data ? '—' : onDesk.length} {onDesk.length === 1 ? 'folder' : 'folders'}</span></div>
      {loading && !data ? (
        <LifeSkeleton rows={3} label="Loading desk" />
      ) : !data && error ? (
        <div className="workspace-empty"><span className="workspace-empty__icon"><SfIcon name="archive" size={24} /></span><div><strong>Desk unavailable</strong><p>Retry to load the folders at your office.</p></div></div>
      ) : onDesk.length === 0 ? (
        <div className="workspace-empty"><span className="workspace-empty__icon"><SfIcon name="archive" size={24} /></span><div><strong>{stale ? 'Previously loaded desk is empty' : 'Your desk is clear'}</strong><p>{stale ? 'Current folders have not been verified.' : 'Registered folders at your office will appear here.'}</p></div></div>
      ) : (
        <ul className="office-queue__list" aria-label="Folders at your office">
          {onDesk.map((doc) => (
            <FolderRow
              key={doc.document_id}
              doc={doc}
              meta={doc.type}
              pill="In office"
              tone="info"
              verb="Send"
              onOpen={() => navigate(scanTo(doc.document_id))}
            />
          ))}
        </ul>
      )}
    </section>
  )

  return (
    <div className="home-dashboard desk-workspace">
      <Overview title="Dashboard" />
      {error ? <div className="error" role="alert">
        <strong>{data ? 'Refresh failed' : 'Dashboard unavailable'}</strong>
        <p>{error}</p>
        <p>{data ? 'Showing previously loaded data; counts and folders may be out of date.' : 'Office counts and folders could not be checked.'}</p>
        <button type="button" className="btn-secondary" disabled={loading} onClick={() => setRetry((value) => value + 1)}>{loading ? 'Retrying…' : 'Retry'}</button>
      </div> : null}
      {loading && data && !error ? <p className="hint" role="status">Refreshing dashboard. Showing previously loaded data; counts and folders may be out of date.</p> : null}

      {data ? <section className="staff-hero" aria-label="Next for you">
        <div className="staff-hero__main">
          <span className="staff-hero__cap">Next for you</span>
          <span className={`staff-hero__big${arriving ? ' is-arriving' : ''}`}>{nextCount}</span>
          <span className="staff-hero__what">{nextWords}</span>
        </div>
        <div className="staff-hero__actions" aria-label="What do you want to do?">
          <Link className="btn" to={arriving ? receiveTo : sendTo}>{arriving ? 'Receive a folder' : 'Send a folder'}</Link>
          <Link className="btn-secondary" to={arriving ? sendTo : receiveTo}>{arriving ? 'Send a folder' : 'Receive a folder'}</Link>
          <Link className="btn-secondary" to="/register">Register a folder</Link>
        </div>
      </section> : null}

      <div className={`workspace-queues${arriving ? " workspace-queues--arriving" : ""}`}>
        {arriving ? incomingPanel : deskPanel}
        {arriving ? deskPanel : incomingPanel}
      </div>
      {data ? <HomeUpdated at={updated} failed={Boolean(error)} /> : null}
    </div>
  )
}
