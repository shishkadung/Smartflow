import { StatusPill } from './ui.jsx'
import { formatWhen } from '../tracking.js'
import { FolderContentsSummary } from './FolderContents.jsx'
import { isRestrictedFolder, restrictedFolderNote } from '../folder-access.js'

export function DocumentStatus({ document: doc }) {
  const completed = doc.tray === 'completed'
  const label = completed ? 'Completed' : doc.tray === 'incoming' ? 'To receive' : doc.current_status === 'OUT' ? 'On the way' : doc.current_status === 'IN' ? (doc.tray === 'elsewhere' && doc.current_office_name ? `At ${doc.current_office_name}` : 'In office') : 'Registered'
  return <StatusPill tone={completed || doc.current_status === 'IN' ? 'ok' : doc.current_status === 'OUT' ? 'warn' : 'neutral'}>{label}</StatusPill>
}

/** A folder whose required papers or pages were counted short shows it in lists too, so a head can spot it without opening every folder. */
export function PapersFlag({ document: doc }) {
  if ((doc.contents_status || doc.folder_inventory?.status) !== 'incomplete') return null
  return <StatusPill tone="warn">{doc.type === 'Disbursement Voucher' ? 'Supporting documents incomplete' : 'Contents incomplete'}</StatusPill>
}

/** `showContents` is on for Documents and Scan. History turns it off: each receipt in its trail already shows its own counts. */
export default function DocumentSummary({ document: doc, showContents = true }) {
  return (
    <div className="document-summary">
      <h3 className="document-title">{doc.title}</h3>
      <div className="document-summary__identity"><span className="document-id">{doc.id}</span><span className="document-summary__status"><DocumentStatus document={doc} />{doc.is_overdue && doc.tray !== 'completed' ? <StatusPill tone="bad">Overdue</StatusPill> : null}</span></div>
      <dl className="document-meta document-meta--primary">
        {doc.current_office_name ? <div><dt>{doc.current_status === 'OUT' ? 'Sent from' : 'Current office'}</dt><dd>{doc.current_office_name}</dd></div> : null}
        {doc.current_status === 'OUT' ? <div><dt>Destination</dt><dd>{doc.destination_office_name || 'Unspecified office'}</dd></div> : null}
        {doc.current_status === 'OUT' ? <div><dt>Receipt</dt><dd>Not recorded by the receiving office yet</dd></div> : null}
        {doc.tray !== 'completed' && doc.due_at_display && doc.due_at_display !== '—' ? <div className={doc.is_overdue ? 'document-summary__deadline is-overdue' : 'document-summary__deadline'}><dt>Due</dt><dd>{doc.due_at_display}</dd></div> : null}
      </dl>
      {showContents && ['incomplete', 'discrepancy'].includes(doc.contents_status || doc.folder_inventory?.status) ? <p className="document-content-warning" role="status"><span className="document-content-warning__mark" aria-hidden="true">!</span><span>{(doc.contents_status || doc.folder_inventory?.status) === 'incomplete' ? 'Folder contents incomplete.' : 'Folder contents discrepancy recorded.'} Open Folder details and contents to see the counts and notes.</span></p> : null}
      {isRestrictedFolder(doc) ? <p className="hint" role="status">{restrictedFolderNote(doc)}</p> : <details className="document-secondary">
        <summary>{showContents ? 'Folder details and contents' : 'Folder details'}</summary>
        <dl className="document-meta">
        {doc.last_scanned_at ? <div><dt>Last movement</dt><dd>{formatWhen(doc.last_scanned_at)}</dd></div> : null}
        <div><dt>Reference</dt><dd>{doc.reference_no || '—'}</dd></div>
        <div><dt>Type</dt><dd>{doc.type}</dd></div>
        <div><dt>Origin</dt><dd>{doc.origin_office_name}</dd></div>
        </dl>
        {showContents ? <FolderContentsSummary document={doc} /> : null}
      </details>}
    </div>
  )
}
