<?php
// Notices shown beside the alerts: the same events the phone is told about, kept as a short live list of what still
// needs the person. Read only; nothing here changes a request, a sign-up or a folder.
//   request_new     a request waiting for this person's office to answer
//   request_update  an answer to a request this person made (last 7 days)
//   signup_pending  sign-ups waiting for an administrator
require_once __DIR__ . '/document-requests-helper.php';

function smartflow_alert_notices(PDO $pdo, int $userId): array
{
    smartflow_ensure_document_requests($pdo);
    $stmt = $pdo->prepare('SELECT role, office_id FROM users WHERE id = :id AND is_active = 1 LIMIT 1');
    $stmt->execute([':id' => $userId]);
    $me = $stmt->fetch();
    if (!$me) return [];
    $notices = [];

    $waiting = $pdo->prepare("
        SELECT r.id, r.request_code, r.purpose, r.required_by, r.created_at, o.name AS from_office
        FROM document_requests r
        JOIN offices o ON o.id = r.requester_office_id
        WHERE r.status = 'pending' AND r.handler_office_id = :office AND r.requested_by <> :uid
        ORDER BY r.created_at ASC LIMIT 50
    ");
    $waiting->execute([':office' => (int)$me['office_id'], ':uid' => $userId]);
    foreach ($waiting->fetchAll() as $r) {
        $notices[] = [
            'type' => 'request_new', 'request_id' => (int)$r['id'], 'request_code' => $r['request_code'],
            'title' => $r['request_code'] . ' · A request is waiting for your office',
            'detail' => 'From ' . $r['from_office'] . '. ' . mb_substr(trim((string)$r['purpose']), 0, 120),
            'at' => $r['created_at'],
        ];
    }

    $answered = $pdo->prepare("
        SELECT r.id, r.request_code, r.status,
               COALESCE(r.fulfilled_at, r.reviewed_at) AS answered_at, o.name AS handler_office
        FROM document_requests r
        JOIN offices o ON o.id = r.handler_office_id
        WHERE r.requested_by = :uid AND r.status IN ('approved','rejected','fulfilled')
          AND COALESCE(r.fulfilled_at, r.reviewed_at) >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        ORDER BY answered_at DESC LIMIT 50
    ");
    $answered->execute([':uid' => $userId]);
    $words = ['approved' => 'accepted', 'rejected' => 'declined', 'fulfilled' => 'closed'];
    foreach ($answered->fetchAll() as $r) {
        $notices[] = [
            'type' => 'request_update', 'request_id' => (int)$r['id'], 'request_code' => $r['request_code'],
            'title' => $r['request_code'] . ' · Your request was ' . $words[$r['status']],
            'detail' => $r['handler_office'] . ' ' . $words[$r['status']] . ' your request.',
            'at' => $r['answered_at'],
        ];
    }

    if ($me['role'] === 'admin') {
        try {
            $pending = $pdo->query("SELECT COUNT(*) AS n, MIN(created_at) AS first_at FROM signup_requests WHERE status = 'pending'")->fetch();
        } catch (Throwable $e) {
            $pending = null; // no sign-up table yet: nothing is waiting
        }
        $n = (int)($pending['n'] ?? 0);
        if ($n > 0) {
            $notices[] = [
                'type' => 'signup_pending', 'request_id' => null, 'request_code' => null,
                'title' => $n === 1 ? 'A sign-up is waiting for approval' : $n . ' sign-ups are waiting for approval',
                'detail' => 'Open Users to approve or decline.',
                'at' => $pending['first_at'],
            ];
        }
    }
    usort($notices, static fn ($a, $b) => strcmp((string)$b['at'], (string)$a['at']));
    return $notices;
}
