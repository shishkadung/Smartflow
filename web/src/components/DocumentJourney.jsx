import { formatWhen } from '../tracking.js'
import { elapsedLabel } from '../document-queue.js'
import { useState } from 'react'
import { apiText } from '../api.js'
import { workflowStages } from '../workflow-stages.js'
import { receiptIsPlain } from '../receipt-evidence.js'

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

/**
 * What was counted when a folder was received. `compact` is for a long list of receipts (the History trail): a receipt
 * that checked out clean is one line you can open, and anything else opens by itself, so a problem is never behind a press.
 * Without `compact` the full block is always shown, as the folder journey does.
 */
export function FolderReceiptEvidence({ receipt, compact = false }) {
  if (!receipt) return <p className="muted">Contents not recorded for this receipt.</p>
  const status = receipt.status
  const totals = [
    typeof receipt.registered_total_pages === 'number' ? `${receipt.registered_total_pages} registered pages` : '',
    typeof receipt.total_pages === 'number' ? `${receipt.total_pages} received pages` : '',
  ].filter(Boolean)
  const headline = status === 'complete' ? 'Receipt contents checked complete' : status === 'incomplete' ? 'Receipt contents incomplete' : status === 'discrepancy' ? 'Receipt contents discrepancy recorded' : 'Recorded receipt contents'
  const totalsLine = <p>{totals.length ? totals.join(' · ') : 'Page totals not recorded for this receipt.'}</p>
  const list = Array.isArray(receipt.items) ? receipt.items : []
  const needsAttention = (item) => typeof item.pages !== 'number' || (typeof item.registered_pages === 'number' && item.pages !== item.registered_pages) || (item.required && item.pages === 0)
  const missingRequired = list.filter((item) => item.required && item.pages === 0)
  const itemLine = (item) => {
    const registered = typeof item.registered_pages === 'number'
    const received = typeof item.pages === 'number'
    const different = registered && received && item.pages !== item.registered_pages
    const difference = different ? Math.abs(item.pages - item.registered_pages) : 0
    // In the History trail a missing required item says so in plain words, and the items that need attention come first (see below).
    if (compact && item.required && item.pages === 0 && !different) return `${item.name || 'Recorded item'}: required, but nothing was received`
    return `${item.name || 'Recorded item'}: ${registered ? `${item.registered_pages} registered → ` : ''}${received ? `${item.pages} received` : 'received count not recorded'}${different ? ` · ${difference} ${item.pages < item.registered_pages ? `${difference === 1 ? 'page' : 'pages'} missing` : `extra ${difference === 1 ? 'page' : 'pages'}`}` : ''}${item.required && item.pages === 0 ? ' · required item missing' : ''}`
  }
  const shown = compact ? [...list.filter(needsAttention), ...list.filter((item) => !needsAttention(item))] : list
  const items = shown.length ? <ul>{shown.map((item, index) => <li key={item.id || index} className={compact && needsAttention(item) ? 'is-problem' : undefined}>{compact && needsAttention(item) ? <strong>{itemLine(item)}</strong> : itemLine(item)}</li>)}</ul> : null
  const reason = receipt.reason ? <p className="timeline__note">{receipt.reason}</p> : null
  if (!compact) {
    return <div className="folder-contents-summary">
      <strong>{headline}</strong>
      {totalsLine}
      {items}
      {reason}
    </div>
  }
  const counted = receipt.total_pages
  const listed = receipt.registered_total_pages
  // "3 of 5 pages" when some are missing, so a short count is plain at a glance; otherwise just how many were counted.
  const pages = typeof counted !== 'number' ? '' : typeof listed === 'number' && counted < listed ? `${counted} of ${listed} pages` : `${counted} ${counted === 1 ? 'page' : 'pages'}`
  return <details className="folder-contents-summary folder-contents-summary--compact" open={!receiptIsPlain(receipt)}>
    <summary>{headline}{missingRequired.length ? <span> · {missingRequired.map((item) => item.name || 'Recorded item').join(', ')} {missingRequired.length === 1 ? 'is' : 'are'} missing</span> : null}{pages ? <span> · {pages}</span> : null}</summary>
    <div className="folder-contents-summary__body">
      {totalsLine}
      {items}
      {reason}
    </div>
  </details>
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
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  async function exportTrail() {
    setExporting(true); setExportError('')
    try { await downloadAuditTrail(doc.id) } catch (e) { setExportError(e.message || 'Could not download the audit trail') } finally { setExporting(false) }
  }
  return <section className="document-journey" aria-label="Folder history tools">
    <WorkflowStages document={doc} />
    <button type="button" className="btn-secondary" onClick={exportTrail} disabled={exporting}>{exporting ? 'Preparing…' : 'Download audit trail (CSV)'}</button>
    {exportError ? <p className="error" role="alert">{exportError}</p> : null}
  </section>
}
