<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
require_admin();

$deviceId = int_param($_POST, "device_id") ?? fail("Keine gültige Geräte-ID angegeben.");
$device = device_input($_POST);
$db = db();
$stmt = $db->prepare("SELECT status FROM devices WHERE id = ?");
$stmt->execute([$deviceId]);
$current = $stmt->fetchColumn();
if ($current === false) {
    fail("Gerät nicht gefunden.", 404);
}

// Ein ausgeliehenes Gerät behält seinen Status, bis es zurückgegeben wird
$status = $current === "Ausgeliehen" ? "Ausgeliehen" : $device["status"];
try {
    $db->prepare("UPDATE devices SET name = ?, type = ?, tag_id = ?, status = ? WHERE id = ?")
       ->execute([$device["name"], $device["type"], $device["tag_id"], $status, $deviceId]);
} catch (PDOException $e) {
    if ($e->getCode() === "23505") {
        fail("Der BLE-Tag {$device["tag_id"]} ist bereits einem anderen Gerät zugeordnet.", 409);
    }
    throw $e;
}

json_response(["success" => true, "message" => "{$device["name"]} wurde gespeichert."]);
