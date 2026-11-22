<?php
declare(strict_types=1);

function smartflow_csv_cell(mixed $value): string {
    $value = (string)$value;
    // Spreadsheet formula evaluation also applies after leading whitespace.
    return preg_match('/^\s*[=+@-]/u', $value) ? "'" . $value : $value;
}

/** Named at the top of every printed and downloaded custody summary (the QR label page uses the same name). */
function smartflow_report_municipality(): string {
    return 'Municipality of Urbiztondo';
}

/** What the summary is and what it is not. The printout and the CSV both carry it, so the two cannot drift apart. */
function smartflow_report_support_statement(): string {
    return 'This is a support summary of the physical folder trail: where folders were recorded and when their receipt was recorded in SmartFlow. '
        . 'It is not a financial report and does not replace the financial reports filed with COA. It does not check or certify what is inside any folder.';
}

/** The short closing line: the last row of the CSV and the middle of every printed page's footer, where it can never end up alone on a last page. */
function smartflow_report_closing_line(): string {
    return 'Custody support only. Pair with the required financial reports.';
}

/** The three receipt classifications in the words the report page uses. The array keys are the server's own names. */
function smartflow_report_classification_labels(): array {
    return ['on_time' => 'On time / in process', 'unforwarded' => 'Awaiting receipt', 'delayed' => 'Late receipt'];
}

function smartflow_report_classification_label(string $classification): string {
    return smartflow_report_classification_labels()[$classification] ?? 'Classification unavailable';
}

/** The detail lines at the top of the CSV and the Excel summary, in this order, as [label, value]. The evidence IDs appear only when the server sent them. */
function smartflow_report_details(array $report): array {
    $details = [];
    foreach (['period_label' => 'Period', 'period_start' => 'From', 'period_end' => 'Through', 'scope' => 'Scope', 'prepared_by' => 'Prepared by', 'generated_at' => 'Generated at', 'timezone' => 'Timezone'] as $key => $label) $details[] = [$label, $report[$key]];
    foreach (['movement_watermark' => 'Movement evidence through ID', 'correction_watermark' => 'Correction evidence through ID'] as $key => $label) {
        if (isset($report[$key])) $details[] = [$label, $report[$key]];
    }
    $details[] = ['Source', 'SmartFlow custody scan logs'];
    return $details;
}

/** The 16 column headings of both registers in the CSV and in the Excel workbook. */
function smartflow_report_register_header(): array {
    return ['Folder ID', 'Title', 'Type', 'Receipt classification', 'Custody status', 'Current / sending office', 'Destination', 'Latest movement at', 'Recorded by', 'Last received at', 'Received by', 'Last sent at', 'Sent by', 'Receipt wait (hours)', 'Movements through cutoff', 'Sent before the period'];
}

/** One register line, as the 16 values under those headings. */
function smartflow_report_register_row(array $document): array {
    return [$document['document_id'], $document['title'], $document['type'], smartflow_report_classification_label($document['classification']),
        $document['current_status'] === 'OUT' ? 'Awaiting receipt' : 'In office', smartflow_report_office_label($document, 'current'), smartflow_report_office_label($document, 'destination'),
        $document['last_scanned_at'], $document['recorded_by'] ?? 'Not recorded', $document['last_received_at'] ?? 'Not recorded', $document['received_by'] ?? 'Not recorded',
        $document['last_sent_at'] ?? 'Not recorded', $document['sent_by'] ?? 'Not recorded', $document['receipt_wait_hours'] ?? '', $document['movement_count'], $document['carried_forward'] ? 'Yes' : 'No'];
}

/** The three plain notes the CSV and the Excel workbook both carry: under the office table, and under the two registers. */
function smartflow_report_export_notes(): array {
    return [
        'offices' => 'Office counts can overlap when a document passes through several offices.',
        'registers' => 'Activity and outstanding registers overlap; do not add their counts. Outstanding includes earlier transfers with no activity in the selected period.',
        'evidence' => 'Custody evidence uses the report cutoff and recorded event watermarks. Folder titles and personnel/office names reflect current records.',
    ];
}

