import { useLiveRefresh } from '../live-refresh.js'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useLocation, useOutletContext } from 'react-router-dom'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { LifeEmpty, LifeSkeleton, Overview, Segmented, StatusPill, WorkCard } from '../components/ui.jsx'
import { HomeActivity, HomeUpdated } from '../components/HomeWorkspace.jsx'
import { QUEUE_PAGE_SIZE, filterQueue, queueCounts, queueState, spanLabel, waitLabel } from '../head-queue.js'
import { scrollBehavior } from '../motion.js'
import { officeWorkspaceDocumentsPath } from '../accounting-workspace.js'
import AccountingOfficeSwitch from '../components/AccountingOfficeSwitch.jsx'

const emptyQueue = []

export default function HeadHomePage({ accountingOffice = false } = {}) {
  const revision = useLiveRefresh()
  const { user, smartflow } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [updated, setUpdated] = useState(null)

  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- Track the dashboard refresh while retaining its last successful data.
    setLoading(true)
    smartflow.headDashboard(user.office_id)
      .then((d) => { if (!cancelled) { setData(d); setError(''); setUpdated(new Date()) } })
      .catch((e) => { if (!cancelled) setError(e instanceof ApiError ? e.message : 'Could not load office queue') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [user.office_id, revision, retry, smartflow])

  return <HeadDashboardContent data={data} error={error} loading={loading} updated={updated} accountingOffice={accountingOffice} officeUser={user} onRetry={() => setRetry((value) => value + 1)} />
}

export function HeadDashboardContent({ data, error, loading, updated = null, onRetry, accountingOffice = false, officeUser }) {
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [filter, setFilter] = useState('active')
  const [sort, setSort] = useState('attention')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(QUEUE_PAGE_SIZE)
  const [showCompleted, setShowCompleted] = useState(false)

  useEffect(() => {
    if (hash !== '#office-queue') return undefined
    const node = document.getElementById('office-queue')
    node?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
    return undefined
  }, [hash, data])

  const stats = data?.stats || {}
  const { pendingRequests, overdueRequests = 0, requestError = false } = useOutletContext() || {}
  const requestStatus = requestError ? 'Requests unavailable' : pendingRequests == null ? 'Checking requests…' : `Requests ${pendingRequests} pending · ${overdueRequests} overdue`
  const queue = data?.queue || emptyQueue
  const counts = useMemo(() => queueCounts(queue), [queue])
  const matches = useMemo(() => filterQueue(queue, { filter, query, sort }), [queue, filter, query, sort])
  const visible = matches.slice(0, limit)
  const recent = data?.recent_movements || emptyQueue
  // All clear is only claimed from a successful, finished read.
  const onTrack = Boolean(data) && !error && !loading && counts.overdue === 0 && counts.awaiting === 0 && Number(stats.in_office) > 0
  // A different view starts again at the first page.
  const choose = (setter) => (value) => { setter(value); setLimit(QUEUE_PAGE_SIZE) }
  const showAll = () => { setFilter('all'); setQuery(''); setLimit(QUEUE_PAGE_SIZE) }
  const searchEverywhere = () => { setFilter('all'); setLimit(QUEUE_PAGE_SIZE) }
  const documentsPath = (filters) => officeWorkspaceDocumentsPath(accountingOffice ? officeUser : null, filters)

  if (accountingOffice) return <OfficeQueueSections data={data} error={error} loading={loading} updated={updated} onRetry={onRetry} officeUser={officeUser} showCompleted={showCompleted} setShowCompleted={setShowCompleted} limit={limit} setLimit={setLimit} />

  return (
    <div className="sf-life home-dashboard">
      <Overview
        title={accountingOffice ? 'Office queue' : 'Dashboard'}
      />
      {accountingOffice ? <AccountingOfficeSwitch view="queue" /> : null}
      {error ? <div className="error" role="alert">
        <strong>{data ? 'Refresh failed' : 'Dashboard unavailable'}</strong>
        <p>{error}</p>
        {data ? <p>Showing previously loaded data; counts may be out of date.</p> : <p>Office counts and queue could not be checked.</p>}
        <button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>{loading ? 'Retrying…' : 'Try again'}</button>
      </div> : null}
      {data ? <section className="admin-hero workspace-metrics workspace-metrics--hero" aria-label="Overview">
        <div className="admin-hero__main">
          <span className="admin-hero__cap">Overdue at your office</span>
          <span className={`admin-hero__big${Number(stats.overdue) > 0 ? ' is-overdue' : ''}`}>{stats.overdue ?? '—'}</span>
          <span className="admin-hero__sub">{stats.in_office ?? '—'} in office · Average {stats.avg_hours ?? '—'} hours · {requestStatus}</span>
        </div>
      </section> : null}
      {loading && !data ? <LifeSkeleton rows={3} label="Loading queue" /> : null}
      {data ?
      <div className="card sf-life__panel" id="office-queue">
        <h3 className="section-title">Queue</h3>
        <div className="head-queue-controls">
          <div className="toolbar">
            <Segmented
              value={filter}
              onChange={choose(setFilter)}
              options={[
                { value: 'active', label: 'Active', badge: counts.active },
                { value: 'overdue', label: 'Overdue', badge: counts.overdue },
                { value: 'in_office', label: 'In office', badge: counts.in_office },
                { value: 'awaiting', label: 'Not received yet', badge: counts.awaiting },
                { value: 'completed', label: 'Completed', badge: counts.completed },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>
          <div className="field head-queue-controls__find">
            <label htmlFor="head-queue-search">Find in queue</label>
            <input id="head-queue-search" value={query} onChange={(e) => choose(setQuery)(e.target.value)} placeholder="Tracking ID or title" />
          </div>
          <div className="field head-queue-controls__sort">
            <label htmlFor="head-queue-sort">Sort</label>
            <select id="head-queue-sort" value={sort} onChange={(e) => choose(setSort)(e.target.value)}>
              <option value="attention">Needs attention first</option>
              <option value="hoursDesc">Longest wait</option>
              <option value="hoursAsc">Shortest wait</option>
              <option value="id">Tracking ID</option>
            </select>
          </div>
        </div>
        {!error && queue.length === 0 ? (
          <LifeEmpty icon="custodyLog" tone="ok">No documents in the office queue.</LifeEmpty>
        ) : null}
        {queue.length > 0 && matches.length === 0 ? (
          query.trim() && filter !== 'all' ? (
            <LifeEmpty icon="custodyLog" action={<><button type="button" className="btn-secondary" onClick={searchEverywhere}>Search all folders</button><button type="button" className="btn-secondary" onClick={() => choose(setQuery)('')}>Clear search</button></>}>
              Nothing matches “{query.trim()}” in this view.
            </LifeEmpty>
          ) : filter === 'active' && !query.trim() ? (
            <LifeEmpty icon="custodyLog" tone="ok" action={<button type="button" className="btn-secondary" onClick={() => choose(setFilter)('completed')}>Show completed</button>}>
              No active documents. Finished folders are under Completed.
            </LifeEmpty>
          ) : (
            <LifeEmpty icon="custodyLog" action={<button type="button" className="btn-secondary" onClick={showAll}>Show all</button>}>
              No documents in this filter.
            </LifeEmpty>
          )
        ) : null}
        {visible.length > 0 ? (
          <>
          <ul className="office-queue__list" aria-label="Folders">
            {visible.map((doc) => {
              const docId = doc.document_id || doc.id
              const state = queueState(doc)
              // Use the server's classification: completed or elsewhere-held folders must not read as "In office".
              const pill = state === 'overdue' ? 'Overdue' : state === 'awaiting' ? 'Not received yet' : state === 'completed' ? 'Completed' : state === 'in_office' ? 'In office' : (doc.status_pill || 'On time')
              const tone = state === 'overdue' ? 'bad' : state === 'awaiting' ? 'warn' : state === 'completed' ? 'ok' : state === 'in_office' ? 'info' : 'neutral'
              const wait = state === 'completed' ? 'Done' : (spanLabel(doc.hours_pending) || 'New')
              return (
                <li key={docId}>
                  <button type="button" className="office-queue__row" aria-label={`Open ${doc.title || doc.type || 'folder'}, ${docId}`} onClick={() => navigate(documentsPath({ id: docId }))}>
                    <span className={`office-queue__wait is-${state === 'other' ? 'in_office' : state}`}>{wait}</span>
                    <span className="office-queue__what"><strong>{doc.title || doc.type || 'Folder'}</strong><span className="office-queue__meta">{docId}</span></span>
                    <span className="office-queue__state"><StatusPill tone={tone}>{pill}</StatusPill></span>
                  </button>
                </li>
              )
            })}
          </ul>
          {matches.length > visible.length ? (
            <div className="head-queue-more">
              <span className="muted" role="status">Showing {visible.length} of {matches.length}</span>
              <button type="button" className="btn-secondary" onClick={() => setLimit((value) => value + QUEUE_PAGE_SIZE)}>Show {Math.min(QUEUE_PAGE_SIZE, matches.length - visible.length)} more</button>
            </div>
          ) : null}
          </>
        ) : null}
      </div>
      : null}
      {data ? <HomeActivity title="Staff activity today" rows={recent} limit={6} onOpen={(id) => navigate(documentsPath({ id }))} /> : null}
      {data ? <HomeUpdated at={updated} failed={Boolean(error)} /> : null}
    </div>
  )
}

const QUEUE_STATES = {
  overdue: { label: 'Overdue', tone: 'bad' },
  in_office: { label: 'In office', tone: 'info' },
  awaiting: { label: 'Not received yet', tone: 'warn' },
  completed: { label: 'Completed', tone: 'ok' },
}
const ACTIVE_STATES = ['overdue', 'in_office', 'awaiting']

/** The Accounting office queue: the folder that has waited longest first and large, then one list, longest wait first. */
export function OfficeQueueSections({ data, error, loading, updated, onRetry, officeUser, showCompleted, setShowCompleted, limit, setLimit }) {
  const navigate = useNavigate()
  const [view, setView] = useState('all')
  const queue = data?.queue || emptyQueue
  const stats = data?.stats || {}
  const counts = queueCounts(queue)
  const sorted = filterQueue(queue, { filter: 'all', query: '', sort: 'hoursDesc' })
  const stateOf = doc => { const state = queueState(doc); return state === 'other' ? 'in_office' : state }
  const active = sorted.filter(doc => ACTIVE_STATES.includes(stateOf(doc)))
  const finished = sorted.filter(doc => queueState(doc) === 'completed')
  const pool = view === 'all' ? [...active, ...finished] : view === 'completed' ? finished : active.filter(doc => stateOf(doc) === view)
  const rows = pool.slice(0, limit)
  const lead = active[0] || null
  const leadState = lead ? stateOf(lead) : null
  const path = filters => officeWorkspaceDocumentsPath(officeUser, filters)
  const open = doc => navigate(path({ id: doc.document_id || doc.id }))
  const span = doc => spanLabel(doc.hours_pending) || 'New'
  const options = [
    { value: 'all', label: 'All', badge: active.length + finished.length },
    { value: 'overdue', label: 'Overdue', badge: counts.overdue },
    { value: 'awaiting', label: 'Not received yet', badge: counts.awaiting },
    { value: 'in_office', label: 'In office', badge: active.filter(doc => stateOf(doc) === 'in_office').length },
    { value: 'completed', label: 'Completed', badge: counts.completed },
  ]
  return <div className="sf-life home-dashboard office-queue">
    <Overview title="Office queue" />
    <AccountingOfficeSwitch view="queue" />
    {error ? <div className="error" role="alert">
      <strong>{data ? 'Refresh failed' : 'Dashboard unavailable'}</strong>
      <p>{error}</p>
      {data ? <p>Showing previously loaded data; counts may be out of date.</p> : <p>Office counts and queue could not be checked.</p>}
      <button type="button" className="btn-secondary" disabled={loading} onClick={onRetry}>{loading ? 'Retrying…' : 'Try again'}</button>
    </div> : null}
    {loading && !data ? <LifeSkeleton rows={3} label="Loading queue" /> : null}
    {data ? <div className="office-queue__body" id="office-queue">
      {queue.length === 0 && !error ? <LifeEmpty icon="custodyLog" tone="ok">No documents in the office queue.</LifeEmpty> : null}
      {lead ? <section className="office-queue__lead" aria-label="Waiting longest">
        <div>
          <p className="office-queue__caption">Waiting longest</p>
          <p className={`office-queue__big is-${leadState}`}>{span(lead)}</p>
          <p className="office-queue__lead-title">{lead.title || lead.type || 'Folder'}</p>
          <p className="office-queue__meta">{lead.document_id || lead.id} · {QUEUE_STATES[leadState].label}</p>
        </div>
        <button type="button" className="btn" onClick={() => open(lead)}>Open folder</button>
      </section> : (queue.length > 0 ? <p className="muted office-queue__empty">No folder is waiting right now.</p> : null)}
      {queue.length > 0 ? <div className="office-queue__filters"><Segmented label="Show folders" value={view} onChange={value => { setView(value); setLimit(QUEUE_PAGE_SIZE) }} options={options} /></div> : null}
      {queue.length > 0 && rows.length === 0 ? <p className="muted office-queue__empty">No folders in this view.</p> : null}
      {rows.length > 0 ? <ul className="office-queue__list" aria-label="Folders">
        {rows.map(doc => {
          const state = queueState(doc) === 'completed' ? 'completed' : stateOf(doc)
          const docId = doc.document_id || doc.id
          return <li key={docId}><button type="button" className="office-queue__row" onClick={() => open(doc)}>
            <span className={`office-queue__wait is-${state}`}>{state === 'completed' ? 'Done' : span(doc)}</span>
            <span className="office-queue__what"><strong>{doc.title || doc.type || 'Folder'}</strong><span className="office-queue__meta">{docId}</span></span>
            <span className="office-queue__state"><StatusPill tone={QUEUE_STATES[state].tone}>{QUEUE_STATES[state].label}</StatusPill></span>
          </button></li>
        })}
      </ul> : null}
      {pool.length > rows.length ? <div className="head-queue-more">
        <span className="muted" role="status">Showing {rows.length} of {pool.length}</span>
        <button type="button" className="btn-secondary" onClick={() => setLimit(value => value + QUEUE_PAGE_SIZE)}>Show {Math.min(QUEUE_PAGE_SIZE, pool.length - rows.length)} more</button>
      </div> : null}
    </div> : null}
    {data ? <HomeActivity title="Staff activity today" rows={data.recent_movements || emptyQueue} limit={6} onOpen={id => navigate(path({ id }))} /> : null}
    {data ? <HomeUpdated at={updated} failed={Boolean(error)} /> : null}
  </div>
}
