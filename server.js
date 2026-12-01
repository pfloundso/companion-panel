const express = require('express');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');
const cfg = require('./config.json');

const S = cfg.satellite;
const NB = cfg.buttons, NF = cfg.faders, TOTAL = NB + NF;
const SURFACE_COLUMNS = Number.isInteger(cfg.surfaceColumns) && cfg.surfaceColumns > 0 ? cfg.surfaceColumns : cfg.columns;

const app = express();
const srv = http.createServer(app);
const io = new Server(srv);
app.use(express.static(path.join(__dirname, 'public')));

// ---- Zustand: Tasten kommen von Companion (abhängig von der Seite des Surfaces), das Layout aus layout.json ----
const keys = Array.from({ length: TOTAL }, () => ({ text: '', color: null, textColor: null, bitmap: null }));
let online = null; // null = verbinde, true = Surface registriert, false = nicht erreichbar

// Overlay-Layout: Widgets (Button/Fader) auf einem Raster, jedes an eine Satellite-Taste gebunden
const LAYOUT_FILE = path.join(__dirname, 'layout.json');
const int = (v, min, max, d) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : d);
const hexColor = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '');
// System an/aus: Companion-Tasten zum Ein- und Ausschalten, bis zum Einschalten ist das Panel gesperrt
function cleanPower(p) {
  p = p && typeof p === 'object' ? p : {};
  return {
    enabled: p.enabled === true,
    title: String(p.title || 'System').slice(0, 24),
    onKey: int(p.onKey, -1, TOTAL - 1, -1),
    offKey: int(p.offKey, -1, TOTAL - 1, -1),
    confirmOff: p.confirmOff !== false,
    startSeconds: int(p.startSeconds, 0, 600, 0),
    stopSeconds: int(p.stopSeconds, 0, 600, 0),
  };
}
// Ansicht: Kopfzeile (Raumname, Uhr) und ob die Zellen den Bildschirm füllen dürfen
function cleanHeader(h) {
  h = h && typeof h === 'object' ? h : {};
  return { show: h.show !== false, title: typeof h.title === 'string' ? h.title.slice(0, 40) : 'Raumsteuerung', clock: h.clock !== false };
}
function cleanGrid(l) {
  const savedScale = l.gridScale === 4 ? 4 : l.gridScale === 2 ? 2 : 1;
  const scale = 4 / savedScale;
  const sourceLimit = 12 * savedScale;
  const sourceCols = int(l.cols, 1, sourceLimit, 4);
  const sourceRows = int(l.rows, 1, sourceLimit, 4);
  const cols = sourceCols * scale, rows = sourceRows * scale;
  const widgets = (Array.isArray(l.widgets) ? l.widgets : []).slice(0, 64).map((w) => {
    const sourceX = int(w.x, 0, sourceCols - 1, 0), sourceY = int(w.y, 0, sourceRows - 1, 0);
    const x = sourceX * scale, y = sourceY * scale;
    const type = w.type === 'fader' || w.type === 'popup' || w.type === 'text' ? w.type : 'button';
    const width = int(w.w, 1, sourceCols - sourceX, 1) * scale;
    const height = int(w.h, 1, sourceRows - sourceY, 1) * scale;
    const o = { type, key: type === 'popup' || type === 'text' ? int(w.key, -1, TOTAL - 1, -1) : int(w.key, 0, TOTAL - 1, 0), x, y, w: width, h: height };
    if (type === 'popup') { o.popup = /^p\d{1,3}$/.test(w.popup) ? w.popup : ''; o.label = String(w.label || '').slice(0, 24); o.color = hexColor(w.color); }
    if (type === 'text') o.text = String(w.text || '').slice(0, 500);
    if (type === 'fader' && w.fader && typeof w.fader === 'object') {
      const f = w.fader;
      const value = (v, d) => v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d;
      const min = value(f.min, 0), max = value(f.max, 100), step = value(f.step, 1);
      o.fader = {
        label: String(f.label || '').slice(0, 32),
        min,
        max: max > min ? max : min + 100,
        step: step > 0 ? step : 1,
        showIcon: f.showIcon !== false,
      };
    }
    if (type === 'fader') {
      if (typeof w.inputVariableId === 'string' && /^fader_\d+$/.test(w.inputVariableId)) o.inputVariableId = w.inputVariableId;
      if (typeof w.outputVariableId === 'string' && /^fader_\d+_value$/.test(w.outputVariableId)) o.outputVariableId = w.outputVariableId;
    }
    return o;
  });
  const groups = (Array.isArray(l.groups) ? l.groups : []).slice(0, 32).map((g) => {
    const sourceX = int(g.x, 0, sourceCols - 1, 0), sourceY = int(g.y, 0, sourceRows - 1, 0);
    return {
      title: String(g.title || '').slice(0, 24),
      x: sourceX * scale,
      y: sourceY * scale,
      w: int(g.w, 1, sourceCols - sourceX, 1) * scale,
      h: int(g.h, 1, sourceRows - sourceY, 1) * scale,
    };
  });
  return { cols, rows, widgets, groups, gridScale: 4 };
}
// Hauptlayout plus Popups (p1, p2, ...): jedes Popup ist ein eigenes kleines Raster mit Titel
function cleanLayout(l) {
  const out = cleanGrid(l);
  out.power = cleanPower(l.power);
  out.header = cleanHeader(l.header);
  out.fill = l.fill !== false;
  out.popups = {};
  const src = l.popups && typeof l.popups === 'object' ? l.popups : {};
  Object.keys(src).filter((id) => /^p\d{1,3}$/.test(id)).slice(0, 16).forEach((id) => {
    const p = src[id] || {};
    out.popups[id] = { ...cleanGrid(p), title: String(p.title || id).slice(0, 24), close: p.close === true };
  });
  // Variablen-IDs der Fader: vorhandene bleiben unverändert (Companion-Zuordnungen hängen daran), neue bekommen
  // fortlaufende Nummern. nextFaderId merkt sich den Zähler, damit die ID eines gelöschten Faders nicht neu vergeben wird.
  const faders = [...out.widgets, ...Object.values(out.popups).flatMap((p) => p.widgets)].filter((w) => w.type === 'fader');
  const used = new Set();
  let maxId = 0;
  for (const w of faders) { // 1. Durchgang: gültige, eindeutige IDs behalten
    const m = /^fader_(\d+)$/.exec(w.inputVariableId || '');
    if (m && w.outputVariableId === `${w.inputVariableId}_value` && !used.has(w.inputVariableId)) {
      used.add(w.inputVariableId);
      maxId = Math.max(maxId, Number(m[1]));
    } else {
      delete w.inputVariableId;
      delete w.outputVariableId;
    }
  }
  let next = Math.max(int(l.nextFaderId, 1, 1000000, 1), maxId + 1);
  for (const w of faders) { // 2. Durchgang: fehlende IDs vergeben
    if (w.inputVariableId) continue;
    w.inputVariableId = `fader_${next}`;
    w.outputVariableId = `fader_${next}_value`;
    next++;
  }
  out.nextFaderId = next;
  return out;
}
function defaultLayout() {
  const widgets = [];
  for (let i = 0; i < NB; i++) widgets.push({ type: 'button', key: i, x: (i % cfg.columns) * 4, y: Math.floor(i / cfg.columns) * 4, w: 4, h: 4 });
  const fy = Math.ceil(NB / cfg.columns);
  for (let i = 0; i < NF; i++) widgets.push({ type: 'fader', key: NB + i, x: (i % cfg.columns) * 4, y: fy * 4, w: 4, h: 12 });
  return { cols: cfg.columns * 4, rows: (fy + 3) * 4, widgets, popups: {}, gridScale: 4 };
}
let layout;
try { layout = cleanLayout(JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf8'))); } catch (e) { layout = cleanLayout(defaultLayout()); }

// ---- System an/aus ----
// Zustand: off | starting | on | stopping. Die Wahrheit liefert Companion über die Output-Variable `system_state`
// (an, aus, startet, stoppt). Ohne diese Rückmeldung zählt, was das Panel selbst geschaltet hat (mit den eingestellten Zeiten).
const POWER_FILE = path.join(__dirname, 'power-state.json');
const POWER_VAR = 'system_state';
const POWER_WORDS = {
  on: ['on', 'an', 'ein', '1', 'true', 'ja', 'läuft'],
  off: ['off', 'aus', '0', 'false', 'nein'],
  starting: ['starting', 'startet', 'start', 'hochfahren', 'booting'],
  stopping: ['stopping', 'stoppt', 'stop', 'herunterfahren', 'shutdown'],
};
let powerState = 'off', powerFeedback = false, powerTimer = null;
try { const st = JSON.parse(fs.readFileSync(POWER_FILE, 'utf8')).state; if (st === 'on' || st === 'off') powerState = st; } catch (e) { /* noch kein Zustand gespeichert: gesperrt starten */ }
const powerOn = () => !!(layout.power && layout.power.enabled);
const locked = () => powerOn() && powerState !== 'on'; // gesperrt: keine Tasten, Fader und Rasten vom Browser
const publicPower = () => ({ ...layout.power, state: powerState, feedback: powerFeedback });
function setPower(state) {
  clearTimeout(powerTimer);
  if (state === powerState) return;
  powerState = state;
  if (state === 'on' || state === 'off') fs.writeFile(POWER_FILE, JSON.stringify({ state }), (e) => e && console.error('power-state.json:', e.message));
  io.emit('power', publicPower());
}
function pressKey(k) { // kurzer Tastendruck direkt an Companion (nicht über die Browser-Sperre)
  if (!Number.isInteger(k) || k < 0 || k >= TOTAL) return;
  send(`KEY-PRESS DEVICEID=${S.deviceId} KEY=${k} PRESSED=true`);
  setTimeout(() => send(`KEY-PRESS DEVICEID=${S.deviceId} KEY=${k} PRESSED=false`), 150);
}
function powerCommand(want) {
  const p = layout.power;
  if (!p.enabled) return;
  const [from, via, final, key, secs] = want === 'on' ? ['off', 'starting', 'on', p.onKey, p.startSeconds] : ['on', 'stopping', 'off', p.offKey, p.stopSeconds];
  if (powerState !== from) return;
  pressKey(key);
  setPower(via);
  if (powerFeedback) return; // Companion meldet den Endzustand selbst
  if (secs > 0) powerTimer = setTimeout(() => setPower(final), secs * 1000); else setPower(final);
}
function onPowerFeedback(raw) {
  const s = String(raw).trim().toLowerCase();
  if (!s) return; // Variable noch nicht belegt
  const st = Object.keys(POWER_WORDS).find((k) => POWER_WORDS[k].includes(s));
  if (!st) { console.warn(`System-Zustand: unbekannter Wert "${raw}" (erwartet: an, aus, startet, stoppt)`); return; }
  powerFeedback = true;
  setPower(st);
}

// Im normalen Betrieb nur verwendete Bitmaps senden; die Button-Auswahl fordert separat kleine Vorschauen an.
const SMALL = 64;
function downscale(b64, target) { // Rohdaten RGB, quadratisch, ganzzahlige Box-Mittelung
  const src = Buffer.from(b64, 'base64');
  const s = Math.round(Math.sqrt(src.length / 3));
  const f = Math.floor(s / target);
  if (s * s * 3 !== src.length || f < 2) return b64;
  const n = Math.floor(s / f), out = Buffer.alloc(n * n * 3), area = f * f;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < f; dy++) {
        let i = ((y * f + dy) * s + x * f) * 3;
        for (let dx = 0; dx < f; dx++, i += 3) { r += src[i]; g += src[i + 1]; b += src[i + 2]; }
      }
      const o = (y * n + x) * 3;
      out[o] = r / area; out[o + 1] = g / area; out[o + 2] = b / area;
    }
  }
  return out.toString('base64');
}
const smallCache = new Map();
function smallBitmap(k) {
  const src = keys[k].bitmap, c = smallCache.get(k);
  if (c && c.src === src) return c.out;
  const out = downscale(src, SMALL);
  smallCache.set(k, { src, out });
  return out;
}
const allWidgets = () => [...layout.widgets, ...Object.values(layout.popups || {}).flatMap((p) => p.widgets)]; // auch Popup-Inhalte
const usedBy = (k, test) => allWidgets().some((w) => w.key === k && (!test || test(w)));
const pub = (k) => {
  const { text, color, textColor, bitmap } = keys[k];
  const bm = bitmap && usedBy(k) ? (usedBy(k, (w) => w.type !== 'fader') ? bitmap : smallBitmap(k)) : null;
  return { text, color, textColor, bitmap: bm };
};
const pubKeys = () => keys.map((_, k) => pub(k));