function smartflow_report_csv(array $report): string {
    $stream = fopen('php://temp', 'r+');
    fwrite($stream, "\xEF\xBB\xBF");
    $row = static function (array $values) use ($stream): void {
        fputcsv($stream, array_map('smartflow_csv_cell', $values), ',', '"', '', "\r\n");
    };
    // A detail line is ONE text cell, "Label: value". As two cells, Excel turns a value such as "November 2026" into a date ("Nov-26"),
    // shows a date and time as "########" in a narrow column, and cuts the label in column A short. One text cell does none of these.
    $detail = static function (string $label, mixed $value) use ($row): void {
        $row([$label . ': ' . $value]);
    };
    $row([smartflow_report_municipality()]);
    $row(['Custody report: COA support summary']);
    foreach (smartflow_report_details($report) as [$label, $value]) $detail($label, $value);
    $detail('Note', smartflow_report_support_statement());
    $detail('Documents in period', $report['totals']['documents_in_period']);
    $row([]);
    $row(['Receipt classification', 'Documents', 'Percent']);
    foreach (smartflow_report_classification_labels() as $key => $label) {
        $row([$label, $report['compliance'][$key]['count'], $report['compliance'][$key]['percent']]);
    }
    $row([]);
    if (isset($report['completion'])) {
        $row(['Trail completion at cutoff', 'Folders', 'Percent']);
        $row(['Complete or filed', $report['completion']['completed'], $report['completion']['percent'] ?? '']);
        $row(['Folders with activity in the period', $report['completion']['of'], '']);
        $detail('Completion basis', $report['completion']['basis']);
        $row([]);
    }
    if (isset($report['processing_time'])) {
        $row(['Average time at an office before sending', 'Hours', 'Times sent', 'Still at office (not sent yet)']);
        $row(['All offices', $report['processing_time']['average_hours'] ?? 'No folders sent', $report['processing_time']['forwarded_stays'], $report['processing_time']['open_stays']]);
        $detail('Time-at-office basis', $report['processing_time']['basis']);
        $row([]);
    }
    $row(['Office', 'Code', 'Distinct documents processed', 'Times sent', 'Average hours at office before sending', 'Still at office (not sent yet)']);
    foreach ($report['office_totals'] as $office) $row([$office['office_name'], $office['office_code'], $office['docs_processed'], $office['forwarded_stays'] ?? '', $office['avg_hours_at_office'] ?? '', $office['open_stays'] ?? '']);
    $row([]);
    $notes = smartflow_report_export_notes();
    $row([$notes['offices']]);
    $detail('Classification basis', $report['classification_note'] ?? 'Receipt classifications use 72 calendar hours; they do not measure desk-deadline compliance.');
    $detail('Outstanding transfers at cutoff', $report['outstanding_transfers'] ?? count($report['outstanding_register'] ?? []));
    $detail('Sent before the period', $report['carried_forward_transfers'] ?? 0);
    $row([$notes['registers']]);
    $row([$notes['evidence']]);
    foreach (['activity_register' => 'Activity register', 'outstanding_register' => 'Outstanding transfers at cutoff'] as $key => $label) {
        $row([]);
        $row([$label]);
        $row(smartflow_report_register_header());
        foreach ($report[$key] ?? [] as $document) $row(smartflow_report_register_row($document));
    }
    $row([smartflow_report_closing_line()]);
    rewind($stream);
    $result = stream_get_contents($stream);
    fclose($stream);
    return $result;
}

function smartflow_report_office_label(array $document, string $prefix): string {
    $name = $document[$prefix . '_office_name'] ?? null;
    $code = $document[$prefix . '_office_code'] ?? null;
    return $name ? $name . ($code ? ' (' . $code . ')' : '') : 'Not recorded';
}

