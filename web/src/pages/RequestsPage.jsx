import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { LifeEmpty, LifeSkeleton, Modal, Overview, StatusPill } from '../components/ui.jsx'
import { documentRequestCategoriesForOffice, documentTypesForOffice, formatWhen, statusLabel } from '../tracking.js'
import { offerRegisterAfterAccept } from '../register-waiting.js'
import { useLiveRefresh } from '../live-refresh.js'
import CreationRecovery from '../components/CreationRecovery.jsx'
import { createdRequestNavigation, requestReturnPath, requestViewFromSearch, requestViewParams } from '../request-navigation.js'
import { requestReturnPath as validRequestPath } from '../custody-actions.js'
import '../requests-clarity.css'
import { isRestrictedFolder } from '../folder-access.js'
import { beginScopedRead, failScopedRead, scopedReadView } from '../scoped-read.js'

function todayPlus(days) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function toneForStatus(status) {
  if (status === 'approved') return 'info'
  if (status === 'fulfilled') return 'ok'
  if (status === 'pending') return 'warn'
  if (status === 'rejected') return 'bad'
  return 'neutral'
}

const isDisbursement = (req) => req?.document_category === 'disbursement'
const isHandler = (req, user) => user.role === 'admin' || Number(req?.handler_office?.office_id) === Number(user.office_id)
const canClose = (req, user) => isDisbursement(req)
  ? user.role === 'admin' || user.office_code === 'TRE'
  : isHandler(req, user)
const requestTypeLabel = (req) => req.document_category === 'disbursement' ? 'Disbursement / DV'
  : req.document_category === 'budget' ? 'Budget'
    : req.document_category === 'general' ? 'General pull request' : 'Others'

function useDesktopWorkspace() {
  const [desktop, setDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1101px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1101px)')
    const update = () => setDesktop(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return desktop
}

function requestActionsFor(req, user) {
  const actions = []
  if (req?.status === 'pending' && isHandler(req, user)) actions.push('approve', 'reject')
  if (req?.status === 'approved' && canClose(req, user)) actions.push('fulfill')
  if (Number(req?.requester?.user_id) === Number(user.id) && ['pending', 'approved'].includes(req?.status)) actions.push('cancel')
  return actions
}

function requestNextStepCue(req, user) {
  if (req?.status === 'pending') return isHandler(req, user) ? 'Needs your decision' : 'Waiting for the receiving office'
  if (req?.status === 'approved') {
    if (isDisbursement(req)) return canClose(req, user) ? 'Record payment release when paid' : 'Waiting for Treasury to record release'
    return canClose(req, user) ? 'Close when the work is complete' : 'In progress'
  }
  return ''
}

/** Whole days a date-only deadline has passed (the due day itself still counts as on time); null when the date cannot be read. */
export function daysLate(requiredBy, now = new Date()) {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(String(requiredBy || ""))
  if (!m) return null
  const due = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today - due) / 86400000)
  return days > 0 ? days : null
}

/** The overdue request in the loaded list that has waited longest. */
export function longestLateRequest(rows, now = new Date()) {
  let best = null
  for (const req of rows || []) {
    if (!req?.is_overdue) continue
    const days = daysLate(req.required_by, now)
    if (days !== null && (!best || days > best.days)) best = { req, days }
  }
  return best
}

export function RequestActions({ req, user, saving, verifying = false, onAction }) {
  const actions = requestActionsFor(req, user)
  if (!actions.length) return null
  const locked = saving || verifying
  return <div className="row-btns request-actions">
    {actions.includes('approve') ? <>
      <button type="button" className="btn" disabled={locked} onClick={() => onAction(req, 'approve')}>{saving ? 'Saving…' : 'Accept request'}</button>
      <button type="button" className="btn-danger" disabled={locked} onClick={() => onAction(req, 'reject')}>Decline</button>
    </> : null}
    {actions.includes('fulfill') ? (
      <button type="button" className="btn" disabled={locked} onClick={() => onAction(req, 'fulfill')}>
        {isDisbursement(req) ? 'Mark payment released' : 'Close request'}
      </button>
    ) : null}
    {actions.includes('cancel') ? (
      <button type="button" className="btn-ghost" disabled={locked} onClick={() => onAction(req, 'cancel')}>Cancel request</button>
    ) : null}
  </div>
}

