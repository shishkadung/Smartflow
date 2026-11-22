<?php
/** Only called inside the guarded disposable API harness. */

/** Folder reminders: who may send one, who sees it, stale/duplicate guards, and that no custody event is recorded. */
function smartflow_test_folder_reminders(PDO $pdo, array $tokens): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('Reminder cases require the disposable database');
    }
    $office = static fn (string $code): int => (int)$pdo->query('SELECT id FROM offices WHERE code = ' . $pdo->quote($code))->fetchColumn();
    $headOffice = (int)$pdo->query("SELECT office_id FROM users WHERE username = 'head'")->fetchColumn();
    $holderCode = $headOffice === $office('BUD') ? 'ENG' : 'BUD';
    $holder = $office($holderCode);
    $holderToken = $tokens[strtolower($holderCode)];
    $userId = (int)$pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetchColumn();
    $earlier = date('Y-m-d H:i:s', time() - 100 * 3600);

    $pdo->prepare("INSERT INTO documents (id, title, type, origin_office_id, created_by, date_registered) VALUES ('DOC-2026-888001', 'RM fixture', 'Disbursement Voucher', ?, ?, ?)")
        ->execute([$holder, $userId, $earlier]);
    $pdo->prepare('INSERT INTO movements (document_id, office_id, destination_office_id, status, user_id, scanned_at) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute(['DOC-2026-888001', $holder, null, 'IN', $userId, $earlier]);
    $inId = (int)$pdo->lastInsertId();
    $body = fn (array $extra = []) => array_merge(['document_id' => 'DOC-2026-888001', 'expected_movement_id' => $inId, 'message' => 'Please act on this folder today.'], $extra);
    $count = fn () => (int)$pdo->query("SELECT COUNT(*) FROM folder_reminders WHERE document_id='DOC-2026-888001'")->fetchColumn();

    [$http] = api('folder-reminders-send.php', null, $body());
    check($http === 401, 'sending a reminder needs a signed-in user');
    [$http] = api('folder-reminders-send.php', $holderToken, $body());
    check($http === 403, 'office staff cannot send a reminder');
    [$http] = api('folder-reminders-send.php', $tokens['head'], $body(['message' => str_repeat('x', 301)]));
    check($http === 400, 'a message over 300 characters is refused');
    [$http] = api('folder-reminders-send.php', $tokens['head'], $body(['expected_movement_id' => $inId + 999]));
    check($http === 409, 'a stale movement id is refused so a reminder never goes to the wrong wait');
    check($count() === 0, 'refused attempts record nothing');

    $movementsBefore = (int)$pdo->query('SELECT COUNT(*) FROM movements')->fetchColumn();
    [$http, $sent] = api('folder-reminders-send.php', $tokens['head'], $body());
    check($http === 200 && ($sent['success'] ?? false) === true && count($sent['reminders']) === 1, 'a department head reminds the office holding the folder (got ' . $http . ' ' . json_encode($sent) . ')');
    check($sent['reminders'][0]['to_office_code'] === $holderCode && $sent['reminders'][0]['current'] === true, 'the reminder names the office it went to and is current');
    check((int)$pdo->query('SELECT COUNT(*) FROM movements')->fetchColumn() === $movementsBefore, 'a reminder records no custody event');

    [$http, $again] = api('folder-reminders-send.php', $tokens['admin'], $body());
    check($http === 200 && ($again['already_sent'] ?? false) === true && $count() === 1, 'a second reminder within the hour is not added');

    [$http, $alerts] = api('alerts-list.php?office_id=' . $holder, $holderToken);
    $mine = $alerts['reminders'] ?? [];
    check($http === 200 && count($mine) === 1 && $mine[0]['document_id'] === 'DOC-2026-888001' && $mine[0]['message'] === 'Please act on this folder today.', 'the holding office sees the reminder in its alerts');
    [$http, $other] = api('alerts-list.php?office_id=' . $office('TRE'), $tokens['tre']);
    check($http === 200 && count($other['reminders'] ?? []) === 0, 'another office does not see it');

    [$http, $detail] = api('office-documents.php?scope=municipal&id=DOC-2026-888001', $tokens['admin']);
    check($http === 200 && ($detail['document']['can_send_reminder'] ?? false) === true && count($detail['document']['reminders'] ?? []) === 1, 'the administrator sees the folder with its reminder and may send another (got ' . $http . ' ' . substr(json_encode($detail), 0, 300) . ')');
    [$http, $trail] = api('documents-audit-trail.php?id=DOC-2026-888001', $tokens['admin']);
    check($http === 200 && in_array('reminder', array_column($trail['events'] ?? [], 'kind'), true), 'the folder audit trail lists the reminder');

    // Once the folder moves on, the reminder stops showing.
    $pdo->prepare('INSERT INTO movements (document_id, office_id, destination_office_id, status, user_id, scanned_at) VALUES (?, ?, ?, ?, ?, NOW())')
        ->execute(['DOC-2026-888001', $holder, $office('TRE'), 'OUT', $userId]);
    [, $after] = api('alerts-list.php?office_id=' . $holder, $holderToken);
    check(count($after['reminders'] ?? []) === 0, 'a reminder stops showing once the folder moves on');
    [$http] = api('folder-reminders-send.php', $tokens['head'], $body());
    check($http === 409, 'the old movement id is refused after the folder moved');
}
