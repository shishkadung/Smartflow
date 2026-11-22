import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import DocumentQr from '../components/DocumentQr.jsx'
import DocumentSummary from '../components/DocumentSummary.jsx'
import { emptyInventory, FolderInventoryEditor, readInventory } from '../components/FolderContents.jsx'
import FolderChecklists from '../components/FolderChecklists.jsx'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { documentTypesForOffice, OTHER_DOCUMENT_TYPE } from '../tracking.js'
import { folderTypeForRequest, requestsWaitingForFolder } from '../register-waiting.js'
import { draftIsDirty, registrationDraftKey, useRegistrationDraft } from '../registration-draft.js'
import { LifeEmpty, LifeSkeleton, Modal, Overview } from '../components/ui.jsx'
import CreationRecovery from '../components/CreationRecovery.jsx'
import { SfIcon } from '../icons.jsx'

const OFFICE_TIPS = {
  ENG: 'Register your Disbursement Voucher (DV) folder here. If you need a file from Budget, send a request in Requests. When it arrives, receive it with Scan. Do not register it again.',
  BUD: 'After you approve a budget request, register the Approved Budget here. Send it to any office that needs it, and file it when its last office is done.',
  HR: 'Payroll folders are not registered in this pilot. Accounting prepares payroll; HR supports it with the plantilla.',
  ACC: 'Accounting does not start project DVs. Register a DV only if it reached you without a QR label. A budget from the Budget Office is received with Scan, not registered. After you check the papers, send the folder to Treasury.',
  TRE: 'Receive the folder from Accounting, then send it to the Mayor. When the Mayor returns it, receive it again and release the check.',
  MAY: 'Receive the folder when Treasury brings the DV. After you sign, send it back to Treasury.',
}

function officeTip(code) {
  return OFFICE_TIPS[String(code || '').toUpperCase()]
    || 'The folder must be on your desk. To ask another office for a file, send a request in Requests first.'
}

