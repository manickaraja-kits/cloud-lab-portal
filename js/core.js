'use strict';
// ============================================================
//  Core: utilities, state store, Google sign-in, tracking
// ============================================================

const U = {
  uid(prefix = '', n = 8) {
    let s = '';
    for (let i = 0; i < n; i++) s += '0123456789abcdef'[(Math.random() * 16) | 0];
    return prefix + s;
  },
  rnd(n) { return (Math.random() * n) | 0; },
  pick(a) { return a[U.rnd(a.length)]; },
  esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) {
      if (k == null || k === false) continue;
      e.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
    return e;
  },
  now() { return new Date().toISOString(); },
  fmtTime(iso) { return iso ? new Date(iso).toLocaleString() : '—'; },
  fmtDate(iso) { return iso ? new Date(iso).toLocaleDateString() : '—'; },
  human(k) { return String(k).replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()); },
  fmtVal(v) {
    if (v === true) return 'Yes';
    if (v === false) return 'No';
    if (v == null || v === '') return '<span class="muted">—</span>';
    if (Array.isArray(v) || typeof v === 'object') return `<pre class="json">${U.esc(JSON.stringify(v, null, 2))}</pre>`;
    if (/^\d{4}-\d\d-\d\dT/.test(v)) return U.esc(U.fmtTime(v));
    return U.esc(v);
  },
  emailOk(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || ''); },
  strongPwd(p) {
    p = p || '';
    if (p.length < 8) return 'Password must be at least 8 characters';
    if (!/[A-Z]/.test(p) || !/[a-z]/.test(p) || !/\d/.test(p) || !/[^A-Za-z0-9]/.test(p))
      return 'Password needs an upper-case letter, a lower-case letter, a number and a symbol';
    return null;
  },
  vmPwd(p) {
    p = p || '';
    if (p.length < 12) return 'VM passwords must be at least 12 characters';
    const n = [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length;
    if (n < 3) return 'Password must contain 3 of: upper-case, lower-case, number, symbol';
    return null;
  },
  genPwd() {
    const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ', b = 'abcdefghijkmnpqrstuvwxyz', d = '23456789', s = '!@#$%&*';
    return U.pick(a) + U.pick(b) + U.pick(b) + U.pick(d) + U.pick(a) + U.pick(b) + U.pick(s) + U.pick(d) + U.pick(b) + U.pick(a) + U.pick(d) + U.pick(s);
  },
  download(name, text, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  },
  // --- wildcard match (IAM style: * matches anything) ---
  wild(pattern, value) {
    const re = new RegExp('^' + String(pattern).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
    return re.test(String(value));
  },
  // --- IPv4 / CIDR helpers ---
  ipToInt(ip) {
    const p = String(ip).split('.');
    if (p.length !== 4) return null;
    let n = 0;
    for (const x of p) {
      if (!/^\d{1,3}$/.test(x) || +x > 255) return null;
      n = n * 256 + +x;
    }
    return n;
  },
  intToIp(n) { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); },
  parseCidr(c) {
    const m = /^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/.exec(String(c || '').trim());
    if (!m) return null;
    const base = U.ipToInt(m[1]), bits = +m[2];
    if (base === null || bits > 32) return null;
    const size = 2 ** (32 - bits);
    if (base % size !== 0) return { error: `Host bits are set — the network address should be ${U.intToIp(base - (base % size))}/${bits}` };
    return { base, bits, size, end: base + size - 1 };
  },
  cidrErr(c, min = 0, max = 32) {
    const p = U.parseCidr(c);
    if (!p) return 'Enter a valid IPv4 CIDR block, e.g. 10.0.0.0/16';
    if (p.error) return p.error;
    if (p.bits < min || p.bits > max) return `The prefix length must be between /${min} and /${max}`;
    return null;
  },
  cidrContains(outer, inner) {
    const a = U.parseCidr(outer), b = U.parseCidr(inner);
    return !!(a && b && !a.error && !b.error && b.base >= a.base && b.end <= a.end);
  },
  cidrOverlap(x, y) {
    const a = U.parseCidr(x), b = U.parseCidr(y);
    return !!(a && b && !a.error && !b.error && a.base <= b.end && b.base <= a.end);
  },
  ipInCidr(ip, c) {
    const n = U.ipToInt(ip), p = U.parseCidr(c);
    return n !== null && !!p && !p.error && n >= p.base && n <= p.end;
  },
  hostIp(cidr, k) {
    const p = U.parseCidr(cidr);
    return p && !p.error ? U.intToIp(p.base + 4 + (k % Math.max(1, p.size - 6))) : `172.31.${U.rnd(250)}.${4 + U.rnd(250)}`;
  },
  publicIp(first) { return `${first ?? U.pick([3, 13, 18, 34, 44, 52, 54])}.${1 + U.rnd(254)}.${1 + U.rnd(254)}.${1 + U.rnd(254)}`; },
};

