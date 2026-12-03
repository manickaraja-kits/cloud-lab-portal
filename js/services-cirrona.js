'use strict';
// ============================================================
//  Simulated Cirrona Cloud services
// ============================================================
const CRH = (() => {
  const L = t => Store.list(t);
  const G = (t, id) => Store.get(t, id);
  const nm = (t, id, d = '—') => U.esc(G(t, id)?.name ?? d);
  const badge = (txt, kind = '') => `<span class="badge ${kind}">${U.esc(txt)}</span>`;
  const REGIONS = ['Central India', 'South India', 'East US', 'West Europe', 'Southeast Asia'];
  const rgField = { name: 'rg', label: 'Resource group', type: 'select', required: true, options: () => L('rg').map(g => ({ value: g.id, label: g.name })), empty: '— create a resource group first —', help: 'Create one under <b>Resource groups</b> if the list is empty.' };
  const regionField = { name: 'region', label: 'Region', type: 'select', options: REGIONS, default: () => G('rg', L('rg')[0]?.id)?.region || 'Central India' };

  function portMatch(spec, port) {
    spec = String(spec).trim();
    if (spec === '*' || spec.toLowerCase() === 'any') return true;
    return spec.split(',').some(p => {
      p = p.trim();
      if (p.includes('-')) { const [a, b] = p.split('-').map(Number); return port >= a && port <= b; }
      return Number(p) === port;
    });
  }
  function srcMatch(spec, ip) {
    const s = String(spec).trim();
    const l = s.toLowerCase();
    if (['*', 'any', 'internet'].includes(l)) return l !== 'internet' || !isPrivate(ip);
    if (l === 'virtualnetwork') return isPrivate(ip);
    if (s.includes('/')) return U.ipInCidr(ip, s);
    return s === ip;
  }
  const isPrivate = ip => ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some(c => U.ipInCidr(ip, c));
  function nsgEval(nsg, direction, port, ip) {
    const rules = [...(nsg.rules || [])].filter(r => r.direction === direction).sort((a, b) => a.priority - b.priority);
    for (const r of rules) if (portMatch(r.port, port) && srcMatch(r.source, ip)) return { access: r.access, rule: `${r.name} (priority ${r.priority})` };
    if (direction === 'Inbound') return isPrivate(ip) ? { access: 'Allow', rule: 'AllowVnetInBound (65000, default)' } : { access: 'Deny', rule: 'DenyAllInBound (65500, default)' };
    return { access: 'Allow', rule: 'AllowInternetOutBound (65001, default)' };
  }
  function vmReach(vm, port, S) {
    if (vm.power !== 'running') return { ok: false, reason: `The VM is ${vm.power}. Start it first.` };
    if (!vm.publicIp) return { ok: false, reason: 'The VM has no public IP address, so it cannot be reached from the internet.' };
    const nsgs = [G('nsg', vm.nsgId)].filter(Boolean);
    const sub = vm.subnet && G('csubnet', vm.subnet);
    if (sub?.nsg && G('nsg', sub.nsg)) nsgs.push(G('nsg', sub.nsg));
    for (const n of nsgs) {
      const r = nsgEval(n, 'Inbound', port, S.myIp);
      if (r.access !== 'Allow') return { ok: false, reason: `Connection timed out.\nNetwork security group "${n.name}" blocked port ${port} from your IP ${S.myIp}.\nMatched rule: ${r.rule}.\n\nFix: Network security groups → ${n.name} → Add inbound rule allowing port ${port}.` };
    }
    return { ok: true };
  }
  const SKU_MAX = { F1: 1, B1: 3, S1: 10, P1: 30 };
  const SKU_LABEL = { F1: 'F1 (Free) — shared, 60 CPU min/day', B1: 'B1 (Basic) — ~$13/month', S1: 'S1 (Standard) — ~$70/month, autoscale', P1: 'P1 (Premium) — ~$113/month' };
  const DIR_ROLES = ['None', 'Global Administrator', 'User Administrator', 'Global Reader', 'Security Reader'];
  function groupMembers(g) {
    if (!g) return [];
    if (g.membership === 'Dynamic User') {
      const m = /^user\.(department|jobTitle|usageLocation)\s+-eq\s+"([^"]*)"$/.exec((g.rule || '').trim());
      if (!m) return [];
      return L('diruser').filter(u => String(u[m[1]] || '').toLowerCase() === m[2].toLowerCase()).map(u => u.id);
    }
    return g.members || [];
  }
  function effectiveRoles(userId, scope) {
    return L('rbac').filter(a => (a.scope === scope || a.scope === 'subscription') &&
      (a.principal === 'u:' + userId || (a.principal.startsWith('g:') && groupMembers(G('dirgroup', a.principal.slice(2))).includes(userId))))
      .map(a => ({ role: a.role, via: a.principal.startsWith('g:') ? 'group ' + (G('dirgroup', a.principal.slice(2))?.name || '?') : 'direct', scope: a.scope }));
  }
  return { L, G, nm, badge, REGIONS, rgField, regionField, nsgEval, vmReach, portMatch, SKU_MAX, SKU_LABEL, DIR_ROLES, groupMembers, effectiveRoles, isPrivate };
})();

