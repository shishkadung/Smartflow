<?php
declare(strict_types=1);

/**
 * Why a folder is delayed. Staff append one reason against the movement it is waiting on; rows are never edited,
 * so the history shows what each office said and when. Reasons describe the delay; they change no custody state.
 */
const SMARTFLOW_DELAY_REASONS = [
    'incomplete_documents' => 'Supporting papers incomplete or missing',
    'computation_errors' => 'Errors in computation, entries or coding',
    'signatory_unavailable' => 'Signing official not available',
    'funds_issue' => 'Waiting for funds or allotment',
    'supplier_issue' => 'Supplier-related (delivery or billing)',
    'awaiting_correction' => 'Waiting for corrections from the end user',
    'not_received_on_time' => 'Folder not received or sent on time',
    'wrong_route' => 'Folder went to the wrong office (wrong route)',
    'other' => 'Other reason (describe it)',
];

function smartflow_ensure_delay_reasons(PDO $pdo): void
{
    static $ready = false;
    if ($ready) return;
    $pdo->exec("CREATE TABLE IF NOT EXISTS delay_reasons (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        document_id VARCHAR(50) NOT NULL, movement_id INT UNSIGNED NOT NULL,
        office_id INT UNSIGNED NOT NULL, reason_code VARCHAR(40) NOT NULL, note VARCHAR(500) NULL,
        recorded_by INT UNSIGNED NOT NULL, recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX delay_document (document_id, id), INDEX delay_movement (movement_id, id), INDEX delay_recorded (recorded_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $ready = true;
}

/** Recorded reasons for one folder, oldest first, with the office and person that recorded each. */
function smartflow_delay_reasons_for_document(PDO $pdo, string $documentId): array
{
    smartflow_ensure_delay_reasons($pdo);
    $stmt = $pdo->prepare('SELECT d.id, d.movement_id, d.reason_code, d.note, d.recorded_at, o.name AS office_name, o.code AS office_code, u.name AS recorded_by_name
        FROM delay_reasons d JOIN offices o ON o.id=d.office_id JOIN users u ON u.id=d.recorded_by
        WHERE d.document_id=? ORDER BY d.id ASC');
    $stmt->execute([$documentId]);
    return array_map(static function (array $row): array {
        $row['id'] = (int)$row['id'];
        $row['movement_id'] = (int)$row['movement_id'];
        $row['reason_label'] = SMARTFLOW_DELAY_REASONS[$row['reason_code']] ?? $row['reason_code'];
        return $row;
    }, $stmt->fetchAll());
}

/**
 * Whether this staff member's office can say why the folder's current wait is long: the office holding it; once it has
 * been sent and not yet received, the office that sent it; and the office it was sent to, which explains a late receipt.
 */
function smartflow_can_record_delay_reason(array $user, array $last): bool
{
    if (($user['role'] ?? '') !== 'staff') return false;
    if ((int)$last['office_id'] === (int)$user['office_id']) return true;
    return strtoupper((string)($last['status'] ?? '')) === 'OUT'
        && (int)($last['destination_office_id'] ?? 0) > 0
        && (int)$last['destination_office_id'] === (int)$user['office_id'];
}

/**
 * Whether an overdue folder still needs its holder's reason before it can be sent: the sender must be the office that can
 * record one, the folder must be past its deadline and unfinished, and no reason may exist yet for the movement it is waiting on.
 * Called inside the send transaction, so it reads the same locked movement the send is about to follow.
 */
function smartflow_delay_reason_needed_before_send(PDO $pdo, string $documentId, array $user): bool
{
    require_once __DIR__ . '/thresholds-helper.php';
    require_once __DIR__ . '/routing-helper.php';
    smartflow_ensure_delay_reasons($pdo);
    $docStmt = $pdo->prepare('SELECT type, due_at, filed_at FROM documents WHERE id = ? LIMIT 1');
    $docStmt->execute([$documentId]);
    $doc = $docStmt->fetch();
    if (!$doc || !empty($doc['filed_at'])) return false;
    $lastStmt = $pdo->prepare('SELECT id, status, office_id, destination_office_id, scanned_at FROM movements WHERE document_id = ? ORDER BY scanned_at DESC, id DESC LIMIT 1');
    $lastStmt->execute([$documentId]);
    $last = $lastStmt->fetch();
    if (!$last || (int)$last['office_id'] !== (int)$user['office_id'] || !smartflow_can_record_delay_reason($user, $last)) return false;
    if (smartflow_document_trail_complete($pdo, $documentId)) return false;
    $due = smartflow_document_due(
        $pdo,
        (string)$doc['type'],
        (string)$last['status'],
        (int)$last['office_id'],
        (string)$last['scanned_at'],
        $doc['due_at'] !== null ? (string)$doc['due_at'] : null
    );
    if (empty($due['is_overdue'])) return false;
    $has = $pdo->prepare('SELECT 1 FROM delay_reasons WHERE document_id = ? AND movement_id = ? LIMIT 1');
    $has->execute([$documentId, (int)$last['id']]);
    return !$has->fetch();
}

/**
 * Whether an overdue folder still needs the receiving office's reason before it can be received: the folder was sent to this
 * user's office and is not yet received, it is past its deadline or receipt limit, and this office has not yet said why for
 * that sent movement. The sending office's own reason does not count: each office explains its own part of the wait.
 * Called inside the receive transaction, so it reads the same locked movement the receipt is about to follow.
 */
function smartflow_delay_reason_needed_before_receive(PDO $pdo, string $documentId, array $user): bool
{
    require_once __DIR__ . '/thresholds-helper.php';
    require_once __DIR__ . '/routing-helper.php';
    smartflow_ensure_delay_reasons($pdo);
    if (($user['role'] ?? '') !== 'staff') return false;
    $docStmt = $pdo->prepare('SELECT type, due_at, filed_at FROM documents WHERE id = ? LIMIT 1');
    $docStmt->execute([$documentId]);
    $doc = $docStmt->fetch();
    if (!$doc || !empty($doc['filed_at'])) return false;
    $lastStmt = $pdo->prepare('SELECT id, status, office_id, destination_office_id, scanned_at FROM movements WHERE document_id = ? ORDER BY scanned_at DESC, id DESC LIMIT 1');
    $lastStmt->execute([$documentId]);
    $last = $lastStmt->fetch();
    if (!$last || strtoupper((string)$last['status']) !== 'OUT') return false;
    if ((int)($last['destination_office_id'] ?? 0) !== (int)$user['office_id']) return false;
    if (smartflow_document_trail_complete($pdo, $documentId)) return false;
    $due = smartflow_document_due(
        $pdo,
        (string)$doc['type'],
        (string)$last['status'],
        (int)$last['office_id'],
        (string)$last['scanned_at'],
        $doc['due_at'] !== null ? (string)$doc['due_at'] : null
    );
    if (empty($due['is_overdue'])) return false;
    $has = $pdo->prepare('SELECT 1 FROM delay_reasons WHERE document_id = ? AND movement_id = ? AND office_id = ? LIMIT 1');
    $has->execute([$documentId, (int)$last['id'], (int)$user['office_id']]);
    return !$has->fetch();
}
