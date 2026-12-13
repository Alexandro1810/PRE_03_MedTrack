<?php
// Eigenes Passwort: POST current_password, new_password – als Administrator für andere: POST user_id, new_password
require_once __DIR__ . "/../database.php";
require_method("POST");
$user = require_login();

$targetId = int_param($_POST, "user_id") ?? (int) $user["id"];
$isOwn = $targetId === (int) $user["id"];
$new = (string) ($_POST["new_password"] ?? "");
if (!$isOwn && $user["role"] !== "Administrator") {
    fail("Keine Berechtigung.", 403);
}
if (strlen($new) < 8) {
    fail("Das neue Passwort muss mindestens 8 Zeichen lang sein.");
}

$db = db();
$stmt = $db->prepare("SELECT username, password_hash FROM users WHERE id = ?");
$stmt->execute([$targetId]);
$target = $stmt->fetch() ?: fail("Benutzer nicht gefunden.", 404);
// Beim eigenen Konto muss das bisherige Passwort bestätigt werden
if ($isOwn && !password_verify((string) ($_POST["current_password"] ?? ""), $target["password_hash"])) {
    fail("Das aktuelle Passwort ist falsch.");
}

$db->prepare("UPDATE users SET password_hash = ? WHERE id = ?")->execute([password_hash($new, PASSWORD_DEFAULT), $targetId]);

json_response([
    "success" => true,
    "message" => $isOwn ? "Dein Passwort wurde geändert." : "Passwort von {$target["username"]} wurde geändert."
]);
