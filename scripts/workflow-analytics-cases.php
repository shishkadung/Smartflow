<?php
/** Only called inside the guarded disposable API harness. */

/**
 * Administrator workflow analytics: refused scans, declined requests, workload, pending aging and delayed
 * types. Earlier cases leave their own rows in the disposable database, so every figure is checked as the
 * change from a baseline read taken just before this file adds its rows.
 */
function smartflow_test_workflow_analytics(PDO $pdo, array $tokens): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('Workflow analytics cases require the disposable database');
    }

    // Access and month validation.
    [$http] = api('workflow-analytics.php', $tokens['eng']);
    check($http === 403, 'staff cannot read municipal workflow analytics');
    [$http] = api('workflow-analytics.php', $tokens['head']);
    check($http === 403, 'a department head cannot read municipal workflow analytics');
    [$http] = api('workflow-analytics.php');
    check($http === 401, 'workflow analytics require a signed-in user');
    foreach (['2026-13', 'last-month', '2999-01', '1990-01'] as $bad) {
        [$http] = api('workflow-analytics.php?month=' . $bad, $tokens['admin']);
        check($http === 400, "workflow analytics reject the month $bad");
    }

    [$http, $before] = api('workflow-analytics.php', $tokens['admin']);
    check($http === 200 && ($before['success'] ?? false) === true && $before['month'] === date('Y-m'),
        'an administrator reads this month by default');

    $office = static fn (string $code): int => (int)$pdo->query('SELECT id FROM offices WHERE code = ' . $pdo->quote($code))->fetchColumn();
    $eng = $office('ENG');
    $bud = $office('BUD');
    $userId = (int)$pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetchColumn();
    $row = static fn (array $report, int $id): array => array_values(array_filter($report['workload'], static fn (array $r) => $r['office_id'] === $id))[0];
    $baseEng = $row($before, $eng);
    $baseBud = $row($before, $bud);

    $now = date('Y-m-d H:i:s');
    $hoursAgo = static fn (int $hours): string => date('Y-m-d H:i:s', time() - $hours * 3600);

    // Scans: 3 accepted, 6 refused as duplicates, 4 refused for another reason (counts large enough to rank in the top five). A non-scan event is ignored.
    $audit = $pdo->prepare('INSERT INTO audit_logs (event_type, outcome, message, created_at) VALUES (?, ?, ?, ?)');
    $fixture = [['movement.scan', 'success', 'ok'], ['movement.scan', 'success', 'ok'], ['qr.verify', 'success', 'ok'],
        ['auth.login', 'rejected', 'WA not a scan']];
    for ($i = 0; $i < 6; $i++) { $fixture[] = [$i % 2 ? 'qr.verify' : 'movement.scan', 'rejected', 'WA duplicate scan']; }
    for ($i = 0; $i < 4; $i++) { $fixture[] = ['movement.scan', 'rejected', 'WA wrong office']; }
    foreach ($fixture as [$event, $outcome, $message]) {
        $audit->execute([$event, $outcome, $message, $now]);
    }
    // A scan from an earlier month must not count in this month.
    $audit->execute(['movement.scan', 'rejected', 'WA old', date('Y-m-d H:i:s', strtotime('-3 months'))]);

    // Request decisions: two accepted, one declined, one cancelled (not a decision). Two requests still waiting on BUD.
    $request = $pdo->prepare("INSERT INTO document_requests
        (request_code, document_category, requested_by, requester_office_id, requester_role, handler_office_id, purpose, status, reviewed_at, created_at)
        VALUES (?, 'Others', ?, ?, 'staff', ?, 'WA analytics fixture', ?, ?, ?)");
    $request->execute(['REQ-WA-1', $userId, $eng, $bud, 'approved', $now, $now]);
    $request->execute(['REQ-WA-2', $userId, $eng, $bud, 'fulfilled', $now, $now]);
    $request->execute(['REQ-WA-3', $userId, $eng, $bud, 'rejected', $now, $now]);
    $request->execute(['REQ-WA-4', $userId, $eng, $bud, 'cancelled', $now, $now]);
    $request->execute(['REQ-WA-5', $userId, $eng, $bud, 'pending', null, $hoursAgo(100)]);
    $request->execute(['REQ-WA-6', $userId, $eng, $bud, 'pending', null, $hoursAgo(2)]);

    // Folders: one sent from ENG to BUD 100 hours ago and never received, one held at ENG now.
    $folder = $pdo->prepare("INSERT INTO documents (id, title, type, origin_office_id, created_by, date_registered) VALUES (?, ?, 'Others: WA fixture', ?, ?, ?)");
    $move = $pdo->prepare('INSERT INTO movements (document_id, office_id, destination_office_id, status, user_id, scanned_at) VALUES (?, ?, ?, ?, ?, ?)');
    $folder->execute(['DOC-WA-000001', 'WA on the way', $eng, $userId, $hoursAgo(120)]);
    $move->execute(['DOC-WA-000001', $eng, null, 'IN', $userId, $hoursAgo(120)]);
    $move->execute(['DOC-WA-000001', $eng, $bud, 'OUT', $userId, $hoursAgo(100)]);
    $folder->execute(['DOC-WA-000002', 'WA on the desk', $eng, $userId, $now]);
    $move->execute(['DOC-WA-000002', $eng, null, 'IN', $userId, $now]);

    [$http, $after] = api('workflow-analytics.php', $tokens['admin']);
    check($http === 200, 'workflow analytics still load after new activity');

    $scans = $after['rejection']['scans'];
    check($scans['total'] === $before['rejection']['scans']['total'] + 13
        && $scans['rejected'] === $before['rejection']['scans']['rejected'] + 10,
        'only scan events from this month count: 13 more scans, 10 more refused');
    $reasons = array_column($scans['top_reasons'], 'count', 'reason');
    check(($reasons['WA duplicate scan'] ?? 0) === 6 && ($reasons['WA wrong office'] ?? 0) === 4 && !isset($reasons['WA old']) && !isset($reasons['WA not a scan']),
        'refusal reasons are grouped, an older month and a non-scan event are left out');
    $percent = $scans['total'] > 0 ? round($scans['rejected'] * 100 / $scans['total'], 1) : null;
    // JSON turns a whole-number float such as 50.0 into the integer 50, so compare by value.
    check($percent !== null && abs((float)$scans['rejection_percent'] - $percent) < 0.01, 'the scan rejection percent is refused over total scans');

    $requests = $after['rejection']['requests'];
    check($requests['decided'] === $before['rejection']['requests']['decided'] + 3
        && $requests['rejected'] === $before['rejection']['requests']['rejected'] + 1,
        'request decisions count accepted, fulfilled and declined; a cancelled request is not a decision');

    $afterBud = $row($after, $bud);
    $afterEng = $row($after, $eng);
    check($afterBud['incoming'] === $baseBud['incoming'] + 1, 'a folder sent to BUD and not yet received counts as incoming for BUD');
    check($afterBud['pending_requests'] === $baseBud['pending_requests'] + 2, 'requests waiting on BUD count in its workload');
    check($afterEng['on_desk'] === $baseEng['on_desk'] + 1, 'a folder whose latest movement is IN at ENG is on its desk');
    check($afterEng['incoming'] === $baseEng['incoming'], 'the folder sent away is not counted as incoming for the sending office');

    $folders = $after['aging']['folders_on_the_way'];
    $folderBefore = $before['aging']['folders_on_the_way'];
    check($folders['over_three_days'] === $folderBefore['over_three_days'] + 1
        && $folders['under_24h'] === $folderBefore['under_24h'] && $folders['one_to_three_days'] === $folderBefore['one_to_three_days'],
        'a folder sent 100 hours ago ages into the over-three-days group only');
    check(($folders['oldest_hours'] ?? 0) >= 100, 'the oldest unreceived folder reports at least 100 hours');
    $pending = $after['aging']['requests_pending'];
    $pendingBefore = $before['aging']['requests_pending'];
    check($pending['over_three_days'] === $pendingBefore['over_three_days'] + 1 && $pending['under_24h'] === $pendingBefore['under_24h'] + 1,
        'pending requests age by how long they have waited');

    check(is_array($after['delayed_types']) && count($after['delayed_types']) <= 5, 'delayed document types are a short list');
    $late = array_column($after['delayed_types'], 'late');
    $sorted = $late;
    rsort($sorted);
    check($late === $sorted && !in_array(0, $late, true), 'delayed types are listed most delayed first and omit types with no delays');
    check(str_contains((string)$after['basis'], 'do not show that work was completed'),
        'the report states that it is a custody-monitoring figure, not proof of completion');

    // Reading changes nothing.
    $folderCount = (int)$pdo->query('SELECT COUNT(*) FROM movements')->fetchColumn();
    api('workflow-analytics.php', $tokens['admin']);
    check((int)$pdo->query('SELECT COUNT(*) FROM movements')->fetchColumn() === $folderCount, 'reading workflow analytics records no movement');

    // Remove this file's rows so later cases see the data they expect.
    $pdo->exec("DELETE FROM movements WHERE document_id LIKE 'DOC-WA-%'");
    $pdo->exec("DELETE FROM documents WHERE id LIKE 'DOC-WA-%'");
    $pdo->exec("DELETE FROM document_requests WHERE request_code LIKE 'REQ-WA-%'");
    $pdo->exec("DELETE FROM audit_logs WHERE message LIKE 'WA %'");
}
