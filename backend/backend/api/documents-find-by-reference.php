<?php
// GET /documents-find-by-reference.php?reference=DV-2026-1234
// Returns documents with this reference_no (or legacy "Reference: <value>" in description).
// Used by mobile Register form to warn the clerk about duplicates before submit.

require __DIR__ . '/config.php';
require_once __DIR__ . '/documents-logbook-helper.php';
require_once __DIR__ . '/folder-access-helper.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    json_response([
        'success' => false,
        'message' => 'Method not allowed',
    ], 405);
}

$user = smartflow_require_authenticated_user($pdo, require_user_id());

$reference = trim((string)($_GET['reference'] ?? ''));
if ($reference === '') {
    json_response([
        'success' => true,
        'reference' => '',
        'matches' => [],
    ]);
}

smartflow_ensure_documents_logbook_columns($pdo);
$needle = "\nReference: " . $reference . "\n";

$stmt = $pdo->prepare('
    SELECT
        d.id,
        d.title,
        d.type,
        d.date_registered,
        d.origin_office_id,
        o.name AS origin_office_name,
        o.code AS origin_office_code
    FROM documents d
    JOIN offices o ON o.id = d.origin_office_id
    WHERE d.reference_no = :ref OR (
        (d.reference_no IS NULL OR TRIM(d.reference_no) = \'\')
        AND LOCATE(:needle, CONCAT(CHAR(10), REPLACE(d.description, CHAR(13), \'\'), CHAR(10))) > 0
    )
    ORDER BY d.date_registered DESC
    LIMIT 5
');
$stmt->execute([':ref' => $reference, ':needle' => $needle]);
$rows = $stmt->fetchAll();

// Every office is still warned that the reference exists; only involved offices see what it is.
$matches = array_map(static function ($r) use ($pdo, $user) {
    $full = smartflow_folder_access($pdo, $user, (string)$r['id']) === 'full';
    return [
        'id' => $r['id'],
        'title' => $full ? $r['title'] : 'Folder of another office',
        'type' => $full ? $r['type'] : '',
        'origin_office_name' => $r['origin_office_name'],
        'origin_office_code' => $r['origin_office_code'],
        'date_registered' => $r['date_registered'],
    ];
}, $rows);

json_response([
    'success' => true,
    'reference' => $reference,
    'matches' => $matches,
]);
