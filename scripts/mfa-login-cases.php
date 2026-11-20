<?php
/** Emailed sign-in code (second step), included only by the disposable API harness.
 * Real mail is never sent: a loopback stand-in SMTP server receives it (scripts/smtp-stub.php).
 * The default harness servers have MFA_REQUIRED_ROLES unset, so every other case keeps password-only login.
 */
function smartflow_test_mfa_login(PDO $pdo): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('MFA login cases require the disposable harness database');
    }
    $smtpPort = $GLOBALS['smtpPort']; $smtpLog = $GLOBALS['smtpLog'];
    // The public sign-in limit is 60 a minute per address; these cases would otherwise starve the cases that follow.
    $clearLimits = static function (): void {
        foreach (glob(dirname(__DIR__) . '/backend/backend/api/cache/rate_limit/*.json') ?: [] as $f) @unlink($f);
    };
    $clearLimits();
    $servers = [];
    $start = static function (array $env) use (&$servers): string {
        $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        if (!$socket) throw new RuntimeException($errstr);
        $address = stream_socket_get_name($socket, false);
        fclose($socket);
        $proc = proc_open([PHP_BINARY, '-d', 'variables_order=EGPCS', '-S', $address, '-t', dirname(__DIR__)],
            [0 => ['pipe', 'r'], 1 => ['file', $GLOBALS['serverLog'], 'a'], 2 => ['file', $GLOBALS['serverLog'], 'a']], $pipes, dirname(__DIR__),
            array_merge($GLOBALS['environment'], $env));
        if (!is_resource($proc)) throw new RuntimeException('MFA test API server could not start');
        fclose($pipes[0]);
        $servers[] = $proc;
        for ($i = 0; $i < 40; $i++) {
            $probe = @fsockopen('127.0.0.1', (int)substr($address, strrpos($address, ':') + 1), $e, $m, 0.1);
            if ($probe) { fclose($probe); break; }
            usleep(50000);
        }
        return "http://$address/backend/backend/api";
    };
    $smtpEnv = ['SMTP_HOST' => '127.0.0.1', 'SMTP_PORT' => (string)$smtpPort, 'SMTP_SECURE' => 'none',
        'SMTP_USERNAME' => 'smtp-user@synthetic.test', 'SMTP_PASSWORD' => 'synthetic-app-password', 'MAIL_FROM_ADDRESS' => ''];
    $on = static function (string $base, callable $run) {
        $old = $GLOBALS['base']; $GLOBALS['base'] = $base;
        try { return $run(); } finally { $GLOBALS['base'] = $old; }
    };
    $logged = static function () use ($smtpLog): int {
        return is_file($smtpLog) ? count(array_filter(explode("\n", (string)file_get_contents($smtpLog)))) : 0;
    };
    $lastCode = static function () use ($smtpLog): string {
        $lines = array_values(array_filter(explode("\n", (string)file_get_contents($smtpLog))));
        $message = json_decode(end($lines), true);
        [, $body] = explode("\r\n\r\n", $message['data'], 2);
        $text = (string)base64_decode(str_replace(["\r", "\n"], '', $body));
        return preg_match('/sign-in code is: (\d{6})/', $text, $m) === 1 ? $m[1] : '';
    };
    $insert = $pdo->prepare('INSERT INTO users (id, name, username, password_hash, office_id, role, email) VALUES (?,?,?,?,4,?,?)');
    $fixture = static function (string $role, ?string $email) use ($insert): string {
        $username = 'mfatest_' . $role . '_' . bin2hex(random_bytes(3));
        $insert->execute([random_int(300000, 900000), 'MFA fixture ' . $role, $username, password_hash('test-password', PASSWORD_DEFAULT), $role, $email]);
        return $username;
    };
    $login = static fn(string $u, string $p = 'test-password') => api('auth-login.php', null, ['username' => $u, 'password' => $p]);
    $verify = static fn(string $id, string $code) => api('auth-login-verify.php', null, ['challenge_id' => $id, 'code' => $code]);

    try {
        $mfa = $start($smtpEnv + ['MFA_REQUIRED_ROLES' => 'admin, head']);
        $off = $start($smtpEnv);

        // Switch off (default): password alone signs in, no mail.
        $adminOff = $fixture('admin', 'mfa-admin-off@synthetic.test');
        $before = $logged();
        [$http, $body] = $on($off, fn() => $login($adminOff));
        check($http === 200 && isset($body['token']) && !isset($body['mfa_required']) && $logged() === $before,
            'with MFA_REQUIRED_ROLES unset an administrator still signs in with the password alone and no mail is sent');

        // Switch on: staff unaffected, admin and head need a code.
        $staff = $fixture('staff', 'mfa-staff@synthetic.test');
        [$http, $body] = $on($mfa, fn() => $login($staff));
        check($http === 200 && isset($body['token']), 'a staff account is not asked for a code');

        $admin = $fixture('admin', 'mfa-admin@synthetic.test');
        $before = $logged();
        [$http, $body] = $on($mfa, fn() => $login($admin));
        check($http === 200 && ($body['mfa_required'] ?? false) === true && !isset($body['token']) && !isset($body['user'])
            && preg_match('/^[a-f0-9]{32}$/D', (string)$body['challenge_id']) === 1 && $body['expires_in'] === 600
            && $logged() === $before + 1, 'a correct password for an administrator returns a challenge, no token, and sends one email');
        check(str_contains($body['email_hint'], '@synthetic.test') && !str_contains($body['email_hint'], 'mfa-admin@'),
            'the response hints at the mailbox without revealing the address');
        $challenge = $body['challenge_id']; $code = $lastCode();
        check(preg_match('/^\d{6}$/D', $code) === 1, 'the emailed message carries a six-digit code');

        [$http] = $on($mfa, fn() => $login($admin, 'wrong-password'));
        check($http === 401 && $logged() === $before + 1, 'a wrong password sends no code');

        $wrong = $code === '000000' ? '111111' : '000000';
        [$http] = $on($mfa, fn() => $verify($challenge, $wrong));
        check($http === 401, 'a wrong code is refused');
        [$http] = $on($mfa, fn() => $verify($challenge, 'abc'));
        check($http === 400, 'a malformed code is rejected before it counts');
        [$http, $ok] = $on($mfa, fn() => $verify($challenge, $code));
        check($http === 200 && isset($ok['token']) && ($ok['user']['username'] ?? '') === $admin && ($ok['user']['role'] ?? '') === 'admin',
            'the right code issues the same token and user payload as a password-only sign-in');
        [$http, $session] = $on($mfa, fn() => api('auth-session.php', $ok['token']));
        check($http === 200, 'the token issued after the code is a working session');
        [$http] = $on($mfa, fn() => $verify($challenge, $code));
        check($http === 401, 'a code cannot be used twice');

        // Lockout after five wrong guesses, even if the real code is then supplied.
        $head = $fixture('head', 'mfa-head@synthetic.test');
        [, $body] = $on($mfa, fn() => $login($head));
        $challenge = $body['challenge_id']; $code = $lastCode();
        $wrong = $code === '000000' ? '111111' : '000000';
        for ($i = 0; $i < 5; $i++) $on($mfa, fn() => $verify($challenge, $wrong));
        [$http] = $on($mfa, fn() => $verify($challenge, $code));
        check($http === 401, 'after five wrong codes the challenge is dead even for the correct code');

        // A new sign-in retires the previous code.
        [, $first] = $on($mfa, fn() => $login($head)); $firstCode = $lastCode();
        [, $second] = $on($mfa, fn() => $login($head)); $secondCode = $lastCode();
        [$http] = $on($mfa, fn() => $verify($first['challenge_id'], $firstCode));
        check($http === 401, 'requesting a new code invalidates the earlier one');
        [$http, $ok] = $on($mfa, fn() => $verify($second['challenge_id'], $secondCode));
        check($http === 200 && isset($ok['token']), 'the newest code works');

        // Expiry.
        [, $body] = $on($mfa, fn() => $login($head)); $expiring = $body['challenge_id']; $expiringCode = $lastCode();
        $pdo->prepare('UPDATE login_challenges SET expires_at = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE id = ?')->execute([$expiring]);
        [$http] = $on($mfa, fn() => $verify($expiring, $expiringCode));
        check($http === 401, 'an expired code is refused');

        // Deactivated between password and code.
        $gone = $fixture('admin', 'mfa-gone@synthetic.test');
        [, $body] = $on($mfa, fn() => $login($gone)); $goneCode = $lastCode();
        $pdo->prepare('UPDATE users SET is_active = 0 WHERE username = ?')->execute([$gone]);
        [$http] = $on($mfa, fn() => $verify($body['challenge_id'], $goneCode));
        check($http === 403, 'an account deactivated after the password step cannot finish signing in');

        // Fail closed without an email address.
        $noMail = $fixture('admin', null);
        $before = $logged();
        [$http, $body] = $on($mfa, fn() => $login($noMail));
        check($http === 403 && !isset($body['token']) && $logged() === $before,
            'a required-role account with no email address cannot sign in and nothing is sent');

        // Fail closed when the mail cannot be delivered.
        $rejected = $fixture('admin', 'reject-mfa@synthetic.test');
        [$http, $body] = $on($mfa, fn() => $login($rejected));
        check($http === 503 && !isset($body['token']) && !isset($body['challenge_id']),
            'when the code cannot be emailed the sign-in fails with no token');
        $open = (int)$pdo->query("SELECT COUNT(*) FROM login_challenges c JOIN users u ON u.id = c.user_id WHERE u.username = " . $pdo->quote($rejected) . " AND c.used_at IS NULL")->fetchColumn();
        check($open === 0, 'an undeliverable code is retired rather than left usable');

        // The code itself is never stored or returned in clear.
        $stored = (string)$pdo->query('SELECT GROUP_CONCAT(code_hash) FROM login_challenges')->fetchColumn();
        check($stored !== '' && !preg_match('/(?<!\d)\d{6}(?!\d)/', $stored), 'codes are stored only as hashes');
    } finally {
        $clearLimits();
        foreach ($servers as $proc) { if (is_resource($proc)) { proc_terminate($proc); proc_close($proc); } }
    }
}
