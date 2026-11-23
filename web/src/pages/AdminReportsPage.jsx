import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ApiError } from '../api.js'
import { useAuth } from '../auth.jsx'
import { CoaSummaryHero, EXCEPTION_KINDS, ExceptionCard, LifeEmpty, LifeSkeleton, Overview, ReportPeriodPicker, Segmented, StatusPill, statTone } from '../components/ui.jsx'
import { formatWhen, reportPeriodBounds } from '../tracking.js'
import { reportPeriodQuery, reportViewFromSearch, reportViewParams } from '../report-navigation.js'
import ReportRegister from '../components/ReportRegister.jsx'
import DepartmentPerformance from '../components/DepartmentPerformance.jsx'
import WorkflowMonitoring from '../components/WorkflowMonitoring.jsx'
import { formatHours } from '../report-metrics.js'
import { scrollBehavior } from '../motion.js'

function pct(bucket) {
  if (bucket == null) return '—'
  if (typeof bucket === 'object' && bucket.percent != null) return `${Math.round(bucket.percent)}%`
  return String(bucket)
}

function monthDisplay(ym) {
  try {
    const [y, m] = String(ym).split('-').map(Number)
    if (!y || !m) return ym
    return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' })
  } catch {
    return ym
  }
}

const EXPORT_TYPES = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  print: 'text/html;charset=utf-8',
}

// An Excel workbook is a zip file, and every zip file starts with the two letters "PK". Anything else (a server notice, a sign-in page) is not a workbook.
async function isWorkbook(blob) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  return head[0] === 0x50 && head[1] === 0x4b
}

function focusRegisterHeading() {
  const heading = document.getElementById('custody-register-heading')
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: 'start', behavior: scrollBehavior() })
}

/** What needs a look first: the folders with a problem, then the two receipt counts that open the register. */
export function ReportAttention({ compliance, exceptions, exceptionError, isAccounting, periodNoun, onShowClassification, onOpenExceptions }) {
  const awaiting = Number(compliance?.unforwarded?.count) || 0
  const late = Number(compliance?.delayed?.count) || 0
  const rows = Array.isArray(exceptions) ? exceptions : []
  const total = rows.length + 0
  const quiet = awaiting === 0 && late === 0 && total === 0 && !exceptionError
  return <section className={`report-attention${quiet ? ' is-quiet' : ''}`} aria-label="Needs a look">
    <h3 className="section-title">{quiet ? `Nothing needs a look this ${periodNoun}` : 'Needs a look first'}</h3>
    {exceptionError ? <p className="muted report-attention__note">Audit exceptions could not be verified. {exceptionError}</p> : null}
    {rows.slice(0, 3).map((ex, i) => {
      const kind = EXCEPTION_KINDS[ex.exception_type] || { label: ex.exception_type || 'Exception', tone: 'neutral' }
      return <Link key={`${ex.document_id}-${ex.exception_type}-${i}`} className="report-attention__row" to={`/history?id=${encodeURIComponent(ex.document_id)}`} title="Open the folder history">
        <strong>{ex.document_id}</strong><StatusPill tone={kind.tone}>{kind.label}</StatusPill>
        <span className="muted">{ex.detail}{ex.last_scanned_at ? ` · ${formatWhen(ex.last_scanned_at)}` : ''}</span>
      </Link>
    })}
    <div className="report-attention__actions">
      {isAccounting && total > 3 ? <button type="button" className="report-attention__link" onClick={onOpenExceptions}>See all {total} exceptions</button> : null}
      {isAccounting && total > 0 && total <= 3 ? <button type="button" className="report-attention__link" onClick={onOpenExceptions}>Open Exceptions</button> : null}
      {awaiting > 0 ? <button type="button" className="report-attention__link" onClick={() => onShowClassification('unforwarded')}>{awaiting} awaiting receipt</button> : null}
      {late > 0 ? <button type="button" className="report-attention__link" onClick={() => onShowClassification('delayed')}>{late} received late</button> : null}
    </div>
  </section>
}

