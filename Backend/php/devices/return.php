<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
$user = require_login();

$deviceId = int_param($_POST, "device_id") ?? fail("Keine gültige Geräte-ID angegeben.");
$db = db();
$db->beginTransaction();
$stmt = $db->prepare("SELECT name, status FROM devices WHERE id = ? FOR UPDATE");
$stmt->execute([$deviceId]);
$device = $stmt->fetch();
if (!$device) {
    $db->rollBack();
    fail("Gerät nicht gefunden.", 404);
}
if ($device["status"] !== "Ausgeliehen") {
    $db->rollBack();
    fail("{$device["name"]} ist nicht ausgeliehen.", 409);
}

$db->prepare("UPDATE devices SET status = 'Verfügbar', borrowed_by = NULL, borrowed_at = NULL WHERE id = ?")
   ->execute([$deviceId]);
$db->prepare("INSERT INTO device_history (device_id, user_id, action) VALUES (?, ?, 'Zurückgegeben')")
   ->execute([$deviceId, $user["id"]]);
$db->commit();

json_response(["success" => true, "message" => "{$device["name"]} wurde zurückgegeben."]);