function applyKey(k, text, color, textColor, bitmap = null) {
  keys[k] = { text, color, textColor, bitmap };
  io.emit('key', { k, ...pub(k) });
}

// ---- Satellite-Verbindung zu Companion ----
let sock = null, pingTimer = null, buf = '', caps = {}, variableSupport = false;
const send = (line) => { if (sock && !sock.destroyed) sock.write(line + '\n'); };
const setOnline = (v) => { if (v !== online) { online = v; io.emit('status', v); } };
const txt = (b64) => (b64 ? Buffer.from(b64, 'base64').toString('utf8').replace(/\\n/g, '\n') : '');
function faderWidgets() {
  return [...layout.widgets, ...Object.values(layout.popups || {}).flatMap((p) => p.widgets)]
    .filter((w) => w.type === 'fader');
}
function variableDefinitions() {
  const defs = faderWidgets().flatMap((w, index) => {
    const label = (w.fader && w.fader.label) || `Fader ${index + 1}`;
    return [
      { id: w.inputVariableId, type: 'input', name: `${label} – Eingabe`, description: 'Absoluter Faderwert' },
      { id: w.outputVariableId, type: 'output', name: `${label} – Rückmeldung`, description: 'Absoluter Faderwert' },
    ];
  });
  if (powerOn()) defs.push({ id: POWER_VAR, type: 'output', name: `${layout.power.title} – Zustand`, description: 'an, aus, startet oder stoppt' });
  return defs;
}
let registeredVars = ''; // zuletzt angemeldete Variablen-Definitionen (JSON)
const remoteValues = {}; // letzter Wert jeder Output-Variable, damit neu geladene Browser sofort die Fader-Stellung kennen
function registerDevice() {
  registeredVars = JSON.stringify(variableDefinitions());
  const variables = variableSupport ? ` VARIABLES="${Buffer.from(registeredVars).toString('base64')}"` : '';
  send(`ADD-DEVICE DEVICEID=${S.deviceId} PRODUCT_NAME="${S.productName}" KEYS_TOTAL=${TOTAL} KEYS_PER_ROW=${SURFACE_COLUMNS} BITMAPS=${cfg.bitmapSize || 72} COLORS=hex TEXT=true BRIGHTNESS=false${variables}`);
}
const faderSendStates = new Map();
function sendFaderValue(variable, value) {
  let state = faderSendStates.get(variable);
  if (!state) {
    state = { lastSentAt: -Infinity, pending: undefined, timer: null };
    faderSendStates.set(variable, state);
  }
  state.pending = value;
  const flush = () => {
    state.timer = null;
    if (state.pending === undefined) return;
    const pending = state.pending;
    state.pending = undefined;
    send(`SET-VARIABLE-VALUE DEVICEID=${S.deviceId} VARIABLE="${variable}" VALUE="${Buffer.from(String(pending)).toString('base64')}"`);
    state.lastSentAt = Date.now();
  };
  const wait = 40 - (Date.now() - state.lastSentAt);
  if (wait <= 0) {
    if (state.timer) clearTimeout(state.timer);
    flush();
  } else if (!state.timer) {
    state.timer = setTimeout(flush, wait);
  }
}

