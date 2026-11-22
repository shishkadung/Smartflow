<?php
declare(strict_types=1);

require_once __DIR__ . '/report-export-helper.php';

/**
 * The custody support summary as an Excel workbook (.xlsx), built from the same report array as the CSV and the printout.
 *
 * Why it exists: a CSV has no column widths and no cell types, so Excel guesses. It turns "November 2026" into the date Nov-26,
 * shows a date and time as ######## in a narrow column and cuts a label short. A workbook says both things outright: every value
 * that is text is stored as text, and every column has a width that fits what it holds.
 *
 * Written by hand, because an .xlsx is only a zip of small XML parts: no library and no zip extension are needed. Compression uses
 * zlib's gzdeflate when it is there and stores the parts as they are when it is not. The bytes depend only on the report, so the same
 * report always gives the same file. Every cell is written as typed text or a typed number, never as a formula, so a folder title
 * that starts with "=" is shown as it is and cannot run; such a cell also carries Excel's "text" mark, so it stays text if someone
 * edits it later.
 */

/** XML text: the special characters escaped, none of the characters XML 1.0 forbids, invalid UTF-8 replaced. A cell holds at most 32,767 characters, so longer text is cut rather than making the file unreadable. */
function smartflow_xlsx_escape(mixed $value): string {
    $text = (string)$value;
    $length = function_exists('mb_strlen') ? mb_strlen($text, 'UTF-8') : strlen($text);
    if ($length > 32767) $text = (function_exists('mb_substr') ? mb_substr($text, 0, 32766, 'UTF-8') : substr($text, 0, 32766)) . '…';
    $text = htmlspecialchars($text, ENT_QUOTES | ENT_XML1 | ENT_SUBSTITUTE, 'UTF-8');
    return (string)preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $text);
}

/** The letters of a column, counting from 0: 0 is A, 25 is Z, 26 is AA. */
function smartflow_xlsx_column(int $index): string {
    $letters = '';
    for ($n = $index + 1; $n > 0; $n = intdiv($n - 1, 26)) $letters = chr(65 + ($n - 1) % 26) . $letters;
    return $letters;
}

/** A value written as a number in a cell, or null when it is not a plain number. Identifiers and codes never come through here, so "007" stays the text it is. */
function smartflow_xlsx_number(mixed $value): ?string {
    if (is_int($value)) return (string)$value;
    if (is_float($value)) return is_finite($value) ? (string)json_encode($value) : null;
    if (is_string($value) && preg_match('/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/', $value) === 1) return $value;
    return null;
}

/** The cell looks the workbook uses: name => [number format, font, fill, border, alignment]. A cell's style number is its position in this list. */
function smartflow_xlsx_looks(): array {
    return [
        'default'     => [0, 0, 0, 0, ''],
        'title'       => [0, 2, 0, 0, 'vertical="center"'],
        'subtitle'    => [0, 3, 0, 0, ''],
        'label'       => [0, 1, 0, 0, ''],
        'labelTop'    => [0, 1, 0, 0, 'vertical="top"'],
        'header'      => [0, 1, 2, 1, 'vertical="center" wrapText="1"'],
        'headerRight' => [0, 1, 2, 1, 'horizontal="right" vertical="center" wrapText="1"'],
        'hours'       => [164, 0, 0, 0, 'horizontal="right"'],
        'percent'     => [165, 0, 0, 0, 'horizontal="right"'],
        'value'       => [0, 0, 0, 0, 'horizontal="left"'],
        'wrap'        => [0, 0, 0, 0, 'vertical="top" wrapText="1"'],
        'small'       => [0, 4, 0, 0, 'vertical="top" wrapText="1"'],
        'cell'        => [0, 0, 0, 0, 'vertical="top"'],
        'cellWrap'    => [0, 0, 0, 0, 'vertical="top" wrapText="1"'],
        'cellNumber'  => [0, 0, 0, 0, 'horizontal="left" vertical="top"'],
    ];
}

function smartflow_xlsx_style(string $name): int {
    $index = array_search($name, array_keys(smartflow_xlsx_looks()), true);
    if ($index === false) throw new InvalidArgumentException('Unknown cell style ' . $name);
    return $index;
}

function smartflow_xlsx_style_count(): int {
    return count(smartflow_xlsx_looks());
}

