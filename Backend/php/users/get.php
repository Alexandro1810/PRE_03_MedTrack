<?php
require_once __DIR__ . "/../database.php";
require_admin();

$stmt = db()->query("SELECT id, username, role, EXTRACT(EPOCH FROM created_at)::BIGINT AS created_at FROM users ORDER BY id");
$users = array_map(fn (array $u) => [
    "id" => (int) $u["id"],
    "username" => $u["username"],
    "role" => $u["role"],
    "created_at" => to_int($u["created_at"])
], $stmt->fetchAll());

json_response(["success" => true, "users" => $users]);
