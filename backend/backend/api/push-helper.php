<?php
declare(strict_types=1);

/**
 * Phone notifications (Firebase Cloud Messaging). When a folder is sent to an office, the staff, head and administrator of that office
 * get a notification on every phone where they have not signed out. A notification only tells people that something is waiting:
 * it records no handoff and changes no custody state, and a failed or disabled push never blocks the movement.
 *
 * Needs FCM_SERVICE_ACCOUNT_FILE in .env (the path of the Firebase service-account JSON, kept outside public_html).
 * Without it the helper does nothing, so the rest of the system works exactly as before.
 */
const SMARTFLOW_PUSH_TOKEN_MAX = 255;
const SMARTFLOW_PUSH_PER_USER_DEVICES = 5;
/** A phone stays notified this long after its sign-in expires. Signing out, a password change or deactivation stops it at once. */
const SMARTFLOW_PUSH_SIGNIN_GRACE_DAYS = 30;

/** SQL condition: the user u has a sign-in that was never revoked and has not been expired for longer than the grace days. */
function smartflow_push_signed_in_sql(): string
{
    return 'EXISTS (SELECT 1 FROM auth_tokens t WHERE t.user_id = u.id AND t.is_revoked = 0 AND t.expires_at > DATE_SUB(NOW(), INTERVAL '
        . SMARTFLOW_PUSH_SIGNIN_GRACE_DAYS . ' DAY))';
}

