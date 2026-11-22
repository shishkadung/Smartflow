<?php
/** Only called inside the guarded disposable API harness. */
require_once __DIR__ . '/../backend/backend/api/delay-reasons-helper.php';

/** Delay reasons: who may record them, stale and duplicate guards, append-only history and the monthly count. */
function smartflow_test_delay_reasons(PDO $pdo, array $tokens): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('Delay reason cases require the disposable database');
    }
    $office = static fn (string $code): int => (int)$pdo->query('SELECT id FROM offices WHERE code = ' . $pdo->quote($code))->fetchColumn();
    $eng = $office('ENG');
    $bud = $office('BUD');
    $userId = (int)$pdo->query('SELECT id FROM users ORDER BY id ASC LIMIT 1')->fetchColumn();
    $now = date('Y-m-d H:i:s');
    $earlier = date('Y-m-d H:i:s', time() - 100 * 3600);

    $folder = $pdo->prepare("INSERT INTO documents (id, title, type, origin_office_id, created_by, date_registered) VALUES (?, 'DR fixture', 'Disbursement Voucher', ?, ?, ?)");
    $move = $pdo->prepare('INSERT INTO movements (document_id, office_id, destination_office_id, status, user_id, scanned_at) VALUES (?, ?, ?, ?, ?, ?)');
    $folder->execute(['DOC-DR-000001', $eng, $userId, $earlier]);
    $move->execute(['DOC-DR-000001', $eng, null, 'IN', $userId, $earlier]);
    $inId = (int)$pdo->lastInsertId();
    $body = fn (array $extra = []) => array_merge(['document_id' => 'DOC-DR-000001', 'expected_movement_id' => $inId, 'reason_code' => 'incomplete_documents', 'note' => 'DR no RFQ attached'], $extra);

    [$http] = api('delay-reasons-save.php', null, $body());
    check($http === 401, 'recording a delay reason needs a signed-in user');
    [$http] = api('delay-reasons-save.php', $tokens['head'], $body());
    check($http === 403, 'a department head cannot record a delay reason');
    [$http] = api('delay-reasons-save.php', $tokens['bud'], $body());
    check($http === 403, 'staff of an office that does not hold the folder cannot record a reason');
    [$http] = api('delay-reasons-save.php', $tokens['eng'], $body(['reason_code' => 'made_up']));
    check($http === 400, 'only listed reason codes are accepted');
    [$http] = api('delay-reasons-save.php', $tokens['eng'], $body(['reason_code' => 'other', 'note' => 'ok']));
    check($http === 400, 'the other reason needs a real description');
    [$http] = api('delay-reasons-save.php', $tokens['eng'], $body(['note' => str_repeat('x', 501)]));
    check($http === 400, 'a note over 500 characters is refused');
    [$http, $stale] = api('delay-reasons-save.php', $tokens['eng'], $body(['expected_movement_id' => $inId + 999]));
    check($http === 409, 'a stale movement id is refused so a reason is never attached to the wrong wait (got ' . $http . ' ' . json_encode($stale) . ')');
    check((int)$pdo->query("SELECT COUNT(*) FROM delay_reasons WHERE document_id='DOC-DR-000001'")->fetchColumn() === 0, 'refused attempts record nothing');

    $sentFromEng = ['office_id' => 1, 'status' => 'OUT', 'destination_office_id' => 2];
    check(smartflow_can_record_delay_reason(['role' => 'staff', 'office_id' => 1], $sentFromEng), 'the sending office explains a folder that was sent and not yet received');
    check(!smartflow_can_record_delay_reason(['role' => 'staff', 'office_id' => 2], $sentFromEng), 'the office it was sent to cannot, because it has not received it');

    $movementsBefore = (int)$pdo->query('SELECT COUNT(*) FROM movements')->fetchColumn();
    [$http, $saved] = api('delay-reasons-save.php', $tokens['eng'], $body());
    check($http === 200 && ($saved['success'] ?? false) === true && count($saved['delay_reasons']) === 1, 'the holding office records a delay reason');
    check($saved['delay_reasons'][0]['reason_label'] === 'Supporting papers incomplete or missing' && $saved['delay_reasons'][0]['office_code'] === 'ENG', 'the saved reason carries its label and office');
    check((int)$pdo->query('SELECT COUNT(*) FROM movements')->fetchColumn() === $movementsBefore, 'a delay reason records no custody event');

    [$http, $again] = api('delay-reasons-save.php', $tokens['eng'], $body());
    check($http === 200 && ($again['already_recorded'] ?? false) === true && count($again['delay_reasons']) === 1, 'repeating the same statement does not add a second one');
    [$http, $second] = api('delay-reasons-save.php', $tokens['eng'], $body(['reason_code' => 'signatory_unavailable', 'note' => '']));
    check($http === 200 && count($second['delay_reasons']) === 2, 'a different reason is appended, not overwritten');

    // In transit: only the sending office explains the wait; the office it was sent to has not received it, and others may not.
    $move->execute(['DOC-DR-000001', $eng, $bud, 'OUT', $userId, $now]);
    $outId = (int)$pdo->lastInsertId();
    [$http] = api('delay-reasons-save.php', $tokens['bud'], $body(['expected_movement_id' => $outId, 'reason_code' => 'not_received_on_time', 'note' => '']));
    check($http === 403, 'the office it was sent to cannot explain a folder it has not received');
    [$http] = api('delay-reasons-save.php', $tokens['eng'], $body(['expected_movement_id' => $outId, 'reason_code' => 'not_received_on_time', 'note' => '']));
    check($http === 200, 'the sending office can say why a sent folder is not received yet');
    [$http] = api('delay-reasons-save.php', $tokens['acc'], $body(['expected_movement_id' => $outId]));
    check($http === 403, 'an unrelated office cannot record a reason for a folder in transit');

    [$http, $report] = api('workflow-analytics.php', $tokens['admin']);
    $counts = array_column($report['delay_reasons'] ?? [], 'count', 'reason_code');
    check($http === 200 && ($counts['incomplete_documents'] ?? 0) >= 1 && ($counts['signatory_unavailable'] ?? 0) >= 1 && ($counts['not_received_on_time'] ?? 0) >= 1,
        'the monthly analytics count the recorded reasons');
    $labels = array_column($report['delay_reasons'] ?? [], 'reason', 'reason_code');
    check(($labels['not_received_on_time'] ?? '') === 'Folder not received or sent on time', 'the in-transit reason says sent, in plain words, not forwarded');

    $pdo->exec("UPDATE documents SET filed_at='$now' WHERE id='DOC-DR-000001'");
    [$http] = api('delay-reasons-save.php', $tokens['bud'], $body(['expected_movement_id' => $outId]));
    check($http === 409, 'a filed folder is not delayed, so no reason is accepted');

    $pdo->exec("DELETE FROM delay_reasons WHERE document_id LIKE 'DOC-DR-%'");
    $pdo->exec("DELETE FROM movements WHERE document_id LIKE 'DOC-DR-%'");
    $pdo->exec("DELETE FROM documents WHERE id LIKE 'DOC-DR-%'");
    $pdo->exec("DELETE FROM audit_logs WHERE document_id LIKE 'DOC-DR-%'");
}
