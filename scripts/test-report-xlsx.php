<?php
declare(strict_types=1);
// The Excel (.xlsx) custody support summary: a workbook built from the same report as the CSV and the printout, with the values kept
// as typed text and numbers, a width for every column, and no formula anywhere. Pure functions on a synthetic report array: no database,
// no network, no operational data. The file is read back with scripts/xlsx-test-reader.php, which is written apart from the code that
// makes it. SMARTFLOW_REPORT_HELPER_DIR points the checks at another copy of the helper files (used to prove the checks fail when the
// helpers are deliberately broken).
set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    throw new ErrorException($message, 0, $severity, $file, $line);
});
$dir = getenv('SMARTFLOW_REPORT_HELPER_DIR') ?: __DIR__ . '/../backend/backend/api';
require $dir . '/report-export-helper.php';
require $dir . '/report-register-helper.php';
require $dir . '/report-xlsx-helper.php';
require __DIR__ . '/xlsx-test-reader.php';

$checks = 0;
$check = function (bool $passed, string $message) use (&$checks): void {
    if (!$passed) throw new RuntimeException('FAIL ' . $message);
    $checks++;
    echo "PASS $message\n";
};
$throws = static function (callable $action, string $class): bool {
    try { $action(); } catch (Throwable $error) { return $error instanceof $class; }
    return false;
};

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
$footer = '&L&9Municipality of Urbiztondo · SmartFlow custody report&C&9Custody support only. Pair with the required financial reports.&R&9Page &P of &N';
$bytes = smartflow_report_xlsx($report);
$book = smartflow_test_read_xlsx($bytes);
$summary = $book['sheets']['Summary'];
$activity = $book['sheets']['Activity register'];
$outstanding = $book['sheets']['Outstanding transfers'];
$cell = static fn(array $sheet, int $row, int $column): ?array => $sheet['cells'][$row][$column] ?? null;
$valueAfter = static function (array $sheet, string $label) {
    $row = smartflow_test_find_row($sheet, $label);
    return $row === null ? null : ($sheet['cells'][$row][1] ?? null);
};

// The file as a package ----------------------------------------------------------------------------------------------------------
$expectedParts = ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml',
    'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml'];
$partNames = array_keys($book['parts']);
sort($partNames);
$check(str_starts_with($bytes, "PK\x03\x04"), 'the file starts the way every zip file does');
$check($partNames === $expectedParts && array_key_first($book['parts']) === '[Content_Types].xml',
    'the zip holds exactly the nine parts of a workbook, the content list first, and every size, checksum and XML part reads back');
$types = $book['parts']['[Content_Types].xml'];
$check(substr_count($types, 'worksheet+xml') === 3 && str_contains($types, 'spreadsheetml.sheet.main+xml') && str_contains($types, 'spreadsheetml.styles+xml')
    && str_contains($types, 'core-properties+xml') && str_contains($book['parts']['_rels/.rels'], 'Target="xl/workbook.xml"'), 'every part has the content type and the relationship Excel looks for');
$check($book['names'] === ['Summary', 'Activity register', 'Outstanding transfers'], 'the sheets are the summary and the two registers, in that order');
$check(!array_filter($book['names'], static fn(string $name): bool => strlen($name) > 31 || preg_match('/[\[\]:*?\/\\\\]/', $name) === 1), 'every sheet name is one Excel accepts');
$check(str_contains($book['parts']['xl/worksheets/sheet1.xml'], 'tabSelected="1"') && !str_contains($book['parts']['xl/worksheets/sheet2.xml'], 'tabSelected'), 'the file opens on the summary');
$check(array_filter($book['entries'], static fn(array $entry): bool => $entry['method'] === 8 && $entry['compressed'] < $entry['size']) !== []
    && !array_filter($book['entries'], static fn(array $entry): bool => $entry['time'] !== 0 || $entry['date'] !== 33 || $entry['flags'] !== 0x0800),
    'parts are compressed, and every stored time is the same fixed date, so equal reports give equal files');
$check(smartflow_report_xlsx($report) === $bytes && smartflow_report_xlsx([...$report, 'period_label' => 'December 2026']) !== $bytes, 'the same report always gives the same bytes, and a different report does not');
$check(str_contains($book['parts']['docProps/core.xml'], '<dc:title>Custody report - COA support summary - ' . $report['period_label'] . '</dc:title>') && str_contains($book['parts']['docProps/core.xml'], '<dc:creator>SmartFlow</dc:creator>'),
    'the file properties carry a title with the period, and say SmartFlow made the file');

