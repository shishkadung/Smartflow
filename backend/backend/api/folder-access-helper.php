<?php

declare(strict_types=1);

require_once __DIR__ . '/movements-helper.php';
require_once __DIR__ . '/document-requests-helper.php';

// One rule for reading a single folder, always from the signed-in account, never from client input.
// full:    administrator, or an office that registered, held, handled or was sent the folder.
// related: a request linked to the folder that this account may already read.
// limited: everyone else.
function smartflow_folder_access(PDO $pdo, array $user, string $documentId): string
{
    if ($user['role'] === 'admin') return 'full';

    $stmt = $pdo->prepare('
        SELECT 1 FROM documents WHERE id = :d1 AND origin_office_id = :o1
        UNION ALL
        SELECT 1 FROM movements WHERE document_id = :d2 AND (office_id = :o2 OR destination_office_id = :o3)
        LIMIT 1
    ');
    $office = (int)$user['office_id'];
    $stmt->execute([':d1' => $documentId, ':o1' => $office, ':d2' => $documentId, ':o2' => $office, ':o3' => $office]);
    if ($stmt->fetchColumn()) return 'full';

    smartflow_ensure_document_requests($pdo);
    [$scope, $params] = smartflow_document_request_read_scope($user, 'related');
    $stmt = $pdo->prepare("SELECT 1 FROM document_requests r
        WHERE r.related_document_id = :id AND r.status <> 'cancelled' AND {$scope} LIMIT 1");
    $stmt->execute([':id' => $documentId] + $params);
    return $stmt->fetchColumn() ? 'related' : 'limited';
}

// For history, exports and QR labels. Call only after the folder is known to exist.
function smartflow_require_full_folder_access(PDO $pdo, int $userId, string $documentId): void
{
    $user = smartflow_require_authenticated_user($pdo, $userId);
    if (smartflow_folder_access($pdo, $user, $documentId) !== 'full') {
        json_response(['success' => false, 'message' => 'This folder belongs to another office.'], 403);
    }
}

// Keeps every key so older clients can still read the answer, and empties everything not listed.
function smartflow_reduce_folder_view(array $document, string $level): array
{
    $keep = ['id', 'title', 'current_status', 'current_office_id', 'current_office_name', 'current_office_code',
        'destination_office_id', 'destination_office_name', 'destination_office_code'];
    if ($level === 'related') array_push($keep, 'last_scanned_at', 'trail_complete', 'linked_requests');
    foreach ($document as $key => $value) {
        if (in_array($key, $keep, true)) continue;
        $document[$key] = is_bool($value) ? false : (is_array($value) && array_is_list($value) ? [] : null);
    }
    return $document;
}
