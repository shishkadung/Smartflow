<?php
// POST: remind the office responsible for a folder's current wait. Records no custody event and changes no status.
require __DIR__ . '/config.php';
require_once __DIR__ . '/movements-helper.php';
require_once __DIR__ . '/routing-helper.php';
require_once __DIR__ . '/folder-reminders-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') json_response(['success' => false, 'message' => 'Method not allowed'], 405);
$user = smartflow_require_authenticated_user($pdo, require_user_id());
$body = get_json_body();
$documentId = trim((string)($body['document_id'] ?? ''));
$message = trim((string)($body['message'] ?? ''));
$expectedMovement = filter_var($body['expected_movement_id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
$fail = static function (string $text, int $http, string $error) use ($pdo, $user, $documentId): void {
    if ($pdo->inTransaction()) $pdo->rollBack();
    smartflow_write_audit_log($pdo, 'folder_reminder.sent', $documentId ?: null, $user['id'], $user['office_id'], null, 'rejected', $text, ['error' => $error]);
    json_response(['success' => false, 'message' => $text, 'error' => $error], $http);
};
if (!in_array($user['role'], ['head', 'admin'], true)) $fail('Only a department head or the administrator can send a reminder.', 403, 'role_forbidden');
if ($documentId === '' || strlen($documentId) > 50 || $expectedMovement === false || $expectedMovement === null) {
    $fail('Open the current folder before sending a reminder.', 400, 'invalid_request');
}
if (mb_strlen($message) > SMARTFLOW_REMINDER_MESSAGE_MAX) $fail('Keep the message to ' . SMARTFLOW_REMINDER_MESSAGE_MAX . ' characters.', 400, 'message_too_long');
smartflow_ensure_folder_reminders($pdo);
smartflow_ensure_documents_filed_columns($pdo);

try {
    $pdo->beginTransaction();
    $stmt = $pdo->prepare('SELECT id, filed_at FROM documents WHERE id=? FOR UPDATE');
    $stmt->execute([$documentId]);
    $document = $stmt->fetch();
    $user = smartflow_require_locked_writer($pdo, $user);
    if (!$document) $fail('Document not found.', 404, 'document_not_found');
    $stmt = $pdo->prepare('SELECT * FROM movements WHERE document_id=? ORDER BY scanned_at DESC, id DESC LIMIT 1');
    $stmt->execute([$documentId]);
    $last = $stmt->fetch();
    if (!$last || (int)$last['id'] !== $expectedMovement) $fail('The folder moved since you opened it. Refresh its current location.', 409, 'document_changed');
    $complete = $pdo->prepare('SELECT ' . smartflow_sql_trail_complete('?') . ' AS complete');
    $complete->execute([$documentId]);
    $trailComplete = (bool)$complete->fetchColumn();
    if (!empty($document['filed_at'])) $fail('This folder is filed, so there is nothing to remind.', 409, 'already_filed');
    if ($trailComplete) $fail('This folder finished its route, so there is nothing to remind.', 409, 'route_finished');
    $target = smartflow_reminder_target_office($last);
    if ($target === null) $fail('This folder has no office to remind yet.', 409, 'no_target_office');
    if ($target === (int)$user['office_id']) $fail('This folder is at your own office. Remind another office instead.', 403, 'own_office');
    if (!smartflow_can_send_reminder($user, $last, $trailComplete, false)) $fail('You cannot send a reminder for this folder.', 403, 'forbidden');
    // A double click, a retry or an impatient second reminder must not flood the office.
    $stmt = $pdo->prepare('SELECT id FROM folder_reminders WHERE movement_id=? AND to_office_id=? AND sent_at > DATE_SUB(NOW(), INTERVAL ' . (int)SMARTFLOW_REMINDER_COOLDOWN_MINUTES . ' MINUTE) ORDER BY id DESC LIMIT 1');
    $stmt->execute([$last['id'], $target]);
    $recent = $stmt->fetchColumn();
    $duplicate = $recent !== false;
    if (!$duplicate) {
        $pdo->prepare('INSERT INTO folder_reminders (document_id, movement_id, to_office_id, from_office_id, message, sent_by) VALUES (?,?,?,?,?,?)')
            ->execute([$documentId, $last['id'], $target, $user['office_id'] ?: null, $message === '' ? null : $message, $user['id']]);
    }
    $pdo->commit();
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    smartflow_reject_write_conflict($pdo, $e);
    smartflow_write_audit_log($pdo, 'folder_reminder.sent', $documentId, $user['id'], $user['office_id'], null, 'failed', 'Could not send reminder');
    json_response(['success' => false, 'message' => 'Could not send the reminder. Check the folder before trying again.'], 500);
}
if (!$duplicate) {
    smartflow_write_audit_log($pdo, 'folder_reminder.sent', $documentId, $user['id'], $user['office_id'], $last['status'], 'success', 'Reminder sent', ['movement_id' => (int)$last['id'], 'to_office_id' => $target]);
}
// Tell the reminded office on their phones, after the response, and only for a reminder that was really saved.
if (!$duplicate) {
    require_once __DIR__ . '/push-helper.php';
    $pushOffice = $pdo->prepare('SELECT name FROM offices WHERE id = ?');
    $pushOffice->execute([(int)$user['office_id']]);
    $pushFrom = (string)$pushOffice->fetchColumn();
    $pushTarget = (int)$target;
    smartflow_push_after_response(static function () use ($pdo, $documentId, $pushTarget, $pushFrom, $message): void {
        [$t, $b, $d] = smartflow_push_for_reminder((string)$documentId, $pushFrom, (string)$message);
        smartflow_push_notify_office($pdo, $pushTarget, $t, $b, $d);
    });
}
json_response(['success' => true, 'message' => $duplicate ? 'A reminder for this folder was sent a short while ago.' : 'Reminder sent. No handoff was recorded.',
    'already_sent' => $duplicate, 'reminders' => smartflow_reminders_for_document($pdo, $documentId, (int)$last['id'])]);
