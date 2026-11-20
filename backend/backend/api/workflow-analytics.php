<?php
// GET /workflow-analytics.php?month=2026-10
// Municipal workflow monitoring for administrators, one month at a time:
//   - rejection rate: scans the server refused and requests an office declined;
//   - department workload: folders on each desk, folders on the way to it, requests waiting on it;
//   - pending aging: how long unreceived folders and unanswered requests have been waiting;
//   - most delayed document types: where visits ran past the desk limit most often;
//   - delay reasons: why staff said folders were delayed.
// It records nothing and never changes custody. Read-only.
// Auth: Bearer token required (administrator).

require __DIR__ . '/config.php';
require_once __DIR__ . '/routing-helper.php';
require_once __DIR__ . '/thresholds-helper.php';
require_once __DIR__ . '/department-performance-helper.php';
require_once __DIR__ . '/delay-reasons-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    json_response(['success' => false, 'message' => 'Method not allowed'], 405);
}

$userId = require_user_id();
$stmtUser = $pdo->prepare('SELECT role FROM users WHERE id = :id AND is_active = 1 LIMIT 1');
$stmtUser->execute([':id' => $userId]);
$caller = $stmtUser->fetch();
if (!$caller || $caller['role'] !== 'admin') {
    json_response(['success' => false, 'message' => 'Workflow analytics are available to administrators only'], 403);
}

$currentMonth = date('Y-m');
$month = trim((string)($_GET['month'] ?? $currentMonth));
$oldestMonth = date('Y-m', strtotime('-15 years'));
if (!preg_match('/^[1-9]\d{3}-(0[1-9]|1[0-2])$/D', $month) || $month > $currentMonth || $month < $oldestMonth) {
    json_response(['success' => false, 'message' => 'month must be YYYY-MM, no later than this month and within the last 15 years'], 400);
}
$monthStart = $month . '-01 00:00:00';
$monthEnd = date('Y-m-t 23:59:59', strtotime($monthStart));
$now = date('Y-m-d H:i:s');

// Schema checks run before the snapshot transaction because DDL commits implicitly.
smartflow_ensure_documents_filed_columns($pdo);
smartflow_ensure_processing_thresholds($pdo);
smartflow_ensure_delay_reasons($pdo);

$pdo->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
$pdo->beginTransaction();

$offices = $pdo->query('SELECT id, code, name FROM offices ORDER BY name ASC')->fetchAll();

