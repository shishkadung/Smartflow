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

/** Whether this staff member's office is responsible for the folder's current wait: the holder, or the sender or receiver while it is in transit. */
function smartflow_can_record_delay_reason(array $user, array $last): bool
{
    if (($user['role'] ?? '') !== 'staff') return false;
    $office = (int)$user['office_id'];
    return (int)$last['office_id'] === $office
        || ($last['status'] === 'OUT' && (int)($last['destination_office_id'] ?? 0) === $office);
}
