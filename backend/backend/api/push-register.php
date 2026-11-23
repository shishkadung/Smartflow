<?php
// POST: this phone wants notifications for the signed-in user. DELETE or {"remove":true}: stop them (sign-out).
require __DIR__ . '/config.php';
require_once __DIR__ . '/movements-helper.php';
require_once __DIR__ . '/push-helper.php';

if (!in_array($_SERVER['REQUEST_METHOD'], ['POST', 'DELETE'], true)) json_response(['success' => false, 'message' => 'Method not allowed'], 405);
$user = smartflow_require_authenticated_user($pdo, require_user_id());
$body = get_json_body();
$token = trim((string)($body['token'] ?? ''));
$remove = $_SERVER['REQUEST_METHOD'] === 'DELETE' || ($body['remove'] ?? false) === true;
if ($token === '' || strlen($token) > SMARTFLOW_PUSH_TOKEN_MAX || !preg_match('/^[A-Za-z0-9_:\-\.]+$/', $token)) {
    json_response(['success' => false, 'message' => 'Notification token is missing or not valid.'], 400);
}
if ($remove) {
    smartflow_push_forget_device($pdo, (int)$user['id'], $token);
    json_response(['success' => true, 'message' => 'Notifications are off on this phone.']);
}
$platform = ($body['platform'] ?? 'android') === 'android' ? 'android' : 'other';
smartflow_push_register_device($pdo, (int)$user['id'], $token, $platform);
json_response(['success' => true, 'message' => 'Notifications are on for this phone.']);