function parseLine(line) {
  const sp = line.indexOf(' ');
  const cmd = sp < 0 ? line : line.slice(0, sp);
  const rest = sp < 0 ? '' : line.slice(sp + 1);
  const args = {};
  for (const m of rest.matchAll(/(\w+)=("([^"]*)"|\S*)/g)) args[m[1]] = m[3] !== undefined ? m[3] : m[2];
  return { cmd, rest, args };
}

const warnedAt = {};
function handle(line) {
  const { cmd, rest, args } = parseLine(line);
  switch (cmd) {
    case 'BEGIN':
      console.log(`Companion ${args.CompanionVersion}, Satellite-API ${args.ApiVersion}`);
      const apiVersion = (args.ApiVersion || '').match(/^(\d+)\.(\d+)\.(\d+)/);
      variableSupport = !!apiVersion && (Number(apiVersion[1]) > 1 || (Number(apiVersion[1]) === 1 && Number(apiVersion[2]) >= 7));
      if (!variableSupport) console.warn('Satellite-Variablen nicht verfügbar (benötigt API 1.7.0 oder neuer). Fader verwenden Encoder-Rasten.');
      io.emit('fader:variables', variableSupport);
      powerFeedback = false; // Rückmeldung kommt nach dem Anmelden neu
      registerDevice();
      break;
    case 'CAPS': caps = args; break;
    case 'PING': send(`PONG ${rest}`); break;
    case 'ADD-DEVICE':
      if (rest.startsWith('OK')) setOnline(true); else { console.error('ADD-DEVICE:', rest); setOnline(false); }
      break;
    case 'KEY-STATE': {
      let k = Number(args.KEY);
      if (String(args.KEY).includes('/')) { const [r, c] = args.KEY.split('/').map(Number); k = r * SURFACE_COLUMNS + c; }
      if (Number.isInteger(k) && k >= 0 && k < TOTAL) applyKey(k, txt(args.TEXT), args.COLOR || null, args.TEXTCOLOR || null, args.BITMAP || null);
      break;
    }
    case 'KEYS-CLEAR':
      for (let k = 0; k < TOTAL; k++) applyKey(k, '', null, null);
      break;
    case 'VARIABLE-VALUE': {
      if (args.VARIABLE === POWER_VAR) { if (powerOn() && args.VALUE !== undefined) onPowerFeedback(txt(args.VALUE)); break; }
      const def = variableDefinitions().find((v) => v.type === 'output' && v.id === args.VARIABLE);
      if (def && args.VALUE !== undefined) {
        remoteValues[args.VARIABLE] = txt(args.VALUE);
        io.emit('fader:remote-value', { variable: args.VARIABLE, value: remoteValues[args.VARIABLE] });
      }
      break;
    }
    case 'ERROR': console.error('Satellite:', rest); break;
    default: // Fehlerantworten auf andere Befehle (z. B. SET-VARIABLE-VALUE) sichtbar machen, höchstens alle 5 s pro Befehl
      if (rest.startsWith('ERROR') && Date.now() - (warnedAt[cmd] || 0) > 5000) { warnedAt[cmd] = Date.now(); console.error(`${cmd}: ${rest}`); }
  }
}

function connect() {
  buf = ''; caps = {};
  sock = net.connect(S.port, S.host);
  sock.setEncoding('utf8');
  sock.on('connect', () => { pingTimer = setInterval(() => send('PING x'), 2000); });
  sock.on('data', (d) => {
    buf += d;
    let n;
    while ((n = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, n).replace(/\r$/, '');
      buf = buf.slice(n + 1);
      if (line) handle(line);
    }
  });
  sock.on('error', (e) => console.error('Satellite:', e.message));
  sock.on('close', () => { clearInterval(pingTimer); setOnline(false); setTimeout(connect, 2000); });
}

// ---- Browser ----
io.on('connection', (socket) => {
  socket.emit('init', { columns: SURFACE_COLUMNS, layout, keys: pubKeys(), online, variablesSupported: variableSupport, remoteValues, power: publicPower() });
  const held = new Set(); // gedrückte Tasten dieses Browsers

  const validKey = (k) => Number.isInteger(k) && k >= 0 && k < TOTAL;
  socket.on('keys:preview', () => {
    socket.emit('keys:preview', keys.map((k, index) => ({
      text: k.text,
      color: k.color,
      textColor: k.textColor,
      bitmap: k.bitmap ? smallBitmap(index) : null,
    })));
  });
  socket.on('press', ({ k, action }) => {
    if (!validKey(k) || !['down', 'up'].includes(action)) return;
    if (action === 'down' && locked()) return; // gesperrt: Loslassen bleibt erlaubt
    if (action === 'down') held.add(k); else held.delete(k);
    send(`KEY-PRESS DEVICEID=${S.deviceId} KEY=${k} PRESSED=${action === 'down'}`);
  });
  socket.on('rotate', ({ k, clicks }) => {
    if (!validKey(k) || !Number.isInteger(clicks) || !clicks || locked()) return;
    const dir = clicks > 0 ? 1 : -1;
    const multi = ['1', 'true'].includes(String(caps.ROTARY_AMOUNT)); // Companion >= 5.1: mehrere Rasten pro Nachricht
    let left = Math.min(Math.abs(clicks), 1000); // in Blöcken senden, damit bei großen Sprüngen keine Rasten verloren gehen
    while (left > 0) {
      const n = multi ? Math.min(left, 50) : 1;
      send(`KEY-ROTATE DEVICEID=${S.deviceId} KEY=${k} DIRECTION=${dir * n}`);
      left -= n;
    }
  });
  socket.on('fader:value', ({ variable, value }) => {
    if (!variableSupport || locked() || typeof variable !== 'string' || !Number.isFinite(value)) return;
    if (!faderWidgets().some((w) => w.inputVariableId === variable)) return;
    sendFaderValue(variable, value);
  });
  socket.on('power:on', () => powerCommand('on'));
  socket.on('power:off', () => powerCommand('off'));
  socket.on('power:set', (d) => { if (powerOn() && d && (d.state === 'on' || d.state === 'off')) setPower(d.state); }); // Zustand von Hand setzen (z. B. nach Neustart)
  socket.on('layout:save', (l) => {
    layout = cleanLayout(l || {});
    for (const state of faderSendStates.values()) if (state.timer) clearTimeout(state.timer);
    faderSendStates.clear();
    fs.writeFile(LAYOUT_FILE, JSON.stringify(layout, null, 2), (e) => e && console.error('layout.json:', e.message));
    const ids = new Set(variableDefinitions().map((v) => v.id));
    for (const v of Object.keys(remoteValues)) if (!ids.has(v)) delete remoteValues[v];
    if (variableSupport && JSON.stringify(variableDefinitions()) !== registeredVars) { // nur neu anmelden, wenn sich die Variablen geändert haben
      send(`REMOVE-DEVICE DEVICEID=${S.deviceId}`);
      registerDevice();
    }
    io.emit('layout', { layout, keys: pubKeys() });
    io.emit('power', publicPower());
  });
  socket.on('disconnect', () => { for (const k of held) send(`KEY-PRESS DEVICEID=${S.deviceId} KEY=${k} PRESSED=false`); held.clear(); });
});

connect();
srv.listen(cfg.port, '0.0.0.0', () => console.log(`Panel läuft auf http://localhost:${cfg.port}`));