export function RequestDetails({ req, user, saving = false, onLink, onNew, returnTo, returnState }) {
  const handler = isHandler(req, user)
  const linked = req.related_document_id
  const types = documentTypesForOffice(user.office_code)
  const folderPath = `/documents?id=${encodeURIComponent(linked || '')}`
  const historyPath = `/history?id=${encodeURIComponent(linked || '')}`
  const folderState = { requestReturnTo: returnTo || requestReturnPath({}, req.id), requestCode: req.request_code, ...(returnState ? { requestReturnState: returnState } : {}) }
  const advice = req.status === 'pending'
    ? (handler ? 'Read the full purpose before accepting or declining this request.' : 'Waiting for the receiving office to review your request.')
    : req.status === 'approved'
      ? (isDisbursement(req) ? 'Accounting has accepted the request. Treasury marks payment released after the payment is actually released.' : handler ? 'Complete the requested work, then close this ticket. Receiving or sending the physical folder is recorded separately in Scan.' : 'The handling office accepted your request. It remains active until the requested work is complete.')
      : req.status === 'rejected'
        ? 'Read the decision notes below. Submit a new request if the purpose or supporting information needs correction.'
        : req.status === 'fulfilled'
          ? (isDisbursement(req) ? 'Payment release was recorded. The linked folder journey remains available.' : 'This request is closed. Its notes and folder journey remain available.')
          : 'This request was cancelled.'
  return <>
    <div className="request-card__top">
      <strong>{req.request_code}</strong>
      <StatusPill tone={toneForStatus(req.status)}>{statusLabel(req.status, req.document_category)}</StatusPill>
    </div>
    {req.is_overdue ? <p className="error">Overdue — due {req.required_by_display || req.required_by}. This request is still awaiting completion.</p> : null}
    <section className="request-purpose" aria-label="Full request purpose"><h4>Purpose</h4><p>{req.purpose}</p></section>
    <div className="request-next-step">
      <h4>{['pending', 'approved'].includes(req.status) ? 'Next step' : 'Outcome'}</h4><p>{advice}</p>
      {req.status === 'approved' && handler && !linked ? <>
        <p className="hint">If this request involves a physical folder, select an existing folder{user.role === 'staff' ? ' or register the folder already at your office' : ''}. Linking does not close the request or move the folder.</p>
        <div className="row-btns">
          <button type="button" className="btn-secondary" disabled={saving} onClick={() => onLink?.(req)}>Select existing folder</button>
          {user.role === 'staff' && types.length && Number(req.handler_office?.office_id) === Number(user.office_id) ? <Link className="btn-ghost" aria-disabled={saving} onClick={(event) => { if (saving) event.preventDefault() }} to={`/register?request_id=${req.id}`}>Register folder</Link> : null}
        </div>
      </> : null}
      {req.status === 'rejected' && Number(req.requester?.user_id) === Number(user.id) ? <button type="button" className="btn-secondary" disabled={saving} onClick={onNew}>New request</button> : null}
    </div>
    <dl className="request-details">
      <div><dt>Requested by</dt><dd>{req.requester?.name || req.requester?.username || '—'}<br />{req.requester?.office_name || req.requester?.office_code || '—'}</dd></div>
      <div><dt>Handled by</dt><dd>{req.handler_office?.office_name || req.handler_office?.office_code || '—'}</dd></div>
      <div><dt>Request type</dt><dd>{requestTypeLabel(req)}</dd></div>
      <div><dt>Due</dt><dd>{req.required_by_display || req.required_by || '—'}</dd></div>
      <div><dt>Submitted</dt><dd>{formatWhen(req.created_at) || '—'}</dd></div>
      <RequestDecisionHistory request={req} />
      {linked ? <div className="request-details__wide"><dt>Linked folder</dt><dd><Link to={folderPath} state={folderState} aria-disabled={saving} onClick={(event) => { if (saving) event.preventDefault() }}>{linked} · Open in Documents</Link><br /><Link className="linkish" to={historyPath} aria-disabled={saving} onClick={(event) => { if (saving) event.preventDefault() }}>View folder history</Link></dd></div> : null}
    </dl>
  </>
}

export function RequestDecisionHistory({ request: req }) {
  const terminal = req.status === 'fulfilled' || req.status === 'cancelled'
  const legacy = req.review_notes_kind === 'legacy' || (terminal && !req.review_notes_kind && req.fulfilled_notes == null && req.cancelled_notes == null)
  const actor = person => person?.name || person?.username || 'Actor not recorded'
  const personLine = person => `${actor(person)}${person?.office_name || person?.office_code ? ` · ${person.office_name || person.office_code}` : ''}`
  const record = (title, notes, person, at, unknown = false, review = false) => <div className="request-details__wide request-details__notes">
    <dt>{title}</dt><dd>{notes || 'No notes recorded.'}<p className="muted">{review ? 'Reviewed' : 'Recorded'} · {personLine(person)} · {formatWhen(at) || 'Time not recorded'}</p>{unknown ? <p className="muted">This older record does not separate initial review from the final outcome. The notes and recorded metadata may refer to either stage.</p> : null}</dd>
  </div>
  return <>
    {legacy ? record('Existing recorded notes', req.review_notes, req.reviewer, req.reviewed_at, true) : req.reviewed_at || req.reviewer || req.review_notes
      ? record(req.status === 'rejected' ? 'Reason for declining' : 'Review notes', req.review_notes, req.reviewer, req.reviewed_at, false, true)
      : <div><dt>Review</dt><dd>No review recorded.</dd></div>}
    {req.status === 'fulfilled' ? record(isDisbursement(req) ? 'Payment release notes' : 'Closing notes', req.fulfilled_notes, req.fulfiller, req.fulfilled_at) : null}
    {req.status === 'cancelled' ? record('Cancellation notes', req.cancelled_notes, req.canceller, req.cancelled_at) : null}
  </>
}

