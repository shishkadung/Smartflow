<?php
// GET /audit-scans.php
// QR / scan audit monitor for municipal admin (movement.scan + qr.verify).
//
// Query:
//   hours=48          (1–168, default 48)
//   office_id=        optional filter
//   user_id=          optional filter
//   outcome=          all|success|rejected (default all)
//   format=json|csv   default json
//   limit=200         max rows (cap 500)
//
// Auth: admin only (Bearer).

require __DIR__ . '/config.php';
require_once __DIR__ . '/thresholds-helper.php';
require_once __DIR__ . '/report-export-helper.php';
require_once __DIR__ . '/routing-helper.php';
require_once __DIR__ . '/qr-token-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    json_response(['success' => false, 'message' => 'Method not allowed'], 405);
}

$adminId = require_user_id();
smartflow_require_admin($pdo, $adminId);

/** Plain-language meaning of a refusal code, and what the person at the desk should do about it. */
function smartflow_scan_reason_text(string $code): array
{
    static $map = [
        'wrong_office' => ['Scanned at the wrong office', 'Only the office holding the folder, or the one it was sent to, can record it.'],
        'wrong_receiver' => ['Received by an office it was not sent to', 'Only the selected receiving office confirms receipt. Ask the sender to correct the destination if it was wrong.'],
        'document_changed' => ['Folder moved after it was opened', 'Refresh the folder and review where it is now before acting.'],
        'already_in_here' => ['Received twice', 'The folder is already recorded as received at this office.'],
        'already_out_here' => ['Sent twice', 'The folder is already recorded as sent from this office.'],
        'not_in_at_office' => ['Sent without being received first', 'Receive the folder at this office first, then send it on.'],
        'out_without_in' => ['Sent without being received first', 'Receive the folder at this office first, then send it on.'],
        'still_at_other_office' => ['Folder is still at another office', 'It must be sent and received before this office can record it.'],
        'route_finished' => ['Route already finished', 'A completed folder only allows its optional return to Accounting.'],
        'already_filed' => ['Folder already filed', 'A filed folder is no longer moving.'],
        'role_forbidden' => ['Not permitted for this role', 'Only office staff can receive or send folders.'],
        'return_not_previous_holder' => ['Returned to an office that never held it', 'A return goes back to an office that already received the folder.'],
        'same_destination' => ['Same destination chosen again', 'Choose a different receiving office.'],
        'delay_reason_required' => ['Overdue folder sent without a reason', 'Record why the folder is delayed, then send it.'],
        'confirmation_required' => ['Confirmation missing', 'Confirm the physical receipt or correction before saving.'],
        'invalid_request' => ['Incomplete request', 'Open the folder again and repeat the action.'],
        'document_not_found' => ['Folder not found', 'Check the tracking ID or QR label.'],
        'invalid' => ['QR code not recognised', 'Rescan or enter the tracking ID by hand.'],
        'malformed' => ['QR code damaged or altered', 'Reprint the label from the folder page.'],
        'expired' => ['QR label past its validity', 'Reprint the label; labels last 180 days.'],
        'server_error' => ['System error', 'Try again; if it repeats, tell the administrator.'],
        'unknown' => ['Reason not recorded', 'Open the scan event for its detail.'],
    ];
    $row = $map[$code] ?? [ucfirst(str_replace('_', ' ', $code)), 'Open the scan event for its detail.'];
    return ['label' => $row[0], 'advice' => $row[1]];
}

$hours = max(1, min(168, (int)($_GET['hours'] ?? 48)));
$officeId = isset($_GET['office_id']) ? (int)$_GET['office_id'] : 0;
$userIdFilter = isset($_GET['user_id']) ? (int)$_GET['user_id'] : 0;
$outcome = strtolower(trim((string)($_GET['outcome'] ?? 'all')));
$format = strtolower(trim((string)($_GET['format'] ?? 'json')));
$limit = max(1, min(500, (int)($_GET['limit'] ?? 200)));