/** One worksheet being built: its cells row by row, merged ranges, column widths and the few view and print options the report uses. */
final class SmartflowXlsxSheet {
    /** @var array<int, string> row => the finished XML of its cells, written left to right */
    private array $rowXml = [];
    /** @var array<int, int> row => the first column of that row that is still free */
    private array $nextColumn = [];
    /** @var array<int, float|int> row => height in points */
    private array $heights = [];
    /** @var list<string> */
    private array $merges = [];
    private int $lastRow = 1;
    private int $lastColumn = 0;
    /** @var array<int, float|int> column => width in characters */
    public array $widths = [];
    /** @var ?array{0: int, 1: int} columns and rows kept in view while scrolling */
    public ?array $freeze = null;
    public ?string $filter = null;
    /** The rows repeated at the top of every printed page, such as '$2:$2', and the columns repeated at the left, such as '$A:$A'. */
    public ?string $titleRows = null;
    public ?string $titleColumns = null;
    /** How many printed pages wide the sheet is fitted to. A wide register on one page would print too small to read. */
    public int $pagesWide = 1;
    /**
     * A heading printed at the top left of every page, and the cells that are printed, such as '$A$2:$P$40'. A register's title sits in row 1 on the
     * screen; on the pages that repeat only the Folder ID column it would print cut off, so print leaves row 1 out and the page heading says it instead.
     */
    public ?string $header = null;
    public ?string $printArea = null;

    public function __construct(public readonly string $name, private readonly bool $gridlines = true) {
        // Excel refuses a sheet name longer than 31 characters, one with any of : \ / ? * [ ], and one that starts or ends with an apostrophe.
        if (preg_match('/^[^:\\\\\/?*\[\]]{1,31}$/u', $name) !== 1 || str_starts_with($name, "'") || str_ends_with($name, "'")) throw new InvalidArgumentException('Invalid sheet name');
    }

    /** The Print_Titles value for the workbook, columns first as Excel writes it, or null when nothing repeats. */
    public function printTitles(): ?string {
        $quoted = "'" . smartflow_xlsx_escape($this->name) . "'!";
        $parts = array_filter([$this->titleColumns === null ? null : $quoted . $this->titleColumns, $this->titleRows === null ? null : $quoted . $this->titleRows]);
        return $parts ? implode(',', $parts) : null;
    }

    /** One cell is appended to its row. Rows are built as they are written, so a long register never holds a PHP array for every cell. */
    private function put(int $row, int $column, string $xml): void {
        if ($row < 1 || $row > 1048576 || $column < 0 || $column > 16383) throw new OutOfRangeException('The cell is outside an Excel sheet');
        if ($column < ($this->nextColumn[$row] ?? 0)) throw new LogicException('Write the cells of a row from left to right');
        $this->rowXml[$row] = ($this->rowXml[$row] ?? '') . $xml;
        $this->nextColumn[$row] = $column + 1;
        $this->lastRow = max($this->lastRow, $row);
        $this->lastColumn = max($this->lastColumn, $column);
    }

    private function open(int $row, int $column, int $style): string {
        return '<c r="' . smartflow_xlsx_column($column) . $row . '"' . ($style > 0 ? ' s="' . $style . '"' : '');
    }

    public function text(int $row, int $column, mixed $value, int $style = 0): void {
        $text = (string)$value;
        // Text that could be read as a formula gets the "text" mark Excel itself uses for a typed leading apostrophe. The cell is text either way.
        if (preg_match('/^[ \t\r\n\f\v]*[=+@-]/', $text) === 1) $style += smartflow_xlsx_style_count();
        $this->put($row, $column, $this->open($row, $column, $style) . ' t="inlineStr"><is><t xml:space="preserve">' . smartflow_xlsx_escape($text) . '</t></is></c>');
    }

    /** A number cell. Empty stays an empty cell; something that is not a plain number is kept as text, so a word such as "No folders sent" is never lost. */
    public function number(int $row, int $column, mixed $value, int $style = 0): void {
        if ($value === null || $value === '') {
            if ($style > 0) $this->put($row, $column, $this->open($row, $column, $style) . '/>');
            return;
        }
        $number = smartflow_xlsx_number($value);
        if ($number === null) $this->text($row, $column, $value, $style);
        else $this->put($row, $column, $this->open($row, $column, $style) . '><v>' . $number . '</v></c>');
    }

    public function height(int $row, float|int $points): void {
        $this->heights[$row] = $points;
    }