// 1. Refused scans. Only the two scan events the QR monitor shows are counted.
$stmtScans = $pdo->prepare("
    SELECT outcome, COUNT(*) AS c FROM audit_logs
    WHERE event_type IN ('movement.scan', 'qr.verify') AND created_at BETWEEN :s AND :e
    GROUP BY outcome
");
$stmtScans->execute([':s' => $monthStart, ':e' => $monthEnd]);
$scanRejected = 0;
$scanTotal = 0;
foreach ($stmtScans->fetchAll() as $row) {
    $scanTotal += (int)$row['c'];
    if ($row['outcome'] === 'rejected') {
        $scanRejected += (int)$row['c'];
    }
}
$stmtReasons = $pdo->prepare("
    SELECT message, COUNT(*) AS c FROM audit_logs
    WHERE event_type IN ('movement.scan', 'qr.verify') AND outcome = 'rejected' AND created_at BETWEEN :s AND :e
    GROUP BY message ORDER BY c DESC, message ASC LIMIT 5
");
$stmtReasons->execute([':s' => $monthStart, ':e' => $monthEnd]);
$scanReasons = array_map(static fn (array $r) => ['reason' => (string)$r['message'], 'count' => (int)$r['c']], $stmtReasons->fetchAll());

// 2. Request decisions made in the month. Cancelling is the requester's own act, so it is not a decision.
$stmtReq = $pdo->prepare("
    SELECT status, COUNT(*) AS c FROM document_requests
    WHERE reviewed_at BETWEEN :s AND :e AND status IN ('approved', 'rejected', 'fulfilled')
    GROUP BY status
");
$stmtReq->execute([':s' => $monthStart, ':e' => $monthEnd]);
$reqDecided = 0;
$reqRejected = 0;
foreach ($stmtReq->fetchAll() as $row) {
    $reqDecided += (int)$row['c'];
    if ($row['status'] === 'rejected') {
        $reqRejected += (int)$row['c'];
    }
}

// 3. Workload right now. The latest movement of each folder says where it is and whether it is on the way.
$trailComplete = smartflow_sql_trail_complete('t.document_id');
$latest = $pdo->query("
    SELECT t.document_id, t.last_status, t.last_office, t.last_destination, t.last_at
    FROM (
        SELECT m.document_id,
               (SELECT m2.status FROM movements m2 WHERE m2.document_id = m.document_id ORDER BY m2.scanned_at DESC, m2.id DESC LIMIT 1) AS last_status,
               (SELECT m2.office_id FROM movements m2 WHERE m2.document_id = m.document_id ORDER BY m2.scanned_at DESC, m2.id DESC LIMIT 1) AS last_office,
               (SELECT m2.destination_office_id FROM movements m2 WHERE m2.document_id = m.document_id ORDER BY m2.scanned_at DESC, m2.id DESC LIMIT 1) AS last_destination,
               (SELECT m2.scanned_at FROM movements m2 WHERE m2.document_id = m.document_id ORDER BY m2.scanned_at DESC, m2.id DESC LIMIT 1) AS last_at
        FROM movements m
        GROUP BY m.document_id
    ) t
    WHERE NOT {$trailComplete}
")->fetchAll();
$onDesk = [];
$incoming = [];
$bucketsFolders = ['under_24h' => 0, 'one_to_three_days' => 0, 'over_three_days' => 0];
$oldestFolderHours = null;
foreach ($latest as $row) {
    if ($row['last_status'] === 'IN') {
        $onDesk[(int)$row['last_office']] = ($onDesk[(int)$row['last_office']] ?? 0) + 1;
    } elseif ($row['last_status'] === 'OUT' && $row['last_destination'] !== null) {
        $incoming[(int)$row['last_destination']] = ($incoming[(int)$row['last_destination']] ?? 0) + 1;
        $hours = max(0.0, (strtotime($now) - strtotime((string)$row['last_at'])) / 3600);
        $oldestFolderHours = max($oldestFolderHours ?? 0.0, $hours);
        $bucketsFolders[$hours < 24 ? 'under_24h' : ($hours < 72 ? 'one_to_three_days' : 'over_three_days')]++;
    }
}
$pendingRequests = [];
$bucketsRequests = ['under_24h' => 0, 'one_to_three_days' => 0, 'over_three_days' => 0];
foreach ($pdo->query("SELECT handler_office_id, created_at FROM document_requests WHERE status = 'pending'")->fetchAll() as $row) {
    $office = (int)$row['handler_office_id'];
    $pendingRequests[$office] = ($pendingRequests[$office] ?? 0) + 1;
    $hours = max(0.0, (strtotime($now) - strtotime((string)$row['created_at'])) / 3600);
    $bucketsRequests[$hours < 24 ? 'under_24h' : ($hours < 72 ? 'one_to_three_days' : 'over_three_days')]++;
}
$workload = [];
foreach ($offices as $office) {
    $id = (int)$office['id'];
    $workload[] = [
        'office_id' => $id, 'office_code' => (string)$office['code'], 'office_name' => (string)$office['name'],
        'on_desk' => $onDesk[$id] ?? 0, 'incoming' => $incoming[$id] ?? 0, 'pending_requests' => $pendingRequests[$id] ?? 0,
    ];
}

// 4. Document types that ran past the desk limit most often in the month.
$window = smartflow_performance_months($month, 1, $now);
$rules = smartflow_performance_rules();
$folders = smartflow_performance_load_folders($pdo, $window[0]['start'], $window[array_key_last($window)]['cutoff']);
$limits = smartflow_performance_limits($pdo);
// 5. Reasons staff recorded for delayed folders this month (each statement counts once; a folder can have several).
$stmtReasons = $pdo->prepare('SELECT reason_code, COUNT(*) AS c, COUNT(DISTINCT document_id) AS folders FROM delay_reasons WHERE recorded_at BETWEEN :s AND :e GROUP BY reason_code ORDER BY c DESC, reason_code ASC');
$stmtReasons->execute([':s' => $monthStart, ':e' => $monthEnd]);
$delayReasons = array_map(static fn (array $row): array => [
    'reason_code' => (string)$row['reason_code'],
    'reason' => SMARTFLOW_DELAY_REASONS[$row['reason_code']] ?? (string)$row['reason_code'],
    'count' => (int)$row['c'], 'folders' => (int)$row['folders'],
], $stmtReasons->fetchAll());
$pdo->commit();

$visits = smartflow_performance_visits($folders, $limits, $window, $rules['default_desk_limit_hours']);
$byType = [];
foreach ($visits['type'] ?? [] as $cellsByType) {
    foreach ($cellsByType as $type => $cell) {
        $byType[$type] = smartflow_performance_add($byType[$type] ?? smartflow_performance_cell(), $cell);
    }
}
$delayedTypes = [];
foreach ($byType as $type => $cell) {
    if ($cell['late'] > 0) {
        $delayedTypes[] = ['type' => (string)$type] + smartflow_performance_cell_view($cell);
    }
}
usort($delayedTypes, static fn (array $a, array $b) => [$b['late'], $a['type']] <=> [$a['late'], $b['type']]);

$rate = static fn (int $part, int $whole): ?float => $whole > 0 ? round($part * 100 / $whole, 1) : null;

header('Cache-Control: no-store');
json_response([
    'success' => true,
    'generated_at' => $now,
    'month' => $month,
    'rejection' => [
        'scans' => ['total' => $scanTotal, 'rejected' => $scanRejected, 'rejection_percent' => $rate($scanRejected, $scanTotal), 'top_reasons' => $scanReasons],
        'requests' => ['decided' => $reqDecided, 'rejected' => $reqRejected, 'rejection_percent' => $rate($reqRejected, $reqDecided)],
    ],
    'workload' => $workload,
    'aging' => [
        'basis' => 'Hours since the folder was sent (not yet received) or the request was made (not yet answered), measured now.',
        'folders_on_the_way' => $bucketsFolders + ['oldest_hours' => $oldestFolderHours === null ? null : (int)round($oldestFolderHours)],
        'requests_pending' => $bucketsRequests,
    ],
    'delayed_types' => array_slice($delayedTypes, 0, 5),
    'delay_reasons' => $delayReasons,
    'basis' => 'Custody-monitoring figures only. They do not show that work was completed, payment made or financial rules met.',
]);
