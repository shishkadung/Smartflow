<?php
// GET /documents-audit-trail.php?id=DOC-...[&format=csv]
// One folder's audit trail: every handoff, destination correction and delay reason in time order, each with the
// person, office and time it was recorded. Read-only; it records nothing and changes no custody state.
// Auth: Bearer token required (same read access as documents-movements.php).

require __DIR__ . '/config.php';
require_once __DIR__ . '/folder-access-helper.php';
require_once __DIR__ . '/folder-contents-helper.php';
require_once __DIR__ . '/movement-corrections-helper.php';
require_once __DIR__ . '/delay-reasons-helper.php';
require_once __DIR__ . '/folder-reminders-helper.php';
require_once __DIR__ . '/report-export-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    json_response(['success' => false, 'message' => 'Method not allowed'], 405);
}

$userId = require_user_id();
smartflow_ensure_folder_contents($pdo);
smartflow_ensure_movement_corrections($pdo);

$id = trim((string)($_GET['id'] ?? ''));
if ($id === '') json_response(['success' => false, 'message' => 'Missing id'], 400);
$format = strtolower(trim((string)($_GET['format'] ?? 'json')));
if (!in_array($format, ['json', 'csv'], true)) json_response(['success' => false, 'message' => 'Invalid format'], 400);

$stmtDoc = $pdo->prepare('SELECT id, title, type FROM documents WHERE id = :id LIMIT 1');
$stmtDoc->execute([':id' => $id]);
$document = $stmtDoc->fetch();
if (!$document) json_response(['success' => false, 'message' => 'Document not found'], 404);
smartflow_require_full_folder_access($pdo, $userId, (string)$document['id']);

$stmt = $pdo->prepare('
    SELECT m.id, m.status, m.scanned_at, m.remarks, o.code AS office_code, o.name AS office_name,
           d.code AS destination_code, u.name AS user_name, u.username
    FROM movements m
    JOIN offices o ON o.id = m.office_id
    LEFT JOIN offices d ON d.id = m.destination_office_id
    JOIN users u ON u.id = m.user_id
    WHERE m.document_id = :id
    ORDER BY m.scanned_at ASC, m.id ASC');
$stmt->execute([':id' => $id]);
$movements = $stmt->fetchAll();

$events = [];
foreach ($movements as $m) {
    $events[] = [
        'at' => (string)$m['scanned_at'],
        'order' => 1,
        'seq' => (int)$m['id'],
        'kind' => 'handoff',
        'action' => (string)$m['status'],
        'office_code' => $m['office_code'],
        'destination_code' => $m['destination_code'],
        'person' => $m['user_name'],
        'username' => $m['username'],
        'detail' => (string)($m['remarks'] ?? ''),
    ];
}

$corrections = smartflow_movement_destination_corrections($pdo, array_column($movements, 'id'));
foreach ($corrections as $list) {
    foreach ($list as $c) {
        $events[] = [
            'at' => (string)$c['corrected_at'],
            'order' => 2,
            'seq' => (int)$c['id'],
            'kind' => 'destination_correction',
            'action' => 'CORRECTED',
            'office_code' => $c['corrected_by_office_code'],
            'destination_code' => $c['destination_office_code'],
            'person' => $c['corrected_by_name'],
            'username' => null,
            'detail' => 'Destination changed from ' . $c['previous_destination_office_code'] . ' to '
                . $c['destination_office_code'] . '. Reason: ' . $c['reason'],
        ];
    }
}

foreach (smartflow_delay_reasons_for_document($pdo, $id) as $r) {
    $events[] = [
        'at' => (string)$r['recorded_at'],
        'order' => 3,
        'seq' => (int)$r['id'],
        'kind' => 'delay_reason',
        'action' => 'DELAY REASON',
        'office_code' => $r['office_code'],
        'destination_code' => null,
        'person' => $r['recorded_by_name'],
        'username' => null,
        'detail' => trim($r['reason_label'] . (($r['note'] ?? '') !== '' ? ': ' . $r['note'] : '')),
    ];
}

foreach (smartflow_reminders_for_document($pdo, $id) as $r) {
    $events[] = [
        'at' => (string)$r['sent_at'],
        'order' => 4,
        'seq' => (int)$r['id'],
        'kind' => 'reminder',
        'action' => 'REMINDER',
        'office_code' => $r['from_office_code'],
        'destination_code' => $r['to_office_code'],
        'person' => $r['sent_by_name'],
        'username' => null,
        'detail' => 'Reminder to ' . $r['to_office_name'] . (($r['message'] ?? '') !== '' ? ': ' . $r['message'] : ''),
    ];
}

usort($events, static fn(array $a, array $b): int => [$a['at'], $a['order'], $a['seq']] <=> [$b['at'], $b['order'], $b['seq']]);
foreach ($events as &$e) unset($e['order'], $e['seq']);
unset($e);

if ($format === 'csv') {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="smartflow-audit-trail-' . preg_replace('/[^A-Za-z0-9_-]/', '', $id) . '.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF");
    $row = static function (array $values) use ($out): void {
        fputcsv($out, array_map('smartflow_csv_cell', $values), ',', '"', '', "\r\n");
    };
    $row(['SmartFlow folder audit trail']);
    $row(['Folder', $id]);
    $row(['Title', $document['title'] ?? '']);
    $row(['Type', $document['type'] ?? '']);
    $row([]);
    $row(['Recorded at', 'Entry', 'Action', 'Office', 'To office', 'Recorded by', 'Detail']);
    foreach ($events as $e) {
        $row([$e['at'], $e['kind'], $e['action'], $e['office_code'] ?? '', $e['destination_code'] ?? '', $e['person'] ?? '', $e['detail']]);
    }
    fclose($out);
    exit;
}

json_response([
    'success' => true,
    'document_id' => $id,
    'count' => count($events),
    'events' => $events,
]);