// The summary sheet --------------------------------------------------------------------------------------------------------------
$check($cell($summary, 1, 0)['value'] === 'Municipality of Urbiztondo' && $cell($summary, 2, 0)['value'] === 'Custody report: COA support summary'
    && $cell($summary, 3, 0)['value'] === smartflow_report_support_statement() && in_array('A3:F3', $summary['merges'], true), 'the letterhead, the title and the support statement open the summary');
$details = [['Period', 'November 2026', 'text'], ['From', '2026-11-01 00:00:00', 'text'], ['Through', '2026-11-20 16:30:00', 'text'], ['Scope', 'Municipal system (all offices)', 'text'],
    ['Prepared by', 'Maria Santos · Accounting Office', 'text'], ['Generated at', '2026-11-20 16:30:00', 'text'], ['Timezone', 'Asia/Manila', 'text'],
    ['Movement evidence through ID', '482', 'number'], ['Correction evidence through ID', '3', 'number'], ['Source', 'SmartFlow custody scan logs', 'text'], ['Documents in period', '12', 'number']];
$wrong = [];
foreach ($details as [$label, $value, $kind]) {
    $found = $valueAfter($summary, $label);
    if ($found === null || $found['value'] !== $value || $found['kind'] !== $kind) $wrong[] = $label;
}
$check($wrong === [], 'every detail line is there with its value, as text or as a number: ' . implode(', ', $wrong));
$period = $valueAfter($summary, 'Period');
$check($period['kind'] === 'text' && $period['xf']['numFmtId'] === 0 && $valueAfter($summary, 'From')['kind'] === 'text',
    'the period and the dates are stored as text, so Excel cannot turn "November 2026" into the date Nov-26 or show a date and time as ########');
$classes = [['On time / in process', '7', '58.3'], ['Awaiting receipt', '3', '25'], ['Late receipt', '2', '16.7']];
$wrong = [];
foreach ($classes as [$label, $count, $percent]) {
    $row = smartflow_test_find_row($summary, $label);
    if ($row === null || $cell($summary, $row, 1)['kind'] !== 'number' || $cell($summary, $row, 1)['value'] !== $count || $cell($summary, $row, 2)['value'] !== $percent || $cell($summary, $row, 2)['kind'] !== 'number') $wrong[] = $label;
}
$check($wrong === [] && smartflow_test_find_row($summary, 'Receipt classification') === 17, 'the three receipt classifications carry their counts and percents as numbers: ' . implode(', ', $wrong));
$percentCell = $cell($summary, smartflow_test_find_row($summary, 'Awaiting receipt'), 2);
$check($book['formats'][$percentCell['xf']['numFmtId']] === '0.0"%"' && $book['formats'][$cell($summary, smartflow_test_find_row($summary, 'All offices'), 1)['xf']['numFmtId']] === '0.0',
    'a percent shows one decimal and a % sign, and an average of hours shows one decimal');
$completeRow = smartflow_test_find_row($summary, 'Complete or filed');
$check($cell($summary, $completeRow, 1)['value'] === '4' && $cell($summary, $completeRow, 2)['value'] === '33.3'
    && $cell($summary, smartflow_test_find_row($summary, 'Folders with activity in the period'), 1)['value'] === '12'
    && $valueAfter($summary, 'Completion basis')['value'] === 'Completion basis sentence.', 'trail completion shows its figures and its counting basis');
$timeRow = smartflow_test_find_row($summary, 'All offices');
$check(smartflow_test_row($summary, $timeRow) === ['All offices', '4.9', '15', '10'] && $valueAfter($summary, 'Time-at-office basis')['value'] === 'Time basis sentence.', 'time at offices shows the average, the times sent, those still at the office and its basis');
$engineering = smartflow_test_find_row($summary, 'Engineering Office');
$mayor = smartflow_test_find_row($summary, 'Mayor\'s Office');
$trimmed = static function (array $row): array {
    while ($row && end($row) === '') array_pop($row);
    return $row;
};
$check(smartflow_test_row($summary, $engineering) === ['Engineering Office', 'ENG', '7', '4', '5', '2'] && $trimmed(smartflow_test_row($summary, $mayor)) === ['Mayor\'s Office', 'MAY', '0'],
    'an office with nothing sent has empty cells, not an invented 0 or an average');
$check(($cell($summary, $mayor, 3)['kind'] ?? 'blank') === 'blank' && ($cell($summary, $mayor, 4)['kind'] ?? 'blank') === 'blank' && ($cell($summary, $mayor, 5)['kind'] ?? 'blank') === 'blank',
    'the empty cells hold no value, not even a styled 0');