    /** Text over several columns, wrapped, with the row made tall enough: Excel does not fit the height of a merged cell by itself. */
    public function note(int $row, int $firstColumn, int $lastColumn, string $text, int $style): void {
        $this->text($row, $firstColumn, $text, $style);
        $this->merges[] = smartflow_xlsx_column($firstColumn) . $row . ':' . smartflow_xlsx_column($lastColumn) . $row;
        $width = 0.0;
        for ($column = $firstColumn; $column <= $lastColumn; $column++) $width += $this->widths[$column] ?? 9;
        $length = function_exists('mb_strlen') ? mb_strlen($text, 'UTF-8') : strlen($text);
        $this->height($row, 15 * max(1, (int)ceil($length / max(10.0, $width))) + 3);
    }

    /** A bold label in the first column and its wrapped text over the rest of the row. */
    public function labelled(int $row, int $lastColumn, string $label, string $text): void {
        $this->text($row, 0, $label, smartflow_xlsx_style('labelTop'));
        $this->note($row, 1, $lastColumn, $text, smartflow_xlsx_style('wrap'));
    }

    public function xml(bool $selected, string $footer): string {
        $rows = array_keys($this->rowXml + array_fill_keys(array_keys($this->heights), ''));
        sort($rows);
        $view = '<sheetView workbookViewId="0"' . ($selected ? ' tabSelected="1"' : '') . ($this->gridlines ? '' : ' showGridLines="0"') . '>';
        if ($this->freeze !== null && $this->freeze[0] > 0 && $this->freeze[1] > 0) {
            [$frozenColumns, $frozenRows] = $this->freeze;
            $corner = smartflow_xlsx_column($frozenColumns) . ($frozenRows + 1);
            $view .= '<pane xSplit="' . $frozenColumns . '" ySplit="' . $frozenRows . '" topLeftCell="' . $corner . '" activePane="bottomRight" state="frozen"/>'
                . '<selection pane="topRight" activeCell="' . smartflow_xlsx_column($frozenColumns) . '1" sqref="' . smartflow_xlsx_column($frozenColumns) . '1"/>'
                . '<selection pane="bottomLeft" activeCell="A' . ($frozenRows + 1) . '" sqref="A' . ($frozenRows + 1) . '"/>'
                . '<selection pane="bottomRight" activeCell="' . $corner . '" sqref="' . $corner . '"/>';
        }
        $view .= '</sheetView>';
        $columns = '';
        ksort($this->widths);
        foreach ($this->widths as $column => $width) $columns .= '<col min="' . ($column + 1) . '" max="' . ($column + 1) . '" width="' . $width . '" customWidth="1"/>';
        $data = '';
        foreach ($rows as $row) {
            $data .= '<row r="' . $row . '"' . (isset($this->heights[$row]) ? ' ht="' . $this->heights[$row] . '" customHeight="1"' : '') . '>' . ($this->rowXml[$row] ?? '') . '</row>';
        }
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
            . '<dimension ref="A1:' . smartflow_xlsx_column($this->lastColumn) . $this->lastRow . '"/><sheetViews>' . $view . '</sheetViews><sheetFormatPr defaultRowHeight="15"/>'
            . ($columns === '' ? '' : '<cols>' . $columns . '</cols>') . '<sheetData>' . $data . '</sheetData>'
            . ($this->filter === null ? '' : '<autoFilter ref="' . $this->filter . '"/>')
            . ($this->merges ? '<mergeCells count="' . count($this->merges) . '">' . implode('', array_map(static fn(string $range): string => '<mergeCell ref="' . $range . '"/>', $this->merges)) . '</mergeCells>' : '')
            . '<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.7" header="0.3" footer="0.3"/>'
            . '<pageSetup paperSize="9" orientation="landscape" fitToWidth="' . $this->pagesWide . '" fitToHeight="0"/>'
            . '<headerFooter>' . ($this->header === null ? '' : '<oddHeader>' . smartflow_xlsx_escape('&L&B&11' . str_replace('&', '&&', $this->header)) . '</oddHeader>')
            . '<oddFooter>' . smartflow_xlsx_escape($footer) . '</oddFooter></headerFooter></worksheet>';
    }
}

