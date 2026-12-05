<?php
// Who may read one folder: full (involved office or administrator), related (linked request), limited (everyone else).
declare(strict_types=1);
require __DIR__ . '/stabilization-test-helper.php';
$fixture = new SmartflowStabilizationFixture();
try {
    // Offices: 1 registered it, 5 handled and sent it, 4 has not received it yet, 3 only asked for it, 2 is unrelated.
    foreach ([[101, 'origin', 1, 'staff'], [102, 'sender', 5, 'staff'], [103, 'receiver', 4, 'staff'], [104, 'asker', 3, 'staff'],
        [105, 'outsider', 2, 'staff'], [106, 'outhead', 2, 'head'], [107, 'admin', 2, 'admin']] as [$id, $name, $office, $role]) {
        $fixture->user($id, $name, $office, $role);
    }
    $fixture->startServers();
    $t = [];
    foreach (['origin', 'sender', 'receiver', 'asker', 'outsider', 'outhead', 'admin'] as $name) $t[$name] = $fixture->login($name);
    $db = $fixture->db;
    $id = 'DOC-2001-000001';
    $db->prepare('INSERT INTO documents(id,title,type,origin_office_id,created_by) VALUES (?,"SYNTHTITLE","Others: Access test",1,101)')->execute([$id]);
    $move = $db->prepare('INSERT INTO movements(document_id,office_id,status,user_id,destination_office_id,remarks) VALUES (?,?,?,?,?,"SYNTHREMARK")');
    foreach ([[1, 'IN', 101, null], [1, 'OUT', 101, 5], [5, 'IN', 102, null], [5, 'OUT', 102, 4]] as [$office, $status, $user, $destination]) {
        $move->execute([$id, $office, $status, $user, $destination]);
    }
    // These two reads create the optional columns and tables in the disposable schema.
    $fixture->check($fixture->call('documents-show.php?id=' . $id, $t['admin'])[0] === 200
        && $fixture->call('document-requests-list.php?view=all', $t['admin'])[0] === 200, 'disposable schema is ready');
    $db->exec("UPDATE documents SET reference_no='REF-SYNTH-1', payee='SYNTHPAYEE', fund_source='SYNTHFUND'");
    $db->prepare('INSERT INTO document_requests(request_code,request_kind,document_category,requested_by,requester_office_id,requester_role,
        handler_office_id,purpose,status,related_document_id) VALUES ("TEST-1","access","general",104,3,"staff",4,"SYNTHPURPOSE","approved",?)')->execute([$id]);

    $private = ['SYNTHREMARK', 'SYNTHPAYEE', 'SYNTHFUND', 'REF-SYNTH-1', 'Synthetic origin', 'Synthetic sender'];
    $leaks = static fn (string $raw, array $words): array => array_values(array_filter($words, static fn ($w) => str_contains($raw, $w)));
    $gated = ["documents-movements.php?id=$id", "documents-audit-trail.php?id=$id", "documents-audit-trail.php?id=$id&format=csv",
        "qr-token-issue.php?id=$id", "qr-label.php?id=$id"];

    foreach (['origin', 'sender', 'receiver', 'admin'] as $who) {
        [$status, $body] = $fixture->call('documents-show.php?id=' . $id, $t[$who]);
        $doc = $body['document'] ?? [];
        $fixture->check($status === 200 && ($doc['access_level'] ?? '') === 'full' && $doc['payee'] === 'SYNTHPAYEE'
            && $doc['registered_by'] !== null, "$who gets the full folder");
        foreach ($gated as $path) { [$http, , $raw] = $fixture->call($path, $t[$who]); $fixture->check($http === 200, "$who may open $path" . ($http === 200 ? "" : " got $http " . substr($raw, 0, 300))); }
    }

    foreach (['asker' => 'related', 'outsider' => 'limited', 'outhead' => 'limited'] as $who => $level) {
        [$status, $body, $raw] = $fixture->call('documents-show.php?id=' . $id, $t[$who]);
        $doc = $body['document'] ?? [];
        $fixture->check($status === 200 && ($doc['access_level'] ?? '') === $level, "$who gets the $level view");
        $fixture->check($doc['title'] === 'SYNTHTITLE' && $doc['current_office_code'] !== null && $doc['destination_office_code'] !== null
            && $doc['current_status'] === 'OUT', "$who still sees title, location and destination");
        $fixture->check($leaks($raw, $private) === [], "$who receives no private folder details");
        $fixture->check($doc['can_file'] === false && $doc['can_send_reminder'] === false && $doc['can_record_delay_reason'] === false,
            "$who is offered no folder action");
        $fixture->check(($level === 'related') === str_contains($raw, 'SYNTHPURPOSE'), "$who sees a request purpose only for their own request");
        foreach ($gated as $path) {
            [$http, , $denied] = $fixture->call($path, $t[$who]);
            $fixture->check($http === 403 && $leaks($denied, [...$private, 'SYNTHTITLE']) === [], "$who is refused $path");
        }
        [$http, $found, $raw] = $fixture->call('documents-find-by-reference.php?reference=REF-SYNTH-1', $t[$who]);
        $fixture->check($http === 200 && count($found['matches']) === 1 && !str_contains($raw, 'SYNTHTITLE'),
            "$who is warned the reference exists without its title");
        $fixture->check($fixture->call('documents-duplicate-check.php?title=SYNTHTITLE&type=' . rawurlencode('Others: Access test')
            . '&origin_office_id=1', $t[$who])[0] === 403, "$who cannot probe another office's titles");
    }
    [$http, , $raw] = $fixture->call('documents-find-by-reference.php?reference=REF-SYNTH-1', $t['origin']);
    $fixture->check($http === 200 && str_contains($raw, 'SYNTHTITLE'), 'an involved office still sees the matching title');
    foreach (['documents-show.php?id=' . $id, ...$gated] as $path) $fixture->check($fixture->call($path)[0] === 401, "no sign-in is refused $path");
    $fixture->assertCopies();
} finally { $fixture->close(); }
echo "{$fixture->checks} isolated folder access checks passed\n";