export function RequestDetailPanel({ req, selectedId, user, busy, loading, error, onClose, onAction, onNew, returnTo, returnState, fresh = true, onRetry }) {
  return <section className="card sf-life__panel request-workspace__detail" id="request-workspace-detail" aria-label="Request details">
    <div className="request-workspace__heading">
      <h3 className="section-title">Request details</h3>
      {selectedId ? <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>Clear selection</button> : null}
    </div>
    <div className="request-workspace__body" role="region" aria-label="Request information" tabIndex={0}>
      {selectedId && !fresh ? <div className={error ? 'error' : 'hint'} role="status">{error ? `Latest request details unavailable. ${error}` : 'Checking the latest details. Actions unlock when this finishes.'}{onRetry && error ? <button type="button" className="btn-secondary" disabled={loading || busy} onClick={onRetry}>Retry request details</button> : null}</div> : null}
      {req ? <RequestDetails req={req} user={user} saving={busy || !fresh} onLink={(request) => onAction(request, 'link')} onNew={onNew} returnTo={returnTo} returnState={returnState} /> : selectedId ? loading ? <LifeSkeleton rows={3} label="Loading request" /> : <p className="muted" role="status">{error || 'This request is unavailable in your inbox or My requests.'}</p> : error ? <p className="muted" role="status">Load the requests before selecting a ticket to review.</p> : <LifeEmpty icon="requests">Select a request to read its full purpose, review notes, and next step.</LifeEmpty>}
    </div>
    {requestActionsFor(req, user).length ? <div className="request-workspace__actions"><RequestActions req={req} user={user} saving={busy} verifying={!fresh} onAction={onAction} /></div> : null}
  </section>
}

function matchesRequestCategory(doc, category) {
  if (category === 'budget') return doc.type === 'Approved Budget'
  if (category === 'disbursement') return doc.type === 'Disbursement Voucher'
  if (category === 'other') return String(doc.type).startsWith('Others:')
  return category === 'general'
}

