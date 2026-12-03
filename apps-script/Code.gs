/**
 * Cloud Lab Portal — tracking backend
 * ------------------------------------------------------------
 * Paste this into Extensions → Apps Script of a Google Sheet,
 * fill in the three settings below, then Deploy → New deployment
 * → Web app (Execute as: Me, Who has access: Anyone).
 *
 * Sheets created automatically:
 *   Students — one row per student: logins, active minutes, tasks, Ex1..Ex12 completion time
 *   Events   — every login, task, exercise completion and Exercise 1 URL submission
 *   State    — each student's saved simulator state (so progress follows them across computers)
 */

// ==================== SETTINGS ====================
const CLIENT_ID = 'PASTE-YOUR-CLIENT-ID.apps.googleusercontent.com'; // same as GOOGLE_CLIENT_ID in js/config.js
const ALLOWED_DOMAINS = ['karunya.edu.in'];   // students must use these email domains ([] = any)
const TEACHERS = ['teacher@example.com'];     // emails that can open the Class dashboard
// ==================================================

const EX_COLS = Array.from({ length: 12 }, (_, i) => 'Ex' + (i + 1));
const STUDENT_HEADERS = ['Email', 'Name', 'First Seen', 'Last Seen', 'Logins', 'Active Minutes', 'Tasks Done', 'Exercises Done', 'Ex1 URL', 'Ex1 Verified'].concat(EX_COLS);

