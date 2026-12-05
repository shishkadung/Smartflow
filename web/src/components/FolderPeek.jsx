import { useEffect, useState } from 'react'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { isRestrictedFolder } from '../folder-access.js'
import DocumentSummary from './DocumentSummary.jsx'
import FolderReminder from './FolderReminder.jsx'
import { LifeSkeleton } from './ui.jsx'
import { HistoryTimeline } from '../pages/HistoryPage.jsx'

/** The folder's summary and its history, read when the popup opens (the same two reads the History page makes). */
export default function FolderPeek({ documentId }) {
  const { smartflow } = useAuth()
  const [state, setState] = useState({ id: '', doc: null, rows: null, error: '', summaryError: '' })
  const [retry, setRetry] = useState(0)
  const [note, setNote] = useState('')
  useEffect(() => {
    let cancelled = false
    Promise.all([
      smartflow.documentMovements(documentId).catch(err => ({ denied: err })),
      smartflow.documentShow(documentId).catch(err => ({ summaryError: err.message || 'Folder summary unavailable' })),
    ]).then(([data, shown]) => {
      if (data.denied && !(data.denied.status === 403 && isRestrictedFolder(shown?.document))) throw data.denied
      if (!cancelled) setState({ id: documentId, doc: shown?.document || null, rows: data.movements || [], error: '', summaryError: shown?.summaryError || '' })
    }).catch(err => {
      if (!cancelled) setState({ id: documentId, doc: null, rows: null, error: err instanceof ApiError ? err.message : 'Could not load history', summaryError: '' })
    })
    return () => { cancelled = true }
  }, [documentId, smartflow, retry])
  // A read for another folder never shows here: only the current folder's own result counts.
  const current = state.id === documentId ? state : null
  const doc = current?.doc
  const summaryDoc = doc ? { ...doc, id: doc.id || documentId, tray: doc.trail_complete ? 'completed' : 'elsewhere' } : null
  return <div className="folder-peek">
    {!current ? <LifeSkeleton rows={3} label="Loading folder history" /> : null}
    {current?.error ? <div className="error" role="alert">Folder history unavailable. {current.error}<button type="button" className="btn-secondary" onClick={() => { setState({ id: '', doc: null, rows: null, error: '', summaryError: '' }); setRetry(value => value + 1) }}>Retry folder history</button></div> : null}
    {current?.summaryError ? <div className="error" role="alert">Folder summary unavailable. {current.summaryError}</div> : null}
    {summaryDoc ? <DocumentSummary document={summaryDoc} showContents={false} /> : null}
    {note ? <p className="ok" role="status">{note}</p> : null}
    {summaryDoc ? <FolderReminder document={summaryDoc} onSent={result => { setNote(result?.message || 'Reminder sent.'); setRetry(value => value + 1) }} /> : null}
    {current?.rows && !isRestrictedFolder(doc) ? (current.rows.length === 0 ? <p className="muted">No recorded movements for this folder.</p> : <HistoryTimeline document={doc} movements={current.rows} />) : null}
  </div>
}
