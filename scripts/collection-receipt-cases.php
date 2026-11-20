<?php
/** Only called inside the guarded disposable API harness. */
require_once __DIR__ . '/../backend/backend/api/routing-helper.php';
require_once __DIR__ . '/../backend/backend/api/report-metrics-helper.php';

/**
 * Collection Receipt: Treasury registers it (receipt no. required), hands it to Accounting, and the
 * trail is complete when Accounting receives it. DV, Approved Budget and Others behavior stays as is.
 */
function smartflow_test_collection_receipts(PDO $pdo, array $tokens): void
{
    if (!preg_match('/^smartflow_request_test_[a-f0-9]{12}$/D', (string)$pdo->query('SELECT DATABASE()')->fetchColumn())) {
        throw new RuntimeException('Collection receipt cases require the disposable database');
    }

    // Type recognition and routing rules (no database needed).
    foreach (['Collection Receipt', 'collection receipt', ' Collection Receipt '] as $type) {
        check(smartflow_type_is_collection_receipt($type) && smartflow_type_has_fixed_route($type)
            && !smartflow_type_is_dv($type) && !smartflow_type_is_approved_budget($type),
            "$type is recognised as a Collection Receipt with a fixed route");
    }
    check(!smartflow_type_is_collection_receipt('Others: Collection receipt copies')
        && !smartflow_type_has_fixed_route('Others: Collection receipt copies'),
        'a named Others folder is never treated as a Collection Receipt');
    check(smartflow_suggest_forward_destination('Collection Receipt', 'TRE', [])['code'] === 'ACC',
        'Treasury is advised to hand a Collection Receipt to Accounting');
    check(smartflow_suggest_forward_destination('Collection Receipt', 'ACC', ['TRE']) === null,
        'no further hand-off is suggested once Accounting holds it after Treasury');
    check(smartflow_suggest_forward_destination('Collection Receipt', 'ENG', [])['code'] === 'TRE',
        'an unexpected holder is pointed back to Treasury');
    check(smartflow_suggest_forward_destination('Disbursement Voucher', 'TRE', [])['code'] === 'MAY'
        && smartflow_suggest_forward_destination('Approved Budget', 'BUD', []) === null,
        'the DV route is unchanged and Approved Budget has no suggested office (Accountant: no order)');
    check(smartflow_suggest_forward_destination('Approved Budget', 'ACC', []) === null
        && smartflow_suggest_forward_destination('Approved Budget', 'ACC', ['BUD']) === null,
        'Approved Budget never suggests a next office, including back to Budget');
    $treToAcc = [
        ['status' => 'IN', 'office_code' => 'TRE', 'scanned_at' => '2026-11-01 08:00:00'],
        ['status' => 'OUT', 'office_code' => 'TRE', 'scanned_at' => '2026-11-01 09:00:00'],
        ['status' => 'IN', 'office_code' => 'ACC', 'scanned_at' => '2026-11-01 10:00:00'],
    ];
    check(smartflow_report_trail_complete($treToAcc, 'Collection Receipt', null, '2026-11-30 00:00:00'),
        'report completion counts a Collection Receipt received at Accounting after Treasury');
    check(!smartflow_report_trail_complete(array_slice($treToAcc, 0, 2), 'Collection Receipt', null, '2026-11-30 00:00:00'),
        'report completion does not count a Collection Receipt still in transit');
    check(!smartflow_report_trail_complete([['status' => 'IN', 'office_code' => 'ACC', 'scanned_at' => '2026-11-01 10:00:00']],
        'Collection Receipt', null, '2026-11-30 00:00:00'),
        'report completion requires Treasury to have received it first');

    // API behavior reuses the harness fixture sessions ($tokens['tre'|'acc'|'eng']). Signing in extra users
    // would push the whole run over the per-IP login limit that the later admin-reset cases depend on.

    [$http, $body] = api('documents-create.php', $tokens['tre'], [
        'title' => 'Collection fixture', 'type' => 'Collection Receipt', 'origin_office_id' => 5]);
    check($http === 400 && str_contains((string)($body['message'] ?? ''), 'receipt no.'),
        'a Collection Receipt cannot be registered without its receipt number');
    foreach (['acc' => 4, 'eng' => 1] as $who => $office) {
        [$http] = api('documents-create.php', $tokens[$who], [
            'title' => 'Collection fixture', 'type' => 'Collection Receipt', 'origin_office_id' => $office, 'reference_no' => 'OR-1']);
        check($http === 400, "$who cannot register a Collection Receipt (Treasury holds and registers it)");
    }
    [$http, $created] = api('documents-create.php', $tokens['tre'], [
        'title' => 'Collection fixture', 'type' => 'Collection Receipt', 'origin_office_id' => 5,
        'reference_no' => 'OR-2026-0001']);
    check($http === 201 && $created['document']['initial_in_recorded'], 'Treasury registers a Collection Receipt with its receipt number');
    $id = $created['document']['id'];

    [$http, $detail] = api('documents-show.php?id=' . $id, $tokens['tre']);
    $doc = $detail['document'] ?? [];
    check($http === 200 && !$doc['trail_complete'] && ($doc['suggested_forward']['office_code'] ?? null) === 'ACC',
        'a new Collection Receipt at Treasury is not complete and suggests Accounting');
    $latest = (int)$doc['last_movement_id'];

    [$http, $out] = api('movements-create.php', $tokens['tre'], ['document_id' => $id, 'office_id' => 5, 'status' => 'OUT',
        'destination_office_id' => 4, 'movement_source' => 'system', 'expected_movement_id' => $latest]);
    check($http === 200, 'Treasury records the explicit OUT to Accounting');
    $latest = (int)$out['movement_id'];
    check(!smartflow_document_trail_complete($pdo, $id), 'the trail is not complete while the receipt is still in transit');

    [$http, $in] = api('movements-create.php', $tokens['acc'], ['document_id' => $id, 'office_id' => 4, 'status' => 'IN',
        'receipt_confirmed' => true, 'movement_source' => 'system', 'expected_movement_id' => $latest]);
    check($http === 200, 'Accounting records the confirmed receipt');
    check(smartflow_document_trail_complete($pdo, $id), 'the trail is complete once Accounting receives it after Treasury');
    [$http, $done] = api('documents-show.php?id=' . $id, $tokens['acc']);
    check($http === 200 && $done['document']['trail_complete'] && $done['document']['suggested_forward'] === null
        && str_contains((string)$done['document']['pilot_end_note'], 'Collection Receipt trail complete'),
        'the completed Collection Receipt shows its own end-of-trail note');
    unset($in);
}
