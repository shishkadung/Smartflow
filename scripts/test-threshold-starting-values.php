<?php
declare(strict_types=1);
// Revision 2.0, step S4. The 48 / 72 / 48 / 24 hour alert limits are SmartFlow's own starting values: they are stored once,
// the municipal administrator changes them office by office and document type by document type, a later request never
// resets an edited value, and no source calls them an ARTA or other legal deadline.
// Runs only in the generated disposable database (see stabilization-test-helper.php); it never selects the operational one.
require __DIR__ . '/stabilization-test-helper.php';
$f = new SmartflowStabilizationFixture();
$db = $f->db;
$folders = 0;

/** Adds a folder whose latest recorded movement happened $hoursAgo hours ago at $office; returns its tracking ID. */
$addFolder = function (string $type, int $office, string $status, int $hoursAgo) use ($db, &$folders): string {
    $id = sprintf('DOC-1960-%06d', ++$folders);
    $db->prepare('INSERT INTO documents(id,title,type,origin_office_id,created_by) VALUES(?,?,?,?,?)')
        ->execute([$id, "Synthetic limit check $folders", $type, $office, 801]);
    $db->prepare('INSERT INTO movements(document_id,office_id,status,user_id,scanned_at) VALUES(?,?,?,?,DATE_SUB(NOW(),INTERVAL ' . (int)$hoursAgo . ' HOUR))')
        ->execute([$id, $office, $status, 801]);
    return $id;
};
$sorted = function (array $rules): array {
    ksort($rules);
    foreach ($rules as &$types) {
        ksort($types);
    }
    unset($types);
    return $rules;
};
/** @return array<string, array<string, array{0:int,1:int}>> office code => document type => [processing hours, receipt hours] */
$rulesOf = function (array $offices) use ($sorted): array {
    $rules = [];
    foreach ($offices as $office) {
        foreach ($office['thresholds'] as $t) {
            $rules[$office['office_code']][$t['document_type']] = [$t['max_hours'], $t['out_unconfirmed_hours']];
        }
    }
    return $sorted($rules);
};
$starting = $sorted([
    'ENG' => ['Disbursement Voucher' => [48, 24]],
    'BUD' => ['Approved Budget' => [72, 24]],
    'ACC' => ['Disbursement Voucher' => [48, 24], 'Approved Budget' => [72, 24], 'Collection Receipt' => [48, 24]],
    'TRE' => ['Disbursement Voucher' => [48, 24], 'Collection Receipt' => [48, 24]],
    'MAY' => ['Disbursement Voucher' => [48, 24]],
]);

