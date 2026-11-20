import { formatWhen } from '../tracking.js'
import { elapsedLabel } from '../document-queue.js'
import { useState } from 'react'
import { apiText } from '../api.js'
import { workflowStages } from '../workflow-stages.js'

async function downloadAuditTrail(documentId, textRequest = apiText) {
  const text = await textRequest('documents-audit-trail.php', { id: documentId, format: 'csv' }, { sessionBound: true })
  const content = text.startsWith('﻿') ? text : `﻿${text}`
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `SmartFlow-audit-trail-${String(documentId).replace(/[^A-Za-z0-9_-]/g, '')}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function FolderReceiptEvidence({ receipt }) {
  if (!receipt) return <p className="muted">Contents not recorded for this receipt.</p>
  const status = receipt.status
  const totals = [
    typeof receipt.registered_total_pages === 'number' ? `${receipt.registered_total_pages} registered pages` : '',
    typeof receipt.total_pages === 'number' ? `${receipt.total_pages} received pages` : '',
  ].filter(Boolean)
  return <div className="folder-contents-summary">
    <strong>{status === 'complete' ? 'Receipt contents checked complete' : status === 'incomplete' ? 'Receipt contents incomplete' : status === 'discrepancy' ? 'Receipt contents discrepancy recorded' : 'Recorded receipt contents'}</strong>
    <p>{totals.length ? totals.join(' · ') : 'Page totals not recorded for this receipt.'}</p>
    {Array.isArray(receipt.items) && receipt.items.length ? <ul>{receipt.items.map((item, index) => {
      const registered = typeof item.registered_pages === 'number'
      const received = typeof item.pages === 'number'
      const different = registered && received && item.pages !== item.registered_pages
      const difference = different ? Math.abs(item.pages - item.registered_pages) : 0
      return <li key={item.id || index}>{item.name || 'Recorded item'}: {registered ? `${item.registered_pages} registered → ` : ''}{received ? `${item.pages} received` : 'received count not recorded'}{different ? ` · ${difference} ${item.pages < item.registered_pages ? `${difference === 1 ? 'page' : 'pages'} missing` : `extra ${difference === 1 ? 'page' : 'pages'}`}` : ''}{item.required && item.pages === 0 ? ' · required item missing' : ''}</li>
    })}</ul> : null}
    {receipt.reason ? <p className="timeline__note">{receipt.reason}</p> : null}
  </div>
}

const STAGE_MARK = { done: '✓ Done', current: '● Now', pending: '○ Not yet', skipped: '– Not recorded' }

/** Usual route of a DV, Approved Budget or Collection Receipt with each stage's recorded state; text marks, never colour alone. */
export function WorkflowStages({ document: doc }) {
  const view = workflowStages(doc)
  if (!view) return null
  return <section className="workflow-stages" aria-label="Workflow stages">
    <h3 className="section-title">Workflow stages</h3>
    <p className="muted">{view.doneCount} of {view.total} stages done. {view.kind === 'budget' ? 'Offices handle the Approved Budget at the same time, in no fixed order, so these two stages are only a guide.' : 'The route is a guide: an office that was skipped shows as not recorded.'}</p>
    {view.startNote ? <p className="muted">{view.startNote}</p> : null}
    <ol className="workflow-stages__list">{view.stages.map((stage, index) => <li key={`${stage.code}-${index}`} className={`workflow-stages__item is-${stage.state}`} aria-current={stage.state === 'current' ? 'step' : undefined}>
      <span className="workflow-stages__mark">{STAGE_MARK[stage.state]}</span>
      <span className="workflow-stages__label">{stage.label}</span>
      <span className="muted workflow-stages__detail">{stage.detail}{stage.at ? ` · ${formatWhen(stage.at)}${stage.by ? ` · ${stage.by}` : ''}` : ''}</span>
    </li>)}</ol>
    {view.outsideRoute ? <p className="muted">{view.kind === 'budget' ? 'This folder was also received at other offices. See the history below.' : 'This folder was also received at an office outside the usual route. See the history below.'}</p> : null}
  </section>
}

export default function DocumentJourney({ document: doc }) {
  const steps = doc.journey || []
  const filed = Boolean(doc.filed_at || doc.filed_by?.filed_at)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  async function exportTrail() {
    setExporting(true); setExportError('')
    try { await downloadAuditTrail(doc.id) } catch (e) { setExportError(e.message || 'Could not download the audit trail') } finally { setExporting(false) }
  }
  return <section className="document-journey" aria-label="Document journey">
    <WorkflowStages document={doc} />
    <h3 className="section-title">Document journey</h3>
    <p className="muted">{doc.tray === 'completed' ? `Completed at ${doc.current_office_name}.` : doc.current_status === 'OUT' ? `Awaiting receipt at ${doc.destination_office_name || 'the receiving office'}. Last sent by ${doc.current_office_name}.` : `Currently held by ${doc.current_office_name}.`}</p>
    {steps.length ? <ol className="journey-steps">{steps.map((step, index) => <li key={step.id} className={step.is_current ? 'is-current' : ''} style={{ '--i': Math.min(index, 8) }}>
      <div className="journey-steps__head"><strong>{step.status === 'IN' ? `Received at ${step.office_name}` : `Sent from ${step.office_name}`}</strong>{step.is_current ? <span className="status-pill">Latest</span> : null}</div>
      {step.status === 'OUT' ? <p>To {step.destination_office_name || 'Unspecified office'}</p> : null}
      <p className="muted">{formatWhen(step.scanned_at)} · {step.user_name}</p>
      <p className="journey-duration">{step.is_current && doc.tray === 'completed' ? `${filed ? 'Filed · ' : ''}Journey complete` : <>{step.duration_kind === 'at_office' ? 'Time at office' : 'Time in transit'}: {elapsedLabel(step.elapsed_hours)}{step.is_current ? ' · ongoing' : ''}</>}</p>
      {step.remarks ? <p className="muted">{step.remarks}</p> : null}
      {step.status === 'IN' ? <FolderReceiptEvidence receipt={step.contents_receipt} /> : null}
      {(step.destination_corrections || []).map(correction => <div key={correction.id} className="hint">
        <strong>Destination corrected: {correction.previous_destination_office_name} → {correction.destination_office_name}</strong>
        <p>{correction.reason}</p>
        <p className="muted">{formatWhen(correction.corrected_at)} · {correction.corrected_by_name}</p>
      </div>)}
    </li>)}</ol> : <p className="muted">Nothing recorded yet.</p>}
    <button type="button" className="btn-secondary" onClick={exportTrail} disabled={exporting}>{exporting ? 'Preparing…' : 'Download audit trail (CSV)'}</button>
    {exportError ? <p className="error" role="alert">{exportError}</p> : null}
  </section>
}
