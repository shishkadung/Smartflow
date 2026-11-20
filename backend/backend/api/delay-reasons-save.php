<?php
// POST: append the reason a folder is delayed, against the movement it is waiting on. Records no custody event.
require __DIR__ . '/config.php';
require_once __DIR__ . '/movements-helper.php';
require_once __DIR__ . '/routing-helper.php';
require_once __DIR__ . '/delay-reasons-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') json_response(['success' => false, 'message' => 'Method not allowed'], 405);
$user = smartflow_require_authenticated_user($pdo, require_user_id());
$body = get_json_body();
$documentId = trim((string)($body['document_id'] ?? ''));
$code = trim((string)($body['reason_code'] ?? ''));
$note = trim((string)($body['note'] ?? ''));
$expectedMovement = filter_var($body['expected_movement_id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
$fail = static function (string $message, int $http, string $error) use ($pdo, $user, $documentId): void {
    if ($pdo->inTransaction()) $pdo->rollBack();
    smartflow_write_audit_log($pdo, 'delay_reason.recorded', $documentId ?: null, $user['id'], $user['office_id'], null, 'rejected', $message, ['error' => $error]);
    json_response(['success' => false, 'message' => $message, 'error' => $error], $http);
};
if ($user['role'] !== 'staff') $fail('Only office staff record why a folder is delayed.', 403, 'role_forbidden');
if ($documentId === '' || strlen($documentId) > 50 || $expectedMovement === false || $expectedMovement === null) {
    $fail('Open the current folder before recording a delay reason.', 400, 'invalid_request');
}
if (!array_key_exists($code, SMARTFLOW_DELAY_REASONS)) $fail('Choose one of the listed reasons.', 400, 'reason_invalid');
if (mb_strlen($note) > 500) $fail('Keep the note to 500 characters.', 400, 'note_too_long');
if ($code === 'other' && mb_strlen($note) < 5) $fail('Describe the other reason in at least 5 characters.', 400, 'note_required');
smartflow_ensure_delay_reasons($pdo);
smartflow_ensure_documents_filed_columns($pdo);

try {
    $pdo->beginTransaction();
    $stmt = $pdo->prepare('SELECT id, filed_at FROM documents WHERE id=? FOR UPDATE');
    $stmt->execute([$documentId]);
    $document = $stmt->fetch();
    $user = smartflow_require_locked_writer($pdo, $user);
    if (!$document) $fail('Document not found.', 404, 'document_not_found');
    if (!empty($document['filed_at'])) $fail('This folder is filed, so it is no longer waiting.', 409, 'already_filed');
    $stmt = $pdo->prepare('SELECT * FROM movements WHERE document_id=? ORDER BY scanned_at DESC, id DESC LIMIT 1');
    $stmt->execute([$documentId]);
    $last = $stmt->fetch();
    if (!$last || (int)$last['id'] !== $expectedMovement) $fail('The folder moved since you opened it. Refresh its current location.', 409, 'document_changed');
    if (!smartflow_can_record_delay_reason($user, $last)) $fail('Only staff of the office holding the folder, or the office it was sent to, can record a delay reason.', 403, 'wrong_office');
    $complete = $pdo->prepare('SELECT ' . smartflow_sql_trail_complete('?') . ' AS complete');
    $complete->execute([$documentId]);
    if ((bool)$complete->fetchColumn()) $fail('This folder finished its route, so it is not delayed.', 409, 'route_finished');
    // A double click or retry must not add the same statement twice.
    $stmt = $pdo->prepare('SELECT reason_code, note FROM delay_reasons WHERE movement_id=? AND office_id=? ORDER BY id DESC LIMIT 1');
    $stmt->execute([$last['id'], $user['office_id']]);
    $previous = $stmt->fetch();
    $duplicate = $previous && $previous['reason_code'] === $code && (string)($previous['note'] ?? '') === $note;
    if (!$duplicate) {
        $pdo->prepare('INSERT INTO delay_reasons (document_id, movement_id, office_id, reason_code, note, recorded_by) VALUES (?,?,?,?,?,?)')
            ->execute([$documentId, $last['id'], $user['office_id'], $code, $note === '' ? null : $note, $user['id']]);
    }
    $pdo->commit();
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    smartflow_reject_write_conflict($pdo, $e);
    smartflow_write_audit_log($pdo, 'delay_reason.recorded', $documentId, $user['id'], $user['office_id'], null, 'failed', 'Could not record delay reason');
    json_response(['success' => false, 'message' => 'Could not record the delay reason. Check the folder before trying again.'], 500);
}
if (!$duplicate) {
    smartflow_write_audit_log($pdo, 'delay_reason.recorded', $documentId, $user['id'], $user['office_id'], $last['status'], 'success', 'Delay reason recorded', ['movement_id' => (int)$last['id'], 'reason_code' => $code]);
}
json_response(['success' => true, 'message' => $duplicate ? 'That reason is already recorded.' : 'Delay reason recorded. No handoff was recorded.',
    'already_recorded' => $duplicate, 'delay_reasons' => smartflow_delay_reasons_for_document($pdo, $documentId)]);