$headingRow = smartflow_test_find_row($summary, 'Office');
$check(smartflow_test_row($summary, $headingRow) === ['Office', 'Code', 'Distinct documents processed', 'Times sent', 'Average hours at office before sending', 'Still at office (not sent yet)']
    && $cell($summary, $headingRow, 2)['xf']['horizontal'] === 'right' && $cell($summary, $headingRow, 0)['xf']['horizontal'] === '', 'the office table has its headings, and a heading over numbers sits on the right with them');
$notes = smartflow_report_export_notes();
$check(smartflow_test_find_row($summary, $notes['offices']) !== null && smartflow_test_find_row($summary, $notes['registers']) !== null && smartflow_test_find_row($summary, $notes['evidence']) !== null
    && smartflow_test_find_row($summary, 'Custody support only. Pair with the required financial reports.') !== null, 'the counting notes and the closing line are in the file');
$check($valueAfter($summary, 'Classification basis')['value'] === smartflow_report_classification_note() && $valueAfter($summary, 'Outstanding transfers at cutoff')['value'] === '3'
    && $valueAfter($summary, 'Sent before the period')['value'] === '2', 'the classification basis and the outstanding and carried-forward counts are there');
$check($summary['widths'] === [0 => 46.0, 1 => 18.0, 2 => 22.0, 3 => 18.0, 4 => 28.0, 5 => 28.0], 'the summary has a width for each of its six columns');
$check(($summary['heights'][3] ?? 0) >= 33 && ($summary['heights'][smartflow_test_find_row($summary, 'Classification basis')] ?? 0) >= 48, 'a merged paragraph row is made tall enough, because Excel does not do it for a merged cell');
$check($summary['dimension'] === 'A1:F43' && $summary['orientation'] === 'landscape', 'the summary is one sheet area, printed landscape');
$check($summary['footer'] === $footer && $activity['footer'] === $footer && $outstanding['footer'] === $footer, 'every printed page of every sheet carries the name, the closing line and the page number');

// The registers ---------------------------------------------------------------------------------------------------------------
$headings = ['Folder ID', 'Title', 'Type', 'Receipt classification', 'Custody status', 'Current / sending office', 'Destination', 'Latest movement at', 'Recorded by', 'Last received at', 'Received by',
    'Last sent at', 'Sent by', 'Receipt wait (hours)', 'Movements through cutoff', 'Sent before the period'];
$check(smartflow_test_row($activity, 2) === $headings && smartflow_test_row($outstanding, 2) === $headings, 'both registers have the same 16 headings as the CSV');
$check($cell($activity, 1, 0)['value'] === 'Activity register (5 folders)' && $cell($outstanding, 1, 0)['value'] === 'Outstanding transfers at cutoff (2 folders)', 'each register says how many folders it holds');
$check(smartflow_test_row($activity, 3, 16) === ['DOC-2026-000001', 'Payroll folder', 'Others: Supporting schedules', 'On time / in process', 'In office', 'Accounting Office (ACC)', 'Not recorded',
    '2026-11-12 09:00:00', 'Ana Reyes', '2026-11-12 09:00:00', 'Ana Reyes', '2026-11-11 15:00:00', 'Ben Cruz', '', '4', 'No'], 'a folder in an office is one row with its custody, its evidence and its trail');
$check(smartflow_test_row($activity, 4, 16) === ['DOC-2026-000002', 'Voucher batch', 'Others: Supporting schedules', 'Awaiting receipt', 'Awaiting receipt', 'Engineering Office (ENG)', 'Accounting Office (ACC)',
    '2026-11-12 09:00:00', 'Ana Reyes', 'Not recorded', 'Not recorded', '2026-11-11 15:00:00', 'Ben Cruz', '1', '1', 'No'], 'a folder sent and not yet received shows where it is going, with the wait and no invented receipt');
