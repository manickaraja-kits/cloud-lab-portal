'use strict';
// ============================================================
//  Simulated cloud console framework
//  Services register resource "types" (schema: fields, columns,
//  actions); ConsoleView renders them generically.
// ============================================================
const Sim = {
  services: { zephyra: [], cirrona: [] },
  register(provider, svc) { this.services[provider].push(svc); },

  defaultPage(server) {
    const pages = {
      nginx: '<!DOCTYPE html><html><head><title>Welcome to nginx!</title></head><body style="font-family:sans-serif;width:35em;margin:2em auto"><h1>Welcome to nginx!</h1><p>If you see this page, the nginx web server is successfully installed and working. Further configuration is required.</p><p><em>Thank you for using nginx.</em></p></body></html>',
      httpd: '<!DOCTYPE html><html><head><title>Test Page</title></head><body style="font-family:sans-serif;margin:2em"><h1>It works!</h1><p>This is the default Apache HTTP Server (httpd) test page.</p></body></html>',
      apache2: '<!DOCTYPE html><html><head><title>Apache2 Ubuntu Default Page</title></head><body style="font-family:sans-serif;margin:2em"><h1 style="background:#c8102e;color:#fff;padding:12px">Apache2 Default Page — It works!</h1><p>This is the default welcome page used to test the correct operation of the Apache2 server after installation on Ubuntu systems.</p></body></html>',
      iis: '<!DOCTYPE html><html><head><title>IIS Windows Server</title></head><body style="font-family:Segoe UI,sans-serif;background:#0078d4;color:#fff;text-align:center;padding:4em"><h1>Internet Information Services</h1><p>Welcome — IIS is running on Windows Server.</p></body></html>',
    };
    return pages[server] || pages.nginx;
  },
  wrapPage(page, server) {
    if (!page) return Sim.defaultPage(server);
    return /<html|<body|<h\d|<p|<div/i.test(page) ? page : `<html><body style="font-family:sans-serif;margin:2em">${U.esc(page)}</body></html>`;
  },

  // ---- simulated Linux shell (used by Compute and Cirrona VMs) ----
  linuxShell({ user, host, distro, web, privateIp, onChange }) {
    const deb = distro === 'ubuntu' || distro === 'debian';
    const osName = distro === 'ubuntu' ? 'Ubuntu 24.04 LTS' : distro === 'debian' ? 'Debian GNU/Linux 12' : 'Zephyra Linux 2025';
    const known = ['nginx', 'git', 'curl', 'htop', 'tree', 'unzip', 'nodejs', 'python3', 'wget', 'docker'].concat(deb ? ['apache2'] : ['httpd']);
    web.installed ||= {};
    const docroot = s => (s === 'nginx' && !deb ? '/usr/share/nginx/html' : '/var/www/html');
    const files = ['.bash_logout', '.bash_profile', '.bashrc'];
    const HELP = [
      'Simulated shell — supported commands:',
      '  whoami, hostname, pwd, ls, uname -a, date, uptime, df -h, free -m, ip a, cat /etc/os-release',
      `  sudo ${deb ? 'apt update | sudo apt install -y <pkg>' : 'dnf update -y | sudo dnf install -y <pkg>'}   (try nginx${deb ? ' or apache2' : ' or httpd'})`,
      '  sudo systemctl start|stop|restart|enable|status <service>',
      '  curl localhost',
      `  echo "<h1>Hello</h1>" | sudo tee <document-root>/index.html`,
      '  touch <file>, mkdir <dir>, clear, exit',
    ].join('\n');
    return c => {
      c = c.replace(/\s+/g, ' ').trim();
      if (!c) return '';
      if (c === 'help') return HELP;
      if (c === 'whoami') return user;
      if (c === 'hostname') return host;
      if (c === 'pwd') return '/home/' + user;
      if (/^ls( -[a-z]+)?$/.test(c)) return c.includes('a') ? ['.', '..'].concat(files).join('  ') : files.filter(f => !f.startsWith('.')).join('  ');
      if (c === 'uname -a') return `Linux ${host} 6.8.0-1012-${deb ? 'zephyra' : 'zephyra'} #13 SMP x86_64 GNU/Linux`;
      if (c === 'uname') return 'Linux';
      if (c === 'date') return new Date().toString();
      if (c === 'uptime') return ` ${new Date().toTimeString().slice(0, 8)} up 0:${String(3 + U.rnd(50)).padStart(2, '0')},  1 user,  load average: 0.0${U.rnd(9)}, 0.01, 0.00`;
      if (c === 'df -h') return 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/xvda1      8.0G  1.6G  6.4G  20% /\ntmpfs           475M     0  475M   0% /dev/shm';
      if (c === 'free -m') return '               total        used        free      shared  buff/cache   available\nMem:             949         178         512           0         258         640\nSwap:              0           0           0';
      if (c === 'ip a' || c === 'ifconfig' || c === 'hostname -I') return `2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 9001\n    inet ${privateIp}/24 scope global dynamic eth0`;
      if (c === 'cat /etc/os-release') return `NAME="${osName}"\nPRETTY_NAME="${osName}"`;
      if (/^(touch|mkdir( -p)?) (\S+)$/.test(c)) { files.push(c.split(' ').pop()); return ''; }
      if (/^cd\b/.test(c)) return '';
      if (/^sudo (su|-i)$/.test(c)) return '(root shell not simulated — use sudo before each command)';

      let m = c.match(/^(sudo )?(apt|apt-get|yum|dnf) (install|update|upgrade)(.*)$/);
      if (m) {
        const [, sudo, tool, verb, rest] = m;
        if (deb && !/apt/.test(tool)) return `${tool}: command not found\n(Hint: this is ${osName} — use apt)`;
        if (!deb && /apt/.test(tool)) return `${tool}: command not found\n(Hint: this is ${osName} — use dnf or yum)`;
        if (!sudo) return deb
          ? 'E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: Unable to acquire the dpkg frontend lock, are you root?'
          : 'Error: This command has to be run with superuser privileges (under the root user on most systems).';
        if (verb !== 'install') return deb
          ? 'Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease\nReading package lists... Done\nAll packages are up to date.'
          : 'Last metadata expiration check: 0:01:12 ago.\nDependencies resolved.\nNothing to do.\nComplete!';
        const pkgs = rest.split(' ').filter(x => x && !x.startsWith('-'));
        if (!pkgs.length) return 'Error: Need to pass a list of pkgs to install';
        const out = [];
        for (const p of pkgs) {
          if (!known.includes(p)) {
            out.push(deb ? `E: Unable to locate package ${p}` : `No match for argument: ${p}\nError: Unable to find a match: ${p}`);
            continue;
          }
          web.installed[p] = true;
          out.push(deb ? `Reading package lists... Done\nThe following NEW packages will be installed: ${p}\nSetting up ${p} ...` : `Dependencies resolved.\nInstalling: ${p}.x86_64\nComplete!`);
          if (deb && (p === 'nginx' || p === 'apache2')) {
            web.server = p; web.running = true;
            out.push(`(On ${osName}, ${p} is started automatically after installation)`);
          }
        }
        onChange();
        return out.join('\n');
      }

      m = c.match(/^(sudo )?systemctl (start|stop|restart|enable --now|enable|status) (\S+?)(\.service)?$/);
      if (m) {
        const [, sudo, verb, svc] = m;
        if (['sshd', 'ssh'].includes(svc)) return verb === 'status' ? `● ${svc}.service - OpenSSH server daemon\n     Active: active (running)` : '';
        if (!['nginx', 'httpd', 'apache2', 'docker'].includes(svc) || !web.installed[svc])
          return `Failed to ${verb.split(' ')[0]} ${svc}.service: Unit ${svc}.service not found.${['nginx', 'httpd', 'apache2'].includes(svc) ? '\n(Hint: install the package first)' : ''}`;
        if (verb === 'status') {
          const on = web.running && web.server === svc;
          return `● ${svc}.service - The ${svc} HTTP and reverse proxy server\n     Loaded: loaded (/usr/lib/systemd/system/${svc}.service; ${web.enabled ? 'enabled' : 'disabled'})\n     Active: ${on ? 'active (running) since ' + new Date().toUTCString() : 'inactive (dead)'}`;
        }
        if (!sudo) return `Failed to ${verb.split(' ')[0]} ${svc}.service: Access denied\n(Hint: use sudo)`;
        if (verb === 'stop') { if (web.server === svc) web.running = false; }
        else if (verb === 'enable') { web.enabled = true; onChange(); return `Created symlink /etc/systemd/system/multi-user.target.wants/${svc}.service → /usr/lib/systemd/system/${svc}.service.`; }
        else { if (svc !== 'docker') { web.server = svc; web.running = true; } if (verb === 'enable --now') web.enabled = true; }
        onChange();
        return '';
      }

      if (/^curl( -s| -i)? (http:\/\/)?(localhost|127\.0\.0\.1)(:80)?\/?$/.test(c))
        return web.running
          ? Sim.wrapPage(web.page, web.server).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
          : 'curl: (7) Failed to connect to localhost port 80 after 0 ms: Connection refused';
      if (/^curl /.test(c)) return 'curl: (6) Could not resolve host (simulated shell only supports curl localhost)';

      m = c.match(/^echo (.+?) \| sudo tee (\S+)$/);
      if (m) {
        const text = m[1].replace(/^(['"])(.*)\1$/, '$2');
        const path = m[2];
        if (!/\/index\.html$/.test(path)) return text;
        if (!web.server) return `tee: ${path}: No such file or directory\n(Hint: install a web server first)`;
        const want = docroot(web.server) + '/index.html';
        if (path !== want) return `tee: ${path}: No such file or directory\n(Hint: the document root for ${web.server} here is ${docroot(web.server)})`;
        web.page = text;
        onChange();
        return text;
      }
      if (/^echo .+ > \S+$/.test(c)) return 'bash: permission denied (Hint: use  echo "..." | sudo tee <file>)';
      if (/^echo( |$)/.test(c)) return c.slice(5).replace(/^(['"])(.*)\1$/, '$2');
      if (/^sudo /.test(c)) return `sudo: ${c.split(' ')[1]}: command not found`;
      return `-bash: ${c.split(' ')[0]}: command not found  (type 'help')`;
    };
  },

  openShell({ title, user, host, distro, web, privateIp, onChange }) {
    const handler = Sim.linuxShell({ user, host, distro, web, privateIp, onChange });
    const banner = distro === 'ubuntu'
      ? `Welcome to Ubuntu 24.04 LTS (GNU/Linux x86_64)  — simulated\n\n * Documentation:  https://help.ubuntu.com\n\nType 'help' to see the commands this simulator understands.`
      : distro === 'debian'
        ? `Linux ${host} 6.1.0 x86_64  — Debian GNU/Linux 12 (simulated)\nType 'help' to see the commands this simulator understands.`
        : `Zephyra Linux 2025 (simulated)\n\nType 'help' to see the commands this simulator understands.`;
    UI.terminal({ title, banner, prompt: `[${user}@${host} ~]$`, onCommand: handler });
  },

  rdpDesktop({ title, web, onChange }) {
    const status = U.el('div', { class: 'rdp-status' }, web.running ? '✔ Web Server (IIS) role installed and running' : 'Web Server (IIS) role: not installed');
    const btn = U.el('button', {
      class: 'btn primary', type: 'button',
      onclick: () => {
        web.installed ||= {}; web.installed.iis = true; web.server = 'iis'; web.running = true;
        status.textContent = '✔ Install-WindowsFeature -Name Web-Server -IncludeManagementTools … Success. IIS is running.';
        onChange();
      },
    }, 'Add Roles and Features → Web Server (IIS)');
    const desk = U.el('div', { class: 'rdp' },
      U.el('div', { class: 'rdp-win' },
        U.el('div', { class: 'rdp-title' }, 'Server Manager — Dashboard'),
        U.el('div', { class: 'rdp-body' },
          U.el('h4', {}, 'WELCOME TO SERVER MANAGER'),
          U.el('p', {}, '1  Configure this local server'),
          U.el('p', {}, '2  Add roles and features'), btn, status)),
      U.el('div', { class: 'rdp-bar' }, '⊞  🔍  📁  ⚙', U.el('span', {}, new Date().toLocaleTimeString().slice(0, 5))));
    UI.modal({ title, body: desk, wide: true, buttons: [{ label: 'Disconnect' }] });
  },

  chart(series, { label = '', max = 100, color = 'var(--accent)' } = {}) {
    const w = 560, h = 160, n = series.length;
    const pts = series.map((v, i) => `${(i / (n - 1)) * w},${h - (v / max) * (h - 10)}`).join(' ');
    return `<figure class="chart"><figcaption>${U.esc(label)}</figcaption><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${U.esc(label)}">
      <line x1="0" y1="${h - 1}" x2="${w}" y2="${h - 1}" stroke="currentColor" opacity=".2"/>
      <line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="currentColor" opacity=".08"/>
      <polyline fill="none" stroke="${color}" stroke-width="2" points="${pts}"/></svg>
      <div class="chart-ax"><span>-60 min</span><span>now</span></div></figure>`;
  },
};

// ============================================================
//  ConsoleView — renders a provider console into an element
// ============================================================
class ConsoleView {
  constructor(el, provider, startService) {
    this.el = el;
    this.p = provider;
    this.svc = startService || Sim.services[provider][0].id;
    this.tab = null;
    Store.S.visited[`${this.p}:${this.svc}`] = true;
    this.render();
  }
  get svcObj() { return Sim.services[this.p].find(s => s.id === this.svc) || Sim.services[this.p][0]; }

  open(id) {
    this.svc = id;
    this.tab = null;
    Store.S.visited[`${this.p}:${id}`] = true;
    Store.changed();
  }

  render() {
    const S = Store.S;
    const svc = this.svcObj;
    const zp = this.p === 'zephyra';
    const region = zp ? U.el('select', { class: 'cregion', 'aria-label': 'Region' },
      ...ZP_REGIONS.map(([v, l]) => U.el('option', { value: v, selected: v === S.region }, `${l} (${v})`))) : null;
    if (region) region.addEventListener('change', () => {
      S.region = region.value;
      if (region.value !== 'in-south-1') S.flags.regionChanged = true;
      UI.toast('Region switched to ' + region.value, 'info');
      Store.changed();
    });
    const bar = U.el('div', { class: 'cbar' },
      U.el('div', { class: 'clogo' }, zp ? 'Zephyra Cloud' : 'Cirrona Cloud'),
      U.el('span', { class: 'csim' }, 'SIMULATOR'),
      U.el('div', { class: 'cspacer' }),
      U.el('span', { class: 'cip', title: 'Your simulated public IP — use it for "My IP" firewall rules' }, 'My IP: ' + S.myIp),
      zp ? region : U.el('span', { class: 'csub' }, 'Cirrona for Students'),
      U.el('span', { class: 'cacct' }, zp ? `Account ${S.account}` : `${S.tenant}.dir.cirrona.example`));

    const nav = U.el('nav', { class: 'cnav', 'aria-label': 'Services' },
      ...Sim.services[this.p].map(s => U.el('button', {
        class: 'cnav-i' + (s.id === svc.id ? ' on' : ''), type: 'button', onclick: () => this.open(s.id),
      }, U.el('span', { class: 'ico' }, s.icon), s.name)));

    const main = U.el('main', { class: 'cmain' });
    main.append(U.el('div', { class: 'chead' }, U.el('h2', {}, svc.name), svc.desc ? U.el('p', { class: 'muted' }, svc.desc) : null));
    if (svc.page) main.append(svc.page(S, this));
    if (svc.tools?.length) {
      main.append(U.el('div', { class: 'ctools' }, ...svc.tools.map(t =>
        U.el('button', { class: 'btn', type: 'button', onclick: () => this.runTool(t) }, t.label))));
    }
    const types = svc.types || [];
    if (types.length) {
      if (!this.tab || !types.some(t => t.type === this.tab)) this.tab = types[0].type;
      if (types.length > 1) {
        main.append(U.el('div', { class: 'ctabs', role: 'tablist' }, ...types.map(t =>
          U.el('button', { class: 'ctab' + (t.type === this.tab ? ' on' : ''), type: 'button', role: 'tab', onclick: () => { this.tab = t.type; this.render(); } },
            `${t.label} (${Store.list(t.type).length})`))));
      }
      main.append(this.renderType(types.find(t => t.type === this.tab)));
    }
    this.el.innerHTML = '';
    this.el.className = 'console ' + this.p;
    this.el.append(bar, U.el('div', { class: 'cbody' }, nav, main));
  }

  renderType(ty) {
    const S = Store.S;
    const list = Store.list(ty.type);
    const wrap = U.el('div', { class: 'cres' });
    wrap.append(U.el('div', { class: 'ttools' },
      U.el('h3', {}, `${ty.label} (${list.length})`),
      U.el('div', { class: 'cspacer' }),
      ty.create === false ? null : U.el('button', { class: 'btn primary', type: 'button', onclick: () => this.create(ty) }, ty.createLabel || 'Create ' + ty.singular)));
    if (ty.note) wrap.append(U.el('div', { class: 'cnote', html: typeof ty.note === 'function' ? ty.note(S) : ty.note }));
    const cols = ty.columns || [['name', 'Name']];
    const t = U.el('table', { class: 'grid' });
    t.append(U.el('tr', {}, ...cols.map(c => U.el('th', {}, c[1]))));
    if (!list.length) {
      t.append(U.el('tr', {}, U.el('td', { colspan: cols.length, class: 'empty' }, `No ${ty.label.toLowerCase()} yet. Click "${ty.createLabel || 'Create ' + ty.singular}" to add one.`)));
    }
    for (const r of list) {
      const tr = U.el('tr', { class: ty.dim && ty.dim(r) ? 'dim' : '' });
      cols.forEach((c, i) => {
        const v = c[2] ? c[2](r, S) : U.esc(r[c[0]] ?? '—');
        if (i === 0) tr.append(U.el('td', {}, U.el('a', { href: 'javascript:void 0', class: 'rlink', onclick: () => this.detail(ty, r) }, U.el('span', { html: v }))));
        else tr.append(U.el('td', { html: v === '' ? '—' : v }));
      });
      t.append(tr);
    }
    wrap.append(U.el('div', { class: 'gridwrap' }, t));
    if (list.length) wrap.append(U.el('div', { class: 'muted small' }, 'Click a name to see details and actions.'));
    return wrap;
  }

  create(ty) {
    const fields = typeof ty.fields === 'function' ? ty.fields(Store.S) : ty.fields;
    UI.form({
      title: ty.createLabel || 'Create ' + ty.singular, fields, wide: ty.wide, intro: ty.intro, submitLabel: ty.submitLabel || 'Create',
      onSubmit: v => {
        const S = Store.S;
        const name = ty.autoName ? ty.autoName(v, S) : v.name;
        if (ty.unique !== false && name && Store.list(ty.type).some(r => String(r.name).toLowerCase() === String(name).toLowerCase()))
          return `A ${ty.singular} named "${name}" already exists.`;
        if (ty.validate) { const e = ty.validate(v, S); if (e) return e; }
        const r = { id: U.uid(ty.prefix || ty.type + '-', ty.idLen || 8), ...v, name, created: U.now() };
        if (ty.onCreate) { const e = ty.onCreate(r, S); if (typeof e === 'string') return e; }
        Store.list(ty.type).push(r);
        Store.changed();
        UI.toast(`${ty.singular[0].toUpperCase() + ty.singular.slice(1)} "${r.name}" created`, 'ok');
        ty.afterCreate?.(r, S);
      },
    });
  }

  detail(ty, r) {
    const S = Store.S;
    const tbl = U.el('table', { class: 'kv' });
    const add = (k, v) => tbl.append(U.el('tr', {}, U.el('th', {}, k), U.el('td', { html: v })));
    add('ID', `<code>${U.esc(r.id)}</code>`);
    if (ty.details) ty.details(r, S).forEach(([k, v]) => add(k, v));
    else for (const [k, v] of Object.entries(r)) {
      if (k === 'id' || (ty.hide || []).includes(k)) continue;
      add(U.human(k), U.fmtVal(v));
    }
    const actions = (ty.actions || []).filter(a => !a.when || a.when(r, S));
    const btns = actions.map(a => ({ label: a.label, kind: a.kind || '', onClick: close => { close(); this.runAction(ty, a, r); } }));
    if (ty.deletable !== false) btns.push({ label: ty.deleteLabel || 'Delete', kind: 'danger', onClick: close => { close(); this.del(ty, r); } });
    btns.push({ label: 'Close' });
    UI.modal({ title: `${ty.singular[0].toUpperCase() + ty.singular.slice(1)}: ${r.name}`, body: tbl, wide: true, buttons: btns });
  }

  runAction(ty, a, r) {
    const S = Store.S;
    const done = res => {
      if (res && res.error) { UI.alert(a.errorTitle || 'Could not complete the action', res.error, 'err'); Store.changed(); return; }
      if (typeof res === 'string' && res) UI.toast(res, 'ok');
      Store.changed();
    };
    const fields = typeof a.fields === 'function' ? a.fields(r, S) : a.fields;
    if (fields) {
      UI.form({
        title: `${a.label} — ${r.name}`, fields, values: a.values ? a.values(r, S) : {}, submitLabel: a.submit || 'Save', wide: a.wide, intro: a.intro,
        onSubmit: v => { const res = a.run(r, S, v); if (res && res.formError) return res.formError; done(res); },
      });
    } else done(a.run(r, S));
  }

  del(ty, r) {
    const S = Store.S;
    const why = ty.canDelete ? ty.canDelete(r, S) : null;
    if (why) { UI.alert('Cannot delete', why, 'err'); return; }
    UI.confirm(`Delete ${ty.singular}?`, `${ty.deleteWarn ? ty.deleteWarn(r, S) + '<br><br>' : ''}Delete <b>${U.esc(r.name)}</b>? This cannot be undone.`, () => {
      Store.remove(ty.type, r.id);
      ty.onDelete?.(r, S);
      Store.changed();
      UI.toast(`Deleted ${r.name}`, 'info');
    });
  }

  runTool(t) {
    const S = Store.S;
    const show = res => {
      if (!res) { Store.changed(); return; }
      if (res.error) UI.alert(t.label, res.error, 'err');
      else if (res.html) UI.modal({ title: res.title || t.label, body: res.html, wide: true });
      Store.changed();
    };
    if (t.fields) {
      const fields = typeof t.fields === 'function' ? t.fields(S) : t.fields;
      UI.form({ title: t.label, fields, submitLabel: t.submit || 'Run', intro: t.intro, onSubmit: v => { const r = t.run(S, v); if (r && r.formError) return r.formError; show(r); } });
    } else show(t.run(S));
  }
}

const ZP_REGIONS = [
  ['in-south-1', 'India South (Chennai)'], ['in-west-1', 'India West (Mumbai)'], ['as-east-1', 'Asia East (Singapore)'],
  ['eu-west-1', 'Europe West (Dublin)'], ['us-east-1', 'US East (Virginia)'], ['us-west-1', 'US West (Oregon)'],
];
