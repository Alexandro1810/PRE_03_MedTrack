<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
require_admin();

$device = device_input($_POST);
try {
    $stmt = db()->prepare("INSERT INTO devices (name, type, tag_id, status) VALUES (?, ?, ?, ?) RETURNING id");
    $stmt->execute([$device["name"], $device["type"], $device["tag_id"], $device["status"]]);
} catch (PDOException $e) {
    if ($e->getCode() === "23505") {   // unique_violation: tag_id ist eindeutig
        fail("Der BLE-Tag {$device["tag_id"]} ist bereits einem anderen Gerät zugeordnet.", 409);
    }
    throw $e;
}

json_response(["success" => true, "id" => (int) $stmt->fetchColumn(), "message" => "{$device["name"]} wurde angelegt."]);
