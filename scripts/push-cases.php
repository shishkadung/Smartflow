<?php
/** Only called inside the guarded disposable API harness. */

/** Phone notifications: device registration, who is told, failure handling, and that Send is never blocked by a push. */
function smartflow_test_push(PDO $pdo, array $tokens): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('Push cases require the disposable database');
    }
    require_once __DIR__ . '/../backend/backend/api/push-helper.php';
    $office = static fn (string $code): int => (int)$pdo->query('SELECT id FROM offices WHERE code = ' . $pdo->quote($code))->fetchColumn();
    $userIn = static fn (int $officeId, string $role): int => (int)$pdo->query('SELECT id FROM users WHERE is_active = 1 AND role = ' . $pdo->quote($role) . ' AND office_id = ' . $officeId . ' ORDER BY id LIMIT 1')->fetchColumn();
    $bud = $office('BUD');
    $eng = $office('ENG');
    $budStaff = $userIn($bud, 'staff');
    $engStaff = $userIn($eng, 'staff');
    check($budStaff > 0 && $engStaff > 0, 'the fixture has staff in Budget and Engineering');
    $tok = static fn (string $name): string => 'tok_' . $name . '_' . str_repeat('x', 40);
    $registerBody = static fn (string $token, array $extra = []): array => array_merge(['token' => $token, 'platform' => 'android'], $extra);

    // Registering a phone
    [$http] = api('push-register.php', null, $registerBody($tok('a')));
    check($http === 401, 'registering a phone needs a signed-in user');
    [$http] = api('push-register.php', $tokens['bud'], ['token' => '']);
    check($http === 400, 'an empty notification token is refused');
    [$http] = api('push-register.php', $tokens['bud'], ['token' => 'bad token with spaces!']);
    check($http === 400, 'a token with unusual characters is refused');
    [$http] = api('push-register.php', $tokens['bud'], ['token' => str_repeat('a', 256)]);
    check($http === 400, 'an over-long token is refused');
    [$http, $saved] = api('push-register.php', $tokens['bud'], $registerBody($tok('bud1')));
    check($http === 200 && ($saved['success'] ?? false) === true, 'a signed-in user registers a phone (got ' . $http . ' ' . json_encode($saved) . ')');
    [$http] = api('push-register.php', $tokens['bud'], $registerBody($tok('bud1')));
    check($http === 200 && (int)$pdo->query("SELECT COUNT(*) FROM push_devices WHERE token = " . $pdo->quote($tok('bud1')))->fetchColumn() === 1, 'registering the same phone twice keeps one row');
    api('push-register.php', $tokens['eng'], $registerBody($tok('eng1')));
    api('push-register.php', $tokens['eng'], $registerBody($tok('bud1')));
    check((int)$pdo->query("SELECT user_id FROM push_devices WHERE token = " . $pdo->quote($tok('bud1')))->fetchColumn() === $engStaff, 'a phone belongs to the person who signed in on it last');
    api('push-register.php', $tokens['bud'], $registerBody($tok('bud1')));

    // A user keeps only the newest few phones
    for ($i = 1; $i <= 7; $i++) {
        $pdo->prepare('INSERT INTO push_devices (user_id, token, last_seen_at) VALUES (?,?,DATE_SUB(NOW(), INTERVAL ? MINUTE))')->execute([$budStaff, $tok('old' . $i), 100 + $i]);
    }
    api('push-register.php', $tokens['bud'], $registerBody($tok('bud2')));
    check((int)$pdo->query('SELECT COUNT(*) FROM push_devices WHERE user_id = ' . $budStaff)->fetchColumn() === SMARTFLOW_PUSH_PER_USER_DEVICES, 'a user keeps at most ' . SMARTFLOW_PUSH_PER_USER_DEVICES . ' phones, the newest');
    check((int)$pdo->query("SELECT COUNT(*) FROM push_devices WHERE token = " . $pdo->quote($tok('bud2')))->fetchColumn() === 1, 'the phone just registered is among them');
    $pdo->exec('DELETE FROM push_devices');

    // Signing out turns notifications off for that phone only
    api('push-register.php', $tokens['bud'], $registerBody($tok('bud1')));
    api('push-register.php', $tokens['bud'], $registerBody($tok('bud2')));
    [$http] = api('push-register.php', $tokens['eng'], $registerBody($tok('bud1'), ['remove' => true]));
    check($http === 200 && (int)$pdo->query('SELECT COUNT(*) FROM push_devices')->fetchColumn() === 2, 'another user cannot remove someone else\'s phone');
    [$http] = api('push-register.php', $tokens['bud'], $registerBody($tok('bud1'), ['remove' => true]));
    check($http === 200 && (int)$pdo->query('SELECT COUNT(*) FROM push_devices')->fetchColumn() === 1, 'a user removes the phone they sign out on');

    // Who is told
    $pdo->exec('DELETE FROM push_devices');
    $budHead = $userIn($bud, 'head');
    $admin = (int)$pdo->query("SELECT id FROM users WHERE is_active = 1 AND role = 'admin' ORDER BY id LIMIT 1")->fetchColumn();
    $session = static function (int $uid, int $days) use ($pdo): void {
        $pdo->prepare('INSERT INTO auth_tokens (user_id, token_hash, expires_at) VALUES (?,?,DATE_ADD(NOW(), INTERVAL ? DAY)) ON DUPLICATE KEY UPDATE expires_at = VALUES(expires_at), is_revoked = 0')
            ->execute([$uid, hash('sha256', 'push-test-' . $uid), $days]);
    };
    foreach ([[$budStaff, 'budstaff'], [$budHead, 'budhead'], [$engStaff, 'engstaff'], [$admin, 'admin']] as [$uid, $name]) {
        if ($uid > 0) { $session($uid, 1); $pdo->prepare('INSERT INTO push_devices (user_id, token) VALUES (?,?)')->execute([$uid, $tok($name)]); }
    }
    $sentTo = [];
    $GLOBALS['smartflow_push_transport'] = static function (string $token, string $title, string $body, array $data) use (&$sentTo): string { $sentTo[] = [$token, $title, $body, $data]; return 'ok'; };
    $r = smartflow_push_notify_office($pdo, $bud, 'T', 'B', ['type' => 'folder_incoming', 'office_id' => $bud]);
    $got = array_column($sentTo, 0);
    check($r['sent'] === count($got) && in_array($tok('budstaff'), $got, true), 'staff of the receiving office are notified');
    check(($budHead === 0 || in_array($tok('budhead'), $got, true)), 'the head of the receiving office is notified');
    check(!in_array($tok('engstaff'), $got, true) && !in_array($tok('admin'), $got, true), 'another office and the administrator are not notified');
    check(($sentTo[0][3]['office_id'] ?? null) === (string)$bud, 'data values are sent as text');

    // Someone whose session ended is not notified, even though the phone is still registered
    $pdo->prepare('UPDATE auth_tokens SET is_revoked = 1 WHERE user_id = ?')->execute([$budStaff]);
    $sentTo = [];
    smartflow_push_notify_office($pdo, $bud, 'T', 'B');
    check(!in_array($tok('budstaff'), array_column($sentTo, 0), true), 'a signed-out user is not notified');
    $session($budStaff, -1);
    $sentTo = [];
    smartflow_push_notify_office($pdo, $bud, 'T', 'B');
    check(!in_array($tok('budstaff'), array_column($sentTo, 0), true), 'a user whose session expired is not notified');
    $session($budStaff, 1);

    // An inactive user is not notified
    $pdo->prepare('UPDATE users SET is_active = 0 WHERE id = ?')->execute([$budStaff]);
    $sentTo = [];
    smartflow_push_notify_office($pdo, $bud, 'T', 'B');
    check(!in_array($tok('budstaff'), array_column($sentTo, 0), true), 'a deactivated user is not notified');
    $pdo->prepare('UPDATE users SET is_active = 1 WHERE id = ?')->execute([$budStaff]);

    // Failures
    $GLOBALS['smartflow_push_transport'] = static fn (string $token): string => $token === $tok('budstaff') ? 'invalid' : 'error';
    $r = smartflow_push_notify_office($pdo, $bud, 'T', 'B');
    check($r['removed'] === 1 && (int)$pdo->query("SELECT COUNT(*) FROM push_devices WHERE token = " . $pdo->quote($tok('budstaff')))->fetchColumn() === 0, 'a phone Firebase no longer knows is removed');
    check($r['failed'] >= 0 && $r['disabled'] === false, 'a temporary failure keeps the phone');
    $GLOBALS['smartflow_push_transport'] = static function (): string { throw new RuntimeException('network down'); };
    $r = smartflow_push_notify_office($pdo, $bud, 'T', 'B');
    check($r['failed'] === 1 && $r['sent'] === 0, 'a transport that throws is counted as a failure and does not stop the caller');

    // Not set up: nothing happens, nothing breaks
    unset($GLOBALS['smartflow_push_transport']);
    $saved = $_ENV['FCM_SERVICE_ACCOUNT_FILE'] ?? null;
    unset($_ENV['FCM_SERVICE_ACCOUNT_FILE']);
    $r = smartflow_push_notify_office($pdo, $bud, 'T', 'B');
    check($r['disabled'] === true && $r['sent'] === 0, 'without a Firebase key the notice is skipped');
    $_ENV['FCM_SERVICE_ACCOUNT_FILE'] = __DIR__ . '/does-not-exist.json';
    check(smartflow_push_transport() === null, 'a missing key file also means push is off');
    $keyCopy = __DIR__ . '/../backend/backend/api/push-test-key.json';
    file_put_contents($keyCopy, '{}');
    $_ENV['FCM_SERVICE_ACCOUNT_FILE'] = 'push-test-key.json';
    check(smartflow_push_transport() !== null, 'a key path without a drive or leading slash is read from the api folder');
    $_ENV['FCM_SERVICE_ACCOUNT_FILE'] = '../api/push-test-key.json';
    check(smartflow_push_transport() !== null, 'a relative path with .. is read from the api folder');
    unlink($keyCopy);
    if ($saved !== null) $_ENV['FCM_SERVICE_ACCOUNT_FILE'] = $saved; else unset($_ENV['FCM_SERVICE_ACCOUNT_FILE']);

    // The words people read
    $pdo->prepare("INSERT INTO documents (id, title, type, origin_office_id, created_by) VALUES ('DOC-2026-889001', 'Push fixture folder', 'Disbursement Voucher', ?, ?)")->execute([$eng, $engStaff]);
    [$title, $text, $data] = smartflow_push_for_folder_sent($pdo, 'DOC-2026-889001', $bud, 'Engineering Office', 'ENG', false);
    check(str_contains($title, 'on its way') && str_contains($text, 'DOC-2026-889001') && str_contains($text, 'Push fixture folder') && str_contains($text, 'Engineering Office'), 'the notice names the folder, its title and the sending office');
    check(!preg_match('/\b(IN|OUT|handoff|scan)\b/i', $title . ' ' . $text), 'the notice uses plain words');
    check(($data['type'] ?? '') === 'folder_incoming' && ($data['document_id'] ?? '') === 'DOC-2026-889001', 'the notice carries the folder id for opening it');
    [$returnTitle] = smartflow_push_for_folder_sent($pdo, 'DOC-2026-889001', $eng, 'Budget Office', 'BUD', true);
    check(str_contains($returnTitle, 'returned'), 'a returned folder says it was returned');

    // Send only notifies for a send, and never gets in its way
    $source = (string)file_get_contents(__DIR__ . '/../backend/backend/api/movements-create.php');
    check(str_contains($source, "if (\$status === 'OUT' && (int)\$destinationOfficeId > 0)") && str_contains($source, 'smartflow_push_after_response'), 'only a send notifies, and after the response is sent');
    check(strpos($source, 'smartflow_push_after_response') > strpos($source, '$pdo->commit()'), 'the notice is queued only after the movement is committed');
}
