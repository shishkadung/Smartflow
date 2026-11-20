<?php
// POST /auth-login-verify.php
// Body: { "challenge_id": "...", "code": "123456" }
// Second sign-in step: a valid, unexpired, unused code issues the same token and user payload as auth-login.php.

require __DIR__ . '/config.php';
require_once __DIR__ . '/users-helper.php';
require_once __DIR__ . '/mfa-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response(['success' => false, 'message' => 'Method not allowed'], 405);
}

$body = get_json_body();
$challengeId = strtolower(trim((string)($body['challenge_id'] ?? '')));
$code = trim((string)($body['code'] ?? ''));
smartflow_public_auth_limit('login_verify', 60, $challengeId !== '' ? $challengeId : null, 10);

if (!preg_match('/^[a-f0-9]{32}$/D', $challengeId) || !preg_match('/^\d{6}$/D', $code)) {
    json_response(['success' => false, 'message' => 'Enter the 6-digit code from your email.'], 400);
}

$invalid = static fn() => json_response(['success' => false, 'message' => 'That code is not valid or has expired. Sign in again to get a new one.'], 401);

$pdo->beginTransaction();
$stmt = $pdo->prepare('SELECT id, user_id, code_hash, attempts, (expires_at < NOW()) AS expired, used_at FROM login_challenges WHERE id = ? FOR UPDATE');
$stmt->execute([$challengeId]);
$challenge = $stmt->fetch();
if (!$challenge || $challenge['used_at'] !== null || (int)$challenge['expired'] || (int)$challenge['attempts'] >= SMARTFLOW_MFA_MAX_ATTEMPTS) {
    $pdo->rollBack();
    $invalid();
}
if (!password_verify($code, $challenge['code_hash'])) {
    $attempts = (int)$challenge['attempts'] + 1;
    $pdo->prepare('UPDATE login_challenges SET attempts = ?, used_at = IF(? >= ?, NOW(), NULL) WHERE id = ?')
        ->execute([$attempts, $attempts, SMARTFLOW_MFA_MAX_ATTEMPTS, $challengeId]);
    $pdo->commit();
    $invalid();
}

$pdo->prepare('UPDATE login_challenges SET used_at = NOW() WHERE id = ?')->execute([$challengeId]);
$u = $pdo->prepare('
    SELECT u.id, u.name, u.username, u.role, u.is_active,
           o.id AS office_id, o.name AS office_name, o.code AS office_code
    FROM users u JOIN offices o ON o.id = u.office_id
    WHERE u.id = ? LIMIT 1 FOR UPDATE
');
$u->execute([(int)$challenge['user_id']]);
$user = $u->fetch();
if (!$user || !(int)($user['is_active'] ?? 1)) {
    $pdo->commit();
    json_response(['success' => false, 'message' => 'This account has been deactivated. Contact your municipal administrator.'], 403);
}
$pdo->commit();
smartflow_login_success($pdo, $user);