try {
    $hits = [];
    $scanned = glob(__DIR__ . '/../backend/backend/api/*.php');
    foreach ($scanned as $file) {
        if (preg_match('/\bARTA\b|Anti-Red Tape|Citizen.?s Charter/i', (string)file_get_contents($file))) {
            $hits[] = basename($file);
        }
    }
    $names = array_map('basename', $scanned);
    $f->check(in_array('thresholds-helper.php', $names, true) && in_array('admin-thresholds-update.php', $names, true) && in_array('admin-offices.php', $names, true) && $hits === [],
        'no API source, including the three limit endpoints, calls an alert limit an ARTA or Citizen Charter time' . ($hits ? ': ' . implode(', ', $hits) : ''));

    $f->user(801, 'limit_staff', 4); $f->user(802, 'limit_head', 4, 'head'); $f->user(803, 'limit_admin', 4, 'admin');
    $f->startServers();
    $staff = $f->login('limit_staff'); $head = $f->login('limit_head'); $admin = $f->login('limit_admin');
    $readRules = function () use ($f, $admin, $rulesOf): array {
        [$status, $body] = $f->call('admin-offices.php', $admin);
        if ($status !== 200) throw new RuntimeException("admin-offices.php returned $status");
        return $rulesOf($body['offices']);
    };
    $alertsAt = function (int $office) use ($f, $admin): array {
        [$status, $body] = $f->call("alerts-list.php?office_id=$office", $admin);
        if ($status !== 200) throw new RuntimeException("alerts-list.php returned $status");
        $byFolder = [];
        foreach ($body['alerts'] as $alert) $byFolder[$alert['document_id']] = $alert;
        return $byFolder;
    };
    $save = fn(int $office, string $type, int $processing, int $receipt, string $token): int => $f->call('admin-thresholds-update.php', $token,
        ['office_id' => $office, 'document_type' => $type, 'max_hours' => $processing, 'out_unconfirmed_hours' => $receipt])[0];

    // 1. The starting values: what a new installation holds before anyone edits it.
    [$status, $body] = $f->call('admin-offices.php', $admin);
    $actual = $rulesOf($body['offices'] ?? []);
    $hr = array_values(array_filter($body['offices'] ?? [], fn(array $office): bool => $office['office_code'] === 'HR'));
    $f->check($status === 200 && $actual === $starting && count($hr) === 1 && $hr[0]['thresholds'] === [],
        'every office starts with its seeded limits (48 hours for a Disbursement Voucher and a Collection Receipt, 72 for an Approved Budget, 24 to record receipt, none seeded for HR)'
        . ($actual === $starting ? '' : ' ' . json_encode($actual)));

    // 2. Only the municipal administrator can read or change them. Decided 18 November 2026: office heads and staff do not edit limits.
    $f->check($f->call('admin-offices.php', $head)[0] === 403, 'an office head cannot open the municipal limits list');
    $f->check($save(4, 'Disbursement Voucher', 36, 12, $staff) === 403 && $save(4, 'Disbursement Voucher', 36, 12, $head) === 403,
        'office staff and office heads cannot change the limits');
    $f->check($readRules() === $starting, 'refused changes left every starting limit as it was');

    // 3. The starting values are what actually raises alerts (folders just inside and just past each limit).
    $engWithin = $addFolder('Disbursement Voucher', 1, 'IN', 46);
    $engNear = $addFolder('Disbursement Voucher', 1, 'IN', 40);
    $engPast = $addFolder('Disbursement Voucher', 1, 'IN', 50);
    $engSentOk = $addFolder('Disbursement Voucher', 1, 'OUT', 22);
    $engSentLate = $addFolder('Disbursement Voucher', 1, 'OUT', 26);
    $budWithin = $addFolder('Approved Budget', 3, 'IN', 70);
    $budPast = $addFolder('Approved Budget', 3, 'IN', 74);
    $treWithin = $addFolder('Collection Receipt', 5, 'IN', 46);
    $trePast = $addFolder('Collection Receipt', 5, 'IN', 50);
    $hrWithin = $addFolder('Disbursement Voucher', 2, 'IN', 46);
    $hrPast = $addFolder('Disbursement Voucher', 2, 'IN', 50);
    $accNear = $addFolder('Disbursement Voucher', 4, 'IN', 40);
    $accSent = $addFolder('Disbursement Voucher', 4, 'OUT', 15);
    $flagged = fn(array $alerts, string $id, string $kind, int $limit): bool => ($alerts[$id]['kind'] ?? '') === $kind && ($alerts[$id]['max_hours'] ?? -1) === $limit;

    $eng = $alertsAt(1);
    $f->check(!isset($eng[$engWithin]) && !isset($eng[$engNear]) && $flagged($eng, $engPast, 'delayed', 48),
        'a Disbursement Voucher is flagged only after the starting 48 processing hours');
    $f->check(!isset($eng[$engSentOk]) && $flagged($eng, $engSentLate, 'unconfirmed', 24),
        'a sent folder is flagged only after the starting 24 hours to record receipt');
    $bud = $alertsAt(3);
    $f->check(!isset($bud[$budWithin]) && $flagged($bud, $budPast, 'delayed', 72), 'an Approved Budget is flagged only after the starting 72 processing hours');
    $tre = $alertsAt(5);
    $f->check(!isset($tre[$treWithin]) && $flagged($tre, $trePast, 'delayed', 48), 'a Collection Receipt is flagged only after the starting 48 processing hours');
    $hrAlerts = $alertsAt(2);
    $f->check(!isset($hrAlerts[$hrWithin]) && $flagged($hrAlerts, $hrPast, 'delayed', 48),
        'an office with no saved rule uses the starting 48 hours (HR has none seeded)');
    $acc = $alertsAt(4);
    $f->check(!isset($acc[$accNear]) && !isset($acc[$accSent]), 'before any change, Accounting does not flag its 40 hour folder or its folder sent 15 hours ago');

    // 4. One administrator edit changes one office and one document type, and nothing resets it afterwards.
    $f->check($save(4, 'Disbursement Voucher', 36, 12, $admin) === 200, 'the administrator saves 36 and 12 hours for Accounting vouchers');
    $audit = json_decode((string)$db->query("SELECT meta_json FROM audit_logs WHERE event_type='threshold.update' ORDER BY id DESC LIMIT 1")->fetchColumn(), true);
    $f->check(($audit['old_max_hours'] ?? 0) === 48 && ($audit['max_hours'] ?? 0) === 36
        && ($audit['old_out_unconfirmed_hours'] ?? 0) === 24 && ($audit['out_unconfirmed_hours'] ?? 0) === 12,
        'editing a starting value records the old and the new hours in the audit trail');
    $changed = $starting;
    $changed['ACC']['Disbursement Voucher'] = [36, 12];
    $f->check($readRules() === $sorted($changed), 'only Accounting vouchers changed, and reading the list again did not put the starting values back');
    $acc = $alertsAt(4);
    $f->check($flagged($acc, $accNear, 'delayed', 36) && $flagged($acc, $accSent, 'unconfirmed', 12), 'Accounting now flags at its own 36 and 12 hours');
    $eng = $alertsAt(1);
    $f->check(!isset($eng[$engNear]) && $flagged($eng, $engPast, 'delayed', 48), 'Engineering keeps the starting 48 hours');

    // 5. The ranges shown on the page are the ranges the server accepts.
    $f->check($save(1, 'Disbursement Voucher', 1, 1, $admin) === 200 && $save(1, 'Disbursement Voucher', 720, 168, $admin) === 200,
        'limits can be set anywhere from 1 hour up to 720 processing hours and 168 receipt hours');
    $f->check($save(1, 'Disbursement Voucher', 0, 24, $admin) === 400 && $save(1, 'Disbursement Voucher', 721, 24, $admin) === 400
        && $save(1, 'Disbursement Voucher', 48, 0, $admin) === 400 && $save(1, 'Disbursement Voucher', 48, 169, $admin) === 400,
        'limits outside those ranges are refused');

    // 6. Saving the starting numbers again puts an office back to them.
    $f->check($save(1, 'Disbursement Voucher', 48, 24, $admin) === 200 && $save(4, 'Disbursement Voucher', 48, 24, $admin) === 200,
        'the administrator saves the starting numbers again');
    $f->check($readRules() === $starting, 'every office is back to the starting limits');
    $f->assertCopies();
} finally {
    $f->close();
}
echo "{$f->checks} threshold-starting-value checks passed\n";
