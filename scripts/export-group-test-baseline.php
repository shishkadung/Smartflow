<?php
declare(strict_types=1);
// Private account/configuration starter. Never loads API config/bootstrap or writes to the source DB.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

const GROUP_TEST_TABLES = ['offices', 'users', 'processing_thresholds', 'documents', 'movements',
    'movement_destination_corrections', 'document_requests', 'folder_checklists', 'movement_requests',
    'creation_requests', 'signup_requests', 'auth_tokens', 'password_resets', 'audit_logs'];
const GROUP_TEST_COPY = ['offices', 'users', 'processing_thresholds'];

function group_test_settings(string $path): array
{
    if (!is_file($path) || !is_readable($path)) throw new RuntimeException('The explicit environment file is not readable.');
    $settings = [];
    foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        if (str_starts_with(trim($line), '#') || !str_contains($line, '=')) continue;
        [$key, $value] = explode('=', $line, 2);
        $settings[trim($key)] = trim($value); // Matches the API file parser; no expansion or process fallback.
    }
    foreach (['DB_HOST', 'DB_NAME', 'DB_USER'] as $key) {
        if (empty($settings[$key])) throw new RuntimeException('The environment must explicitly set DB_HOST, DB_NAME and DB_USER.');
    }
    if (!preg_match('/^[A-Za-z0-9_.:-]+$/D', $settings['DB_HOST']) || !preg_match('/^[A-Za-z0-9_]+$/D', $settings['DB_NAME'])) {
        throw new RuntimeException('Unsupported database host or name.');
    }
    return $settings;
}

function group_test_connect(array $settings): PDO
{
    return new PDO('mysql:host=' . $settings['DB_HOST'] . ';dbname=' . $settings['DB_NAME'] . ';charset=utf8mb4',
        $settings['DB_USER'], $settings['DB_PASS'] ?? '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_STRINGIFY_FETCHES => true,
            PDO::ATTR_EMULATE_PREPARES => false, PDO::MYSQL_ATTR_MULTI_STATEMENTS => false]);
}

function group_test_identifier(string $name): string
{
    if (!preg_match('/^[A-Za-z0-9_]+$/D', $name)) throw new RuntimeException('Unsupported schema identifier.');
    return '`' . $name . '`';
}

function group_test_plan(array $schemas, array $rows, callable $quote): array
{
    $names = array_keys($schemas);
    if (array_diff(GROUP_TEST_TABLES, $names) || array_diff($names, [...GROUP_TEST_TABLES, 'qr_tokens'])) {
        throw new RuntimeException('Unexpected or missing tables; no starter was exported.');
    }
    $statements = ["SET NAMES utf8mb4", "SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'"];
    $counts = [];
    foreach ([...GROUP_TEST_TABLES, 'qr_tokens'] as $table) {
        if (!isset($schemas[$table])) continue;
        $schema = trim($schemas[$table]);
        if (!str_starts_with($schema, 'CREATE TABLE ' . group_test_identifier($table) . ' (') || str_contains($schema, '/*!')) {
            throw new RuntimeException('Unsupported table definition.');
        }
        // Cross-database foreign keys must never reach the source from a test copy.
        if (preg_match('/REFERENCES\s+`[^`]+`\s*\./i', $schema)) throw new RuntimeException('Cross-database references are not allowed.');
        $statements[] = preg_replace('/ AUTO_INCREMENT=\d+\b/', '', $schema);
        $counts[$table] = 0;
    }
    foreach (GROUP_TEST_COPY as $table) {
        foreach ($rows[$table] ?? [] as $row) {
            if ($table === 'users' && array_key_exists('avatar_path', $row)) $row['avatar_path'] = null;
            $columns = implode(', ', array_map('group_test_identifier', array_keys($row)));
            $values = array_map(static fn($value) => $value === null ? 'NULL' : $quote((string)$value), array_values($row));
            if (in_array(false, $values, true)) throw new RuntimeException('Could not safely quote a starter value.');
            $statements[] = 'INSERT INTO ' . group_test_identifier($table) . ' (' . $columns . ') VALUES (' . implode(', ', $values) . ')';
            $counts[$table]++;
        }
    }
    return ['statements' => $statements, 'tables' => $counts];
}

