import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api.js'
import { UserAvatar } from '../components/UserAvatar.jsx'
import { useAuth } from '../auth.jsx'
import { formatWhen, isRegistrationReceipt, movementNote, parseTrackingId } from '../tracking.js'
import { isRestrictedFolder } from '../folder-access.js'
import DocumentSummary from '../components/DocumentSummary.jsx'
import FolderReminder from '../components/FolderReminder.jsx'
import { readClipboardText, rememberRecentDoc } from '../recent-docs.js'
import { LifeEmpty, LifeSkeleton, Overview, Segmented } from '../components/ui.jsx'
import { SfIcon } from '../icons.jsx'
import { useLiveRefresh } from '../live-refresh.js'
import { FolderReceiptEvidence } from '../components/DocumentJourney.jsx'
import { custodyReportReturnPath } from '../report-navigation.js'
import { groupByDay, joinRegistration, routeStops, splitWhen } from '../history-trail.js'
import '../history-page.css'

function localDate() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function trailEvents(doc, rows) {
  const events = []
  const registered = doc?.registered_by
  if (registered?.name) {
    events.push({
      key: 'registered',
      at: registered.registered_at || '',
      title: registered.office_name ? `Registered at ${registered.office_name}` : 'Registered',
      name: registered.name,
      office: registered.office_name,
      avatar: registered.avatar_url,
      kind: 'registered',
    })
  }
  for (const request of doc?.linked_requests || []) {
    if (!request?.user_name) continue
    events.push({
      key: `request-${request.id}`,
      at: request.created_at || '',
      // The full purpose is the note, so it reads as what was asked for rather than as the name of the event.
      title: 'Request made',
      name: request.user_name,
      detail: request.office_name,
      avatar: request.avatar_url,
      note: request.purpose || undefined,
      kind: 'request',
    })
  }
  for (const movement of rows || []) {
    const status = String(movement.status || '').toUpperCase()
    const received = status === 'IN'
    const dest = movement.destination_office_name
    const { note } = movementNote(movement)
    const from = movement.office_name
    events.push({
      key: `move-${movement.id}`,
      at: movement.scanned_at || '',
      // A send names both offices in one sentence, so nobody has to guess which way the folder went.
      title: received
        ? `Received at ${from || 'office'}`
        : (dest ? (from ? `Sent from ${from} to ${dest}` : `Sent to ${dest}`) : `Sent from ${from || 'office'}`),
      name: movement.user_name || movement.username || 'Staff',
      office: from,
      avatar: movement.avatar_url,
      note,
      showReceipt: received,
      receipt: received ? movement.contents_receipt : undefined,
      kind: received ? 'in' : 'out',
    })
    for (const correction of movement.destination_corrections || []) events.push({
      key: `correction-${correction.id}`, at: correction.corrected_at,
      title: `Destination corrected: ${correction.previous_destination_office_name} → ${correction.destination_office_name}`,
      name: correction.corrected_by_name, detail: correction.corrected_by_office_name,
      note: correction.reason, kind: 'correction',
    })
  }
  const filed = doc?.filed_by
  if (filed?.filed_at) {
    events.push({
      key: 'filed',
      at: filed.filed_at,
      title: filed.office_name ? `Filed at ${filed.office_name}` : 'Filed',
      // Older filings may predate the recorded filer; keep the event rather than hiding a completed folder's last step.
      name: filed.name || 'Staff (name not recorded)',
      avatar: filed.avatar_url,
      // A statement from the system, not something a person wrote, so it is plain text and not a note box.
      statement: 'Folder filed. The route is finished.',
      kind: 'filed',
    })
  }
  events.sort((a, b) => String(a.at).localeCompare(String(b.at)))
  return joinRegistration(events)
}

function statusPill(status) {
  const s = String(status || '').toUpperCase()
  if (s === 'OUT') return <span className="pill pill--sent">Sent</span>
  if (s === 'IN') return <span className="pill pill--in">Received</span>
  return null
}

// What an empty day says, in the same words the filters use, and where to go next.
function emptyDay(filter, day) {
  if (filter === 'IN') return `Nothing was received on ${day}. Choose All or another date above.`
  if (filter === 'OUT') return `Nothing was sent on ${day}. Choose All or another date above.`
  return `Nothing was received or sent on ${day}. Choose another date above.`
}