export default function AdminReportsPage() {
  const { user, smartflow, apiText, apiBlob } = useAuth()
  const [params, setParams] = useSearchParams()
  const view = reportViewFromSearch(params)
  const { period, month, year, quarter } = view
  const reportKey = JSON.stringify(reportPeriodQuery(view))
  const registerFocus = useRef(false)
  function changeView(changes) { setParams(reportViewParams({ ...view, ...changes, page: changes.page ?? 1 })) }
  // Moving between parts keeps the register page and filters the user already chose.
  function changeSection(section) { setParams(reportViewParams({ ...view, section })) }
  function showClassification(classification) {
    changeView({ section: 'register', scope: 'activity', classification, office_id: '', q: '' })
    if (section === 'register') focusRegisterHeading()
    else registerFocus.current = true
  }
  const setPeriod = period => changeView({ period })
  const setMonth = month => changeView({ month })
  const setYear = year => changeView({ year })
  const setQuarter = quarter => changeView({ quarter })
  const [snapshot, setSnapshot] = useState(null)
  const data = snapshot?.key === reportKey ? snapshot.data : null
  const [exceptionSnapshot, setExceptionSnapshot] = useState(null)
  const exceptions = exceptionSnapshot?.key === reportKey ? exceptionSnapshot.data : null
  const [exceptionError, setExceptionError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [revision, setRevision] = useState(0)
  const request = useRef(0)
  const isAccounting = String(user.office_code || '').toUpperCase() === 'ACC'
  // Two parts: the Summary, and the Folders (the register, with a "Needs a look" view for Accounting). Older links to
  // Departments open the Summary; an older link to Exceptions opens the Folders on that view.
  const sectionOptions = [
    { value: 'overview', label: 'Summary' },
    { value: 'register', label: 'Folders', badge: data?.totals?.documents_in_period ?? data?.summary?.documents_in_period ?? undefined },
  ]
  const section = view.section === 'register' ? 'register' : view.section === 'exceptions' && isAccounting ? 'exceptions' : 'overview'
  const inFolders = section === 'register' || section === 'exceptions'
  const folderViews = [
    { value: 'register', label: 'All folders' },
    { value: 'exceptions', label: 'Needs a look', badge: exceptions?.length },
  ]
  useEffect(() => {
    // A summary tile opened the register from another part; focus its heading once the part is visible.
    if (!registerFocus.current || section !== 'register') return
    registerFocus.current = false
    focusRegisterHeading()
  }, [section])

  const isYear = period === 'year'
  const isQuarter = period === 'quarter'
  const [quarterYear, quarterNumber] = quarter.split('-Q')
  const periodLabel = isYear
    ? `Annual ${year}`
    : isQuarter
      ? `Q${quarterNumber} ${quarterYear}`
      : monthDisplay(month)
  const pickerValue = isYear ? year : isQuarter ? quarter : month
  const onPickerChange = isYear ? setYear : isQuarter ? setQuarter : setMonth
  const periodNoun = isYear ? 'year' : isQuarter ? 'quarter' : 'month'

  useEffect(() => {
    const load = async () => {
      const current = ++request.current
      setError('')
      setExportError('')
      setSnapshot(null)
      setExceptionSnapshot(null)
      setExceptionError('')
      const bounds = reportPeriodBounds()
      const valid = isYear ? /^\d{4}$/.test(year) && Number(year) >= bounds.minYear && Number(year) <= bounds.maxYear
        : isQuarter ? bounds.quarters.includes(quarter)
          : /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= bounds.minMonth && month <= bounds.maxMonth
      if (!valid) { setLoading(false); setError(`Choose a reporting period from ${bounds.minYear} through the current period.`); return }
      setLoading(true)
      try {
        let res
        if (isYear) res = await smartflow.reportsSummaryAnnual(user.office_id, year)
        else if (isQuarter) res = await smartflow.reportsSummaryQuarterly(user.office_id, quarterYear, quarterNumber)
        else res = await smartflow.reportsSummary(user.office_id, month)
        if (current !== request.current) return
        setSnapshot({ key: reportKey, data: res })
      } catch (e) {
        if (current !== request.current) return
        setError(e instanceof ApiError ? e.message : 'Could not load custody summary')
      }
      if (isAccounting) {
        const periodQuery = isYear
          ? { period: 'year', year }
          : isQuarter
            ? { period: 'quarter', year: quarterYear, quarter: quarterNumber }
            : { period: 'month', month }
        try {
          const ex = await smartflow.auditExceptions(24, periodQuery)
          if (current !== request.current) return
          setExceptionSnapshot({ key: reportKey, data: ex.exceptions || [] })
        } catch (e) {
          if (current !== request.current) return
          setExceptionError(e.message || 'Could not verify audit exceptions. Refresh to retry.')
        }
      }
      if (current === request.current) setLoading(false)
    }
    // oxlint-disable-next-line react/set-state-in-effect -- Period changes start an asynchronous report request and invalidate the previous result.
    load()
    const sequence = request
    return () => { sequence.current++ }
  }, [isYear, year, isQuarter, quarter, quarterYear, quarterNumber, month, isAccounting, user.office_id, smartflow, reportKey, revision])

  const exportAllowed = data?.export_allowed === true

  async function exportReport(format) {
    if (!exportAllowed || loading || exporting) return
    setExportError('')
    const exportVersion = request.current
    const preview = format === 'print' ? window.open('', '_blank') : null
    if (format === 'print' && !preview) { setExportError('Allow pop-ups to open the print preview.'); return }
    setExporting(format)
    try {
      const query = { office_id: data.office_id, period: data.period, month: data.month, year: data.year, quarter: data.quarter, as_of: data.as_of || data.period_end, movement_watermark: data.movement_watermark, correction_watermark: data.correction_watermark, format }
      // The Excel workbook is binary, so it is read as bytes; the CSV and the printout are text.
      const body = format === 'xlsx' ? await apiBlob('reports-summary.php', query) : await apiText('reports-summary.php', query)
      if (exportVersion !== request.current) { preview?.close(); return }
      if (format === 'xlsx' && !(await isWorkbook(body))) throw new Error('The server did not send an Excel file.')
      const content = format === 'csv' && !body.startsWith('\uFEFF') ? `\uFEFF${body}` : body
      const url = URL.createObjectURL(new Blob([content], { type: EXPORT_TYPES[format] }))
      if (preview) preview.location.replace(url)
      else {
        const link = document.createElement('a')
        link.href = url; link.download = `SmartFlow-custody-${data.period}-${String(data.period_start).slice(0, 10)}.${format === 'xlsx' ? 'xlsx' : 'csv'}`
        link.click()
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (e) { preview?.close(); if (exportVersion === request.current) setExportError(e.message) }
    finally { setExporting(false) }
  }

  const compliance = data?.compliance || {}
  // Office counts overlap; summing them cannot establish a unique-folder total.
  const docsInPeriod = data?.totals?.documents_in_period ?? data?.summary?.documents_in_period ?? null

  return (
    <div className="sf-life custody-reports-page">
      <Overview
        title="Custody reports"
        actions={!error ? <button type="button" className="btn-secondary" disabled={loading} onClick={() => setRevision(r => r + 1)}>Refresh report</button> : null}
      />
      {error ? <div className="error" role="alert"><strong>{data ? 'Report action failed' : 'Custody report unavailable'}</strong><p>{error}</p><button type="button" className="btn-secondary" disabled={loading} onClick={() => setRevision(value => value + 1)}>Retry report</button></div> : null}
      <div className="report-layout">
        <aside className="report-rail" aria-label="Report parts and period">
        <div className="toolbar report-period">
          <Segmented
            value={period}
            onChange={setPeriod}
            options={[
              { value: 'month', label: 'Monthly' },
              { value: 'quarter', label: 'Quarterly' },
              { value: 'year', label: 'Annual' },
            ]}
          />
          <ReportPeriodPicker period={period} value={pickerValue} onChange={onPickerChange} />
        </div>
        </aside>
        <div className="report-main">
      <CoaSummaryHero
        monthLabel={periodLabel}
        docsInPeriod={docsInPeriod}
      >
        {data ? <div className="stats sf-life__stats" style={{ margin: 0 }}>
          {[
            ['on_time', 'On time / in process', 'stat--ok'],
            ['unforwarded', 'Awaiting receipt', 'stat--warn'],
            ['delayed', 'Late receipt', 'stat--bad'],
          ].map(([key, label, tone]) => <button key={key} type="button" className={`${statTone(pct(compliance[key]), tone)} report-classification`} aria-pressed={view.scope === 'activity' && view.classification === key} onClick={() => showClassification(key)}>
            <b>{compliance[key]?.count ?? '—'} <small>{compliance[key]?.count === 1 ? 'folder' : 'folders'} · {pct(compliance[key])}</small></b><span>{label}</span>
          </button>)}
        </div> : loading ? <LifeSkeleton rows={2} label="Loading custody summary" /> : <p className="muted">Load the report to verify activity and rates for this period.</p>}
        <div className="report-hero__foot">
        {exportAllowed ? (
          <div className="report-actions"><button type="button" className="btn" disabled={loading || exporting} onClick={() => exportReport('xlsx')}>{exporting === 'xlsx' ? 'Preparing…' : 'Download Excel'}</button><button type="button" className="btn-secondary" disabled={loading || exporting} onClick={() => exportReport('csv')}>{exporting === 'csv' ? 'Preparing…' : 'Download CSV'}</button><button type="button" className="btn-secondary" disabled={loading || exporting} onClick={() => exportReport('print')}>Print / Save PDF</button></div>
        ) : data ? (
          <p className="muted report-hero__note">
            Only Accounting administrators can export municipal COA summaries.
          </p>
        ) : null}
        </div>
      </CoaSummaryHero>
      <ReportOfficeTotals data={data} loading={loading} periodNoun={periodNoun} />
      <ReportDepartmentsFold />
      {exportError ? <div className="error" role="alert">Export could not be prepared. {exportError} The loaded report remains available.</div> : null}
        </div>
      </div>
    </div>
  )
}

/** One closed row that loads its report only once it is opened, so a closed page makes no extra requests. */
function ReportFold({ title, children }) {
  const [open, setOpen] = useState(false)
  return <details className="report-fold" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>
    {open ? children : null}
  </details>
}

/** Workflow monitoring and Department performance, each in its own closed row so only one long part opens at a time. */
export function ReportDepartmentsFold() {
  return <>
    <ReportFold title="How the work moves: refused scans, workload, waiting time"><WorkflowMonitoring /></ReportFold>
    <ReportFold title="Offices month by month"><DepartmentPerformance /></ReportFold>
  </>
}

/** A plain sentence first, then two plain rows; hidden for an older API that does not send the figures. */
function flowLead(completion, noun) {
  if (!completion) return ''
  if (!completion.of) return `No folders were handled this ${noun}.`
  const handled = `${completion.of} ${completion.of === 1 ? 'folder was' : 'folders were'} handled this ${noun}.`
  if (completion.completed === 0) return `${handled} ${completion.of === 1 ? 'It has' : 'None has'} not finished its route yet.`
  if (completion.completed === completion.of) return `${handled} ${completion.of === 1 ? 'It has' : 'All have'} finished ${completion.of === 1 ? 'its' : 'their'} route.`
  return `${handled} ${completion.completed} ${completion.completed === 1 ? 'has' : 'have'} finished ${completion.completed === 1 ? 'its' : 'their'} route.`
}

export function ReportFlowMetrics({ data, periodNoun = 'period' }) {
  const completion = data?.completion
  const time = data?.processing_time
  if (!completion && !time) return null
  const lead = flowLead(completion, periodNoun)
  return <div className="card sf-life__panel report-flow-metrics">
    <h3 className={lead ? 'sr-only' : 'section-title'}>Completion and time at offices</h3>
    {lead ? <p className="report-flow-metrics__lead">{lead}</p> : null}
    <dl className="report-facts">
      {completion ? <div><dt>Folders that finished their route</dt><dd>{completion.percent == null ? 'No folders with activity in this period' : `${completion.completed} of ${completion.of} ${completion.of === 1 ? 'folder' : 'folders'} · ${completion.percent}%`}</dd></div> : null}
      {time ? <div><dt>Time a folder stays at an office</dt><dd>{time.average_hours == null ? `Not available yet: no folder has been sent this ${periodNoun}` : `${formatHours(time.average_hours)} before sending · ${time.forwarded_stays} sent, ${time.open_stays} still at the office`}</dd></div> : null}
    </dl>
    <details className="report-basis"><summary>How these are counted</summary>{completion?.basis ? <p>{completion.basis}</p> : null}{time?.basis ? <p>{time.basis}</p> : null}</details>
  </div>
}

/** The offices that handled folders, one row each. Offices with no folders are folded into one closed row (never dropped), and a figure that was not reported is a dash, never a zero. */
export function ReportOfficeTotals({ data, loading, periodNoun }) {
  const rows = data?.office_totals || []
  const count = row => row.docs_processed ?? row.processed
  const idle = row => count(row) === 0 && !(Number(row.forwarded_stays) > 0)
  const busy = rows.filter(row => !idle(row))
  const quiet = rows.filter(idle)
  return <section className="card sf-life__panel report-offices" aria-label="By office">
    <h3 className="section-title">By office</h3>
    {loading && !data ? <LifeSkeleton rows={3} label="Loading office totals" /> : !data ? <p className="muted">Office totals are unavailable until the report loads.</p> : rows.length === 0 ? <LifeEmpty icon="coa">{`No office totals for this ${periodNoun}.`}</LifeEmpty> : <>
      {busy.length ? <table className="report-office-table">
        <caption className="sr-only">Folders with activity and average time before sending, by office</caption>
        <thead><tr><th scope="col">Office</th><th scope="col">Folders with activity</th><th scope="col">Average time before sending</th></tr></thead>
        <tbody>{busy.map(row => <tr key={row.office_id || row.office_code}>
          <th scope="row">{row.office_name || row.office_code}{row.office_name && row.office_code ? <span className="report-office-code">{row.office_code}</span> : null}</th>
          <td>{count(row) ?? '—'}</td>
          <td>{row.forwarded_stays == null ? '—' : row.avg_hours_at_office == null ? 'None sent' : formatHours(row.avg_hours_at_office)}</td>
        </tr>)}</tbody>
      </table> : <p>{`No office had folders this ${periodNoun}.`}</p>}
      <p className="report-offices__note">A folder can appear under several offices. These counts do not mean completed work.</p>
    </>}
  </section>
}