(() => {
  const { L, G, nm, badge, rgField, regionField } = CRH;
  const tagFields = [{ name: 'key', label: 'Name', required: true }, { name: 'value', label: 'Value' }];
  const inRg = (t, rgId) => L(t).filter(r => r.rg === rgId);
  const AZ_TYPES = ['cvm', 'nsg', 'stacct', 'vnet', 'plan', 'webapp'];

  // ======================= Resource groups =======================
  Sim.register('cirrona', {
    id: 'rg', name: 'Resource groups', icon: '📦', desc: 'A resource group is a logical container for related Cirrona resources. Deleting it deletes everything inside.',
    types: [{
      type: 'rg', label: 'Resource groups', singular: 'resource group', prefix: 'rg-', createLabel: 'Create resource group',
      fields: [
        { name: 'name', label: 'Resource group name', required: true, default: 'rg-cclab', validate: v => (/^[\w.()-]{1,89}[\w()-]$/.test(v) ? null : 'Letters, digits, _ - . ( ) — cannot end with a period') },
        { name: 'region', label: 'Region', type: 'select', options: CRH.REGIONS },
        { name: 'tags', label: 'Tags', type: 'list', fields: tagFields, addLabel: 'Add tag', default: [{ key: 'owner', value: '' }, { key: 'course', value: '24CS2013' }], help: 'Tags help organise resources and track costs, e.g. owner, environment, course.' },
      ],
      columns: [['name', 'Name'], ['region', 'Location'], ['count', 'Resources', r => AZ_TYPES.reduce((a, t) => a + inRg(t, r.id).length, 0)], ['tags', 'Tags', r => (r.tags || []).map(t => badge(`${t.key}: ${t.value}`)).join(' ') || '—']],
      actions: [{ label: 'Edit tags', fields: [{ name: 'tags', label: 'Tags', type: 'list', fields: tagFields, addLabel: 'Add tag' }], values: r => ({ tags: r.tags }), run: (r, S, v) => { r.tags = v.tags; return 'Tags saved'; } }],
      deleteWarn: r => `⚠ All ${AZ_TYPES.reduce((a, t) => a + inRg(t, r.id).length, 0)} resource(s) in this group will also be deleted.`,
      onDelete: r => {
        for (const t of AZ_TYPES) Store.S.res[t] = L(t).filter(x => x.rg !== r.id);
        Store.S.res.container = L('container').filter(c => G('stacct', c.account));
        Store.S.res.azsub = L('csubnet').filter(s => G('vnet', s.vnet));
        Store.S.res.rbac = L('rbac').filter(a => a.scope !== r.id);
      },
    }],
  });

  // ======================= Dashboard =======================
  const TILES = ['Resource groups', 'All resources', 'Cost Management', 'Service Health', 'Clock', 'Markdown', 'Quickstart center', 'Virtual machines'];
  Sim.register('cirrona', {
    id: 'dash', name: 'Dashboard', icon: '📊', desc: 'Build a custom portal dashboard by pinning tiles.',
    types: [{
      type: 'dash', label: 'Dashboards', singular: 'dashboard', prefix: 'dash-', createLabel: 'New dashboard',
      fields: [{ name: 'name', label: 'Dashboard name', required: true, default: 'My Cloud Lab' }, { name: 'tiles', label: 'Tiles (Tile Gallery)', type: 'multiselect', options: TILES, default: ['Resource groups'] }, { name: 'shared', label: '', type: 'checkbox', text: 'Share (publish) this dashboard' }],
      columns: [['name', 'Name'], ['tiles', 'Tiles', r => (r.tiles || []).length], ['shared', 'Visibility', r => (r.shared ? 'Shared' : 'Private')]],
      details: (r, S) => [['Tiles', `<div class="tiles">${(r.tiles || []).map(t => `<div class="tile"><b>${U.esc(t)}</b><div class="small muted">${t === 'Clock' ? new Date().toLocaleTimeString() : t === 'Resource groups' ? L('rg').length + ' groups' : t === 'All resources' ? AZ_TYPES.reduce((a, x) => a + L(x).length, 0) + ' resources' : t === 'Cost Management' ? 'Credits remaining: $' + Math.max(0, 100 - (S.flags.cirSpend || 0) / 4).toFixed(2) : '✓'}</div></div>`).join('')}</div>`]],
      actions: [{ label: 'Edit tiles', fields: [{ name: 'tiles', label: 'Tiles', type: 'multiselect', options: TILES }], values: r => ({ tiles: r.tiles }), run: (r, S, v) => { r.tiles = v.tiles; return 'Dashboard saved'; } }],
    }],
  });

  // ======================= Cost Management =======================
  const MONTHLY = r => ({ cvm: r.power === 'running' ? { 'B1-small': 7.59, 'B2-medium': 30.37, 'D2-large': 70.08 }[r.size] || 0 : 0, plan: { F1: 0, B1: 13.14, S1: 69.35, P1: 113.15 }[r.sku] * (r.instances || 1), stacct: 0.5, vnet: 0, nsg: 0 });
  Sim.register('cirrona', {
    id: 'cost', name: 'Cost Management', icon: '💲', desc: 'Track spending against your Cirrona for Students credit ($100). Estimates are for learning only.',
    page: S => {
      S.flags.costViewed = true;
      let total = 0;
      const rows = [];
      for (const t of ['cvm', 'plan', 'stacct']) for (const r of L(t)) {
        const m = MONTHLY(r)[t] || 0; total += m;
        rows.push([U.esc(r.name), { cvm: 'Virtual machine', plan: 'Web app plan', stacct: 'Storage account' }[t], nm('rg', r.rg), '$' + m.toFixed(2)]);
      }
      S.flags.cirSpend = total;
      return U.el('div', {},
        U.el('div', { class: 'cards3' },
          U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Credit remaining'), U.el('div', { class: 'kpi-v' }, '$' + Math.max(0, 100 - total / 4).toFixed(2))),
          U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Forecast (per month)'), U.el('div', { class: 'kpi-v' + (total > 20 ? ' err-t' : '') }, '$' + total.toFixed(2))),
          U.el('div', { class: 'kpi' }, U.el('div', { class: 'kpi-l' }, 'Subscription'), U.el('div', { class: 'kpi-v small' }, 'Cirrona for Students'))),
        rows.length ? UI.table(['Resource', 'Type', 'Resource group', 'Est. monthly cost'], rows) : U.el('p', { class: 'muted' }, 'No billable resources yet.'),
        U.el('p', { class: 'muted small' }, 'Tip: stop (deallocate) VMs and scale Web app plans back to F1 when you finish a lab.'));
    },
  });

  // ======================= Cloud Shell =======================
  function cirCli(c) {
    const S = Store.S;
    if (!c) return '';
    if (c === 'help') return 'Simulated Cirrona Cloud Shell (Bash). Try:\n  cir account show\n  cir group list -o table\n  cir group create --name rg-demo --location centralindia\n  cir vm list -o table\n  cir storage account list -o table\n  cir network vnet list -o table\n  cir webapp list -o table\n  cir directory user list -o table';
    if (!c.startsWith('cir ')) return `bash: ${c.split(' ')[0]}: command not found (type 'help')`;
    S.flags.cirCli = true;
    const table = c.includes('-o table') || c.includes('--output table');
    const out = (rows, cols) => (table
      ? [cols.join('    '), cols.map(x => '-'.repeat(x.length)).join('    ')].concat(rows.map(r => cols.map(k => String(r[k] ?? '')).join('    '))).join('\n')
      : JSON.stringify(rows, null, 2));
    const base = c.replace(/ (-o|--output) \w+/, '');
    if (base === 'cir account show') return JSON.stringify({ name: 'Cirrona for Students', id: '6f1c' + U.uid('', 4) + '-0000-4c2b-9a1d-' + S.account, state: 'Enabled', tenantDefaultDomain: S.tenant + '.dir.cirrona.example', user: { name: Auth.user?.email || 'student', type: 'user' } }, null, 2);
    if (base === 'cir group list') return out(L('rg').map(g => ({ Name: g.name, Location: g.region.replace(/ /g, '').toLowerCase(), Status: 'Succeeded' })), ['Name', 'Location', 'Status']);
    if (/^cir group create/.test(base)) {
      const m = base.match(/(?:--name|-n) (\S+)/); const l = base.match(/(?:--location|-l) (\S+)/);
      if (!m || !l) return 'ERROR: the following arguments are required: --name/-n, --location/-l';
      const loc = CRH.REGIONS.find(x => x.replace(/ /g, '').toLowerCase() === l[1].toLowerCase());
      if (!loc) return `ERROR: Invalid location '${l[1]}'. Try: ${CRH.REGIONS.map(x => x.replace(/ /g, '').toLowerCase()).join(', ')}`;
      let g = L('rg').find(x => x.name.toLowerCase() === m[1].toLowerCase());
      if (!g) { g = { id: U.uid('rg-'), name: m[1], region: loc, tags: [], created: U.now() }; L('rg').push(g); }
      return JSON.stringify({ id: `/subscriptions/.../resourceGroups/${g.name}`, location: loc.replace(/ /g, '').toLowerCase(), name: g.name, properties: { provisioningState: 'Succeeded' } }, null, 2);
    }
    if (base === 'cir vm list') return out(L('cvm').map(v => ({ Name: v.name, ResourceGroup: G('rg', v.rg)?.name, Location: v.region, PowerState: v.power })), ['Name', 'ResourceGroup', 'Location', 'PowerState']);
    if (base === 'cir storage account list') return out(L('stacct').map(v => ({ Name: v.name, ResourceGroup: G('rg', v.rg)?.name, Kind: 'StorageV2', AccessTier: v.accessTier })), ['Name', 'ResourceGroup', 'Kind', 'AccessTier']);
    if (base === 'cir network vnet list') return out(L('vnet').map(v => ({ Name: v.name, ResourceGroup: G('rg', v.rg)?.name, AddressSpace: v.space })), ['Name', 'ResourceGroup', 'AddressSpace']);
    if (base === 'cir webapp list') return out(L('webapp').map(v => ({ Name: v.name, State: v.state, DefaultHostName: v.host })), ['Name', 'State', 'DefaultHostName']);
    if (base === 'cir directory user list') return out(L('diruser').map(u => ({ DisplayName: u.name, UserPrincipalName: u.upn })), ['DisplayName', 'UserPrincipalName']);
    return `ERROR: '${c.slice(3).split(' ')[0]}' — this simulator does not support that command. Type 'help'.`;
  }
  Sim.register('cirrona', {
    id: 'shell', name: 'Cloud Shell', icon: '⌨️', desc: 'Browser-based Bash with the Cirrona CLI (cir) already signed in.',
    page: () => U.el('div', {}, U.el('p', {}, 'Manage Cirrona from the command line. Every portal action has a cir CLI equivalent.'),
      U.el('button', { class: 'btn primary', type: 'button', onclick: () => UI.terminal({ title: 'Cirrona Cloud Shell — Bash', banner: "Requesting a Cloud Shell... Succeeded.\nConnecting terminal...\n\nWelcome to Cirrona Cloud Shell (simulated)\nType \"cir\" commands, or 'help' to list supported ones.", prompt: () => `${(Auth.user?.email || 'student').split('@')[0]} [ ~ ]$`, onCommand: c => { const r = cirCli(c); Store.changed(); return r; } }) }, 'Open Cloud Shell')),
  });

  // ======================= Virtual machines =======================
  const PORTS = [{ value: '22', label: 'SSH (22)' }, { value: '3389', label: 'RDP (3389)' }, { value: '80', label: 'HTTP (80)' }, { value: '443', label: 'HTTPS (443)' }];
  const PORT_NAME = { 22: 'SSH', 3389: 'RDP', 80: 'HTTP', 443: 'HTTPS' };
  Sim.register('cirrona', {
    id: 'vm', name: 'Virtual machines', icon: '🖥️', desc: 'Infrastructure-as-a-Service Linux and Windows virtual machines.',
    types: [{
      type: 'cvm', label: 'Virtual machines', singular: 'virtual machine', prefix: 'vm-', createLabel: 'Create virtual machine', submitLabel: 'Review + create', wide: true,
      fields: [
        rgField,
        { name: 'name', label: 'Virtual machine name', required: true, default: 'vm-web-01', validate: v => (/^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}[a-zA-Z0-9]$/.test(v) ? null : 'Letters, numbers and hyphens; 2–64 characters') },
        regionField,
        { name: 'image', label: 'Image', type: 'select', options: ['Ubuntu Server 24.04 LTS - x64 Gen2', 'Debian 12 "Bookworm" - x64 Gen2', 'Windows Server 2022 Datacenter: Cirrona Edition - x64 Gen2'] },
        { name: 'size', label: 'Size', type: 'select', options: [{ value: 'B1-small', label: 'B1-small — 1 vCPU, 1 GiB (free services eligible)' }, { value: 'B2-medium', label: 'B2-medium — 2 vCPU, 4 GiB (~$30/month)' }, { value: 'D2-large', label: 'D2-large — 2 vCPU, 8 GiB (~$70/month)' }] },
        { name: 'auth', label: 'Authentication type', type: 'select', options: v => (v.image?.startsWith('Windows') ? ['Password'] : ['SSH public key', 'Password']) },
        { name: 'username', label: 'Administrator username', required: true, default: 'clouduser', validate: v => (['admin', 'administrator', 'root', 'user', 'guest'].includes(v.toLowerCase()) ? `"${v}" is a reserved username` : /^[a-z_][a-z0-9_-]{0,19}$/i.test(v) ? null : 'Invalid username') },
        { name: 'password', label: 'Password', type: 'password', required: true, show: v => v.auth === 'Password', validate: v => U.vmPwd(v) },
        { name: 'keyName', label: 'Key pair name', show: v => v.auth === 'SSH public key', default: v => 'vm-web-01_key', required: true },
        { name: 'publicIp', label: 'Public IP', type: 'checkbox', text: 'Create a new public IP address', default: true },
        { name: 'ports', label: 'Public inbound ports — allow selected ports', type: 'multiselect', options: PORTS, default: ['22'], help: 'These become rules in a new network security group (NSG) attached to the VM\'s network interface. Use RDP (3389) for Windows, SSH (22) for Linux.' },
        { name: 'subnet', label: 'Virtual network / subnet', type: 'select', options: () => [{ value: '', label: '(new) vnet-auto / default (10.0.0.0/24)' }].concat(L('csubnet').map(s => ({ value: s.id, label: `${G('vnet', s.vnet)?.name} / ${s.name} (${s.cidr})` }))) },
      ],
      onCreate: (r, S) => {
        if (r.image.startsWith('Windows')) r.auth = 'Password';
        r.os = r.image.startsWith('Windows') ? 'Windows' : 'Linux';
        r.power = 'running';
        const sub = G('csubnet', r.subnet);
        r.privateIp = sub ? U.hostIp(sub.cidr, L('cvm').length) : '10.0.0.' + (4 + L('cvm').length);
        r.publicIp = r.publicIp ? U.publicIp(U.pick([4, 20, 40, 52, 104])) : '';
        let nsgName = r.name + '-nsg';
        while (L('nsg').some(n => n.name === nsgName)) nsgName += '1';
        const nsg = { id: U.uid('nsg-'), name: nsgName, rg: r.rg, region: r.region, created: U.now(),
          rules: (r.ports || []).map((p, i) => ({ name: PORT_NAME[p] || 'Port_' + p, priority: 300 + i * 10, direction: 'Inbound', port: p, protocol: 'TCP', source: '*', access: 'Allow' })) };
        L('nsg').push(nsg);
        r.nsgId = nsg.id;
        r.web = {};
      },
      afterCreate: r => { if (r.auth === 'SSH public key') U.download(r.keyName + '.pem', `-----BEGIN RSA PRIVATE KEY-----\nSIMULATED-CIRRONA-KEY-FOR-CLOUD-LAB-PRACTICE\n${btoa(r.id)}\n-----END RSA PRIVATE KEY-----\n`); UI.toast(`Deployment complete: VM, disk, NIC, public IP and NSG "${G('nsg', r.nsgId).name}" created`, 'ok', 5000); },
      columns: [['name', 'Name'], ['rg', 'Resource group', r => nm('rg', r.rg)], ['power', 'Status', r => badge(r.power === 'running' ? 'Running' : 'Stopped (deallocated)', r.power === 'running' ? 'ok' : 'warn')],
        ['os', 'OS'], ['size', 'Size'], ['publicIp', 'Public IP', r => U.esc(r.publicIp || '—')], ['nsg', 'NSG', r => nm('nsg', r.nsgId)]],
      hide: ['web', 'password'],
      details: r => [['Name', U.esc(r.name)], ['Status', U.esc(r.power)], ['Image', U.esc(r.image)], ['Size', U.esc(r.size)], ['Public IP', U.esc(r.publicIp || '—')], ['Private IP', U.esc(r.privateIp)],
        ['Authentication', U.esc(r.auth) + ' — user ' + U.esc(r.username)], ['NIC network security group', `${nm('nsg', r.nsgId)}<br><small>${(G('nsg', r.nsgId)?.rules || []).map(x => `${x.priority} ${x.name}: ${x.direction} ${x.port} from ${x.source} → ${x.access}`).join('<br>')}</small>`],
        ['Subnet', r.subnet ? `${nm('csubnet', r.subnet)}${G('csubnet', r.subnet)?.nsg ? ' (subnet NSG: ' + nm('nsg', G('csubnet', r.subnet).nsg) + ')' : ''}` : 'vnet-auto/default'],
        ['Web server', r.web?.server ? `${U.esc(r.web.server)} — ${r.web.running ? 'running' : 'stopped'}` : '—']],
      actions: [
        { label: 'Connect', kind: 'primary', when: r => r.power === 'running', run: (r, S) => {
          const win = r.os === 'Windows';
          const port = win ? 3389 : 22;
          const reach = CRH.vmReach(r, port, S);
          if (!reach.ok) return { error: reach.reason };
          r.connected = true;
          Store.changed();
          if (win) { Sim.rdpDesktop({ title: `Remote Desktop Connection — ${r.username}@${r.publicIp}:3389`, web: r.web, onChange: () => Store.changed() }); return; }
          Sim.openShell({ title: r.auth === 'Password' ? `ssh ${r.username}@${r.publicIp}` : `ssh -i ~/.ssh/${r.keyName}.pem ${r.username}@${r.publicIp}`, user: r.username, host: r.name, distro: r.image.startsWith('Debian') ? 'debian' : 'ubuntu', web: r.web, privateIp: r.privateIp, onChange: () => Store.changed() });
        } },
        { label: 'Browse http://<public IP>', when: r => r.power === 'running', run: (r, S) => {
          const reach = CRH.vmReach(r, 80, S);
          if (!reach.ok) return { error: `This site can't be reached (ERR_CONNECTION_TIMED_OUT).\n\n${reach.reason}` };
          if (!r.web?.running) return { error: `${r.publicIp} refused to connect (ERR_CONNECTION_REFUSED).\nNo web server is running. Connect and install one (Linux: sudo apt install -y nginx · Windows: add the IIS role).` };
          r.httpOk = true; Store.changed();
          UI.browser('http://' + r.publicIp, Sim.wrapPage(r.web.page, r.web.server));
        } },
        { label: 'Stop (deallocate)', when: r => r.power === 'running', run: r => { r.power = 'deallocated'; r.wasDeallocated = true; if (r.publicIp) r.publicIp = ''; return 'VM stopped and deallocated — compute billing stopped (the dynamic public IP was released).'; } },
        { label: 'Start', when: r => r.power !== 'running', run: r => { r.power = 'running'; r.publicIp = U.publicIp(U.pick([4, 20, 40, 52])); if (r.web) r.web.running = !!r.web.server && r.web.server !== 'iis' ? true : r.web.running; return 'VM started with a new public IP: ' + r.publicIp; } },
        { label: 'Resize', fields: [{ name: 'size', label: 'Size', type: 'select', options: ['B1-small', 'B2-medium', 'D2-large'] }], values: r => ({ size: r.size }), run: (r, S, v) => { r.size = v.size; return 'VM resized (it was restarted)'; } },
      ],
      onDelete: r => { Store.remove('nsg', r.nsgId); },
    }],
  });

  // ======================= Storage accounts =======================
  const TIERS = ['Hot', 'Cool', 'Cold', 'Archive'];
  Sim.register('cirrona', {
    id: 'storage', name: 'Storage accounts', icon: '🗄️', desc: 'Blob, file, queue and table storage. Blob access tiers trade storage cost against access cost and latency.',
    types: [
      {
        type: 'stacct', label: 'Storage accounts', singular: 'storage account', prefix: 'st-', createLabel: 'Create storage account', submitLabel: 'Review + create',
        fields: [
          rgField,
          { name: 'name', label: 'Storage account name', required: true, placeholder: 'stcclab' + 'yourname', validate: v => (/^[a-z0-9]{3,24}$/.test(v) ? (['storage', 'test', 'mystorage', 'cirrona'].includes(v) ? 'The storage account name is already taken (names are globally unique).' : null) : '3–24 characters, lowercase letters and numbers only (no hyphens)') },
          regionField,
          { name: 'performance', label: 'Performance', type: 'select', options: ['Standard', 'Premium'] },
          { name: 'redundancy', label: 'Redundancy', type: 'select', options: [{ value: 'LRS', label: 'Locally-redundant storage (LRS) — 3 copies in one datacenter' }, { value: 'ZRS', label: 'Zone-redundant storage (ZRS)' }, { value: 'GRS', label: 'Geo-redundant storage (GRS)' }, { value: 'RA-GRS', label: 'Read-access geo-redundant (RA-GRS)' }] },
          { name: 'accessTier', label: 'Default access tier', type: 'select', options: ['Hot', 'Cool'], show: v => v.performance === 'Standard', help: 'Hot: frequently accessed data. Cool: infrequently accessed, stored ≥30 days.' },
          { name: 'anon', label: 'Advanced', type: 'checkbox', text: 'Allow enabling anonymous access on individual containers', default: false },
        ],
        onCreate: r => { r.lifecycle = []; r.endpoint = `https://${r.name}.blob.cirrona.example`; r.accessTier ||= 'Hot'; },
        columns: [['name', 'Name'], ['rg', 'Resource group', r => nm('rg', r.rg)], ['redundancy', 'Replication'], ['accessTier', 'Access tier'], ['containers', 'Containers', r => L('container').filter(c => c.account === r.id).length]],
        actions: [
          { label: 'Add lifecycle management rule', wide: true, fields: [
            { name: 'name', label: 'Rule name', required: true, default: 'move-to-cool' },
            { name: 'cool', label: 'Move to Cool if not modified for (days)', type: 'number', default: 30, min: 0 },
            { name: 'archive', label: 'Move to Archive if not modified for (days)', type: 'number', default: 90, min: 0 },
            { name: 'del', label: 'Delete blob if not modified for (days)', type: 'number', default: 365, min: 0 },
          ], run: (r, S, v) => {
            if (!v.cool && !v.archive && !v.del) return { formError: 'Set at least one action' };
            if (v.cool && v.archive && v.archive <= v.cool) return { formError: 'Archive must be after Cool' };
            if (v.del && ((v.archive && v.del <= v.archive) || (v.cool && v.del <= v.cool))) return { formError: 'Delete must be after the tier moves' };
            r.lifecycle.push(v); return 'Lifecycle rule added';
          } },
          { label: 'Change default access tier', fields: [{ name: 'accessTier', label: 'Access tier', type: 'select', options: ['Hot', 'Cool'] }], values: r => ({ accessTier: r.accessTier }), run: (r, S, v) => { r.accessTier = v.accessTier; return 'Default tier changed'; } },
          { label: 'Configuration: anonymous access', fields: [{ name: 'anon', label: 'Allow Blob anonymous access', type: 'checkbox', text: 'Enabled' }], values: r => ({ anon: r.anon }), run: (r, S, v) => { r.anon = v.anon; return 'Saved'; } },
        ],
        onDelete: r => { Store.S.res.container = L('container').filter(c => c.account !== r.id); },
      },
      {
        type: 'container', label: 'Containers & blobs', singular: 'container', prefix: 'ctr-', createLabel: '+ Container', unique: false,
        fields: [
          { name: 'account', label: 'Storage account', type: 'select', required: true, options: () => L('stacct').map(a => ({ value: a.id, label: a.name })), empty: '— create a storage account first —' },
          { name: 'name', label: 'Container name', required: true, default: 'documents', validate: v => (/^(?!.*--)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(v) ? null : '3–63 chars: lowercase letters, numbers, single hyphens') },
          { name: 'access', label: 'Anonymous access level', type: 'select', options: ['Private (no anonymous access)', 'Blob (anonymous read access for blobs only)', 'Container (anonymous read access for containers and blobs)'] },
        ],
        validate: v => {
          if (L('container').some(c => c.account === v.account && c.name === v.name)) return 'A container with this name already exists in this account';
          if (!v.access.startsWith('Private') && !G('stacct', v.account)?.anon) return 'Anonymous access is disabled on this storage account. Enable "Allow Blob anonymous access" in its configuration first (and think twice — public data!).';
          return null;
        },
        onCreate: r => { r.blobs = []; },
        columns: [['name', 'Container'], ['account', 'Storage account', r => nm('stacct', r.account)], ['access', 'Access level', r => U.esc(r.access.split(' (')[0])], ['blobs', 'Blobs', r => r.blobs.map(b => `${U.esc(b.name)} ${badge(b.rehydrate ? 'Archive → ' + b.rehydrate + ' (rehydrating)' : b.tier, b.tier === 'Archive' ? 'warn' : b.tier === 'Hot' ? 'ok' : 'info')}`).join('<br>') || '—']],
        details: r => [['Container', U.esc(r.name)], ['Storage account', nm('stacct', r.account)], ['URL', `<code>${U.esc(G('stacct', r.account)?.endpoint)}/${U.esc(r.name)}</code>`], ['Access level', U.esc(r.access)],
          ['Blobs', r.blobs.length ? UI.table(['Name', 'Access tier', 'Size'], r.blobs.map(b => [U.esc(b.name), b.rehydrate ? `Archive (rehydrate pending → ${b.rehydrate})` : b.tier + (b.inferred ? ' (inferred)' : ''), b.size + ' KB'])).outerHTML : '<span class="muted">No blobs</span>']],
        actions: [
          { label: 'Upload blob', kind: 'primary', fields: r => [
            { name: 'name', label: 'Blob name (file)', required: true, default: 'report.pdf' },
            { name: 'size', label: 'Size (KB)', type: 'number', default: 250, min: 1 },
            { name: 'tier', label: 'Access tier', type: 'select', options: [{ value: '', label: `Default (inferred from account: ${G('stacct', r.account)?.accessTier})` }].concat(TIERS.map(t => ({ value: t, label: t }))) },
          ], submit: 'Upload', run: (r, S, v) => {
            const inferred = !v.tier;
            const tier = v.tier || G('stacct', r.account)?.accessTier || 'Hot';
            r.blobs = r.blobs.filter(b => b.name !== v.name);
            r.blobs.push({ name: v.name, size: v.size || 1, tier, inferred, modified: U.now() });
            return `Uploaded ${v.name} (${tier} tier)`;
          } },
          { label: 'Change blob tier', when: r => r.blobs.length, fields: r => [
            { name: 'blob', label: 'Blob', type: 'select', options: () => r.blobs.map(b => ({ value: b.name, label: `${b.name} (${b.tier})` })) },
            { name: 'tier', label: 'New access tier', type: 'select', options: TIERS },
            { name: 'priority', label: 'Rehydrate priority', type: 'select', options: ['Standard (up to 15 hours)', 'High (under 1 hour for < 10 GB)'], show: v => r.blobs.find(b => b.name === v.blob)?.tier === 'Archive' && v.tier !== 'Archive' },
          ], run: (r, S, v) => {
            const b = r.blobs.find(x => x.name === v.blob);
            if (b.rehydrate) return { formError: 'This blob is already being rehydrated.' };
            if (b.tier === v.tier) return { formError: 'The blob is already in that tier.' };
            if (b.tier === 'Archive') { b.rehydrate = v.tier; return `Rehydration from Archive to ${v.tier} started — this takes hours on real Cirrona. Use "Complete rehydration" to simulate the wait.`; }
            b.tier = v.tier; b.inferred = false;
            return `${b.name} moved to ${v.tier}` + (v.tier === 'Archive' ? ' — it is now OFFLINE and cannot be read until rehydrated.' : '');
          } },
          { label: 'Complete rehydration (simulate hours passing)', when: r => r.blobs.some(b => b.rehydrate), run: r => {
            r.blobs.filter(b => b.rehydrate).forEach(b => { b.tier = b.rehydrate; delete b.rehydrate; });
            Store.flag('rehydrated'); return 'Rehydration complete — the blob is online again';
          } },
          { label: 'Download blob', when: r => r.blobs.length, fields: r => [{ name: 'blob', label: 'Blob', type: 'select', options: () => r.blobs.map(b => b.name) }], submit: 'Download', run: (r, S, v) => {
            const b = r.blobs.find(x => x.name === v.blob);
            if (b.tier === 'Archive') return { error: `409 BlobArchived: This operation is not permitted on an archived blob.\n\n"${b.name}" is in the Archive tier (offline). Change its tier to Hot/Cool/Cold to rehydrate it first.` };
            U.download(b.name + '.txt', `Simulated contents of ${b.name}`); return 'Downloaded';
          } },
          { label: 'Generate SAS', when: r => r.blobs.length, fields: r => [
            { name: 'blob', label: 'Blob', type: 'select', options: () => r.blobs.map(b => b.name) },
            { name: 'perms', label: 'Permissions', type: 'multiselect', options: ['Read', 'Write', 'Delete', 'List'], default: ['Read'] },
            { name: 'hours', label: 'Expires in (hours)', type: 'number', default: 24, min: 1, max: 8760 },
            { name: 'https', label: 'Allowed protocols', type: 'select', options: ['HTTPS only', 'HTTPS and HTTP'] },
          ], submit: 'Generate SAS token and URL', run: (r, S, v) => {
            if (!v.perms.length) return { formError: 'Select at least one permission' };
            const acct = G('stacct', r.account);
            const exp = new Date(Date.now() + v.hours * 3.6e6).toISOString().slice(0, 19) + 'Z';
            const sp = v.perms.map(p => p[0].toLowerCase()).join('');
            const url = `${acct.endpoint}/${r.name}/${encodeURIComponent(v.blob)}?sp=${sp}&st=${U.now().slice(0, 19)}Z&se=${exp}&spr=${v.https === 'HTTPS only' ? 'https' : 'https,http'}&sv=2022-11-02&sr=b&sig=${btoa(U.uid('', 24)).replace(/=/g, '%3D')}`;
            Store.flag('sasMade');
            setTimeout(() => UI.modal({ title: 'Blob SAS URL', body: `<p>Anyone with this URL can <b>${v.perms.join(', ').toLowerCase()}</b> the blob until <b>${exp}</b>. Treat it like a password.</p><pre class="json wrap">${U.esc(url)}</pre>` }), 0);
            return 'SAS generated';
          } },
          { label: 'Delete blob', when: r => r.blobs.length, fields: r => [{ name: 'blob', label: 'Blob', type: 'select', options: () => r.blobs.map(b => b.name) }], submit: 'Delete', run: (r, S, v) => { r.blobs = r.blobs.filter(b => b.name !== v.blob); return 'Blob deleted'; } },
        ],
      },
    ],
  });

  // ======================= Virtual networks =======================
  Sim.register('cirrona', {
    id: 'vnet', name: 'Virtual networks', icon: '🌐', desc: 'VNets and subnets — private networking for your Cirrona resources.',
    types: [
      {
        type: 'vnet', label: 'Virtual networks', singular: 'virtual network', prefix: 'vnet-', createLabel: 'Create virtual network',
        fields: [rgField, { name: 'name', label: 'Virtual network name', required: true, default: 'vnet-cclab' }, regionField,
          { name: 'space', label: 'IPv4 address space', required: true, default: '10.1.0.0/16', validate: v => U.cidrErr(v, 8, 29) }],
        validate: v => (L('vnet').find(n => U.cidrOverlap(n.space, v.space)) ? `Address space overlaps with "${L('vnet').find(n => U.cidrOverlap(n.space, v.space)).name}" — overlapping VNets cannot be peered later.` : null),
        columns: [['name', 'Name'], ['rg', 'Resource group', r => nm('rg', r.rg)], ['space', 'Address space'], ['subnets', 'Subnets', r => L('csubnet').filter(s => s.vnet === r.id).map(s => U.esc(s.name)).join(', ') || '—']],
        onDelete: r => { Store.S.res.azsub = L('csubnet').filter(s => s.vnet !== r.id); },
        canDelete: r => (L('cvm').some(vm => L('csubnet').some(s => s.vnet === r.id && s.id === vm.subnet)) ? 'VMs are connected to this virtual network. Delete them first.' : null),
      },
      {
        type: 'csubnet', label: 'Subnets', singular: 'subnet', prefix: 'snet-', unique: false, createLabel: '+ Subnet',
        fields: [
          { name: 'vnet', label: 'Virtual network', type: 'select', required: true, options: () => L('vnet').map(v => ({ value: v.id, label: `${v.name} (${v.space})` })), empty: '— create a virtual network first —' },
          { name: 'name', label: 'Subnet name', required: true, default: 'snet-web' },
          { name: 'cidr', label: 'Subnet address range', required: true, default: '10.1.1.0/24', validate: (v, vals) => {
            const e = U.cidrErr(v, 8, 29); if (e) return e;
            const vn = G('vnet', vals.vnet);
            if (vn && !U.cidrContains(vn.space, v)) return `Must be within the VNet address space ${vn.space}`;
            const c = L('csubnet').find(s => s.vnet === vals.vnet && U.cidrOverlap(s.cidr, v));
            return c ? `Overlaps with subnet ${c.name} (${c.cidr})` : null;
          } },
          { name: 'nsg', label: 'Network security group', type: 'select', placeholder: 'None', options: () => L('nsg').map(n => ({ value: n.id, label: n.name })) },
        ],
        validate: v => (L('csubnet').some(s => s.vnet === v.vnet && s.name === v.name) ? 'A subnet with this name already exists in the VNet' : null),
        columns: [['name', 'Name'], ['vnet', 'Virtual network', r => nm('vnet', r.vnet)], ['cidr', 'Address range'], ['ips', 'Available IPs', r => { const p = U.parseCidr(r.cidr); return p ? p.size - 5 : '?'; }], ['nsg', 'NSG', r => (r.nsg ? nm('nsg', r.nsg) : '—')]],
        note: 'Cirrona reserves 5 IP addresses in every subnet (network, gateway, 2× DNS, broadcast).',
        actions: [{ label: 'Associate NSG', fields: [{ name: 'nsg', label: 'Network security group', type: 'select', placeholder: 'None', options: () => L('nsg').map(n => ({ value: n.id, label: n.name })) }], values: r => ({ nsg: r.nsg || '' }), run: (r, S, v) => { r.nsg = v.nsg; return v.nsg ? 'NSG associated with the subnet' : 'NSG dissociated'; } }],
        canDelete: r => (L('cvm').some(v => v.subnet === r.id) ? 'A VM uses this subnet.' : null),
      },
    ],
  });

  // ======================= Network security groups =======================
  const ruleFields = [
    { name: 'name', label: 'Name', required: true, default: 'Allow-HTTP', validate: v => (/^[\w.-]{1,80}$/.test(v) ? null : 'Letters, numbers, _ . -') },
    { name: 'priority', label: 'Priority', type: 'number', required: true, default: 100, validate: v => (v >= 100 && v <= 4096 ? null : 'Priority must be 100–4096 (lower = evaluated first)') },
    { name: 'direction', label: 'Direction', type: 'select', options: ['Inbound', 'Outbound'] },
    { name: 'port', label: 'Dest. port(s)', required: true, default: '80', validate: v => (/^(\*|\d+(-\d+)?(,\d+(-\d+)?)*)$/.test(String(v).replace(/\s/g, '')) ? null : 'e.g. 80, 443, 8000-8100 or *') },
    { name: 'protocol', label: 'Protocol', type: 'select', options: ['TCP', 'UDP', 'Any'] },
    { name: 'source', label: 'Source', default: '*', validate: v => (/^(\*|Internet|VirtualNetwork|LoadBalancer)$/i.test(v) || !U.cidrErr(v.includes('/') ? v : v + '/32') ? null : '* , Internet, VirtualNetwork or an IP/CIDR') },
    { name: 'access', label: 'Action', type: 'select', options: ['Allow', 'Deny'] },
  ];
  const dupPrio = rules => { const seen = {}; for (const r of rules) { const k = r.direction + r.priority; if (seen[k]) return `Two ${r.direction.toLowerCase()} rules have priority ${r.priority} — priorities must be unique per direction.`; seen[k] = 1; } return null; };
  const defaults = '<tr class="muted"><td>65000</td><td>AllowVnetInBound</td><td>Inbound</td><td>*</td><td>VirtualNetwork</td><td>Allow</td></tr><tr class="muted"><td>65001</td><td>AllowLoadBalancerInBound</td><td>Inbound</td><td>*</td><td>LoadBalancer</td><td>Allow</td></tr><tr class="muted"><td>65500</td><td>DenyAllInBound</td><td>Inbound</td><td>*</td><td>*</td><td>Deny</td></tr><tr class="muted"><td>65001</td><td>AllowInternetOutBound</td><td>Outbound</td><td>*</td><td>*</td><td>Allow</td></tr>';
  Sim.register('cirrona', {
    id: 'nsg', name: 'Network security groups', icon: '🛡️', desc: 'Stateful firewall rules for subnets and network interfaces. Rules are evaluated by priority (lowest number first); the first match wins.',
    tools: [{
      label: '🔎 Network Inspector — IP flow check',
      intro: 'Check whether a packet would be allowed or denied by an NSG, and which rule decides it.',
      fields: [
        { name: 'nsg', label: 'Network security group', type: 'select', required: true, options: () => L('nsg').map(n => ({ value: n.id, label: n.name })), empty: '— create an NSG first —' },
        { name: 'direction', label: 'Direction', type: 'select', options: ['Inbound', 'Outbound'] },
        { name: 'port', label: 'Destination port', type: 'number', default: 80, required: true },
        { name: 'ip', label: 'Remote IP address', required: true, default: S => S.myIp, validate: v => (U.ipToInt(v) === null ? 'Enter an IPv4 address' : null), help: S => `Your IP is ${S.myIp}. Try 10.1.2.4 for traffic from inside the VNet.` },
      ],
      run: (S, v) => {
        const n = G('nsg', v.nsg);
        const r = CRH.nsgEval(n, v.direction, Number(v.port), v.ip);
        Store.flag(r.access === 'Allow' ? 'ipFlowAllow' : 'ipFlowDeny');
        return { title: 'IP flow check result', html: `<p>${v.direction} TCP port <b>${v.port}</b> ${v.direction === 'Inbound' ? 'from' : 'to'} <b>${U.esc(v.ip)}</b> on NSG <b>${U.esc(n.name)}</b>:</p><p style="font-size:1.3em">${badge((r.access === 'Allow' ? 'Access allowed' : 'Access denied'), r.access === 'Allow' ? 'ok' : 'err')}</p><p>Security rule: <code>${U.esc(r.rule)}</code></p>` };
      },
    }],
    types: [{
      type: 'nsg', label: 'Network security groups', singular: 'network security group', prefix: 'nsg-', createLabel: 'Create network security group', wide: true,
      fields: [rgField, { name: 'name', label: 'Name', required: true, default: 'nsg-web' }, regionField,
        { name: 'rules', label: 'Security rules (optional now — you can add them later)', type: 'list', fields: ruleFields, addLabel: 'Add rule', emptyText: 'No custom rules: only the default rules apply (inbound from internet denied).' }],
      validate: v => dupPrio(v.rules),
      columns: [['name', 'Name'], ['rg', 'Resource group', r => nm('rg', r.rg)],
        ['rules', 'Custom rules', r => (r.rules || []).sort((a, b) => a.priority - b.priority).map(x => `${x.priority} ${badge(x.access, x.access === 'Allow' ? 'ok' : 'err')} ${x.direction} ${U.esc(x.port)} ← ${U.esc(x.source)}`).join('<br>') || '—'],
        ['assoc', 'Associated with', r => L('csubnet').filter(s => s.nsg === r.id).map(s => 'subnet ' + U.esc(s.name)).concat(L('cvm').filter(v => v.nsgId === r.id).map(v => 'NIC of ' + U.esc(v.name))).join(', ') || '—']],
      details: r => [['Name', U.esc(r.name)], ['Resource group', nm('rg', r.rg)],
        ['Rules', `<table class="grid"><tr><th>Priority</th><th>Name</th><th>Direction</th><th>Port</th><th>Source</th><th>Action</th></tr>${(r.rules || []).sort((a, b) => a.priority - b.priority).map(x => `<tr><td>${x.priority}</td><td>${U.esc(x.name)}</td><td>${x.direction}</td><td>${U.esc(x.port)}</td><td>${U.esc(x.source)}</td><td>${x.access}</td></tr>`).join('')}${defaults}</table>`]],
      actions: [
        { label: 'Add inbound security rule', kind: 'primary', fields: ruleFields.filter(f => f.name !== 'direction'), submit: 'Add', run: (r, S, v) => {
          const rule = { ...v, direction: 'Inbound' };
          const e = dupPrio([...(r.rules || []), rule]); if (e) return { formError: e };
          r.rules = [...(r.rules || []), rule]; return `Rule ${v.name} added`;
        } },
        { label: 'Edit all rules', wide: true, fields: [{ name: 'rules', label: 'Security rules', type: 'list', fields: ruleFields, addLabel: 'Add rule' }], values: r => ({ rules: r.rules }), run: (r, S, v) => { const e = dupPrio(v.rules); if (e) return { formError: e }; r.rules = v.rules; return 'Rules saved'; } },
        { label: 'Associate with subnet', fields: [{ name: 'sub', label: 'Subnet', type: 'select', required: true, options: () => L('csubnet').map(s => ({ value: s.id, label: `${G('vnet', s.vnet)?.name} / ${s.name}` })), empty: '— create a subnet first —' }], run: (r, S, v) => { G('csubnet', v.sub).nsg = r.id; return 'Associated'; } },
      ],
      canDelete: r => (L('csubnet').some(s => s.nsg === r.id) ? 'This NSG is associated with a subnet. Dissociate it first.' : L('cvm').some(v => v.nsgId === r.id) ? 'This NSG is attached to a VM network interface. Delete the VM first.' : null),
    }],
  });

  // ======================= Web Apps =======================
  const RUNTIMES = ['Node 20 LTS', 'Python 3.12', '.NET 8 (LTS)', 'PHP 8.3', 'Java 21'];
  const appPage = a => `<!DOCTYPE html><html><body style="font-family:Segoe UI,sans-serif;margin:0">
    <div style="background:linear-gradient(120deg,#0078d4,#50e6ff);color:#fff;padding:40px">
    <h1 style="margin:0">${a.deployments.length ? U.esc(a.name) + ' is live 🚀' : 'Your web app is running and waiting for your content'}</h1>
    <p>${a.deployments.length ? 'Deployed from ' + U.esc(a.deployments[a.deployments.length - 1].source) + ' — commit ' + a.deployments[a.deployments.length - 1].commit : 'Deploy your code with the Deployment Center.'}</p></div>
    <div style="padding:24px 40px"><p>Runtime: ${U.esc(a.runtime)} · Plan: ${U.esc(G('plan', a.plan)?.name)} (${G('plan', a.plan)?.sku}, ${G('plan', a.plan)?.instances} instance(s))</p>
    ${a.settings.length ? '<h3>App settings (environment variables)</h3><ul>' + a.settings.map(s => `<li><code>${U.esc(s.key)}</code> = ${U.esc(s.value)}</li>`).join('') + '</ul>' : ''}</div></body></html>`;
  Sim.register('cirrona', {
    id: 'app', name: 'Web Apps', icon: '🌍', desc: 'Platform-as-a-Service web hosting. An Web app plan defines the compute (tier and instance count); web apps run on it.',
    types: [
      {
        type: 'webapp', label: 'Web apps', singular: 'web app', prefix: 'app-', createLabel: 'Create web app', submitLabel: 'Review + create',
        fields: [rgField,
          { name: 'name', label: 'Name', required: true, placeholder: 'cclab-yourname-app', help: 'Becomes <code>&lt;name&gt;.apps.cirrona.example</code> — must be globally unique.', validate: v => (/^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$/i.test(v) ? (['test', 'myapp', 'webapp', 'demo'].includes(v.toLowerCase()) ? 'This name is not available (already taken globally).' : null) : '2–60 characters: letters, numbers, hyphens') },
          { name: 'publish', label: 'Publish', type: 'select', options: ['Code', 'Container'] },
          { name: 'runtime', label: 'Runtime stack', type: 'select', options: RUNTIMES, show: v => v.publish === 'Code' },
          { name: 'plan', label: 'Web app plan', type: 'select', required: true, options: () => L('plan').map(p => ({ value: p.id, label: `${p.name} (${p.os}, ${p.sku})` })), empty: '— create an Web app plan first (tab "Web app plans") —' },
          { name: 'insights', label: 'Monitoring', type: 'checkbox', text: 'Enable Application monitoring', default: true },
        ],
        validate: v => (G('plan', v.plan)?.os === 'Windows' && /Python/.test(v.runtime || '') ? 'Python is only supported on Linux Web app plans. Choose a Linux plan or a different runtime.' : null),
        onCreate: r => { r.host = r.name.toLowerCase() + '.apps.cirrona.example'; r.state = 'Running'; r.settings = []; r.deployments = []; r.alerts = []; r.health = ''; },
        columns: [['name', 'Name'], ['state', 'Status', r => badge(r.state, r.state === 'Running' ? 'ok' : 'warn')], ['plan', 'Plan', r => `${nm('plan', r.plan)} <span class="muted small">(${G('plan', r.plan)?.sku || '?'})</span>`],
          ['host', 'URL', r => `<code class="small">https://${r.host}</code>`], ['dep', 'Deployments', r => r.deployments.length]],
        details: r => [['URL', `<code>https://${r.host}</code>`], ['Status', U.esc(r.state)], ['Runtime', U.esc(r.runtime || 'Container')], ['Web app plan', `${nm('plan', r.plan)} — ${G('plan', r.plan)?.sku}, ${G('plan', r.plan)?.instances} instance(s)${G('plan', r.plan)?.autoscale ? ', autoscale on' : ''}`],
          ['Application monitoring', r.insights ? 'Enabled' : 'Off'], ['App settings', r.settings.map(s => `<code>${U.esc(s.key)}=${U.esc(s.value)}</code>`).join('<br>') || '—'],
          ['Deployments', r.deployments.map(d => `${U.esc(d.source)} · ${d.commit} · ${U.fmtTime(d.at)}`).reverse().join('<br>') || '—'], ['Alert rules', r.alerts.map(a => `${U.esc(a.name)}: ${a.metric} ${a.op} ${a.threshold} → ${U.esc(a.email)}`).join('<br>') || '—']],
        actions: [
          { label: 'Browse', kind: 'primary', when: r => r.state === 'Running', run: r => { r.browsed = true; Store.changed(); UI.browser('https://' + r.host, appPage(r)); } },
          { label: 'Deployment Center', fields: (r, S) => [
            { name: 'source', label: 'Source', type: 'select', options: ['GitHub (GitHub Actions)', 'Local Git', 'ZIP Deploy'] },
            { name: 'repo', label: 'Repository URL', show: v => v.source.startsWith('GitHub'), required: true, default: () => (S.ex1.url ? S.ex1.url.replace(/^https:\/\/([^.]+)\.github\.io\/([^/]+).*/, 'https://github.com/$1/$2') : 'https://github.com/<you>/<repo>'), validate: v => (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(v) ? null : 'Enter a GitHub repo URL like https://github.com/user/repo') },
            { name: 'branch', label: 'Branch', default: 'main', show: v => v.source.startsWith('GitHub') },
            { name: 'zip', label: 'ZIP package', default: 'site.zip', show: v => v.source === 'ZIP Deploy', validate: v => (/\.zip$/i.test(v) ? null : 'Must be a .zip') },
          ], submit: 'Save & deploy', run: (r, S, v) => {
            r.deployments.push({ source: v.source.startsWith('GitHub') ? `${v.repo} (${v.branch})` : v.source, commit: U.uid('', 7), at: U.now() });
            return v.source.startsWith('GitHub') ? 'A GitHub Actions workflow was added to your repo and the first deployment succeeded' : 'Deployment succeeded';
          } },
          { label: 'Configuration (app settings)', wide: true, fields: [{ name: 'settings', label: 'Application settings (exposed to your app as environment variables)', type: 'list', fields: [{ name: 'key', label: 'Name', required: true, validate: v => (/^[\w.-]+$/.test(v) ? null : 'Invalid name') }, { name: 'value', label: 'Value' }], addLabel: 'New application setting' },
            { name: 'health', label: 'Health check path', placeholder: '/health' }], values: r => ({ settings: r.settings, health: r.health }), run: (r, S, v) => { r.settings = v.settings; r.health = v.health; return 'Configuration saved — the app restarted'; } },
          { label: 'Metrics', run: r => {
            const p = G('plan', r.plan); const n = p?.instances || 1;
            const cpu = Array.from({ length: 30 }, (_, i) => Math.min(98, Math.max(3, 55 / n + 25 * Math.sin(i / 4) + U.rnd(15))));
            const req = Array.from({ length: 30 }, (_, i) => 40 + 30 * Math.sin(i / 5) + U.rnd(20));
            r.metricsViewed = true; Store.changed();
            UI.modal({ title: `Metrics — ${r.name}`, wide: true, body: Sim.chart(cpu, { label: `CPU percentage (avg across ${n} instance${n > 1 ? 's' : ''})` }) + Sim.chart(req, { label: 'Requests per minute', max: 100, color: '#8661c5' }) + `<p class="muted small">${p?.autoscale ? `Autoscale: scale out when CPU > ${p.autoscale.up}% (min ${p.autoscale.min}, max ${p.autoscale.max}).` : 'Autoscale is not configured.'}</p>` });
          } },
          { label: 'Create alert rule', fields: [
            { name: 'name', label: 'Alert rule name', required: true, default: 'High CPU alert' },
            { name: 'metric', label: 'Signal (metric)', type: 'select', options: ['CPU Percentage', 'Http 5xx', 'Response Time', 'Requests'] },
            { name: 'op', label: 'Operator', type: 'select', options: ['Greater than', 'Less than'] },
            { name: 'threshold', label: 'Threshold', type: 'number', default: 80, required: true },
            { name: 'email', label: 'Action group: email', required: true, default: () => Auth.user?.email || '', validate: v => (U.emailOk(v) ? null : 'Enter a valid email') },
          ], run: (r, S, v) => { r.alerts.push(v); return 'Alert rule created — you will get an email when it fires'; } },
          { label: 'Stop', when: r => r.state === 'Running', run: r => { r.state = 'Stopped'; return 'Web app stopped (the plan is still billed)'; } },
          { label: 'Start', when: r => r.state !== 'Running', run: r => { r.state = 'Running'; return 'Web app started'; } },
        ],
      },
      {
        type: 'plan', label: 'Web app plans', singular: 'Web app plan', prefix: 'asp-', createLabel: 'Create Web app plan',
        fields: [rgField, { name: 'name', label: 'Name', required: true, default: 'asp-cclab' }, regionField, { name: 'os', label: 'Operating System', type: 'select', options: ['Linux', 'Windows'] },
          { name: 'sku', label: 'Pricing plan', type: 'select', options: Object.entries(CRH.SKU_LABEL).map(([value, label]) => ({ value, label })) }],
        onCreate: r => { r.instances = 1; r.autoscale = null; },
        columns: [['name', 'Name'], ['os', 'OS'], ['sku', 'Pricing tier', r => badge(r.sku, r.sku === 'F1' ? 'ok' : 'info')], ['instances', 'Instances', r => r.instances + (r.autoscale ? ` (autoscale ${r.autoscale.min}–${r.autoscale.max})` : '')], ['apps', 'Apps', r => L('webapp').filter(a => a.plan === r.id).length]],
        actions: [
          { label: 'Scale up (change tier)', kind: 'primary', fields: [{ name: 'sku', label: 'Pricing tier', type: 'select', options: Object.entries(CRH.SKU_LABEL).map(([value, label]) => ({ value, label })) }], values: r => ({ sku: r.sku }),
            run: (r, S, v) => {
              if (r.instances > CRH.SKU_MAX[v.sku]) return { formError: `${v.sku} supports at most ${CRH.SKU_MAX[v.sku]} instance(s). Scale in first.` };
              if (r.autoscale && !['S1', 'P1'].includes(v.sku)) r.autoscale = null;
              r.sku = v.sku; if (['S1', 'P1'].includes(v.sku)) S.flags.scaledUp = true; return `Scaled up to ${v.sku}`;
            } },
          { label: 'Scale out (manual)', fields: r => [{ name: 'instances', label: 'Instance count', type: 'number', min: 1, required: true, help: `Tier ${r.sku} allows up to ${CRH.SKU_MAX[r.sku]} instance(s).` }], values: r => ({ instances: r.instances }),
            run: (r, S, v) => {
              if (v.instances < 1 || v.instances > CRH.SKU_MAX[r.sku]) return { formError: r.sku === 'F1' ? 'The Free (F1) tier cannot scale out. Scale up to B1 or higher first.' : `Tier ${r.sku} allows 1–${CRH.SKU_MAX[r.sku]} instances.` };
              r.instances = v.instances; r.autoscale = null; return `Scaled out to ${v.instances} instance(s)`;
            } },
          { label: 'Autoscale (custom)', intro: 'Rules-based autoscale requires the <b>Standard (S1)</b> tier or higher.', fields: [
            { name: 'min', label: 'Instance limits — minimum', type: 'number', default: 1, min: 1 },
            { name: 'max', label: 'Instance limits — maximum', type: 'number', default: 3, min: 1 },
            { name: 'def', label: 'Default', type: 'number', default: 1, min: 1 },
            { name: 'up', label: 'Scale out: increase by 1 when avg CPU > (%)', type: 'number', default: 70 },
            { name: 'down', label: 'Scale in: decrease by 1 when avg CPU < (%)', type: 'number', default: 30 },
          ], values: r => r.autoscale || {}, run: (r, S, v) => {
            if (!['S1', 'P1'].includes(r.sku)) return { formError: `Autoscale is not available on the ${r.sku} tier. Scale up to S1 (Standard) first.` };
            if (!(v.min <= v.def && v.def <= v.max)) return { formError: 'Need minimum ≤ default ≤ maximum' };
            if (v.max > CRH.SKU_MAX[r.sku]) return { formError: `Maximum for ${r.sku} is ${CRH.SKU_MAX[r.sku]}` };
            if (v.down >= v.up) return { formError: 'Scale-in threshold must be lower than the scale-out threshold (avoid flapping)' };
            r.autoscale = v; r.instances = v.def; return 'Autoscale setting saved';
          } },
        ],
        canDelete: r => (L('webapp').some(a => a.plan === r.id) ? 'Delete the web apps on this plan first.' : null),
      },
    ],
  });

  // ======================= Cirrona Directory =======================
  const ROLES = ['Reader', 'Contributor', 'Owner','Virtual Machine Contributor', 'Storage Blob Data Reader', 'User Access Administrator'];
  const principalOpts = () => L('diruser').map(u => ({ value: 'u:' + u.id, label: 'User: ' + u.name })).concat(L('dirgroup').filter(g => g.type === 'Security').map(g => ({ value: 'g:' + g.id, label: 'Group: ' + g.name })));
  const principalName = p => (p.startsWith('u:') ? 'User ' + (G('diruser', p.slice(2))?.name || '?') : 'Group ' + (G('dirgroup', p.slice(2))?.name || '?'));
  const scopeOpts = () => [{ value: 'subscription', label: 'Subscription: Cirrona for Students' }].concat(L('rg').map(g => ({ value: g.id, label: 'Resource group: ' + g.name })));
  const scopeName = s => (s === 'subscription' ? 'Subscription' : 'RG ' + (G('rg', s)?.name || '?'));
  Sim.register('cirrona', {
    id: 'directory', name: 'Cirrona Directory', icon: '🪪', desc: 'Identity: users, groups, multi-factor authentication, Conditional Access, and role-based access control (RBAC) on resources.',
    tools: [{
      label: '✔ Check access',
      intro: 'See which Cirrona roles a user has on a scope — directly or through group membership.',
      fields: [{ name: 'user', label: 'User', type: 'select', required: true, options: () => L('diruser').map(u => ({ value: u.id, label: u.name })), empty: '— create a user first —' }, { name: 'scope', label: 'Scope', type: 'select', options: scopeOpts }],
      run: (S, v) => {
        const roles = CRH.effectiveRoles(v.user, v.scope);
        Store.flag('checkAccess');
        return { title: 'Role assignments', html: `<p><b>${U.esc(G('diruser', v.user).name)}</b> on <b>${U.esc(scopeName(v.scope))}</b>:</p>` + (roles.length ? UI.table(['Role', 'Assigned via', 'Scope'], roles.map(r => [U.esc(r.role), U.esc(r.via), U.esc(scopeName(r.scope))])).outerHTML : '<p>No role assignments — this user cannot see or manage resources here.</p>') };
      },
    }],
    types: [
      {
        type: 'diruser', label: 'Users', singular: 'user', prefix: 'usr-', createLabel: 'New user', unique: false,
        fields: [
          { name: 'upnPrefix', label: 'User principal name', required: true, default: 'priya', validate: v => (/^[a-z0-9._-]+$/i.test(v) ? null : 'Letters, numbers, . _ -'), help: S => `Domain: <code>@${S.tenant}.dir.cirrona.example</code>` },
          { name: 'name', label: 'Display name', required: true, default: 'Priya S' },
          { name: 'department', label: 'Department', default: 'CSE' },
          { name: 'jobTitle', label: 'Job title', default: 'Student' },
          { name: 'usageLocation', label: 'Usage location', type: 'select', options: ['India', 'United States', 'United Kingdom'] },
          { name: 'dirRole', label: 'Directory role', type: 'select', options: CRH.DIR_ROLES, help: 'Directory roles manage the directory itself. To manage Cirrona resources, use role assignments (RBAC).' },
          { name: 'enabled', label: 'Account enabled', type: 'checkbox', text: 'Enabled', default: true },
        ],
        validate: (v, S) => (L('diruser').some(u => u.upnPrefix.toLowerCase() === v.upnPrefix.toLowerCase()) ? 'A user with this user principal name already exists' : null),
        onCreate: (r, S) => { r.upn = `${r.upnPrefix}@${S.tenant}.dir.cirrona.example`; r.password = U.genPwd(); r.mfa = 'Disabled'; },
        afterCreate: r => UI.modal({ title: 'User created', body: `<p>Share these credentials securely with the user. They must change the password at first sign-in.</p><table class="kv"><tr><th>User principal name</th><td><code>${U.esc(r.upn)}</code></td></tr><tr><th>Temporary password</th><td><code>${U.esc(r.password)}</code></td></tr></table>` }),
        columns: [['name', 'Display name'], ['upn', 'User principal name', r => `<code class="small">${U.esc(r.upn)}</code>`], ['department', 'Department'], ['dirRole', 'Directory role'],
          ['mfa', 'Per-user MFA', r => badge(r.mfa, r.mfa === 'Disabled' ? 'warn' : 'ok')], ['enabled', 'Sign-in', r => (r.enabled ? 'Allowed' : badge('Blocked', 'err'))]],
        hide: ['password'],
        actions: [
          { label: 'Per-user MFA', kind: 'primary', fields: [{ name: 'mfa', label: 'MFA status', type: 'select', options: ['Disabled', 'Enabled', 'Enforced'], help: 'Enabled: user is asked to register MFA at next sign-in. Enforced: MFA is required.' }], values: r => ({ mfa: r.mfa }), run: (r, S, v) => { r.mfa = v.mfa; return 'MFA status: ' + v.mfa; } },
          { label: 'Reset password', run: r => { r.password = U.genPwd(); setTimeout(() => UI.alert('Temporary password', `New temporary password for ${r.upn}:\n${r.password}`), 0); return 'Password reset'; } },
          { label: 'Edit properties', fields: [{ name: 'department', label: 'Department' }, { name: 'jobTitle', label: 'Job title' }, { name: 'dirRole', label: 'Directory role', type: 'select', options: CRH.DIR_ROLES }, { name: 'enabled', label: 'Account enabled', type: 'checkbox', text: 'Enabled' }],
            values: r => ({ department: r.department, jobTitle: r.jobTitle, dirRole: r.dirRole, enabled: r.enabled }), run: (r, S, v) => { Object.assign(r, v); return 'User updated'; } },
        ],
        onDelete: r => { L('dirgroup').forEach(g => { g.members = (g.members || []).filter(m => m !== r.id); }); Store.S.res.rbac = L('rbac').filter(a => a.principal !== 'u:' + r.id); },
      },
      {
        type: 'dirgroup', label: 'Groups', singular: 'group', prefix: 'grp-', createLabel: 'New group',
        fields: [
          { name: 'type', label: 'Group type', type: 'select', options: ['Security', 'Collaboration'] },
          { name: 'name', label: 'Group name', required: true, default: 'CSE-Students' },
          { name: 'description', label: 'Description' },
          { name: 'membership', label: 'Membership type', type: 'select', options: ['Assigned', 'Dynamic User'] },
          { name: 'members', label: 'Members', type: 'multiselect', options: () => L('diruser').map(u => ({ value: u.id, label: u.name })), show: v => v.membership === 'Assigned', empty: '— create users first —' },
          { name: 'rule', label: 'Dynamic membership rule', show: v => v.membership === 'Dynamic User', required: true, default: 'user.department -eq "CSE"', validate: v => (/^user\.(department|jobTitle|usageLocation)\s+-eq\s+"[^"]*"$/.test(v.trim()) ? null : 'Use a rule like: user.department -eq "CSE"  (supported properties: department, jobTitle, usageLocation)') },
        ],
        columns: [['name', 'Name'], ['type', 'Type'], ['membership', 'Membership'], ['members', 'Members', r => CRH.groupMembers(r).map(id => nm('diruser', id)).join(', ') || '—']],
        actions: [{ label: 'Edit members', when: r => r.membership === 'Assigned', fields: [{ name: 'members', label: 'Members', type: 'multiselect', options: () => L('diruser').map(u => ({ value: u.id, label: u.name })) }], values: r => ({ members: r.members }), run: (r, S, v) => { r.members = v.members; return 'Members updated'; } }],
        onDelete: r => { Store.S.res.rbac = L('rbac').filter(a => a.principal !== 'g:' + r.id); },
      },
      {
        type: 'rbac', label: 'Role assignments (IAM)', singular: 'role assignment', prefix: 'ra-', createLabel: 'Add role assignment', unique: false,
        intro: 'Access control (IAM): grant a user or group a role on a scope. Assignments are inherited by everything below that scope.',
        fields: [
          { name: 'role', label: 'Role', type: 'select', options: ROLES, help: 'Least privilege: prefer Reader or a specific role over Owner/Contributor.' },
          { name: 'scope', label: 'Scope', type: 'select', options: scopeOpts },
          { name: 'principal', label: 'Assign access to (members)', type: 'select', required: true, options: principalOpts, empty: '— create users or security groups first —' },
        ],
        autoName: v => `${v.role} → ${principalName(v.principal)}`,
        validate: v => (L('rbac').some(a => a.role === v.role && a.scope === v.scope && a.principal === v.principal) ? 'This role assignment already exists' : null),
        columns: [['name', 'Assignment'], ['role', 'Role'], ['principal', 'Assigned to', r => U.esc(principalName(r.principal))], ['scope', 'Scope', r => U.esc(scopeName(r.scope))]],
      },
      {
        type: 'capol', label: 'Conditional Access', singular: 'Conditional Access policy', prefix: 'ca-', createLabel: 'New policy',
        fields: [
          { name: 'name', label: 'Policy name', required: true, default: 'Require MFA for students' },
          { name: 'target', label: 'Users', type: 'select', options: () => [{ value: 'all', label: 'All users' }].concat(L('dirgroup').map(g => ({ value: g.id, label: 'Group: ' + g.name }))) },
          { name: 'apps', label: 'Target resources', type: 'select', options: ['All cloud apps', 'Cirrona management portal', 'Email & collaboration apps'] },
          { name: 'grant', label: 'Grant', type: 'select', options: ['Require multifactor authentication', 'Block access', 'Require compliant device'] },
          { name: 'state', label: 'Enable policy', type: 'select', options: ['Report-only', 'On', 'Off'] },
          { type: 'info', kind: 'warn', html: 'Never block <b>all users</b> without excluding an emergency admin account — you can lock yourself out.' },
        ],
        columns: [['name', 'Policy'], ['target', 'Users', r => (r.target === 'all' ? 'All users' : nm('dirgroup', r.target))], ['grant', 'Grant'], ['state', 'State', r => badge(r.state, r.state === 'On' ? 'ok' : '')]],
        actions: [{ label: 'Change state', fields: [{ name: 'state', label: 'State', type: 'select', options: ['Report-only', 'On', 'Off'] }], values: r => ({ state: r.state }), run: (r, S, v) => { r.state = v.state; return 'Policy ' + v.state; } }],
      },
    ],
  });
})();
