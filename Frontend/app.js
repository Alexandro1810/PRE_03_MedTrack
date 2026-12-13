"use strict";

// MedTrack – Frontend: lädt Geräte und Sensoren aus der PHP-API und zeigt sie live am Lageplan.

// ===== Konfiguration =====
const API_BASE = "api";
const REFRESH_INTERVAL = 3000;    // ms – Geräte und Sensoren neu laden
const HISTORY_INTERVAL = 15000;   // ms – Ausleih-Verlauf neu laden
const TRAIL_MINUTES = 10;         // Standortverlauf: so weit zurück wird der Weg gezeichnet
const VIEWS = ["home", "geraete", "kalender", "einstellungen"];
const STATUS_TONES = { "Verfügbar": "ok", "Ausgeliehen": "warn", "Wartung": "danger" };
const APPOINTMENT_TONES = { "Wartung": "danger", "Ausleihe": "warn", "Sonstiges": "primary" };
const FILTERS = {
    all: () => true,
    available: (device) => device.status === "Verfügbar",
    borrowed: (device) => device.status === "Ausgeliehen",
    nosignal: (device) => !device.online
};
const TIME_UNITS = [
    [86400, "Tag", "Tagen", "d"], [3600, "Stunde", "Stunden", "h"],
    [60, "Minute", "Minuten", "min"], [1, "Sekunde", "Sekunden", "s"]
];
let SCALE = 100;   // SVG-Einheiten pro Meter, buildMap() passt ihn an die Raumgröße an

// ===== Zustand =====
const state = {
    user: null, room: null, sensors: [], devices: [], selectedId: null, users: [], appointments: [],
    filter: "all", search: "", deviceSearch: "", view: "home", editDeviceId: null,
    fetchedAt: 0, serverError: false, loading: false, timers: [],
    listKey: "", mapKey: "", tableKey: "",   // verhindern unnötiges Neuzeichnen
    locate: { id: null, until: 0 },
    trail: { on: false, deviceId: null, points: [] },
    calendarMonth: null,   // erster Tag des angezeigten Monats
    calendarDay: null      // ausgewählter Tag ("JJJJ-MM-TT"), null = anstehende Termine
};

