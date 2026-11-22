<?php
declare(strict_types=1);

/**
 * A small, separate reader for .xlsx files, used only by the tests. It is written apart from the code that makes the workbook,
 * so the tests look at the file itself: it reads the zip the way Excel does (the list of parts at the end of the file), checks
 * every size and checksum, checks that every XML part is well formed, and turns each sheet into rows of typed cells.
 */

function smartflow_test_column_index(string $letters): int {
    $index = 0;
    foreach (str_split($letters) as $letter) $index = $index * 26 + (ord($letter) - 64);
    return $index - 1;
}

/** @return array{parts: array<string, string>, entries: array<string, array<string, int>>} every part of the zip with its bytes, and how it was stored */
function smartflow_test_unzip(string $bytes): array {
    $end = strrpos($bytes, "PK\x05\x06");
    if ($end === false) throw new RuntimeException('Not a zip file: there is no end record');
    $record = unpack('vdisk/vdirectoryDisk/vdiskEntries/ventries/VdirectorySize/VdirectoryOffset/vcommentLength', substr($bytes, $end + 4, 18));
    if ($record['disk'] !== 0 || $record['directoryDisk'] !== 0 || $record['entries'] !== $record['diskEntries'] || $end + 22 + $record['commentLength'] !== strlen($bytes)) {
        throw new RuntimeException('The end record of the zip is not what a single-file zip has');
    }
    $parts = [];
    $entries = [];
    $position = $record['directoryOffset'];
    for ($i = 0; $i < $record['entries']; $i++) {
        if (substr($bytes, $position, 4) !== "PK\x01\x02") throw new RuntimeException('A part is missing its entry in the list of parts');
        $entry = unpack('vmadeBy/vneeded/vflags/vmethod/vtime/vdate/Vcrc/Vcompressed/Vsize/vnameLength/vextraLength/vcommentLength/vdisk/vinternal/Vexternal/Voffset', substr($bytes, $position + 4, 42));
        $name = substr($bytes, $position + 46, $entry['nameLength']);
        $position += 46 + $entry['nameLength'] + $entry['extraLength'] + $entry['commentLength'];
        if (substr($bytes, $entry['offset'], 4) !== "PK\x03\x04") throw new RuntimeException("The data of $name does not start where the list says");
        $local = unpack('vneeded/vflags/vmethod/vtime/vdate/Vcrc/Vcompressed/Vsize/vnameLength/vextraLength', substr($bytes, $entry['offset'] + 4, 26));
        if (substr($bytes, $entry['offset'] + 30, $local['nameLength']) !== $name || $local['crc'] !== $entry['crc'] || $local['compressed'] !== $entry['compressed']
            || $local['size'] !== $entry['size'] || $local['method'] !== $entry['method'] || $local['flags'] !== $entry['flags']) {
            throw new RuntimeException("The two records of $name disagree");
        }
        $stored = substr($bytes, $entry['offset'] + 30 + $local['nameLength'] + $local['extraLength'], $entry['compressed']);
        $data = match ($entry['method']) {
            0 => $stored,
            8 => (string)gzinflate($stored),
            default => throw new RuntimeException("$name uses a compression Excel does not read"),
        };
        if (strlen($data) !== $entry['size'] || (crc32($data) & 0xFFFFFFFF) !== $entry['crc']) throw new RuntimeException("The checksum of $name is wrong");
        if (isset($parts[$name])) throw new RuntimeException("$name is in the zip twice");
        $parts[$name] = $data;
        $entries[$name] = ['method' => $entry['method'], 'compressed' => $entry['compressed'], 'size' => $entry['size'], 'time' => $entry['time'], 'date' => $entry['date'], 'flags' => $entry['flags']];
    }
    if ($position !== $record['directoryOffset'] + $record['directorySize']) throw new RuntimeException('The list of parts is not the size the end record says');
    return ['parts' => $parts, 'entries' => $entries];
}

