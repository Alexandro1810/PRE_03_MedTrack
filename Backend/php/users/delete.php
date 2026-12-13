<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
$admin = require_admin();

$userId = int_param($_POST, "user_id") ?? fail("Keine gültige Benutzer-ID angegeben.");
if ($userId === (int) $admin["id"]) {
    fail("Du kannst dein eigenes Konto nicht löschen.", 409);
}
$db = db();
$stmt = $db->prepare("SELECT username, role FROM users WHERE id = ?");
$stmt->execute([$userId]);
$user = $stmt->fetch() ?: fail("Benutzer nicht gefunden.", 404);

// Es muss immer mindestens ein Administrator übrig bleiben
if ($user["role"] === "Administrator" && (int) $db->query("SELECT count(*) FROM users WHERE role = 'Administrator'")->fetchColumn() <= 1) {
    fail("Der letzte Administrator kann nicht gelöscht werden.", 409);
}

// Ausgeliehene Geräte bleiben ausgeliehen, borrowed_by wird per ON DELETE SET NULL geleert
$db->prepare("DELETE FROM users WHERE id = ?")->execute([$userId]);

json_response(["success" => true, "message" => "{$user["username"]} wurde gelöscht."]);