/** A zip file holding the named parts (name => bytes). Parts are deflated when zlib is available and smaller that way, and the stored time is fixed, so equal input gives equal bytes. */
function smartflow_xlsx_zip(array $parts): string {
    $body = '';
    $directory = '';
    $count = 0;
    foreach ($parts as $name => $data) {
        $name = (string)$name;
        $data = (string)$data;
        $crc = crc32($data) & 0xFFFFFFFF;
        $size = strlen($data);
        $packed = function_exists('gzdeflate') ? gzdeflate($data, 6) : false;
        [$method, $payload] = $packed !== false && strlen($packed) < $size ? [8, $packed] : [0, $data];
        $stored = strlen($payload);
        $time = 0;
        $date = 33;   // 1 January 1980, the earliest date a zip can hold
        $header = pack('VvvvvvVVVvv', 0x04034b50, 20, 0x0800, $method, $time, $date, $crc, $stored, $size, strlen($name), 0) . $name;
        $directory .= pack('VvvvvvvVVVvvvvvVV', 0x02014b50, 20, 20, 0x0800, $method, $time, $date, $crc, $stored, $size, strlen($name), 0, 0, 0, 0, 0, strlen($body)) . $name;
        $body .= $header . $payload;
        $count++;
    }
    return $body . $directory . pack('VvvvvVVv', 0x06054b50, 0, 0, $count, $count, strlen($directory), strlen($body), 0);
}