function doGet() {
  return json_({ ok: true, service: 'Cloud Lab Portal tracker', time: new Date().toISOString() });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const user = verifyToken_(body.idToken);
    const isTeacher = TEACHERS.map(function (t) { return t.toLowerCase(); }).indexOf(user.email) >= 0;
    if (!isTeacher && ALLOWED_DOMAINS.length && !ALLOWED_DOMAINS.some(function (d) { return user.email.endsWith('@' + d.toLowerCase()); })) {
      throw new Error('Please sign in with your college account (' + ALLOWED_DOMAINS.join(', ') + ')');
    }
    switch (body.action) {
      case 'login': return json_(login_(user, body, isTeacher));
      case 'event': return json_(event_(user, body));
      case 'saveState': return json_(saveState_(user, body.state));
      case 'loadState': return json_(loadState_(user));
      case 'summary':
        if (!isTeacher) throw new Error('Teacher access only');
        return json_(summary_());
      default: throw new Error('Unknown action');
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

// ---------- Google ID token verification ----------
function verifyToken_(tok) {
  if (!tok) throw new Error('Not signed in');
  const cache = CacheService.getScriptCache();
  const key = 't_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, tok));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Sign-in expired or invalid — please sign in again');
  const p = JSON.parse(res.getContentText());
  if (p.aud !== CLIENT_ID) throw new Error('Sign-in token was issued for a different app (check CLIENT_ID)');
  if (String(p.email_verified) !== 'true') throw new Error('Email address not verified');
  if (Number(p.exp) * 1000 < Date.now()) throw new Error('Sign-in expired — please sign in again');
  const user = { email: String(p.email).toLowerCase(), name: String(p.name || p.email) };
  const ttl = Math.max(60, Math.min(1800, Math.floor(Number(p.exp) - Date.now() / 1000)));
  cache.put(key, JSON.stringify(user), ttl);
  return user;
}

// ---------- actions ----------
function login_(user, body, isTeacher) {
  if (!body.probe || !isTeacher) {
    withStudent_(user, function (o) {
      o['Logins'] = (Number(o['Logins']) || 0) + 1;
      if (body.tasksDone != null) o['Tasks Done'] = Math.max(Number(o['Tasks Done']) || 0, Number(body.tasksDone) || 0);
    });
    log_(user, 'login', '', '');
  }
  return { ok: true, isTeacher: isTeacher };
}

function event_(user, b) {
  const type = String(b.type || '');
  const ex = parseInt(b.exercise, 10);
  if (type === 'heartbeat') {
    withStudent_(user, function (o) { o['Active Minutes'] = (Number(o['Active Minutes']) || 0) + Math.min(Number(b.minutes) || 0, 5); });
    return { ok: true };
  }
  if (type === 'task') {
    withStudent_(user, function (o) { o['Tasks Done'] = Math.max(Number(o['Tasks Done']) || 0, Number(b.tasksDone) || 0); });
    log_(user, 'task', ex, safe_(b.text || b.task));
    return { ok: true };
  }
  if (type === 'exercise') {
    withStudent_(user, function (o) {
      if (ex >= 1 && ex <= 12 && !o['Ex' + ex]) o['Ex' + ex] = new Date();
      o['Exercises Done'] = EX_COLS.filter(function (c) { return o[c] !== '' && o[c] != null; }).length;
      if (b.tasksDone != null) o['Tasks Done'] = Math.max(Number(o['Tasks Done']) || 0, Number(b.tasksDone) || 0);
    });
    log_(user, 'exercise complete', ex, safe_(b.title));
    return { ok: true };
  }
  if (type === 'ex1url') {
    const url = String(b.url || '');
    if (!/^https:\/\/\S+$/.test(url) || url.length > 300) throw new Error('Invalid URL');
    withStudent_(user, function (o) { o['Ex1 URL'] = safe_(url); o['Ex1 Verified'] = b.verified ? 'Yes' : (o['Ex1 Verified'] === 'Yes' ? 'Yes' : 'Pending'); });
    log_(user, 'ex1 url', 1, safe_(url) + (b.verified ? ' (verified)' : ' (pending)'));
    return { ok: true };
  }
  throw new Error('Unknown event type');
}

function saveState_(user, state) {
  const str = String(state || '');
  if (str.length > 400000) throw new Error('State too large');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_('State', ['Email', 'Updated', 'Data']);
    const chunks = [];
    for (let i = 0; i < str.length; i += 45000) chunks.push(str.slice(i, i + 45000));
    const row = findRow_(sh, user.email) || sh.getLastRow() + 1;
    const width = Math.max(sh.getLastColumn(), 2 + chunks.length);
    sh.getRange(row, 1, 1, width).clearContent();
    sh.getRange(row, 1, 1, 2 + chunks.length).setValues([[user.email, new Date()].concat(chunks)]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function loadState_(user) {
  const sh = sheet_('State', ['Email', 'Updated', 'Data']);
  const row = findRow_(sh, user.email);
  if (!row) return { ok: true, state: null };
  const vals = sh.getRange(row, 3, 1, Math.max(1, sh.getLastColumn() - 2)).getValues()[0];
  return { ok: true, state: vals.join('') || null };
}

function summary_() {
  const sh = sheet_('Students', STUDENT_HEADERS);
  const data = sh.getDataRange().getValues();
  const H = data.shift();
  const students = data.filter(function (r) { return r[0]; }).map(function (r) {
    const o = {};
    H.forEach(function (h, i) { o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i]; });
    return o;
  });
  return { ok: true, students: students };
}

// ---------- sheet helpers ----------
function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return sh;
}

function findRow_(sh, email) {
  if (sh.getLastRow() < 2) return 0;
  const f = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(email).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

function withStudent_(user, fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_('Students', STUDENT_HEADERS);
    const H = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    let row = findRow_(sh, user.email);
    const o = {};
    if (row) {
      const vals = sh.getRange(row, 1, 1, H.length).getValues()[0];
      H.forEach(function (h, i) { o[h] = vals[i]; });
    } else {
      row = sh.getLastRow() + 1;
      H.forEach(function (h) { o[h] = ''; });
      o['Email'] = user.email;
      o['First Seen'] = new Date();
      o['Logins'] = 0;
      o['Active Minutes'] = 0;
      o['Tasks Done'] = 0;
      o['Exercises Done'] = 0;
    }
    o['Name'] = safe_(user.name) || o['Name'];
    o['Last Seen'] = new Date();
    fn(o);
    sh.getRange(row, 1, 1, H.length).setValues([H.map(function (h) { return o[h] === undefined ? '' : o[h]; })]);
  } finally {
    lock.releaseLock();
  }
}

function log_(user, type, ex, detail) {
  sheet_('Events', ['Timestamp', 'Email', 'Name', 'Event', 'Exercise', 'Detail'])
    .appendRow([new Date(), user.email, safe_(user.name), type, ex || '', detail || '']);
}

// Prevent spreadsheet formula injection from user-supplied text.
function safe_(s) {
  s = String(s == null ? '' : s).slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