$check(smartflow_test_row($activity, 6, 16)[13] === '121' && smartflow_test_row($activity, 6, 16)[15] === 'Yes' && smartflow_test_row($activity, 7, 16)[3] === 'Classification unavailable', 'a send from before the period is marked, and an unknown classification is not guessed');
$check(smartflow_test_row($outstanding, 3, 16)[0] === 'DOC-2026-000002' && smartflow_test_row($outstanding, 4, 16)[0] === 'DOC-2026-000004' && !isset($outstanding['cells'][5]), 'the outstanding register holds its own two folders');
$wrong = [];
foreach ([$activity, $outstanding] as $sheet) foreach ($sheet['cells'] as $number => $cells) {
    if ($number < 3) continue;
    foreach ($cells as $column => $one) if (($one['kind'] === 'number') !== in_array($column, [13, 14], true) && !($one['kind'] === 'blank')) $wrong[] = $one['ref'];
}
$check($wrong === [] && $cell($activity, 3, 14)['kind'] === 'number' && $cell($activity, 4, 13)['kind'] === 'number', 'only the wait in hours and the movement count are numbers; IDs, dates, names and statuses are text: ' . implode(', ', $wrong));
$check($cell($activity, 3, 13) === null || $cell($activity, 3, 13)['kind'] === 'blank', 'a wait that does not exist is an empty cell, not a 0');
$crowded = [];
foreach ([$activity, $outstanding] as $sheet) foreach ($sheet['cells'] as $number => $cells) {
    if ($number < 3) continue;
    foreach ([13, 14] as $column) if (isset($cells[$column]) && $cells[$column]['kind'] === 'number' && $cells[$column]['xf']['horizontal'] !== 'left') $crowded[] = $cells[$column]['ref'];
}
$check($crowded === [], 'the two number columns of a register are left aligned like the words beside them, so a count does not touch the Yes or No next to it: ' . implode(', ', $crowded));
// The CSV and the workbook hold the same facts.
$csv = smartflow_report_csv($report);
$csvRows = array_map(static fn(string $line): array => str_getcsv($line, ',', '"', ''), explode("\r\n", substr($csv, 3)));
$csvRegisters = [];
foreach ($csvRows as $index => $cells) {
    if ($cells === ['Activity register'] || $cells === ['Outstanding transfers at cutoff']) {
        $rows = [];
        for ($next = $index + 2; isset($csvRows[$next][1]) && count($csvRows[$next]) === 16; $next++) $rows[] = $csvRows[$next];
        $csvRegisters[$cells[0]] = $rows;
    }
}
$same = static function (array $sheet, array $csvRegister): bool {
    foreach ($csvRegister as $offset => $csvCells) foreach (smartflow_test_row($sheet, $offset + 3, 16) as $column => $value) {
        $csvValue = (string)$csvCells[$column];
        if ($csvValue !== $value && !($csvValue === "'" . $value && preg_match('/^\s*[=+@-]/u', $value) === 1)) return false;
    }
    return count($csvRegister) === count($sheet['cells']) - 2;
};
$check(count($csvRegisters['Activity register']) === 5 && count($csvRegisters['Outstanding transfers at cutoff']) === 2
    && $same($activity, $csvRegisters['Activity register']) && $same($outstanding, $csvRegisters['Outstanding transfers at cutoff']),
    'every register row of the workbook equals its CSV row (the CSV only adds a leading apostrophe to text that could be read as a formula)');
$check($activity['filter'] === 'A2:P7' && $outstanding['filter'] === 'A2:P4' && $activity['freeze'] === [1, 2] && $activity['dimension'] === 'A1:P7',
    'a register has a filter on its headings and keeps the headings and the Folder ID column in view while scrolling');
$names = [];
foreach ($book['defined'] as $defined) $names[$defined['sheet']][$defined['name']] = $defined['value'];
$check(($names[1]['_xlnm._FilterDatabase'] ?? null) === "'Activity register'!\$A\$2:\$P\$7" && ($names[1]['_xlnm.Print_Titles'] ?? null) === "'Activity register'!\$A:\$A,'Activity register'!\$2:\$2"
    && ($names[2]['_xlnm.Print_Titles'] ?? null) === "'Outstanding transfers'!\$A:\$A,'Outstanding transfers'!\$2:\$2" && !isset($names[0]), 'a printed register repeats its headings and Folder ID on every page');
$check(($names[1]['_xlnm.Print_Area'] ?? null) === "'Activity register'!\$A\$2:\$P\$7" && ($names[2]['_xlnm.Print_Area'] ?? null) === "'Outstanding transfers'!\$A\$2:\$P\$4" && !isset($names[0]),
    'a printed register leaves out its title row, which would print cut off beside the repeated Folder ID column, and the summary has no print area');
$check($activity['header'] === '&L&B&11Activity register (5 folders)' && $outstanding['header'] === '&L&B&11Outstanding transfers at cutoff (2 folders)' && $summary['header'] === null
    && strpos($book['parts'][$activity['part']], '<oddHeader>') < strpos($book['parts'][$activity['part']], '<oddFooter>'),
    'each printed register page says which register it is in a page heading that is never cut off, ahead of the footer as Excel requires');