// ============================================================
//  Store — the simulated cloud account of the signed-in student
// ============================================================
const Store = {
  key: null,
  S: null,
  listeners: [],
  blank() {
    return {
      v: 1, updatedAt: 0, res: {}, flags: {}, done: {}, exDone: {}, visited: {}, ex1: {},
      region: 'in-south-1',
      myIp: `49.${36 + U.rnd(10)}.${U.rnd(255)}.${1 + U.rnd(250)}`,
      account: String(100000000000 + U.rnd(899999999999)).slice(0, 12),
      tenant: 'cclab' + U.uid('', 5),
    };
  },
  load(email) {
    this.key = 'cclab:' + email.toLowerCase();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(this.key) || 'null'); } catch { /* ignore */ }
    this.S = Object.assign(this.blank(), saved || {});
  },
  replace(obj) {
    this.S = Object.assign(this.blank(), obj);
    localStorage.setItem(this.key, JSON.stringify(this.S));
  },
  list(t) { return (this.S.res[t] ||= []); },
  get(t, id) { return this.list(t).find(r => r.id === id); },
  remove(t, id) { this.S.res[t] = this.list(t).filter(r => r.id !== id); },
  flag(name, val = true) { this.S.flags[name] = val; },
  persist(sync = true) {
    if (!this.key) return;
    this.S.updatedAt = Date.now();
    localStorage.setItem(this.key, JSON.stringify(this.S));
    if (sync) Tracker.queueStateSave();
  },
  changed() {
    this.persist();
    for (const f of this.listeners) f();
  },
};

// ============================================================
//  Auth — Google Identity Services (or demo mode)
// ============================================================
const Auth = {
  token: null,
  user: null,
  demo: false,
  decode(t) {
    const p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(p), c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  },
  domainOk(email) {
    const d = (CONFIG.ALLOWED_DOMAINS || []).map(x => x.toLowerCase());
    return !d.length || d.some(x => email.toLowerCase().endsWith('@' + x));
  },
  init() {
    if (!CONFIG.GOOGLE_CLIENT_ID) { this.demo = true; App.showLogin(); return; }
    const saved = sessionStorage.getItem('cclab_token');
    if (saved) {
      try {
        const p = this.decode(saved);
        if (p.exp * 1000 > Date.now() + 60000) { this.accept(saved, p, true); this.waitGsi(() => this.setupGsi(false)); return; }
      } catch { /* ignore */ }
    }
    App.showLogin();
    this.waitGsi(() => this.setupGsi(true));
  },
  waitGsi(cb, tries = 0) {
    if (window.google?.accounts?.id) cb();
    else if (tries < 100) setTimeout(() => this.waitGsi(cb, tries + 1), 100);
    else App.loginError('Could not load Google Sign-In. Check your internet connection or ad-blocker and reload.');
  },
  setupGsi(renderButton) {
    google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: r => this.handle(r.credential),
      auto_select: true,
      cancel_on_tap_outside: false,
    });
    if (renderButton) {
      const box = document.getElementById('gsi-btn');
      if (box) google.accounts.id.renderButton(box, { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
      google.accounts.id.prompt();
    }
  },
  handle(tok) {
    let p;
    try { p = this.decode(tok); } catch { App.loginError('Sign-in failed. Please try again.'); return; }
    const relogin = !!this.user;
    this.accept(tok, p, !relogin);
    if (relogin) { document.getElementById('expired-bar')?.remove(); UI.toast('Signed in again — progress sync resumed', 'ok'); Tracker.flushState(); }
  },
  accept(tok, p, start) {
    this.token = tok;
    sessionStorage.setItem('cclab_token', tok);
    const user = { email: String(p.email).toLowerCase(), name: p.name || p.email, picture: p.picture || '' };
    if (start) {
      this.user = user;
      App.onLogin(user);
    }
  },
  expired() {
    this.token = null;
    sessionStorage.removeItem('cclab_token');
    if (document.getElementById('expired-bar')) return;
    const box = U.el('div', { id: 'gsi-re' });
    const bar = U.el('div', { id: 'expired-bar' },
      U.el('span', {}, '⚠ Your sign-in expired. Your work is saved on this computer — sign in again to keep syncing progress to your teacher.'), box);
    document.body.prepend(bar);
    if (window.google?.accounts?.id) {
      google.accounts.id.renderButton(box, { theme: 'outline', size: 'medium', text: 'signin' });
      google.accounts.id.prompt();
    }
  },
  signOut() {
    Tracker.flushState();
    sessionStorage.removeItem('cclab_token');
    if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
    if (this.demo) sessionStorage.removeItem('cclab_demo');
    setTimeout(() => location.reload(), 300);
  },
};

// ============================================================
//  Tracker — sends usage + progress to the Google Sheet backend
// ============================================================
const Tracker = {
  saveTimer: null,
  lastActive: Date.now(),
  enabled() { return !!(CONFIG.APPS_SCRIPT_URL && Auth.token); },
  async call(action, data = {}, opts = {}) {
    if (!this.enabled()) return { ok: false, offline: true };
    try {
      // text/plain body → "simple" CORS request, no preflight (required for Apps Script)
      const r = await fetch(CONFIG.APPS_SCRIPT_URL, {
        method: 'POST',
        body: JSON.stringify({ action, idToken: Auth.token, ...data }),
        keepalive: !!opts.keepalive,
      });
      const j = await r.json();
      if (!j.ok && /expired|invalid|not signed in/i.test(j.error || '')) Auth.expired();
      return j;
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },
  event(type, detail = {}) {
    return this.call('event', { type, ...detail });
  },
  queueStateSave() {
    if (!this.enabled()) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.call('saveState', { state: JSON.stringify(Store.S) }); }, 5000);
  },
  flushState() {
    if (!this.enabled() || !Store.S) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.call('saveState', { state: JSON.stringify(Store.S) }, { keepalive: true });
  },
  startHeartbeat() {
    const mark = () => { this.lastActive = Date.now(); };
    ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(e => addEventListener(e, mark, { passive: true }));
    // Every 2 minutes, if the student was active in the last 2 minutes, count 2 active minutes.
    setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - this.lastActive < 120000)
        this.event('heartbeat', { minutes: 2, exercise: App.currentEx || '' });
    }, 120000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && this.saveTimer) this.flushState(); });
  },
};
