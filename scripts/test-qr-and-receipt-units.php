<?php
// scripts/test-qr-and-receipt-units.php: pure-function checks with a throwaway signing secret. No database, no private files, no network.
$_ENV['QR_SIGNING_SECRET'] = bin2hex(random_bytes(32));
$api = dirname(__DIR__) . '/backend/backend/api/';
require $api . 'qr-token-helper.php';
require $api . 'folder-contents-helper.php';
$n = 0; $f = 0;
function chk(string $name, bool $ok, string $detail = ''): void { global $n, $f; $n++; if (!$ok) $f++; echo ($ok ? 'PASS ' : 'FAIL ') . $name . ($detail !== '' ? " [$detail]" : '') . "\n"; }

// QR
$id = 'DOC-2026-000123';
$q = smartflow_qr_issue($id);
$v = smartflow_qr_verify($q['payload']);
chk('valid signed QR verifies', $v['valid'] === true && $v['document_id'] === $id);
[$p, $body, $sig] = explode('.', $q['payload']);
$tamperBody = smartflow_qr_b64url_encode(str_replace('000123', '000999', (string)smartflow_qr_b64url_decode($body)));
$t = smartflow_qr_verify("$p.$tamperBody.$sig");
chk('changed payload (other folder id) is rejected', $t['valid'] === false, 'reason=' . $t['reason']);
$t2 = smartflow_qr_verify("$p.$body." . smartflow_qr_b64url_encode(random_bytes(32)));
chk('wrong signature is rejected', $t2['valid'] === false, 'reason=' . $t2['reason']);
$old = smartflow_qr_issue($id, 15552000, time() - 15552000 - 3600); // issued 180 days + 1 hour ago
$e = smartflow_qr_verify($old['payload']);
chk('token past 180 days is rejected as expired', $e['valid'] === false && $e['reason'] === 'expired', 'reason=' . $e['reason']);
$edge = smartflow_qr_issue($id, 15552000, time() - 15552000 + 3600); // 1 hour left
chk('token with time left is accepted', smartflow_qr_verify($edge['payload'])['valid'] === true);
chk('empty payload is rejected', smartflow_qr_verify('')['valid'] === false);
chk('plain text (not SF1) is rejected', smartflow_qr_verify('DOC-2026-000123')['valid'] === false, 'reason=' . smartflow_qr_verify('DOC-2026-000123')['reason']);
chk('truncated token is rejected', smartflow_qr_verify(substr($q['payload'], 0, 40))['valid'] === false);
chk('validity period is 180 days', SMARTFLOW_QR_TTL_SECONDS === 180 * 86400);

// Receipt contents
$inv = ['items' => [
  ['id' => 'main', 'name' => 'Main document', 'pages' => 4, 'required' => true, 'kind' => 'main'],
  ['id' => 'attachment-1', 'name' => 'Inspection report', 'pages' => 2, 'required' => true, 'kind' => 'attachment']], 'total_pages' => 6];
$thrown = static function (callable $fn): ?string { try { $fn(); return null; } catch (Throwable $x) { return $x->getMessage(); } };
$m = $thrown(fn() => smartflow_receipt_validate($inv, ['confirmed' => true, 'items' => [['id' => 'main'], ['id' => 'attachment-1', 'pages' => 2]]]));
chk('receipt with a missing page count is rejected', $m !== null, (string)$m);
$m = $thrown(fn() => smartflow_receipt_validate($inv, ['confirmed' => true, 'items' => [['id' => 'main', 'pages' => 4]]]));
chk('receipt that omits a registered item is rejected', $m !== null, (string)$m);
$m = $thrown(fn() => smartflow_receipt_validate($inv, ['items' => [['id' => 'main', 'pages' => 4], ['id' => 'attachment-1', 'pages' => 2]]]));
chk('receipt without physical confirmation is rejected', $m !== null, (string)$m);
$m = $thrown(fn() => smartflow_receipt_validate($inv, ['confirmed' => true, 'items' => [['id' => 'main', 'pages' => 3], ['id' => 'attachment-1', 'pages' => 2]]]));
chk('page difference without a discrepancy reason is rejected', $m !== null, (string)$m);
$r = smartflow_receipt_validate($inv, ['confirmed' => true, 'reason' => 'One signed page is missing.', 'items' => [['id' => 'main', 'pages' => 3], ['id' => 'attachment-1', 'pages' => 2]]]);
chk('fewer pages than registered, with a reason, is accepted and flagged incomplete', $r['has_discrepancy'] === true && $r['status'] === 'incomplete' && $r['reason'] !== '', 'status=' . $r['status']);
$r = smartflow_receipt_validate($inv, ['confirmed' => true, 'items' => [['id' => 'main', 'pages' => 4], ['id' => 'attachment-1', 'pages' => 2]]]);
chk('matching counts are accepted as complete', $r['status'] === 'complete');
$m = $thrown(fn() => smartflow_receipt_validate($inv, ['confirmed' => true, 'items' => [['id' => 'main', 'pages' => -1], ['id' => 'attachment-1', 'pages' => 2]]]));
chk('negative page count is rejected', $m !== null, (string)$m);
echo "\n$n checks, $f failed\n";
exit($f ? 1 : 0);