// ===== Hilfsfunktionen =====
const $ = (id) => document.getElementById(id);
const dateTime = (options) => new Intl.DateTimeFormat("de-AT", options);
const numberFormat = new Intl.NumberFormat("de-AT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const timeFormat = dateTime({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
const clockFormat = dateTime({ hour: "2-digit", minute: "2-digit" });
const dateFormat = dateTime({ day: "2-digit", month: "2-digit", year: "numeric" });
const dateTimeFormat = dateTime({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const fullDateTimeFormat = dateTime({ weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const monthFormat = dateTime({ month: "long", year: "numeric" });

class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

async function api(path, options = {}) {
    let response;
    try {
        response = await fetch(`${API_BASE}/${path}`, { credentials: "same-origin", ...options });
    } catch {
        throw new ApiError("Server nicht erreichbar. Läuft das Backend (docker compose up)?", 0);
    }
    const data = await response.json().catch(() => null);   // z. B. PHP-Fehlerseite statt JSON
    // Sitzung abgelaufen, während die App offen war
    if (response.status === 401 && state.user && !path.startsWith("auth/")) {
        showLogin("Sitzung abgelaufen – bitte erneut anmelden.");
    }
    if (!response.ok || !data || data.success === false) {
        throw new ApiError(data?.message || `Serverfehler (HTTP ${response.status}).`, response.status);
    }
    return data;
}

const post = (path, params) => api(path, { method: "POST", body: new URLSearchParams(params) });

function escapeHtml(value) {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, (c) => entities[c]);
}

// Sekunden seit der letzten Erkennung – zählt zwischen zwei Abfragen weiter
function secondsAgo(item) {
    return item.seconds_ago == null ? null : item.seconds_ago + Math.round((Date.now() - state.fetchedAt) / 1000);
}

function timeAgo(seconds, short = false) {
    if (seconds == null) return short ? "nie" : "noch nie";
    if (seconds < 5) return "gerade eben";
    for (const [size, one, many, abbr] of TIME_UNITS) {
        if (seconds >= size) {
            const n = Math.floor(seconds / size);
            return short ? `vor ${n} ${abbr}` : `vor ${n} ${n === 1 ? one : many}`;
        }
    }
}

const statusInfo = (device) => ({ tone: STATUS_TONES[device.status] || "off", label: device.status || "Unbekannt" });
const statusHtml = (device) => `<span class="status ${statusInfo(device).tone}">${escapeHtml(statusInfo(device).label)}</span>`;
const selectedDevice = () => state.devices.find((device) => device.id === state.selectedId) || null;
const isAdmin = () => state.user?.role === "Administrator";

// Datum in Ortszeit als "JJJJ-MM-TT" (für Kalender und Datumsfelder)
function dayKey(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function maintenanceText(epoch, withOverdue = true) {
    if (epoch == null) return null;
    const date = new Date(epoch * 1000);
    return dateFormat.format(date) + (withOverdue && date < new Date() ? " – überfällig" : "");
}

function matchesSearch(device, query) {
    query = query.trim().toLowerCase();
    return !query || [device.name, device.type, device.tag_id].some((value) => (value || "").toLowerCase().includes(query));
}

function showMessage(id, message, tone = "") {
    $(id).textContent = message;
    $(id).className = `message ${tone}`;
}

// ===== Login / Logout =====
async function login(event) {
    event.preventDefault();
    const button = $("loginButton");
    $("loginError").textContent = "";
    button.disabled = true;
    button.textContent = "Anmelden …";
    try {
        const data = await post("auth/login.php", { username: $("username").value.trim(), password: $("password").value });
        state.user = data.user;
        $("password").value = "";
        showApp();
    } catch (err) {
        $("loginError").textContent = err.status === 401 ? "Benutzername oder Passwort ist falsch." : err.message;
    } finally {
        button.disabled = false;
        button.textContent = "Anmelden";
    }
}

async function logout() {
    await api("auth/logout.php", { method: "POST" }).catch((err) => console.error("Logout-Fehler:", err));
    showLogin();
}

async function checkLogin() {
    try {
        state.user = (await api("auth/me.php")).user;
        showApp();
    } catch (err) {
        showLogin(err.status === 401 ? "" : err.message);   // 401 = nicht eingeloggt, sonst Serverproblem
    }
}

function showLogin(message = "") {
    stopTimers();
    state.user = null;
    $("app").hidden = true;
    $("loginScreen").hidden = false;
    $("loginError").textContent = message;
    $("username").focus();
}

function showApp() {
    const { username, role } = state.user;
    $("loginScreen").hidden = true;
    $("app").hidden = false;
    $("userName").textContent = username;
    $("userRole").textContent = role;
    $("accountName").textContent = username;
    $("accountRole").textContent = role;
    // Verwaltungsfunktionen nur für Administratoren
    document.querySelectorAll("[data-admin]").forEach((element) => { element.hidden = !isAdmin(); });
    state.tableKey = "";
    stopTimers();
    showView(location.hash.slice(1));
    refresh();
    loadHistory();
    state.timers = [setInterval(refresh, REFRESH_INTERVAL), setInterval(loadHistory, HISTORY_INTERVAL), setInterval(tick, 1000)];
}

function stopTimers() {
    state.timers.forEach(clearInterval);
    state.timers = [];
}

// ===== Daten laden =====
async function refresh() {
    if (state.loading) return;
    state.loading = true;
    try {
        const [deviceData, sensorData] = await Promise.all([api("devices/get.php"), api("sensors/get.php")]);
        state.devices = deviceData.devices;
        state.sensors = sensorData.sensors;
        state.room = sensorData.room;
        state.fetchedAt = Date.now();
        state.serverError = false;
        // ohne Auswahl: erstes Gerät mit Signal, sonst das erste in der Liste
        if (!selectedDevice()) state.selectedId = (state.devices.find((d) => d.online) ?? state.devices[0])?.id ?? null;
        if (state.trail.on) await loadTrail();
        render();
        $("lastUpdate").textContent = timeFormat.format(new Date());
    } catch (err) {
        if (err.status !== 401) {
            console.error("Aktualisierung fehlgeschlagen:", err);
            state.serverError = true;
            renderSystemStatus();
        }
    } finally {
        state.loading = false;
    }
}

async function loadHistory() {
    try {
        renderHistory((await api("devices/history.php")).history);
    } catch (err) {
        if (err.status !== 401) {
            $("historyBody").innerHTML = `<tr><td colspan="4" class="empty">Verlauf konnte nicht geladen werden.</td></tr>`;
        }
    }
}

// ===== Darstellung =====
function render() {
    if (!state.room) return;
    renderSystemStatus();
    renderKpis();
    renderList();
    renderDetails();
    renderMap();
    renderDeviceTable();
}

function renderSystemStatus() {
    const total = state.sensors.length;
    const online = state.sensors.filter((sensor) => sensor.online).length;
    const [tone, label] = state.serverError ? ["danger", "Server nicht erreichbar"]
        : total === 0 ? ["off", "Keine Sensoren"]
        : [online === total ? "ok" : online === 0 ? "danger" : "warn", `Sensoren: ${online}/${total} online`];
    $("systemStatus").className = `sensor-status ${tone}`;
    $("systemStatus").textContent = label;
    $("systemStatus").title = state.sensors
        .map((s) => `${s.name}: ${s.online ? "online" : "offline"} (zuletzt ${timeAgo(secondsAgo(s))})`).join("\n");
    if (state.room) {
        $("roomName").textContent = `– ${state.room.station}, ${state.room.name}`;
        $("roomSize").textContent = `${formatLength(state.room.width)} × ${formatLength(state.room.height)}`;
    }
}

function renderKpis() {
    $("kpiTotal").textContent = state.devices.length;
    $("kpiAvailable").textContent = state.devices.filter(FILTERS.available).length;
    $("kpiBorrowed").textContent = state.devices.filter(FILTERS.borrowed).length;
    $("kpiNoSignal").textContent = state.devices.filter(FILTERS.nosignal).length;
}

function renderList() {
    const devices = state.devices.filter(FILTERS[state.filter]).filter((device) => matchesSearch(device, state.search));
    $("listCount").textContent = `${devices.length} von ${state.devices.length}`;
    // Liste nur neu aufbauen, wenn sich etwas Sichtbares geändert hat (sonst flackert sie alle 3 s)
    const key = JSON.stringify([state.selectedId, devices.map((d) => [d.id, d.name, d.type, d.tag_id, d.status, d.online])]);
    if (key === state.listKey) return;
    state.listKey = key;
    $("deviceList").innerHTML = devices.length === 0 ? `<li class="empty">Keine Geräte gefunden.</li>` : devices.map((d) => `
        <li><button type="button" class="device-item${d.id === state.selectedId ? " selected" : ""}" data-id="${d.id}">
            <strong>${escapeHtml(d.name)}</strong>${statusHtml(d)}
            <span class="muted">${escapeHtml(d.type)}${d.tag_id ? ` · ${escapeHtml(d.tag_id)}` : ""}</span>
            <span class="muted${d.online ? "" : " stale"}" data-seen="${d.id}">${timeAgo(secondsAgo(d), true)}</span>
        </button></li>`).join("");
}

function renderDetails() {
    const device = selectedDevice();
    $("detailEmpty").hidden = Boolean(device);
    $("detailBody").hidden = !device;
    if (!device) return;
    const located = device.x != null && device.y != null;
    const borrowed = device.status === "Ausgeliehen";
    const next = maintenanceText(device.next_maintenance);
    $("dName").textContent = device.name;
    $("dStatus").innerHTML = statusHtml(device);
    $("dType").textContent = device.type + (device.tag_id ? ` · Tag ${device.tag_id}` : "");
    $("dLocation").textContent = located ? `${state.room.station}, ${state.room.name}` : "noch nicht geortet";
    $("dPosition").textContent = located ? `x ${formatLength(device.x)}, y ${formatLength(device.y)}` : "–";
    $("dSeen").textContent = timeAgo(secondsAgo(device));
    $("dSeen").classList.toggle("stale", !device.online);
    $("dAvailable").textContent = device.status === "Verfügbar" ? "Ja" : "Nein";
    $("dBorrowedRow").hidden = !borrowed;
    $("dBorrowed").textContent = (device.borrowed_by || "unbekannt")
        + (device.borrowed_at ? `, seit ${dateTimeFormat.format(new Date(device.borrowed_at * 1000))}` : "");
    $("dNextMaintenance").textContent = next || "keine geplant";
    $("dNextMaintenance").classList.toggle("stale", Boolean(next?.includes("überfällig")));
    $("dLastMaintenance").textContent = maintenanceText(device.last_maintenance, false) || "–";
    // Signal: gemessener RSSI und daraus berechneter Abstand zu A, B, C
    $("signal").classList.toggle("stale", !device.online);
    $("signalState").textContent = device.online ? "(aktuell)" : "(kein Signal – letzte Werte)";
    for (const s of ["a", "b", "c"]) {
        const rssi = device[`rssi_${s}`];
        const distance = device[`distance_${s}`];
        $(`vRssi${s.toUpperCase()}`).textContent = rssi == null ? "–" : `${Math.round(rssi)} dBm`;
        $(`vDist${s.toUpperCase()}`).textContent = formatLength(distance);
    }
    $("borrowButton").disabled = device.status === "Wartung";
    $("borrowButton").textContent = { "Ausgeliehen": "Zurückgeben", "Wartung": "In Wartung" }[device.status] || "Ausleihen";
    $("locateButton").disabled = !located;
}

// ===== Lageplan =====
// Kleine Testaufbauten (unter 2 m) werden in Zentimetern beschriftet, Räume in Metern
function lengthUnit() {
    return Math.max(state.room.width, state.room.height) < 2 ? { name: "cm", factor: 100 } : { name: "m", factor: 1 };
}

function formatLength(meters) {
    if (meters == null) return "–";
    return lengthUnit().factor === 100 ? `${Math.round(meters * 100)} cm` : `${numberFormat.format(meters)} m`;
}

// Raum-Koordinaten (Meter, y nach oben) -> SVG-Koordinaten (y nach unten)
const toSvg = (x, y) => [x * SCALE, (state.room.height - y) * SCALE];

function buildMap() {
    const { width, height } = state.room;
    if (`${width}x${height}` === state.mapKey) return;
    state.mapKey = `${width}x${height}`;
    // Maßstab so, dass der Plan immer gleich groß wirkt – egal ob 12-m-Raum oder 40-cm-Testaufbau
    const size = Math.max(width, height);
    SCALE = 1200 / size;
    // Rasterabstand: kleinster runder Wert, der höchstens 12 Linien ergibt
    const step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((s) => size / s <= 12) ?? 10;
    const unit = lengthUnit();
    const tickFormat = new Intl.NumberFormat("de-AT", { maximumFractionDigits: 2 });
    const tick = (meters) => tickFormat.format(meters * unit.factor);
    const W = width * SCALE;
    const H = height * SCALE;
    let lines = "";
    for (let i = 1; i * step < width - 1e-9; i++) {
        lines += `<line class="fp-grid" x1="${i * step * SCALE}" y1="0" x2="${i * step * SCALE}" y2="${H}"/>`;
    }
    for (let i = 1; i * step < height - 1e-9; i++) {
        lines += `<line class="fp-grid" x1="0" y1="${H - i * step * SCALE}" x2="${W}" y2="${H - i * step * SCALE}"/>`;
    }
    for (let i = 0; i * step <= width + 1e-9; i += 2) {
        lines += `<text class="fp-tick" x="${i * step * SCALE}" y="${H + 70}" text-anchor="middle">${tick(i * step)}</text>`;
    }
    for (let i = 0; i * step <= height + 1e-9; i += 2) {
        lines += `<text class="fp-tick" x="-52" y="${H - i * step * SCALE}" text-anchor="end" dominant-baseline="central">${tick(i * step)}</text>`;
    }
    const svg = $("floorplan");
    svg.setAttribute("viewBox", `-140 -70 ${W + 210} ${H + 190}`);
    svg.innerHTML = `
        <rect class="fp-floor" width="${W}" height="${H}"/>
        ${lines}
        <clipPath id="roomClip"><rect width="${W}" height="${H}"/></clipPath>
        <g id="fpRanges" clip-path="url(#roomClip)"></g>
        <rect class="fp-wall" width="${W}" height="${H}"/>
        <text class="fp-axis" x="${W}" y="${H + 112}" text-anchor="end">x [${unit.name}]</text>
        <text class="fp-axis" x="-52" y="-30" text-anchor="end">y [${unit.name}]</text>
        <g id="fpTrail"></g><g id="fpSensors"></g><g id="fpDevices"></g>`;
}

function renderMap() {
    buildMap();
    renderSensors();
    renderRanges();
    renderTrail();
    renderMarkers();
}

function renderSensors() {
    $("fpSensors").innerHTML = state.sensors.map((s) => {
        const [x, y] = toSvg(s.x, s.y);
        return `<g class="fp-sensor${s.online ? "" : " offline"}" transform="translate(${x} ${y})">
            <title>${escapeHtml(s.name)} – ${s.online ? "online" : "offline"}</title>
            <rect x="-26" y="-26" width="52" height="52"/><text>${escapeHtml(s.id)}</text></g>`;
    }).join("");
}

// Messradien: Kreis mit dem berechneten Abstand um jeden Sensor (Grundlage der Trilateration)
function renderRanges() {
    const device = selectedDevice();
    $("fpRanges").innerHTML = !device?.online ? "" : state.sensors.map((s) => {
        const distance = device[`distance_${s.id.toLowerCase()}`];
        const [cx, cy] = toSvg(s.x, s.y);
        return distance == null ? "" : `<circle class="fp-range ${s.id.toLowerCase()}" cx="${cx}" cy="${cy}" r="${distance * SCALE}"/>`;
    }).join("");
}

function renderMarkers() {
    const locating = Date.now() < state.locate.until ? state.locate.id : null;
    // ausgewähltes Gerät zuletzt zeichnen, damit es oben liegt
    const devices = state.devices.filter((d) => d.x != null && d.y != null)
        .sort((a, b) => (a.id === state.selectedId) - (b.id === state.selectedId));
    $("fpDevices").innerHTML = devices.map((d) => {
        const [x, y] = toSvg(d.x, d.y);
        const classes = ["marker", statusInfo(d).tone, d.online ? "" : "offline",
            d.id === state.selectedId ? "selected" : "", d.id === locating ? "locating" : ""].join(" ");
        return `<g class="${classes}" data-id="${d.id}" transform="translate(${x} ${y})" tabindex="0" role="button" aria-label="${escapeHtml(d.name)}">
            <circle r="22"/><text y="58">${escapeHtml(d.name)}</text></g>`;
    }).join("");
}

async function loadTrail() {
    const device = selectedDevice();
    if (!device) {
        state.trail.points = [];
        return;
    }
    try {
        const data = await api(`devices/positions.php?device_id=${device.id}&minutes=${TRAIL_MINUTES}`);
        state.trail.deviceId = device.id;
        state.trail.points = data.positions;
    } catch (err) {
        console.error("Standortverlauf konnte nicht geladen werden:", err);
    }
}

function renderTrail() {
    const { on, deviceId, points } = state.trail;
    $("trailButton").setAttribute("aria-pressed", String(on));
    if (!on || deviceId !== state.selectedId || points.length < 2) {
        $("fpTrail").innerHTML = "";
        return;
    }
    const [sx, sy] = toSvg(points[0].x, points[0].y);
    $("fpTrail").innerHTML = `
        <polyline class="fp-trail" points="${points.map((p) => toSvg(p.x, p.y).join(",")).join(" ")}"/>
        <circle class="fp-trail-start" cx="${sx}" cy="${sy}" r="9"><title>Beginn: ${clockFormat.format(new Date(points[0].t * 1000))}</title></circle>`;
}

async function toggleTrail() {
    state.trail.on = !state.trail.on;
    if (state.trail.on) await loadTrail();
    renderTrail();
}

function renderHistory(entries) {
    const tones = { "Ausgeliehen": "warn", "Zurückgegeben": "ok" };
    $("historyBody").innerHTML = entries.length === 0
        ? `<tr><td colspan="4" class="empty">Noch keine Aktivitäten.</td></tr>`
        : entries.map((entry) => `<tr>
            <td>${dateTimeFormat.format(new Date(entry.created_at * 1000))}</td>
            <td>${escapeHtml(entry.device_name)}</td>
            <td class="status ${tones[entry.action] || "off"}">${escapeHtml(entry.action)}</td>
            <td>${escapeHtml(entry.username || "–")}</td>
        </tr>`).join("");
}

// läuft jede Sekunde: "vor X Sekunden" weiterzählen
function tick() {
    document.querySelectorAll("[data-seen]").forEach((element) => {
        const device = state.devices.find((d) => d.id === Number(element.dataset.seen));
        if (device) element.textContent = timeAgo(secondsAgo(device), true);
    });
    const device = selectedDevice();
    if (device) $("dSeen").textContent = timeAgo(secondsAgo(device));
}

// ===== Aktionen =====
function selectDevice(id) {
    if (id === state.selectedId) return;
    state.selectedId = id;
    showMessage("actionMessage", "");
    render();
    if (state.trail.on) loadTrail().then(renderTrail);
}

async function borrowOrReturn(device, messageId) {
    try {
        const result = await post(`devices/${device.status === "Ausgeliehen" ? "return" : "borrow"}.php`, { device_id: device.id });
        showMessage(messageId, result.message, "ok");
        await refresh();
        loadHistory();
    } catch (err) {
        showMessage(messageId, err.message, "error");
    }
}

async function toggleBorrow() {
    const device = selectedDevice();
    if (!device) return;
    $("borrowButton").disabled = true;
    await borrowOrReturn(device, "actionMessage");
    $("borrowButton").disabled = selectedDevice()?.status === "Wartung";
}

function locateSelected() {
    const device = selectedDevice();
    if (!device || device.x == null) return;
    state.locate = { id: device.id, until: Date.now() + 2700 };
    renderMarkers();
    $("mapCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
    setTimeout(renderMarkers, 2800);
}

// ===== Navigation (Home, Geräte, Kalender, Einstellungen) =====
function showView(name) {
    const view = VIEWS.includes(name) ? name : "home";
    state.view = view;
    VIEWS.forEach((v) => { $(`view-${v}`).hidden = v !== view; });
    document.querySelectorAll(".mainnav a").forEach((link) => {
        if (link.dataset.view === view) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    });
    if (location.hash.slice(1) !== view) history.replaceState(null, "", `#${view}`);
    if (view === "geraete") {
        state.tableKey = "";
        renderDeviceTable();
    } else if (view === "kalender") {
        loadAppointments();
    } else if (view === "einstellungen" && isAdmin()) {
        loadUsers();
    }
    window.scrollTo({ top: 0 });
}

// ===== Geräteverwaltung =====
function renderDeviceTable() {
    if (state.view !== "geraete") return;
    const devices = state.devices.filter((device) => matchesSearch(device, state.deviceSearch));
    $("deviceTableCount").textContent = `${devices.length} von ${state.devices.length} Geräten`;
    // nur neu aufbauen, wenn sich etwas Sichtbares geändert hat ("zuletzt erkannt" zählt tick() weiter)
    const key = JSON.stringify(devices.map((d) => [
        d.id, d.name, d.type, d.tag_id, d.status, d.online, d.borrowed_by,
        d.x == null ? null : Math.round(d.x * 100), d.y == null ? null : Math.round(d.y * 100), d.next_maintenance
    ]));
    if (key === state.tableKey) return;
    state.tableKey = key;
    if (devices.length === 0) {
        $("deviceTableBody").innerHTML = `<tr><td colspan="7" class="empty">${state.devices.length ? "Keine Geräte gefunden." : "Noch keine Geräte angelegt."}</td></tr>`;
        return;
    }
    $("deviceTableBody").innerHTML = devices.map((d) => {
        const located = d.x != null && d.y != null;
        const next = maintenanceText(d.next_maintenance);
        return `<tr>
            <td><strong>${escapeHtml(d.name)}</strong><br><span class="muted">${escapeHtml(d.type)}</span></td>
            <td class="mono">${escapeHtml(d.tag_id || "–")}</td>
            <td>${statusHtml(d)}${d.status === "Ausgeliehen" ? `<br><span class="muted">${escapeHtml(d.borrowed_by || "unbekannt")}</span>` : ""}</td>
            <td>${located ? `${formatLength(d.x)}, ${formatLength(d.y)}` : `<span class="muted">nicht geortet</span>`}</td>
            <td class="${d.online ? "" : "stale"}" data-seen="${d.id}">${timeAgo(secondsAgo(d), true)}</td>
            <td class="${next?.includes("überfällig") ? "overdue" : ""}">${escapeHtml(next || "–")}</td>
            <td class="actions">
                <button type="button" class="link" data-action="borrow" data-id="${d.id}" ${d.status === "Wartung" ? "disabled" : ""}>${d.status === "Ausgeliehen" ? "Zurückgeben" : "Ausleihen"}</button>
                <button type="button" class="link" data-action="locate" data-id="${d.id}" ${located ? "" : "disabled"}>Auf Plan</button>
                <button type="button" class="link" data-action="appointment" data-id="${d.id}">Termin</button>
                ${isAdmin() ? `<button type="button" class="link" data-action="edit" data-id="${d.id}">Bearbeiten</button>
                <button type="button" class="link danger" data-action="delete" data-id="${d.id}">Löschen</button>` : ""}
            </td>
        </tr>`;
    }).join("");
}

async function handleDeviceAction(action, device) {
    if (action === "borrow") {
        await borrowOrReturn(device, "devicesMessage");
    } else if (action === "locate") {
        state.selectedId = device.id;
        showView("home");
        render();
        locateSelected();
    } else if (action === "appointment") {
        openAppointmentDialog({ deviceId: device.id });
    } else if (action === "edit") {
        openDeviceDialog(device);
    } else if (action === "delete" && confirm(`${device.name} wirklich löschen?\n\nDabei werden auch Standortverlauf, Ausleih-Historie und Termine des Geräts gelöscht.`)) {
        try {
            const result = await post("devices/delete.php", { device_id: device.id });
            showMessage("devicesMessage", result.message, "ok");
            if (state.selectedId === device.id) state.selectedId = null;
            await refresh();
            loadHistory();
        } catch (err) {
            showMessage("devicesMessage", err.message, "error");
        }
    }
}

function openDeviceDialog(device = null) {
    const borrowed = device?.status === "Ausgeliehen";
    state.editDeviceId = device?.id ?? null;
    $("deviceDialogTitle").textContent = device ? `${device.name} bearbeiten` : "Gerät hinzufügen";
    $("fName").value = device?.name ?? "";
    $("fType").value = device?.type ?? "";
    $("fTag").value = device?.tag_id ?? "";
    $("fStatus").value = device?.status === "Wartung" ? "Wartung" : "Verfügbar";
    $("fStatus").disabled = borrowed;   // Status ändert sich bei ausgeliehenen Geräten erst bei der Rückgabe
    $("fStatusHint").hidden = !borrowed;
    $("deviceFormError").textContent = "";
    $("deviceDialog").showModal();
    $("fName").focus();
}

async function saveDevice(event) {
    event.preventDefault();
    const editing = state.editDeviceId !== null;
    const params = { name: $("fName").value.trim(), type: $("fType").value.trim(), tag_id: $("fTag").value.trim(), status: $("fStatus").value };
    if (editing) params.device_id = state.editDeviceId;
    try {
        const result = await post(`devices/${editing ? "update" : "create"}.php`, params);
        $("deviceDialog").close();
        showMessage("devicesMessage", result.message, "ok");
        if (!editing && result.id) state.selectedId = result.id;
        await refresh();
    } catch (err) {
        $("deviceFormError").textContent = err.message;
    }
}

// ===== Kalender (Wartungen, Ausleihen, Sonstiges) =====
async function loadAppointments() {
    try {
        state.appointments = (await api("appointments/get.php")).appointments;
    } catch (err) {
        if (err.status !== 401) showMessage("calendarMessage", `Termine konnten nicht geladen werden: ${err.message}`, "error");
    }
    renderCalendar();
    renderAgenda();
}

const appointmentDate = (appointment) => new Date(appointment.starts_at * 1000);
const appointmentTone = (appointment) => appointment.status === "Erledigt" ? "off" : APPOINTMENT_TONES[appointment.type];

function renderCalendar() {
    if (!state.calendarMonth) {
        const now = new Date();
        state.calendarMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    }
    const month = state.calendarMonth;
    $("calendarTitle").textContent = monthFormat.format(month);
    // Raster: 6 Wochen ab dem Montag vor (oder am) Monatsersten
    const start = new Date(month);
    start.setDate(1 - ((month.getDay() + 6) % 7));
    const today = dayKey(new Date());
    const cells = [];
    for (let i = 0; i < 42; i++) {
        const date = new Date(start);
        date.setDate(start.getDate() + i);
        const key = dayKey(date);
        const items = state.appointments.filter((a) => dayKey(appointmentDate(a)) === key);
        const classes = ["day", date.getMonth() !== month.getMonth() && "outside", key === today && "today", key === state.calendarDay && "selected"];
        cells.push(`<button type="button" class="${classes.filter(Boolean).join(" ")}" data-day="${key}" aria-label="${dateFormat.format(date)}, ${items.length} Termin(e)">
            <span class="date">${date.getDate()}</span>
            ${items.slice(0, 3).map((a) => `<span class="entry ${appointmentTone(a)}" title="${escapeHtml(`${a.type}: ${a.device_name}${a.note ? ` – ${a.note}` : ""}`)}">${clockFormat.format(appointmentDate(a))} ${escapeHtml(a.device_name)}</span>`).join("")}
            ${items.length > 3 ? `<span class="muted small">+${items.length - 3} weitere</span>` : ""}
        </button>`);
    }
    $("calendarGrid").innerHTML = cells.join("");
}

function renderAgenda() {
    const now = new Date();
    let items;
    if (state.calendarDay) {
        items = state.appointments.filter((a) => dayKey(appointmentDate(a)) === state.calendarDay);
        const [y, m, d] = state.calendarDay.split("-").map(Number);
        $("agendaTitle").textContent = `Termine am ${dateFormat.format(new Date(y, m - 1, d))}`;
    } else {
        // alle offenen Termine nach Datum – überfällige stehen dadurch oben
        items = state.appointments.filter((a) => a.status === "Geplant").slice(0, 25);
        $("agendaTitle").textContent = "Anstehende Termine";
    }
    $("agendaAll").hidden = !state.calendarDay;
    if (items.length === 0) {
        $("agendaList").innerHTML = `<li class="empty">${state.calendarDay ? "Keine Termine an diesem Tag." : "Keine anstehenden Termine."}</li>`;
        return;
    }
    $("agendaList").innerHTML = items.map((a) => {
        const date = appointmentDate(a);
        const done = a.status === "Erledigt";
        return `<li class="${done ? "done" : ""}">
            <span class="entry ${appointmentTone(a)}">${fullDateTimeFormat.format(date)}</span>
            ${!done && date < now ? `<span class="overdue">überfällig</span>` : ""}${done ? " (erledigt)" : ""}
            <p><strong>${escapeHtml(a.type)}</strong> – ${escapeHtml(a.device_name)}</p>
            ${a.note ? `<p class="muted">${escapeHtml(a.note)}</p>` : ""}
            <p class="muted small">eingetragen von ${escapeHtml(a.created_by || "–")}</p>
            ${a.can_edit ? `<p>
                <button type="button" class="link" data-action="toggle" data-id="${a.id}" data-status="${done ? "Geplant" : "Erledigt"}">${done ? "Wieder öffnen" : "Erledigt"}</button>
                <button type="button" class="link danger" data-action="delete" data-id="${a.id}">Löschen</button>
            </p>` : ""}
        </li>`;
    }).join("");
}

function openAppointmentDialog({ deviceId = null, day = null } = {}) {
    if (state.devices.length === 0) {
        showMessage("calendarMessage", "Bitte zuerst unter „Geräte“ ein Gerät anlegen.", "error");
        return;
    }
    $("aDevice").innerHTML = state.devices.map((d) => `<option value="${d.id}">${escapeHtml(d.name)} (${escapeHtml(d.type)})</option>`).join("");
    $("aDevice").value = String(deviceId ?? state.selectedId ?? state.devices[0].id);
    $("aType").value = "Wartung";
    $("aDate").value = day || state.calendarDay || dayKey(new Date());
    $("aTime").value = "08:00";
    $("aNote").value = "";
    $("appointmentFormError").textContent = "";
    $("appointmentDialog").showModal();
}

async function saveAppointment(event) {
    event.preventDefault();
    const date = $("aDate").value;
    const time = $("aTime").value;
    if (!date || !time) {
        $("appointmentFormError").textContent = "Bitte Datum und Uhrzeit angeben.";
        return;
    }
    // Datum und Uhrzeit sind Ortszeit -> als ISO-Zeitpunkt (UTC) ans Backend
    const startsAt = new Date(`${date}T${time}`);
    try {
        const result = await post("appointments/create.php", {
            device_id: $("aDevice").value, type: $("aType").value, starts_at: startsAt.toISOString(), note: $("aNote").value.trim()
        });
        $("appointmentDialog").close();
        showMessage("calendarMessage", result.message, "ok");
        showMessage("devicesMessage", result.message, "ok");
        state.calendarMonth = new Date(startsAt.getFullYear(), startsAt.getMonth(), 1);   // zum Monat des Termins springen
        await Promise.all([loadAppointments(), refresh()]);
    } catch (err) {
        $("appointmentFormError").textContent = err.message;
    }
}

async function handleAppointmentAction(action, id, status) {
    if (action === "delete" && !confirm("Termin wirklich löschen?")) return;
    try {
        const result = action === "delete"
            ? await post("appointments/delete.php", { appointment_id: id })
            : await post("appointments/update.php", { appointment_id: id, status });
        showMessage("calendarMessage", result.message, "ok");
        await Promise.all([loadAppointments(), refresh()]);
    } catch (err) {
        showMessage("calendarMessage", err.message, "error");
    }
}

function changeMonth(delta) {
    const month = delta === 0 ? new Date() : state.calendarMonth;
    state.calendarMonth = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    renderCalendar();
}

// ===== Einstellungen (eigenes Konto, Benutzerverwaltung) =====
async function changePassword(event) {
    event.preventDefault();
    if ($("pwNew").value !== $("pwRepeat").value) {
        showMessage("passwordMessage", "Die neuen Passwörter stimmen nicht überein.", "error");
        return;
    }
    try {
        const result = await post("users/password.php", { current_password: $("pwCurrent").value, new_password: $("pwNew").value });
        $("passwordForm").reset();
        showMessage("passwordMessage", result.message, "ok");
    } catch (err) {
        showMessage("passwordMessage", err.message, "error");
    }
}

async function loadUsers() {
    try {
        state.users = (await api("users/get.php")).users;
        renderUsers();
    } catch (err) {
        if (err.status !== 401) $("userTableBody").innerHTML = `<tr><td colspan="4" class="empty">${escapeHtml(err.message)}</td></tr>`;
    }
}

function renderUsers() {
    $("userCount").textContent = `${state.users.length} Benutzer`;
    $("userTableBody").innerHTML = state.users.map((u) => {
        const self = u.id === Number(state.user.id);
        return `<tr>
            <td>${escapeHtml(u.username)}${self ? ` <span class="muted">(du)</span>` : ""}</td>
            <td>${u.role === "Administrator" ? "Administrator" : "Benutzer"}</td>
            <td>${u.created_at ? dateFormat.format(new Date(u.created_at * 1000)) : "–"}</td>
            <td class="actions">${self ? "" : `
                <button type="button" class="link" data-action="password" data-id="${u.id}">Passwort zurücksetzen</button>
                <button type="button" class="link danger" data-action="delete" data-id="${u.id}">Löschen</button>`}
            </td>
        </tr>`;
    }).join("");
}

async function createUser(event) {
    event.preventDefault();
    try {
        const result = await post("users/create.php", { username: $("newUsername").value.trim(), password: $("newPassword").value, role: $("newRole").value });
        $("userForm").reset();
        showMessage("userMessage", result.message, "ok");
        loadUsers();
    } catch (err) {
        showMessage("userMessage", err.message, "error");
    }
}

async function handleUserAction(action, user) {
    try {
        let result = null;
        if (action === "delete") {
            if (!confirm(`Benutzer ${user.username} wirklich löschen?`)) return;
            result = await post("users/delete.php", { user_id: user.id });
        } else if (action === "password") {
            const password = prompt(`Neues Passwort für ${user.username} (mind. 8 Zeichen):`);
            if (password === null) return;
            result = await post("users/password.php", { user_id: user.id, new_password: password });
        }
        showMessage("userMessage", result.message, "ok");
        loadUsers();
    } catch (err) {
        showMessage("userMessage", err.message, "error");
    }
}

// ===== Ereignisse =====
// Ein Listener für viele (dynamisch erzeugte) Elemente: reagiert auf das nächste passende Element
function delegate(id, type, selector, handler) {
    $(id).addEventListener(type, (event) => {
        const element = event.target.closest(selector);
        if (element) handler(element, event);
    });
}

$("loginForm").addEventListener("submit", login);
$("logoutButton").addEventListener("click", logout);
$("borrowButton").addEventListener("click", toggleBorrow);
$("locateButton").addEventListener("click", locateSelected);
$("trailButton").addEventListener("click", toggleTrail);
$("addDeviceButton").addEventListener("click", () => openDeviceDialog());
$("deviceForm").addEventListener("submit", saveDevice);
$("addAppointmentButton").addEventListener("click", () => openAppointmentDialog());
$("appointmentForm").addEventListener("submit", saveAppointment);
$("calendarPrev").addEventListener("click", () => changeMonth(-1));
$("calendarNext").addEventListener("click", () => changeMonth(1));
$("calendarToday").addEventListener("click", () => changeMonth(0));
$("passwordForm").addEventListener("submit", changePassword);
$("userForm").addEventListener("submit", createUser);

delegate("deviceList", "click", ".device-item", (item) => selectDevice(Number(item.dataset.id)));
delegate("floorplan", "click", ".marker", (marker) => selectDevice(Number(marker.dataset.id)));
delegate("floorplan", "keydown", ".marker", (marker, event) => {
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectDevice(Number(marker.dataset.id));
    }
});
delegate("deviceTableBody", "click", "button[data-action]", (button) => {
    const device = state.devices.find((d) => d.id === Number(button.dataset.id));
    if (device) handleDeviceAction(button.dataset.action, device);
});
delegate("calendarGrid", "click", "[data-day]", (day) => {
    state.calendarDay = state.calendarDay === day.dataset.day ? null : day.dataset.day;
    renderCalendar();
    renderAgenda();
});
delegate("calendarGrid", "dblclick", "[data-day]", (day) => openAppointmentDialog({ day: day.dataset.day }));
delegate("agendaList", "click", "button[data-action]", (button) => {
    handleAppointmentAction(button.dataset.action, Number(button.dataset.id), button.dataset.status);
});
delegate("userTableBody", "click", "button[data-action]", (button) => {
    const user = state.users.find((u) => u.id === Number(button.dataset.id));
    if (user) handleUserAction(button.dataset.action, user);
});

$("search").addEventListener("input", (event) => {
    state.search = event.target.value;
    state.listKey = "";
    renderList();
});
$("deviceSearch").addEventListener("input", (event) => {
    state.deviceSearch = event.target.value;
    state.tableKey = "";
    renderDeviceTable();
});
document.querySelectorAll(".chip").forEach((chip) => chip.addEventListener("click", () => {
    state.filter = chip.dataset.filter;
    state.listKey = "";
    document.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
    renderList();
}));
$("agendaAll").addEventListener("click", () => {
    state.calendarDay = null;
    renderCalendar();
    renderAgenda();
});
// Navigation über Links (#home, #geraete, …) und die Zurück-Taste des Browsers
window.addEventListener("hashchange", () => { if (state.user) showView(location.hash.slice(1)); });
// „Abbrechen“ schließt den Dialog (Esc erledigt der Browser)
document.querySelectorAll("dialog [data-close]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));

checkLogin();