function group_test_private_directory(string $directory): void
{
    if (!mkdir($directory, 0700, true)) throw new RuntimeException('Could not create private starter directory.');
    if (PHP_OS_FAMILY !== 'Windows') {
        if (!chmod($directory, 0700)) throw new RuntimeException('Could not protect private starter directory.');
        return;
    }
    $run = static function (array $command): string {
        $process = proc_open($command, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        if (!is_resource($process)) throw new RuntimeException('Could not protect private starter directory.');
        fclose($pipes[0]); $output = stream_get_contents($pipes[1]); fclose($pipes[1]);
        stream_get_contents($pipes[2]); fclose($pipes[2]);
        if (proc_close($process) !== 0) throw new RuntimeException('Could not protect private starter directory.');
        return $output;
    };
    $identity = $run(['whoami.exe', '/user', '/fo', 'csv', '/nh']);
    if (!preg_match('/S-1-[0-9-]+/', $identity, $matches)) throw new RuntimeException('Could not resolve private file owner.');
    $run(['icacls.exe', $directory, '/inheritance:r', '/grant:r', '*' . $matches[0] . ':(OI)(CI)F', '*S-1-5-18:(OI)(CI)F']);
}

function group_test_package(array $plan): array
{
    $header = "-- SMARTFLOW PRIVATE GROUP TEST STARTER v1\n-- Contains account identities and password hashes. Share privately with your five testers only.\n-- Import only with scripts/import-group-test-baseline.php into a NEW EMPTY local database.\n-- No live records, sessions, signup history, photos, QR key or email-service credentials are included.\n";
    $sql = $header; $lengths = [];
    foreach ($plan['statements'] as $statement) {
        $chunk = $statement . ";\n"; $lengths[] = strlen($chunk); $sql .= $chunk;
    }
    $manifest = ['format' => 'smartflow-group-test-v1', 'created_at_utc' => gmdate('c'), 'header_bytes' => strlen($header),
        'statement_bytes' => $lengths, 'sql_sha256' => hash('sha256', $sql), 'tables' => $plan['tables'],
        'notes' => 'Only users/offices/processing_thresholds copied. User avatar_path cleared in copy. No source DB changes.'];
    return ['starter.sql' => $sql, 'manifest.json' => json_encode($manifest, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)];
}

function group_test_export(string $envPath): string
{
    $settings = group_test_settings($envPath);
    $db = group_test_connect($settings);
    // A fixed session SQL mode makes PDO quoting and later import agree, including backslashes/NUL/newlines.
    $db->exec("SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'");
    $db->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    $db->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    try {
        $objects = $db->query('SELECT TABLE_NAME, TABLE_TYPE, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()')->fetchAll();
        $schemas = []; $rows = [];
        foreach ($objects as $object) {
            $table = $object['TABLE_NAME'];
            if ($object['TABLE_TYPE'] !== 'BASE TABLE' || $object['ENGINE'] !== 'InnoDB'
                || !in_array($table, [...GROUP_TEST_TABLES, 'qr_tokens'], true)) {
                throw new RuntimeException('Unexpected table, view or nontransactional engine; no starter was exported.');
            }
            // Hold metadata locks until the snapshot ends; later DDL cannot change an already reviewed table.
            $db->query('SELECT COUNT(*) FROM ' . group_test_identifier($table))->fetchColumn();
            $schemas[$table] = $db->query('SHOW CREATE TABLE ' . group_test_identifier($table))->fetch(PDO::FETCH_NUM)[1];
        }
        foreach (['TRIGGERS' => 'TRIGGER_SCHEMA', 'ROUTINES' => 'ROUTINE_SCHEMA', 'EVENTS' => 'EVENT_SCHEMA'] as $catalog => $column) {
            if ((int)$db->query("SELECT COUNT(*) FROM information_schema.$catalog WHERE $column = DATABASE()")->fetchColumn() !== 0) {
                throw new RuntimeException('Stored routines, triggers or events require separate review; no starter was exported.');
            }
        }
        foreach (GROUP_TEST_COPY as $table) {
            $rows[$table] = $db->query('SELECT * FROM ' . group_test_identifier($table) . ' ORDER BY id')->fetchAll();
        }
        $plan = group_test_plan($schemas, $rows, static fn(string $value) => $db->quote($value));
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
    $directory = dirname(__DIR__) . '/backups/group-testing/baseline-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(4));
    group_test_private_directory($directory);
    if (file_put_contents($directory . '/.htaccess', "Require all denied\n", LOCK_EX) === false) throw new RuntimeException('Could not block web access to private starter.');
    foreach (group_test_package($plan) as $file => $body) {
        if (file_put_contents($directory . '/' . $file, $body, LOCK_EX) !== strlen($body)) throw new RuntimeException('Could not save private starter.');
        if (PHP_OS_FAMILY !== 'Windows') chmod($directory . '/' . $file, 0600);
    }
    return $directory;
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    if (count($argv) !== 2 || !str_starts_with($argv[1], '--source-env=')) {
        fwrite(STDERR, "Usage: php scripts/export-group-test-baseline.php --source-env=ABSOLUTE_PATH_TO_ENV\n"); exit(1);
    }
    try {
        $directory = group_test_export(substr($argv[1], strlen('--source-env=')));
        echo 'Private starter created: backups/group-testing/' . basename($directory) . PHP_EOL;
        echo 'Source database unchanged. Keep starter.sql and manifest.json together; neither belongs in Git.' . PHP_EOL;
    } catch (Throwable $error) {
        // PDO/filesystem errors can carry data, SQL and credentials. Never print their contents.
        fwrite(STDERR, "Export refused or failed. No source changes were made. Check the explicit environment, schema and private output permissions.\n"); exit(1);
    }
}
