<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
require_admin();

$deviceId = int_param($_POST, "device_id") ?? fail("Keine gültige Geräte-ID angegeben.");
$db = db();
$stmt = $db->prepare("SELECT name, status FROM devices WHERE id = ?");
$stmt->execute([$deviceId]);
$device = $stmt->fetch() ?: fail("Gerät nicht gefunden.", 404);
if ($device["status"] === "Ausgeliehen") {
    fail("{$device["name"]} ist ausgeliehen und muss zuerst zurückgegeben werden.", 409);
}

// Messwerte, Standortverlauf, Historie und Termine werden per ON DELETE CASCADE mitgelöscht
$db->prepare("DELETE FROM devices WHERE id = ?")->execute([$deviceId]);

json_response(["success" => true, "message" => "{$device["name"]} wurde gelöscht."]);