export default function HistoryPage() {
  const { user, smartflow } = useAuth()
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'office' ? 'office' : 'folder'
  const presetId = params.get('id') || ''
  const reportReturnTo = custodyReportReturnPath(params.get('report_return'))
  const [id, setId] = useState(presetId)
  const [pasteError, setPasteError] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [activitySnapshot, setActivitySnapshot] = useState(null)
  const [todayFilter, setTodayFilter] = useState('all')
  const [activityDate, setActivityDate] = useState(localDate)
  const [activityPage, setActivityPage] = useState(1)
  const [activityLoading, setActivityLoading] = useState(true)
  const [activityError, setActivityError] = useState('')
  const [retryActivity, setRetryActivity] = useState(0)
  const revision = useLiveRefresh()
  const [doc, setDoc] = useState(null)
  const [summaryError, setSummaryError] = useState('')
  const resultRef = useRef(null)
  const loadVersion = useRef(0)
  const activityKey = `${user.office_id}:${activityDate}:${activityPage}:${todayFilter}`
  const activityMeta = activitySnapshot?.key === activityKey ? activitySnapshot.data : null

  useEffect(() => {
    if (view !== 'office') return undefined
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- A changed date/page needs a newly verified server log, never the previous query's rows.
    setActivityLoading(true)
    smartflow.officeMovements(user.office_id, { date: activityDate, page: activityPage, ...(todayFilter !== 'all' ? { status: todayFilter } : {}) })
      .then((data) => {
        if (cancelled) return
        setActivitySnapshot({ key: activityKey, data })
        setActivityError('')
      })
      .catch((e) => { if (!cancelled) setActivityError(e instanceof ApiError ? e.message : 'Could not load office activity') })
      .finally(() => { if (!cancelled) setActivityLoading(false) })
    return () => { cancelled = true }
  }, [user.office_id, activityDate, activityPage, todayFilter, revision, retryActivity, view, activityKey, smartflow])

  const todayRows = activityMeta?.movements || []
  const activityTotal = activityMeta?.total ?? todayRows.length
  const currentActivityPage = activityMeta?.page ?? activityPage
  const activityPageSize = activityMeta?.page_size ?? 25
  const activityDay = splitWhen(`${activityDate} 00:00:00`).day

  const load = useCallback(async (tracking) => {
    const code = parseTrackingId(tracking) || String(tracking || '').trim().toUpperCase()
    if (!code) { setError('Enter a tracking ID first.'); return }
    const version = ++loadVersion.current
    setError('')
    setSummaryError('')
    setRows(null)
    setDoc(null)
    setLoading(true)
    try {
      const [data, shown] = await Promise.all([
        smartflow.documentMovements(code).catch(err => ({ denied: err })),
        smartflow.documentShow(code).catch(err => ({ summaryError: err.message || 'Folder summary unavailable' })),
      ])
      if (version !== loadVersion.current) return
      // A refusal is expected only when the summary itself says this account may not read the history.
      if (data.denied && !(data.denied.status === 403 && isRestrictedFolder(shown?.document))) throw data.denied
      setRows(data.movements || [])
      setDoc(shown?.document || null)
      rememberRecentDoc(user.id, code, shown?.document?.title)
      setSummaryError(shown?.summaryError || '')
      resultRef.current?.focus({ preventScroll: true })
    } catch (err) {
      if (version !== loadVersion.current) return
      setRows(null)
      setDoc(null)
      setError(err instanceof ApiError ? err.message : 'Could not load history')
    } finally {
      if (version === loadVersion.current) setLoading(false)
    }
  }, [smartflow, user.id])

  useEffect(() => {
    if (presetId) {
      // oxlint-disable-next-line react/set-state-in-effect -- Synchronize a directly linked folder before fetching its authorized history.
      setId(presetId)
      load(presetId)
    }
  }, [presetId, load])

  useEffect(() => () => { loadVersion.current += 1 }, [])

  function changeView(nextView) {
    const next = new URLSearchParams(params)
    if (nextView === 'office') next.set('view', 'office')
    else next.delete('view')
    setParams(next, { replace: true })
  }

  async function pasteFolder() {
    const clip = await readClipboardText()
    if (clip.error) { setPasteError(clip.error); return }
    setId(clip.text)
    if (parseTrackingId(clip.text)) { setPasteError(''); openFolder(clip.text) } else setPasteError('That is not a tracking ID.')
  }

  function openFolder(code) {
    const clean = parseTrackingId(code) || String(code || '').trim().toUpperCase()
    if (!clean) return
    setId(clean)
    const next = new URLSearchParams(params)
    next.set('id', clean)
    next.delete('view')
    if (clean === presetId) load(clean)
    setParams(next)
  }

  // The folder read has no tray, so the summary gets the same stand-in Documents uses for a folder outside the office's trays.
  const summaryDoc = doc ? { ...doc, id: doc.id || id, tray: doc.trail_complete ? 'completed' : 'elsewhere' } : null

  return (
    <div className="sf-life history-page">
      <Overview
        title="History"
      />
      {reportReturnTo ? <Link className="linkish" to={reportReturnTo}>← Back to custody report</Link> : null}
      <div className="history-head">
      <div className="history-views"><Segmented label="History view" value={view} onChange={changeView} options={[
        { value: 'folder', label: 'Folder history' }, { value: 'office', label: 'Office activity' },
      ]} /></div>
      {view === 'folder' ? <form
        className="history-lookup__form"
        onSubmit={(e) => {
          e.preventDefault()
          setPasteError('')
          openFolder(id)
        }}
      >
        <div className="field history-lookup__field">
          <label htmlFor="history-tracking-id">Tracking ID</label>
          <input id="history-tracking-id" value={id} onChange={(e) => { setId(e.target.value); setPasteError('') }} placeholder="DOC-2026-000001" required />
        </div>
        <button type="button" className="btn-secondary history-lookup__paste" disabled={loading} onClick={pasteFolder}>Paste</button>
        <button className="btn sf-life__cta history-lookup__submit" type="submit" disabled={loading}>
          <SfIcon name="history" size={18} />
          {loading ? 'Loading…' : 'View folder history'}
        </button>
      </form> : null}
      </div>
      {view === 'folder' ? <>
        {pasteError ? <div className="error history-lookup__error" role="alert">{pasteError}</div> : null}
        <section className="card sf-life__panel history-result" ref={resultRef} tabIndex={-1} aria-label="Folder history">
          {summaryDoc ? <DocumentSummary document={summaryDoc} showContents={false} /> : <h3 className="section-title">Folder history</h3>}
          {summaryDoc && !loading ? <FolderReminder document={summaryDoc} onSent={() => load(id)} /> : null}
          {error ? <div className="error" role="alert">Folder history unavailable. {error}<button type="button" className="btn-secondary" disabled={loading} onClick={() => load(id)}>Retry folder history</button></div> : null}
          {summaryError && !loading ? <div className="error" role="alert">Folder summary unavailable. {summaryError}<button type="button" className="btn-secondary" onClick={() => load(id)}>Retry folder details</button></div> : null}
          {loading ? <LifeSkeleton rows={3} label="Loading folder history" /> : error || isRestrictedFolder(doc) ? null : !rows ? <LifeEmpty icon="history">Enter a tracking ID to see who received or sent the folder.</LifeEmpty> : rows.length === 0 && trailEvents(doc, rows).length === 0 ? <LifeEmpty icon="history">No recorded movements for this folder.</LifeEmpty> : <HistoryTimeline document={doc} movements={rows} />}
        </section>
      </> : <section className="card sf-life__panel history-office" aria-label="Office activity">
          <div className="history-activity-controls"><label className="field">Date<input type="date" value={activityDate} onChange={(event) => { if (event.target.value) { setActivityDate(event.target.value); setActivityPage(1) } }} /></label>
          <Segmented
            label="Show received or sent"
            value={todayFilter}
            onChange={(value) => { setTodayFilter(value); setActivityPage(1) }}
            options={[
              { value: 'all', label: 'All', badge: !activityError ? activityMeta?.stats?.total : null },
              { value: 'IN', label: 'Received', badge: !activityError ? activityMeta?.stats?.in_flow : null },
              { value: 'OUT', label: 'Sent', badge: !activityError ? activityMeta?.stats?.out_flow : null },
            ]}
          />
          </div>
          {activityError ? <div className="error" role="alert"><strong>{activityMeta ? 'Refresh failed' : 'Office activity unavailable'}</strong><p>{activityError}{activityMeta ? ' · Showing previously loaded activity; it may be out of date.' : ''}</p><button type="button" className="btn-secondary" onClick={() => setRetryActivity((value) => value + 1)}>Retry office activity</button></div> : null}
          {activityLoading ? <LifeSkeleton rows={3} label="Loading office activity" /> : null}
          {!activityLoading && !activityError && activityMeta && todayRows.length === 0 ? (
            <LifeEmpty icon="history">{emptyDay(todayFilter, activityDay)}</LifeEmpty>
          ) : !activityLoading && activityMeta && todayRows.length ? (<>
            <h3 className="history-office__day">{activityDay}</h3>
            <p className="muted history-office__hint">Select a folder to open its history.</p>
            <ul className="history-activity">
              {todayRows.map((m) => {
                const note = movementNote(m).note
                const place = m.title || m.office_name || ''
                return (
                  <li key={m.id || `${m.document_id}-${m.scanned_at}`}>
                    <button type="button" className="history-activity__row" onClick={() => openFolder(m.document_id)}>
                      <span className="history-activity__time">{splitWhen(m.scanned_at).clock || '—'}</span>
                      <span className="history-activity__main">
                        {place ? <strong className="history-activity__title">{place}</strong> : null}
                        <span className="history-activity__meta"><span className="history-activity__id">{m.document_id}</span> · {m.user_name || 'Staff'}{m.status === 'OUT' && m.destination_office_name ? ` · Sent to ${m.destination_office_name}` : isRegistrationReceipt(m) ? ' · Registered here' : ''}</span>
                        {note ? <span className="history-note">{note}</span> : null}
                        {(m.destination_corrections || []).map(correction => <span className="history-note" key={correction.id}><strong>Destination corrected: {correction.previous_destination_office_name} → {correction.destination_office_name}</strong><br />{correction.reason}<br />{formatWhen(correction.corrected_at)} · {correction.corrected_by_name}</span>)}
                      </span>
                      <span className="history-activity__status">{statusPill(m.status)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>) : null}
          {!activityError && activityTotal > activityPageSize ? <div className="row-btns history-office__pages" role="group" aria-label="Office activity pages">
            <button type="button" className="btn-secondary" disabled={activityLoading || currentActivityPage <= 1} onClick={() => setActivityPage(currentActivityPage - 1)}>Previous</button>
            <span className="muted">Page {currentActivityPage} of {Math.ceil(activityTotal / activityPageSize)}</span>
            <button type="button" className="btn-secondary" disabled={activityLoading || !activityMeta?.has_more} onClick={() => setActivityPage(currentActivityPage + 1)}>Next</button>
          </div> : null}
      </section>}
    </div>
  )
}

const ROUTE_WORDS = { here: ' · Here now', way: ' · On the way' }

// The offices the folder went through, in order, so "where is it?" is answered before the day-by-day trail.
function RouteLine({ stops }) {
  if (!stops.length) return null
  return <ol className="history-route" aria-label="Route of this folder">
    {stops.map((stop, index) => <li key={`${stop.office}-${index}`} className={`history-route__stop history-route__stop--${stop.state}`}>
      {index > 0 ? <span className="history-route__arrow" aria-hidden="true">→</span> : null}
      <span className="history-route__office">{stop.office}{ROUTE_WORDS[stop.state] || ''}</span>
    </li>)}
  </ol>
}

export function HistoryTimeline({ document, movements }) {
  const days = groupByDay(trailEvents(document, movements))
  // Only the step that says where the physical folder is now is lit; every other dot is the same quiet grey.
  const nowEvent = days.flatMap(day => day.events).filter(event => ['registered', 'in', 'out'].includes(event.kind)).at(-1)
  return <div className="history-trail">
    <RouteLine stops={routeStops(document, movements)} />
    <h4 className="history-trail__label">Folder history</h4>
    <ol className="history-trail__days">
      {days.map((day, index) => (
        <li key={`${day.key}-${index}`} className="history-trail__day">
          <h5 className="history-trail__date">{day.label}</h5>
          <ol className="history-trail__events">
            {day.events.map((event) => (
              <li key={event.key} className={`history-trail__event history-trail__event--${event.kind}${event === nowEvent ? ' is-now' : ''}`}>
                {event.when.clock
                  ? <time className="history-trail__time" dateTime={event.when.iso || undefined}>{event.when.clock}</time>
                  : <span className="history-trail__time" />}
                <div className="history-trail__body">
                  <strong className="history-trail__title">{event.title}</strong>{event === nowEvent ? <span className="history-trail__now">{event.kind === 'out' ? 'On the way' : 'Here now'}</span> : null}
                  <div className="history-trail__person">
                    <UserAvatar
                      name={event.name}
                      user={event.avatar ? { avatar_url: event.avatar, name: event.name } : null}
                      size="xs"
                    />
                    <span>{event.detail ? `${event.name} · ${event.detail}` : event.name}</span>
                  </div>
                  {event.note ? <p className="timeline__note">{event.note}</p> : null}
                  {event.statement ? <p className="history-trail__statement">{event.statement}</p> : null}
                  {event.showReceipt ? <FolderReceiptEvidence receipt={event.receipt} compact /> : null}
                </div>
              </li>
            ))}
          </ol>
        </li>
      ))}
    </ol>
  </div>
}