if (!in_array($outcome, ['all', 'success', 'rejected'], true)) {
    json_response(['success' => false, 'message' => 'Invalid outcome filter'], 400);
}

$cutoff = date('Y-m-d H:i:s', time() - ($hours * 3600));
smartflow_ensure_documents_qr_column($pdo);
smartflow_ensure_documents_filed_columns($pdo);

$sql = '
    SELECT a.id, a.event_type, a.document_id, a.user_id, a.office_id, a.status,
           a.outcome, a.message, a.meta_json, a.created_at,
           u.name AS user_name, u.username,
           o.code AS office_code, o.name AS office_name
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    LEFT JOIN offices o ON o.id = a.office_id
    WHERE a.event_type IN (\'movement.scan\', \'qr.verify\')
      AND a.created_at >= :cutoff
';
$params = [':cutoff' => $cutoff];

if ($officeId > 0) {
    $sql .= ' AND a.office_id = :office_id';
    $params[':office_id'] = $officeId;
}
if ($userIdFilter > 0) {
    $sql .= ' AND a.user_id = :user_id';
    $params[':user_id'] = $userIdFilter;
}
if ($outcome !== 'all') {
    $sql .= ' AND a.outcome = :outcome';
    $params[':outcome'] = $outcome;
}

$sql .= ' ORDER BY a.created_at DESC LIMIT ' . $limit;

$stmt = $pdo->prepare($sql);
$stmt->execute($params);
$rows = $stmt->fetchAll();

$events = [];
foreach ($rows as $row) {
    $meta = null;
    if (!empty($row['meta_json'])) {
        $decoded = json_decode((string)$row['meta_json'], true);
        if (is_array($decoded)) {
            $meta = $decoded;
        }
    }
    $scanError = is_array($meta) ? ($meta['scan_error'] ?? $meta['qr_reason'] ?? null) : null;

    $events[] = [
        'id'           => (int)$row['id'],
        'event_type'   => (string)$row['event_type'],
        'document_id'  => $row['document_id'],
        'user_id'      => $row['user_id'] !== null ? (int)$row['user_id'] : null,
        'user_name'    => $row['user_name'],
        'username'     => $row['username'],
        'office_id'    => $row['office_id'] !== null ? (int)$row['office_id'] : null,
        'office_code'  => $row['office_code'],
        'office_name'  => $row['office_name'],
        'status'       => $row['status'],
        'outcome'      => (string)$row['outcome'],
        'message'      => (string)$row['message'],
        'scan_error'   => $scanError,
        'created_at'   => (string)$row['created_at'],
    ];
}

// Summary counts (same window, ignoring outcome filter for headline stats).
$stmtSum = $pdo->prepare('
    SELECT outcome, COUNT(*) AS cnt
    FROM audit_logs
    WHERE event_type IN (\'movement.scan\', \'qr.verify\')
      AND created_at >= :cutoff
    GROUP BY outcome
');
$stmtSum->execute([':cutoff' => $cutoff]);
$accepted = 0;
$rejected = 0;
foreach ($stmtSum->fetchAll() as $sumRow) {
    if ($sumRow['outcome'] === 'success') {
        $accepted = (int)$sumRow['cnt'];
    } elseif ($sumRow['outcome'] === 'rejected') {
        $rejected = (int)$sumRow['cnt'];
    }
}

// Top reject reasons from meta_json (movement.scan + qr.verify rejects).
$stmtReasons = $pdo->prepare('
    SELECT meta_json
    FROM audit_logs
    WHERE event_type IN (\'movement.scan\', \'qr.verify\')
      AND outcome = \'rejected\'
      AND created_at >= :cutoff
      AND meta_json IS NOT NULL
    ORDER BY created_at DESC
    LIMIT 300
');
$stmtReasons->execute([':cutoff' => $cutoff]);
$reasonCounts = [];
foreach ($stmtReasons->fetchAll() as $r) {
    $meta = json_decode((string)$r['meta_json'], true);
    if (!is_array($meta)) {
        continue;
    }
    $code = (string)($meta['scan_error'] ?? $meta['qr_reason'] ?? 'unknown');
    $reasonCounts[$code] = ($reasonCounts[$code] ?? 0) + 1;
}
arsort($reasonCounts);
$topReasons = [];
foreach (array_slice($reasonCounts, 0, 8, true) as $code => $cnt) {
    $plain = smartflow_scan_reason_text($code);
    $topReasons[] = ['code' => $code, 'count' => $cnt, 'label' => $plain['label'], 'advice' => $plain['advice']];
}

// Suspicious: users with 3+ rejected scans in window.
$stmtSuspicious = $pdo->prepare('
    SELECT a.user_id, u.name AS user_name, u.username, o.code AS office_code,
           COUNT(*) AS reject_count
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.user_id
    LEFT JOIN offices o ON o.id = a.office_id
    WHERE a.event_type IN (\'movement.scan\', \'qr.verify\')
      AND a.outcome = \'rejected\'
      AND a.created_at >= :cutoff
      AND a.user_id IS NOT NULL
    GROUP BY a.user_id, u.name, u.username, o.code
    HAVING reject_count >= 3
    ORDER BY reject_count DESC
    LIMIT 10
');
$stmtSuspicious->execute([':cutoff' => $cutoff]);
$suspicious = [];
foreach ($stmtSuspicious->fetchAll() as $s) {
    $suspicious[] = [
        'user_id'       => (int)$s['user_id'],
        'user_name'     => $s['user_name'],
        'username'      => $s['username'],
        'office_code'   => $s['office_code'],
        'reject_count'  => (int)$s['reject_count'],
    ];
}

// Accepted and refused scans per office in the window.
$stmtOffice = $pdo->prepare("
    SELECT o.id, o.code, o.name,
           SUM(CASE WHEN a.outcome = 'success' THEN 1 ELSE 0 END) AS accepted,
           SUM(CASE WHEN a.outcome = 'rejected' THEN 1 ELSE 0 END) AS rejected
    FROM audit_logs a JOIN offices o ON o.id = a.office_id
    WHERE a.event_type IN ('movement.scan', 'qr.verify') AND a.created_at >= :cutoff
    GROUP BY o.id, o.code, o.name
    ORDER BY rejected DESC, accepted DESC, o.name ASC
");
$stmtOffice->execute([':cutoff' => $cutoff]);
$byOffice = array_map(static function (array $r): array {
    $accepted = (int)$r['accepted'];
    $rejected = (int)$r['rejected'];
    return ['office_id' => (int)$r['id'], 'office_code' => (string)$r['code'], 'office_name' => (string)$r['name'],
        'accepted' => $accepted, 'rejected' => $rejected,
        'rejected_percent' => $accepted + $rejected > 0 ? round($rejected * 100 / ($accepted + $rejected), 1) : null];
}, $stmtOffice->fetchAll());

// Scans per day in the window.
$stmtDaily = $pdo->prepare("
    SELECT DATE(created_at) AS day,
           SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS accepted,
           SUM(CASE WHEN outcome = 'rejected' THEN 1 ELSE 0 END) AS rejected
    FROM audit_logs
    WHERE event_type IN ('movement.scan', 'qr.verify') AND created_at >= :cutoff
    GROUP BY DATE(created_at) ORDER BY day DESC
");
$stmtDaily->execute([':cutoff' => $cutoff]);
$daily = array_map(static fn (array $r): array => ['day' => (string)$r['day'], 'accepted' => (int)$r['accepted'], 'rejected' => (int)$r['rejected']], $stmtDaily->fetchAll());

// Folders refused three or more times: usually a mislabelled or misrouted folder.
$stmtRepeat = $pdo->prepare("
    SELECT a.document_id, COUNT(*) AS refused, MAX(a.created_at) AS last_at
    FROM audit_logs a
    WHERE a.event_type IN ('movement.scan', 'qr.verify') AND a.outcome = 'rejected'
      AND a.created_at >= :cutoff AND a.document_id IS NOT NULL
    GROUP BY a.document_id HAVING refused >= 3
    ORDER BY refused DESC, last_at DESC LIMIT 10
");
$stmtRepeat->execute([':cutoff' => $cutoff]);
$repeatFolders = array_map(static fn (array $r): array => ['document_id' => (string)$r['document_id'], 'refused' => (int)$r['refused'], 'last_at' => (string)$r['last_at']], $stmtRepeat->fetchAll());

// Printed label status for folders still moving. A QR lasts 180 days from its issue; the paper label does not renew itself.
$nowUnix = time();
$stmtLabels = $pdo->prepare("
    SELECT COUNT(*) AS active,
           SUM(CASE WHEN d.qr_issued_at_unix IS NULL THEN 1 ELSE 0 END) AS never_issued,
           SUM(CASE WHEN d.qr_issued_at_unix IS NOT NULL AND d.qr_issued_at_unix + :ttl1 <= :now1 THEN 1 ELSE 0 END) AS expired,
           SUM(CASE WHEN d.qr_issued_at_unix IS NOT NULL AND d.qr_issued_at_unix + :ttl2 > :now2 AND d.qr_issued_at_unix + :ttl3 <= :soon THEN 1 ELSE 0 END) AS expiring_30d
    FROM documents d
    WHERE d.filed_at IS NULL AND NOT " . smartflow_sql_trail_complete('d.id') . "
");
$stmtLabels->execute([':ttl1' => SMARTFLOW_QR_TTL_SECONDS, ':now1' => $nowUnix, ':ttl2' => SMARTFLOW_QR_TTL_SECONDS, ':now2' => $nowUnix,
    ':ttl3' => SMARTFLOW_QR_TTL_SECONDS, ':soon' => $nowUnix + 30 * 86400]);
$labelRow = $stmtLabels->fetch();
$labels = [
    'active_folders' => (int)($labelRow['active'] ?? 0),
    'expired' => (int)($labelRow['expired'] ?? 0),
    'expiring_30d' => (int)($labelRow['expiring_30d'] ?? 0),
    'never_issued' => (int)($labelRow['never_issued'] ?? 0),
    'basis' => 'Folders still moving. A QR label is valid for 180 days from when it was issued. An expired label is refused at the desk until a new one is printed.',
];

if ($format === 'csv') {
    header('Cache-Control: no-store');
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="smartflow-scan-audit.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, [
        'created_at', 'outcome', 'event_type', 'document_id', 'status',
        'office_code', 'user_name', 'username', 'message', 'scan_error',
    ]);
    foreach ($events as $ev) {
        fputcsv($out, array_map('smartflow_csv_cell', [
            $ev['created_at'],
            $ev['outcome'],
            $ev['event_type'],
            $ev['document_id'] ?? '',
            $ev['status'] ?? '',
            $ev['office_code'] ?? '',
            $ev['user_name'] ?? '',
            $ev['username'] ?? '',
            $ev['message'],
            $ev['scan_error'] ?? '',
        ]), ',', '"', '');
    }
    fclose($out);
    exit;
}

json_response([
    'success' => true,
    'hours' => $hours,
    'cutoff' => $cutoff,
    'summary' => [
        'accepted' => $accepted,
        'rejected' => $rejected,
        'total' => $accepted + $rejected,
    ],
    'top_reject_reasons' => $topReasons,
    'suspicious' => $suspicious,
    'by_office' => $byOffice,
    'daily' => $daily,
    'repeat_folders' => $repeatFolders,
    'labels' => $labels,
    'count' => count($events),
    'events' => $events,
]);
