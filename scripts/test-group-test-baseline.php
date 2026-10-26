<?php
declare(strict_types=1);
// Pure synthetic generation/import-validation checks. No database connection, fixture import or source configuration.
require_once __DIR__ . '/import-group-test-baseline.php';
$checks = 0;
$check = static function (bool $passed, string $message) use (&$checks): void {
    if (!$passed) throw new RuntimeException($message);
    $checks++; echo 'PASS ' . $message . PHP_EOL;
};
$refuses = static function (callable $action) use ($check): void {
    try { $action(); } catch (RuntimeException $error) { $check(true, 'unsafe or incomplete starter refused'); return; }
    $check(false, 'unsafe starter was accepted');
};
$schemas = [];
foreach (GROUP_TEST_TABLES as $table) $schemas[$table] = 'CREATE TABLE `' . $table . '` (' . "\n  `id` int NOT NULL\n) ENGINE=InnoDB AUTO_INCREMENT=900 DEFAULT CHARSET=utf8mb4";
$quote = static fn(string $value): string => "'" . strtr($value, ["\\" => "\\\\", "\0" => '\\0', "\n" => '\\n', "\r" => '\\r', "'" => "\\'", '"' => '\\"', "\x1a" => '\\Z']) . "'";
$rows = ['offices' => [['id' => '7', 'name' => 'Synthetic Office', 'code' => 'SYN']],
    'users' => [['id' => '11', 'username' => "Synthetic O'Brien \\ ñ\n; DROP TABLE users;\0", 'password_hash' => 'synthetic-hash-only',
        'avatar_path' => 'private-avatar-must-not-copy', 'role' => 'admin', 'office_id' => '7', 'is_active' => '1',
        'must_change_password' => '1', 'temp_password_expires_at' => '2030-01-01 00:00:00']],
    'processing_thresholds' => [['id' => '5', 'office_id' => '7', 'max_hours' => '48']],
    'documents' => [['id' => 'DO-NOT-COPY-OLD-FOLDER']], 'auth_tokens' => [['token_hash' => 'DO-NOT-COPY-SESSION']],
    'signup_requests' => [['username' => 'DO-NOT-COPY-OLD-SIGNUP']], 'folder_checklists' => [['name' => 'DO-NOT-COPY-CHECKLIST']]];
$plan = group_test_plan($schemas, $rows, $quote);
$package = group_test_package($plan); $sql = $package['starter.sql'];
$check($plan['tables']['users'] === 1 && $plan['tables']['offices'] === 1 && $plan['tables']['processing_thresholds'] === 1, 'account and required configuration rows retained');
foreach (array_diff(GROUP_TEST_TABLES, GROUP_TEST_COPY) as $table) $check($plan['tables'][$table] === 0, $table . ' starts empty');
foreach (['DO-NOT-COPY-', 'private-avatar-must-not-copy'] as $needle) $check(!str_contains($sql, $needle), 'old activity, sessions, signup, checklists and avatar paths excluded');
$check(str_contains($sql, 'synthetic-hash-only') && str_contains($sql, '`must_change_password`') && str_contains($sql, '2030-01-01'), 'credentials and account flags preserved without setting a new password');
$check(str_contains($sql, "O\\'Brien \\\\ ñ\\n; DROP TABLE users;\\0"), 'quotes, Unicode, backslashes, line breaks, statement-looking text and NUL remain quoted data');
$check(!str_contains($sql, 'AUTO_INCREMENT=900') && !str_contains($sql, 'IF NOT EXISTS'), 'new baseline does not inherit old counters or silently merge schema');
$check(!preg_match('/^(USE |CREATE DATABASE|DROP |DELETE |TRUNCATE )/m', $sql), 'SQL contains no database switch, database creation or destructive command');
$without = $schemas; unset($without['users']); $refuses(static fn() => group_test_plan($without, $rows, $quote));
$refuses(static fn() => group_test_plan($schemas + ['unknown_private_table' => 'CREATE TABLE `unknown_private_table` (id int)'], $rows, $quote));
$cross = $schemas; $cross['users'] .= ' REFERENCES `source_database`.`offices` (`id`)'; $refuses(static fn() => group_test_plan($cross, $rows, $quote));
$legacy = group_test_plan($schemas + ['qr_tokens' => 'CREATE TABLE `qr_tokens` (id int) ENGINE=InnoDB'], $rows + ['qr_tokens' => [['token' => 'DO-NOT-COPY-LEGACY-QR']]], $quote);
$check($legacy['tables']['qr_tokens'] === 0 && !str_contains(group_test_package($legacy)['starter.sql'], 'DO-NOT-COPY'), 'optional legacy QR table contains schema only');
$root = sys_get_temp_dir() . '/smartflow-group-test-synthetic-' . bin2hex(random_bytes(8));
mkdir($root, 0700);
try {
    $save = static function (array $contents) use ($root): void { foreach ($contents as $name => $body) file_put_contents($root . '/' . $name, $body); };
    $save($package);
    $read = group_test_read_starter($root);
    $check($read === $plan, 'valid generated SQL and integrity manifest accepted with exact statement bytes and row counts');
    file_put_contents($root . '/starter.sql', $sql . "DROP TABLE users;\n");
    $refuses(static fn() => group_test_read_starter($root));
    $save($package);
    $manifest = json_decode($package['manifest.json'], true, 512, JSON_THROW_ON_ERROR);
    $manifest['tables']['auth_tokens'] = 1;
    file_put_contents($root . '/manifest.json', json_encode($manifest));
    $refuses(static fn() => group_test_read_starter($root));
    $save($package);
    $manifest = json_decode($package['manifest.json'], true, 512, JSON_THROW_ON_ERROR);
    $manifest['statement_bytes'][2]--;
    file_put_contents($root . '/manifest.json', json_encode($manifest));
    $refuses(static fn() => group_test_read_starter($root));
    $env = $root . '/synthetic.env';
    file_put_contents($env, "DB_HOST=localhost\nDB_NAME=smartflow\nDB_USER=synthetic_user\nDB_PASS=synthetic-only\n");
    $refuses(static fn() => group_test_import($env, $root));
    $check(group_test_settings($env)['DB_NAME'] === 'smartflow', 'explicit environment parsed without loading API configuration');
    file_put_contents($env, "DB_HOST=localhost;dbname=other\nDB_NAME=test\nDB_USER=synthetic\n");
    $refuses(static fn() => group_test_settings($env));
} finally {
    foreach (['starter.sql', 'manifest.json', 'synthetic.env'] as $file) if (is_file($root . '/' . $file)) unlink($root . '/' . $file);
    rmdir($root);
}
echo $checks . " synthetic starter checks passed. No database was connected.\n";