function smartflow_ensure_push_devices(PDO $pdo): void
{
    static $ready = false;
    if ($ready) return;
    $pdo->exec("CREATE TABLE IF NOT EXISTS push_devices (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id INT UNSIGNED NOT NULL,
        token VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        platform VARCHAR(20) NOT NULL DEFAULT 'android',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY push_token (token), INDEX push_user (user_id, last_seen_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $ready = true;
}

/** A device token is moved to the user who signed in on it last, and each user keeps only the newest few devices. */
function smartflow_push_register_device(PDO $pdo, int $userId, string $token, string $platform = 'android'): void
{
    smartflow_ensure_push_devices($pdo);
    $pdo->prepare('INSERT INTO push_devices (user_id, token, platform) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), platform = VALUES(platform), last_seen_at = NOW()')
        ->execute([$userId, $token, $platform]);
    $old = $pdo->prepare('SELECT id FROM push_devices WHERE user_id = ? ORDER BY last_seen_at DESC, id DESC LIMIT 18446744073709551615 OFFSET ' . SMARTFLOW_PUSH_PER_USER_DEVICES);
    $old->execute([$userId]);
    foreach ($old->fetchAll(PDO::FETCH_COLUMN) as $id) $pdo->prepare('DELETE FROM push_devices WHERE id = ?')->execute([(int)$id]);
}

function smartflow_push_forget_device(PDO $pdo, int $userId, string $token): void
{
    smartflow_ensure_push_devices($pdo);
    $pdo->prepare('DELETE FROM push_devices WHERE token = ? AND user_id = ?')->execute([$token, $userId]);
}

/** Tokens of one office's active staff, head and administrator who have not signed out (see the grace days above). */
function smartflow_push_tokens_for_office(PDO $pdo, int $officeId): array
{
    smartflow_ensure_push_devices($pdo);
    $stmt = $pdo->prepare("SELECT d.token FROM push_devices d JOIN users u ON u.id = d.user_id
        WHERE u.office_id = ? AND u.is_active = 1 AND u.role IN ('staff','head','admin')
          AND " . smartflow_push_signed_in_sql() . "
        ORDER BY d.id");
    $stmt->execute([$officeId]);
    return array_map('strval', $stmt->fetchAll(PDO::FETCH_COLUMN));
}

/** Tokens of one person's signed-in phones (for a message that is only for them, such as the answer to their request). */
function smartflow_push_tokens_for_user(PDO $pdo, int $userId): array
{
    smartflow_ensure_push_devices($pdo);
    $stmt = $pdo->prepare("SELECT d.token FROM push_devices d JOIN users u ON u.id = d.user_id
        WHERE u.id = ? AND u.is_active = 1
          AND " . smartflow_push_signed_in_sql() . "
        ORDER BY d.id");
    $stmt->execute([$userId]);
    return array_map('strval', $stmt->fetchAll(PDO::FETCH_COLUMN));
}

/** Tokens of active administrators who still have a signed-in session (for sign-up requests waiting for a decision). */
function smartflow_push_tokens_for_admins(PDO $pdo): array
{
    smartflow_ensure_push_devices($pdo);
    $stmt = $pdo->query("SELECT d.token FROM push_devices d JOIN users u ON u.id = d.user_id
        WHERE u.is_active = 1 AND u.role = 'admin'
          AND " . smartflow_push_signed_in_sql() . "
        ORDER BY d.id");
    return array_map('strval', $stmt->fetchAll(PDO::FETCH_COLUMN));
}

/**
 * Tell one office about a folder. Returns counts for tests and logs. Never throws.
 * @return array{sent:int,failed:int,removed:int,disabled:bool}
 */
function smartflow_push_notify_office(PDO $pdo, int $officeId, string $title, string $body, array $data = [], int $exceptUserId = 0): array
{
    $tokens = smartflow_push_tokens_for_office($pdo, $officeId);
    if ($exceptUserId > 0) {
        $own = array_flip(smartflow_push_tokens_for_user($pdo, $exceptUserId));
        $tokens = array_values(array_filter($tokens, static fn (string $token): bool => !isset($own[$token])));
    }
    return smartflow_push_send($pdo, $tokens, $title, $body, $data);
}

/** The same message for one person's phones. */
function smartflow_push_notify_user(PDO $pdo, int $userId, string $title, string $body, array $data = []): array
{
    return smartflow_push_send($pdo, smartflow_push_tokens_for_user($pdo, $userId), $title, $body, $data);
}

/** The same message for every signed-in administrator. */
function smartflow_push_notify_admins(PDO $pdo, string $title, string $body, array $data = []): array
{
    return smartflow_push_send($pdo, smartflow_push_tokens_for_admins($pdo), $title, $body, $data);
}

/**
 * Send one message to a list of phones. Returns counts for tests and logs. Never throws.
 * @param list<string> $tokens
 * @return array{sent:int,failed:int,removed:int,disabled:bool}
 */
function smartflow_push_send(PDO $pdo, array $tokens, string $title, string $body, array $data = []): array
{
    $result = ['sent' => 0, 'failed' => 0, 'removed' => 0, 'disabled' => false];
    try {
        $transport = smartflow_push_transport();
        if ($transport === null) { $result['disabled'] = true; return $result; }
        $payload = array_map('strval', $data);
        foreach ($tokens as $token) {
            $outcome = $transport($token, $title, $body, $payload);
            if ($outcome === 'ok') $result['sent']++;
            elseif ($outcome === 'invalid') {
                $pdo->prepare('DELETE FROM push_devices WHERE token = ?')->execute([$token]);
                $result['removed']++;
            } else $result['failed']++;
        }
    } catch (Throwable $e) {
        error_log('push notify failed: ' . $e->getMessage());
        $result['failed']++;
    }
    return $result;
}

/** A closure that sends one message and answers 'ok', 'invalid' (token gone) or 'error'; null when push is not set up. */
function smartflow_push_transport(): ?callable
{
    if (isset($GLOBALS['smartflow_push_transport']) && is_callable($GLOBALS['smartflow_push_transport'])) return $GLOBALS['smartflow_push_transport'];
    $file = trim((string)($_ENV['FCM_SERVICE_ACCOUNT_FILE'] ?? ''));
    // A path that is not absolute is read from this api folder, so a host can keep the key one or two folders above public_html.
    if ($file !== '' && !preg_match('#^(/|[A-Za-z]:[\\\\/])#', $file)) $file = __DIR__ . '/' . $file;
    if ($file === '' || !is_readable($file) || !function_exists('curl_init') || !function_exists('openssl_sign')) return null;
    return static fn (string $token, string $title, string $body, array $data): string => smartflow_fcm_send($file, $token, $title, $body, $data);
}

function smartflow_b64url(string $raw): string
{
    return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
}

/** An OAuth access token for Firebase, kept in the private cache folder until shortly before it expires. */
function smartflow_fcm_access_token(array $account): ?string
{
    $cache = __DIR__ . '/cache/fcm-token.json';
    $cached = is_readable($cache) ? json_decode((string)file_get_contents($cache), true) : null;
    if (is_array($cached) && ($cached['expires'] ?? 0) > time() + 120 && ($cached['client'] ?? '') === ($account['client_email'] ?? '')) return (string)$cached['token'];
    $now = time();
    $head = smartflow_b64url(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
    $claims = smartflow_b64url(json_encode(['iss' => $account['client_email'], 'scope' => 'https://www.googleapis.com/auth/firebase.messaging',
        'aud' => 'https://oauth2.googleapis.com/token', 'iat' => $now, 'exp' => $now + 3600]));
    $signature = '';
    if (!openssl_sign($head . '.' . $claims, $signature, (string)$account['private_key'], OPENSSL_ALGO_SHA256)) return null;
    $jwt = $head . '.' . $claims . '.' . smartflow_b64url($signature);
    $ch = curl_init('https://oauth2.googleapis.com/token');
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 8,
        CURLOPT_POSTFIELDS => http_build_query(['grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion' => $jwt])]);
    $raw = curl_exec($ch);
    $http = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $json = is_string($raw) ? json_decode($raw, true) : null;
    if ($http !== 200 || !is_array($json) || empty($json['access_token'])) return null;
    @file_put_contents($cache, json_encode(['token' => $json['access_token'], 'expires' => $now + (int)($json['expires_in'] ?? 3000), 'client' => $account['client_email']]), LOCK_EX);
    return (string)$json['access_token'];
}

function smartflow_fcm_send(string $accountFile, string $token, string $title, string $body, array $data): string
{
    $account = json_decode((string)@file_get_contents($accountFile), true);
    if (!is_array($account) || empty($account['project_id']) || empty($account['client_email']) || empty($account['private_key'])) return 'error';
    $access = smartflow_fcm_access_token($account);
    if ($access === null) return 'error';
    $message = ['message' => [
        'token' => $token,
        'notification' => ['title' => $title, 'body' => $body],
        'data' => $data,
        'android' => ['priority' => 'HIGH', 'notification' => ['channel_id' => 'folders']],
    ]];
    $ch = curl_init('https://fcm.googleapis.com/v1/projects/' . rawurlencode((string)$account['project_id']) . '/messages:send');
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 8,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $access, 'Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode($message, JSON_THROW_ON_ERROR)]);
    $raw = curl_exec($ch);
    $http = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($http === 200) return 'ok';
    $status = is_string($raw) ? (string)(json_decode($raw, true)['error']['status'] ?? '') : '';
    return ($http === 404 || $status === 'NOT_FOUND' || $status === 'UNREGISTERED' || $status === 'INVALID_ARGUMENT') ? 'invalid' : 'error';
}

/** The message for a folder that has just been sent to an office. */
function smartflow_push_for_folder_sent(PDO $pdo, string $documentId, int $toOfficeId, string $fromOfficeName, string $fromOfficeCode, bool $isReturn): array
{
    $stmt = $pdo->prepare('SELECT title FROM documents WHERE id = ?');
    $stmt->execute([$documentId]);
    $title = trim((string)$stmt->fetchColumn());
    return [
        $isReturn ? 'A folder was returned to your office' : 'A folder is on its way to your office',
        ($title !== '' ? $title . ' · ' : '') . $documentId . ' · from ' . ($fromOfficeName !== '' ? $fromOfficeName : $fromOfficeCode) . '. Open it and press Receive when it arrives.',
        ['type' => 'folder_incoming', 'document_id' => $documentId, 'office_id' => $toOfficeId],
    ];
}

/** A head or the administrator reminded this office about a folder. */
function smartflow_push_for_reminder(string $documentId, string $fromOfficeName, string $message): array
{
    $text = 'Reminder from ' . ($fromOfficeName !== '' ? $fromOfficeName : 'another office') . ' about ' . $documentId . '.';
    $message = trim($message);
    if ($message !== '') $text .= ' ' . (function_exists('mb_substr') ? mb_substr($message, 0, 120) : substr($message, 0, 120));
    return ['A reminder about a folder', $text, ['type' => 'folder_reminder', 'document_id' => $documentId]];
}

/** A new request is waiting for the office that has to answer it. */
function smartflow_push_for_new_request(string $requestCode, string $requesterOfficeName): array
{
    return ['A new request for your office', ($requestCode !== '' ? $requestCode . ' · ' : '') . 'from ' . ($requesterOfficeName !== '' ? $requesterOfficeName : 'another office') . '. Open Requests to answer it.',
        ['type' => 'request_new', 'request_code' => $requestCode]];
}

/** The answer to a request the person made. */
function smartflow_push_for_request_update(string $action, string $requestCode, string $officeName): array
{
    $what = ['approve' => 'accepted', 'reject' => 'declined', 'fulfill' => 'closed', 'link' => 'linked to a folder'][$action] ?? 'updated';
    return ['Your request was ' . $what, ($requestCode !== '' ? $requestCode . ' · ' : '') . ($officeName !== '' ? $officeName . ' ' : '') . 'updated your request. Open Requests to read the full note.',
        ['type' => 'request_update', 'request_code' => $requestCode]];
}

/** A sign-up is waiting for an administrator. The message holds no name, username or email. */
function smartflow_push_for_signup(): array
{
    return ['A sign-up request is waiting', 'Someone asked for access to SmartFlow. Open Users to approve or decline.', ['type' => 'signup_pending']];
}

/** Send after the response has gone out, so the person who pressed Send never waits for Firebase. */
function smartflow_push_after_response(callable $work): void
{
    register_shutdown_function(static function () use ($work): void {
        if (function_exists('fastcgi_finish_request')) @fastcgi_finish_request();
        try { $work(); } catch (Throwable $e) { error_log('push after response failed: ' . $e->getMessage()); }
    });
}
