<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
require_admin();

$username = trim($_POST["username"] ?? "");
$password = $_POST["password"] ?? "";
$role = trim($_POST["role"] ?? "User");
if ($username === "" || $password === "") {
    fail("Benutzername und Passwort erforderlich.");
}
if (strlen($password) < 8) {
    fail("Das Passwort muss mindestens 8 Zeichen lang sein.");
}
if (!in_array($role, ["User", "Administrator"], true)) {
    fail("Unbekannte Rolle.");
}

try {
    db()->prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)")
        ->execute([$username, password_hash($password, PASSWORD_DEFAULT), $role]);
} catch (PDOException $e) {
    if ($e->getCode() === "23505") {   // unique_violation
        fail("Benutzername ist bereits vergeben.", 409);
    }
    throw $e;
}

json_response(["success" => true, "message" => "Benutzer wurde erstellt."]);
