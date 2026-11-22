import { useId, useState } from 'react'

import { useAuth } from '../auth.jsx'
import { formatWhen } from '../tracking.js'
import { Modal } from './ui.jsx'

/**
 * Remind the office responsible for a folder. A department head or the administrator writes a short message; the office
 * sees it in its Alerts. It records no handoff and changes no custody state, and it stops showing when the folder moves.
 */
export default function FolderReminder({ document: doc, disabled = false, onSent }) {
  const { smartflow } = useAuth()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reminders = Array.isArray(doc.reminders) ? doc.reminders : []
  const eligible = doc.can_send_reminder === true

  async function submit() {
    if (busy || disabled || !eligible) return
    setBusy(true); setError('')
    try {
      const result = await smartflow.sendFolderReminder({ document_id: doc.id, expected_movement_id: doc.last_movement_id, message: message.trim() })
      setOpen(false)
      await onSent(result)
    } catch (e) { setError(e.message || 'Could not send the reminder.') } finally { setBusy(false) }
  }

  return <FolderReminderPanel doc={doc} reminders={reminders} eligible={eligible} disabled={disabled} busy={busy} open={open} message={message} error={error} id={id}
    onOpen={() => { setMessage(''); setError(''); setOpen(true) }} onClose={() => { if (!busy) setOpen(false) }} onMessage={setMessage} onSubmit={submit} />
}

/** The visible part, free of hooks so it can be checked on its own. */
export function FolderReminderPanel({ doc, reminders, eligible, disabled, busy, open, message, error, id, onOpen, onClose, onMessage, onSubmit }) {
  if (!reminders.length && !eligible) return null
  const target = doc.current_status === 'OUT' ? doc.destination_office_name : doc.current_office_name
  return <section className="folder-reminder" aria-label="Reminders">
    <div className="folder-reminder__head">
      <h3 className="section-title">Reminders</h3>
      {eligible ? <button type="button" className="folder-reminder__send" disabled={disabled || busy} onClick={onOpen}>Remind {target || 'the office'}</button> : null}
    </div>
    {reminders.length ? <ul className="folder-reminder__list">{[...reminders].reverse().map(item => <li key={item.id}>
      <span className="folder-reminder__to">To {item.to_office_name}</span>
      {item.message ? <span className="folder-reminder__message">{item.message}</span> : null}
      <span className="folder-reminder__meta">{item.sent_by_name}{item.from_office_code ? ` (${item.from_office_code})` : ''} · {formatWhen(item.sent_at)}{item.current ? '' : ' · folder has moved on since'}</span>
    </li>)}</ul> : <p className="muted folder-reminder__none">No reminder has been sent for this folder.</p>}
    <Modal open={open} title="Remind this office" onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className="btn" disabled={busy || disabled} onClick={onSubmit}>{busy ? 'Sending…' : 'Send reminder'}</button>
    </>}>
      <p><strong>{doc.id}</strong> · The office sees this in its Alerts. It does not receive or send the folder.</p>
      {error ? <div className="error" role="alert">{error}</div> : null}
      <div className="field"><label htmlFor={`${id}-message`}>Message (optional)</label><textarea id={`${id}-message`} rows={3} maxLength={300} value={message} disabled={busy} onChange={event => onMessage(event.target.value)} /></div>
    </Modal>
  </section>
}