$check($activity['fitToWidth'] === 2 && $outstanding['fitToWidth'] === 2 && $summary['fitToWidth'] === 1 && $activity['orientation'] === 'landscape',
    'a register prints two pages wide, at a size that can be read, and the summary one page wide');
$check(count($activity['widths']) === 16 && min($activity['widths']) >= 13, 'a register has a width for each of its 16 columns');
$wrong = [];
foreach ([$activity, $outstanding] as $sheet) foreach ($sheet['cells'] as $number => $cells) foreach ($cells as $column => $one) {
    if ($number < 3 || $one['xf']['wrap'] || $one['kind'] === 'blank') continue;
    if (mb_strlen($one['value'], 'UTF-8') > $sheet['widths'][$column]) $wrong[] = $one['ref'];
}
$check($wrong === [] && $activity['widths'][7] >= 19 && $activity['widths'][9] >= 19 && $activity['widths'][11] >= 19,
    'every ID, date, status and name fits its column, so Excel never shows ########: ' . implode(', ', $wrong));
$wrapped = array_keys(array_filter($activity['cells'][3], static fn(array $one): bool => $one['xf']['wrap']));
$check($wrapped === [1, 2, 5, 6, 8, 10, 12], 'a long title, type, office or person name wraps inside its column; the fixed words, dates and numbers do not');

// Nothing in the file can run -------------------------------------------------------------------------------------------------
$formulas = [];
$markedWrong = [];
foreach ($book['sheets'] as $name => $sheet) foreach ($sheet['cells'] as $cells) foreach ($cells as $one) {
    if ($one['kind'] === 'formula') $formulas[] = $name . '!' . $one['ref'];
    if ($one['kind'] === 'text' && (preg_match('/^[ \t\r\n\f\v]*[=+@-]/', $one['value']) === 1) !== $one['xf']['quotePrefix']) $markedWrong[] = $name . '!' . $one['ref'];
}
$check($formulas === [] && !preg_grep('/<f[ >\/]/', $book['parts']), 'there is no formula in any cell of any sheet: ' . implode(', ', $formulas));
$danger = $cell($activity, 7, 1);
$check($danger['kind'] === 'text' && $danger['value'] === '=cmd|\' /C calc\'!A0' && $danger['xf']['quotePrefix'], 'a folder title that looks like a formula is kept as exact text and marked as text, so it cannot run');
$check($markedWrong === [], 'only text that could be read as a formula carries the text mark: ' . implode(', ', $markedWrong));
// Which text gets the mark: anything a spreadsheet could read as a formula, also after spaces, a tab or a line break, and nothing else.
$marks = [
    ['=SUM(A1:A9)', true], ['+1+1', true], ['-2+3', true], ['@SUM(1)', true], ['  =1+1', true], ["\t=1+1", true], ["\n@cmd", true], [' - 1', true],
    ['Total - net', false], ['a=b', false], ['2026-11-21', false], ['Mail @ office', false], ['', false], ['   ', false], ['plus + sign', false],
];
$markReport = $report;
foreach ($marks as $index => [$text]) $markReport['activity_register'][] = $doc(['document_id' => 'MARK-' . $index, 'title' => $text]);
$markSheet = smartflow_test_read_xlsx(smartflow_report_xlsx($markReport))['sheets']['Activity register'];
$markWrong = [];
foreach ($marks as $index => [$text, $expected]) {
    $found = $markSheet['cells'][8 + $index][1] ?? null;
    if ($found === null || $found['kind'] !== 'text' || $found['value'] !== $text || $found['xf']['quotePrefix'] !== $expected) $markWrong[] = json_encode($text);
}
$check($markWrong === [], 'text a spreadsheet could read as a formula is marked as text, also after spaces, a tab or a line break, and nothing else is: ' . implode(', ', $markWrong));
$check(smartflow_xlsx_escape('a"b\'c<d>&e') === 'a&quot;b&apos;c&lt;d&gt;&amp;e', 'the XML escape covers quotes as well as angle brackets and ampersands, so it is safe inside an attribute too');
$withAmpersand = new SmartflowXlsxSheet('Test');
$withAmpersand->header = 'Tom & Jerry';
$withAmpersand->text(1, 0, 'x');
$check(str_contains($withAmpersand->xml(false, 'footer'), '<oddHeader>&amp;L&amp;B&amp;11Tom &amp;&amp; Jerry</oddHeader><oddFooter>footer</oddFooter>'),
    'an ampersand in a page heading is doubled, so Excel prints it instead of reading it as a code');
