<?php
// POST /auth-login.php
// Body: { "username": "...", "password": "..." }
// Returns a Bearer token compatible with config.php (base64 of "<user_id>|<random>").

require __DIR__ . '/config.php';
require_once __DIR__ . '/users-helper.php';
require_once __DIR__ . '/mfa-helper.php';
require_once __DIR__ . '/mailtrap-api-config.php';

smartflow_ensure_users_active_column($pdo);
smartflow_ensure_users_password_reset_columns($pdo);

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response([
        'success' => false,
        'message' => 'Method not allowed',
    ], 405);
}

$body = get_json_body();
$username = trim((string)($body['username'] ?? ''));
$password = (string)($body['password'] ?? '');
smartflow_public_auth_limit('login', 60, $username, 20);

if ($username === '' || $password === '') {
    json_response([
        'success' => false,
        'message' => 'Username and password are required',
    ], 400);
}

$stmtPending = $pdo->prepare("
    SELECT status, password_hash FROM signup_requests WHERE username = :username ORDER BY id DESC LIMIT 1
");
$stmtPending->execute([':username' => $username]);
$pending = $stmtPending->fetch();
if ($pending && $pending['status'] === 'pending' && password_verify($password, $pending['password_hash'])) {
    json_response([
        'success' => false,
        'message' => 'Account pending admin approval. Check your sign-up status or contact LGU IT.',
    ], 403);
}

// Serialize issuance with password changes and account deactivation.
$pdo->beginTransaction();
$stmt = $pdo->prepare('
    SELECT u.id, u.name, u.username, u.email, u.password_hash, u.role, u.is_active,
           u.must_change_password, (u.temp_password_expires_at IS NOT NULL AND u.temp_password_expires_at < NOW()) AS temp_expired,
           o.id AS office_id, o.name AS office_name, o.code AS office_code
    FROM users u
    JOIN offices o ON o.id = u.office_id
    WHERE u.username = :username
    LIMIT 1 FOR UPDATE
');
$stmt->execute([':username' => $username]);
$user = $stmt->fetch();

if (!$user || !password_verify($password, $user['password_hash'])) {
    $pdo->rollBack();
    // Use a generic message to avoid revealing which field is wrong.
    json_response([
        'success' => false,
        'message' => 'Invalid username or password',
    ], 401);
}

if (!(int)($user['is_active'] ?? 1)) {
    $pdo->rollBack();
    json_response([
        'success' => false,
        'message' => 'This account has been deactivated. Contact your municipal administrator.',
    ], 403);
}

if ((int)$user['must_change_password'] && (int)$user['temp_expired']) {
    $pdo->rollBack();
    json_response([
        'success' => false,
        'message' => 'Your temporary password has expired. Ask your administrator to reset it again.',
    ], 403);
}

if (smartflow_mfa_required_for((string)$user['role'])) {
    $email = trim((string)($user['email'] ?? ''));
    if ($email === '') {
        $pdo->rollBack();
        json_response([
            'success' => false,
            'message' => 'This account needs an email address on file for the sign-in code. Contact your municipal administrator.',
        ], 403);
    }
    [$challengeId, $code] = smartflow_mfa_issue($pdo, (int)$user['id']);
    $pdo->commit();
    $sent = smartflow_send_email($email, 'SmartFlow sign-in code',
        "Hello {$user['name']},\n\nYour SmartFlow sign-in code is: $code\n\nIt expires in 10 minutes and works once. " .
        "If you did not just sign in, change your password and tell your administrator.\n\nSmartFlow LGU System", 'login_code');
    if (empty($sent['success'])) {
        $pdo->prepare('UPDATE login_challenges SET used_at = NOW() WHERE id = ?')->execute([$challengeId]);
        json_response([
            'success' => false,
            'message' => 'The sign-in code could not be emailed. Try again later or contact your municipal administrator.',
        ], 503);
    }
    json_response([
        'success' => true,
        'mfa_required' => true,
        'challenge_id' => $challengeId,
        'expires_in' => SMARTFLOW_MFA_TTL_SECONDS,
        'email_hint' => smartflow_mfa_email_hint($email),
    ]);
}

$pdo->commit();
smartflow_login_success($pdo, $user);
