<?php
declare(strict_types=1);
// Imports only our integrity-checked starter into an explicitly named, already-created EMPTY test DB.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/export-group-test-baseline.php';

function group_test_read_starter(string $directory): array
{
    $manifest = json_decode((string)file_get_contents($directory . '/manifest.json'), true, 512, JSON_THROW_ON_ERROR);
    $sql = file_get_contents($directory . '/starter.sql');
    if (!is_string($sql) || ($manifest['format'] ?? '') !== 'smartflow-group-test-v1'
        || !hash_equals($manifest['sql_sha256'] ?? '', hash('sha256', $sql))
        || !is_int($manifest['header_bytes'] ?? null) || $manifest['header_bytes'] < 1
        || !is_array($manifest['statement_bytes'] ?? null) || !is_array($manifest['tables'] ?? null)) {
        throw new RuntimeException('Invalid starter or integrity manifest.');
    }
    $tables = array_keys($manifest['tables']);
    if (array_diff(GROUP_TEST_TABLES, $tables) || array_diff($tables, [...GROUP_TEST_TABLES, 'qr_tokens'])) throw new RuntimeException('Unexpected starter table list.');
    foreach ($manifest['tables'] as $table => $count) {
        if (!is_int($count) || $count < 0 || (!in_array($table, GROUP_TEST_COPY, true) && $count !== 0)) throw new RuntimeException('Unexpected starter data.');
    }
    $offset = $manifest['header_bytes']; $statements = []; $created = []; $inserted = array_fill_keys($tables, 0);
    foreach ($manifest['statement_bytes'] as $index => $length) {
        if (!is_int($length) || $length < 3) throw new RuntimeException('Invalid statement length.');
        $chunk = substr($sql, $offset, $length); $offset += $length;
        if (strlen($chunk) !== $length || !str_ends_with($chunk, ";\n")) throw new RuntimeException('Truncated starter.');
        $statement = substr($chunk, 0, -2);
        if ($index < 2) {
            if ($statement !== ["SET NAMES utf8mb4", "SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'"][$index]) throw new RuntimeException('Unexpected starter settings.');
        } elseif (preg_match('/^CREATE TABLE `([A-Za-z0-9_]+)` \(/', $statement, $match)) {
            if (!in_array($match[1], $tables, true) || isset($created[$match[1]]) || array_sum($inserted) > 0
                || preg_match('/REFERENCES\s+`[^`]+`\s*\./i', $statement) || str_contains($statement, '/*!')) throw new RuntimeException('Unexpected starter schema.');
            $created[$match[1]] = true;
        } elseif (preg_match('/^INSERT INTO `(offices|users|processing_thresholds)` \(/', $statement, $match)) {
            if (count($created) !== count($tables)) throw new RuntimeException('Starter inserts precede schema.');
            $inserted[$match[1]]++;
        } else throw new RuntimeException('Unexpected starter statement.');
        $statements[] = $statement;
    }
    if ($offset !== strlen($sql) || count($created) !== count($tables) || $inserted !== $manifest['tables']) throw new RuntimeException('Incomplete starter.');
    return ['statements' => $statements, 'tables' => $manifest['tables']];
}

function group_test_import(string $envPath, string $directory): void
{
    $settings = group_test_settings($envPath);
    if (!preg_match('/^smartflow_group_test_[A-Za-z0-9_]{1,40}$/D', $settings['DB_NAME'])) throw new RuntimeException('Target must have a dedicated smartflow_group_test_ name.');
    $plan = group_test_read_starter($directory);
    $db = group_test_connect($settings);
    foreach (['TABLES' => 'TABLE_SCHEMA', 'ROUTINES' => 'ROUTINE_SCHEMA', 'EVENTS' => 'EVENT_SCHEMA', 'TRIGGERS' => 'TRIGGER_SCHEMA'] as $catalog => $column) {
        if ((int)$db->query("SELECT COUNT(*) FROM information_schema.$catalog WHERE $column = DATABASE()")->fetchColumn() !== 0) {
            throw new RuntimeException('Target is not empty. Nothing was imported.');
        }
    }
    // CREATE TABLE has no IF NOT EXISTS: even a concurrent creation refuses rather than merging into it.
    foreach ($plan['statements'] as $index => $statement) {
        if ($index === 2 + count($plan['tables'])) $db->beginTransaction();
        $db->exec($statement);
    }
    if ($db->inTransaction()) $db->commit();
    foreach ($plan['tables'] as $table => $expected) {
        if ((int)$db->query('SELECT COUNT(*) FROM ' . group_test_identifier($table))->fetchColumn() !== $expected) throw new RuntimeException('Imported count did not match.');
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    $options = getopt('', ['target-env:', 'starter:']);
    if (count($options) !== 2 || !isset($options['target-env'], $options['starter'])) {
        fwrite(STDERR, "Usage: php scripts/import-group-test-baseline.php --target-env=LOCAL_TEST_ENV --starter=PRIVATE_BASELINE_DIRECTORY\n"); exit(1);
    }
    try {
        group_test_import($options['target-env'], $options['starter']);
        echo "Private test starter imported and table counts verified. Sign in afresh with the existing accounts.\n";
    } catch (Throwable $error) {
        // DDL is not transactional. A failed new-target import may leave partial tables, but never alters the source.
        fwrite(STDERR, "Import refused or failed. Use an already-created EMPTY smartflow_group_test_<name> database. A failed import may leave partial test tables; do not retry over them. No source database was changed.\n"); exit(1);
    }
}