$looks = count(smartflow_xlsx_looks());
$twins = true;
for ($i = 0; $i < $looks; $i++) {
    $plain = $book['xfs'][$i];
    $marked = $book['xfs'][$i + $looks];
    $twins = $twins && !$plain['quotePrefix'] && $marked['quotePrefix'] && array_diff_key($plain, ['quotePrefix' => 1]) === array_diff_key($marked, ['quotePrefix' => 1]);
}
$check(count($book['xfs']) === 2 * $looks && $twins, 'the style table has every look twice, the second time with the text mark and nothing else different');
// Text that is hard on XML.
$hard = [
    ['Tom & Jerry <b>"quoted"</b> \'single\' ]]>', 'markup characters are escaped and come back exactly'],
    ["  padded  ", 'leading and trailing spaces are kept'],
    ["two\nlines\tand a tab", 'a line break and a tab are kept'],
    ['Folder 🗂 ☃ ñ é', 'four-byte and accented characters come back exactly'],
];
$hardReport = $report;
foreach ($hard as $index => [$text]) $hardReport['activity_register'][] = $doc(['document_id' => 'HARD-' . $index, 'title' => $text]);
$hardSheet = smartflow_test_read_xlsx(smartflow_report_xlsx($hardReport))['sheets']['Activity register'];
foreach ($hard as $index => [$text, $message]) $check(($hardSheet['cells'][8 + $index][1]['value'] ?? null) === $text, $message);
$dirty = $doc(['document_id' => "BAD\x00-\x01-\x0B-\x1F-\u{FFFE}-ID", 'title' => "ok\x08\x0C\x1Bgone", 'recorded_by' => "bad utf8 \xC3\x28 \xFF end"]);
$dirtyReport = [...$report, 'activity_register' => [$dirty]];
$dirtyBook = smartflow_test_read_xlsx(smartflow_report_xlsx($dirtyReport));
$check($dirtyBook['sheets']['Activity register']['cells'][3][0]['value'] === 'BAD-----ID' && $dirtyBook['sheets']['Activity register']['cells'][3][1]['value'] === 'okgone',
    'characters XML 1.0 forbids are dropped instead of making the file unreadable');
$check(str_contains($dirtyBook['sheets']['Activity register']['cells'][3][8]['value'], "\u{FFFD}") && str_contains($dirtyBook['sheets']['Activity register']['cells'][3][8]['value'], 'end'),
    'bytes that are not valid UTF-8 are replaced, and the rest of the text and the file survive');
$long = $doc(['title' => str_repeat('A', 40000)]);
$longValue = smartflow_test_read_xlsx(smartflow_report_xlsx([...$report, 'activity_register' => [$long]]))['sheets']['Activity register']['cells'][3][1]['value'];
$check(mb_strlen($longValue, 'UTF-8') === 32767 && str_ends_with($longValue, '…') && str_starts_with($longValue, 'AAAA'), 'text longer than the 32,767 characters a cell can hold is cut, not left to corrupt the file');
$check($throws(static fn() => new SmartflowXlsxSheet('Bad/Name'), InvalidArgumentException::class) && $throws(static fn() => new SmartflowXlsxSheet(str_repeat('x', 32)), InvalidArgumentException::class)
    && $throws(static fn() => new SmartflowXlsxSheet("'quoted"), InvalidArgumentException::class) && $throws(static fn() => new SmartflowXlsxSheet(''), InvalidArgumentException::class)
    && !$throws(static fn() => new SmartflowXlsxSheet(str_repeat('x', 31)), InvalidArgumentException::class), 'a sheet name Excel would refuse is refused here');
$sheet = new SmartflowXlsxSheet('Order');
$sheet->text(1, 3, 'later column first');
$check($throws(static fn() => $sheet->text(1, 2, 'earlier column after'), LogicException::class) && $throws(static fn() => $sheet->text(0, 0, 'row zero'), OutOfRangeException::class)
    && $throws(static fn() => $sheet->text(1, 16384, 'past XFD'), OutOfRangeException::class) && $throws(static fn() => $sheet->text(1048577, 0, 'past the last row'), OutOfRangeException::class),
    'cells must be written left to right and inside the area an Excel sheet has');
$check(smartflow_xlsx_column(0) === 'A' && smartflow_xlsx_column(25) === 'Z' && smartflow_xlsx_column(26) === 'AA' && smartflow_xlsx_column(701) === 'ZZ' && smartflow_xlsx_column(702) === 'AAA' && smartflow_xlsx_column(16383) === 'XFD',
    'column letters run from A to XFD');
