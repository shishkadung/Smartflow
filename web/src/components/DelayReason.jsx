import { useId, useState } from 'react'

import { useAuth } from '../auth.jsx'
import { formatWhen } from '../tracking.js'
import { Modal } from './ui.jsx'

/**
 * Why a folder is delayed. Staff of the responsible office pick a listed reason; every statement stays in the history.
 * It records no handoff and changes no custody state.
 */
export default function DelayReason({ document: doc, disabled = false, onRecorded }) {
  const { smartflow } = useAuth()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reasons = Array.isArray(doc.delay_reasons) ? doc.delay_reasons : []
  const options = Object.entries(doc.delay_reason_options || {})
  const eligible = doc.can_record_delay_reason === true && doc.is_overdue === true
  const needsNote = code === 'other'
  const ready = code && (!needsNote || note.trim().length >= 5)

  async function submit() {
    if (busy || disabled || !eligible || !ready) return
    setBusy(true); setError('')
    try {
      const result = await smartflow.recordDelayReason({ document_id: doc.id, expected_movement_id: doc.last_movement_id, reason_code: code, note: note.trim() })
      setOpen(false)
      await onRecorded(result)
    } catch (e) { setError(e.message || 'Could not record the delay reason.') } finally { setBusy(false) }
  }

  return <DelayReasonPanel doc={doc} reasons={reasons} options={options} eligible={eligible} disabled={disabled} busy={busy} open={open} code={code} note={note} needsNote={needsNote} ready={ready} error={error} id={id}
    onOpen={() => { setCode(''); setNote(''); setError(''); setOpen(true) }} onClose={() => { if (!busy) setOpen(false) }} onCode={setCode} onNote={setNote} onSubmit={submit} />
}

/** The visible part, free of hooks so it can be checked on its own. */
export function DelayReasonPanel({ doc, reasons, options, eligible, disabled, busy, open, code, note, needsNote, ready, error, id, onOpen, onClose, onCode, onNote, onSubmit }) {
  if (!reasons.length && !eligible) return null
  return <section className="delay-reason" aria-label="Delay reasons">
    <h3 className="section-title">Why it is delayed</h3>
    {reasons.length ? <ul className="delay-reason__list">{[...reasons].reverse().map(item => <li key={item.id}>
      <strong>{item.reason_label}</strong>{item.note ? <span> · {item.note}</span> : null}
      <span className="muted"> · {item.office_name} · {item.recorded_by_name} · {formatWhen(item.recorded_at)}</span>
    </li>)}</ul> : <p className="muted">No reason has been recorded yet.</p>}
    {eligible ? <button type="button" className="btn-secondary" disabled={disabled || busy} onClick={onOpen}>Record why it is delayed</button> : null}
    <Modal open={open} title="Why is this folder delayed?" onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className="btn" disabled={busy || disabled || !ready} onClick={onSubmit}>{busy ? 'Saving…' : 'Save reason'}</button>
    </>}>
      <p><strong>{doc.id}</strong> · This records the reason only. It does not receive or send the folder.</p>
      {error ? <div className="error" role="alert">{error}</div> : null}
      <div className="field"><label htmlFor={`${id}-code`}>Main reason</label><select id={`${id}-code`} value={code} disabled={busy} onChange={event => onCode(event.target.value)}><option value="">Choose a reason</option>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <div className="field"><label htmlFor={`${id}-note`}>{needsNote ? 'Describe the reason' : 'Note (optional)'}</label><textarea id={`${id}-note`} rows={3} maxLength={500} value={note} disabled={busy} onChange={event => onNote(event.target.value)} /></div>
    </Modal>
  </section>
}

/**
 * An overdue folder needs a reason on record before this office sends it on.
 * Only the office that can record one is asked, and only once for the movement it is holding.
 */
export function needsDelayReasonBeforeSend(doc) {
  if (!doc || doc.can_record_delay_reason !== true || doc.is_overdue !== true) return false
  const reasons = Array.isArray(doc.delay_reasons) ? doc.delay_reasons : []
  return !reasons.some(item => Number(item.movement_id) === Number(doc.last_movement_id))
}

/** An overdue folder needs this office's reason on record before it is received; the server says when (and refuses the receipt until it is). */
export function needsDelayReasonBeforeReceive(doc) {
  return Boolean(doc) && doc.delay_reason_needed_before_receive === true
}

/** Asks "why is it delayed?" first; the send or receipt carries on only after the reason is saved. */
export function DelayReasonGate({ document: doc, open, onCancel, onSaved, receiving = false }) {
  const { smartflow } = useAuth()
  const id = useId()
  const [code, setCode] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [seen, setSeen] = useState(false)
  if (open !== seen) { setSeen(open); if (open) { setCode(''); setNote(''); setError('') } }
  const options = Object.entries(doc?.delay_reason_options || {})
  const needsNote = code === 'other'
  const ready = Boolean(code) && (!needsNote || note.trim().length >= 5)

  async function save() {
    if (busy || !ready) return
    setBusy(true); setError('')
    try {
      await smartflow.recordDelayReason({ document_id: doc.id, expected_movement_id: doc.last_movement_id, reason_code: code, note: note.trim() })
      await onSaved()
    } catch (e) { setError(e.message || `Could not record the delay reason. The folder was not ${receiving ? 'received' : 'sent'}.`) } finally { setBusy(false) }
  }

  return <Modal open={open} title={receiving ? 'Why is this folder late?' : 'Why is this folder delayed?'} onClose={() => { if (!busy) onCancel() }} footer={<>
    <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
    <button type="button" className="btn" disabled={busy || !ready} onClick={save}>{busy ? 'Saving…' : receiving ? 'Save reason and continue' : 'Save reason and send'}</button>
  </>}>
    {receiving
      ? <p><strong>{doc?.id}</strong> · This folder is overdue. Tell us why before you receive it. Nothing is received until the reason is saved.</p>
      : <p><strong>{doc?.id}</strong> · This folder is overdue. Tell us why before you send it. Nothing is sent until the reason is saved.</p>}
    {error ? <div className="error" role="alert">{error}</div> : null}
    <div className="field"><label htmlFor={`${id}-code`}>Main reason</label><select id={`${id}-code`} value={code} disabled={busy} onChange={event => setCode(event.target.value)}><option value="">Choose a reason</option>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
    <div className="field"><label htmlFor={`${id}-note`}>{needsNote ? 'Describe the reason' : 'Note (optional)'}</label><textarea id={`${id}-note`} rows={3} maxLength={500} value={note} disabled={busy} onChange={event => setNote(event.target.value)} /></div>
  </Modal>
}