function smartflow_test_dom(string $xml, string $name): DOMDocument {
    $previous = libxml_use_internal_errors(true);
    $document = new DOMDocument();
    $loaded = $document->loadXML($xml, LIBXML_NONET);
    $errors = array_map(static fn(LibXMLError $error): string => trim($error->message), libxml_get_errors());
    libxml_clear_errors();
    libxml_use_internal_errors($previous);
    if (!$loaded || $errors) throw new RuntimeException("$name is not well-formed XML: " . implode('; ', $errors));
    return $document;
}

/**
 * Reads a workbook.
 *
 * @return array{parts: array<string, string>, entries: array, names: list<string>, sheets: array<string, array>, xfs: list<array>, formats: array<int, string>, defined: list<array>}
 */
function smartflow_test_read_xlsx(string $bytes): array {
    ['parts' => $parts, 'entries' => $entries] = smartflow_test_unzip($bytes);
    $dom = [];
    foreach ($parts as $name => $data) if (str_ends_with($name, '.xml') || str_ends_with($name, '.rels')) $dom[$name] = smartflow_test_dom($data, $name);
    $main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    $relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    $workbook = $dom['xl/workbook.xml'] ?? throw new RuntimeException('There is no workbook part');
    $targets = [];
    foreach ($dom['xl/_rels/workbook.xml.rels']->getElementsByTagName('Relationship') as $relationship) $targets[$relationship->getAttribute('Id')] = 'xl/' . $relationship->getAttribute('Target');
    $styles = $dom['xl/styles.xml'] ?? throw new RuntimeException('There is no style part');
    $formats = [];
    foreach ($styles->getElementsByTagName('numFmt') as $format) $formats[(int)$format->getAttribute('numFmtId')] = $format->getAttribute('formatCode');
    $xfs = [];
    foreach ($styles->getElementsByTagName('cellXfs')->item(0)->getElementsByTagName('xf') as $xf) {
        $alignment = $xf->getElementsByTagName('alignment')->item(0);
        $xfs[] = ['numFmtId' => (int)$xf->getAttribute('numFmtId'), 'quotePrefix' => $xf->getAttribute('quotePrefix') === '1', 'fontId' => (int)$xf->getAttribute('fontId'),
            'wrap' => $alignment?->getAttribute('wrapText') === '1', 'horizontal' => $alignment?->getAttribute('horizontal') ?? ''];
    }
    $declared = (int)$styles->getElementsByTagName('cellXfs')->item(0)->getAttribute('count');
    if ($declared !== count($xfs)) throw new RuntimeException("The style table says $declared looks and holds " . count($xfs));
    $defined = [];
    foreach ($workbook->getElementsByTagName('definedName') as $name) $defined[] = ['name' => $name->getAttribute('name'), 'sheet' => (int)$name->getAttribute('localSheetId'), 'value' => $name->textContent];
    $names = [];
    $sheets = [];
    foreach ($workbook->getElementsByTagName('sheet') as $sheet) {
        $name = $sheet->getAttribute('name');
        $part = $targets[$sheet->getAttributeNS($relationships, 'id')] ?? throw new RuntimeException("$name has no sheet part");
        $worksheet = $dom[$part] ?? throw new RuntimeException("$part is missing");
        $names[] = $name;
        $cells = [];
        $heights = [];
        foreach ($worksheet->getElementsByTagName('row') as $row) {
            $number = (int)$row->getAttribute('r');
            if ($row->hasAttribute('ht')) $heights[$number] = (float)$row->getAttribute('ht');
            foreach ($row->getElementsByTagName('c') as $cell) {
                preg_match('/^([A-Z]+)(\d+)$/', $cell->getAttribute('r'), $reference);
                if ((int)$reference[2] !== $number) throw new RuntimeException("Cell {$cell->getAttribute('r')} is in row $number");
                $column = smartflow_test_column_index($reference[1]);
                if (isset($cells[$number][$column])) throw new RuntimeException("Cell {$cell->getAttribute('r')} is written twice");
                $style = (int)$cell->getAttribute('s');
                if ($style >= count($xfs)) throw new RuntimeException("Cell {$cell->getAttribute('r')} uses a look that does not exist");
                $type = $cell->getAttribute('t');
                $formula = $cell->getElementsByTagName('f')->length > 0;
                if ($formula) { $kind = 'formula'; $value = $cell->getElementsByTagName('f')->item(0)->textContent; }
                elseif ($type === 'inlineStr') { $kind = 'text'; $value = $cell->getElementsByTagName('is')->item(0)->textContent; }
                elseif ($type === '' || $type === 'n') { $kind = $cell->getElementsByTagName('v')->length ? 'number' : 'blank'; $value = $cell->getElementsByTagName('v')->item(0)?->textContent ?? ''; }
                else throw new RuntimeException("Cell {$cell->getAttribute('r')} has a type this reader does not expect: $type");
                $cells[$number][$column] = ['kind' => $kind, 'value' => $value, 'style' => $style, 'ref' => $cell->getAttribute('r'), 'xf' => $xfs[$style]];
            }
            if (isset($cells[$number])) ksort($cells[$number]);
        }
        ksort($cells);
        $widths = [];
        foreach ($worksheet->getElementsByTagName('col') as $col) $widths[(int)$col->getAttribute('min') - 1] = (float)$col->getAttribute('width');
        $merges = [];
        foreach ($worksheet->getElementsByTagName('mergeCell') as $merge) $merges[] = $merge->getAttribute('ref');
        $pane = $worksheet->getElementsByTagName('pane')->item(0);
        $setup = $worksheet->getElementsByTagName('pageSetup')->item(0);
        $sheets[$name] = ['cells' => $cells, 'widths' => $widths, 'heights' => $heights, 'merges' => $merges,
            'filter' => $worksheet->getElementsByTagName('autoFilter')->item(0)?->getAttribute('ref'),
            'freeze' => $pane && $pane->getAttribute('state') === 'frozen' ? [(int)$pane->getAttribute('xSplit'), (int)$pane->getAttribute('ySplit')] : null,
            'dimension' => $worksheet->getElementsByTagName('dimension')->item(0)?->getAttribute('ref'),
            'fitToWidth' => $setup ? (int)$setup->getAttribute('fitToWidth') : null, 'orientation' => $setup?->getAttribute('orientation'),
            'footer' => $worksheet->getElementsByTagName('oddFooter')->item(0)?->textContent,
            'header' => $worksheet->getElementsByTagName('oddHeader')->item(0)?->textContent, 'part' => $part];
    }
    return ['parts' => $parts, 'entries' => $entries, 'names' => $names, 'sheets' => $sheets, 'xfs' => $xfs, 'formats' => $formats, 'defined' => $defined];
}

