<?php
declare(strict_types=1);

/**
 * Reminders about a physical folder. A department head or the municipal administrator reminds the office that is
 * responsible for the folder's current wait: the office holding it, or the office it was sent to and has not received.
 * A reminder is append-only, belongs to one movement (it stops showing once the folder moves on) and records no
 * custody event: it never receives, sends, files or completes anything.
 */
const SMARTFLOW_REMINDER_MESSAGE_MAX = 300;
/** One reminder for the same wait at most once an hour, so an office is not flooded. */
const SMARTFLOW_REMINDER_COOLDOWN_MINUTES = 60;

function smartflow_ensure_folder_reminders(PDO $pdo): void
{
    static $ready = false;
    if ($ready) return;
    $pdo->exec("CREATE TABLE IF NOT EXISTS folder_reminders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        document_id VARCHAR(50) NOT NULL, movement_id INT UNSIGNED NOT NULL,
        to_office_id INT UNSIGNED NOT NULL, from_office_id INT UNSIGNED NULL,
        message VARCHAR(300) NULL, sent_by INT UNSIGNED NOT NULL, sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX reminder_document (document_id, id), INDEX reminder_office (to_office_id, movement_id), INDEX reminder_movement (movement_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $ready = true;
}

/** The office a reminder goes to: the holder after a receipt, the destination while the folder is sent and not received. */
function smartflow_reminder_target_office(array $last): ?int
{
    $target = ($last['status'] ?? '') === 'OUT' ? (int)($last['destination_office_id'] ?? 0) : (int)($last['office_id'] ?? 0);
    return $target > 0 ? $target : null;
}

/** Heads and the administrator may remind; staff record movements, and nobody reminds their own office. */
function smartflow_can_send_reminder(array $user, array $last, bool $trailComplete, bool $filed): bool
{
    if (!in_array((string)($user['role'] ?? ''), ['head', 'admin'], true)) return false;
    if ($trailComplete || $filed) return false;
    $target = smartflow_reminder_target_office($last);
    return $target !== null && $target !== (int)($user['office_id'] ?? 0);
}

/** Reminders for one folder, oldest first. `current` is true while the folder is still in the wait it was sent for. */
function smartflow_reminders_for_document(PDO $pdo, string $documentId, ?int $latestMovementId = null): array
{
    smartflow_ensure_folder_reminders($pdo);
    $stmt = $pdo->prepare('SELECT r.id, r.movement_id, r.message, r.sent_at, t.code AS to_office_code, t.name AS to_office_name,
            f.code AS from_office_code, f.name AS from_office_name, u.name AS sent_by_name
        FROM folder_reminders r JOIN offices t ON t.id=r.to_office_id LEFT JOIN offices f ON f.id=r.from_office_id JOIN users u ON u.id=r.sent_by
        WHERE r.document_id=? ORDER BY r.id ASC');
    $stmt->execute([$documentId]);
    return array_map(static function (array $row) use ($latestMovementId): array {
        $row['id'] = (int)$row['id'];
        $row['movement_id'] = (int)$row['movement_id'];
        $row['current'] = $latestMovementId !== null && $row['movement_id'] === $latestMovementId;
        return $row;
    }, $stmt->fetchAll());
}

/** Reminders an office has not yet outgrown: its folders are still in the wait the reminder was sent for. */
function smartflow_active_reminders_for_office(PDO $pdo, int $officeId): array
{
    smartflow_ensure_folder_reminders($pdo);
    $stmt = $pdo->prepare('SELECT r.id, r.document_id, r.movement_id, r.message, r.sent_at, d.title AS document_title,
            f.code AS from_office_code, f.name AS from_office_name, u.name AS sent_by_name
        FROM folder_reminders r
        JOIN documents d ON d.id=r.document_id
        JOIN users u ON u.id=r.sent_by
        LEFT JOIN offices f ON f.id=r.from_office_id
        WHERE r.to_office_id=? AND d.filed_at IS NULL
          AND r.movement_id = (SELECT m.id FROM movements m WHERE m.document_id=r.document_id ORDER BY m.scanned_at DESC, m.id DESC LIMIT 1)
          AND r.id = (SELECT MAX(r2.id) FROM folder_reminders r2 WHERE r2.document_id=r.document_id AND r2.movement_id=r.movement_id AND r2.to_office_id=r.to_office_id)
        ORDER BY r.sent_at DESC, r.id DESC LIMIT 100');
    $stmt->execute([$officeId]);
    return array_map(static function (array $row): array {
        $row['id'] = (int)$row['id'];
        $row['movement_id'] = (int)$row['movement_id'];
        return $row;
    }, $stmt->fetchAll());
}