function FolderSelector({ req, user, value, onChange, disabled }) {
  const { smartflow } = useAuth()
  const category = req.document_category
  const id = req.id
  const handlerOffice = Number(req.handler_office?.office_id)
  const municipal = user.role === 'admin' && handlerOffice !== Number(user.office_id)
  const [documents, setDocuments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [lookupId, setLookupId] = useState('')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const lookupSequence = useRef(0)
  useEffect(() => {
    let cancelled = false
    // oxlint-disable-next-line react/set-state-in-effect -- A new request needs its own current-office suggestions.
    setLoading(true)
    setError('')
    smartflow.officeDocuments(undefined, municipal ? { scope: 'municipal', current_office_id: handlerOffice } : {}).then((data) => {
      if (!cancelled) setDocuments(previous => {
        const current = (data.documents || []).filter(doc => matchesRequestCategory(doc, category))
        // A lookup may finish before the suggestions; retain that explicitly found folder.
        return [...current, ...previous.filter(doc => !current.some(row => row.id === doc.id))]
      })
    }).catch((e) => { if (!cancelled) setError(e.message || 'Could not load office folders.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [id, category, retry, municipal, handlerOffice, smartflow])
  useEffect(() => {
    const sequence = lookupSequence
    return () => { sequence.current++ }
  }, [id, category, handlerOffice, smartflow])

  async function lookup() {
    if (disabled || lookupBusy) return
    const trackingId = lookupId.trim().toUpperCase()
    if (!/^DOC-\d{4}-\d{6}$/.test(trackingId)) { setLookupError('Enter the complete tracking ID, for example DOC-2026-000001.'); return }
    const sequence = ++lookupSequence.current
    setLookupBusy(true)
    setLookupError('')
    onChange('')
    try {
      // This is only an authenticated exact read. The confirmed link still validates
      // category, handler origin/history, authority and the displayed request revision.
      const data = await smartflow.documentShow(trackingId)
      if (sequence !== lookupSequence.current) return
      const folder = data.document
      if (!folder || folder.id !== trackingId) throw new Error('The exact folder could not be verified. Try the complete tracking ID again.')
      if (isRestrictedFolder(folder)) throw new Error('This folder belongs to another office, so it cannot be linked.')
      if (!matchesRequestCategory(folder, category)) throw new Error('This folder does not match the request category.')
      setDocuments(previous => [...previous.filter(doc => doc.id !== folder.id), folder])
      onChange(folder.id)
    } catch (cause) {
      if (sequence === lookupSequence.current) setLookupError(cause.message || 'Could not look up this folder. Try again.')
    } finally {
      if (sequence === lookupSequence.current) setLookupBusy(false)
    }
  }

  return <div className="field request-link-field">
    <label className="field">Tracking ID, including folders already sent on
      <input value={lookupId} disabled={disabled || lookupBusy} onChange={event => setLookupId(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); lookup() } }} placeholder="DOC-2026-000001" autoComplete="off" />
    </label>
    <button type="button" className="btn-secondary" disabled={disabled || lookupBusy || !lookupId.trim()} onClick={lookup}>{lookupBusy ? 'Looking up…' : 'Find folder'}</button>
    {lookupError ? <div className="error" role="alert">{lookupError}</div> : null}
    <label htmlFor="request-folder">Folder to link</label>
    {loading ? <p className="muted" role="status">Loading matching folders…</p> : error ? <div className="error" role="alert">Current-office suggestions unavailable. {error} <button type="button" className="btn-ghost" disabled={disabled || lookupBusy} onClick={() => setRetry(value => value + 1)}>Try again</button></div> : null}
      <select id="request-folder" value={value} disabled={disabled || lookupBusy || !documents.length} onChange={(e) => onChange(e.target.value)}>
        <option value="">{documents.length ? 'Select a folder' : loading ? 'Loading matching folders…' : 'No matching folders loaded'}</option>
        {documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.id} · {doc.title}{doc.reference_no ? ` · ${doc.reference_no}` : ''}</option>)}
      </select>
      <p className="hint">Type the exact ID of a folder that already moved on if it is not in the suggestions. Linking verifies that the handling office registered or handled the folder. It does not move the folder or close this request.</p>
      {!loading && !documents.length ? <p className="hint">Register a folder only if it is already on your desk. Requests without a physical folder can be closed with notes.</p> : null}
  </div>
}

export default function RequestsPage() {
  const { user, smartflow } = useAuth()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const query = params.toString()
  const view = useMemo(() => requestViewFromSearch(query), [query])
  const { tab, filter: inboxFilter, q: search, page, id: selectedId } = view
  const desktop = useDesktopWorkspace()
  const revision = useLiveRefresh()
  const loadSequence = useRef(0)
  const mutation = useRef(false)
  const listKey = useMemo(() => JSON.stringify([user.id, user.office_id, tab, inboxFilter, search, page]), [user.id, user.office_id, tab, inboxFilter, search, page])
  const [listState, setListState] = useState(null)
  const listView = scopedReadView(listState, listKey)
  const inbox = listView.data?.inbox || []
  const outbox = listView.data?.outbox || []
  const listMeta = listView.data?.meta || { inbox: {}, outbox: {} }
  const error = listView.error
  const loading = !listView.data && listView.loading
  const updated = listView.updated
  const detailKey = useMemo(() => JSON.stringify([user.id, user.office_id, selectedId]), [user.id, user.office_id, selectedId])
  const [detailState, setDetailState] = useState(null)
  const detailView = scopedReadView(detailState, detailKey)
  const selected = detailView.data
  const detailFresh = Boolean(selected) && !detailView.loading && !detailView.error
  const [ok, setOk] = useState('')
  // Offered right after Accept so the handler's staff can go straight to registering the folder they hold.
  const [registerOfferId, setRegisterOfferId] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [createBusy, setCreateBusy] = useState(false)
  const creationView = useRef(null)
  const [dialog, setDialog] = useState(null)
  const [notes, setNotes] = useState('')
  const [relatedId, setRelatedId] = useState('')
  const [saving, setSaving] = useState(false)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [actionError, setActionError] = useState('')

  const categories = useMemo(
    () => documentRequestCategoriesForOffice(user.office_code),
    [user.office_code],
  )

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current
    setListState(previous => beginScopedRead(previous, listKey))
    try {
      const filters = { page, q: search, ...(inboxFilter === 'overdue' ? { overdue: 1 } : {}) }
      const status = ['active', 'past', 'pending'].includes(inboxFilter) ? inboxFilter : undefined
      const [inData, outData] = await Promise.all([
        smartflow.documentRequestsList('inbox', status, { ...filters, page: tab === 'inbox' ? page : 1 }),
        smartflow.documentRequestsList('outbox', status, { ...filters, page: tab === 'outbox' ? page : 1 }),
      ])
      if (sequence !== loadSequence.current) return
      setListState({ key: listKey, data: { inbox: inData.requests || [], outbox: outData.requests || [], meta: { inbox: inData, outbox: outData } }, updated: new Date(), error: '', loading: false })
    } catch (e) {
      if (sequence === loadSequence.current) setListState(previous => failScopedRead(previous, listKey, e instanceof ApiError ? e.message : 'Could not load requests'))
    }
  }, [page, search, inboxFilter, tab, listKey, smartflow])

  const detailSequence = useRef(0)
  const loadSelected = useCallback(async () => {
    const sequence = ++detailSequence.current
    if (!selectedId) return
    setDetailState(previous => beginScopedRead(previous, detailKey))
    try {
      const results = await Promise.all([
        smartflow.documentRequestsList('inbox', undefined, { id: selectedId }),
        smartflow.documentRequestsList('outbox', undefined, { id: selectedId }),
      ])
      if (sequence !== detailSequence.current) return
      const request = results.flatMap(data => data.requests || []).find(row => String(row.id) === selectedId) || null
      setDetailState({ key: detailKey, data: request, error: request ? '' : 'This request is unavailable in your inbox or My requests.', loading: false, updated: new Date() })
    } catch (e) {
      if (sequence === detailSequence.current) setDetailState(previous => failScopedRead(previous, detailKey, e instanceof ApiError ? e.message : 'Could not load this request.'))
    }
  }, [selectedId, detailKey, smartflow])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Remote refresh updates state after the response and preserves form input.
    if (!saving) load()
    const sequence = loadSequence
    return () => { sequence.current++ }
  }, [load, revision, saving, user.office_id, user.id])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Exact-ticket freshness is independent from list availability and must be checked before decisions.
    if (!saving) loadSelected()
    const sequence = detailSequence
    return () => { sequence.current++ }
  }, [loadSelected, revision, saving])

  const detailsBusy = saving || Boolean(dialog) || noticeOpen || showCreate
  const dialogUnchanged = dialog && detailFresh && dialog.req.id === selected.id && dialog.req.status === selected.status && dialog.req.revision === selected.revision
  const returnTo = requestReturnPath({ ...view })
  const creationReturnTo = validRequestPath(location.state?.requestCreationReturnTo)
  const returnState = creationReturnTo ? { requestCreationReturnTo: creationReturnTo } : undefined
  function updateView(changes) {
    setParams(requestViewParams({ ...view, ...changes }), { state: returnState })
  }
  function openDetails(req) { if (!saving && !dialog && !noticeOpen) { setOk(''); setRegisterOfferId(''); setDetailState({ key: JSON.stringify([user.id, user.office_id, String(req.id)]), data: req, loading: true, error: '', updated: null }); if (String(req.id) === selectedId) loadSelected(); else updateView({ id: req.id }) } }
  function closeDetails() { if (!saving) { setDetailState(null); updateView({ id: '' }) } }
  function changeTab(value) { if (!saving && !dialog && !noticeOpen) { setDetailState(null); updateView({ tab: value, page: 1, id: '' }) } }
  function changeInboxFilter(value) { if (!saving && !dialog && !noticeOpen) { setDetailState(null); updateView({ filter: value, page: 1, id: '' }) } }
  function createFromRequest() { creationView.current = view; closeDetails(); setShowCreate(true) }

  function openCreatedRequest(result) {
    const target = createdRequestNavigation(result, creationView.current || view)
    setShowCreate(false)
    setDialog(null)
    setActionError('')
    setDetailState(null)
    setRegisterOfferId('')
    setOk(`Request sent${result.request.request_code ? ` · ${result.request.request_code}` : ''}`)
    setParams(target.params, { state: target.state })
  }

  async function runUpdate(req, action, extra = {}) {
    if (mutation.current || !detailFresh || req.id !== selected.id) return
    mutation.current = true
    setOk('')
    setRegisterOfferId('')
    setSaving(true)
    setActionError('')
    try {
      const data = await smartflow.documentRequestUpdate({
        request_id: req.id,
        action,
        expected_status: req.status,
        ...(req.revision ? { expected_revision: req.revision } : {}),
        ...extra,
      })
      if (data.request) {
        setDetailState({ key: detailKey, data: data.request, error: '', loading: false, updated: new Date() })
      }
      // Status changes can remove a row or shift paging. Retain the confirmed ticket, then rebuild the list/counts from the server.
      setListState({ key: listKey, data: null, updated: null, loading: true, error: '' })
      // Match the status labels shown on the ticket ("Accepted", "Closed") instead of the API's "approved"/"fulfilled" wording.
      setOk(
        action === 'reject'
          ? 'Declined — also notify the requester by phone or memo'
          : action === 'approve' ? 'Request accepted'
            : action === 'fulfill' ? (isDisbursement(req) ? 'Payment release recorded' : 'Request closed')
              : data.message || 'Updated',
      )
      // Only staff of the handling office can register, and only when no folder is linked yet.
      const accepted = data.request || req
      if (action === 'approve' && offerRegisterAfterAccept(accepted, user, documentTypesForOffice(user.office_code))) {
        setRegisterOfferId(String(accepted.id))
      }
      setDialog(null)
      setNotes('')
      setRelatedId('')
      if (action === 'reject') setNoticeOpen(true)
      window.dispatchEvent(new Event('sf-refresh-requested'))
      await load()
      await loadSelected()
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : 'Could not update request')
      if (e instanceof ApiError && e.status === 409) {
        setDialog(null)
        await loadSelected()
        await load()
      }
    } finally {
      setSaving(false)
      mutation.current = false
    }
  }

  function openAction(req, action) {
    if (detailsBusy || !detailFresh) return
    setNotes('')
    setRelatedId(req.related_document_id || '')
    setActionError('')
    setDialog({ req, action })
  }

  async function confirmDialog() {
    if (!dialog || !dialogUnchanged) return
    const { req, action } = dialog
    if (action === 'reject' && !notes.trim()) {
      setActionError('Decline notes are required for the office record.')
      return
    }
    if (action === 'link' && !relatedId) { setActionError('Select a folder to link.'); return }
    await runUpdate(req, action, {
      ...(notes.trim() ? { review_notes: notes.trim() } : {}),
      // Accepting or cancelling never changes the folder link, so only link/close send it.
      ...(relatedId.trim() && (action === 'link' || action === 'fulfill') ? { related_document_id: relatedId.trim() } : {}),
    })
  }

  const rows = tab === 'inbox' ? inbox : outbox
  const meta = listMeta[tab]
  const total = meta.total ?? rows.length
  const currentPage = meta.page ?? page
  const pageSize = meta.page_size ?? 25
  const filterLabel = { active: 'Active requests', past: 'Past requests', overdue: 'Overdue active requests', pending: 'Pending review', all: 'All requests' }[inboxFilter]

  return (
    <div className={`sf-life requests-page requests-page--clear`}>
      <Overview
        title="Requests"
        actions={updated ? <span className="requests-updated">{error ? 'Last successful update' : 'Updated'} <time dateTime={updated.toISOString()}>{updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></span> : undefined}
      />
      {error ? <div className="error" role="alert">{updated ? 'Requests may be out of date. ' : 'Requests unavailable. '}{error} <button type="button" className="btn-ghost" disabled={saving} onClick={load}>Retry</button></div> : null}
      {actionError && !dialog ? <div className="error" role="alert">{actionError}</div> : null}
      {ok ? <div className="ok" role="status">{ok}
        {registerOfferId ? <> · <Link className="linkish" to={`/register?request_id=${registerOfferId}`}>Register folder</Link> <span className="muted">(optional — accepting does not move the folder)</span></> : null}
      </div> : null}
      {creationReturnTo ? <Link className="linkish" to={creationReturnTo} aria-disabled={detailsBusy} onClick={event => { if (detailsBusy) event.preventDefault() }}>← Back to previous request view</Link> : null}

      
      <div className="toolbar request-toolbar" role="group" aria-label="Request controls">
        <button type="button" className="btn sf-life__cta request-toolbar__create" aria-expanded={showCreate} aria-controls={showCreate ? 'request-create-form' : undefined} disabled={saving || Boolean(dialog) || noticeOpen} onClick={() => { if (!showCreate) creationView.current = view; setShowCreate(true) }}>
          New request
        </button>
        <div className="segmented" role="group" aria-label="Request views">
          <button type="button" className={tab === 'inbox' ? 'is-active' : ''} aria-pressed={tab === 'inbox'} disabled={detailsBusy} onClick={() => changeTab('inbox')}>Inbox</button>
          <button type="button" className={tab === 'outbox' ? 'is-active' : ''} aria-pressed={tab === 'outbox'} disabled={detailsBusy} onClick={() => changeTab('outbox')}>My requests</button>
        </div>
        <div className="segmented request-status-chips" role="group" aria-label="Request status">
          {[['active', 'Active'], ['overdue', 'Overdue'], ['pending', 'Pending'], ['past', 'Past'], ['all', 'All']].map(([value, label]) => <button key={value} type="button" className={inboxFilter === value ? 'is-active' : ''} aria-pressed={inboxFilter === value} disabled={detailsBusy} onClick={() => changeInboxFilter(value)}>{label}</button>)}
        </div>
      </div>
      <p className="request-view-explanation">{tab === 'inbox' ? `Inbox: requests for ${user.office_name || 'your office'}${user.office_code === 'TRE' ? ', including accepted DV requests for payment-release recording' : ''}.` : 'My requests: tickets you created and sent to another office.'} {inboxFilter === 'active' ? 'Active includes pending and accepted work.' : inboxFilter === 'past' ? 'Past includes closed, declined and cancelled tickets.' : inboxFilter === 'overdue' ? 'Pending and accepted requests past their required-by date.' : ''}</p>
      {search ? <p className="request-view-explanation">Showing requests that match "{search}". <button type="button" className="linkish" disabled={detailsBusy} onClick={() => updateView({ q: '', page: 1 })}>Clear search</button></p> : null}

      <Modal open={showCreate} title="New request" onClose={() => { if (!createBusy) setShowCreate(false) }}>
        {actionError ? <div className="error" role="alert">{actionError}</div> : null}
        <CreateRequestForm
          categories={categories}
          onDone={openCreatedRequest}
          onError={setActionError}
          onBusyChange={setCreateBusy}
          onCancel={() => { if (!createBusy) setShowCreate(false) }}
        />
      </Modal>

      <div className="request-workspace">
      <section className="card sf-life__panel request-workspace__list" aria-label={tab === 'inbox' ? 'Inbox requests' : 'My requests'}>
        <div className="request-workspace__list-heading"><h3 className="section-title">{filterLabel}</h3><span className="muted">{loading ? 'Loading…' : error && rows.length === 0 ? 'Unavailable' : `${total} ${total === 1 ? 'request' : 'requests'}`}</span></div>
        <div className="request-workspace__list-body" role="region" aria-label="Request results" tabIndex={0}>
        {loading ? <LifeSkeleton rows={3} label="Loading requests" /> : null}
        {!loading && !error && rows.length === 0 ? (
          <LifeEmpty icon="requests" tone="ok">
            {search ? 'No requests match this search in the selected view.' : inboxFilter === 'active' ? 'No active requests. Finished, declined and cancelled requests are available under Past requests.' : inboxFilter === 'past' ? 'No closed, declined or cancelled requests in this view.' : inboxFilter === 'overdue' ? 'No overdue active requests in this view.' : inboxFilter === 'pending' ? 'No requests awaiting review.' : tab === 'outbox' ? 'You have not created any requests yet.' : 'No requests for this office yet.'}
          </LifeEmpty>
        ) : null}
        {rows.map((req) => (
          <article key={req.id} className={`request-card${String(req.id) === selectedId ? ' is-selected' : ''}`}>
            <button type="button" className="request-card__open" disabled={saving || Boolean(dialog) || noticeOpen} aria-pressed={String(req.id) === selectedId} aria-controls={desktop ? 'request-workspace-detail' : undefined} onClick={() => openDetails(req)}>
            <span className="request-card__top">
              <span className="request-card__code">{req.request_code}</span>
              <span className="request-card__end">{req.is_overdue && daysLate(req.required_by) ? <span className="request-card__late">{daysLate(req.required_by)}d late</span> : null}<StatusPill tone={toneForStatus(req.status)}>{statusLabel(req.status, req.document_category)}</StatusPill></span>
            </span>
            <span className="request-card__summary">{req.purpose}</span>
            <span className="request-card__meta">
              <span>{tab === 'inbox' ? `From ${req.requester?.office_code || '—'}` : `To ${req.handler_office?.office_code || '—'}`}</span>
              <span>·</span>
              <span>{requestTypeLabel(req)}</span>
            </span>
            {requestNextStepCue(req, user) ? <span className="request-card__next">{requestNextStepCue(req, user)}</span> : null}
            {req.required_by ? <span className={`request-card__deadline${req.is_overdue ? ' is-overdue' : ''}`}>Due {req.required_by_display || req.required_by}{req.is_overdue ? ` · awaiting ${req.status === 'approved' ? 'completion' : 'review'}` : ''}</span> : null}
            {req.related_document_id ? <span className="request-card__linked">Linked: {req.related_document_id}</span> : null}
            </button>
          </article>
        ))}
        {total > pageSize ? <div className="row-btns" aria-label="Request pages">
          <button type="button" className="btn-secondary" disabled={detailsBusy || loading || currentPage <= 1} onClick={() => updateView({ page: currentPage - 1 })}>Previous</button>
          <span className="muted">Page {currentPage} of {Math.ceil(total / pageSize)}</span>
          <button type="button" className="btn-secondary" disabled={detailsBusy || loading || !meta.has_more} onClick={() => updateView({ page: currentPage + 1 })}>Next</button>
        </div> : null}
        </div>
      </section>
      {desktop ? <RequestDetailPanel req={selected} selectedId={selectedId} user={user} busy={detailsBusy} loading={detailView.loading} error={detailView.error} fresh={detailFresh} onRetry={loadSelected} onClose={closeDetails} onAction={openAction} onNew={createFromRequest} returnTo={returnTo} returnState={returnState} /> : null}
      </div>
      <p className="request-custody-note">A request is a written ask. Accepting or linking it does not receive, send or finish the paper folder.</p>

      <Modal open={!desktop && Boolean(selectedId) && !dialog && !noticeOpen && !showCreate} title="Request details" onClose={closeDetails}
        footer={requestActionsFor(selected, user).length ? <RequestActions req={selected} user={user} saving={detailsBusy} verifying={!detailFresh} onAction={openAction} /> : null}>
        {creationReturnTo ? <Link className="linkish" to={creationReturnTo} aria-disabled={saving} onClick={event => { if (saving) event.preventDefault() }}>← Back to previous request view</Link> : null}
        {actionError ? <div className="error" role="alert">{actionError}</div> : null}
        {!detailFresh ? <div className={detailView.error ? 'error' : 'hint'} role="status">{detailView.error || 'Checking the latest details. Actions unlock when this finishes.'}{detailView.error ? <button type="button" className="btn-secondary" disabled={detailView.loading || saving} onClick={loadSelected}>Retry request details</button> : null}</div> : null}
        {selected ? <RequestDetails req={selected} user={user} saving={detailsBusy || !detailFresh} onLink={(req) => openAction(req, 'link')}
          onNew={createFromRequest} returnTo={returnTo} returnState={returnState} /> : detailView.loading ? <LifeSkeleton rows={3} label="Loading request" /> : null}
      </Modal>

      <Modal
        open={!!dialog}
        title={dialog?.action === 'approve' ? 'Accept request' : dialog?.action === 'cancel' ? 'Cancel request' : dialog?.action === 'reject' ? 'Decline request' : dialog?.action === 'link' ? 'Link existing folder' : isDisbursement(dialog?.req) ? 'Mark payment released' : 'Close request'}
        onClose={() => { if (!saving) setDialog(null) }}
        footer={(
          <>
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setDialog(null)}>{dialog?.action === 'cancel' ? 'Keep request' : 'Cancel'}</button>
            <button type="button" className={dialog?.action === 'reject' || dialog?.action === 'cancel' ? 'btn-danger' : 'btn'} disabled={saving || !dialogUnchanged || (dialog?.action === 'link' && !relatedId)} onClick={confirmDialog}>
              {saving
                ? 'Saving…'
                : dialog?.action === 'approve'
                  ? 'Accept request'
                  : dialog?.action === 'cancel'
                    ? 'Cancel request'
                    : dialog?.action === 'reject'
                  ? 'Decline'
                  : dialog?.action === 'link'
                    ? 'Link folder'
                  : String(dialog?.req?.document_category || '').toLowerCase() === 'disbursement'
                    ? 'Mark payment released'
                    : 'Close request'}
            </button>
          </>
        )}
      >
        {actionError ? <div className="error" role="alert">{actionError}</div> : null}
        {!dialogUnchanged && !saving ? <p className="error" role="status">{detailView.loading ? 'Verifying this request. Wait before confirming.' : 'This request changed or could not be verified. Cancel and review the latest details before deciding.'}</p> : null}
        {dialog?.action === 'link' ? <FolderSelector key={dialog.req.id} req={dialog.req} user={user} value={relatedId} onChange={setRelatedId} disabled={saving || !dialogUnchanged} /> : null}
        {dialog?.action === 'approve' ? <p>Accepting records your office&apos;s review. It does not receive, send or complete the physical folder.</p> : null}
        {dialog?.action === 'cancel' ? <p>Cancelling closes this request for both offices and cannot be undone. It does not receive or send any folder.</p> : null}
        {dialog?.action === 'fulfill' ? <>
          <p>{isDisbursement(dialog.req) ? 'Confirm only after Treasury has actually released the payment.' : 'Confirm that the requested work is complete. Closing this request does not receive or send a folder.'}</p>
          {dialog.req.related_document_id ? <p className="hint">Linked folder: {dialog.req.related_document_id}</p> : <p className="hint">No folder linked. You can close it anyway. If a folder is involved, cancel and link or register it from Request details first.</p>}
        </> : null}
        {dialog?.action !== 'link' ? <div className="field">
          <label htmlFor="request-decision-notes">{dialog?.action === 'reject' ? 'Decline notes (required)' : dialog?.action === 'approve' ? 'Review notes (optional)' : dialog?.action === 'cancel' ? 'Cancellation notes (optional)' : 'Closing notes (optional)'}</label>
          <textarea id="request-decision-notes" rows={3} value={notes} disabled={saving} onChange={(e) => { setNotes(e.target.value); if (actionError) setActionError('') }} required={dialog?.action === 'reject'} />
        </div> : null}
        {dialog?.action === 'reject' ? (
          <p className="hint" style={{ margin: 0 }}>
            A separate notice (phone call or memo) to the requester is also required.
          </p>
        ) : null}
      </Modal>

      <Modal
        open={noticeOpen}
        title="Separate notice required"
        onClose={() => setNoticeOpen(false)}
        footer={(
          <button type="button" className="btn" onClick={() => setNoticeOpen(false)}>OK</button>
        )}
      >
        <p style={{ margin: 0 }}>
          Per Municipal Accountant practice, also inform the requester outside the app
          (phone call or memo). In-app status alone is not enough.
        </p>
      </Modal>
    </div>
  )
}