$check(smartflow_xlsx_number(12) === '12' && smartflow_xlsx_number(12.5) === '12.5' && smartflow_xlsx_number('121') === '121' && smartflow_xlsx_number('4.9') === '4.9' && smartflow_xlsx_number('-3') === '-3'
    && smartflow_xlsx_number('0') === '0' && smartflow_xlsx_number('0.5') === '0.5', 'plain numbers are written as numbers');
$check(smartflow_xlsx_number('007') === null && smartflow_xlsx_number('1e3') === null && smartflow_xlsx_number('1,000') === null && smartflow_xlsx_number('12abc') === null && smartflow_xlsx_number('') === null
    && smartflow_xlsx_number(null) === null && smartflow_xlsx_number(NAN) === null && smartflow_xlsx_number(INF) === null && smartflow_xlsx_number('1234567890123456') === null && smartflow_xlsx_number(' 5') === null,
    'anything else is not turned into a number: leading zeros, exponents, commas, words, empty, NaN and infinity stay as they are');
$numberSheet = new SmartflowXlsxSheet('Numbers');
$numberSheet->number(1, 0, 12);
$numberSheet->number(1, 1, '007');
$numberSheet->number(1, 2, null);
$numberSheet->number(1, 3, 'No folders sent');
$numberSheet->number(1, 4, '', smartflow_xlsx_style('cell'));
$numberXml = $numberSheet->xml(true, '');
$check(str_contains($numberXml, '<c r="A1"><v>12</v></c>') && str_contains($numberXml, '<c r="B1" t="inlineStr"><is><t xml:space="preserve">007</t></is></c>') && !str_contains($numberXml, 'C1')
    && str_contains($numberXml, 'No folders sent</t>') && str_contains($numberXml, '<c r="E1" s="' . smartflow_xlsx_style('cell') . '"/>'),
    'a number is a number cell, a word or a code stays text, an empty value is no cell, and an empty styled value keeps its look');

// Reports with less in them -----------------------------------------------------------------------------------------------------
$bare = [
    'period_label' => 'Q4 2026', 'period_start' => '2026-10-01 00:00:00', 'period_end' => '2026-12-31 23:59:59', 'generated_at' => '2027-01-02 08:00:00', 'timezone' => 'Asia/Manila',
    'scope' => 'Municipal system (all offices)', 'prepared_by' => 'Maria Santos · Accounting Office', 'totals' => ['documents_in_period' => 0],
    'compliance' => ['on_time' => ['count' => 0, 'percent' => 0], 'unforwarded' => ['count' => 0, 'percent' => 0], 'delayed' => ['count' => 0, 'percent' => 0]],
    'office_totals' => [], 'outstanding_register' => [$register[1]],
];
$bareBook = smartflow_test_read_xlsx(smartflow_report_xlsx($bare));
$bareSummary = $bareBook['sheets']['Summary'];
$check(smartflow_test_find_row($bareSummary, 'Trail completion at cutoff') === null && smartflow_test_find_row($bareSummary, 'Average time at an office before sending') === null
    && smartflow_test_find_row($bareSummary, 'Movement evidence through ID') === null && smartflow_test_find_row($bareSummary, 'Correction evidence through ID') === null,
    'a report without the optional parts has no empty tables and no invented evidence IDs');
$check($valueAfter($bareSummary, 'Classification basis')['value'] === 'Receipt classifications use 72 calendar hours; they do not measure desk-deadline compliance.'
    && $valueAfter($bareSummary, 'Outstanding transfers at cutoff')['value'] === '1' && $valueAfter($bareSummary, 'Sent before the period')['value'] === '0',
    'the default classification basis is used, and the outstanding count falls back to the register it has');
$check($bareBook['sheets']['Activity register']['cells'][1][0]['value'] === 'Activity register (0 folders)' && $bareBook['sheets']['Activity register']['cells'][3][0]['value'] === 'No folders in this register.'
    && $bareBook['sheets']['Activity register']['filter'] === 'A2:P2' && $bareBook['sheets']['Outstanding transfers']['cells'][1][0]['value'] === 'Outstanding transfers at cutoff (1 folder)',
    'an empty register says so, keeps a valid filter, and one folder is written in the singular');
$bareNames = [];
foreach ($bareBook['defined'] as $defined) $bareNames[$defined['sheet']][$defined['name']] = $defined['value'];
$check(($bareNames[1]['_xlnm.Print_Area'] ?? null) === "'Activity register'!\$A\$2:\$P\$3" && ($bareNames[2]['_xlnm.Print_Area'] ?? null) === "'Outstanding transfers'!\$A\$2:\$P\$3"
    && $bareBook['sheets']['Activity register']['header'] === '&L&B&11Activity register (0 folders)' && $bareBook['sheets']['Outstanding transfers']['header'] === '&L&B&11Outstanding transfers at cutoff (1 folder)',
    'an empty register and a one-folder register keep a print area that holds their heading row and their one line, and their page heading');
