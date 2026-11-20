<?php
// Email sign-in code (second step after the password) for the roles listed in MFA_REQUIRED_ROLES.

const SMARTFLOW_MFA_TTL_SECONDS = 600;
const SMARTFLOW_MFA_MAX_ATTEMPTS = 5;

function smartflow_mfa_required_for(string $role): bool
{
    $list = array_filter(array_map(static fn($r) => strtolower(trim($r)), explode(',', (string)($_ENV['MFA_REQUIRED_ROLES'] ?? ''))));
    return in_array(strtolower($role), $list, true);
}

function smartflow_mfa_email_hint(string $email): string
{
    [$local, $domain] = array_pad(explode('@', $email, 2), 2, '');
    return substr($local, 0, 1) . str_repeat('*', max(2, strlen($local) - 1)) . '@' . $domain;
}

/** Issues the code inside the caller's open transaction; returns [challengeId, code]. */
function smartflow_mfa_issue(PDO $pdo, int $userId): array
{
    $pdo->prepare('UPDATE login_challenges SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL')->execute([$userId]);
    $id = bin2hex(random_bytes(16));
    $code = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    $pdo->prepare('INSERT INTO login_challenges (id, user_id, code_hash, expires_at) VALUES (?,?,?,DATE_ADD(NOW(), INTERVAL ' . SMARTFLOW_MFA_TTL_SECONDS . ' SECOND))')
        ->execute([$id, $userId, password_hash($code, PASSWORD_DEFAULT)]);
    return [$id, $code];
}

/** Token plus the same user payload the password-only login returns. */
function smartflow_login_success(PDO $pdo, array $user): void
{
    $token = generate_auth_token((int)$user['id'], 86400);
    $full = smartflow_fetch_user_by_id($pdo, (int)$user['id']);
    json_response([
        'success' => true,
        'token' => $token,
        'user' => smartflow_user_payload($full ?: [
            'id' => (int)$user['id'],
            'name' => $user['name'],
            'username' => $user['username'],
            'role' => $user['role'],
            'office_id' => (int)$user['office_id'],
            'office_name' => $user['office_name'],
            'office_code' => $user['office_code'],
            'is_active' => 1,
            'avatar_path' => null,
        ]),
    ]);
}