function CreateRequestForm({ categories, onDone, onError, onBusyChange, onCancel }) {
  const { user, smartflow } = useAuth()
  const [kind, setKind] = useState('access')
  const [category, setCategory] = useState(categories[0]?.value || 'budget')
  const [purpose, setPurpose] = useState('')
  const [requiredBy, setRequiredBy] = useState(todayPlus(7))
  const [offices, setOffices] = useState([])
  const [targetOfficeId, setTargetOfficeId] = useState('')
  const [loading, setLoading] = useState(false)
  const [officesLoading, setOfficesLoading] = useState(true)
  const [officesError, setOfficesError] = useState('')
  const [officesRetry, setOfficesRetry] = useState(0)
  const submitting = useRef(false)

  useEffect(() => {
    let cancelled = false
    smartflow.offices().then((d) => {
      if (!cancelled) setOffices((d.offices || []).filter((o) => Number(o.id) !== Number(user.office_id)))
    }).catch((e) => { if (!cancelled) setOfficesError(e.message || 'Could not load receiving offices.') })
      .finally(() => { if (!cancelled) setOfficesLoading(false) })
    return () => { cancelled = true }
  }, [user.office_id, officesRetry, smartflow])

  async function submit(e) {
    e.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setLoading(true)
    onBusyChange?.(true)
    onError('')
    try {
      const result = await smartflow.documentRequestCreate({
        request_kind: kind,
        document_category: kind === 'access' ? category : 'general',
        purpose: purpose.trim(),
        required_by: requiredBy,
        ...(kind === 'pull' || category === 'other'
          ? { target_office_id: Number(targetOfficeId) }
          : {}),
      })
      await onDone(result)
      window.dispatchEvent(new Event('sf-refresh-requested'))
    } catch (err) {
      onError(err.message || 'Could not create request')
    } finally {
      setLoading(false)
      onBusyChange?.(false)
      submitting.current = false
    }
  }

  return (
    <form className="form-card" id="request-create-form" onSubmit={submit}>
      <CreationRecovery kind="request" onRecovered={onDone} />
      <div className="form-grid">
        <div className="field">
          <label htmlFor="request-kind">Kind</label>
          <select id="request-kind" value={kind} disabled={loading} onChange={(e) => setKind(e.target.value)}>
            <option value="access">By document type</option>
            <option value="pull">From office (pull)</option>
          </select>
        </div>
        {kind === 'access' ? (
          <div className="field">
            <label htmlFor="request-category">Document type</label>
            {categories.length === 0 ? (
              <p className="muted">No access types for your office — use From office instead.</p>
            ) : (
              <select id="request-category" value={category} disabled={loading} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            )}
          </div>
        ) : null}
        {kind === 'pull' || category === 'other' ? (
          <div className="field">
            <label htmlFor="request-target-office">Target office</label>
            <select id="request-target-office" value={targetOfficeId} disabled={loading || officesLoading || Boolean(officesError)} onChange={(e) => setTargetOfficeId(e.target.value)} required>
              <option value="">Select office</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.code})</option>)}
            </select>
            {officesLoading ? <p className="muted" role="status">Loading offices…</p> : null}
            {officesError ? <div className="error" role="alert">{officesError} <button type="button" className="btn-ghost" onClick={() => { setOfficesLoading(true); setOfficesError(''); setOfficesRetry((value) => value + 1) }}>Try again</button></div> : null}
          </div>
        ) : null}
      </div>
      <div className="field">
        <label htmlFor="request-purpose">Purpose</label>
        <textarea id="request-purpose" value={purpose} disabled={loading} onChange={(e) => setPurpose(e.target.value)} required rows={3} />
      </div>
      <div className="field">
        <label htmlFor="request-required-by">Due date</label>
        <div className="request-date-row">
          <input id="request-required-by" type="date" value={requiredBy} min={todayPlus(0)} disabled={loading} onChange={(e) => setRequiredBy(e.target.value)} required />
          <div className="request-quick-dates" role="group" aria-label="Quick dates">
            <button type="button" className="btn-secondary" disabled={loading} onClick={() => setRequiredBy(todayPlus(1))}>Tomorrow</button>
            <button type="button" className="btn-secondary" disabled={loading} onClick={() => setRequiredBy(todayPlus(7))}>In 1 week</button>
          </div>
        </div>
      </div>
      <button className="btn" type="submit" disabled={loading || (kind === 'access' && categories.length === 0) || ((kind === 'pull' || category === 'other') && (!targetOfficeId || officesLoading || Boolean(officesError)))}>
        {loading ? 'Sending…' : 'Send request'}
      </button>
    </form>
  )
}