function shortQrExpiry(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function RegisterPage() {
  const { user, smartflow, openPrintableLabel } = useAuth()
  const [params, setParams] = useSearchParams()
  const requestId = params.get('request_id') || ''
  const types = useMemo(() => documentTypesForOffice(user.office_code), [user.office_code])

  const [title, setTitle] = useState('')
  const [inventory, setInventory] = useState(emptyInventory)
  const [type, setType] = useState(types[0] || '')
  const [otherName, setOtherName] = useState('')
  const [comment, setComment] = useState('')
  const [reference, setReference] = useState('')
  const [payee, setPayee] = useState('')
  const [fundSource, setFundSource] = useState('')
  const [receivedFrom, setReceivedFrom] = useState('')
  const [offices, setOffices] = useState([])
  const [officeError, setOfficeError] = useState('')
  const [officeRetry, setOfficeRetry] = useState(0)
  const [dueDate, setDueDate] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [created, setCreated] = useState(null)
  const [copyNote, setCopyNote] = useState('')
  const [printing, setPrinting] = useState(false)
  const [dupMatches, setDupMatches] = useState(null)
  const [requestState, setRequestState] = useState({ id: '', request: null, error: '', loading: false })
  const [requestRetry, setRequestRetry] = useState(0)
  // Accepted requests this office can answer by registering a folder it already holds (no request_id in the URL).
  const [waiting, setWaiting] = useState({ requests: [], status: 'idle', total: 0 })
  const [waitingRetry, setWaitingRetry] = useState(0)
  const validRequestId = /^[1-9]\d*$/.test(requestId)
  const linkedRequest = requestState.id === requestId ? requestState.request : null
  const requestLoading = validRequestId && (requestState.id !== requestId || requestState.loading)
  const requestError = requestId && !validRequestId
    ? 'This request link is invalid. Open the request and choose Register folder again.'
    : requestState.id === requestId ? requestState.error : ''

  useEffect(() => {
    let cancelled = false
    if (!requestId || !validRequestId) return
    smartflow.documentRequestsList('inbox', 'approved', { id: requestId }).then((data) => {
      if (cancelled) return
      const req = (data.requests || []).find((row) => String(row.id) === requestId)
      if (req?.status !== 'approved') throw new Error('The request must still be accepted before registering its folder.')
      if (!req || Number(req.handler_office?.office_id) !== Number(user.office_id)) {
        throw new Error('Only the handling office can register a folder for this accepted request.')
      }
      if (req.related_document_id) throw new Error(`This request already links to ${req.related_document_id}. Open that folder instead of registering another.`)
      const suggestedType = req.document_category === 'budget' ? 'Approved Budget'
        : req.document_category === 'disbursement' ? 'Disbursement Voucher' : OTHER_DOCUMENT_TYPE
      if (!types.includes(suggestedType)) throw new Error('Your office cannot register the document type for this request. Select an existing folder from Request details instead.')
      setRequestState({ id: requestId, request: req, error: '', loading: false })
      setTitle(String(req.purpose || '').slice(0, 200))
      setComment(`For ${req.request_code}: ${req.purpose || ''}`)
      setType(suggestedType)
    }).catch((e) => { if (!cancelled) setRequestState({ id: requestId, request: null, error: e.message || 'Could not load this request.', loading: false }) })
    return () => { cancelled = true }
  }, [requestId, validRequestId, requestRetry, types, user.office_id, smartflow])

  useEffect(() => {
    if (requestId || user.role !== 'staff' || !types.length) return
    let cancelled = false
    smartflow.documentRequestsList('inbox', 'approved', { page_size: 100 }).then((data) => {
      if (cancelled) return
      const list = requestsWaitingForFolder(data.requests, user.office_id, types)
      setWaiting({ requests: list, status: 'ready', total: list.length, partial: Boolean(data.has_more) })
    }).catch(() => { if (!cancelled) setWaiting({ requests: [], status: 'error', total: 0 }) })
    return () => { cancelled = true }
  }, [requestId, user.role, user.office_id, types, waitingRetry, smartflow])

  const isDv = type === 'Disbursement Voucher'
  const isCollectionReceipt = type === 'Collection Receipt'
  const needsReference = isDv || type === 'Approved Budget' || isCollectionReceipt
  const needsReceivedFrom = isDv && String(user.office_code || '').toUpperCase() === 'ACC'

  useEffect(() => {
    if (!needsReceivedFrom || offices.length) return
    smartflow.offices()
      .then((d) => { setOffices((d.offices || []).filter((o) => o.id !== user.office_id)); setOfficeError('') })
      .catch((e) => setOfficeError(e.message || 'Could not load sender offices.'))
  }, [needsReceivedFrom, offices.length, user.office_id, officeRetry, smartflow])

  const draftValues = { title, otherName, comment, reference, payee, fundSource, receivedFrom, dueDate, type, inventory }
  const formDirty = draftIsDirty(draftValues, types[0] || '')
  // A half-filled form is kept in this browser; with a linked request it waits until the request has loaded.
  const draft = useRegistrationDraft({
    storageKey: registrationDraftKey(user, requestId),
    enabled: user.role === 'staff' && types.length > 0 && (!requestId || Boolean(linkedRequest)),
    overwrite: Boolean(requestId),
    values: draftValues,
    firstType: types[0] || '',
    types,
    created,
    apply: (next) => {
      setTitle(next.title); setOtherName(next.otherName); setComment(next.comment); setReference(next.reference)
      setPayee(next.payee); setFundSource(next.fundSource); setReceivedFrom(next.receivedFrom); setDueDate(next.dueDate)
      setType(next.type); setInventory(next.inventory)
    },
  })

  function clearForm() {
    setInventory(emptyInventory())
    setTitle('')
    setOtherName('')
    setComment('')
    setReference('')
    setPayee('')
    setFundSource('')
    setReceivedFrom('')
    setDueDate('')
    setType(linkedRequest?.document_category === 'budget' ? 'Approved Budget' : linkedRequest?.document_category === 'disbursement' ? 'Disbursement Voucher' : linkedRequest ? OTHER_DOCUMENT_TYPE : types[0] || '')
    setError('')
  }

  function registerAnother() {
    setCreated(null)
    setCopyNote('')
    setParams({})
    clearForm()
    setType(types[0] || '')
  }

  async function copyText(text, note) {
    try {
      await navigator.clipboard.writeText(text)
      setCopyNote(note)
    } catch {
      setCopyNote('Could not copy. Select the text and copy it manually.')
    }
  }

  async function createFolder() {
    const savedType = type === OTHER_DOCUMENT_TYPE ? `Others: ${otherName.trim()}` : type
    const data = await smartflow.createDocument({
      title: title.trim(),
      folder_inventory: readInventory(inventory),
      type: savedType,
      origin_office_id: user.office_id,
      description: comment.trim() || undefined,
      reference_no: reference.trim() || undefined,
      payee: payee.trim() || undefined,
      fund_source: fundSource.trim() || undefined,
      received_from_office_id: needsReceivedFrom ? Number(receivedFrom) : undefined,
      due_at: dueDate || undefined,
      ...(linkedRequest ? { request_id: linkedRequest.id } : {}),
    })
    setCreated(data.document)
  }

  async function onSubmit(e) {
    e.preventDefault()
    setError('')
    if (requestId && (!linkedRequest || requestLoading)) {
      setError('Load the accepted request before registering its folder.')
      return
    }
    if (title.trim().length < 3 || title.trim().length > 200) {
      setError('Use 3 to 200 characters for the document title.')
      return
    }
    if (!type) {
      setError('Choose a document type.')
      return
    }
    if (type === OTHER_DOCUMENT_TYPE && otherName.trim().length < 3) {
      setError('Name the folder under Others (at least 3 characters).')
      return
    }
    if (needsReference && !reference.trim()) {
      setError('Enter the reference number from the logbook.')
      return
    }
    if (isDv && (!payee.trim() || !fundSource.trim())) {
      setError('Payee and fund source are required for a Disbursement Voucher.')
      return
    }
    if (needsReceivedFrom && !receivedFrom) {
      setError('Choose the office that sent this DV folder to Accounting.')
      return
    }

    try { readInventory(inventory) } catch (err) { setError(err.message); return }
    setLoading(true)
    try {
      const ref = reference.trim()
      if (ref) {
        try {
          const found = await smartflow.findByReference(ref)
          const matches = found.matches || []
          if (matches.length) {
            setDupMatches(matches)
            setLoading(false)
            return
          }
        } catch {
          // Same as mobile: a lookup failure does not block registration.
        }
      }
      await createFolder()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not register')
    } finally {
      setLoading(false)
    }
  }

  async function registerAnyway() {
    setDupMatches(null)
    setError('')
    setLoading(true)
    try {
      await createFolder()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not register')
    } finally {
      setLoading(false)
    }
  }

  if (user.role !== 'staff') {
    return <div className="sf-life register-page">
      <Overview title="Register" body="Office staff register physical folders held by their office." />
      <div className="card sf-life__panel"><p>Heads and administrators monitor custody. Use Documents to review folders and their history.</p><Link className="btn-secondary" to="/documents">Open Documents</Link></div>
    </div>
  }

  if (types.length === 0) {
    return (
      <div className="sf-life register-page">
        <Overview title="Register" />
        <div className="card sf-life__panel">
          <LifeEmpty icon="register">
            No document types for your office. Pilot offices only — ENG, BUD, ACC, TRE, and MAY.
          </LifeEmpty>
          <p className="muted">{officeTip(user.office_code)}</p>
        </div>
      </div>
    )
  }

  if (requestId && !created && (requestLoading || !linkedRequest)) {
    return <div className="sf-life register-page">
      <Overview title="Register folder for request" body="The folder must already be on your desk." />
      <div className="card sf-life__panel">
        {requestLoading ? <LifeSkeleton rows={3} label="Loading accepted request" /> : <>
          <p className="error" role="alert">{requestError || 'Could not load this request.'}</p>
          {validRequestId ? <button type="button" className="btn-secondary" onClick={() => { setRequestState((state) => ({ ...state, loading: true })); setRequestRetry((value) => value + 1) }}>Try again</button> : null}
        </>}
        <Link className="btn-ghost" to={`/requests?id=${encodeURIComponent(requestId)}`}>Back to request</Link>
      </div>
    </div>
  }

  if (created) {
    const id = created.id || ''
    const qrPayload = (created.qr_payload || '').trim() || id
    const initialIn = created.initial_in_recorded === true
    const statusLine = initialIn
      ? `Done. This folder is now recorded as received at ${user.office_name}. You do not need to scan it again.`
      : `Folder saved. Open the folder to check where it is before you send it on.`
    // Creation recovery can replay after later handoffs; show registration evidence, not inferred current custody.
    const registrationSummary = {
      id, title: created.title, type: created.type, reference_no: created.reference_no,
      origin_office_name: user.office_name, due_at_display: created.due_at_display,
      folder_inventory: created.folder_inventory, contents_status: created.contents_status,
    }

    return (
      <div className="sf-life register-page">
        <Overview title="Folder registered" body={statusLine} />
        <div className="register-layout">
          <div className="card sf-life__panel register-success">
            <DocumentSummary document={registrationSummary} />
            {linkedRequest ? <p className="ok">Linked to {linkedRequest.request_code}. The request remains accepted until its work is complete.</p> : null}
            <div className="register-success__actions">
            <Link className="btn as-link" to={`/documents?id=${encodeURIComponent(id)}`}>Open folder</Link>
            <button className="btn-secondary" type="button" onClick={registerAnother}>
              Register another folder
            </button>
            {linkedRequest ? <Link className="btn-secondary" to={`/requests?id=${linkedRequest.id}`}>Open linked request</Link> : null}
            </div>
            <details className="register-guidance"><summary>How to send this folder to the next office</summary><ol className="register-steps"><li>Open the folder in SmartFlow</li><li>Press Send this folder and choose the office it is going to</li><li>That office presses Receive when the folder arrives</li></ol></details>
            <div className="register-success__links">
              <button type="button" className="btn-ghost" onClick={() => copyText(id, 'Tracking ID copied')}>Copy ID</button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => copyText(smartflow.documentUrl(id), 'Document link copied. Sign in to SmartFlow to open it.')}
              >
                Copy document link
              </button>
              <Link className="btn-ghost" to="/">Back to Dashboard</Link>
            </div>
            {copyNote ? <p className="ok">{copyNote}</p> : null}
            {error ? <p className="error" role="alert">{error}</p> : null}
          </div>
          <div className="card sf-life__panel register-qr register-qr--ready">
            <h3 className="section-title">Folder label</h3>
            <div className="qr-box qr-box--ready">
              <DocumentQr id={id} payload={qrPayload} showId={false} />
            </div>
            {created.qr_expires_at ? (
              <p className="muted">Signed label · valid until {shortQrExpiry(created.qr_expires_at)}</p>
            ) : null}
            <button className="btn" type="button" disabled={printing} onClick={async () => {
              setPrinting(true)
              setError('')
              try { await openPrintableLabel(id) } catch (err) { setError(err.message || 'Could not open the printable label.') }
              finally { setPrinting(false) }
            }}>{printing ? 'Preparing label…' : 'Print / Save QR label'}</button>
          </div>
        </div>
      </div>
    )
  }

  // What the Register button still needs. The server and the submit handler keep checking the same rules.
  const folderReady = title.trim().length >= 3 && (type !== OTHER_DOCUMENT_TYPE || otherName.trim().length >= 3)
  const logbookReady = (!needsReference || Boolean(reference.trim())) && (!isDv || (Boolean(payee.trim()) && Boolean(fundSource.trim()))) && (!needsReceivedFrom || Boolean(receivedFrom))
  const readiness = [
    { key: 'title', label: 'Folder title', done: title.trim().length >= 3 },
    ...(type === OTHER_DOCUMENT_TYPE ? [{ key: 'other', label: 'Name of the folder type', done: otherName.trim().length >= 3 }] : []),
    ...(needsReceivedFrom ? [{ key: 'from', label: 'Office that sent it', done: Boolean(receivedFrom) }] : []),
    ...(needsReference ? [{ key: 'ref', label: isCollectionReceipt ? 'Receipt no.' : 'Reference / DV no.', done: Boolean(reference.trim()) }] : []),
    ...(isDv ? [{ key: 'payee', label: 'Payee', done: Boolean(payee.trim()) }, { key: 'fund', label: 'Fund source', done: Boolean(fundSource.trim()) }] : []),
  ]
  const missingCount = readiness.filter((item) => !item.done).length
  return (
    <div className="sf-life register-page">
      <Overview
        title="Register folder"
      />
      <CreationRecovery kind="document" onRecovered={(data) => { setCreated(data.document); setError('') }} />
      {linkedRequest ? <div className="request-next-step"><h4>For {linkedRequest.request_code}</h4><p>{linkedRequest.purpose}</p><p className="hint">Register the folder already on your desk. Its QR and this request will be linked together. The request stays Accepted until it is closed in Requests.</p><Link to={`/requests?id=${linkedRequest.id}`}>Back to request</Link></div> : null}
      {!requestId && user.role === 'staff' && waiting.status === 'error' ? <p className="muted register-waiting__note" role="status">
        Could not check accepted requests for this office. <button type="button" className="btn-ghost" onClick={() => { setWaiting((state) => ({ ...state, status: 'idle' })); setWaitingRetry((value) => value + 1) }}>Try again</button></p> : null}
      {!requestId && user.role === 'staff' && waiting.status === 'ready' && waiting.requests.length ? <section className="card sf-life__panel register-waiting" aria-label="Accepted requests waiting for a folder">
        <h3 className="section-title">Accepted requests waiting for a folder</h3>
        <p className="muted register-waiting__note">Your office accepted these. If you already hold the folder, register it here to link it to the request. Registering is optional. The request stays Accepted until it is closed in Requests.</p>
        <ul className="register-waiting__list">
          {waiting.requests.slice(0, 5).map((request) => <li key={request.id}>
            <div>
              <strong>{request.request_code}</strong> · {folderTypeForRequest(request)}
              <p className="register-waiting__purpose">{request.purpose}</p>
              {request.required_by ? <span className={request.is_overdue ? 'error' : 'muted'}>Due {request.required_by_display || request.required_by}{request.is_overdue ? ' · overdue' : ''}</span> : null}
            </div>
            <Link className="btn-secondary" to={`/register?request_id=${encodeURIComponent(request.id)}`}>Register for this request</Link>
          </li>)}
        </ul>
        {waiting.requests.length > 5 || waiting.partial ? <p className="muted register-waiting__note">Showing {Math.min(5, waiting.requests.length)} of {waiting.requests.length}{waiting.partial ? '+' : ''}. <Link to="/requests">Open Requests</Link> for the rest.</p> : null}
      </section> : null}
      <div className="register-layout register-layout--entry">
        <aside className="card sf-life__panel register-guidance-panel register-ready" aria-label="Ready to register">
          <h3 className="section-title">Ready to register?</h3>
          <ul className="register-ready__list" aria-label="What is still needed">
            {readiness.map((item) => <li key={item.key} className={item.done ? 'is-done' : ''}><SfIcon name={item.done ? 'check' : 'pending'} size={18} /><span>{item.label}<span className="sr-only">{item.done ? ' done' : ' still needed'}</span></span></li>)}
          </ul>
          <button className="btn register-ready__button" type="submit" form="register-form" disabled={loading || title.trim().length < 3 || (requestId && !linkedRequest)}>
            {loading ? 'Registering…' : 'Register folder'}
          </button>
          {!loading && missingCount > 0 ? <p className="muted register-submit-hint">{missingCount === 1 ? '1 thing is still needed.' : `${missingCount} things are still needed.`}</p> : null}
          {formDirty && !loading ? <button className="btn-ghost" type="button" onClick={clearForm}>Clear form</button> : null}
          <p className="muted register-ready__note">Press Register. This records the folder as received at your office and gives it a tracking ID and QR label.</p>
          <p className="muted register-ready__note">{isCollectionReceipt ? 'Register the collection receipt Treasury is holding, then send it to Accounting for the journal.' : officeTip(user.office_code)}</p>
          <p className="register-guidance-note">Already has a SmartFlow label? <Link to="/scan">Open Scan</Link>. Another office holds it? <Link to="/requests">Create a request</Link>.</p>
        </aside>
        <form id="register-form" className="form-card sf-life__panel register-steps-form" onSubmit={onSubmit}>
          <div className="finishing-form-intro"><h3 className="section-title">Folder on your desk</h3><p className="muted">The folder must already be at your office.</p></div>
          {draft.note ? <p className="muted register-draft-note" role={draft.alert ? 'status' : undefined}>{draft.note}</p> : null}
          {error ? <div className="error" role="alert">{error}</div> : null}
          {needsReceivedFrom && officeError ? <div className="error" role="alert">{officeError}<button type="button" className="btn-secondary" onClick={() => { setOfficeError(''); setOfficeRetry(value => value + 1) }}>Retry sender offices</button></div> : null}
          <fieldset className={`finishing-form-section register-step${folderReady ? ' is-done' : ''}`}>
          <legend>Folder</legend>
          <div className="form-grid">
            <div className="profile-readonly__row register-office-context" role="group" aria-labelledby="register-origin-label">
              <span id="register-origin-label"><SfIcon name="lock" size={16} />Registering office</span>
              <strong>{user.office_name} ({user.office_code})</strong>
            </div>
            <div className="field">
              <label htmlFor="register-title">Folder title</label>
              <input
                id="register-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                minLength={3}
                maxLength={200}
                placeholder="e.g. Disbursement Voucher - Road Repair Phase 1"
              />
            </div>
            <div className="field">
              <label htmlFor="register-type">Document type</label>
              {types.length === 1 ? (
                <input id="register-type" value={types[0]} readOnly />
              ) : (
                <select id="register-type" value={type} disabled={loading || Boolean(linkedRequest)} onChange={(e) => setType(e.target.value)}>
                  {types.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              )}
            </div>
            {type === OTHER_DOCUMENT_TYPE ? (
              <div className="field">
                <label htmlFor="register-other-name">Name of other folder type</label>
                <input
                  id="register-other-name"
                  value={otherName}
                  onChange={(e) => setOtherName(e.target.value)}
                  required
                  minLength={3}
                  placeholder="What is this folder?"
                />
              </div>
            ) : null}
          </div>
          </fieldset>
          <fieldset className={`finishing-form-section register-step${logbookReady ? ' is-done' : ''}`}>
            <legend>Logbook details</legend>
            <p className="muted finishing-section-lead">
              {isDv
                ? 'Copy these from your office logbook. For a DV, all three are required: reference number, payee and fund source.'
                : needsReference
                  ? 'Copy these from your office logbook. The reference number is required. Payee and fund source are optional.'
                  : 'Copy these from your office logbook if you have them. They are optional.'}
            </p>
            <div className="form-grid">
            {needsReceivedFrom ? (
              <div className="field">
                <label htmlFor="register-received-from">Which office sent you this folder? (required)</label>
                <select id="register-received-from" value={receivedFrom} onChange={(e) => setReceivedFrom(e.target.value)} required>
                  <option value="">Choose an office</option>
                  {offices.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.code})</option>)}
                </select>
                <p className="muted profile-readonly__hint">
                  Use this only for a DV that reached you without a QR label.
                </p>
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="register-reference">{isCollectionReceipt ? 'Receipt no.' : 'Reference / DV no.'}{needsReference ? ' (required)' : ''}</label>
              <input
                id="register-reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="LGU reference number"
                required={needsReference}
              />
            </div>
            <div className="field">
              <label htmlFor="register-payee">Payee{isDv ? ' (required)' : ''}</label>
              <input id="register-payee" value={payee} onChange={(e) => setPayee(e.target.value)} required={isDv} />
            </div>
            <div className="field">
              <label htmlFor="register-fund-source">Fund source{isDv ? ' (required)' : ''}</label>
              <input
                id="register-fund-source"
                value={fundSource}
                onChange={(e) => setFundSource(e.target.value)}
                placeholder="e.g. General Fund"
                required={isDv}
              />
            </div>
          </div>
          </fieldset>
          <FolderChecklists type={type} inventory={inventory} onApply={setInventory} disabled={loading} />
          <FolderInventoryEditor value={inventory} onChange={setInventory} disabled={loading} />
          {/* Optional fields start closed so the required ones are all a clerk sees; a filled value keeps them open. */}
          <details className="finishing-form-section register-more" open={Boolean(comment.trim() || dueDate)}>
            <summary>More details (optional): comment and due date</summary>
            <div className="form-grid">
            <div className="field">
              <label htmlFor="register-comment">Comment (optional)</label>
              <textarea id="register-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder="Notes for the next office or for your logbook" />
            </div>
            <div className="field">
              <label htmlFor="register-due-date">Due date (optional)</label>
              <input
                id="register-due-date"
                type="date"
                value={dueDate}
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setDueDate(e.target.value)}
              />
              <p className="muted profile-readonly__hint">Choose a date, or leave it empty to use your office’s usual time limit.</p>
            </div>
          </div>
          </details>
        </form>
      </div>

      <Modal
        open={Boolean(dupMatches)}
        title="Reference already used"
        onClose={() => setDupMatches(null)}
        footer={(
          <div className="row-btns">
            <button type="button" className="btn-secondary" onClick={() => setDupMatches(null)}>Cancel</button>
            <button type="button" className="btn" onClick={registerAnyway} disabled={loading}>
              {loading ? 'Registering…' : 'Register anyway'}
            </button>
          </div>
        )}
      >
        <p className="muted">
          “{reference.trim()}” was used by {dupMatches?.length === 1 ? 'this document' : 'these documents'}:
        </p>
        <ul className="register-dupes">
          {(dupMatches || []).map((m) => (
            <li key={m.id}>{m.id} · {m.type} · {m.origin_office_code}</li>
          ))}
        </ul>
        <p className="muted">Register a new tracking ID anyway, or cancel and verify first.</p>
      </Modal>
    </div>
  )
}