/** The style table: every look in smartflow_xlsx_looks(), then the same looks again with Excel's "text" mark, for cells whose text could be read as a formula. */
function smartflow_report_xlsx_styles(): string {
    $font = static fn(string $properties): string => '<font>' . $properties . '<color rgb="FF0B1F3A"/><name val="Calibri"/><family val="2"/></font>';
    $formats = array_map(static fn(array $look): string => '<xf numFmtId="' . $look[0] . '" fontId="' . $look[1] . '" fillId="' . $look[2] . '" borderId="' . $look[3] . '" xfId="0"'
        . ($look[0] > 0 ? ' applyNumberFormat="1"' : '') . ($look[1] > 0 ? ' applyFont="1"' : '') . ($look[2] > 0 ? ' applyFill="1"' : '') . ($look[3] > 0 ? ' applyBorder="1"' : '')
        . ($look[4] === '' ? '/>' : ' applyAlignment="1"><alignment ' . $look[4] . '/></xf>'), array_values(smartflow_xlsx_looks()));
    $marked = array_map(static fn(string $xf): string => (string)preg_replace('/ xfId="0"/', ' xfId="0" quotePrefix="1"', $xf, 1), $formats);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
        . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        . '<numFmts count="2"><numFmt numFmtId="164" formatCode="0.0"/><numFmt numFmtId="165" formatCode="0.0&quot;%&quot;"/></numFmts>'
        . '<fonts count="5">' . $font('<sz val="11"/>') . $font('<b/><sz val="11"/>') . $font('<b/><sz val="16"/>') . $font('<b/><sz val="12"/>')
        . '<font><i/><sz val="10"/><color rgb="FF52627A"/><name val="Calibri"/><family val="2"/></font></fonts>'
        . '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
        . '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/><bgColor indexed="64"/></patternFill></fill></fills>'
        . '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
        . '<border><left/><right/><top/><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border></borders>'
        . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        . '<cellXfs count="' . (count($formats) + count($marked)) . '">' . implode('', $formats) . implode('', $marked) . '</cellXfs>'
        . '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

/** The first sheet: letterhead, statement, details, the figures of the report page and the notes that explain them. */
function smartflow_report_xlsx_summary(array $report): SmartflowXlsxSheet {
    $sheet = new SmartflowXlsxSheet('Summary', false);
    foreach ([46, 18, 22, 18, 28, 28] as $column => $width) $sheet->widths[$column] = $width;
    $last = 5;
    $notes = smartflow_report_export_notes();
    // A table heading; the columns that hold numbers get a heading that sits over the numbers, on the right.
    $heading = static function (int $row, array $labels, array $numeric = []) use ($sheet): void {
        foreach ($labels as $column => $label) $sheet->text($row, $column, $label, smartflow_xlsx_style(in_array($column, $numeric, true) ? 'headerRight' : 'header'));
    };
    $row = 1;
    $sheet->text($row, 0, smartflow_report_municipality(), smartflow_xlsx_style('title'));
    $sheet->height($row++, 26);
    $sheet->text($row++, 0, 'Custody report: COA support summary', smartflow_xlsx_style('subtitle'));
    $sheet->note($row++, 0, $last, smartflow_report_support_statement(), smartflow_xlsx_style('wrap'));
    $row++;
    foreach (smartflow_report_details($report) as [$label, $value]) {
        $sheet->text($row, 0, $label, smartflow_xlsx_style('label'));
        if (is_int($value)) $sheet->number($row, 1, $value, smartflow_xlsx_style('value')); else $sheet->text($row, 1, $value);
        $row++;
    }
    $sheet->text($row, 0, 'Documents in period', smartflow_xlsx_style('label'));
    $sheet->number($row++, 1, $report['totals']['documents_in_period'], smartflow_xlsx_style('value'));
    $row++;
    $heading($row++, ['Receipt classification', 'Documents', 'Percent'], [1, 2]);
    foreach (smartflow_report_classification_labels() as $key => $label) {
        $sheet->text($row, 0, $label);
        $sheet->number($row, 1, $report['compliance'][$key]['count']);
        $sheet->number($row++, 2, $report['compliance'][$key]['percent'], smartflow_xlsx_style('percent'));
    }
    $row++;
    if (isset($report['completion'])) {
        $completion = $report['completion'];
        $heading($row++, ['Trail completion at cutoff', 'Folders', 'Percent'], [1, 2]);
        $sheet->text($row, 0, 'Complete or filed');
        $sheet->number($row, 1, $completion['completed']);
        $sheet->number($row++, 2, $completion['percent'] ?? null, smartflow_xlsx_style('percent'));
        $sheet->text($row, 0, 'Folders with activity in the period');
        $sheet->number($row++, 1, $completion['of']);
        $sheet->labelled($row++, $last, 'Completion basis', (string)$completion['basis']);
        $row++;
    }
    if (isset($report['processing_time'])) {
        $time = $report['processing_time'];
        $heading($row, ['Average time at an office before sending', 'Hours', 'Times sent', 'Still at office (not sent yet)'], [1, 2, 3]);
        $sheet->height($row++, 32);
        $sheet->text($row, 0, 'All offices');
        $sheet->number($row, 1, $time['average_hours'] ?? 'No folders sent', smartflow_xlsx_style('hours'));
        $sheet->number($row, 2, $time['forwarded_stays']);
        $sheet->number($row++, 3, $time['open_stays']);
        $sheet->labelled($row++, $last, 'Time-at-office basis', (string)$time['basis']);
        $row++;
    }
    $heading($row, ['Office', 'Code', 'Distinct documents processed', 'Times sent', 'Average hours at office before sending', 'Still at office (not sent yet)'], [2, 3, 4, 5]);
    $sheet->height($row++, 32);
    foreach ($report['office_totals'] as $office) {
        $sheet->text($row, 0, $office['office_name']);
        $sheet->text($row, 1, $office['office_code']);
        $sheet->number($row, 2, $office['docs_processed']);
        $sheet->number($row, 3, $office['forwarded_stays'] ?? '');
        $sheet->number($row, 4, $office['avg_hours_at_office'] ?? '', smartflow_xlsx_style('hours'));
        $sheet->number($row++, 5, $office['open_stays'] ?? '');
    }
    $sheet->note($row++, 0, $last, $notes['offices'], smartflow_xlsx_style('small'));
    $row++;
    $sheet->labelled($row++, $last, 'Classification basis', (string)($report['classification_note'] ?? 'Receipt classifications use 72 calendar hours; they do not measure desk-deadline compliance.'));
    $sheet->text($row, 0, 'Outstanding transfers at cutoff', smartflow_xlsx_style('label'));
    $sheet->number($row++, 1, $report['outstanding_transfers'] ?? count($report['outstanding_register'] ?? []), smartflow_xlsx_style('value'));
    $sheet->text($row, 0, 'Sent before the period', smartflow_xlsx_style('label'));
    $sheet->number($row++, 1, $report['carried_forward_transfers'] ?? 0, smartflow_xlsx_style('value'));
    $row++;
    $sheet->note($row++, 0, $last, $notes['registers'], smartflow_xlsx_style('small'));
    $sheet->note($row++, 0, $last, $notes['evidence'], smartflow_xlsx_style('small'));
    $row++;
    $sheet->note($row, 0, $last, smartflow_report_closing_line(), smartflow_xlsx_style('small'));
    return $sheet;
}

/** A register sheet: a title with its count, one heading row that stays in view and carries a filter, then one row per folder. */
function smartflow_report_xlsx_register(string $name, string $title, array $documents): SmartflowXlsxSheet {
    $sheet = new SmartflowXlsxSheet($name);
    // The widest fixed words (a date and time, "Classification unavailable", "Awaiting receipt") fit their column; names, titles and types wrap when they are longer.
    foreach ([20, 40, 28, 27, 17, 30, 30, 21, 24, 21, 24, 21, 24, 14, 15, 14] as $column => $width) $sheet->widths[$column] = $width;
    $count = count($documents);
    $heading = $title . ' (' . $count . ($count === 1 ? ' folder)' : ' folders)');
    $sheet->text(1, 0, $heading, smartflow_xlsx_style('subtitle'));
    foreach (smartflow_report_register_header() as $column => $label) $sheet->text(2, $column, $label, smartflow_xlsx_style('header'));
    $sheet->height(2, 32);
    $row = 3;
    foreach ($documents as $document) {
        foreach (smartflow_report_register_row($document) as $column => $value) {
            if ($column === 13 || $column === 14) $sheet->number($row, $column, $value, smartflow_xlsx_style('cellNumber'));
            else $sheet->text($row, $column, $value, smartflow_xlsx_style(in_array($column, [1, 2, 5, 6, 8, 10, 12], true) ? 'cellWrap' : 'cell'));
        }
        $row++;
    }
    if (!$documents) $sheet->text($row++, 0, 'No folders in this register.', smartflow_xlsx_style('cell'));
    $sheet->freeze = [1, 2];
    $sheet->filter = 'A2:P' . max(2, $count + 2);
    $sheet->titleRows = '$2:$2';
    $sheet->titleColumns = '$A:$A';
    $sheet->pagesWide = 2;
    $sheet->header = $heading;
    $sheet->printArea = '$A$2:$P$' . max(3, $count + 2);
    return $sheet;
}

/** The whole workbook as bytes: a Summary sheet, the Activity register and the Outstanding transfers register. */
function smartflow_report_xlsx(array $report): string {
    $sheets = [
        smartflow_report_xlsx_summary($report),
        smartflow_report_xlsx_register('Activity register', 'Activity register', $report['activity_register'] ?? []),
        smartflow_report_xlsx_register('Outstanding transfers', 'Outstanding transfers at cutoff', $report['outstanding_register'] ?? []),
    ];
    $footer = '&L&9' . smartflow_report_municipality() . ' · SmartFlow custody report&C&9' . smartflow_report_closing_line() . '&R&9Page &P of &N';
    $parts = ['[Content_Types].xml' => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
        . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        . '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        . implode('', array_map(static fn(int $number): string => '<Override PartName="/xl/worksheets/sheet' . $number . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>', range(1, count($sheets))))
        . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        . '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'];
    $parts['_rels/.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        . '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
    $parts['docProps/core.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
        . '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        . '<dc:title>' . smartflow_xlsx_escape('Custody report - COA support summary - ' . $report['period_label']) . '</dc:title><dc:creator>SmartFlow</dc:creator></cp:coreProperties>';
    $names = '';
    $relationships = '';
    $defined = '';
    foreach ($sheets as $index => $sheet) {
        $number = $index + 1;
        $names .= '<sheet name="' . smartflow_xlsx_escape($sheet->name) . '" sheetId="' . $number . '" r:id="rId' . $number . '"/>';
        $relationships .= '<Relationship Id="rId' . $number . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' . $number . '.xml"/>';
        $parts['xl/worksheets/sheet' . $number . '.xml'] = $sheet->xml($index === 0, $footer);
        if ($sheet->filter !== null) {
            [$from, $to] = explode(':', $sheet->filter);
            $absolute = static fn(string $reference): string => (string)preg_replace('/^([A-Z]+)(\d+)$/', '$$1$$2', $reference);
            $defined .= '<definedName name="_xlnm._FilterDatabase" localSheetId="' . $index . '" hidden="1">\'' . smartflow_xlsx_escape($sheet->name) . '\'!' . $absolute($from) . ':' . $absolute($to) . '</definedName>';
        }
        if ($sheet->printArea !== null) $defined .= '<definedName name="_xlnm.Print_Area" localSheetId="' . $index . '">\'' . smartflow_xlsx_escape($sheet->name) . '\'!' . $sheet->printArea . '</definedName>';
        $titles = $sheet->printTitles();
        if ($titles !== null) $defined .='<definedName name="_xlnm.Print_Titles" localSheetId="' . $index . '">' . $titles . '</definedName>';
    }
    $parts['xl/_rels/workbook.xml.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' . $relationships
        . '<Relationship Id="rId' . (count($sheets) + 1) . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    $parts['xl/workbook.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
        . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        . '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' . $names . '</sheets>' . ($defined === '' ? '' : '<definedNames>' . $defined . '</definedNames>') . '</workbook>';
    $parts['xl/styles.xml'] = smartflow_report_xlsx_styles();
    return smartflow_xlsx_zip($parts);
}
