'use strict';
// ============================================================
//  App shell: login, home dashboard, exercise view, teacher view
// ============================================================
const App = {
  view: null,
  currentEx: null,
  consoleView: null,
  isTeacher: false,
  root: () => document.getElementById('app'),

  start() {
    Store.listeners.push(() => {
      this.refresh();
      if (Progress.evaluate()) this.refresh();
    });
    window.addEventListener('hashchange', () => this.route());
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && UI.stack.length) UI.stack[UI.stack.length - 1](); });
    Auth.init();
  },

  // ---------------- Login ----------------
  showLogin() {
    const demo = Auth.demo;
    const card = U.el('div', { class: 'login-card' },
      U.el('div', { class: 'login-logo', 'aria-hidden': 'true' }, '☁'),
      U.el('h1', {}, 'Cloud Computing Lab'),
      U.el('p', { class: 'muted' }, CONFIG.COURSE),
      U.el('p', {}, 'Practise Zephyra and Cirrona in a safe simulator — no credit card, no bills. Your progress is saved automatically.'),
      demo ? this.demoForm() : U.el('div', { id: 'gsi-btn', class: 'gsi' }),
      demo ? null : U.el('p', { class: 'muted small' }, (CONFIG.ALLOWED_DOMAINS || []).length ? `Sign in with your college Google account (${CONFIG.ALLOWED_DOMAINS.map(d => '@' + d).join(', ')}).` : 'Sign in with your Google account.'),
      U.el('div', { id: 'login-err', class: 'form-err' }));
    this.root().innerHTML = '';
    this.root().append(U.el('div', { class: 'login' }, card));
    if (demo) {
      const saved = JSON.parse(sessionStorage.getItem('cclab_demo') || 'null');
      if (saved) { Auth.user = saved; this.onLogin(saved); }
    }
  },
  demoForm() {
    const name = U.el('input', { placeholder: 'Your name', 'aria-label': 'Your name' });
    const email = U.el('input', { placeholder: 'Your email', 'aria-label': 'Your email' });
    return U.el('form', {
      class: 'demo-form',
      onsubmit: e => {
        e.preventDefault();
        if (!name.value.trim() || !U.emailOk(email.value.trim())) { this.loginError('Enter your name and a valid email.'); return; }
        const u = { name: name.value.trim(), email: email.value.trim().toLowerCase(), picture: '' };
        sessionStorage.setItem('cclab_demo', JSON.stringify(u));
        Auth.user = u;
        this.onLogin(u);
      },
    }, U.el('div', { class: 'cnote' }, 'Demo mode — Google sign-in and tracking are not configured yet (see README). Progress is saved only in this browser.'), name, email, U.el('button', { class: 'btn primary', type: 'submit' }, 'Start'));
  },
  loginError(msg) { const e = document.getElementById('login-err'); if (e) e.textContent = msg; },

  async onLogin(user) {
    if (!Auth.demo && !Auth.domainOk(user.email)) {
      // teachers may use other domains: ask the backend before refusing
      const j = CONFIG.APPS_SCRIPT_URL ? await Tracker.call('login', { name: user.name, probe: true }) : { ok: false };
      if (!(j.ok && j.isTeacher)) {
        sessionStorage.removeItem('cclab_token');
        Auth.token = null; Auth.user = null;
        this.showLogin();
        this.loginError(`${user.email} is not allowed. Please sign in with your college account (${CONFIG.ALLOWED_DOMAINS.map(d => '@' + d).join(', ')}).`);
        return;
      }
    }
    Store.load(user.email);
    this.route();
    if (Tracker.enabled()) {
      const j = await Tracker.call('loadState');
      if (j.ok && j.state) {
        try {
          const remote = JSON.parse(j.state);
          if ((remote.updatedAt || 0) > (Store.S.updatedAt || 0)) { Store.replace(remote); this.route(); UI.toast('Progress restored from your account', 'ok'); }
        } catch { /* ignore corrupt state */ }
      }
      const l = await Tracker.call('login', { name: user.name, tasksDone: Object.keys(Store.S.done).length });
      if (l.ok && l.isTeacher) { this.isTeacher = true; this.route(); }
      if (!l.ok && !l.offline) UI.toast('Progress tracking unavailable: ' + (l.error || 'unknown error'), 'warn', 6000);
      Tracker.startHeartbeat();
    }
    if (Progress.evaluate()) this.refresh();
  },

  // ---------------- Shell ----------------
  header() {
    const u = Auth.user;
    const done = EXERCISES.filter(e => Store.S.exDone[e.id]).length;
    return U.el('header', { class: 'top' },
      U.el('a', { class: 'brand', href: '#/' }, U.el('span', { class: 'brand-ico', 'aria-hidden': 'true' }, '☁'), U.el('span', {}, 'Cloud Lab Portal'), U.el('span', { class: 'brand-sub' }, CONFIG.COURSE)),
      U.el('div', { class: 'cspacer' }),
      U.el('span', { class: 'pill' }, `${done}/12 exercises`),
      this.isTeacher ? U.el('a', { class: 'btn sm', href: '#/teacher' }, 'Class dashboard') : null,
      U.el('span', { class: 'who' }, u.picture ? U.el('img', { src: u.picture, alt: '', referrerpolicy: 'no-referrer' }) : null, U.el('span', {}, u.name)),
      U.el('button', { class: 'btn sm ghost', type: 'button', onclick: () => Auth.signOut() }, 'Sign out'));
  },

  route() {
    if (!Auth.user || !Store.S) return;
    const h = location.hash.replace(/^#\/?/, '');
    const m = h.match(/^ex\/(\d+)$/);
    if (m && EXERCISES.some(e => e.id === +m[1])) this.showExercise(+m[1]);
    else if (h === 'teacher') this.showTeacher();
    else this.showHome();
  },

  refresh() {
    if (this.view === 'home') this.showHome();
    else if (this.view === 'ex') {
      this.renderTasks();
      this.consoleView?.render();
      const pill = document.querySelector('.top .pill');
      if (pill) pill.textContent = `${EXERCISES.filter(e => Store.S.exDone[e.id]).length}/12 exercises`;
    }
  },

  // ---------------- Home ----------------
  showHome() {
    this.view = 'home';
    this.currentEx = null;
    this.consoleView = null;
    const S = Store.S;
    const done = EXERCISES.filter(e => S.exDone[e.id]).length;
    const tasksDone = EXERCISES.reduce((a, e) => a + Progress.stats(e).done, 0);
    const tasksTotal = EXERCISES.reduce((a, e) => a + e.tasks.length, 0);
    const pct = Math.round((tasksDone / tasksTotal) * 100);
    const card = ex => {
      const st = Progress.stats(ex);
      return U.el('a', { class: 'excard' + (st.complete ? ' complete' : ''), href: '#/ex/' + ex.id },
        U.el('div', { class: 'excard-top' }, U.el('span', { class: 'exno' }, String(ex.id).padStart(2, '0')), U.el('span', { class: 'prov ' + ex.provider }, ex.provider === 'zephyra' ? 'Zephyra' : 'Cirrona'),
          st.complete ? U.el('span', { class: 'badge ok' }, '✔ Complete') : st.done ? U.el('span', { class: 'badge info' }, 'In progress') : null),
        U.el('h3', {}, ex.title),
        U.el('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': st.done, 'aria-valuemax': st.total, 'aria-label': 'Tasks completed' }, U.el('span', { style: `width:${(st.done / st.total) * 100}%` })),
        U.el('div', { class: 'muted small' }, `${st.done} of ${st.total} tasks`));
    };
    const root = this.root();
    root.innerHTML = '';
    root.append(this.header(), U.el('main', { class: 'home' },
      U.el('section', { class: 'hero' },
        U.el('div', {},
          U.el('h1', {}, `Welcome, ${Auth.user.name.split(' ')[0]}`),
          U.el('p', {}, 'Exercise 1 runs on a real cloud host (GitHub Pages, free). Exercises 2–12 run in a realistic Zephyra and Cirrona simulator — you get the same steps, rules and error messages as the real consoles, with no account and no bill.'),
          U.el('p', { class: 'muted small' }, 'Tasks are checked automatically as you work. Your progress is saved and shared with your instructor.')),
        U.el('div', { class: 'ring', style: `--p:${pct}`, role: 'img', 'aria-label': `${pct}% of tasks complete` }, U.el('div', {}, U.el('b', {}, pct + '%'), U.el('span', {}, `${done}/12 done`)))),
      U.el('h2', { class: 'sec' }, 'Zephyra Cloud'),
      U.el('div', { class: 'grid-cards' }, ...EXERCISES.filter(e => e.provider === 'zephyra').map(card)),
      U.el('h2', { class: 'sec' }, 'Cirrona Cloud'),
      U.el('div', { class: 'grid-cards' }, ...EXERCISES.filter(e => e.provider === 'cirrona').map(card)),
      U.el('p', { class: 'muted small foot' }, `${CONFIG.INSTITUTION} · Simulator for learning — Zephyra Cloud and Cirrona Cloud are fictional providers created for teaching.`)));
    window.scrollTo(0, 0);
  },

  // ---------------- Exercise ----------------
  showExercise(id) {
    const ex = EXERCISES.find(e => e.id === id);
    this.view = 'ex';
    this.currentEx = id;
    const root = this.root();
    root.innerHTML = '';
    const panel = U.el('aside', { class: 'expanel' },
      U.el('a', { href: '#/', class: 'back' }, '← All exercises'),
      U.el('div', { class: 'exmeta' }, `Exercise ${ex.id} · `, U.el('span', { class: 'prov ' + ex.provider }, ex.provider === 'zephyra' ? 'Zephyra' : 'Cirrona')),
      U.el('h2', {}, ex.title),
      U.el('p', {}, ex.objective),
      U.el('div', { id: 'tasks' }),
      ex.id === 1 ? this.ex1Box() : null,
      U.el('details', { open: true, class: 'steps' }, U.el('summary', {}, 'Step-by-step guide'), U.el('ol', {}, ...ex.steps.map(s => U.el('li', { html: s })))),
      U.el('details', { class: 'concepts' }, U.el('summary', {}, 'Key concepts'), U.el('p', { html: ex.concepts })),
      U.el('div', { class: 'exnav' },
        id > 1 ? U.el('a', { class: 'btn sm ghost', href: '#/ex/' + (id - 1) }, '← Previous') : U.el('span'),
        id < 12 ? U.el('a', { class: 'btn sm ghost', href: '#/ex/' + (id + 1) }, 'Next →') : U.el('span')));
    const con = U.el('section', { class: 'console', 'aria-label': 'Simulated cloud console' });
    root.append(this.header(), U.el('div', { class: 'exview' }, panel, con));
    this.consoleView = new ConsoleView(con, ex.provider, ex.start);
    this.renderTasks();
    if (Progress.evaluate()) this.refresh();
    window.scrollTo(0, 0);
  },

  renderTasks() {
    const box = document.getElementById('tasks');
    if (!box) return;
    const ex = EXERCISES.find(e => e.id === this.currentEx);
    const st = Progress.stats(ex);
    box.innerHTML = '';
    box.append(...[
      U.el('div', { class: 'tasks-h' }, U.el('b', {}, 'Tasks'), U.el('span', { class: 'muted small' }, `${st.done}/${st.total}`)),
      U.el('div', { class: 'bar' }, U.el('span', { style: `width:${(st.done / st.total) * 100}%` })),
      U.el('ul', { class: 'tasklist' }, ...ex.tasks.map(t => U.el('li', { class: Store.S.done[t.id] ? 'ok' : '' }, U.el('span', { class: 'tick', 'aria-hidden': 'true' }, Store.S.done[t.id] ? '✔' : ''), U.el('span', {}, t.text), Store.S.done[t.id] ? U.el('span', { class: 'sr' }, ' (done)') : null))),
      st.complete ? U.el('div', { class: 'done-banner' }, '🎉 Exercise complete! Your instructor can see it.') : null].filter(Boolean));
  },

  // ---------------- Exercise 1: real hosting ----------------
  ex1Box() {
    const S = Store.S;
    const input = U.el('input', { placeholder: 'https://your-username.github.io/cloud-lab-site/', value: S.ex1.url || '', 'aria-label': 'Your web page URL' });
    const status = U.el('div', { class: 'small' });
    const show = () => {
      status.innerHTML = S.ex1.verified ? `<span class="badge ok">Verified</span> ${U.esc(U.fmtTime(S.ex1.verified))}`
        : S.ex1.url ? `<span class="badge warn">Submitted — not verified yet</span> ${U.esc(S.ex1.note || '')}` : '';
    };
    show();
    const verify = async () => {
      let url = input.value.trim();
      if (!/^https:\/\/[^\s/]+\.[^\s]+/.test(url)) { status.innerHTML = '<span class="err-t">Enter the full https:// address of your page.</span>'; return; }
      if (!/\/$/.test(url) && !/\.html?$/.test(url)) url += '/';
      input.value = url;
      status.textContent = 'Checking your page…';
      let verified = false, note = '';
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) note = `The page returned HTTP ${r.status}. If you just enabled Pages, wait 1–2 minutes and try again.`;
        else {
          const html = (await r.text()).toLowerCase();
          if (html.includes(Auth.user.email.toLowerCase())) verified = true;
          else note = `The page is online but does not contain your email (${Auth.user.email}). Add it to the page and commit again.`;
        }
      } catch {
        note = 'Could not read the page automatically (the host may block it, or the URL is wrong). Your instructor will check it manually.';
      }
      S.ex1.url = url;
      S.ex1.note = note;
      if (verified) S.ex1.verified = U.now();
      Tracker.event('ex1url', { url, verified, exercise: 1 });
      Store.changed();
      show();
      if (verified) UI.toast('Your page is live on the cloud and verified!', 'ok', 5000);
    };
    return U.el('div', { class: 'ex1box' },
      U.el('b', {}, 'Your cloud-hosted web page'),
      U.el('button', { class: 'btn', type: 'button', onclick: () => this.downloadStarter() }, '⬇ Download my starter page (index.html)'),
      U.el('label', { class: 'small' }, 'Live URL'),
      U.el('div', { class: 'row' }, input, U.el('button', { class: 'btn primary', type: 'button', onclick: verify }, 'Verify')),
      status,
      S.ex1.url ? U.el('a', { href: S.ex1.url, target: '_blank', rel: 'noopener', class: 'small' }, 'Open my page ↗') : null);
  },
  async downloadStarter() {
    let tpl;
    try { tpl = await (await fetch('student-site-template/index.html', { cache: 'no-store' })).text(); } catch { tpl = null; }
    if (!tpl) { UI.alert('Download failed', 'Could not load the starter template. Check your connection and try again.', 'err'); return; }
    const u = Auth.user;
    const html = tpl.replaceAll('{{NAME}}', U.esc(u.name)).replaceAll('{{EMAIL}}', U.esc(u.email)).replaceAll('{{YEAR}}', String(new Date().getFullYear())).replaceAll('{{COURSE}}', U.esc(CONFIG.COURSE));
    U.download('index.html', html, 'text/html');
  },

  // ---------------- Teacher dashboard ----------------
  async showTeacher() {
    this.view = 'teacher';
    this.currentEx = null;
    const root = this.root();
    root.innerHTML = '';
    const body = U.el('main', { class: 'teacher' }, U.el('h1', {}, 'Class dashboard'), U.el('p', { class: 'muted' }, 'Loading…'));
    root.append(this.header(), body);
    if (!this.isTeacher) { body.lastChild.textContent = 'Teacher access only.'; return; }
    const j = await Tracker.call('summary');
    if (!j.ok) { body.lastChild.textContent = 'Could not load: ' + (j.error || 'tracking is not configured'); return; }
    const rows = j.students || [];
    body.lastChild.remove();
    const exCounts = Array.from({ length: 12 }, (_, i) => rows.filter(r => r['Ex' + (i + 1)]).length);
    const active7 = rows.filter(r => r['Last Seen'] && Date.now() - new Date(r['Last Seen']) < 7 * 864e5).length;
    const totalMin = rows.reduce((a, r) => a + (Number(r['Active Minutes']) || 0), 0);
    body.append(
      U.el('div', { class: 'cards3' },
        U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Students signed in'), U.el('div', { class: 'kpi-v' }, rows.length)),
        U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Active in last 7 days'), U.el('div', { class: 'kpi-v' }, active7)),
        U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Total active hours'), U.el('div', { class: 'kpi-v' }, (totalMin / 60).toFixed(1)))),
      U.el('h2', { class: 'sec' }, 'Completion by exercise'),
      U.el('div', { class: 'exbars' }, ...exCounts.map((n, i) => U.el('div', { class: 'exbar', title: `Exercise ${i + 1}: ${n} students` },
        U.el('div', { class: 'exbar-fill', style: `height:${rows.length ? (n / rows.length) * 100 : 0}%` }), U.el('span', { class: 'exbar-n' }, n), U.el('span', { class: 'exbar-l' }, 'E' + (i + 1))))));
    const q = U.el('input', { placeholder: 'Search name or email…', 'aria-label': 'Search students' });
    const tableBox = U.el('div', { class: 'gridwrap' });
    const draw = () => {
      const f = q.value.toLowerCase();
      const list = rows.filter(r => !f || String(r.Name).toLowerCase().includes(f) || String(r.Email).toLowerCase().includes(f))
        .sort((a, b) => (Number(b['Exercises Done']) || 0) - (Number(a['Exercises Done']) || 0));
      tableBox.innerHTML = '';
      tableBox.append(UI.table(['Name', 'Email', 'Done', ...Array.from({ length: 12 }, (_, i) => 'E' + (i + 1)), 'Tasks', 'Active (min)', 'Logins', 'Last seen', 'Exercise 1 page'],
        list.map(r => [U.esc(r.Name), `<span class="small">${U.esc(r.Email)}</span>`, `<b>${Number(r['Exercises Done']) || 0}</b>/12`,
          ...Array.from({ length: 12 }, (_, i) => (r['Ex' + (i + 1)] ? `<span class="tick-ok" title="${U.esc(U.fmtTime(r['Ex' + (i + 1)]))}">✔</span>` : '')),
          r['Tasks Done'] || 0, r['Active Minutes'] || 0, r.Logins || 0, U.esc(U.fmtTime(r['Last Seen'])),
          r['Ex1 URL'] ? `<a href="${U.esc(r['Ex1 URL'])}" target="_blank" rel="noopener">open</a> ${r['Ex1 Verified'] === 'Yes' ? '✔' : '<span class="badge warn">check</span>'}` : '—'])));
    };
    q.addEventListener('input', draw);
    const csv = () => {
      const cols = ['Name', 'Email', 'Exercises Done', 'Tasks Done', 'Active Minutes', 'Logins', 'First Seen', 'Last Seen', 'Ex1 URL', 'Ex1 Verified', ...Array.from({ length: 12 }, (_, i) => 'Ex' + (i + 1))];
      const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      U.download('cloud-lab-progress.csv', [cols.join(',')].concat(rows.map(r => cols.map(c => esc(r[c])).join(','))).join('\n'), 'text/csv');
    };
    body.append(U.el('h2', { class: 'sec' }, 'Students'), U.el('div', { class: 'row' }, q, U.el('button', { class: 'btn', type: 'button', onclick: csv }, '⬇ Export CSV')), tableBox,
      U.el('p', { class: 'muted small' }, 'Full event log (every task, exercise and login with timestamps) is in the "Events" sheet of your Google Sheet.'));
    draw();
  },
};

App.start();
