<?php
declare(strict_types=1);
// One Accounting admin also uses office-head reads; physical custody remains staff-only.
// The shared fixture copies PHP source without private files and owns/removes its random test database.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if ((getenv('TEST_DB_HOST') ?: '') !== '127.0.0.1') throw new RuntimeException('Explicitly set TEST_DB_HOST=127.0.0.1 for this isolated test.');
require __DIR__ . '/stabilization-test-helper.php';
date_default_timezone_set('Asia/Manila');
$f = new SmartflowStabilizationFixture();
try {
    $db = $f->db;
    $f->user(801, 'accounting_admin', 4, 'admin');
    $f->user(802, 'accounting_staff', 4);
    $f->user(803, 'engineering_staff', 1);
    $f->startServers();
    $admin = $f->login('accounting_admin');
    $staff = $f->login('accounting_staff');
    $f->check((int)$db->query("SELECT COUNT(*) FROM users WHERE role='admin'")->fetchColumn() === 1
        && (int)$db->query("SELECT COUNT(*) FROM users WHERE role='head'")->fetchColumn() === 0,
        'one Accounting admin supplies the head reads without a separate head or second administrator');

    $ids = ['in' => 'DOC-1900-000001', 'out' => 'DOC-1900-000002', 'incoming' => 'DOC-1900-000003', 'unrelated' => 'DOC-1900-000004'];
    $folder = $db->prepare('INSERT INTO documents(id,title,type,origin_office_id,created_by) VALUES(?,?,?,?,?)');
    $move = $db->prepare('INSERT INTO movements(document_id,office_id,status,user_id,scanned_at,destination_office_id) VALUES(?,?,?,?,?,?)');
    // Current-month anchors keep the analytics cohort stable even at a month boundary.
    $receipt = date('Y-m-01') . ' 00:00:00'; $sent = date('Y-m-01') . ' 00:00:01';
    foreach (['in' => 4, 'out' => 4, 'incoming' => 1, 'unrelated' => 1] as $kind => $office) {
        $actor = $office === 4 ? 802 : 803;
        $folder->execute([$ids[$kind], 'Synthetic Accounting workspace ' . $kind, 'Others: Accounting workspace', $office, $actor]);
        $move->execute([$ids[$kind], $office, 'IN', $actor, $receipt, null]);
        if (in_array($kind, ['out', 'incoming'], true)) $move->execute([$ids[$kind], $office, 'OUT', $actor, $sent, $office === 4 ? 1 : 4]);
    }
    $custody = static function () use ($db): string {
        // QR issuance/audit metadata may change during lookup; custody, filing and correction evidence must not.
        return hash('sha256', serialize([
            $db->query('SELECT id,title,type,origin_office_id,created_by,date_registered,filed_at,filed_by FROM documents ORDER BY id')->fetchAll(),
            $db->query('SELECT * FROM movements ORDER BY id')->fetchAll(),
            $db->query('SELECT * FROM movement_destination_corrections ORDER BY id')->fetchAll(),
        ]));
    };
    // Prepare the correction table through a normal authenticated read before taking the custody baseline.
    [$status, $page] = $f->call('office-documents.php?scope=office&limit=25&tray=in_office', $admin);
    $f->check($status === 200 && $page['office_id'] === 4 && $page['scope'] === 'office' && $page['read_only'] === true
        && array_column($page['documents'], 'id') === [$ids['in']], 'Accounting admin own-office list is scoped and read-only');
    $before = $custody();

    [$status, $dashboard] = $f->call('head-dashboard.php?office_id=4', $admin);
    $queueIds = array_column($dashboard['queue'] ?? [], 'document_id'); sort($queueIds);
    $expectedQueue = [$ids['in'], $ids['out']]; sort($expectedQueue);
    $f->check($status === 200 && $dashboard['office_id'] === 4 && $queueIds === $expectedQueue,
        'Accounting admin reads the existing Accounting head dashboard contract');
    [$status, $analytics] = $f->call('head-analytics.php?office_id=4&month=' . date('Y-m'), $admin);
    $f->check($status === 200 && $analytics['office_id'] === 4 && $analytics['month'] === date('Y-m') && $analytics['stats']['processed'] === 2,
        'Accounting admin analytics counts Accounting visits rather than the municipal cohort');
    $f->check($f->call('head-dashboard.php', $admin)[0] === 400 && $f->call('head-analytics.php', $admin)[0] === 400,
        'head reads require an explicit office instead of silently defaulting to municipal scope');

    [$status, $incoming] = $f->call('office-documents.php?scope=office&limit=25&tray=incoming', $admin);
    $f->check($status === 200 && $incoming['read_only'] === true && array_column($incoming['documents'], 'id') === [$ids['incoming']],
        'Accounting own-office incoming includes a folder sent from Engineering');
    [$status, $outgoing] = $f->call('office-documents.php?scope=office&limit=25&tray=forwarded', $admin);
    $f->check($status === 200 && array_column($outgoing['documents'], 'id') === [$ids['out']], 'Accounting own-office outgoing excludes another office outbound folder');
    $f->check($f->call('office-documents.php?scope=office&id=' . $ids['unrelated'], $admin)[0] === 404,
        'an unrelated Engineering folder is absent from the Accounting office tray');
    [$status, $municipal] = $f->call('office-documents.php?scope=municipal&limit=25&tray=in_office', $admin);
    $f->check($status === 200 && $municipal['scope'] === 'municipal' && $municipal['read_only'] === true
        && in_array($ids['unrelated'], array_column($municipal['documents'], 'id'), true), 'municipal oversight remains separately available to the same administrator');

    $details = [];
    foreach (['in', 'out', 'incoming'] as $kind) {
        [$status, $detail] = $f->call('office-documents.php?scope=office&id=' . $ids[$kind], $admin);
        $details[$kind] = $detail['document'] ?? [];
        $f->check($status === 200 && $detail['read_only'] === true && $details[$kind]['can_file'] === false
            && $details[$kind]['can_correct_destination'] === false, $kind . ' folder detail exposes no admin filing or correction action');
    }
    [$status, $lookup] = $f->call('documents-show.php?id=' . $ids['in'], $admin);
    $f->check($status === 200 && $lookup['document']['can_file'] === false && $lookup['document']['can_correct_destination'] === false,
        'manual folder lookup remains available without physical action authority');
    [$status, $issued] = $f->call('qr-token-issue.php?id=' . $ids['in'], $admin);
    $f->check($status === 200 && $issued['document_id'] === $ids['in'] && is_string($issued['qr_payload']), 'Accounting admin can obtain the existing folder QR for lookup');
    [$status, $verified] = $f->call('qr-verify.php', $admin, ['qr' => $issued['qr_payload']]);
    $f->check($status === 200 && $verified['document_id'] === $ids['in'], 'Accounting admin QR verification finds the exact folder');
    $f->check($custody() === $before, 'dashboard, analytics, tray details and QR lookup leave custody and filing evidence unchanged');

    $f->check($f->call('documents-create.php', $admin, ['title' => 'Denied admin registration', 'type' => 'Others: Test', 'origin_office_id' => 4])[0] === 403,
        'combined Accounting workspace does not permit administrator registration');
    foreach (['IN' => 'incoming', 'OUT' => 'in'] as $action => $kind) {
        [$status, $denied] = $f->call('movements-create.php', $admin, ['document_id' => $ids[$kind], 'office_id' => 4,
            'status' => $action, 'destination_office_id' => 1, 'expected_movement_id' => $details[$kind]['last_movement_id'],
            'movement_source' => 'system', 'receipt_confirmed' => true]);
        $f->check($status === 403 && $denied['scan_error'] === 'role_forbidden', 'Accounting administrator ' . $action . ' stays forbidden by the API');
    }
    $f->check($f->call('documents-file.php', $admin, ['document_id' => $ids['in'], 'expected_movement_id' => $details['in']['last_movement_id']])[0] === 403,
        'Accounting administrator filing stays forbidden by the API');
    $f->check($custody() === $before, 'denied administrator physical actions create no folder, movement, correction or filing');
    [$status, $staffDetail] = $f->call('office-documents.php?id=' . $ids['in'], $staff);
    $f->check($status === 200 && $staffDetail['read_only'] === false && $staffDetail['document']['can_file'] === true,
        'Accounting staff retains the physical folder action capability');
    [$status, $created] = $f->call('documents-create.php', $staff, ['title' => 'Synthetic staff registration control', 'type' => 'Others: Staff control',
        'origin_office_id' => 4, 'operation_id' => bin2hex(random_bytes(16))]);
    $f->check($status === 201 && $created['document']['initial_in_recorded'] === true, 'Accounting staff registration still records initial receipt');
    $f->check((int)$db->query("SELECT COUNT(*) FROM users WHERE role='admin'")->fetchColumn() === 1
        && (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn() === 3, 'combined office reads require no new account or role');
    $f->assertCopies();
} finally { $f->close(); }
echo $f->checks . " Accounting head/admin API checks passed; fixture database and copied files removed.\n";