function smartflow_report_register_print(string $label, array $documents): string {
    $escape = static fn(mixed $value): string => htmlspecialchars((string)$value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $count = count($documents);
    $html = '<h2>' . $escape($label) . ' (' . $count . ($count === 1 ? ' folder)' : ' folders)') . '</h2>';
    if (!$documents) return $html . '<p>No folders in this register.</p>';
    $html .= '<table class="register"><thead><tr><th>Folder</th><th>Custody at cutoff</th><th>Receipt classification</th><th>Latest movement</th><th>Receipt / send evidence</th><th>Trail</th></tr></thead><tbody>';
    foreach ($documents as $document) {
        $awaiting = $document['current_status'] === 'OUT';
        $custody = ($awaiting ? 'Awaiting receipt' : 'In office') . ' · ' . smartflow_report_office_label($document, 'current');
        if ($awaiting) $custody .= ' → ' . smartflow_report_office_label($document, 'destination');
        $movements = (string)$document['movement_count'] === '1' ? 'movement' : 'movements';
        $html .= '<tr><td><strong>' . $escape($document['document_id']) . '</strong><br>' . $escape($document['title']) . '<br><small>' . $escape($document['type']) . '</small></td>'
            . '<td>' . $escape($custody) . '</td><td>' . $escape(smartflow_report_classification_label($document['classification'])) . '</td>'
            . '<td>' . $escape($document['last_scanned_at']) . '<br>' . $escape($document['recorded_by'] ?? 'Person not recorded') . '</td>'
            . '<td>Received: ' . $escape($document['last_received_at'] ?? 'Not recorded') . '<br>' . $escape($document['received_by'] ?? 'Person not recorded')
            . '<br>Sent: ' . $escape($document['last_sent_at'] ?? 'Not recorded') . '<br>' . $escape($document['sent_by'] ?? 'Person not recorded') . '</td>'
            . '<td>' . $escape($document['movement_count']) . ' recorded ' . $movements . ' through cutoff'
            . ($document['receipt_wait_hours'] === null ? '' : '<br>Receipt wait: ' . $escape($document['receipt_wait_hours']) . ((float)$document['receipt_wait_hours'] === 1.0 ? ' hour' : ' hours'))
            . ($document['carried_forward'] ? '<br>Sent before the period' : '') . '</td></tr>';
    }
    return $html . '</tbody></table>';
}

/** Screen and paper styles for the printable summary. The page footer (name, closing line, page numbers) uses page margin boxes, which only some browsers draw; the rest ignore them. */
function smartflow_report_print_css(string $municipality): string {
    $footer = addcslashes($municipality . ' · SmartFlow custody report', "\"\\");
    $closing = addcslashes(smartflow_report_closing_line(), "\"\\");
    return <<<'CSS'
*{box-sizing:border-box}
body{margin:0;background:#e8edf3;color:#17243a;font:15px/1.5 Arial,Helvetica,sans-serif}
.toolbar{max-width:1200px;margin:16px auto 0;padding:0 20px}
button{padding:10px 18px;background:#155eef;color:#fff;border:0;border-radius:6px;font:inherit;cursor:pointer}
.sheet{max-width:1200px;margin:12px auto 32px;padding:28px 32px;background:#fff;border:1px solid #cbd5e1;border-radius:6px}
.letterhead{margin-bottom:16px;padding-bottom:14px;border-bottom:3px double #17243a;text-align:center}
.org{margin:0;font-size:17px;font-weight:bold;letter-spacing:.12em;text-transform:uppercase}
h1{margin:6px 0 0;font-size:28px;line-height:1.2}
.subtitle{margin:4px 0 0;font-size:16px;color:#3b4a63}
.statement{margin:0 0 16px;padding:10px 14px;border:1px solid #cbd5e1;background:#f6f8fb;font-size:13px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
dl{display:grid;grid-template-columns:max-content 1fr max-content 1fr;gap:4px 16px;margin:0 0 14px;font-size:13px}
dt{font-weight:bold}
dd{margin:0;overflow-wrap:anywhere}
h2{margin:24px 0 8px;font-size:18px}
table{width:100%;border-collapse:collapse}
th,td{padding:8px 10px;border-bottom:1px solid #cbd5e1;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:#eef2f6;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.classes th:nth-child(n+2),.classes td:nth-child(n+2),.offices th:nth-child(n+3),.offices td:nth-child(n+3){text-align:right}
.register{table-layout:fixed;font-size:12px}
.register th:nth-child(1){width:23%}
.register th:nth-child(2){width:18%}
.register th:nth-child(3){width:11%}
.register th:nth-child(4){width:15%}
.register th:nth-child(5){width:19%}
.register th:nth-child(6){width:14%}
tr{break-inside:avoid}
thead{display:table-header-group}
.note{font-size:13px;color:#3b4a63}
.keep{break-inside:avoid}
.sign{display:flex;gap:48px;margin-top:18px;break-inside:avoid}
.sign>div{flex:1 1 0}
.sign>.who{flex:2 1 0}
.role{margin:0;font-weight:bold}
.line{height:36px;border-bottom:1px solid #17243a}
.name{margin:4px 0 0}
.hint{margin:0;font-size:12px;color:#52627a}
@media screen and (max-width:760px){.sheet{padding:18px 14px}dl{grid-template-columns:max-content 1fr}.sign{gap:20px}}
@media print{
body{background:#fff}
.toolbar{display:none}
.sheet{max-width:none;margin:0;padding:0;border:0;border-radius:0}
h2{break-after:avoid;margin:16px 0 6px}
p{margin:0 0 6px}
table+p{margin-top:8px}
th,td{padding:6px 8px}
.letterhead{margin-bottom:12px;padding-bottom:10px}
h1{margin-top:4px;font-size:26px}
.statement{margin-bottom:12px}
dl{margin-bottom:10px}
.sign{margin-top:12px}
.line{height:32px}
.attached{break-before:page;page-break-before:always}
@page{size:A4 landscape;margin:14mm 14mm 16mm}
}
CSS
        . '@media print{@page{@bottom-left{content:"' . $footer . '";font:9px Arial,sans-serif;color:#52627a}@bottom-center{content:"' . $closing . '";font:9px Arial,sans-serif;color:#52627a}'
        . '@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9px Arial,sans-serif;color:#52627a}}}';
}

function smartflow_report_print(array $report): string {
    $escape = static fn(mixed $value): string => htmlspecialchars((string)$value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $municipality = smartflow_report_municipality();
    $facts = [['Period', $report['period_label']], ['Date range', $report['period_start'] . ' through ' . $report['period_end']], ['Scope', $report['scope']],
        ['Source', 'SmartFlow custody scan logs'], ['Generated at', $report['generated_at']], ['Timezone', $report['timezone']]];
    foreach (['movement_watermark' => 'Movement evidence through ID', 'correction_watermark' => 'Correction evidence through ID'] as $key => $label) {
        if (isset($report[$key])) $facts[] = [$label, $report[$key]];
    }
    $metadata = '';
    foreach ($facts as [$label, $value]) $metadata .= '<dt>' . $label . '</dt><dd>' . $escape($value) . '</dd>';
    $metrics = '';
    foreach (smartflow_report_classification_labels() as $key => $label) $metrics .= '<tr><td>' . $label . '</td><td>' . $escape($report['compliance'][$key]['count']) . '</td><td>' . $escape($report['compliance'][$key]['percent']) . '%</td></tr>';
    $offices = '';
    foreach ($report['office_totals'] as $office) $offices .= '<tr><td>' . $escape($office['office_name']) . '</td><td>' . $escape($office['office_code']) . '</td><td>' . $escape($office['docs_processed']) . '</td>'
        . '<td>' . $escape($office['forwarded_stays'] ?? '—') . '</td><td>' . (($office['avg_hours_at_office'] ?? null) === null ? '—' : $escape($office['avg_hours_at_office'])) . '</td><td>' . $escape($office['open_stays'] ?? '—') . '</td></tr>';
    $flow = '';
    if (isset($report['completion'])) {
        $completion = $report['completion'];
        $flow .= '<section class="keep"><h2>Trail completion at cutoff</h2><p><strong>' . $escape($completion['completed']) . ' of ' . $escape($completion['of']) . ((string)$completion['of'] === '1' ? ' folder' : ' folders')
            . ($completion['percent'] === null ? '' : ' (' . $escape($completion['percent']) . '%)') . '</strong> had a complete or filed custody trail.</p><p>' . $escape($completion['basis']) . '</p></section>';
    }
    if (isset($report['processing_time'])) {
        $time = $report['processing_time'];
        $flow .= '<section class="keep"><h2>Time at offices</h2><p><strong>' . ($time['average_hours'] === null ? 'No folders were sent in this period' : 'Average ' . $escape($time['average_hours']) . ' hours at an office before sending')
            . '</strong> · ' . $escape($time['forwarded_stays']) . ((string)$time['forwarded_stays'] === '1' ? ' time sent' : ' times sent') . ' · ' . $escape($time['open_stays']) . ' still at the office, not sent yet.</p><p>' . $escape($time['basis']) . '</p></section>';
    }
    // The counting note sits under the figures it explains; the notes about the two registers open the attached pages.
    $classificationNote = '<p class="note">' . $escape($report['classification_note'] ?? 'Receipt classifications use 72 calendar hours; they do not measure desk-deadline compliance.') . '</p>';
    $outstanding = '<p><strong>Outstanding transfers at cutoff: ' . $escape($report['outstanding_transfers'] ?? count($report['outstanding_register'] ?? []))
        . '</strong> · Sent before the period: ' . $escape($report['carried_forward_transfers'] ?? 0) . '</p>';
    $registerNotes = '<p class="note">Activity and outstanding registers overlap; do not add their counts. Outstanding includes earlier transfers with no activity in the selected period. Evidence and receipt waits are bounded by the report cutoff.</p>'
        . '<p class="note">Custody evidence also uses the recorded event watermarks. Folder titles and personnel/office names reflect current records.</p>';
    $signature = '<section class="sign" aria-label="Signature"><div class="who"><p class="role">Prepared by</p><div class="line"></div><p class="name">' . $escape($report['prepared_by']) . '</p>'
        . '<p class="hint">Signature over printed name</p></div><div class="when"><p class="role">Date signed</p><div class="line"></div></div></section>';
    $registers = '<section class="attached">' . $registerNotes . smartflow_report_register_print('Activity register', $report['activity_register'] ?? [])
        . smartflow_report_register_print('Outstanding transfers at cutoff', $report['outstanding_register'] ?? []) . '</section>';
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<title>' . $escape('Custody report - COA support summary - ' . $report['period_label']) . '</title><style>' . smartflow_report_print_css($municipality) . '</style></head><body>'
        . '<div class="toolbar"><button type="button" onclick="window.print()">Print / Save PDF</button></div><main class="sheet">'
        . '<header class="letterhead"><p class="org">' . $escape($municipality) . '</p><h1>Custody report</h1><p class="subtitle">COA support summary · ' . $escape($report['period_label']) . '</p></header>'
        . '<p class="statement">' . $escape(smartflow_report_support_statement()) . '</p><dl>' . $metadata . '</dl>'
        . '<p><strong>Documents in period: ' . $escape($report['totals']['documents_in_period']) . '</strong></p>'
        . '<section class="keep"><h2>Receipt classifications</h2><table class="classes"><thead><tr><th>Classification</th><th>Documents</th><th>Percent</th></tr></thead><tbody>' . $metrics . '</tbody></table>' . $classificationNote . '</section>'
        . $signature
        . $flow
        . '<h2>By office</h2><table class="offices"><thead><tr><th>Office</th><th>Code</th><th>Distinct documents</th><th>Times sent</th><th>Average hours at office</th><th>Still at office</th></tr></thead><tbody>' . $offices . '</tbody></table><p class="note">Office totals may overlap when documents pass through several offices.</p>'
        . $outstanding . $registers . '</main></body></html>';
}
