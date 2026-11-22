<?php
declare(strict_types=1);
// The printed/PDF and CSV custody support summary: letterhead, support statement, "Prepared by" signature block,
// the same words as the report page, page layout rules and escaping. Pure functions on a synthetic report array:
// no database, no network, no operational data. SMARTFLOW_REPORT_HELPER_DIR points the checks at another copy of the
// two helper files (used to prove the checks fail when the helpers are deliberately broken).
set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    throw new ErrorException($message, 0, $severity, $file, $line);
});
$dir = getenv('SMARTFLOW_REPORT_HELPER_DIR') ?: __DIR__ . '/../backend/backend/api';
require $dir . '/report-export-helper.php';
require $dir . '/report-register-helper.php';

$checks = 0;
$check = function (bool $passed, string $message) use (&$checks): void {
    if (!$passed) throw new RuntimeException('FAIL ' . $message);
    $checks++;
    echo "PASS $message\n";
};
$escape = static fn(string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$csvRows = static function (string $csv): array {
    $lines = explode("\r\n", substr($csv, 3));
    return array_map(static fn(string $line): array => str_getcsv($line, ',', '"', ''), $lines);
};
$findRow = static function (array $rows, string $first): ?array {
    foreach ($rows as $row) if (($row[0] ?? null) === $first) return $row;
    return null;
};
// A detail line of the CSV is ONE text cell, "Label: value", so it is found whole rather than by its first cell.
$hasLine = static fn(array $rows, string $line): bool => in_array([$line], $rows, true);
// The words a reader sees: style blocks dropped, every tag replaced by a space so neighbouring cells cannot fuse into one word.
$text = static fn(string $html): string => html_entity_decode((string)preg_replace('/<[^>]+>/', ' ', (string)preg_replace('#<style>.*?</style>#s', ' ', $html)), ENT_QUOTES, 'UTF-8');

$doc = static fn(array $changes = []): array => array_merge([
    'document_id' => 'DOC-2026-000001', 'title' => 'Payroll folder', 'type' => 'Others: Supporting schedules', 'current_status' => 'IN',
    'current_office_name' => 'Accounting Office', 'current_office_code' => 'ACC', 'destination_office_name' => null, 'destination_office_code' => null,
    'classification' => 'on_time', 'last_scanned_at' => '2026-11-12 09:00:00', 'recorded_by' => 'Ana Reyes', 'last_received_at' => '2026-11-12 09:00:00',
    'received_by' => 'Ana Reyes', 'last_sent_at' => '2026-11-11 15:00:00', 'sent_by' => 'Ben Cruz', 'movement_count' => 4, 'receipt_wait_hours' => null, 'carried_forward' => false,
], $changes);
$register = [
    $doc(),
    $doc(['document_id' => 'DOC-2026-000002', 'title' => 'Voucher batch', 'current_status' => 'OUT', 'current_office_name' => 'Engineering Office', 'current_office_code' => 'ENG',
        'destination_office_name' => 'Accounting Office', 'destination_office_code' => 'ACC', 'classification' => 'unforwarded', 'movement_count' => 1, 'receipt_wait_hours' => 1,
        'last_received_at' => null, 'received_by' => null]),
    $doc(['document_id' => 'DOC-2026-000003', 'title' => 'Late folder', 'classification' => 'delayed', 'movement_count' => 6]),
    $doc(['document_id' => 'DOC-2026-000004', 'title' => 'Earlier send', 'current_status' => 'OUT', 'current_office_name' => 'Budget Office', 'current_office_code' => 'BUD',
        'destination_office_name' => 'Treasury Office', 'destination_office_code' => 'TRE', 'classification' => 'unforwarded', 'receipt_wait_hours' => 121, 'carried_forward' => true]),
    $doc(['document_id' => 'DOC-2026-000005', 'title' => '=cmd|\' /C calc\'!A0', 'recorded_by' => 'Named <Sender>', 'classification' => 'mystery']),
];
$report = [
    'success' => true, 'period' => 'month', 'month' => '2026-11', 'period_label' => 'November 2026', 'period_start' => '2026-11-01 00:00:00',
    'period_end' => '2026-11-20 16:30:00', 'generated_at' => '2026-11-20 16:30:00', 'timezone' => 'Asia/Manila', 'scope' => 'Municipal system (all offices)',
    'prepared_by' => 'Maria Santos · Accounting Office', 'movement_watermark' => 482, 'correction_watermark' => 3,
    'classification_note' => smartflow_report_classification_note(), 'outstanding_transfers' => 3, 'carried_forward_transfers' => 2,
    'totals' => ['documents_in_period' => 12, 'this_office_documents' => 5],
    'compliance' => ['on_time' => ['count' => 7, 'percent' => 58.3], 'unforwarded' => ['count' => 3, 'percent' => 25], 'delayed' => ['count' => 2, 'percent' => 16.7]],
    'completion' => ['completed' => 4, 'of' => 12, 'percent' => 33.3, 'basis' => 'Completion basis sentence.'],
    'processing_time' => ['average_hours' => 4.9, 'forwarded_stays' => 15, 'open_stays' => 10, 'basis' => 'Time basis sentence.'],
    'office_totals' => [
        ['office_name' => 'Engineering Office', 'office_code' => 'ENG', 'docs_processed' => 7, 'forwarded_stays' => 4, 'avg_hours_at_office' => 5, 'open_stays' => 2],
        ['office_name' => 'Mayor\'s Office', 'office_code' => 'MAY', 'docs_processed' => 0, 'forwarded_stays' => null, 'avg_hours_at_office' => null, 'open_stays' => null],
    ],
    'activity_register' => $register, 'outstanding_register' => [$register[1], $register[3]],
];
$municipality = 'Municipality of Urbiztondo';
$labels = ['On time / in process', 'Awaiting receipt', 'Late receipt'];
$statement = smartflow_report_support_statement();
$csv = smartflow_report_csv($report);
$print = smartflow_report_print($report);
$rows = $csvRows($csv);
$style = preg_match('#<style>(.*?)</style>#s', $print, $match) ? $match[1] : '';

// Letterhead, title and period ----------------------------------------------------------------------------------------------
$check(smartflow_report_municipality() === $municipality, 'the municipality is named once, in the helper');
foreach (['backend/backend/api/qr-label.php', 'web/src/components/Layout.jsx'] as $source) {
    $check(str_contains((string)file_get_contents(__DIR__ . '/../' . $source), $municipality), "$source names the municipality in the same words");
}
$check(str_contains($print, '<p class="org">' . $municipality . '</p>') && substr_count($print, '<h1>') === 1 && str_contains($print, '<h1>Custody report</h1>')
    && str_contains($print, '<p class="subtitle">COA support summary · November 2026</p>'), 'the printout opens with the municipality, the title and the period');
$check(str_contains($print, '<title>Custody report - COA support summary - November 2026</title>'), 'the page title names the period, so a saved PDF has a useful default file name');
$check(strpos($print, 'class="letterhead"') < strpos($print, 'class="statement"') && strpos($print, 'class="statement"') < strpos($print, '<dl>'), 'letterhead, support statement and details are in that order');
$check(substr($csv, 0, 3) === "\xEF\xBB\xBF" && $rows[0] === [$municipality] && $rows[1] === ['Custody report: COA support summary'] && $rows[2] === ['Period: November 2026'],
    'the CSV opens with the municipality, the title and the period');
$check($hasLine($rows, 'Prepared by: Maria Santos · Accounting Office') && $hasLine($rows, 'Through: 2026-11-20 16:30:00'), 'the CSV keeps who prepared it and the cutoff');

// The top of the CSV in a spreadsheet ---------------------------------------------------------------------------------------------
// Excel turns a lone "November 2026" cell into the date Nov-26, shows a date and time as ######## in a narrow column, and cuts a label in
// column A short when the next cell holds a value. So each detail line is ONE text cell, "Label: value", which Excel leaves alone and lets run across the sheet.
$expectedTop = [$municipality, 'Custody report: COA support summary', 'Period: November 2026', 'From: 2026-11-01 00:00:00', 'Through: 2026-11-20 16:30:00',
    'Scope: Municipal system (all offices)', 'Prepared by: Maria Santos · Accounting Office', 'Generated at: 2026-11-20 16:30:00', 'Timezone: Asia/Manila',
    'Movement evidence through ID: 482', 'Correction evidence through ID: 3', 'Source: SmartFlow custody scan logs', 'Note: ' . $statement, 'Documents in period: 12'];
$check(array_search([null], $rows, true) === count($expectedTop) && array_slice($rows, 0, count($expectedTop)) === array_map(static fn(string $line): array => [$line], $expectedTop),
    'every line above the first table is one text cell, "Label: value", in this order');
foreach (['Completion basis: Completion basis sentence.', 'Time-at-office basis: Time basis sentence.', 'Classification basis: ' . $report['classification_note'],
    'Outstanding transfers at cutoff: 3', 'Sent before the period: 2'] as $line) {
    $check($hasLine($rows, $line), 'the CSV keeps this line in one cell: ' . substr($line, 0, 44));
}
$check(count(array_filter($rows, static fn(array $row): bool => count($row) === 2)) === 0, 'no two-cell label and value row is left; only the tables use more than one cell');
$formula = $csvRows(smartflow_report_csv([...$report, 'prepared_by' => '=HYPERLINK("http://example.test","x")', 'scope' => '@SUM(1+1)']));
$check($hasLine($formula, 'Prepared by: =HYPERLINK("http://example.test","x")') && $hasLine($formula, 'Scope: @SUM(1+1)'),
    'a detail line that holds a formula-looking name is text: it starts with its label, so no spreadsheet runs it');

// The support statement --------------------------------------------------------------------------------------------------------
$check(str_contains($print, '<p class="statement">' . $statement . '</p>') && $hasLine($rows, 'Note: ' . $statement), 'the printout and the CSV carry the same support statement');
$check(str_contains($statement, 'support summary') && str_contains($statement, 'not a financial report') && str_contains($statement, 'does not check or certify'), 'the statement says what the summary is and is not');
$check(preg_match('/\b(?:compliant|compliance|approved|verified|audited)\b/i', $statement) === 0, 'the statement does not claim compliance, approval or audit');
$closing = smartflow_report_closing_line();
$check($closing === 'Custody support only. Pair with the required financial reports.' && $findRow($rows, $closing) === [$closing] && str_contains($style, '@bottom-center{content:"' . $closing . '"'),
    'the closing support-only line ends the CSV and sits in the middle of every printed page footer');
$check(!str_contains($print, '<footer') && str_contains($print, '<dt>Source</dt><dd>SmartFlow custody scan logs</dd>')
    && str_contains($print, '</tbody></table><p class="note">Office totals may overlap when documents pass through several offices.</p>'),
    'nothing is printed after the last register, so a last page is never a lone footer; the source and the overlap note sit with the details and the office table');

// The "Prepared by" signature block ----------------------------------------------------------------------------------------
$check(substr_count($print, 'class="sign"') === 1 && str_contains($print, '<p class="role">Prepared by</p><div class="line"></div><p class="name">Maria Santos · Accounting Office</p><p class="hint">Signature over printed name</p>')
    && str_contains($print, '<p class="role">Date signed</p><div class="line"></div>'), 'one signature block: a line over the printed name and office, and a date line');
$check(strpos($print, 'Receipt classifications') < strpos($print, 'class="sign"') && strpos($print, 'class="sign"') < strpos($print, 'Trail completion at cutoff') && strpos($print, 'class="sign"') < strpos($print, 'class="attached"'),
    'the signature follows the three classification figures, before the details and the attached registers, so it always has content after it and never prints alone');
$hostile = smartflow_report_print([...$report, 'prepared_by' => '<script>alert(1)</script> · Accounting Office']);
$check(!str_contains($hostile, '<script') && str_contains($hostile, '&lt;script&gt;alert(1)&lt;/script&gt; · Accounting Office'), 'the printed name is escaped');
$check(!str_contains($print, '<script') && str_contains($print, 'onclick="window.print()"'), 'the page has no script tag; the print button uses an inline handler');

// The same words as the report page -----------------------------------------------------------------------------------------
$check(array_values(smartflow_report_classification_labels()) === $labels, 'the three classification words are On time / in process, Awaiting receipt and Late receipt');
$web = (string)file_get_contents(__DIR__ . '/../web/src/components/ReportRegister.jsx');
$check(preg_match("/on_time: '([^']+)', unforwarded: '([^']+)', delayed: '([^']+)'/", $web, $match) === 1 && array_slice($match, 1) === $labels, 'the web register uses the same three words');
$page = (string)file_get_contents(__DIR__ . '/../web/src/pages/AdminReportsPage.jsx');
$check(preg_match("/\['on_time', '([^']+)'.*?\['unforwarded', '([^']+)'.*?\['delayed', '([^']+)'/s", $page, $match) === 1 && array_slice($match, 1) === $labels, 'the web summary figures use the same three words');
$dart = (string)file_get_contents(__DIR__ . '/../mobile/flutter/lib/screens/admin/custody_report_register.dart');
$check(preg_match("/'on_time': '([^']+)',\s*'unforwarded': '([^']+)',\s*'delayed': '([^']+)'/", $dart, $match) === 1 && array_slice($match, 1) === $labels, 'the Android register uses the same three words');
$check(smartflow_report_classification_label('on_time') === $labels[0] && smartflow_report_classification_label('unforwarded') === $labels[1] && smartflow_report_classification_label('delayed') === $labels[2]
    && smartflow_report_classification_label('mystery') === 'Classification unavailable', 'an unknown classification is never shown as on time');
$check($findRow($rows, 'Receipt classification') === ['Receipt classification', 'Documents', 'Percent'] && $findRow($rows, 'On time / in process') === ['On time / in process', '7', '58.3']
    && $findRow($rows, 'Awaiting receipt') === ['Awaiting receipt', '3', '25'] && $findRow($rows, 'Late receipt') === ['Late receipt', '2', '16.7'], 'the CSV summary rows use those words with the same figures');
$check(str_contains($print, '<td>On time / in process</td><td>7</td><td>58.3%</td>') && str_contains($print, '<td>Awaiting receipt</td><td>3</td><td>25%</td>')
    && str_contains($print, '<td>Late receipt</td><td>2</td><td>16.7%</td>'), 'the printed summary rows use those words with the same figures');
$note = smartflow_report_classification_note();
$check(str_contains($note, 'Late receipt') && str_contains($note, 'Awaiting receipt') && str_contains($note, 'On time / in process') && str_contains($note, '72 calendar hours'), 'the counting note uses the same words');
foreach (['printed summary' => $text($print), 'CSV' => $csv, 'counting note' => $note] as $name => $content) {
    $check(preg_match('/forward|delayed|in custody/i', $content) === 0, "the $name has none of the older words (forwarded, Delayed, in custody)");
    $check(preg_match('/\b(?:IN|OUT)\b/', $content) === 0, "the $name does not use the IN or OUT movement codes");
}
$check(str_contains($print, 'Awaiting receipt · Engineering Office (ENG) → Accounting Office (ACC)') && str_contains($print, 'In office · Accounting Office (ACC)')
    && str_contains($print, 'Received: 2026-11-12 09:00:00') && str_contains($print, 'Sent: 2026-11-11 15:00:00'), 'the printed register says Awaiting receipt, In office, Received and Sent');

// Numbers and columns stay as they were ------------------------------------------------------------------------------------
foreach (['<strong>Documents in period: 12</strong>', '4 of 12 folders (33.3%)', 'Average 4.9 hours at an office before sending', '15 times sent', '10 still at the office, not sent yet.',
    '<td>ENG</td><td>7</td><td>4</td><td>5</td><td>2</td>', '<td>MAY</td><td>0</td><td>—</td><td>—</td><td>—</td>', 'Outstanding transfers at cutoff: 3</strong> · Sent before the period: 2',
    '<th>Times sent</th>', 'Average hours at office', 'Movement evidence through ID</dt><dd>482', 'Correction evidence through ID</dt><dd>3', '2026-11-01 00:00:00 through 2026-11-20 16:30:00',
    'Mayor&#039;s Office'] as $needle) $check(str_contains($print, $needle), "the printout keeps: $needle");
$check($hasLine($rows, 'Documents in period: 12') && $findRow($rows, 'Complete or filed') === ['Complete or filed', '4', '33.3']
    && $findRow($rows, 'All offices') === ['All offices', '4.9', '15', '10'] && $hasLine($rows, 'Outstanding transfers at cutoff: 3')
    && $hasLine($rows, 'Sent before the period: 2') && $hasLine($rows, 'Movement evidence through ID: 482')
    && $findRow($rows, 'Engineering Office') === ['Engineering Office', 'ENG', '7', '4', '5', '2'] && $hasLine($rows, 'Source: SmartFlow custody scan logs'), 'the CSV keeps its figures and their order');
$headers = array_values(array_filter($rows, static fn(array $row): bool => ($row[0] ?? null) === 'Folder ID'));
$expectedHeader = ['Folder ID', 'Title', 'Type', 'Receipt classification', 'Custody status', 'Current / sending office', 'Destination', 'Latest movement at', 'Recorded by', 'Last received at', 'Received by',
    'Last sent at', 'Sent by', 'Receipt wait (hours)', 'Movements through cutoff', 'Sent before the period'];
$check(count($headers) === 2 && $headers[0] === $expectedHeader && $headers[1] === $expectedHeader, 'both CSV registers keep their 16 columns in the same order');
$second = $findRow($rows, 'DOC-2026-000002');
$check($second !== null && $second[3] === 'Awaiting receipt' && $second[4] === 'Awaiting receipt' && $second[5] === 'Engineering Office (ENG)' && $second[6] === 'Accounting Office (ACC)' && $second[13] === '1' && $second[15] === 'No',
    'a CSV register row keeps its custody, destination and receipt wait');
$fifth = $findRow($rows, 'DOC-2026-000005');
$check($fifth !== null && $fifth[1] === "'=cmd|' /C calc'!A0" && $fifth[3] === 'Classification unavailable', 'a title that looks like a spreadsheet formula is still neutralised in the CSV');
$check(str_contains($print, 'Named &lt;Sender&gt;') && !str_contains($print, 'Named <Sender>'), 'names in the printed register are escaped');
$check(preg_match('/(?<!\r)\n/', $csv) === 0 && substr_count($csv, "\r\n") > 20, 'every CSV line ends with CRLF');

// Page layout for paper -----------------------------------------------------------------------------------------------------
$check(str_contains($style, 'size:A4 landscape') && str_contains($style, 'thead{display:table-header-group}') && str_contains($style, 'tr{break-inside:avoid}'), 'paper is A4 landscape; table headers repeat and rows are not split');
$check(str_contains($style, '.attached{break-before:page;page-break-before:always}') && strpos($print, 'class="attached"') < strpos($print, 'Activity register (5 folders)'), 'the registers start on a new page');
$check(str_contains($print, '</tbody></table><p class="note">' . $escape($note) . '</p>'), 'the counting note sits right under the three classification figures');
$check(strpos($print, 'class="attached"') < strpos($print, 'Activity and outstanding registers overlap') && strpos($print, 'class="attached"') < strpos($print, 'Custody evidence also uses the recorded event watermarks'),
    'the notes about the two registers open the attached pages');
$check(strpos($print, 'Outstanding transfers at cutoff: 3') < strpos($print, 'class="attached"'), 'the outstanding transfers figure is part of the summary pages, before the attached registers');
$check(str_contains($style, '.sign{') && str_contains($style, 'break-inside:avoid'), 'the signature block is kept on one page');
$check(str_contains($style, '.keep{break-inside:avoid}') && str_contains($print, '<section class="keep"><h2>Receipt classifications</h2>') && str_contains($print, '<section class="keep"><h2>Trail completion at cutoff</h2>')
    && str_contains($print, '<section class="keep"><h2>Time at offices</h2>'), 'each figure block is kept together on one page, with its heading');
$check(str_contains($style, '@media screen and (max-width:760px)') && !str_contains($style, '@media (max-width:760px)'), 'the narrow-screen layout applies to screens only, so a browser that prints at a narrow width keeps the paper layout');
$check(str_contains($style, '@media print{') && str_contains($style, '.toolbar{display:none}'), 'the print button is hidden on paper');
$check(str_contains($style, '@bottom-right{content:"Page " counter(page) " of " counter(pages)') && str_contains($style, '@bottom-left{content:"' . $municipality . ' · SmartFlow custody report"'), 'each page is numbered and names the municipality');
$styled = smartflow_report_print([...$report, 'period_label' => 'Nov"; } body{display:none} /*', 'prepared_by' => 'Zed"; } /* · Office']);
$styleOnly = preg_match('#<style>(.*?)</style>#s', $styled, $match) ? $match[1] : null;
$check($styleOnly === $style && !str_contains($styled, 'Nov"; }') && str_contains($styled, 'Nov&quot;; } body{display:none} /*'), 'report data never reaches the style block and is escaped elsewhere');

// Empty and partial reports ----------------------------------------------------------------------------------------------------
$empty = smartflow_report_print([...$report, 'activity_register' => [], 'outstanding_register' => []]);
$check(str_contains($empty, 'Activity register (0 folders)') && str_contains($empty, 'Outstanding transfers at cutoff (0 folders)') && substr_count($empty, 'No folders in this register.') === 2, 'empty registers say so');
$one = smartflow_report_print([...$report, 'activity_register' => [$register[1]], 'outstanding_register' => [$register[1]]]);
$check(str_contains($one, 'Activity register (1 folder)') && str_contains($one, '1 recorded movement through cutoff') && str_contains($one, 'Receipt wait: 1 hour<') && !str_contains($one, '1 hours'), 'one folder, one movement and one hour are written in the singular');
$check(str_contains($print, 'Receipt wait: 121 hours') && str_contains($print, '<br>Sent before the period</td>') && str_contains($print, '6 recorded movements through cutoff'), 'plural wording, receipt waits and earlier sends are kept');
$single = [...$report, 'completion' => ['completed' => 0, 'of' => 1, 'percent' => 0, 'basis' => 'b'], 'processing_time' => ['average_hours' => 2, 'forwarded_stays' => 1, 'open_stays' => 1, 'basis' => 'b']];
$singleText = $text(smartflow_report_print($single));
$check(str_contains($singleText, '0 of 1 folder (0%)') && preg_match('/(?<!\d)1 folders/', $singleText) === 0 && str_contains($singleText, '1 time sent') && !str_contains($singleText, '1 times sent'),
    'one folder and one send in the figures are written in the singular, as on the report page');
$check(str_contains($print, '4 of 12 folders (33.3%)') && str_contains($print, '15 times sent'), 'more than one folder and send are still plural');
// The button on the printout says what the button on the report page and in the Android app says.
$check(str_contains($print, '<div class="toolbar"><button type="button" onclick="window.print()">Print / Save PDF</button></div>') && !str_contains($print, 'Save as PDF')
    && str_contains($page, '>Print / Save PDF</button>') && str_contains((string)file_get_contents(__DIR__ . '/../mobile/flutter/lib/screens/admin/admin_widgets.dart'), "label: 'Print / Save PDF'"),
    'the printout button says Print / Save PDF, the same words as the report page and the Android app');
$quiet = $report;
unset($quiet['completion'], $quiet['processing_time'], $quiet['movement_watermark'], $quiet['correction_watermark'], $quiet['classification_note'], $quiet['outstanding_transfers'], $quiet['carried_forward_transfers']);
$quietPrint = smartflow_report_print($quiet);
$quietCsv = smartflow_report_csv($quiet);
$check(!str_contains($quietPrint, 'Trail completion') && !str_contains($quietPrint, 'Time at offices') && !str_contains($quietPrint, 'Movement evidence through ID') && str_contains($quietPrint, 'class="sign"')
    && !str_contains($quietCsv, 'Trail completion') && !str_contains($quietCsv, 'Movement evidence through ID') && str_contains($quietCsv, $municipality), 'a report without the optional parts still prints and downloads, without notices');
$none = [...$report, 'completion' => ['completed' => 0, 'of' => 0, 'percent' => null, 'basis' => 'b'], 'processing_time' => ['average_hours' => null, 'forwarded_stays' => 0, 'open_stays' => 0, 'basis' => 'b']];
$check(str_contains(smartflow_report_print($none), 'No folders were sent in this period') && !str_contains(smartflow_report_print($none), '0 of 0 folders (') && str_contains(smartflow_report_csv($none), 'No folders sent'),
    'a period with no completion rate or average shows no invented figure');

echo "$checks report export format checks passed\n";