$unknown = [...$report, 'completion' => [...$report['completion'], 'percent' => null], 'processing_time' => [...$report['processing_time'], 'average_hours' => null]];
$unknownSummary = smartflow_test_read_xlsx(smartflow_report_xlsx($unknown))['sheets']['Summary'];
$unknownRow = smartflow_test_find_row($unknownSummary, 'Complete or filed');
$timeRowUnknown = smartflow_test_find_row($unknownSummary, 'All offices');
$check(($unknownSummary['cells'][$unknownRow][2]['kind'] ?? 'blank') === 'blank' && $unknownSummary['cells'][$timeRowUnknown][1]['value'] === 'No folders sent' && $unknownSummary['cells'][$timeRowUnknown][1]['kind'] === 'text',
    'a rate or an average that does not exist is left empty or says "No folders sent", never a made-up 0');

// A long register ------------------------------------------------------------------------------------------------------------
$many = [];
for ($i = 1; $i <= 3000; $i++) $many[] = $doc(['document_id' => sprintf('DOC-2026-%06d', $i), 'title' => 'Folder number ' . $i, 'receipt_wait_hours' => $i % 7 === 0 ? 24.5 : null, 'movement_count' => $i % 9 + 1]);
$peakBefore = memory_get_peak_usage();
$started = microtime(true);
$bigBytes = smartflow_report_xlsx([...$report, 'activity_register' => $many]);
$seconds = microtime(true) - $started;
$bigBook = smartflow_test_read_xlsx($bigBytes);
$bigSheet = $bigBook['sheets']['Activity register'];
$check(count($bigSheet['cells']) === 3002 && $bigSheet['filter'] === 'A2:P3002' && $bigSheet['cells'][3002][0]['value'] === 'DOC-2026-003000' && $bigSheet['cells'][9][13]['value'] === '24.5' && $bigSheet['cells'][9][13]['kind'] === 'number' && $bigSheet['cells'][16][13]['value'] === '24.5'
    && ($bigSheet['cells'][10][13]['kind'] ?? 'blank') === 'blank' && $bigSheet['cells'][10][14]['value'] === '9',
    'a register of 3,000 folders is written in full, with its filter covering every row');
$check(in_array("'Activity register'!\$A\$2:\$P\$3002", array_column($bigBook['defined'], 'value'), true) && $bigSheet['header'] === '&L&B&11Activity register (3000 folders)', 'its print area and page heading cover the whole long register');
$check($seconds < 10 && memory_get_peak_usage() - $peakBefore < 100 * 1024 * 1024, 'a long register is written quickly and without holding a PHP array for every cell');

// The endpoint ---------------------------------------------------------------------------------------------------------------
$endpoint = (string)file_get_contents($dir . '/reports-summary.php');
$check(str_contains($endpoint, "['json', 'csv', 'xlsx', 'print']") && str_contains($endpoint, "report-xlsx-helper.php") && str_contains($endpoint, "if (\$format !== 'json' && !\$exportAllowed)"),
    'the endpoint knows the xlsx format, loads the writer, and keeps every non-JSON format for Accounting administrators');
$check(preg_match('/if \(\$format === \'xlsx\'\) \{(.*?)\n\}/s', $endpoint, $branch) === 1 && str_contains($branch[1], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    && str_contains($branch[1], 'attachment; filename="SmartFlow-custody-') && str_contains($branch[1], '.xlsx"') && str_contains($branch[1], 'nosniff') && str_contains($branch[1], 'smartflow_report_xlsx($report)')
    && preg_match('/header\(\s*[\'"]Content-Length/i', $branch[1]) !== 1 && strpos($endpoint, "header('Cache-Control: no-store')") < strpos($endpoint, "if (\$format === 'xlsx')"),
    'the xlsx branch sends a download of the right type, never cached, and does not claim a length the web server may change when it compresses');
$check(str_contains((string)file_get_contents(__DIR__ . '/../web/src/pages/AdminReportsPage.jsx'), "exportReport('xlsx')") && str_contains((string)file_get_contents(__DIR__ . '/../web/src/api.js'), 'export async function apiBlob'),
    'the web page asks for the workbook, and reads it as bytes');

echo "$checks report workbook checks passed\n";
