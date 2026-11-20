<?php
/** Only called inside the guarded disposable API harness. */

/**
 * QR monitor additions: plain-language refusal reasons, scans by office and day, folders refused repeatedly and QR label
 * status. Earlier cases leave rows behind, so every figure is a change from a baseline read taken just before.
 */
function smartflow_test_qr_monitor(PDO $pdo, array $tokens): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('QR monitor cases require the disposable database');
    }
    [$http] = api('audit-scans.php?hours=168', $tokens['eng']);
    check($http === 403, 'staff cannot read the QR monitor');
    [$http] = api('audit-scans.php?hours=168', $tokens['head']);
    check($http === 403, 'a department head cannot read the QR monitor');

    [$http, $before] = api('audit-scans.php?hours=168&limit=1', $tokens['admin']);
    check($http === 200 && isset($before['by_office'], $before['daily'], $before['repeat_folders'], $before['labels']),
        'the monitor returns office, daily, repeat-folder and label sections');
    $reasonCount = static fn (array $report, string $code): int => (int)(array_column($report['top_reject_reasons'], 'count', 'code')[$code] ?? 0);

    $eng = (int)$pdo->query("SELECT id FROM offices WHERE code = 'ENG'")->fetchColumn();
    $userId = (int)$pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetchColumn();
    $now = date('Y-m-d H:i:s');
    $audit = $pdo->prepare('INSERT INTO audit_logs (event_type, document_id, user_id, office_id, status, outcome, message, meta_json, created_at) VALUES (?,?,?,?,?,?,?,?,?)');
    $meta = static fn (string $code): string => json_encode(['scan_error' => $code]);
    // Four refusals of one folder for one reason, one acceptance, and one refusal of another folder for an unfamiliar code.
    for ($i = 0; $i < 4; $i++) {
        $audit->execute(['movement.scan', 'DOC-QM-000001', $userId, $eng, 'IN', 'rejected', 'QM wrong office', $meta('wrong_office'), $now]);
    }
    $audit->execute(['movement.scan', 'DOC-QM-000001', $userId, $eng, 'IN', 'success', 'QM ok', null, $now]);
    $audit->execute(['movement.scan', 'DOC-QM-000002', $userId, $eng, 'IN', 'rejected', 'QM odd', $meta('some_new_code'), $now]);

    [$http, $after] = api('audit-scans.php?hours=168&limit=1', $tokens['admin']);
    check($http === 200, 'the monitor still loads after new scans');
    $wrong = array_values(array_filter($after['top_reject_reasons'], static fn (array $r) => $r['code'] === 'wrong_office'))[0] ?? null;
    check($wrong !== null && $wrong['count'] === $reasonCount($before, 'wrong_office') + 4
        && $wrong['label'] === 'Scanned at the wrong office' && $wrong['advice'] !== '',
        'a refusal code comes with a plain label and advice');
    $unknown = array_values(array_filter($after['top_reject_reasons'], static fn (array $r) => $r['code'] === 'some_new_code'))[0] ?? null;
    check($unknown === null || ($unknown['label'] === 'Some new code' && $unknown['advice'] !== ''),
        'a code the system has no text for still gets a readable label');

    $engRow = static fn (array $report): array => array_values(array_filter($report['by_office'], static fn (array $r) => $r['office_id'] === $GLOBALS['qm_eng_id']))[0] ?? ['accepted' => 0, 'rejected' => 0, 'rejected_percent' => null];
    $GLOBALS['qm_eng_id'] = $eng;
    $e0 = $engRow($before);
    $e1 = $engRow($after);
    check($e1['accepted'] === $e0['accepted'] + 1 && $e1['rejected'] === $e0['rejected'] + 5, 'scans by office count accepted and refused scans of that office');
    check($e1['rejected_percent'] !== null && abs($e1['rejected_percent'] - round($e1['rejected'] * 100 / ($e1['accepted'] + $e1['rejected']), 1)) < 0.01,
        'the refused share is refused over all scans of the office');

    $today = date('Y-m-d');
    $dayOf = static fn (array $report): array => array_values(array_filter($report['daily'], static fn (array $r) => $r['day'] === $today))[0] ?? ['accepted' => 0, 'rejected' => 0];
    check($dayOf($after)['accepted'] === $dayOf($before)['accepted'] + 1 && $dayOf($after)['rejected'] === $dayOf($before)['rejected'] + 5,
        'the daily table counts the scans of today');

    $repeat = array_values(array_filter($after['repeat_folders'], static fn (array $r) => $r['document_id'] === 'DOC-QM-000001'))[0] ?? null;
    check($repeat !== null && $repeat['refused'] === 4, 'a folder refused four times is listed as refused repeatedly');
    check(empty(array_filter($after['repeat_folders'], static fn (array $r) => $r['document_id'] === 'DOC-QM-000002')), 'a folder refused once is not listed');

    // QR labels: one folder in its last month and one expired, both still moving.
    $folder = $pdo->prepare("INSERT INTO documents (id, title, type, origin_office_id, created_by, date_registered, qr_issued_at_unix) VALUES (?, 'QM label', 'Others: QM', ?, ?, ?, ?)");
    $move = $pdo->prepare('INSERT INTO movements (document_id, office_id, destination_office_id, status, user_id, scanned_at) VALUES (?, ?, NULL, ?, ?, ?)');
    $ttl = 15552000;
    $folder->execute(['DOC-QM-000010', $eng, $userId, $now, time() - $ttl + 10 * 86400]);
    $move->execute(['DOC-QM-000010', $eng, 'IN', $userId, $now]);
    $folder->execute(['DOC-QM-000011', $eng, $userId, $now, time() - $ttl - 86400]);
    $move->execute(['DOC-QM-000011', $eng, 'IN', $userId, $now]);
    [, $withLabels] = api('audit-scans.php?hours=168&limit=1', $tokens['admin']);
    $l0 = $after['labels'];
    $l1 = $withLabels['labels'];
    check($l1['expiring_30d'] === $l0['expiring_30d'] + 1, 'a label with 10 days left counts as expiring within 30 days');
    check($l1['expired'] === $l0['expired'] + 1, 'a label past 180 days counts as expired');
    check($l1['active_folders'] === $l0['active_folders'] + 2 && str_contains($l1['basis'], '180 days'),
        'only folders still moving are counted and the basis names the 180-day rule');
    $pdo->exec("UPDATE documents SET filed_at='$now' WHERE id='DOC-QM-000011'");
    [, $filed] = api('audit-scans.php?hours=168&limit=1', $tokens['admin']);
    check($filed['labels']['expired'] === $l0['expired'], 'a filed folder no longer needs a new label');

    // The advice is read at a desk, so it says receive and send, never IN, OUT or handoff (the 17 November plain words).
    // Each corrected code gets more refusals than any earlier case left, so it is among the eight most common reasons.
    $floor = 1 + max(array_merge([0], array_column($after['top_reject_reasons'], 'count')));
    foreach (['not_in_at_office', 'out_without_in', 'role_forbidden'] as $code) {
        for ($i = 0; $i < $floor; $i++) {
            $audit->execute(['movement.scan', 'DOC-QM-000003', $userId, $eng, 'IN', 'rejected', 'QM plain words', $meta($code), $now]);
        }
    }
    [, $plain] = api('audit-scans.php?hours=168&limit=1', $tokens['admin']);
    $advice = array_column($plain['top_reject_reasons'], 'advice', 'code');
    check(($advice['not_in_at_office'] ?? '') === 'Receive the folder at this office first, then send it on.'
        && ($advice['out_without_in'] ?? '') === 'Receive the folder at this office first, then send it on.'
        && ($advice['role_forbidden'] ?? '') === 'Only office staff can receive or send folders.',
        'the advice for sending before receiving and for the wrong role says receive and send in plain words');
    // Every label and advice in the source, not only those three, keeps to the plain words.
    preg_match_all("/=> \\['([^']+)', '([^']+)'\\]/", (string)file_get_contents(__DIR__ . '/../backend/backend/api/audit-scans.php'), $texts);
    $words = implode(' ', array_merge($texts[1], $texts[2]));
    check(count($texts[1]) >= 20 && !preg_match('/\\b(?:IN|OUT)\\b/', $words) && !preg_match('/handoff|forward/i', $words),
        'no refusal reason or advice says IN, OUT, handoff or forwarded');

    $pdo->exec("DELETE FROM movements WHERE document_id LIKE 'DOC-QM-%'");
    $pdo->exec("DELETE FROM documents WHERE id LIKE 'DOC-QM-%'");
    $pdo->exec("DELETE FROM audit_logs WHERE message LIKE 'QM %'");
}