/** The values of a row as strings, left to right, with a blank where a column has no cell. */
function smartflow_test_row(array $sheet, int $row, int $columns = 0): array {
    $cells = $sheet['cells'][$row] ?? [];
    $width = max($columns, $cells ? max(array_keys($cells)) + 1 : 0);
    $values = [];
    for ($column = 0; $column < $width; $column++) $values[] = isset($cells[$column]) && $cells[$column]['kind'] !== 'blank' ? $cells[$column]['value'] : '';
    return $values;
}

/** The first row of a sheet whose first column holds this text, or null. */
function smartflow_test_find_row(array $sheet, string $first): ?int {
    foreach ($sheet['cells'] as $row => $cells) if (($cells[0]['value'] ?? null) === $first && ($cells[0]['kind'] ?? '') === 'text') return $row;
    return null;
}

/** Every text and number in the workbook, one per line, for "does the file say this anywhere" checks. */
function smartflow_test_text(array $workbook): string {
    $lines = [];
    foreach ($workbook['sheets'] as $name => $sheet) {
        $lines[] = $name;
        foreach ($sheet['cells'] as $cells) foreach ($cells as $cell) if ($cell['kind'] === 'text' || $cell['kind'] === 'number') $lines[] = $cell['value'];
    }
    return implode("\n", $lines);
}
